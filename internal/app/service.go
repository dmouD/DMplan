package app

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"time"

	"dmplan/internal/store"
	"dmplan/internal/syncclient"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/netproxy"
)

const (
	defaultAppVersion            = "1.1.7"
	defaultReleaseAPIURL         = "https://api.github.com/repos/dmouD/DMplan/releases/latest"
	defaultReleasesURL           = "https://github.com/dmouD/DMplan/releases"
	inlineImportedBinaryMaxBytes = 16 * 1024 * 1024
)

// PlatformInfo describes the host environment exposed to the frontend.
type PlatformInfo struct {
	Platform      string `json:"platform"`
	Arch          string `json:"arch"`
	UserDataPath  string `json:"userDataPath"`
	StoreFilePath string `json:"storeFilePath"`
	AppVersion    string `json:"appVersion"`
	IsElectron    bool   `json:"isElectron"`
}

// FileFilter configures native file open/save dialog filters.
type FileFilter struct {
	Name       string   `json:"name"`
	Extensions []string `json:"extensions"`
}

// ExportFileOptions configures ExportFile.
type ExportFileOptions struct {
	Title       string       `json:"title,omitempty"`
	DefaultName string       `json:"defaultName,omitempty"`
	Content     string       `json:"content"`
	Filters     []FileFilter `json:"filters,omitempty"`
}

// ExportFileResult is returned by ExportFile.
type ExportFileResult struct {
	Canceled bool   `json:"canceled"`
	FilePath string `json:"filePath,omitempty"`
}

// ImportFileOptions configures ImportFile.
type ImportFileOptions struct {
	Title   string       `json:"title,omitempty"`
	Filters []FileFilter `json:"filters,omitempty"`
}

// ImportedFile represents a file read by ImportFile.
// Text formats populate Content (UTF-8); binary book formats (.pdf, .epub) populate DataBase64
// for small payloads or stream directly into userData/media/ (MediaID + MediaURI) for large PDFs up to 500 MB.
type ImportedFile struct {
	Name       string `json:"name"`
	Path       string `json:"path"`
	Content    string `json:"content"`
	DataBase64 string `json:"dataBase64,omitempty"`
	MediaID    string `json:"mediaId,omitempty"`
	MediaURI   string `json:"mediaUri,omitempty"`
	ByteSize   int64  `json:"byteSize,omitempty"`
}

// ImportFileResult is returned by ImportFile.
type ImportFileResult struct {
	Canceled bool           `json:"canceled"`
	Files    []ImportedFile `json:"files"`
}

// SaveMediaRequest carries base64-encoded image/SVG bytes to persist in userData/media/.
type SaveMediaRequest struct {
	FileName   string `json:"fileName,omitempty"`
	MimeType   string `json:"mimeType,omitempty"`
	DataBase64 string `json:"dataBase64"`
}

// SaveMediaResult returns the content-addressed media ID and `dmplan-media://` URI.
type SaveMediaResult struct {
	MediaID  string `json:"mediaId"`
	URI      string `json:"uri"`
	MimeType string `json:"mimeType"`
}

// BeginMediaUploadRequest initiates a chunked media upload session (supporting up to 500 MB PDFs).
type BeginMediaUploadRequest struct {
	FileName      string `json:"fileName,omitempty"`
	MimeType      string `json:"mimeType,omitempty"`
	ExpectedBytes int64  `json:"expectedBytes,omitempty"`
}

// BeginMediaUploadResult returns the active upload session ID.
type BeginMediaUploadResult struct {
	UploadID string `json:"uploadId"`
	MimeType string `json:"mimeType"`
}

// AppendMediaChunkRequest appends one base64-encoded binary slice (~8 MB) to an upload session.
type AppendMediaChunkRequest struct {
	UploadID    string `json:"uploadId"`
	ChunkBase64 string `json:"chunkBase64"`
}

// AppendMediaChunkResult reports cumulative bytes written in the active upload session.
type AppendMediaChunkResult struct {
	WrittenBytes int64 `json:"writtenBytes"`
}

// MediaMetaResult reports whether a stored media asset exists along with its byte size and MIME type.
type MediaMetaResult struct {
	Found    bool   `json:"found"`
	MediaID  string `json:"mediaId"`
	MimeType string `json:"mimeType,omitempty"`
	Size     int64  `json:"size"`
}

// LoadMediaChunkRequest requests a bounded byte range `[Offset, Offset+Length)` of a stored media asset.
type LoadMediaChunkRequest struct {
	MediaID string `json:"mediaId"`
	Offset  int64  `json:"offset"`
	Length  int    `json:"length"`
}

// LoadMediaChunkResult returns one base64-encoded slice of a stored media asset.
type LoadMediaChunkResult struct {
	Found       bool   `json:"found"`
	MediaID     string `json:"mediaId"`
	MimeType    string `json:"mimeType,omitempty"`
	TotalSize   int64  `json:"totalSize"`
	Offset      int64  `json:"offset"`
	ChunkBase64 string `json:"chunkBase64,omitempty"`
}

// LoadMediaResult returns base64-encoded media bytes for a given mediaId.
type LoadMediaResult struct {
	Found      bool   `json:"found"`
	MediaID    string `json:"mediaId"`
	MimeType   string `json:"mimeType,omitempty"`
	DataBase64 string `json:"dataBase64,omitempty"`
}

// UpdateCheckResult describes the latest GitHub release compared against the running version.
type UpdateCheckResult struct {
	CurrentVersion         string `json:"currentVersion"`
	LatestVersion          string `json:"latestVersion"`
	HasUpdate              bool   `json:"hasUpdate"`
	ReleaseName            string `json:"releaseName,omitempty"`
	ReleaseNotes           string `json:"releaseNotes,omitempty"`
	ReleaseURL             string `json:"releaseUrl,omitempty"`
	PublishedAt            string `json:"publishedAt,omitempty"`
	CanAutoUpdate          bool   `json:"canAutoUpdate"`
	AutoUpdateDisabledNote string `json:"autoUpdateDisabledNote,omitempty"`
	InstalledReady         bool   `json:"installedReady,omitempty"`
	Route                  string `json:"route,omitempty"`
}

// DialogProvider abstracts native open/save file dialogs for testing.
type DialogProvider interface {
	Open(ctx context.Context, opts mygo.OpenDialogOptions) ([]string, error)
	Save(ctx context.Context, opts mygo.SaveDialogOptions) (string, error)
}

type mygoDialogProvider struct{}

func (mygoDialogProvider) Open(ctx context.Context, opts mygo.OpenDialogOptions) ([]string, error) {
	if opts.Parent == nil && ctx != nil {
		opts.Parent = mygo.CallerWindow(ctx)
	}
	return mygo.Dialog.Open(opts)
}

func (mygoDialogProvider) Save(ctx context.Context, opts mygo.SaveDialogOptions) (string, error) {
	if opts.Parent == nil && ctx != nil {
		opts.Parent = mygo.CallerWindow(ctx)
	}
	return mygo.Dialog.Save(opts)
}

// Config configures DMplanAPI dependencies.
type Config struct {
	Store         *store.Store
	Dialog        DialogProvider
	OpenFolder    func(path string) error
	OpenExternal  func(url string) error
	HTTPClient    *http.Client
	ReleaseAPIURL string
	AppVersion    string
	GOOS          string
	GOARCH        string
	updater       updaterBackend
	updateSource  *mirrorUpdateSource
	emitUpdate    func(UpdateState)
}

// DMplanAPI exposes typed IPC methods bound via mygo.Bind.
type DMplanAPI struct {
	cloud         *syncclient.Client
	store         *store.Store
	dialog        DialogProvider
	openFolder    func(path string) error
	openExternal  func(url string) error
	httpClient    *http.Client
	releaseAPIURL string
	appVersion    string
	goos          string
	goarch        string
	updaterCtrl   *updaterController
}

// NewDMplanAPI constructs a DMplanAPI service with production defaults for omitted dependencies.
func NewDMplanAPI(cfg Config) (*DMplanAPI, error) {
	if cfg.Store == nil {
		return nil, errors.New("app: store is required")
	}
	dialog := cfg.Dialog
	if dialog == nil {
		dialog = mygoDialogProvider{}
	}
	openFolder := cfg.OpenFolder
	if openFolder == nil {
		openFolder = mygo.Shell.OpenPath
	}
	openExternal := cfg.OpenExternal
	if openExternal == nil {
		openExternal = mygo.Shell.OpenExternal
	}
	httpClient := cfg.HTTPClient
	if httpClient == nil {
		httpClient = &http.Client{
			Timeout:   8 * time.Second,
			Transport: netproxy.Transport().Clone(),
		}
	}
	releaseAPIURL := strings.TrimSpace(cfg.ReleaseAPIURL)
	if releaseAPIURL == "" {
		releaseAPIURL = defaultReleaseAPIURL
	}
	appVersion := cfg.AppVersion
	if appVersion == "" {
		appVersion = defaultAppVersion
	}
	goos := cfg.GOOS
	if goos == "" {
		goos = runtime.GOOS
	}
	goarch := cfg.GOARCH
	if goarch == "" {
		goarch = runtime.GOARCH
	}
	updaterCtrl := newUpdaterController(
		goos,
		goarch,
		appVersion,
		cfg.updater,
		cfg.updateSource,
		cfg.emitUpdate,
	)
	return &DMplanAPI{
		cloud:         syncclient.New(cfg.Store),
		store:         cfg.Store,
		dialog:        dialog,
		openFolder:    openFolder,
		openExternal:  openExternal,
		httpClient:    httpClient,
		releaseAPIURL: releaseAPIURL,
		appVersion:    appVersion,
		goos:          goos,
		goarch:        goarch,
		updaterCtrl:   updaterCtrl,
	}, nil
}

// GetPlatformInfo returns host platform, architecture, data paths, and version metadata.
func (a *DMplanAPI) GetPlatformInfo() PlatformInfo {
	return PlatformInfo{
		Platform:      mapPlatform(a.goos),
		Arch:          mapArch(a.goarch),
		UserDataPath:  a.store.BaseDir(),
		StoreFilePath: a.store.FilePath(),
		AppVersion:    a.appVersion,
		IsElectron:    false,
	}
}

// LoadDatabase reads the persisted JSON database string, or returns nil if empty/corrupt.
func (a *DMplanAPI) LoadDatabase() (*string, error) {
	raw, primary, err := a.store.LoadWithSource()
	if err == nil && !primary {
		err = a.cloud.PauseAfterRecovery()
	}
	return raw, err
}

// SaveDatabase validates and atomically persists the JSON database string.
func (a *DMplanAPI) SaveDatabase(jsonString string) (store.SaveResult, error) {
	return a.store.Save(jsonString)
}

// OpenDataFolder ensures the userData directory exists and opens it in the OS file manager.
func (a *DMplanAPI) OpenDataFolder() (string, error) {
	dir := a.store.BaseDir()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}
	if err := a.openFolder(dir); err != nil {
		return "", err
	}
	return dir, nil
}

// ExportFile opens a native save dialog and writes UTF-8 content to the chosen file.
func (a *DMplanAPI) ExportFile(ctx context.Context, opts ExportFileOptions) (ExportFileResult, error) {
	title := opts.Title
	if title == "" {
		title = "导出 DMplan 数据"
	}
	defaultPath := opts.DefaultName
	if defaultPath == "" {
		defaultPath = "dmplan-backup.json"
	}
	filters := toMyGoFilters(opts.Filters)
	if len(filters) == 0 {
		filters = []mygo.FileFilter{
			{
				Name:       "JSON / Markdown / CSV",
				Extensions: []string{"json", "md", "csv", "tsv"},
			},
		}
	}

	filePath, err := a.dialog.Save(ctx, mygo.SaveDialogOptions{
		Parent:      callerWindow(ctx),
		Title:       title,
		DefaultPath: defaultPath,
		Filters:     filters,
	})
	if err != nil {
		return ExportFileResult{}, err
	}
	if filePath == "" {
		return ExportFileResult{Canceled: true}, nil
	}

	if err := os.WriteFile(filePath, []byte(opts.Content), 0o644); err != nil {
		return ExportFileResult{}, err
	}
	return ExportFileResult{
		Canceled: false,
		FilePath: filePath,
	}, nil
}

// ImportFile opens a native multi-file open dialog and reads all selected files as UTF-8.
func (a *DMplanAPI) ImportFile(ctx context.Context, opts *ImportFileOptions) (ImportFileResult, error) {
	var title string
	var customFilters []FileFilter
	if opts != nil {
		title = opts.Title
		customFilters = opts.Filters
	}
	if title == "" {
		title = "导入学习资料或牌组"
	}
	filters := toMyGoFilters(customFilters)
	if len(filters) == 0 {
		filters = []mygo.FileFilter{
			{
				Name:       "支持的学习与书籍文件 (.md, .mdx, .pdf, .epub, .json, .csv, .tsv, .txt)",
				Extensions: []string{"md", "mdx", "markdown", "pdf", "epub", "json", "csv", "tsv", "txt"},
			},
		}
	}

	paths, err := a.dialog.Open(ctx, mygo.OpenDialogOptions{
		Parent:   callerWindow(ctx),
		Title:    title,
		Multiple: true,
		Filters:  filters,
	})
	if err != nil {
		return ImportFileResult{Canceled: true, Files: []ImportedFile{}}, err
	}
	if len(paths) == 0 {
		return ImportFileResult{Canceled: true, Files: []ImportedFile{}}, nil
	}

	files := make([]ImportedFile, 0, len(paths))
	for _, fp := range paths {
		extLower := strings.ToLower(filepath.Ext(fp))
		if extLower == ".pdf" {
			info, statErr := os.Stat(fp)
			if statErr != nil {
				return ImportFileResult{Canceled: true, Files: []ImportedFile{}}, statErr
			}
			if info.Size() > store.MaxMediaBytes {
				return ImportFileResult{Canceled: true, Files: []ImportedFile{}}, fmt.Errorf("单个 PDF 文件不能超过 %d MB（%s）", store.MaxMediaBytes/(1024*1024), filepath.Base(fp))
			}
			if info.Size() > 0 {
				mediaID, _, savedSize, saveErr := a.store.SaveMediaFromFile(fp)
				if saveErr != nil {
					return ImportFileResult{Canceled: true, Files: []ImportedFile{}}, saveErr
				}
				files = append(files, ImportedFile{
					Name:     filepath.Base(fp),
					Path:     fp,
					Content:  "",
					MediaID:  mediaID,
					MediaURI: "dmplan-media://" + mediaID,
					ByteSize: savedSize,
				})
				continue
			}
		}

		data, readErr := os.ReadFile(fp)
		if readErr != nil {
			return ImportFileResult{Canceled: true, Files: []ImportedFile{}}, readErr
		}
		if extLower == ".pdf" || extLower == ".epub" {
			files = append(files, ImportedFile{
				Name:       filepath.Base(fp),
				Path:       fp,
				Content:    "",
				DataBase64: base64.StdEncoding.EncodeToString(data),
				ByteSize:   int64(len(data)),
			})
			continue
		}
		content := string(data)
		if extLower == ".md" || extLower == ".mdx" || extLower == ".markdown" {
			content = ingestMarkdownLocalImages(filepath.Dir(fp), content, a.store)
		}
		files = append(files, ImportedFile{
			Name:     filepath.Base(fp),
			Path:     fp,
			Content:  content,
			ByteSize: int64(len(data)),
		})
	}
	return ImportFileResult{
		Canceled: false,
		Files:    files,
	}, nil
}

// SaveMedia decodes base64 image/SVG bytes and stores them deduplicated in userData/media/.
func (a *DMplanAPI) SaveMedia(req SaveMediaRequest) (SaveMediaResult, error) {
	b64 := strings.TrimSpace(req.DataBase64)
	inferredMime := strings.TrimSpace(req.MimeType)
	if comma := strings.IndexByte(b64, ','); comma >= 0 && strings.HasPrefix(strings.ToLower(b64[:comma]), "data:") {
		header := b64[5:comma]
		if semi := strings.IndexByte(header, ';'); semi >= 0 {
			if inferredMime == "" {
				inferredMime = header[:semi]
			}
		} else if inferredMime == "" {
			inferredMime = header
		}
		b64 = b64[comma+1:]
	}
	raw, err := base64.StdEncoding.DecodeString(b64)
	if err != nil {
		return SaveMediaResult{}, fmt.Errorf("decode media base64: %w", err)
	}

	extOrMime := inferredMime
	if _, _, ok := store.NormalizeMediaExt(extOrMime); !ok && req.FileName != "" {
		extOrMime = filepath.Ext(req.FileName)
	}
	mediaID, mimeType, err := a.store.SaveMedia(extOrMime, raw)
	if err != nil {
		return SaveMediaResult{}, err
	}
	return SaveMediaResult{
		MediaID:  mediaID,
		URI:      "dmplan-media://" + mediaID,
		MimeType: mimeType,
	}, nil
}

// BeginMediaUpload initiates a chunked media upload session in userData/media/ (up to 500 MB).
func (a *DMplanAPI) BeginMediaUpload(req BeginMediaUploadRequest) (BeginMediaUploadResult, error) {
	extOrMime := strings.TrimSpace(req.MimeType)
	if _, _, ok := store.NormalizeMediaExt(extOrMime); !ok && req.FileName != "" {
		extOrMime = filepath.Ext(req.FileName)
	}
	uploadID, mimeType, err := a.store.BeginMediaUpload(extOrMime, req.ExpectedBytes)
	if err != nil {
		return BeginMediaUploadResult{}, err
	}
	return BeginMediaUploadResult{
		UploadID: uploadID,
		MimeType: mimeType,
	}, nil
}

// AppendMediaChunk appends one base64-encoded slice to an active upload session.
func (a *DMplanAPI) AppendMediaChunk(req AppendMediaChunkRequest) (AppendMediaChunkResult, error) {
	b64 := strings.TrimSpace(req.ChunkBase64)
	if comma := strings.IndexByte(b64, ','); comma >= 0 && strings.HasPrefix(strings.ToLower(b64[:comma]), "data:") {
		b64 = b64[comma+1:]
	}
	raw, err := base64.StdEncoding.DecodeString(b64)
	if err != nil {
		return AppendMediaChunkResult{}, fmt.Errorf("decode media chunk base64: %w", err)
	}
	written, err := a.store.AppendMediaUploadChunk(strings.TrimSpace(req.UploadID), raw)
	if err != nil {
		return AppendMediaChunkResult{}, err
	}
	return AppendMediaChunkResult{WrittenBytes: written}, nil
}

// CommitMediaUpload finalizes an active upload session and returns its content-addressed `dmplan-media://` URI.
func (a *DMplanAPI) CommitMediaUpload(uploadID string) (SaveMediaResult, error) {
	mediaID, mimeType, err := a.store.CommitMediaUpload(strings.TrimSpace(uploadID))
	if err != nil {
		return SaveMediaResult{}, err
	}
	return SaveMediaResult{
		MediaID:  mediaID,
		URI:      "dmplan-media://" + mediaID,
		MimeType: mimeType,
	}, nil
}

// AbortMediaUpload cancels an active upload session and removes temporary data.
func (a *DMplanAPI) AbortMediaUpload(uploadID string) error {
	a.store.AbortMediaUpload(strings.TrimSpace(uploadID))
	return nil
}

// GetMediaMeta returns byte size and MIME metadata for a stored media asset without reading its contents into RAM.
func (a *DMplanAPI) GetMediaMeta(mediaID string) (MediaMetaResult, error) {
	cleanID := strings.ToLower(strings.TrimSpace(mediaID))
	size, mimeType, found, err := a.store.StatMedia(cleanID)
	if err != nil {
		return MediaMetaResult{}, err
	}
	if !found {
		return MediaMetaResult{Found: false, MediaID: cleanID}, nil
	}
	return MediaMetaResult{
		Found:    true,
		MediaID:  cleanID,
		MimeType: mimeType,
		Size:     size,
	}, nil
}

// LoadMediaChunk reads a bounded byte slice `[Offset, Offset+Length)` from userData/media/ for streaming large PDFs.
func (a *DMplanAPI) LoadMediaChunk(req LoadMediaChunkRequest) (LoadMediaChunkResult, error) {
	cleanID := strings.ToLower(strings.TrimSpace(req.MediaID))
	chunk, totalSize, mimeType, found, err := a.store.LoadMediaChunk(cleanID, req.Offset, req.Length)
	if err != nil {
		return LoadMediaChunkResult{}, err
	}
	if !found {
		return LoadMediaChunkResult{Found: false, MediaID: cleanID}, nil
	}
	return LoadMediaChunkResult{
		Found:       true,
		MediaID:     cleanID,
		MimeType:    mimeType,
		TotalSize:   totalSize,
		Offset:      req.Offset,
		ChunkBase64: base64.StdEncoding.EncodeToString(chunk),
	}, nil
}

// LoadMedia loads a persisted media file by mediaId from userData/media/.
func (a *DMplanAPI) LoadMedia(mediaID string) (LoadMediaResult, error) {
	raw, mimeType, found, err := a.store.LoadMedia(mediaID)
	if err != nil {
		return LoadMediaResult{}, err
	}
	if !found {
		return LoadMediaResult{Found: false, MediaID: mediaID}, nil
	}
	return LoadMediaResult{
		Found:      true,
		MediaID:    strings.ToLower(strings.TrimSpace(mediaID)),
		MimeType:   mimeType,
		DataBase64: base64.StdEncoding.EncodeToString(raw),
	}, nil
}

// ExportAllMedia exports all persisted media files as `data:<mime>;base64,...` entries for full backup portability.
func (a *DMplanAPI) ExportAllMedia() (map[string]string, error) {
	return a.store.ExportAllMediaBase64()
}

// ImportMediaBatch imports a map of mediaId -> dataUrl/base64 entries into userData/media/.
func (a *DMplanAPI) ImportMediaBatch(bundle map[string]string) (int, error) {
	return a.store.ImportMediaBase64(bundle)
}

type githubReleasePayload struct {
	TagName     string `json:"tag_name"`
	Name        string `json:"name"`
	Body        string `json:"body"`
	HTMLURL     string `json:"html_url"`
	PublishedAt string `json:"published_at"`
	Draft       bool   `json:"draft"`
	Prerelease  bool   `json:"prerelease"`
}

// CheckForUpdates checks for a newer published DMplan release using the signed
// native updater (with mirror fallback / custom accelerator support) and falls
// back to the GitHub Releases API when native self-update is unavailable.
func (a *DMplanAPI) CheckForUpdates(ctx context.Context) (UpdateCheckResult, error) {
	reqCtx := ctx
	if reqCtx == nil {
		reqCtx = context.Background()
	}
	return a.updaterCtrl.Check(reqCtx, a.checkGitHubReleaseAPI)
}

// ConfigureUpdater updates mirror fallback and custom accelerator settings for in-app updates.
func (a *DMplanAPI) ConfigureUpdater(opts UpdateConfigOptions) (UpdateConfigOptions, error) {
	return a.updaterCtrl.Configure(opts)
}

// GetUpdateState returns the current live auto-update state snapshot.
func (a *DMplanAPI) GetUpdateState() UpdateState {
	return a.updaterCtrl.State()
}

// DownloadAndInstallUpdate downloads, verifies Ed25519 signature, and installs
// the latest pending update asynchronously while streaming progress events.
func (a *DMplanAPI) DownloadAndInstallUpdate(ctx context.Context, opts *DownloadUpdateOptions) (UpdateState, error) {
	reqCtx := ctx
	if reqCtx == nil {
		reqCtx = context.Background()
	}
	return a.updaterCtrl.DownloadAndInstall(reqCtx, opts, a.checkGitHubReleaseAPI)
}

// CancelUpdateDownload cancels an active update download and resets state cleanly.
func (a *DMplanAPI) CancelUpdateDownload() UpdateState {
	return a.updaterCtrl.CancelDownload()
}

// RelaunchToApplyUpdate restarts DMplan immediately into the newly installed version.
func (a *DMplanAPI) RelaunchToApplyUpdate() error {
	return a.updaterCtrl.Relaunch()
}

func (a *DMplanAPI) checkGitHubReleaseAPI(ctx context.Context) (UpdateCheckResult, error) {
	currentClean := normalizeVersion(a.appVersion)
	base := UpdateCheckResult{
		CurrentVersion: currentClean,
		LatestVersion:  currentClean,
		HasUpdate:      false,
		ReleaseURL:     defaultReleasesURL,
	}

	reqCtx := ctx
	if reqCtx == nil {
		reqCtx = context.Background()
	}
	reqCtx, cancel := context.WithTimeout(reqCtx, 8*time.Second)
	defer cancel()

	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, a.releaseAPIURL, nil)
	if err != nil {
		return base, err
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "DMplan-Desktop/"+currentClean)

	resp, err := a.httpClient.Do(req)
	if err != nil {
		return base, err
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusNotFound {
		return base, nil
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return base, fmt.Errorf("github release check returned HTTP %d", resp.StatusCode)
	}

	raw, err := io.ReadAll(io.LimitReader(resp.Body, 512*1024))
	if err != nil {
		return base, err
	}

	var payload githubReleasePayload
	if err := json.Unmarshal(raw, &payload); err != nil {
		return base, err
	}
	if payload.Draft || payload.Prerelease || strings.TrimSpace(payload.TagName) == "" {
		return base, nil
	}

	latestClean := normalizeVersion(payload.TagName)
	releaseURL := strings.TrimSpace(payload.HTMLURL)
	if releaseURL == "" {
		releaseURL = defaultReleasesURL
	}
	releaseName := strings.TrimSpace(payload.Name)
	if releaseName == "" {
		releaseName = "v" + latestClean
	}

	return UpdateCheckResult{
		CurrentVersion: currentClean,
		LatestVersion:  latestClean,
		HasUpdate:      compareSemver(latestClean, currentClean) > 0,
		ReleaseName:    releaseName,
		ReleaseNotes:   strings.TrimSpace(payload.Body),
		ReleaseURL:     releaseURL,
		PublishedAt:    strings.TrimSpace(payload.PublishedAt),
	}, nil
}

// allowedExternalSchemes whitelists web URLs plus local AI Agent deep-link
// protocol handlers referenced by DMplan's Agent Quick-Organize launcher.
var allowedExternalSchemes = map[string]bool{
	"http":       true,
	"https":      true,
	"codex":      true,
	"claude":     true,
	"claude-cli": true,
	"cursor":     true,
	"windsurf":   true,
	"ghapp":      true,
	"opencode":   true,
	"qoder":      true,
}

// OpenExternalURL validates a safe http/https or whitelisted AI Agent deep-link
// URL and hands it off to the OS protocol/browser handler.
func (a *DMplanAPI) OpenExternalURL(rawURL string) error {
	trimmed := strings.TrimSpace(rawURL)
	u, err := url.Parse(trimmed)
	if err != nil || u.Host == "" {
		return errors.New("app: invalid external URL")
	}
	scheme := strings.ToLower(u.Scheme)
	if !allowedExternalSchemes[scheme] {
		return errors.New("app: external URL scheme is not allowed")
	}
	return a.openExternal(trimmed)
}

func normalizeVersion(v string) string {
	s := strings.TrimSpace(v)
	s = strings.TrimPrefix(strings.TrimPrefix(s, "v"), "V")
	if idx := strings.IndexByte(s, '+'); idx >= 0 {
		s = s[:idx]
	}
	return s
}

func compareSemver(a, b string) int {
	aCore, aPre, aHasPre := strings.Cut(normalizeVersion(a), "-")
	bCore, bPre, bHasPre := strings.Cut(normalizeVersion(b), "-")

	aParts := parseVersionNums(aCore)
	bParts := parseVersionNums(bCore)
	for i := 0; i < 3; i++ {
		if aParts[i] != bParts[i] {
			if aParts[i] > bParts[i] {
				return 1
			}
			return -1
		}
	}
	if aHasPre != bHasPre {
		if !aHasPre {
			return 1
		}
		return -1
	}
	return strings.Compare(aPre, bPre)
}

func parseVersionNums(core string) [3]int {
	var out [3]int
	segs := strings.Split(core, ".")
	for i := 0; i < len(out) && i < len(segs); i++ {
		n, err := strconv.Atoi(strings.TrimSpace(segs[i]))
		if err == nil && n >= 0 {
			out[i] = n
		}
	}
	return out
}

func callerWindow(ctx context.Context) *mygo.Window {
	if ctx == nil {
		return nil
	}
	return mygo.CallerWindow(ctx)
}

func toMyGoFilters(filters []FileFilter) []mygo.FileFilter {
	if len(filters) == 0 {
		return nil
	}
	out := make([]mygo.FileFilter, 0, len(filters))
	for _, f := range filters {
		exts := make([]string, len(f.Extensions))
		copy(exts, f.Extensions)
		out = append(out, mygo.FileFilter{
			Name:       f.Name,
			Extensions: exts,
		})
	}
	return out
}

func mapPlatform(goos string) string {
	switch goos {
	case "windows":
		return "win32"
	case "linux":
		return "linux"
	case "darwin":
		return "darwin"
	default:
		return goos
	}
}

func mapArch(goarch string) string {
	switch goarch {
	case "amd64":
		return "x64"
	case "386":
		return "ia32"
	case "arm64":
		return "arm64"
	default:
		return goarch
	}
}

var (
	mdImagePattern   = regexp.MustCompile(`!\[([^\]]*)\]\(([^)\n]+)\)`)
	htmlImgSrcQuoted = regexp.MustCompile(`(<img\b[^>]*?\bsrc\s*=\s*)(["'])([^"']+)(["'])`)
)

// ingestMarkdownLocalImages scans Markdown lines outside code fences for relative local image links
// (e.g. `![](./assets/arch.svg)` or `<img src="images/fig1.png">`), copies valid local image files
// into `store.MediaDir()` deduplicated by SHA-256, and rewrites links to `dmplan-media://<mediaID>`.
func ingestMarkdownLocalImages(mdDir string, markdown string, st *store.Store) string {
	if mdDir == "" || st == nil || markdown == "" {
		return markdown
	}

	resolveLocalToURI := func(rawTarget string) (string, bool) {
		trimmed := strings.TrimSpace(rawTarget)
		if trimmed == "" {
			return "", false
		}
		lower := strings.ToLower(trimmed)
		for _, prefix := range []string{"http://", "https://", "data:", "blob:", "dmplan-media://", "mailto:", "#", "//"} {
			if strings.HasPrefix(lower, prefix) {
				return "", false
			}
		}

		// Strip query/hash suffix if present in relative image reference (e.g. fig.svg#dark)
		cleanRel := trimmed
		if qIdx := strings.IndexAny(cleanRel, "?#"); qIdx >= 0 {
			cleanRel = cleanRel[:qIdx]
		}
		if decoded, err := url.PathUnescape(cleanRel); err == nil && decoded != "" {
			cleanRel = decoded
		}
		if filepath.IsAbs(cleanRel) {
			return "", false
		}

		candidate := filepath.Join(mdDir, filepath.FromSlash(cleanRel))
		ext := filepath.Ext(candidate)
		if _, _, ok := store.NormalizeMediaExt(ext); !ok {
			return "", false
		}
		info, err := os.Stat(candidate)
		if err != nil || !info.Mode().IsRegular() || info.Size() <= 0 || info.Size() > 20*1024*1024 {
			return "", false
		}
		imgBytes, err := os.ReadFile(candidate)
		if err != nil {
			return "", false
		}
		mediaID, _, err := st.SaveMedia(ext, imgBytes)
		if err != nil {
			return "", false
		}
		return "dmplan-media://" + mediaID, true
	}

	lines := strings.Split(markdown, "\n")
	inFence := false
	for i, line := range lines {
		trimmedLine := strings.TrimSpace(line)
		if strings.HasPrefix(trimmedLine, "```") {
			inFence = !inFence
			continue
		}
		if inFence {
			continue
		}

		updated := mdImagePattern.ReplaceAllStringFunc(line, func(match string) string {
			sub := mdImagePattern.FindStringSubmatch(match)
			if len(sub) != 3 {
				return match
			}
			alt := sub[1]
			inner := strings.TrimSpace(sub[2])
			var targetPart, titleSuffix string
			if strings.HasPrefix(inner, "<") {
				if closeIdx := strings.IndexByte(inner, '>'); closeIdx > 1 {
					targetPart = inner[1:closeIdx]
					titleSuffix = inner[closeIdx+1:]
				} else {
					return match
				}
			} else {
				// Separate optional Markdown image title: url "title" or url 'title'
				if sp := strings.IndexAny(inner, " \t"); sp > 0 {
					rest := strings.TrimSpace(inner[sp:])
					if strings.HasPrefix(rest, "\"") || strings.HasPrefix(rest, "'") {
						targetPart = inner[:sp]
						titleSuffix = inner[sp:]
					} else {
						targetPart = inner
					}
				} else {
					targetPart = inner
				}
			}

			uri, ok := resolveLocalToURI(targetPart)
			if !ok {
				return match
			}
			return "![" + alt + "](" + uri + titleSuffix + ")"
		})

		updated = htmlImgSrcQuoted.ReplaceAllStringFunc(updated, func(match string) string {
			sub := htmlImgSrcQuoted.FindStringSubmatch(match)
			if len(sub) != 5 {
				return match
			}
			uri, ok := resolveLocalToURI(sub[3])
			if !ok {
				return match
			}
			return sub[1] + sub[2] + uri + sub[4]
		})

		lines[i] = updated
	}

	return strings.Join(lines, "\n")
}

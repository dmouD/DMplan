package app

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"runtime"

	"dmplan/internal/store"

	"github.com/egoist/mygo"
)

const defaultAppVersion = "1.0.2"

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
type ImportedFile struct {
	Name    string `json:"name"`
	Path    string `json:"path"`
	Content string `json:"content"`
}

// ImportFileResult is returned by ImportFile.
type ImportFileResult struct {
	Canceled bool           `json:"canceled"`
	Files    []ImportedFile `json:"files"`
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
	Store      *store.Store
	Dialog     DialogProvider
	OpenFolder func(path string) error
	AppVersion string
	GOOS       string
	GOARCH     string
}

// DMplanAPI exposes typed IPC methods bound via mygo.Bind.
type DMplanAPI struct {
	store      *store.Store
	dialog     DialogProvider
	openFolder func(path string) error
	appVersion string
	goos       string
	goarch     string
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
	return &DMplanAPI{
		store:      cfg.Store,
		dialog:     dialog,
		openFolder: openFolder,
		appVersion: appVersion,
		goos:       goos,
		goarch:     goarch,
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
	return a.store.Load()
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
				Name:       "支持的学习文件 (.md, .json, .csv, .tsv, .txt)",
				Extensions: []string{"md", "markdown", "json", "csv", "tsv", "txt"},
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
		data, readErr := os.ReadFile(fp)
		if readErr != nil {
			return ImportFileResult{Canceled: true, Files: []ImportedFile{}}, readErr
		}
		files = append(files, ImportedFile{
			Name:    filepath.Base(fp),
			Path:    fp,
			Content: string(data),
		})
	}
	return ImportFileResult{
		Canceled: false,
		Files:    files,
	}, nil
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

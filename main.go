package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"mime"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"dmplan/internal/app"
	"dmplan/internal/store"

	"github.com/egoist/mygo"
)

const (
	appName    = "DMplan"
	appVersion = "1.1.5"
)

const fallbackIndexHTML = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <title>DMplan</title>
</head>
<body>
  <div id="root"><h1>DMplan</h1></div>
</body>
</html>
`

func init() {
	// Guarantee standard ES module MIME types for embedded `.mjs` / `.js` Web Workers
	// (e.g. PDF.js worker) even on Windows hosts lacking `HKCR\.mjs` registry entries.
	_ = mime.AddExtensionType(".mjs", "text/javascript; charset=utf-8")
	_ = mime.AddExtensionType(".js", "text/javascript; charset=utf-8")
	_ = mime.AddExtensionType(".bcmap", "application/octet-stream")

	// Register a minimal fallback frontend when MYGO_FRONTEND_DIST is unset so plain
	// `go build` / `go test` succeed before `mygo build` generates `mygo_frontend_gen.go`
	// (whose `init()` runs lexically after `main.go` and overrides this registration).
	if os.Getenv("MYGO_FRONTEND_DIST") == "" {
		mygo.SetFrontend(newFallbackFrontendFS())
	}
}

func main() {
	smokeTest, smokeOutDir := parseCLIArgs(os.Args[1:])

	mygo.App.SetName(appName)
	mygo.App.SetVersion(appVersion)
	mygo.App.SetMenu(nil)

	var baseDir string
	if smokeTest {
		baseDir = filepath.Join(smokeOutDir, "smoke-userdata")
	} else {
		var err error
		baseDir, err = store.DefaultBaseDir()
		if err != nil {
			log.Fatalf("resolve userData directory: %v", err)
		}
	}

	st, err := store.New(store.Config{BaseDir: baseDir})
	if err != nil {
		log.Fatalf("initialize store: %v", err)
	}

	api, err := app.NewDMplanAPI(app.Config{
		Store:      st,
		AppVersion: appVersion,
	})
	if err != nil {
		log.Fatalf("initialize DMplanAPI: %v", err)
	}

	mygo.Bind(api)

	if os.Getenv("MYGO_GENERATE") != "" {
		if err := mygo.App.Run(); err != nil {
			log.Fatal(err)
		}
		return
	}

	if smokeTest {
		if err := runSmokeTest(smokeOutDir, st, api); err != nil {
			log.Fatalf("smoke test failed: %v", err)
		}
		return
	}

	if !mygo.App.RequestSingleInstanceLock() {
		return
	}

	var (
		winMu   sync.Mutex
		mainWin *mygo.Window
	)

	mygo.App.OnSecondInstance(func(_ []string, _ string) {
		winMu.Lock()
		w := mainWin
		winMu.Unlock()
		if w != nil && !w.IsDestroyed() {
			if w.IsMinimized() {
				w.Restore()
			}
			w.Show()
			w.Focus()
		}
	})

	mygo.App.WhenReady(func() {
		win := mygo.NewWindow(mygo.WindowOptions{
			Title:           appName,
			Width:           1380,
			Height:          880,
			MinWidth:        980,
			MinHeight:       660,
			BackgroundColor: "#F6F8FA",
			AutoHideMenuBar: true,
			URL:             "/",
		})

		winMu.Lock()
		mainWin = win
		winMu.Unlock()

		page := win.Page()
		if page == nil {
			return
		}

		page.SetWindowOpenHandler(func(req mygo.WindowOpenRequest) *mygo.WindowOptions {
			if isExternalSchemeURL(req.URL) {
				go func(target string) {
					_ = mygo.Shell.OpenExternal(target)
				}(req.URL)
			}
			return nil
		})

		page.OnWillNavigate(func(e *mygo.NavigateEvent) {
			handleWillNavigate(e, func(target string) {
				go func() {
					_ = mygo.Shell.OpenExternal(target)
				}()
			})
		})
	})

	if err := mygo.App.Run(); err != nil {
		log.Fatal(err)
	}
}

func parseCLIArgs(args []string) (smokeTest bool, smokeOutDir string) {
	smokeOutDir = filepath.Join("build", "smoke-artifacts")
	for i := 0; i < len(args); i++ {
		arg := args[i]
		switch {
		case arg == "--smoke-test":
			smokeTest = true
		case strings.HasPrefix(arg, "--smoke-out="):
			if val := strings.TrimPrefix(arg, "--smoke-out="); val != "" {
				smokeOutDir = val
			}
		case arg == "--smoke-out" && i+1 < len(args):
			i++
			if args[i] != "" {
				smokeOutDir = args[i]
			}
		}
	}
	return smokeTest, smokeOutDir
}

func handleWillNavigate(e *mygo.NavigateEvent, openExternal func(string)) {
	if e == nil || isAllowedInternalURL(e.URL) {
		return
	}
	e.PreventDefault()
	if isExternalSchemeURL(e.URL) && openExternal != nil {
		openExternal(e.URL)
	}
}

func isAllowedInternalURL(rawURL string) bool {
	u, err := url.Parse(rawURL)
	if err != nil {
		return false
	}
	scheme := strings.ToLower(u.Scheme)
	if scheme == "about" {
		return true
	}
	if scheme == "mygo" && strings.EqualFold(u.Host, "localhost") {
		return true
	}
	if scheme == "http" && strings.EqualFold(u.Host, "mygo.localhost") {
		return true
	}
	if mygo.IsDev() {
		if devURL := os.Getenv("MYGO_DEV_URL"); devURL != "" {
			if du, err := url.Parse(devURL); err == nil {
				if strings.EqualFold(u.Scheme, du.Scheme) && strings.EqualFold(u.Host, du.Host) {
					return true
				}
			}
		}
	}
	return false
}

func isExternalSchemeURL(rawURL string) bool {
	u, err := url.Parse(rawURL)
	if err != nil {
		return false
	}
	switch strings.ToLower(u.Scheme) {
	case "http", "https":
		return !strings.EqualFold(u.Host, "mygo.localhost")
	case "mailto":
		return true
	default:
		return false
	}
}

type smokeReport struct {
	Ok              bool            `json:"ok"`
	Platform        string          `json:"platform"`
	Arch            string          `json:"arch"`
	AppVersion      string          `json:"appVersion"`
	IsElectron      bool            `json:"isElectron"`
	UserDataPath    string          `json:"userDataPath"`
	StoreFilePath   string          `json:"storeFilePath"`
	DailyBackupPath string          `json:"dailyBackupPath"`
	Checks          map[string]bool `json:"checks"`
	Timestamp       string          `json:"timestamp"`
}

func runSmokeTest(smokeOutDir string, st *store.Store, api *app.DMplanAPI) error {
	if err := os.RemoveAll(st.BaseDir()); err != nil {
		return fmt.Errorf("reset smoke userdata: %w", err)
	}
	if err := os.MkdirAll(smokeOutDir, 0o755); err != nil {
		return fmt.Errorf("create smoke output dir: %w", err)
	}

	info := api.GetPlatformInfo()
	if info.AppVersion != appVersion || info.IsElectron || info.UserDataPath != st.BaseDir() || info.StoreFilePath != st.FilePath() {
		return fmt.Errorf("unexpected platform info: %+v", info)
	}

	initial, err := api.LoadDatabase()
	if err != nil {
		return fmt.Errorf("initial LoadDatabase failed: %w", err)
	}
	if initial != nil {
		return errors.New("expected initial LoadDatabase on fresh directory to return nil")
	}

	samplePayload := `{"schemaVersion":1,"decks":[],"cards":[],"documents":[],"reviewLogs":[],"tasks":[],"focusSessions":[],"settings":{"theme":"light"}}`
	saveRes, err := api.SaveDatabase(samplePayload)
	if err != nil {
		return fmt.Errorf("SaveDatabase failed: %w", err)
	}
	if !saveRes.Ok || saveRes.Path != st.FilePath() {
		return fmt.Errorf("unexpected SaveResult: %+v", saveRes)
	}

	loaded, err := api.LoadDatabase()
	if err != nil {
		return fmt.Errorf("round-trip LoadDatabase failed: %w", err)
	}
	if loaded == nil || *loaded != samplePayload {
		return errors.New("LoadDatabase round-trip mismatch")
	}

	if _, err := os.Stat(st.FilePath()); err != nil {
		return fmt.Errorf("store file missing after save: %w", err)
	}

	dailyBackupPath := filepath.Join(st.BackupsDir(), fmt.Sprintf("dmplan-%s.json", time.Now().UTC().Format("2006-01-02")))
	if _, err := os.Stat(dailyBackupPath); err != nil {
		return fmt.Errorf("daily backup missing after save: %w", err)
	}

	report := smokeReport{
		Ok:              true,
		Platform:        info.Platform,
		Arch:            info.Arch,
		AppVersion:      info.AppVersion,
		IsElectron:      info.IsElectron,
		UserDataPath:    info.UserDataPath,
		StoreFilePath:   info.StoreFilePath,
		DailyBackupPath: dailyBackupPath,
		Checks: map[string]bool{
			"platformInfo":      true,
			"emptyInitialLoad":  true,
			"saveRoundTrip":     true,
			"storeFileExists":   true,
			"dailyBackupExists": true,
		},
		Timestamp: time.Now().UTC().Format(time.RFC3339),
	}

	encoded, err := json.MarshalIndent(report, "", "  ")
	if err != nil {
		return fmt.Errorf("marshal smoke report: %w", err)
	}
	reportPath := filepath.Join(smokeOutDir, "smoke-report.json")
	if err := os.WriteFile(reportPath, append(encoded, '\n'), 0o644); err != nil {
		return fmt.Errorf("write smoke report: %w", err)
	}
	return nil
}

// Minimal in-memory fs.FS + fs.ReadFileFS for M1 standalone Go builds/tests.

type fallbackFrontendFS struct {
	indexBytes []byte
	modTime    time.Time
}

func newFallbackFrontendFS() *fallbackFrontendFS {
	return &fallbackFrontendFS{
		indexBytes: []byte(fallbackIndexHTML),
		modTime:    time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC),
	}
}

func (f *fallbackFrontendFS) Open(name string) (fs.File, error) {
	if !fs.ValidPath(name) {
		return nil, &fs.PathError{Op: "open", Path: name, Err: fs.ErrInvalid}
	}
	switch name {
	case ".":
		return &fallbackDir{
			info: fallbackFileInfo{name: ".", isDir: true, modTime: f.modTime},
			entries: []fs.DirEntry{
				fs.FileInfoToDirEntry(fallbackFileInfo{name: "index.html", size: int64(len(f.indexBytes)), modTime: f.modTime}),
			},
		}, nil
	case "index.html":
		return &fallbackFile{
			Reader: bytes.NewReader(f.indexBytes),
			info:   fallbackFileInfo{name: "index.html", size: int64(len(f.indexBytes)), modTime: f.modTime},
		}, nil
	default:
		return nil, &fs.PathError{Op: "open", Path: name, Err: fs.ErrNotExist}
	}
}

func (f *fallbackFrontendFS) ReadFile(name string) ([]byte, error) {
	if !fs.ValidPath(name) {
		return nil, &fs.PathError{Op: "read", Path: name, Err: fs.ErrInvalid}
	}
	if name == "index.html" {
		out := make([]byte, len(f.indexBytes))
		copy(out, f.indexBytes)
		return out, nil
	}
	return nil, &fs.PathError{Op: "read", Path: name, Err: fs.ErrNotExist}
}

type fallbackFile struct {
	*bytes.Reader
	info fallbackFileInfo
}

func (f *fallbackFile) Stat() (fs.FileInfo, error) { return f.info, nil }
func (f *fallbackFile) Close() error               { return nil }

type fallbackDir struct {
	info    fallbackFileInfo
	entries []fs.DirEntry
	offset  int
}

func (d *fallbackDir) Stat() (fs.FileInfo, error) { return d.info, nil }
func (d *fallbackDir) Read([]byte) (int, error) {
	return 0, &fs.PathError{Op: "read", Path: d.info.name, Err: fs.ErrInvalid}
}
func (d *fallbackDir) Close() error { return nil }

func (d *fallbackDir) ReadDir(n int) ([]fs.DirEntry, error) {
	if n <= 0 {
		rem := d.entries[d.offset:]
		d.offset = len(d.entries)
		return rem, nil
	}
	if d.offset >= len(d.entries) {
		return nil, io.EOF
	}
	end := min(d.offset+n, len(d.entries))
	out := d.entries[d.offset:end]
	d.offset = end
	return out, nil
}

type fallbackFileInfo struct {
	name    string
	size    int64
	isDir   bool
	modTime time.Time
}

func (fi fallbackFileInfo) Name() string { return fi.name }
func (fi fallbackFileInfo) Size() int64  { return fi.size }
func (fi fallbackFileInfo) Mode() fs.FileMode {
	if fi.isDir {
		return fs.ModeDir | 0o555
	}
	return 0o444
}
func (fi fallbackFileInfo) ModTime() time.Time { return fi.modTime }
func (fi fallbackFileInfo) IsDir() bool        { return fi.isDir }
func (fi fallbackFileInfo) Sys() any           { return nil }

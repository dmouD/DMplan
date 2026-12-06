package app

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"testing"
	"time"

	"dmplan/internal/store"

	"github.com/egoist/mygo"
)

func registerTempCleanup(t *testing.T, target string) {
	t.Helper()
	t.Cleanup(func() {
		for i := 0; i < 20; i++ {
			if err := os.RemoveAll(target); err == nil {
				return
			}
			time.Sleep(25 * time.Millisecond)
		}
	})
}

type mockDialog struct {
	openFn func(ctx context.Context, opts mygo.OpenDialogOptions) ([]string, error)
	saveFn func(ctx context.Context, opts mygo.SaveDialogOptions) (string, error)
}

func (m mockDialog) Open(ctx context.Context, opts mygo.OpenDialogOptions) ([]string, error) {
	if m.openFn == nil {
		return nil, nil
	}
	return m.openFn(ctx, opts)
}

func (m mockDialog) Save(ctx context.Context, opts mygo.SaveDialogOptions) (string, error) {
	if m.saveFn == nil {
		return "", nil
	}
	return m.saveFn(ctx, opts)
}

func newTestStore(t *testing.T) *store.Store {
	t.Helper()
	base := filepath.Join(t.TempDir(), "DMplan")
	registerTempCleanup(t, base)
	st, err := store.New(store.Config{BaseDir: base})
	if err != nil {
		t.Fatalf("store.New() error: %v", err)
	}
	return st
}

func TestGetPlatformInfo_MappingsAndJSONTags(t *testing.T) {
	cases := []struct {
		goos         string
		goarch       string
		wantPlatform string
		wantArch     string
	}{
		{"windows", "amd64", "win32", "x64"},
		{"windows", "386", "win32", "ia32"},
		{"linux", "amd64", "linux", "x64"},
		{"darwin", "arm64", "darwin", "arm64"},
	}

	for _, tc := range cases {
		st := newTestStore(t)
		api, err := NewDMplanAPI(Config{
			Store:      st,
			Dialog:     mockDialog{},
			OpenFolder: func(string) error { return nil },
			GOOS:       tc.goos,
			GOARCH:     tc.goarch,
		})
		if err != nil {
			t.Fatalf("NewDMplanAPI() error: %v", err)
		}

		info := api.GetPlatformInfo()
		if info.Platform != tc.wantPlatform {
			t.Fatalf("Platform(%s) = %q, want %q", tc.goos, info.Platform, tc.wantPlatform)
		}
		if info.Arch != tc.wantArch {
			t.Fatalf("Arch(%s) = %q, want %q", tc.goarch, info.Arch, tc.wantArch)
		}
		if info.UserDataPath != st.BaseDir() {
			t.Fatalf("UserDataPath = %q, want %q", info.UserDataPath, st.BaseDir())
		}
		if info.StoreFilePath != st.FilePath() {
			t.Fatalf("StoreFilePath = %q, want %q", info.StoreFilePath, st.FilePath())
		}
		if info.AppVersion != "1.0.6" {
			t.Fatalf("AppVersion = %q, want 1.0.6", info.AppVersion)
		}
		if info.IsElectron {
			t.Fatal("IsElectron = true, want false")
		}

		raw, err := json.Marshal(info)
		if err != nil {
			t.Fatalf("json.Marshal(PlatformInfo) error: %v", err)
		}
		var decoded map[string]any
		if err := json.Unmarshal(raw, &decoded); err != nil {
			t.Fatalf("json.Unmarshal error: %v", err)
		}
		for _, key := range []string{"platform", "arch", "userDataPath", "storeFilePath", "appVersion", "isElectron"} {
			if _, ok := decoded[key]; !ok {
				t.Fatalf("missing JSON key %q in %s", key, string(raw))
			}
		}
	}
}

func TestLoadAndSaveDatabase(t *testing.T) {
	st := newTestStore(t)
	api, err := NewDMplanAPI(Config{
		Store:      st,
		Dialog:     mockDialog{},
		OpenFolder: func(string) error { return nil },
	})
	if err != nil {
		t.Fatalf("NewDMplanAPI() error: %v", err)
	}

	initial, err := api.LoadDatabase()
	if err != nil {
		t.Fatalf("initial LoadDatabase() error: %v", err)
	}
	if initial != nil {
		t.Fatalf("initial LoadDatabase() = %q, want nil", *initial)
	}

	if _, err := api.SaveDatabase("{not-json"); err == nil {
		t.Fatal("SaveDatabase with invalid JSON expected error, got nil")
	}

	payload := `{"schemaVersion":1,"decks":[{"id":"deck-1"}],"cards":[]}`
	res, err := api.SaveDatabase(payload)
	if err != nil {
		t.Fatalf("SaveDatabase() error: %v", err)
	}
	if !res.Ok || res.Path != st.FilePath() {
		t.Fatalf("SaveResult = %+v, want Ok=true Path=%q", res, st.FilePath())
	}

	loaded, err := api.LoadDatabase()
	if err != nil {
		t.Fatalf("LoadDatabase() error: %v", err)
	}
	if loaded == nil || *loaded != payload {
		t.Fatalf("LoadDatabase() = %v, want %q", loaded, payload)
	}
}

func TestOpenDataFolder(t *testing.T) {
	nestedRoot := filepath.Join(t.TempDir(), "nested")
	registerTempCleanup(t, nestedRoot)
	base := filepath.Join(nestedRoot, "DMplan")
	st, err := store.New(store.Config{BaseDir: base})
	if err != nil {
		t.Fatalf("store.New() error: %v", err)
	}

	var openedDir string
	api, err := NewDMplanAPI(Config{
		Store:  st,
		Dialog: mockDialog{},
		OpenFolder: func(path string) error {
			openedDir = path
			return nil
		},
	})
	if err != nil {
		t.Fatalf("NewDMplanAPI() error: %v", err)
	}

	got, err := api.OpenDataFolder()
	if err != nil {
		t.Fatalf("OpenDataFolder() error: %v", err)
	}
	if got != base || openedDir != base {
		t.Fatalf("OpenDataFolder() = %q (opened %q), want %q", got, openedDir, base)
	}
	info, err := os.Stat(base)
	if err != nil || !info.IsDir() {
		t.Fatalf("expected directory %q to exist, stat=(%v, %v)", base, info, err)
	}

	// Propagates opener errors
	wantErr := errors.New("opener failed")
	apiErr, _ := NewDMplanAPI(Config{
		Store:      st,
		Dialog:     mockDialog{},
		OpenFolder: func(string) error { return wantErr },
	})
	if _, err := apiErr.OpenDataFolder(); !errors.Is(err, wantErr) {
		t.Fatalf("OpenDataFolder() error = %v, want %v", err, wantErr)
	}
}

func TestExportFile_DefaultsCancelAndWrite(t *testing.T) {
	st := newTestStore(t)
	var capturedOpts mygo.SaveDialogOptions

	// 1. Cancel case with defaults
	apiCancel, err := NewDMplanAPI(Config{
		Store:      st,
		OpenFolder: func(string) error { return nil },
		Dialog: mockDialog{
			saveFn: func(_ context.Context, opts mygo.SaveDialogOptions) (string, error) {
				capturedOpts = opts
				return "", nil
			},
		},
	})
	if err != nil {
		t.Fatalf("NewDMplanAPI() error: %v", err)
	}

	resCancel, err := apiCancel.ExportFile(context.Background(), ExportFileOptions{
		Content: `{"hello":"world"}`,
	})
	if err != nil {
		t.Fatalf("ExportFile(cancel) error: %v", err)
	}
	if !resCancel.Canceled || resCancel.FilePath != "" {
		t.Fatalf("ExportFile(cancel) = %+v", resCancel)
	}
	if capturedOpts.Title != "导出 DMplan 数据" {
		t.Fatalf("default Title = %q, want 导出 DMplan 数据", capturedOpts.Title)
	}
	if capturedOpts.DefaultPath != "dmplan-backup.json" {
		t.Fatalf("default DefaultPath = %q, want dmplan-backup.json", capturedOpts.DefaultPath)
	}
	wantFilters := []mygo.FileFilter{{Name: "JSON / Markdown / CSV", Extensions: []string{"json", "md", "csv", "tsv"}}}
	if !reflect.DeepEqual(capturedOpts.Filters, wantFilters) {
		t.Fatalf("default Filters = %+v, want %+v", capturedOpts.Filters, wantFilters)
	}

	rawCancel, err := json.Marshal(resCancel)
	if err != nil {
		t.Fatalf("json.Marshal error: %v", err)
	}
	if string(rawCancel) != `{"canceled":true}` {
		t.Fatalf("canceled JSON = %s, want {\"canceled\":true}", string(rawCancel))
	}

	// 2. Confirm write case with custom options
	targetPath := filepath.Join(t.TempDir(), "custom-export.md")
	apiSave, _ := NewDMplanAPI(Config{
		Store:      st,
		OpenFolder: func(string) error { return nil },
		Dialog: mockDialog{
			saveFn: func(_ context.Context, opts mygo.SaveDialogOptions) (string, error) {
				capturedOpts = opts
				return targetPath, nil
			},
		},
	})
	resSave, err := apiSave.ExportFile(context.Background(), ExportFileOptions{
		Title:       "导出牌组",
		DefaultName: "deck.md",
		Content:     "# 数学公式\n\n$$E=mc^2$$\n",
		Filters:     []FileFilter{{Name: "Markdown", Extensions: []string{"md"}}},
	})
	if err != nil {
		t.Fatalf("ExportFile(save) error: %v", err)
	}
	if resSave.Canceled || resSave.FilePath != targetPath {
		t.Fatalf("ExportFile(save) = %+v", resSave)
	}
	if capturedOpts.Title != "导出牌组" || capturedOpts.DefaultPath != "deck.md" {
		t.Fatalf("custom SaveDialogOptions not forwarded: %+v", capturedOpts)
	}
	written, err := os.ReadFile(targetPath)
	if err != nil {
		t.Fatalf("ReadFile(%q) error: %v", targetPath, err)
	}
	if string(written) != "# 数学公式\n\n$$E=mc^2$$\n" {
		t.Fatalf("exported content = %q", string(written))
	}
}

func TestImportFile_NilOptsCancelAndMultiFileRead(t *testing.T) {
	st := newTestStore(t)
	var capturedOpts mygo.OpenDialogOptions

	// 1. nil opts + cancel -> Files must marshal as [] not null
	apiCancel, err := NewDMplanAPI(Config{
		Store:      st,
		OpenFolder: func(string) error { return nil },
		Dialog: mockDialog{
			openFn: func(_ context.Context, opts mygo.OpenDialogOptions) ([]string, error) {
				capturedOpts = opts
				return nil, nil
			},
		},
	})
	if err != nil {
		t.Fatalf("NewDMplanAPI() error: %v", err)
	}

	resCancel, err := apiCancel.ImportFile(context.Background(), nil)
	if err != nil {
		t.Fatalf("ImportFile(nil, cancel) error: %v", err)
	}
	if !resCancel.Canceled || resCancel.Files == nil || len(resCancel.Files) != 0 {
		t.Fatalf("ImportFile(cancel) = %+v", resCancel)
	}
	if capturedOpts.Title != "导入学习资料或牌组" {
		t.Fatalf("default Title = %q", capturedOpts.Title)
	}
	if !capturedOpts.Multiple {
		t.Fatal("expected Multiple=true")
	}
	wantFilters := []mygo.FileFilter{{
		Name:       "支持的学习文件 (.md, .json, .csv, .tsv, .txt)",
		Extensions: []string{"md", "markdown", "json", "csv", "tsv", "txt"},
	}}
	if !reflect.DeepEqual(capturedOpts.Filters, wantFilters) {
		t.Fatalf("default Filters = %+v, want %+v", capturedOpts.Filters, wantFilters)
	}
	rawCancel, err := json.Marshal(resCancel)
	if err != nil {
		t.Fatalf("json.Marshal error: %v", err)
	}
	if string(rawCancel) != `{"canceled":true,"files":[]}` {
		t.Fatalf("canceled JSON = %s, want {\"canceled\":true,\"files\":[]}", string(rawCancel))
	}

	// 2. Multi-file read + custom filters
	dir := t.TempDir()
	f1 := filepath.Join(dir, "notes.md")
	f2 := filepath.Join(dir, "cards.csv")
	if err := os.WriteFile(f1, []byte("# 标题\n内容"), 0o644); err != nil {
		t.Fatalf("write f1: %v", err)
	}
	if err := os.WriteFile(f2, []byte("front,back\na,b\n"), 0o644); err != nil {
		t.Fatalf("write f2: %v", err)
	}

	apiImport, _ := NewDMplanAPI(Config{
		Store:      st,
		OpenFolder: func(string) error { return nil },
		Dialog: mockDialog{
			openFn: func(_ context.Context, opts mygo.OpenDialogOptions) ([]string, error) {
				capturedOpts = opts
				return []string{f1, f2}, nil
			},
		},
	})
	res, err := apiImport.ImportFile(context.Background(), &ImportFileOptions{
		Title:   "选择牌组文件",
		Filters: []FileFilter{{Name: "CSV", Extensions: []string{"csv"}}},
	})
	if err != nil {
		t.Fatalf("ImportFile(multi) error: %v", err)
	}
	if res.Canceled || len(res.Files) != 2 {
		t.Fatalf("ImportFile(multi) = %+v", res)
	}
	if capturedOpts.Title != "选择牌组文件" {
		t.Fatalf("custom Title = %q", capturedOpts.Title)
	}
	if res.Files[0].Name != "notes.md" || res.Files[0].Path != f1 || res.Files[0].Content != "# 标题\n内容" {
		t.Fatalf("Files[0] = %+v", res.Files[0])
	}
	if res.Files[1].Name != "cards.csv" || res.Files[1].Path != f2 || res.Files[1].Content != "front,back\na,b\n" {
		t.Fatalf("Files[1] = %+v", res.Files[1])
	}
}

func TestCheckForUpdatesAndOpenExternalURL(t *testing.T) {
	st := newTestStore(t)

	var currentPayload string
	var statusCode = http.StatusOK
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(statusCode)
		if currentPayload != "" {
			_, _ = w.Write([]byte(currentPayload))
		}
	}))
	defer srv.Close()

	var openedURL string
	api, err := NewDMplanAPI(Config{
		Store:         st,
		AppVersion:    "1.0.2",
		ReleaseAPIURL: srv.URL,
		HTTPClient:    srv.Client(),
		OpenExternal: func(u string) error {
			openedURL = u
			return nil
		},
	})
	if err != nil {
		t.Fatalf("NewDMplanAPI: %v", err)
	}

	// 1. Newer release available
	currentPayload = `{"tag_name":"v1.1.0","name":"DMplan v1.1.0","body":"- 新增打卡日历与动态教程","html_url":"https://github.com/dmouD/DMplan/releases/tag/v1.1.0","published_at":"2026-12-02T12:00:00Z"}`
	res, err := api.CheckForUpdates(context.Background())
	if err != nil {
		t.Fatalf("CheckForUpdates(newer) error: %v", err)
	}
	if !res.HasUpdate || res.LatestVersion != "1.1.0" || res.CurrentVersion != "1.0.2" {
		t.Fatalf("CheckForUpdates(newer) = %+v", res)
	}

	// 2. Same version -> HasUpdate false
	currentPayload = `{"tag_name":"v1.0.2","name":"DMplan v1.0.2","html_url":"https://github.com/dmouD/DMplan/releases/tag/v1.0.2"}`
	resSame, err := api.CheckForUpdates(context.Background())
	if err != nil {
		t.Fatalf("CheckForUpdates(same) error: %v", err)
	}
	if resSame.HasUpdate || resSame.LatestVersion != "1.0.2" {
		t.Fatalf("CheckForUpdates(same) = %+v", resSame)
	}

	// 3. 404 (no published release yet) -> graceful no-update
	statusCode = http.StatusNotFound
	currentPayload = `{"message":"Not Found"}`
	res404, err := api.CheckForUpdates(context.Background())
	if err != nil {
		t.Fatalf("CheckForUpdates(404) error: %v", err)
	}
	if res404.HasUpdate {
		t.Fatalf("CheckForUpdates(404) expected HasUpdate=false, got %+v", res404)
	}

	// 4. OpenExternalURL validates http/https and whitelisted AI Agent deep-link schemes
	if err := api.OpenExternalURL("https://github.com/dmouD/DMplan/releases"); err != nil {
		t.Fatalf("OpenExternalURL(https) error: %v", err)
	}
	if openedURL != "https://github.com/dmouD/DMplan/releases" {
		t.Fatalf("openedURL = %q", openedURL)
	}
	agentLinks := []string{
		"codex://new?prompt=hello",
		"claude://claude.ai/new?q=hello",
		"claude-cli://open?q=hello",
		"cursor://anysphere.cursor-deeplink/prompt?text=hello",
		"windsurf://cascade/newChat?prompt=hello",
		"ghapp://session/new?prompt=hello",
		"opencode://new-session?prompt=hello",
		"qoder://aicoding.aicoding-deeplink/chat?text=hello&mode=agent",
	}
	for _, link := range agentLinks {
		if err := api.OpenExternalURL(link); err != nil {
			t.Fatalf("OpenExternalURL(%q) error: %v", link, err)
		}
		if openedURL != link {
			t.Fatalf("openedURL = %q, want %q", openedURL, link)
		}
	}
	if err := api.OpenExternalURL("javascript:alert(1)"); err == nil {
		t.Fatal("expected OpenExternalURL to reject javascript: scheme")
	}
	if err := api.OpenExternalURL("file:///C:/Windows/win.ini"); err == nil {
		t.Fatal("expected OpenExternalURL to reject file: scheme")
	}
	if err := api.OpenExternalURL("data:text/html,<script>alert(1)</script>"); err == nil {
		t.Fatal("expected OpenExternalURL to reject data: scheme")
	}
}

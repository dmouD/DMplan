package app

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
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
		if info.AppVersion != "1.2.1" {
			t.Fatalf("AppVersion = %q, want 1.2.1", info.AppVersion)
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

func TestLoadDatabase_DamagedStoreIsNotFirstLaunch(t *testing.T) {
	for _, tc := range []struct {
		name    string
		primary string
		backup  string
	}{
		{"truncated primary only", `{"decks":[`, ""},
		{"damaged backup only", "", `{"cards":[`},
		{"both damaged", `{"decks":[`, "null"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			st := newTestStore(t)
			if err := os.MkdirAll(st.BaseDir(), 0o755); err != nil {
				t.Fatal(err)
			}
			for path, raw := range map[string]string{st.FilePath(): tc.primary, st.BackupFilePath(): tc.backup} {
				if raw != "" {
					if err := os.WriteFile(path, []byte(raw), 0o600); err != nil {
						t.Fatal(err)
					}
				}
			}
			api, err := NewDMplanAPI(Config{Store: st})
			if err != nil {
				t.Fatal(err)
			}
			// The desktop client immediately saves an empty database on (nil, nil).
			if raw, err := api.LoadDatabase(); err == nil || raw != nil {
				t.Fatalf("LoadDatabase() = %v, %v, want a read failure to protect the original files", raw, err)
			}
		})
	}
}

func TestLoadDatabase_RecoveryThenEditSurvivesRestart(t *testing.T) {
	st := newTestStore(t)
	open := func() *DMplanAPI {
		t.Helper()
		reopened, err := store.New(store.Config{BaseDir: st.BaseDir()})
		if err != nil {
			t.Fatal(err)
		}
		api, err := NewDMplanAPI(Config{Store: reopened})
		if err != nil {
			t.Fatal(err)
		}
		return api
	}
	if err := os.MkdirAll(st.BaseDir(), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(st.FilePath(), nil, 0o600); err != nil {
		t.Fatal(err)
	}
	if raw, err := open().LoadDatabase(); raw != nil || err == nil {
		t.Fatalf("zero-byte primary was treated as a new workspace: %v, %v", raw, err)
	}
	const backup = `{"decks":[{"id":"recovered"}],"cards":[]}`
	if err := os.WriteFile(st.BackupFilePath(), []byte(backup), 0o600); err != nil {
		t.Fatal(err)
	}
	api := open()
	if raw, err := api.LoadDatabase(); err != nil || raw == nil || *raw != backup {
		t.Fatalf("failed to recover the rolling backup: %v, %v", raw, err)
	}
	const edited = `{"decks":[{"id":"recovered"}],"cards":[{"id":"new"}]}`
	if _, err := api.SaveDatabase(edited); err != nil {
		t.Fatal(err)
	}
	if raw, err := open().LoadDatabase(); err != nil || raw == nil || *raw != edited {
		t.Fatalf("edit missing after restart: %v, %v", raw, err)
	}
	if raw, err := os.ReadFile(st.BackupFilePath()); err != nil || string(raw) != backup {
		t.Fatalf("lost the recovery copy: %q, %v", raw, err)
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
		Name:       "支持的学习与书籍文件 (.md, .mdx, .pdf, .epub, .json, .csv, .tsv, .txt)",
		Extensions: []string{"md", "mdx", "markdown", "pdf", "epub", "json", "csv", "tsv", "txt"},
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

func TestDMplanAPI_MediaStoreAndMarkdownImageIngest(t *testing.T) {
	baseDir, err := os.MkdirTemp("", "dmplan-media-test-*")
	if err != nil {
		t.Fatal(err)
	}
	registerTempCleanup(t, baseDir)

	notesDir, err := os.MkdirTemp("", "dmplan-md-ingest-*")
	if err != nil {
		t.Fatal(err)
	}
	registerTempCleanup(t, notesDir)

	assetsDir := filepath.Join(notesDir, "assets")
	if err := os.MkdirAll(assetsDir, 0o755); err != nil {
		t.Fatal(err)
	}
	svgBytes := []byte(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><rect width="100" height="50" fill="#14b886"/></svg>`)
	svgPath := filepath.Join(assetsDir, "arch diagram.svg")
	if err := os.WriteFile(svgPath, svgBytes, 0o644); err != nil {
		t.Fatal(err)
	}

	mdContent := strings.Join([]string{
		"# 第1章 处理器架构",
		"",
		"![架构图](./assets/arch%20diagram.svg)",
		"",
		"```markdown",
		"![代码块内不替换](./assets/arch%20diagram.svg)",
		"```",
	}, "\n")
	mdPath := filepath.Join(notesDir, "ch1.md")
	if err := os.WriteFile(mdPath, []byte(mdContent), 0o644); err != nil {
		t.Fatal(err)
	}

	st, err := store.New(store.Config{BaseDir: baseDir})
	if err != nil {
		t.Fatal(err)
	}
	api, err := NewDMplanAPI(Config{
		Store: st,
		Dialog: mockDialog{
			openFn: func(_ context.Context, _ mygo.OpenDialogOptions) ([]string, error) {
				return []string{mdPath}, nil
			},
		},
	})
	if err != nil {
		t.Fatal(err)
	}

	// 1. ImportFile ingests local relative SVG into media/ and rewrites only non-fenced Markdown link
	impRes, err := api.ImportFile(context.Background(), nil)
	if err != nil || impRes.Canceled || len(impRes.Files) != 1 {
		t.Fatalf("ImportFile unexpected: res=%+v err=%v", impRes, err)
	}
	gotMd := impRes.Files[0].Content
	if !strings.Contains(gotMd, "![架构图](dmplan-media://") {
		t.Fatalf("expected relative image rewritten to dmplan-media://, got:\n%s", gotMd)
	}
	if !strings.Contains(gotMd, "![代码块内不替换](./assets/arch%20diagram.svg)") {
		t.Fatalf("expected code-fence image untouched, got:\n%s", gotMd)
	}

	// 2. Direct SaveMedia + deduplication + LoadMedia + path-traversal rejection
	saved1, err := api.SaveMedia(SaveMediaRequest{
		FileName:   "diagram.svg",
		MimeType:   "image/svg+xml",
		DataBase64: base64.StdEncoding.EncodeToString(svgBytes),
	})
	if err != nil {
		t.Fatalf("SaveMedia error: %v", err)
	}
	if !strings.HasSuffix(saved1.MediaID, ".svg") || saved1.URI != "dmplan-media://"+saved1.MediaID {
		t.Fatalf("unexpected SaveMediaResult: %+v", saved1)
	}

	loaded, err := api.LoadMedia(saved1.MediaID)
	if err != nil || !loaded.Found || loaded.MimeType != "image/svg+xml" {
		t.Fatalf("LoadMedia unexpected: %+v err=%v", loaded, err)
	}
	decoded, _ := base64.StdEncoding.DecodeString(loaded.DataBase64)
	if string(decoded) != string(svgBytes) {
		t.Fatalf("LoadMedia content mismatch: %q", string(decoded))
	}

	if _, err := api.LoadMedia("../dmplan-store.json"); err == nil {
		t.Fatal("expected LoadMedia to reject path traversal ID")
	}

	// 3. ExportAllMedia + ImportMediaBatch round-trip into fresh Store
	bundle, err := api.ExportAllMedia()
	if err != nil || len(bundle) != 1 {
		t.Fatalf("ExportAllMedia unexpected: len=%d err=%v", len(bundle), err)
	}
	baseDir2, err := os.MkdirTemp("", "dmplan-media-restore-*")
	if err != nil {
		t.Fatal(err)
	}
	registerTempCleanup(t, baseDir2)
	st2, _ := store.New(store.Config{BaseDir: baseDir2})
	api2, _ := NewDMplanAPI(Config{Store: st2})
	count, err := api2.ImportMediaBatch(bundle)
	if err != nil || count != 1 {
		t.Fatalf("ImportMediaBatch count=%d err=%v", count, err)
	}
	restored, err := api2.LoadMedia(saved1.MediaID)
	if err != nil || !restored.Found {
		t.Fatalf("restored LoadMedia failed: %+v err=%v", restored, err)
	}

	// 4. Verify .pdf media persistence + .mdx image ingest + binary .pdf/.epub ImportFile Base64 transport
	pdfSample := []byte("%PDF-1.7\n1 0 obj<<>>endobj\n%%EOF")
	pdfSaved, err := api.SaveMedia(SaveMediaRequest{
		FileName:   "textbook.pdf",
		MimeType:   "application/pdf",
		DataBase64: base64.StdEncoding.EncodeToString(pdfSample),
	})
	if err != nil || !strings.HasSuffix(pdfSaved.MediaID, ".pdf") || pdfSaved.MimeType != "application/pdf" {
		t.Fatalf("SaveMedia(.pdf) unexpected: res=%+v err=%v", pdfSaved, err)
	}
	pdfLoaded, err := api.LoadMedia(pdfSaved.MediaID)
	if err != nil || !pdfLoaded.Found || pdfLoaded.MimeType != "application/pdf" {
		t.Fatalf("LoadMedia(.pdf) unexpected: res=%+v err=%v", pdfLoaded, err)
	}

	mdxPath := filepath.Join(notesDir, "chapter.mdx")
	if err := os.WriteFile(mdxPath, []byte("# MDX 章节\n\n![图](./assets/arch%20diagram.svg)\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	pdfDiskPath := filepath.Join(notesDir, "book.pdf")
	if err := os.WriteFile(pdfDiskPath, pdfSample, 0o644); err != nil {
		t.Fatal(err)
	}
	epubBytes := []byte("PK\x03\x04mock-epub-binary-\xff\xfe\x00")
	epubDiskPath := filepath.Join(notesDir, "novel.epub")
	if err := os.WriteFile(epubDiskPath, epubBytes, 0o644); err != nil {
		t.Fatal(err)
	}

	apiMulti, err := NewDMplanAPI(Config{
		Store: st,
		Dialog: mockDialog{
			openFn: func(_ context.Context, _ mygo.OpenDialogOptions) ([]string, error) {
				return []string{mdxPath, pdfDiskPath, epubDiskPath}, nil
			},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	multiRes, err := apiMulti.ImportFile(context.Background(), nil)
	if err != nil || multiRes.Canceled || len(multiRes.Files) != 3 {
		t.Fatalf("ImportFile(.mdx/.pdf/.epub) unexpected: res=%+v err=%v", multiRes, err)
	}
	if !strings.Contains(multiRes.Files[0].Content, "dmplan-media://") || multiRes.Files[0].DataBase64 != "" {
		t.Fatalf("expected .mdx local image rewritten & empty DataBase64, got: %+v", multiRes.Files[0])
	}
	if multiRes.Files[1].Content != "" || multiRes.Files[1].DataBase64 != "" || !strings.HasPrefix(multiRes.Files[1].MediaURI, "dmplan-media://") || multiRes.Files[1].ByteSize != int64(len(pdfSample)) {
		t.Fatalf("expected .pdf streamed directly to MediaURI with zero DataBase64 IPC, got: %+v", multiRes.Files[1])
	}
	if multiRes.Files[2].Content != "" || multiRes.Files[2].DataBase64 != base64.StdEncoding.EncodeToString(epubBytes) {
		t.Fatalf("expected .epub binary DataBase64 preserved, got: %+v", multiRes.Files[2])
	}

	// 5. Verify 500 MB PDF ceiling, chunked upload/read IPC, and >16 MB ImportFile direct-disk MediaURI fast-path
	if store.MaxMediaBytes != 500*1024*1024 {
		t.Fatalf("expected store.MaxMediaBytes = 500 MB, got %d", store.MaxMediaBytes)
	}

	chunkA := []byte("%PDF-1.7\n%chunk-A-header\n")
	chunkB := bytes.Repeat([]byte("DMPLAN-STREAM-BODY-"), 1024)
	chunkC := []byte("\n%%EOF\n")
	fullStreamed := append(append(append([]byte{}, chunkA...), chunkB...), chunkC...)

	beginRes, err := api.BeginMediaUpload(BeginMediaUploadRequest{
		FileName:      "large-textbook.pdf",
		MimeType:      "application/pdf",
		ExpectedBytes: int64(len(fullStreamed)),
	})
	if err != nil || beginRes.UploadID == "" || beginRes.MimeType != "application/pdf" {
		t.Fatalf("BeginMediaUpload unexpected: res=%+v err=%v", beginRes, err)
	}
	for _, part := range [][]byte{chunkA, chunkB, chunkC} {
		if _, err := api.AppendMediaChunk(AppendMediaChunkRequest{
			UploadID:    beginRes.UploadID,
			ChunkBase64: base64.StdEncoding.EncodeToString(part),
		}); err != nil {
			t.Fatalf("AppendMediaChunk error: %v", err)
		}
	}
	committed, err := api.CommitMediaUpload(beginRes.UploadID)
	if err != nil || !strings.HasSuffix(committed.MediaID, ".pdf") {
		t.Fatalf("CommitMediaUpload unexpected: res=%+v err=%v", committed, err)
	}

	metaRes, err := api.GetMediaMeta(committed.MediaID)
	if err != nil || !metaRes.Found || metaRes.Size != int64(len(fullStreamed)) {
		t.Fatalf("GetMediaMeta unexpected: res=%+v err=%v", metaRes, err)
	}

	var reassembled []byte
	for off := int64(0); off < metaRes.Size; {
		sliceRes, chunkErr := api.LoadMediaChunk(LoadMediaChunkRequest{
			MediaID: committed.MediaID,
			Offset:  off,
			Length:  4096,
		})
		if chunkErr != nil || !sliceRes.Found {
			t.Fatalf("LoadMediaChunk at %d failed: %+v err=%v", off, sliceRes, chunkErr)
		}
		decoded, decErr := base64.StdEncoding.DecodeString(sliceRes.ChunkBase64)
		if decErr != nil || len(decoded) == 0 {
			t.Fatalf("decode LoadMediaChunk failed: len=%d err=%v", len(decoded), decErr)
		}
		reassembled = append(reassembled, decoded...)
		off += int64(len(decoded))
	}
	if !bytes.Equal(reassembled, fullStreamed) {
		t.Fatalf("reassembled chunked PDF mismatch: got %d bytes, want %d", len(reassembled), len(fullStreamed))
	}

	// Reject > 500 MB ExpectedBytes upfront without creating temporary data
	if _, overErr := api.BeginMediaUpload(BeginMediaUploadRequest{
		FileName:      "oversized.pdf",
		MimeType:      "application/pdf",
		ExpectedBytes: 500*1024*1024 + 1,
	}); overErr == nil {
		t.Fatalf("expected BeginMediaUpload to reject > 500 MB payload")
	}

	// Verify > 16 MB PDF picked via ImportFile bypasses Base64 IPC string and populates MediaURI directly
	largePdfPath := filepath.Join(notesDir, "scanned-os-17mb.pdf")
	largePdfSize := int64(17 * 1024 * 1024)
	lf, err := os.Create(largePdfPath)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := lf.Write([]byte("%PDF-1.7\n")); err != nil {
		_ = lf.Close()
		t.Fatal(err)
	}
	if err := lf.Truncate(largePdfSize); err != nil {
		_ = lf.Close()
		t.Fatal(err)
	}
	if err := lf.Close(); err != nil {
		t.Fatal(err)
	}

	apiLargeImport, err := NewDMplanAPI(Config{
		Store: st,
		Dialog: mockDialog{
			openFn: func(_ context.Context, _ mygo.OpenDialogOptions) ([]string, error) {
				return []string{largePdfPath}, nil
			},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	largeImportRes, err := apiLargeImport.ImportFile(context.Background(), nil)
	if err != nil || largeImportRes.Canceled || len(largeImportRes.Files) != 1 {
		t.Fatalf("ImportFile(17MB .pdf) unexpected: res=%+v err=%v", largeImportRes, err)
	}
	gotLarge := largeImportRes.Files[0]
	if gotLarge.DataBase64 != "" || !strings.HasPrefix(gotLarge.MediaURI, "dmplan-media://") || gotLarge.ByteSize != largePdfSize {
		t.Fatalf("expected >16MB PDF to use direct MediaURI with empty DataBase64, got: MediaURI=%q ByteSize=%d DataBase64Len=%d", gotLarge.MediaURI, gotLarge.ByteSize, len(gotLarge.DataBase64))
	}
}

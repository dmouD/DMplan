package app

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/egoist/mygo"
)

func TestMirrorPrefixNormalizationAndValidation(t *testing.T) {
	validCases := []struct {
		in   string
		want string
	}{
		{"", ""},
		{"   ", ""},
		{"https://ghfast.top", "https://ghfast.top/"},
		{"https://ghfast.top/", "https://ghfast.top/"},
		{"https://proxy.example.com/fetch?url=", "https://proxy.example.com/fetch?url="},
		{"https://proxy.example.com/get?u={url}", "https://proxy.example.com/get?u={url}"},
		{"http://127.0.0.1:8080", "http://127.0.0.1:8080/"},
		{"http://localhost:9000/", "http://localhost:9000/"},
	}
	for _, tc := range validCases {
		got, err := normalizeMirrorPrefix(tc.in)
		if err != nil {
			t.Fatalf("normalizeMirrorPrefix(%q) unexpected error: %v", tc.in, err)
		}
		if got != tc.want {
			t.Fatalf("normalizeMirrorPrefix(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}

	applied, err := applyMirrorPrefix("https://ghfast.top", "https://github.com/dmouD/DMplan/releases/latest/download/update-windows-amd64.json")
	if err != nil {
		t.Fatalf("applyMirrorPrefix error: %v", err)
	}
	if applied != "https://ghfast.top/https://github.com/dmouD/DMplan/releases/latest/download/update-windows-amd64.json" {
		t.Fatalf("applyMirrorPrefix = %q", applied)
	}

	appliedTpl, err := applyMirrorPrefix("https://proxy.example.com/dl?target={url}", "https://github.com/dmouD/DMplan/a.tar.gz")
	if err != nil {
		t.Fatalf("applyMirrorPrefix(template) error: %v", err)
	}
	if appliedTpl != "https://proxy.example.com/dl?target=https://github.com/dmouD/DMplan/a.tar.gz" {
		t.Fatalf("applyMirrorPrefix(template) = %q", appliedTpl)
	}

	invalidCases := []string{
		"http://insecure.example.com/",
		"javascript:alert(1)",
		"file:///C:/Windows/win.ini",
		"not-a-url",
	}
	for _, raw := range invalidCases {
		if _, err := normalizeMirrorPrefix(raw); err == nil {
			t.Fatalf("normalizeMirrorPrefix(%q) expected error, got nil", raw)
		}
	}
}

func TestMirrorUpdateSource_FallbackHTMLRejectionAndCustomPriority(t *testing.T) {
	validManifest := `{"version":"1.0.4","notes":"## 1.0.4\n- 自动更新","url":"TARGET_ARCHIVE","size":11,"signature":"c2ln"}`

	var directHits, htmlHits, healthyHits, customHits atomic.Int32

	directSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		directHits.Add(1)
		w.WriteHeader(http.StatusServiceUnavailable)
	}))
	defer directSrv.Close()

	// Dead mirror returning HTTP 200 HTML error page must be skipped!
	htmlMirrorSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		htmlHits.Add(1)
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("<html><body>Mirror Temporarily Unavailable</body></html>"))
	}))
	defer htmlMirrorSrv.Close()

	var archiveTargetURL string
	healthyMirrorSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		healthyHits.Add(1)
		if strings.Contains(r.URL.Path, "update-windows-amd64.json") {
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(strings.ReplaceAll(validManifest, "TARGET_ARCHIVE", archiveTargetURL)))
			return
		}
		w.Header().Set("Content-Type", "application/gzip")
		_, _ = w.Write([]byte("archive-bin"))
	}))
	defer healthyMirrorSrv.Close()

	customMirrorSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		customHits.Add(1)
		if strings.Contains(r.URL.Path, "update-windows-amd64.json") {
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(strings.ReplaceAll(validManifest, "TARGET_ARCHIVE", archiveTargetURL)))
			return
		}
		w.Header().Set("Content-Type", "application/gzip")
		_, _ = w.Write([]byte("custom-arch"))
	}))
	defer customMirrorSrv.Close()

	archiveTargetURL = directSrv.URL + "/dmplan-1.0.4-windows-amd64.tar.gz"

	src := newMirrorUpdateSource("windows", "amd64", directSrv.Client())
	src.manifestURL = directSrv.URL + "/update-windows-amd64.json"
	src.mirrorPrefixes = []string{htmlMirrorSrv.URL + "/", healthyMirrorSrv.URL + "/"}

	// 1. Direct returns 503, htmlMirror returns 200 HTML -> falls through to healthyMirror!
	rc, err := src.Manifest(context.Background(), false)
	if err != nil {
		t.Fatalf("Manifest() fallback failed: %v", err)
	}
	body, _ := io.ReadAll(rc)
	rc.Close()
	if !strings.Contains(string(body), `"1.0.4"`) {
		t.Fatalf("unexpected manifest body: %s", string(body))
	}
	if directHits.Load() != 1 || htmlHits.Load() != 1 || healthyHits.Load() != 1 {
		t.Fatalf("expected direct=1 html=1 healthy=1, got direct=%d html=%d healthy=%d",
			directHits.Load(), htmlHits.Load(), healthyHits.Load())
	}
	if !strings.HasPrefix(src.LastRoute(), "mirror:") {
		t.Fatalf("LastRoute = %q, want mirror:*", src.LastRoute())
	}

	// 2. Open() should immediately prefer the winning healthyMirror without re-hitting direct!
	prevDirect := directHits.Load()
	stream, err := src.Open(context.Background(), archiveTargetURL)
	if err != nil {
		t.Fatalf("Open() failed: %v", err)
	}
	data, _ := io.ReadAll(stream)
	stream.Close()
	if string(data) != "archive-bin" {
		t.Fatalf("Open() data = %q, want archive-bin", string(data))
	}
	if directHits.Load() != prevDirect {
		t.Fatalf("expected Open() to reuse winning mirror without hitting direct again")
	}

	// 3. Configure custom mirror prefix -> custom accelerator is tried FIRST!
	cfg, err := src.Configure(UpdateConfigOptions{
		MirrorFallbackEnabled: true,
		CustomMirrorPrefix:    customMirrorSrv.URL,
	})
	if err != nil {
		t.Fatalf("Configure(custom) error: %v", err)
	}
	if cfg.CustomMirrorPrefix != customMirrorSrv.URL+"/" {
		t.Fatalf("normalized CustomMirrorPrefix = %q", cfg.CustomMirrorPrefix)
	}
	rc2, err := src.Manifest(context.Background(), false)
	if err != nil {
		t.Fatalf("Manifest(custom) error: %v", err)
	}
	rc2.Close()
	if customHits.Load() != 1 {
		t.Fatalf("expected customHits=1, got %d", customHits.Load())
	}
	if !strings.HasPrefix(src.LastRoute(), "custom-mirror:") {
		t.Fatalf("LastRoute(custom) = %q, want custom-mirror:*", src.LastRoute())
	}

	// 4. Disable mirror fallback and clear custom prefix -> direct 503 must NOT hit fallback mirrors!
	prevHealthy := healthyHits.Load()
	if _, err := src.Configure(UpdateConfigOptions{
		MirrorFallbackEnabled: false,
		CustomMirrorPrefix:    "",
	}); err != nil {
		t.Fatalf("Configure(direct-only) error: %v", err)
	}
	if _, err := src.Manifest(context.Background(), false); err == nil {
		t.Fatal("expected Manifest(direct-only) to fail when direct returns 503")
	}
	if healthyHits.Load() != prevHealthy {
		t.Fatalf("expected healthyMirror not to be called when MirrorFallbackEnabled=false")
	}
}

type fakePendingRelease struct {
	ver       string
	notes     string
	date      time.Time
	installFn func(ctx context.Context, progress func(downloaded, total int64)) error
}

func (f fakePendingRelease) Version() string { return f.ver }
func (f fakePendingRelease) Notes() string   { return f.notes }
func (f fakePendingRelease) Date() time.Time { return f.date }
func (f fakePendingRelease) Install(ctx context.Context, progress func(downloaded, total int64)) error {
	if f.installFn != nil {
		return f.installFn(ctx, progress)
	}
	return nil
}

type fakeUpdaterBackend struct {
	enabled    bool
	exePath    string
	src        mygo.UpdateSource
	checkFn    func(ctx context.Context) (pendingRelease, error)
	relaunched atomic.Int32
}

func (b *fakeUpdaterBackend) Enabled() bool                 { return b.enabled }
func (b *fakeUpdaterBackend) SetSource(s mygo.UpdateSource) { b.src = s }
func (b *fakeUpdaterBackend) Check(ctx context.Context) (pendingRelease, error) {
	if b.checkFn != nil {
		return b.checkFn(ctx)
	}
	return nil, nil
}
func (b *fakeUpdaterBackend) Relaunch() { b.relaunched.Add(1) }
func (b *fakeUpdaterBackend) ExecutablePath() (string, error) {
	return b.exePath, nil
}

func TestUpdaterController_CapabilityChecks(t *testing.T) {
	st := newTestStore(t)

	// 1. Windows standard DMplan.exe -> enabled
	winInstalled := &fakeUpdaterBackend{enabled: true, exePath: `C:\Users\Test\AppData\Local\Programs\DMplan\DMplan.exe`}
	api1, err := NewDMplanAPI(Config{
		Store:   st,
		GOOS:    "windows",
		GOARCH:  "amd64",
		updater: winInstalled,
	})
	if err != nil {
		t.Fatalf("NewDMplanAPI: %v", err)
	}
	if !api1.GetUpdateState().CanAutoUpdate {
		t.Fatalf("expected CanAutoUpdate=true for DMplan.exe, got %+v", api1.GetUpdateState())
	}

	// 2. Windows renamed portable exe -> graceful downgrade with rename guidance
	winPortable := &fakeUpdaterBackend{enabled: true, exePath: `C:\Users\Test\Desktop\dmplan-portable-1.0.4-amd64.exe`}
	api2, _ := NewDMplanAPI(Config{
		Store:   st,
		GOOS:    "windows",
		GOARCH:  "amd64",
		updater: winPortable,
	})
	st2 := api2.GetUpdateState()
	if st2.CanAutoUpdate || !strings.Contains(st2.DisabledReason, "DMplan.exe") {
		t.Fatalf("expected renamed portable exe to disable auto-update with guidance, got %+v", st2)
	}

	// 3. Linux /opt/dmplan/dmplan (.deb) -> graceful downgrade with .deb guidance
	linuxDeb := &fakeUpdaterBackend{enabled: false, exePath: "/opt/dmplan/dmplan"}
	api3, _ := NewDMplanAPI(Config{
		Store:   st,
		GOOS:    "linux",
		GOARCH:  "amd64",
		updater: linuxDeb,
	})
	st3 := api3.GetUpdateState()
	if st3.CanAutoUpdate || !strings.Contains(st3.DisabledReason, ".deb") {
		t.Fatalf("expected Linux /opt .deb install to disable auto-update with .deb guidance, got %+v", st3)
	}
}

func TestUpdaterController_CanceledWorkerLeavesRetryIntact(t *testing.T) {
	ctrl := newUpdaterController("windows", "amd64", "1.2.0", &fakeUpdaterBackend{enabled: true}, nil, func(UpdateState) {})
	first, cancelFirst := context.WithCancel(context.Background())
	defer cancelFirst()
	ctrl.cancelActive = cancelFirst
	ctrl.state.Phase = "downloading"
	ctrl.state.TargetVersion = "1.2.1"
	retrying := make(chan context.Context, 1)
	stop := make(chan struct{})
	defer close(stop)
	ctrl.pending = fakePendingRelease{
		ver: "1.2.1",
		installFn: func(ctx context.Context, progress func(int64, int64)) error {
			progress(25, 100)
			retrying <- ctx
			select {
			case <-ctx.Done():
			case <-stop:
			}
			return ctx.Err()
		},
	}
	var retryCtx context.Context
	// Delay the canceled worker's return until the retry is already making progress.
	ctrl.runInstallWorker(first, fakePendingRelease{
		ver: "1.2.1",
		installFn: func(ctx context.Context, _ func(int64, int64)) error {
			ctrl.CancelDownload()
			if _, err := ctrl.DownloadAndInstall(context.Background(), nil, nil); err != nil {
				t.Fatal(err)
			}
			select {
			case retryCtx = <-retrying:
			case <-time.After(2 * time.Second):
				t.Fatal("retry did not start")
			}
			return ctx.Err()
		},
	})
	if got := ctrl.State(); got.Phase != "downloading" || got.Percent != 25 {
		t.Errorf("canceled worker reset active retry: %+v", got)
	}
	ctrl.CancelDownload()
	if retryCtx.Err() != context.Canceled {
		t.Error("second cancellation did not reach the retry")
	}
}

func TestUpdaterController_CheckDuringDownloadKeepsRetryTarget(t *testing.T) {
	backend := &fakeUpdaterBackend{
		enabled: true,
		checkFn: func(context.Context) (pendingRelease, error) {
			return fakePendingRelease{ver: "1.2.2"}, nil
		},
	}
	ctrl := newUpdaterController("windows", "amd64", "1.2.0", backend, nil, func(UpdateState) {})
	ctrl.state.Phase = "downloading"
	ctrl.state.TargetVersion = "1.2.1"
	ctrl.pending = fakePendingRelease{ver: "1.2.1"}
	_, err := ctrl.Check(context.Background(), func(context.Context) (UpdateCheckResult, error) {
		return UpdateCheckResult{}, nil
	})
	if err != nil {
		t.Fatal(err)
	}
	available := ctrl.CancelDownload()
	if got := ctrl.pending.Version(); got != available.TargetVersion {
		t.Fatalf("retry would download %q but the dialog offers %q", got, available.TargetVersion)
	}
}

func TestUpdaterController_LateCheckKeepsNewerResult(t *testing.T) {
	var checks int
	backend := &fakeUpdaterBackend{
		enabled: true,
		checkFn: func(context.Context) (pendingRelease, error) {
			checks++
			if checks == 1 {
				return fakePendingRelease{ver: "1.2.1"}, nil
			}
			return fakePendingRelease{ver: "1.2.2"}, nil
		},
	}
	ctrl := newUpdaterController("windows", "amd64", "1.2.0", backend, nil, func(UpdateState) {})
	ctx := context.Background()
	_, err := ctrl.Check(ctx, func(context.Context) (UpdateCheckResult, error) {
		// A manual check completes while the startup check is still fetching notes.
		return ctrl.Check(ctx, func(context.Context) (UpdateCheckResult, error) {
			return UpdateCheckResult{}, nil
		})
	})
	if err != nil {
		t.Fatal(err)
	}
	if got := ctrl.State(); got.TargetVersion != "1.2.2" || ctrl.pending.Version() != "1.2.2" {
		t.Fatalf("late check replaced the newer result: %+v", got)
	}
}

func TestUpdaterController_DownloadCancelAndRelaunchFlow(t *testing.T) {
	st := newTestStore(t)

	// Mock GitHub Releases API to test release notes enrichment
	apiSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"tag_name":"v1.0.4","name":"DMplan v1.0.4 正式版","body":"## 更新亮点\n- 支持应用内自动更新","html_url":"https://github.com/dmouD/DMplan/releases/tag/v1.0.4"}`))
	}))
	defer apiSrv.Close()

	blockCancelCh := make(chan struct{})
	installStartedCh := make(chan struct{}, 1)
	var attempt atomic.Int32

	backend := &fakeUpdaterBackend{
		enabled: true,
		exePath: `C:\Users\Test\AppData\Local\Programs\DMplan\DMplan.exe`,
		checkFn: func(_ context.Context) (pendingRelease, error) {
			return fakePendingRelease{
				ver:   "1.0.4",
				notes: "fallback notes",
				date:  time.Date(2026, 12, 3, 0, 0, 0, 0, time.UTC),
				installFn: func(ctx context.Context, progress func(downloaded, total int64)) error {
					cur := attempt.Add(1)
					if cur == 1 {
						progress(250, 1000)
						installStartedCh <- struct{}{}
						select {
						case <-ctx.Done():
							return ctx.Err()
						case <-blockCancelCh:
							return nil
						}
					}
					progress(0, 1000)
					progress(500, 1000)
					progress(1000, 1000)
					return nil
				},
			}, nil
		},
	}

	var mu sync.Mutex
	var events []UpdateState
	readyCh := make(chan UpdateState, 2)

	api, err := NewDMplanAPI(Config{
		Store:         st,
		AppVersion:    "1.0.3",
		GOOS:          "windows",
		GOARCH:        "amd64",
		ReleaseAPIURL: apiSrv.URL,
		HTTPClient:    apiSrv.Client(),
		updater:       backend,
		emitUpdate: func(s UpdateState) {
			mu.Lock()
			events = append(events, s)
			mu.Unlock()
			if s.Phase == "ready" {
				select {
				case readyCh <- s:
				default:
				}
			}
		},
	})
	if err != nil {
		t.Fatalf("NewDMplanAPI: %v", err)
	}
	api.updaterCtrl.relaunchDelay = 0

	// 1. CheckForUpdates finds v1.0.4 and enriches GitHub release notes
	checkRes, err := api.CheckForUpdates(context.Background())
	if err != nil {
		t.Fatalf("CheckForUpdates error: %v", err)
	}
	if !checkRes.HasUpdate || !checkRes.CanAutoUpdate || checkRes.LatestVersion != "1.0.4" {
		t.Fatalf("unexpected checkRes: %+v", checkRes)
	}
	if !strings.Contains(checkRes.ReleaseNotes, "支持应用内自动更新") {
		t.Fatalf("expected enriched GitHub release notes, got %q", checkRes.ReleaseNotes)
	}

	// Relaunch before ready must fail
	if err := api.RelaunchToApplyUpdate(); err == nil {
		t.Fatal("expected RelaunchToApplyUpdate to fail before update is ready")
	}

	// 2. Start silent background download, then cancel mid-flight
	dlState, err := api.DownloadAndInstallUpdate(context.Background(), &DownloadUpdateOptions{Silent: true})
	if err != nil {
		t.Fatalf("DownloadAndInstallUpdate(silent) error: %v", err)
	}
	if dlState.Phase != "downloading" || !dlState.Silent {
		t.Fatalf("expected downloading+silent state, got %+v", dlState)
	}

	select {
	case <-installStartedCh:
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for first download attempt to start")
	}

	// Promoting active silent download to foreground does not duplicate download
	promoState, err := api.DownloadAndInstallUpdate(context.Background(), &DownloadUpdateOptions{Silent: false})
	if err != nil {
		t.Fatalf("DownloadAndInstallUpdate(promote) error: %v", err)
	}
	if promoState.Silent {
		t.Fatalf("expected promoted state to have Silent=false, got %+v", promoState)
	}

	canceledState := api.CancelUpdateDownload()
	if canceledState.Phase != "available" {
		t.Fatalf("expected canceled phase=available, got %+v", canceledState)
	}

	// 3. Retry download -> completes and transitions to ready
	_, err = api.DownloadAndInstallUpdate(context.Background(), &DownloadUpdateOptions{Silent: false})
	if err != nil {
		t.Fatalf("DownloadAndInstallUpdate(retry) error: %v", err)
	}

	select {
	case rdy := <-readyCh:
		if !rdy.InstalledReady || rdy.Percent != 100 || rdy.TargetVersion != "1.0.4" {
			t.Fatalf("unexpected ready state: %+v", rdy)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for ready state")
	}

	// 4. RelaunchToApplyUpdate invokes backend.Relaunch()
	if err := api.RelaunchToApplyUpdate(); err != nil {
		t.Fatalf("RelaunchToApplyUpdate error: %v", err)
	}
	if backend.relaunched.Load() != 1 {
		t.Fatalf("expected Relaunch() called once, got %d", backend.relaunched.Load())
	}

	mu.Lock()
	defer mu.Unlock()
	if len(events) < 3 {
		t.Fatalf("expected multiple state broadcast events, got %d", len(events))
	}
}

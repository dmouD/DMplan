package app

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/netproxy"
)

const (
	defaultGitHubRepo      = "dmouD/DMplan"
	maxManifestBytes       = 1 << 20
	mirrorProbeTimeout     = 14 * time.Second
	mirrorHeaderTimeout    = 18 * time.Second
	mirrorBodyStallTimeout = 60 * time.Second
	progressEmitInterval   = 90 * time.Millisecond
)

// defaultCNMirrorPrefixes lists community GitHub release proxy prefixes tried
// only when direct GitHub access fails and mirror fallback is enabled.
// All update archives and deltas are cryptographically verified locally against
// the compiled-in Ed25519 public key before installation, so an untrusted or
// corrupted mirror cannot tamper with the application.
var defaultCNMirrorPrefixes = []string{
	"https://gh-proxy.com/",
	"https://ghfast.top/",
	"https://ghproxy.net/",
}

// UpdateConfigOptions configures built-in China mirror fallback and an optional
// user-provided GitHub accelerator prefix for auto-updates.
type UpdateConfigOptions struct {
	MirrorFallbackEnabled bool   `json:"mirrorFallbackEnabled"`
	CustomMirrorPrefix    string `json:"customMirrorPrefix"`
}

// DownloadUpdateOptions controls interactive vs silent background downloads.
type DownloadUpdateOptions struct {
	Silent bool `json:"silent"`
}

// UpdateState snapshots the live lifecycle state of an in-app update. It is
// returned by updater IPC methods and pushed in real time via UpdateStateEvent.
type UpdateState struct {
	Phase           string `json:"phase"`
	CurrentVersion  string `json:"currentVersion"`
	TargetVersion   string `json:"targetVersion,omitempty"`
	ReleaseName     string `json:"releaseName,omitempty"`
	ReleaseNotes    string `json:"releaseNotes,omitempty"`
	ReleaseURL      string `json:"releaseUrl,omitempty"`
	CanAutoUpdate   bool   `json:"canAutoUpdate"`
	DisabledReason  string `json:"disabledReason,omitempty"`
	DownloadedBytes int64  `json:"downloadedBytes"`
	TotalBytes      int64  `json:"totalBytes"`
	Percent         int    `json:"percent"`
	Route           string `json:"route,omitempty"`
	Silent          bool   `json:"silent"`
	InstalledReady  bool   `json:"installedReady"`
	ErrorMessage    string `json:"errorMessage,omitempty"`
}

// UpdateStateEvent broadcasts live auto-update state and download progress to all pages.
var UpdateStateEvent = mygo.NewEvent[UpdateState]("update-state")

// pendingRelease abstracts *mygo.Update for unit testing.
type pendingRelease interface {
	Version() string
	Notes() string
	Date() time.Time
	Install(ctx context.Context, progress func(downloaded, total int64)) error
}

type mygoPendingRelease struct {
	up *mygo.Update
}

func (r mygoPendingRelease) Version() string { return r.up.Version }
func (r mygoPendingRelease) Notes() string   { return r.up.Notes }
func (r mygoPendingRelease) Date() time.Time { return r.up.Date }
func (r mygoPendingRelease) Install(ctx context.Context, progress func(downloaded, total int64)) error {
	return r.up.Install(ctx, progress)
}

// updaterBackend abstracts mygo.Updater and mygo.App.Relaunch for testability.
type updaterBackend interface {
	Enabled() bool
	SetSource(src mygo.UpdateSource)
	Check(ctx context.Context) (pendingRelease, error)
	Relaunch()
	ExecutablePath() (string, error)
}

type realMyGoUpdaterBackend struct{}

func (realMyGoUpdaterBackend) Enabled() bool {
	return mygo.Updater.Enabled()
}

func (realMyGoUpdaterBackend) SetSource(src mygo.UpdateSource) {
	mygo.Updater.SetSource(src)
}

func (realMyGoUpdaterBackend) Check(ctx context.Context) (pendingRelease, error) {
	up, err := mygo.Updater.Check(ctx)
	if err != nil || up == nil {
		return nil, err
	}
	return mygoPendingRelease{up: up}, nil
}

func (realMyGoUpdaterBackend) Relaunch() {
	mygo.App.Relaunch()
}

func (realMyGoUpdaterBackend) ExecutablePath() (string, error) {
	return os.Executable()
}

type routeCandidate struct {
	url    string
	label  string
	prefix string // "" for direct
}

// mirrorUpdateSource implements mygo.UpdateSource with direct GitHub access,
// user-configurable accelerator prefix, and automatic China mirror fallback.
type mirrorUpdateSource struct {
	mu                    sync.RWMutex
	mirrorFallbackEnabled bool
	customMirrorPrefix    string
	mirrorPrefixes        []string
	manifestURL           string
	httpClient            *http.Client
	preferredPrefix       string
	failedPrefixes        map[string]bool
	lastRoute             string
	onRouteSelected       func(route string)
}

func newMirrorUpdateSource(goos, goarch string, client *http.Client) *mirrorUpdateSource {
	if goos == "" {
		goos = runtime.GOOS
	}
	if goarch == "" {
		goarch = runtime.GOARCH
	}
	if client == nil {
		tr := netproxy.Transport().Clone()
		tr.ResponseHeaderTimeout = mirrorHeaderTimeout
		client = &http.Client{Transport: tr}
	}
	manifestURL := fmt.Sprintf(
		"https://github.com/%s/releases/latest/download/update-%s-%s.json",
		defaultGitHubRepo,
		goos,
		goarch,
	)
	prefixes := make([]string, len(defaultCNMirrorPrefixes))
	copy(prefixes, defaultCNMirrorPrefixes)
	return &mirrorUpdateSource{
		mirrorFallbackEnabled: true,
		mirrorPrefixes:        prefixes,
		manifestURL:           manifestURL,
		httpClient:            client,
		failedPrefixes:        map[string]bool{},
	}
}

func (s *mirrorUpdateSource) Configure(opts UpdateConfigOptions) (UpdateConfigOptions, error) {
	cleanPrefix, err := normalizeMirrorPrefix(opts.CustomMirrorPrefix)
	if err != nil {
		return UpdateConfigOptions{}, err
	}
	s.mu.Lock()
	s.mirrorFallbackEnabled = opts.MirrorFallbackEnabled
	s.customMirrorPrefix = cleanPrefix
	s.preferredPrefix = ""
	s.failedPrefixes = map[string]bool{}
	s.mu.Unlock()
	return UpdateConfigOptions{
		MirrorFallbackEnabled: opts.MirrorFallbackEnabled,
		CustomMirrorPrefix:    cleanPrefix,
	}, nil
}

func (s *mirrorUpdateSource) CurrentConfig() UpdateConfigOptions {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return UpdateConfigOptions{
		MirrorFallbackEnabled: s.mirrorFallbackEnabled,
		CustomMirrorPrefix:    s.customMirrorPrefix,
	}
}

func (s *mirrorUpdateSource) LastRoute() string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.lastRoute
}

func (s *mirrorUpdateSource) MarkCurrentMirrorFailed() (retriable bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.preferredPrefix != "" {
		s.failedPrefixes[s.preferredPrefix] = true
		s.preferredPrefix = ""
		return true
	}
	return false
}

func (s *mirrorUpdateSource) buildCandidates(targetURL string, preferWinning bool) []routeCandidate {
	s.mu.RLock()
	fallbackOn := s.mirrorFallbackEnabled
	customPrefix := s.customMirrorPrefix
	preferred := s.preferredPrefix
	failed := make(map[string]bool, len(s.failedPrefixes))
	for k, v := range s.failedPrefixes {
		failed[k] = v
	}
	mirrors := append([]string(nil), s.mirrorPrefixes...)
	s.mu.RUnlock()

	seen := map[string]bool{}
	var out []routeCandidate

	appendPrefix := func(prefix, kind string) {
		if prefix == "" || failed[prefix] {
			return
		}
		rewritten, err := applyMirrorPrefix(prefix, targetURL)
		if err != nil || rewritten == "" || seen[rewritten] {
			return
		}
		seen[rewritten] = true
		out = append(out, routeCandidate{
			url:    rewritten,
			label:  formatRouteLabel(kind, prefix),
			prefix: prefix,
		})
	}

	appendDirect := func() {
		if targetURL == "" || seen[targetURL] {
			return
		}
		seen[targetURL] = true
		out = append(out, routeCandidate{
			url:    targetURL,
			label:  "direct",
			prefix: "",
		})
	}

	if preferWinning && preferred != "" && !failed[preferred] {
		kind := "mirror"
		if preferred == customPrefix {
			kind = "custom-mirror"
		}
		appendPrefix(preferred, kind)
	}

	if customPrefix != "" {
		appendPrefix(customPrefix, "custom-mirror")
	}

	appendDirect()

	if fallbackOn && shouldApplyBuiltinMirrors(targetURL, mirrors) {
		for _, p := range mirrors {
			appendPrefix(p, "mirror")
		}
	}

	return out
}

func shouldApplyBuiltinMirrors(targetURL string, mirrors []string) bool {
	u, err := url.Parse(targetURL)
	if err != nil {
		return false
	}
	host := strings.ToLower(u.Hostname())
	if host == "github.com" || strings.HasSuffix(host, ".githubusercontent.com") {
		return true
	}
	// Allow loopback test mirrors to wrap loopback targets in unit tests.
	if isLoopbackHost(host) {
		for _, m := range mirrors {
			if mu, err := url.Parse(m); err == nil && isLoopbackHost(mu.Hostname()) {
				return true
			}
		}
	}
	return false
}

func (s *mirrorUpdateSource) recordRoute(cand routeCandidate) {
	s.mu.Lock()
	s.lastRoute = cand.label
	s.preferredPrefix = cand.prefix
	cb := s.onRouteSelected
	s.mu.Unlock()
	if cb != nil {
		cb(cand.label)
	}
}

type manifestProbe struct {
	Version   string `json:"version"`
	URL       string `json:"url"`
	Signature string `json:"signature"`
}

// Manifest fetches update-<goos>-<goarch>.json across configured routes,
// validating that the response is well-formed JSON (rejecting HTML mirror error
// pages that return HTTP 200).
func (s *mirrorUpdateSource) Manifest(ctx context.Context, _ bool) (io.ReadCloser, error) {
	s.mu.RLock()
	targetURL := s.manifestURL
	client := s.httpClient
	s.mu.RUnlock()

	candidates := s.buildCandidates(targetURL, false)
	if len(candidates) == 0 {
		return nil, errors.New("no update routes available")
	}

	var lastErr error
	for _, cand := range candidates {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		reqCtx, cancel := context.WithTimeout(ctx, mirrorProbeTimeout)
		req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, cand.url, nil)
		if err != nil {
			cancel()
			lastErr = err
			continue
		}
		req.Header.Set("User-Agent", "mygo-updater")
		req.Header.Set("Accept", "application/json")

		resp, err := client.Do(req)
		if err != nil {
			cancel()
			lastErr = err
			continue
		}

		raw, readErr := io.ReadAll(io.LimitReader(resp.Body, maxManifestBytes+1))
		resp.Body.Close()
		cancel()

		if resp.StatusCode != http.StatusOK {
			lastErr = fmt.Errorf("GET %s: HTTP %d", cand.label, resp.StatusCode)
			continue
		}
		if readErr != nil {
			lastErr = readErr
			continue
		}
		if len(raw) > maxManifestBytes {
			lastErr = fmt.Errorf("manifest from %s exceeded %d bytes", cand.label, maxManifestBytes)
			continue
		}

		var probe manifestProbe
		if err := json.Unmarshal(raw, &probe); err != nil ||
			strings.TrimSpace(probe.Version) == "" ||
			strings.TrimSpace(probe.URL) == "" ||
			strings.TrimSpace(probe.Signature) == "" {
			lastErr = fmt.Errorf("invalid manifest payload from %s", cand.label)
			continue
		}
		if !isSafeUpdateURL(probe.URL) {
			lastErr = fmt.Errorf("unsafe archive url in manifest from %s", cand.label)
			continue
		}

		s.recordRoute(cand)
		return io.NopCloser(bytes.NewReader(raw)), nil
	}

	if lastErr == nil {
		lastErr = errors.New("failed to fetch update manifest")
	}
	return nil, lastErr
}

// Open streams an update archive or delta from the best available route,
// rejecting HTML error pages and guarding against stalled connections.
func (s *mirrorUpdateSource) Open(ctx context.Context, rawURL string) (io.ReadCloser, error) {
	if !isSafeUpdateURL(rawURL) {
		return nil, fmt.Errorf("refusing to download %s: updates require HTTPS", rawURL)
	}

	s.mu.RLock()
	client := s.httpClient
	s.mu.RUnlock()

	candidates := s.buildCandidates(rawURL, true)
	if len(candidates) == 0 {
		return nil, errors.New("no download routes available")
	}

	var lastErr error
	for _, cand := range candidates {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		reqCtx, cancel := context.WithCancel(ctx)
		req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, cand.url, nil)
		if err != nil {
			cancel()
			lastErr = err
			continue
		}
		req.Header.Set("User-Agent", "mygo-updater")

		// Apply a bounded header handshake deadline without bounding the full download body.
		headerTimer := time.AfterFunc(mirrorHeaderTimeout, cancel)
		resp, err := client.Do(req)
		headerTimer.Stop()
		if err != nil {
			cancel()
			lastErr = err
			continue
		}

		contentType := strings.ToLower(resp.Header.Get("Content-Type"))
		if resp.StatusCode != http.StatusOK || strings.Contains(contentType, "text/html") {
			resp.Body.Close()
			cancel()
			if resp.StatusCode != http.StatusOK {
				lastErr = fmt.Errorf("GET %s: HTTP %d", cand.label, resp.StatusCode)
			} else {
				lastErr = fmt.Errorf("GET %s: unexpected HTML response", cand.label)
			}
			continue
		}

		s.recordRoute(cand)
		return newWatchdogReadCloser(resp.Body, cancel, mirrorBodyStallTimeout), nil
	}

	if lastErr == nil {
		lastErr = errors.New("failed to download update archive")
	}
	return nil, lastErr
}

type watchdogReadCloser struct {
	body    io.ReadCloser
	cancel  context.CancelFunc
	timeout time.Duration
	last    atomic.Int64
	done    atomic.Bool
	timer   *time.Timer
}

func newWatchdogReadCloser(body io.ReadCloser, cancel context.CancelFunc, timeout time.Duration) *watchdogReadCloser {
	w := &watchdogReadCloser{
		body:    body,
		cancel:  cancel,
		timeout: timeout,
	}
	w.last.Store(time.Now().UnixNano())
	w.timer = time.AfterFunc(timeout/4, w.check)
	return w
}

func (w *watchdogReadCloser) check() {
	if w.done.Load() {
		return
	}
	elapsed := time.Since(time.Unix(0, w.last.Load()))
	if elapsed >= w.timeout {
		w.cancel()
		return
	}
	w.timer.Reset(max(w.timeout-elapsed, time.Second))
}

func (w *watchdogReadCloser) Read(p []byte) (int, error) {
	n, err := w.body.Read(p)
	if n > 0 {
		w.last.Store(time.Now().UnixNano())
	}
	return n, err
}

func (w *watchdogReadCloser) Close() error {
	w.done.Store(true)
	w.timer.Stop()
	err := w.body.Close()
	w.cancel()
	return err
}

func normalizeMirrorPrefix(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", nil
	}
	probe := strings.ReplaceAll(trimmed, "{url}", "https://github.com/dmouD/DMplan")
	u, err := url.Parse(probe)
	if err != nil || u.Host == "" {
		return "", errors.New("自定义加速前缀格式无效，请输入有效的 https:// 加速地址")
	}
	scheme := strings.ToLower(u.Scheme)
	if scheme != "https" && !(scheme == "http" && isLoopbackHost(u.Hostname())) {
		return "", errors.New("自定义加速前缀仅支持 https:// 协议以保障安全")
	}
	if !strings.Contains(trimmed, "{url}") && !strings.HasSuffix(trimmed, "/") && !strings.HasSuffix(trimmed, "=") {
		trimmed += "/"
	}
	return trimmed, nil
}

func applyMirrorPrefix(prefix, targetURL string) (string, error) {
	norm, err := normalizeMirrorPrefix(prefix)
	if err != nil || norm == "" {
		return "", err
	}
	if strings.Contains(norm, "{url}") {
		return strings.ReplaceAll(norm, "{url}", targetURL), nil
	}
	return norm + targetURL, nil
}

func formatRouteLabel(kind, prefix string) string {
	probe := strings.ReplaceAll(prefix, "{url}", "https://github.com")
	u, err := url.Parse(probe)
	if err != nil || u.Host == "" {
		return kind
	}
	return kind + ":" + u.Host
}

func isSafeUpdateURL(rawURL string) bool {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil || u.Host == "" {
		return false
	}
	scheme := strings.ToLower(u.Scheme)
	return scheme == "https" || (scheme == "http" && isLoopbackHost(u.Hostname()))
}

func isLoopbackHost(host string) bool {
	h := strings.ToLower(strings.TrimSpace(host))
	if h == "localhost" {
		return true
	}
	ip := net.ParseIP(h)
	return ip != nil && ip.IsLoopback()
}

// updaterController manages DMplan's auto-update capability detection, state
// transitions, background download cancellation, and restart handoff.
type updaterController struct {
	mu               sync.Mutex
	backend          updaterBackend
	source           *mirrorUpdateSource
	goos             string
	currentVersion   string
	emitState        func(UpdateState)
	pending          pendingRelease
	installedVersion string
	cancelActive     context.CancelFunc
	state            UpdateState
	relaunchDelay    time.Duration
}

func newUpdaterController(
	goos, goarch, appVersion string,
	backend updaterBackend,
	source *mirrorUpdateSource,
	emitState func(UpdateState),
) *updaterController {
	if backend == nil {
		backend = realMyGoUpdaterBackend{}
	}
	if source == nil {
		source = newMirrorUpdateSource(goos, goarch, nil)
	}
	if emitState == nil {
		emitState = func(st UpdateState) {
			_ = UpdateStateEvent.Broadcast(st)
		}
	}

	ctrl := &updaterController{
		backend:        backend,
		source:         source,
		goos:           goos,
		currentVersion: normalizeVersion(appVersion),
		emitState:      emitState,
		relaunchDelay:  90 * time.Millisecond,
	}

	source.onRouteSelected = func(route string) {
		ctrl.mu.Lock()
		if ctrl.state.Route != route {
			ctrl.state.Route = route
			snap := ctrl.state
			ctrl.mu.Unlock()
			ctrl.emitState(snap)
			return
		}
		ctrl.mu.Unlock()
	}

	canAuto, reason := ctrl.evaluateCapability()
	ctrl.state = UpdateState{
		Phase:          "idle",
		CurrentVersion: ctrl.currentVersion,
		CanAutoUpdate:  canAuto,
		DisabledReason: reason,
	}

	if backend.Enabled() {
		backend.SetSource(source)
	}
	return ctrl
}

func (c *updaterController) evaluateCapability() (bool, string) {
	if !c.backend.Enabled() {
		if c.goos == "linux" {
			if exe, err := c.backend.ExecutablePath(); err == nil && strings.HasPrefix(filepath.ToSlash(filepath.Clean(exe)), "/opt/") {
				return false, "当前为系统包管理器（.deb）安装目录，请通过 .deb 安装包更新"
			}
		}
		return false, "当前运行构建未启用内置签名自动更新，请前往 GitHub 手动下载"
	}

	if c.goos == "windows" {
		if exe, err := c.backend.ExecutablePath(); err == nil && exe != "" {
			base := filepath.Base(exe)
			if !strings.EqualFold(base, "DMplan.exe") {
				return false, fmt.Sprintf("当前以便携文件名（%s）运行，重命名为 DMplan.exe 放入独立目录或使用安装版即可启用自动更新", base)
			}
		}
	}

	return true, ""
}

func (c *updaterController) Configure(opts UpdateConfigOptions) (UpdateConfigOptions, error) {
	return c.source.Configure(opts)
}

func (c *updaterController) State() UpdateState {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.state
}

func (c *updaterController) updateStateLocked(mutate func(s *UpdateState)) UpdateState {
	mutate(&c.state)
	return c.state
}

// Check queries the signed native updater when supported, enriching release
// notes/URL via GitHub Releases API when reachable, or falling back gracefully
// to GitHub Releases API when native auto-update is unavailable.
func (c *updaterController) Check(
	ctx context.Context,
	fetchGitHubAPI func(context.Context) (UpdateCheckResult, error),
) (UpdateCheckResult, error) {
	canAuto, disabledReason := c.evaluateCapability()
	c.mu.Lock()
	wasBusy := c.state.Phase == "downloading" || c.state.Phase == "installing"
	installedVer := c.installedVersion
	if !wasBusy {
		c.state.CanAutoUpdate = canAuto
		c.state.DisabledReason = disabledReason
		if c.state.Phase != "ready" {
			c.state.Phase = "checking"
			c.state.ErrorMessage = ""
		}
	}
	snap := c.state
	c.mu.Unlock()
	if !wasBusy {
		c.emitState(snap)
	}

	if !canAuto {
		res, err := fetchGitHubAPI(ctx)
		res.CanAutoUpdate = false
		res.AutoUpdateDisabledNote = disabledReason
		c.mu.Lock()
		if !wasBusy && c.state.Phase != "ready" {
			if err != nil {
				c.state.Phase = "idle"
			} else if res.HasUpdate {
				c.state.Phase = "available"
				c.state.TargetVersion = res.LatestVersion
				c.state.ReleaseName = res.ReleaseName
				c.state.ReleaseNotes = res.ReleaseNotes
				c.state.ReleaseURL = res.ReleaseURL
			} else {
				c.state.Phase = "idle"
			}
			snap = c.state
		}
		c.mu.Unlock()
		if !wasBusy {
			c.emitState(snap)
		}
		return res, err
	}

	up, err := c.backend.Check(ctx)
	if err != nil {
		// Graceful fallback: e.g. latest GitHub Release does not yet ship update-<target>.json
		apiRes, apiErr := fetchGitHubAPI(ctx)
		if apiErr == nil {
			apiRes.CanAutoUpdate = false
			if apiRes.HasUpdate {
				apiRes.AutoUpdateDisabledNote = "该发行版尚未附带签名自动更新清单，请前往 GitHub 手动下载"
			}
			c.mu.Lock()
			if !wasBusy && c.state.Phase != "ready" {
				if apiRes.HasUpdate {
					c.state.Phase = "available"
					c.state.CanAutoUpdate = false
					c.state.DisabledReason = apiRes.AutoUpdateDisabledNote
					c.state.TargetVersion = apiRes.LatestVersion
					c.state.ReleaseName = apiRes.ReleaseName
					c.state.ReleaseNotes = apiRes.ReleaseNotes
					c.state.ReleaseURL = apiRes.ReleaseURL
				} else {
					c.state.Phase = "idle"
				}
				snap = c.state
			}
			c.mu.Unlock()
			if !wasBusy {
				c.emitState(snap)
			}
			return apiRes, nil
		}

		c.mu.Lock()
		if !wasBusy && c.state.Phase != "ready" {
			c.state.Phase = "idle"
			c.state.ErrorMessage = err.Error()
			snap = c.state
		}
		c.mu.Unlock()
		if !wasBusy {
			c.emitState(snap)
		}
		return UpdateCheckResult{
			CurrentVersion: c.currentVersion,
			LatestVersion:  c.currentVersion,
			HasUpdate:      false,
			ReleaseURL:     defaultReleasesURL,
			CanAutoUpdate:  true,
		}, err
	}

	if up == nil {
		c.mu.Lock()
		if !wasBusy {
			c.pending = nil
			if c.state.Phase != "ready" {
				c.state.Phase = "idle"
				c.state.TargetVersion = ""
				c.state.ErrorMessage = ""
			}
			snap = c.state
		}
		c.mu.Unlock()
		if !wasBusy {
			c.emitState(snap)
		}
		return UpdateCheckResult{
			CurrentVersion: c.currentVersion,
			LatestVersion:  c.currentVersion,
			HasUpdate:      false,
			ReleaseURL:     defaultReleasesURL,
			CanAutoUpdate:  true,
			Route:          c.source.LastRoute(),
		}, nil
	}

	latestClean := normalizeVersion(up.Version())
	releaseName := "DMplan v" + latestClean
	releaseNotes := strings.TrimSpace(up.Notes())
	releaseURL := fmt.Sprintf("https://github.com/%s/releases/tag/v%s", defaultGitHubRepo, latestClean)
	publishedAt := ""
	if !up.Date().IsZero() {
		publishedAt = up.Date().UTC().Format(time.RFC3339)
	}

	// Best-effort enrichment from GitHub Releases API (4s cap) so ReleaseName
	// and full Release Notes stay in sync with the GitHub announcement.
	enrichCtx, enrichCancel := context.WithTimeout(ctx, 4*time.Second)
	if apiRes, apiErr := fetchGitHubAPI(enrichCtx); apiErr == nil && normalizeVersion(apiRes.LatestVersion) == latestClean {
		if strings.TrimSpace(apiRes.ReleaseName) != "" {
			releaseName = apiRes.ReleaseName
		}
		if strings.TrimSpace(apiRes.ReleaseNotes) != "" {
			releaseNotes = apiRes.ReleaseNotes
		}
		if strings.TrimSpace(apiRes.ReleaseURL) != "" {
			releaseURL = apiRes.ReleaseURL
		}
		if strings.TrimSpace(apiRes.PublishedAt) != "" {
			publishedAt = apiRes.PublishedAt
		}
	}
	enrichCancel()

	alreadyInstalled := installedVer != "" && normalizeVersion(installedVer) == latestClean
	route := c.source.LastRoute()

	c.mu.Lock()
	c.pending = up
	if !wasBusy {
		c.state.CanAutoUpdate = true
		c.state.DisabledReason = ""
		c.state.TargetVersion = latestClean
		c.state.ReleaseName = releaseName
		c.state.ReleaseNotes = releaseNotes
		c.state.ReleaseURL = releaseURL
		c.state.Route = route
		c.state.ErrorMessage = ""
		if alreadyInstalled {
			c.state.Phase = "ready"
			c.state.InstalledReady = true
			c.state.Percent = 100
		} else {
			c.state.Phase = "available"
			c.state.InstalledReady = false
		}
		snap = c.state
	}
	c.mu.Unlock()
	if !wasBusy {
		c.emitState(snap)
	}

	return UpdateCheckResult{
		CurrentVersion: c.currentVersion,
		LatestVersion:  latestClean,
		HasUpdate:      true,
		ReleaseName:    releaseName,
		ReleaseNotes:   releaseNotes,
		ReleaseURL:     releaseURL,
		PublishedAt:    publishedAt,
		CanAutoUpdate:  true,
		InstalledReady: alreadyInstalled,
		Route:          route,
	}, nil
}

// DownloadAndInstall starts downloading, verifying, and installing the pending
// update asynchronously, streaming progress via UpdateStateEvent.
func (c *updaterController) DownloadAndInstall(
	ctx context.Context,
	opts *DownloadUpdateOptions,
	fetchGitHubAPI func(context.Context) (UpdateCheckResult, error),
) (UpdateState, error) {
	silent := opts != nil && opts.Silent

	c.mu.Lock()
	if c.state.Phase == "downloading" || c.state.Phase == "installing" {
		if !silent && c.state.Silent {
			// User promoted a background silent download to foreground visibility.
			c.state.Silent = false
			snap := c.state
			c.mu.Unlock()
			c.emitState(snap)
			return snap, nil
		}
		snap := c.state
		c.mu.Unlock()
		return snap, nil
	}
	if c.state.InstalledReady && c.state.Phase == "ready" {
		snap := c.state
		c.mu.Unlock()
		return snap, nil
	}
	up := c.pending
	c.mu.Unlock()

	if up == nil {
		res, err := c.Check(ctx, fetchGitHubAPI)
		if err != nil {
			return c.State(), err
		}
		if !res.HasUpdate {
			return c.State(), errors.New("当前已是最新版本，无需下载更新")
		}
		if !res.CanAutoUpdate {
			return c.State(), errors.New(res.AutoUpdateDisabledNote)
		}
		c.mu.Lock()
		up = c.pending
		c.mu.Unlock()
		if up == nil {
			return c.State(), errors.New("未找到可自动安装的更新包，请前往 GitHub 手动下载")
		}
	}

	canAuto, disabledReason := c.evaluateCapability()
	if !canAuto {
		return c.State(), errors.New(disabledReason)
	}

	dlCtx, cancel := context.WithCancel(context.Background())

	c.mu.Lock()
	if c.state.Phase == "downloading" || c.state.Phase == "installing" {
		cancel()
		snap := c.state
		c.mu.Unlock()
		return snap, nil
	}
	c.cancelActive = cancel
	snap := c.updateStateLocked(func(s *UpdateState) {
		s.Phase = "downloading"
		s.CanAutoUpdate = true
		s.DisabledReason = ""
		s.DownloadedBytes = 0
		s.TotalBytes = 0
		s.Percent = 0
		s.Silent = silent
		s.InstalledReady = false
		s.ErrorMessage = ""
		s.Route = c.source.LastRoute()
	})
	c.mu.Unlock()
	c.emitState(snap)

	go c.runInstallWorker(dlCtx, up)
	return snap, nil
}

func (c *updaterController) runInstallWorker(dlCtx context.Context, up pendingRelease) {
	var lastEmit time.Time
	var lastPercent = -1

	progressFn := func(downloaded, total int64) {
		pct := 0
		if total > 0 {
			pct = int((downloaded * 100) / total)
			if pct > 100 {
				pct = 100
			}
		}
		phase := "downloading"
		if total > 0 && downloaded >= total {
			phase = "installing"
		}
		now := time.Now()
		shouldEmit := phase == "installing" || pct != lastPercent && (now.Sub(lastEmit) >= progressEmitInterval || pct == 0 || pct == 100)
		if !shouldEmit {
			return
		}
		lastEmit = now
		lastPercent = pct

		c.mu.Lock()
		if dlCtx.Err() != nil {
			c.mu.Unlock()
			return
		}
		snap := c.updateStateLocked(func(s *UpdateState) {
			s.Phase = phase
			s.DownloadedBytes = downloaded
			s.TotalBytes = total
			s.Percent = pct
			s.Route = c.source.LastRoute()
		})
		c.mu.Unlock()
		c.emitState(snap)
	}

	err := up.Install(dlCtx, progressFn)
	// If a community mirror served a corrupted/truncated body and failed
	// Ed25519 or size check, blacklist that mirror for this session and retry once.
	if err != nil && dlCtx.Err() == nil && c.source.MarkCurrentMirrorFailed() {
		lastPercent = -1
		err = up.Install(dlCtx, progressFn)
	}

	c.mu.Lock()
	c.cancelActive = nil
	if dlCtx.Err() != nil {
		// Canceled by user -> return cleanly to available state so retry is instant
		snap := c.updateStateLocked(func(s *UpdateState) {
			s.Phase = "available"
			s.DownloadedBytes = 0
			s.TotalBytes = 0
			s.Percent = 0
			s.ErrorMessage = ""
		})
		c.mu.Unlock()
		c.emitState(snap)
		return
	}

	if err != nil {
		snap := c.updateStateLocked(func(s *UpdateState) {
			s.Phase = "error"
			s.ErrorMessage = friendlyUpdateError(err)
			s.Route = c.source.LastRoute()
		})
		c.mu.Unlock()
		c.emitState(snap)
		return
	}

	c.installedVersion = normalizeVersion(up.Version())
	snap := c.updateStateLocked(func(s *UpdateState) {
		s.Phase = "ready"
		s.TargetVersion = c.installedVersion
		s.Percent = 100
		if s.TotalBytes > 0 {
			s.DownloadedBytes = s.TotalBytes
		}
		s.InstalledReady = true
		s.ErrorMessage = ""
		s.Route = c.source.LastRoute()
	})
	c.mu.Unlock()
	c.emitState(snap)
}

func (c *updaterController) CancelDownload() UpdateState {
	c.mu.Lock()
	cancel := c.cancelActive
	c.cancelActive = nil
	if cancel != nil {
		cancel()
	}
	if c.state.Phase == "downloading" || c.state.Phase == "installing" {
		c.state.Phase = "available"
		c.state.DownloadedBytes = 0
		c.state.TotalBytes = 0
		c.state.Percent = 0
		c.state.ErrorMessage = ""
	}
	snap := c.state
	c.mu.Unlock()
	c.emitState(snap)
	return snap
}

func (c *updaterController) Relaunch() error {
	c.mu.Lock()
	ready := c.state.InstalledReady
	delay := c.relaunchDelay
	c.mu.Unlock()
	if !ready {
		return errors.New("暂无已就绪的新版本可供重启应用")
	}
	if delay <= 0 {
		c.backend.Relaunch()
		return nil
	}
	go func() {
		time.Sleep(delay)
		c.backend.Relaunch()
	}()
	return nil
}

func friendlyUpdateError(err error) string {
	if err == nil {
		return ""
	}
	msg := err.Error()
	lower := strings.ToLower(msg)
	switch {
	case strings.Contains(lower, "not signed with the app's key"):
		return "更新包 Ed25519 签名校验未通过，已拒绝安装以保护本地安全"
	case strings.Contains(lower, "cannot write next to the app") || strings.Contains(lower, "permission denied") || strings.Contains(lower, "access is denied"):
		return "当前安装目录无写入权限，请前往 GitHub 手动下载安装"
	case strings.Contains(lower, "timeout") || strings.Contains(lower, "deadline exceeded"):
		return "下载超时，建议在设置中开启国内镜像回退或配置自定义加速前缀后重试"
	default:
		return "下载或安装更新失败：" + msg
	}
}

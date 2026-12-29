package syncclient

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"

	"dmplan/internal/store"
	"dmplan/internal/syncproto"
	"dmplan/internal/syncserver"
	"github.com/zalando/go-keyring"
)

func testDB(title, theme, media string) string {
	decks := "[]"
	if title != "" {
		decks = fmt.Sprintf(`[{"id":"d1","name":%q,"description":%q,"parentId":null}]`, title, media)
	}
	return fmt.Sprintf(`{"schemaVersion":1,"decks":%s,"cards":[],"documents":[],"readerFolders":[],"reviewLogs":[],"tasks":[],"focusSessions":[],"settings":{"theme":%q,"updateMirrorPrefix":"do-not-upload","schedulerAlgorithm":"fsrs","dayRolloverHour":4}}`, decks, theme)
}

func newDevice(t *testing.T, dir, addr, name, db string) *Client {
	t.Helper()
	s, err := store.New(store.Config{BaseDir: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.Save(db); err != nil {
		t.Fatal(err)
	}
	c := New(s)
	if st, err := c.Status(); err != nil || st.Enabled {
		t.Fatal(st, err)
	}
	code, err := syncserver.NewPairCode(dir)
	if err != nil {
		t.Fatal(err)
	}
	st, err := c.Connect(t.Context(), CloudConnectRequest{Provider: "self-hosted", URL: addr, Code: code, Name: name})
	if err != nil || st.Phase != "connected" {
		t.Fatal(st, err)
	}
	raw, err := os.ReadFile(c.path())
	if err != nil || bytes.Contains(raw, []byte(code)) || bytes.Contains(raw, []byte("token")) {
		t.Fatal("credentials in profile or profile missing")
	}
	return c
}
func step(t *testing.T, c *Client, action string, revision int64, want string) CloudStatus {
	t.Helper()
	s, err := c.Sync(t.Context(), CloudSyncRequest{Action: action, Revision: revision})
	if err != nil || s.Phase != want {
		t.Fatalf("%s %d: got %s, want %s: %v %s", action, revision, s.Phase, want, err, s.Message)
	}
	return s
}
func apply(t *testing.T, c *Client, st CloudStatus, want string) {
	t.Helper()
	got, err := c.Apply(st.Ticket)
	if err != nil || got.Phase != want {
		t.Fatalf("apply: %+v %v", got, err)
	}
	if _, err = c.Apply(st.Ticket); err == nil {
		t.Fatal("ticket reused")
	}
}
func save(t *testing.T, c *Client, title string) {
	t.Helper()
	if _, err := c.store.Save(testDB(title, "dark", "")); err != nil {
		t.Fatal(err)
	}
}

func TestTwoDevicesRestartConflictRestoreAndDisconnect(t *testing.T) {
	keyring.MockInit()
	dir := t.TempDir()
	h, err := syncserver.New(dir)
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(h)
	defer srv.Close()
	a := newDevice(t, dir, srv.URL, "Desktop", testDB("初始", "light", ""))
	b := newDevice(t, dir, srv.URL, "Laptop", testDB("", "dark", ""))
	step(t, a, "check", 0, "upload")
	step(t, a, "auto", 0, "upload")
	step(t, b, "auto", 0, "empty")
	step(t, a, "push", 0, "synced")
	step(t, b, "auto", 0, "download")
	st := step(t, b, "pull", 1, "ready")
	if !strings.Contains(st.Database, `"theme":"dark"`) {
		t.Fatal("local theme changed")
	}
	if old, _ := b.store.ReadSyncSource(); strings.Contains(old, "初始") {
		t.Fatal("staging changed live data")
	}
	apply(t, b, st, "synced")
	versions, err := a.History(t.Context())
	if err != nil || len(versions) != 1 {
		t.Fatal(versions, err)
	}
	p, _ := a.load()
	r, _ := p.remote()
	var snap syncproto.Snapshot
	if err = r.json(t.Context(), "GET", "/versions/1", nil, &snap, nil); err != nil || bytes.Contains(snap.Database, []byte("do-not-upload")) {
		t.Fatal("incorrect remote data", err)
	}
	// An edit made offline, then process restart: the common ancestor is persisted.
	save(t, a, "台式机记录")
	a = New(a.store)
	step(t, a, "auto", 0, "synced")
	save(t, b, "笔记本记录")
	step(t, b, "auto", 0, "conflict")
	if _, err = b.Sync(t.Context(), CloudSyncRequest{"push", 1}); !errors.Is(err, errConflict) {
		t.Fatal("stale push allowed", err)
	}
	step(t, b, "push", 2, "synced")
	st = step(t, a, "auto", 0, "ready")
	save(t, a, "下载时新增")
	if _, err = a.Apply(st.Ticket); err == nil {
		t.Fatal("overwrote a fresh edit")
	}
	step(t, a, "auto", 0, "conflict")
	apply(t, a, step(t, a, "pull", 3, "ready"), "synced")
	matches, _ := filepath.Glob(filepath.Join(a.store.BackupsDir(), "before-sync-*.json"))
	if len(matches) != 1 {
		t.Fatal("missing recovery point")
	}
	backup, _ := os.ReadFile(matches[0])
	if !bytes.Contains(backup, []byte("下载时新增")) {
		t.Fatal("wrong recovery point")
	}
	apply(t, b, step(t, b, "restore", 1, "ready"), "conflict")
	step(t, New(b.store), "auto", 0, "conflict")
	step(t, a, "auto", 0, "synced")
	step(t, b, "push", 3, "synced")
	apply(t, a, step(t, a, "auto", 0, "ready"), "synced")
	step(t, a, "pause", 0, "conflict")
	save(t, a, "演示")
	step(t, New(a.store), "auto", 0, "conflict")
	step(t, a, "pull", 4, "ready")
	if st, err = a.Disconnect(); err != nil || st.Enabled {
		t.Fatal(st, err)
	}
	step(t, a, "auto", 0, "offline")
	if _, err = keyring.Get(service, p.account()); !errors.Is(err, keyring.ErrNotFound) {
		t.Fatal("credential not removed")
	}
	save(t, b, "")
	step(t, b, "auto", 0, "conflict")
	if err = syncserver.Revoke(dir, bDeviceID(t, b)); err != nil {
		t.Fatal(err)
	}
	if _, err = b.History(t.Context()); err == nil {
		t.Fatal("revoked device retained access")
	}
}
func bDeviceID(t *testing.T, c *Client) string {
	t.Helper()
	p, err := c.load()
	if err != nil {
		t.Fatal(err)
	}
	return p.DeviceID
}

func TestCloudChangesDuringPlanDownload(t *testing.T) {
	for _, action := range []string{"auto", "pull", "restore"} {
		t.Run(action, func(t *testing.T) {
			keyring.MockInit()
			dir := t.TempDir()
			h, err := syncserver.New(dir)
			if err != nil {
				t.Fatal(err)
			}
			var advance atomic.Bool
			var a *Client
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path == "/v1/versions/2" && advance.Swap(false) {
					// The other device adds a check-in after the head was read.
					st, err := a.Sync(r.Context(), CloudSyncRequest{Action: "auto"})
					if err != nil || st.Revision != 3 {
						t.Errorf("concurrent update: %+v %v", st, err)
					}
				}
				h.ServeHTTP(w, r)
			}))
			defer srv.Close()
			original := testDB("初始", "light", "")
			a = newDevice(t, dir, srv.URL, "A", original)
			b := newDevice(t, dir, srv.URL, "B", original)
			step(t, a, "push", 0, "synced")
			step(t, b, "auto", 0, "synced")
			withPlan := strings.Replace(original, `"tasks":[]`, `"tasks":[{"id":"t","title":"每日练习","dueDate":"2026-12-27","plan":{"schedule":"daily","tracking":"check","missed":"skip","startDate":"2026-12-27","records":{}}}]`, 1)
			if _, err := a.store.Save(withPlan); err != nil {
				t.Fatal(err)
			}
			step(t, a, "auto", 0, "synced")
			withRecord := strings.Replace(withPlan, `"records":{}`, `"records":{"2026-12-27":{"amount":1}}`, 1)
			if _, err := a.store.Save(withRecord); err != nil {
				t.Fatal(err)
			}
			advance.Store(true)
			st, err := b.Sync(t.Context(), CloudSyncRequest{Action: action, Revision: 2})
			if action == "restore" {
				if err != nil || st.Phase != "ready" || st.Remote.Revision != 3 {
					t.Fatalf("historical restore should compare against the new head: %+v %v", st, err)
				}
				apply(t, b, st, "conflict")
				step(t, New(b.store), "auto", 0, "conflict")
				return
			}
			if !errors.Is(err, errConflict) || st.Ticket != "" {
				t.Fatalf("staged a superseded download: %s %v", st.Phase, err)
			}
			if raw, err := b.store.ReadSyncSource(); err != nil || raw != original {
				t.Fatal("stale download changed the local library", err)
			}
			apply(t, b, step(t, b, "auto", 0, "ready"), "synced")
			if raw, err := b.store.ReadSyncSource(); err != nil || !strings.Contains(raw, `"2026-12-27":{"amount":1}`) {
				t.Fatal("missing check-in after retry", err)
			}
		})
	}
}

func TestMediaInterruptResumeAndVerifiedRestore(t *testing.T) {
	keyring.MockInit()
	dir := t.TempDir()
	h, err := syncserver.New(dir)
	if err != nil {
		t.Fatal(err)
	}
	var interrupted, resumed, ranged atomic.Bool
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/v1/media/") {
			if r.Method == "PUT" && r.URL.Query().Get("offset") == "4194304" {
				if !interrupted.Swap(true) {
					w.WriteHeader(503)
					return
				}
				resumed.Store(true)
			}
			if r.Method == "GET" && r.Header.Get("Range") == "bytes=512-" {
				ranged.Store(true)
			}
		}
		h.ServeHTTP(w, r)
	}))
	defer srv.Close()
	a := newDevice(t, dir, srv.URL, "A", testDB("A", "light", ""))
	b := newDevice(t, dir, srv.URL, "B", testDB("", "dark", ""))
	n := syncproto.ChunkSize + 1024
	if os.Getenv("DMPLAN_TEST_LARGE_SYNC") == "1" {
		n = 100 << 20
	}
	pdf := bytes.Repeat([]byte("0123456789abcdef"), n/16)
	id, _, err := a.store.SaveMedia(".pdf", pdf)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = a.store.Save(testDB("教材", "light", "[书](dmplan-media://"+id+"#page=2)")); err != nil {
		t.Fatal(err)
	}
	if _, err = a.Sync(t.Context(), CloudSyncRequest{"push", 0}); err == nil {
		t.Fatal("expected simulated network interruption")
	}
	step(t, b, "auto", 0, "empty")
	step(t, a, "push", 0, "synced")
	if !resumed.Load() {
		t.Fatal("did not resume upload")
	}
	file, err := a.asset(id)
	if err != nil {
		t.Fatal(err)
	}
	if err = os.MkdirAll(b.store.MediaDir(), 0700); err != nil {
		t.Fatal(err)
	}
	tmp := filepath.Join(b.store.MediaDir(), ".sync-"+file.SHA256+".part")
	if err = os.WriteFile(tmp, pdf[:512], 0600); err != nil {
		t.Fatal(err)
	}
	apply(t, b, step(t, b, "pull", 1, "ready"), "synced")
	if !ranged.Load() {
		t.Fatal("did not request remaining bytes")
	}
	if got, err := b.asset(id); err != nil || got != file {
		t.Fatal("wrong restored asset", err)
	}
	save(t, b, "local")
	if err = os.Remove(filepath.Join(b.store.MediaDir(), id)); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(dir, "media", file.SHA256), bytes.Repeat([]byte("!"), len(pdf)), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err = b.Sync(t.Context(), CloudSyncRequest{"pull", 1}); err == nil {
		t.Fatal("tampered asset accepted")
	}
	if raw, _ := b.store.ReadSyncSource(); !strings.Contains(raw, "local") {
		t.Fatal("corrupt transfer replaced local data")
	}
}

func TestApplyRejectsChangedStagedMedia(t *testing.T) {
	keyring.MockInit()
	dir := t.TempDir()
	h, err := syncserver.New(dir)
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(h)
	defer srv.Close()
	a := newDevice(t, dir, srv.URL, "A", testDB("A", "light", ""))
	original := testDB("本机独有", "dark", "")
	b := newDevice(t, dir, srv.URL, "B", original)
	id, _, err := a.store.SaveMedia(".pdf", []byte("sample textbook"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err = a.store.Save(testDB("教材", "light", "dmplan-media://"+id)); err != nil {
		t.Fatal(err)
	}
	step(t, a, "push", 0, "synced")
	for _, change := range []func(string) error{os.Remove, func(path string) error { return os.Truncate(path, 2) }} {
		st := step(t, b, "pull", 1, "ready")
		if err = change(filepath.Join(b.store.MediaDir(), id)); err != nil {
			t.Fatal(err)
		}
		if _, err = b.Apply(st.Ticket); err == nil {
			t.Fatal("applied an incomplete library")
		}
		if raw, err := b.store.ReadSyncSource(); err != nil || raw != original {
			t.Fatal("incomplete local media replaced the original library", err)
		}
		if p, err := b.load(); err != nil || p.Base.Revision != 0 {
			t.Fatal("incomplete library advanced the sync baseline", err)
		}
	}
	apply(t, b, step(t, b, "pull", 1, "ready"), "synced")
}

func TestOfflineAndInvalidAddresses(t *testing.T) {
	keyring.MockInit()
	s, _ := store.New(store.Config{BaseDir: t.TempDir()})
	c := New(s)
	step(t, c, "auto", 0, "offline")
	step(t, c, "pause", 0, "offline")
	if _, err := os.Stat(c.path()); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("default created sync configuration")
	}
	for _, addr := range []string{"http://example.org", "https://user:password@example.org", "https://example.org/v1", "https://example.org/?token=x", "file:///tmp/a", "https://example.org#x"} {
		if _, err := (selfHosted{}).endpoint(addr); err == nil {
			t.Fatal(addr)
		}
	}
	if _, err := resolveProvider("official"); err == nil {
		t.Fatal("official provider should be disabled")
	}
	var redirected atomic.Bool
	target := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { redirected.Store(true) }))
	defer target.Close()
	from := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { http.Redirect(w, r, target.URL, 307) }))
	defer from.Close()
	if err := newRemote(from.URL, "secret").json(context.Background(), "GET", "/head", nil, &json.RawMessage{}, nil); err == nil || redirected.Load() {
		t.Fatal("followed a redirect")
	}
}

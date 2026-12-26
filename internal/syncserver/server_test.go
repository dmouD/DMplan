package syncserver

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"dmplan/internal/syncproto"
)

func testDir(t *testing.T) string {
	t.Helper()
	dir := filepath.Join(t.TempDir(), "sync-data")
	// Windows may keep recently renamed files open slightly past close.
	t.Cleanup(func() {
		for range 20 {
			if os.RemoveAll(dir) == nil {
				return
			}
			time.Sleep(25 * time.Millisecond)
		}
	})
	return dir
}

func open(t *testing.T, dir string) http.Handler {
	t.Helper()
	h, err := New(dir)
	if err != nil {
		t.Fatal(err)
	}
	return h
}

func call(h http.Handler, token, method, path string, data any, headers ...string) *httptest.ResponseRecorder {
	b, ok := data.([]byte)
	if data != nil && !ok {
		b, _ = json.Marshal(data)
	}
	r := httptest.NewRequest(method, "/v1"+path, bytes.NewReader(b))
	if token != "" {
		r.Header.Set("Authorization", "Bearer "+token)
	}
	for i := 0; i < len(headers); i += 2 {
		r.Header.Set(headers[i], headers[i+1])
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

func check(t *testing.T, w *httptest.ResponseRecorder, status int, value any) {
	t.Helper()
	if w.Code != status {
		t.Fatalf("got %d instead of %d: %s", w.Code, status, w.Body)
	}
	if value != nil {
		if err := json.Unmarshal(w.Body.Bytes(), value); err != nil {
			t.Fatal(err)
		}
	}
}

func pair(t *testing.T, h http.Handler, dir, name string) syncproto.Session {
	t.Helper()
	code, err := NewPairCode(dir)
	if err != nil {
		t.Fatal(err)
	}
	var session syncproto.Session
	check(t, call(h, "", "POST", "/pair", syncproto.PairRequest{Code: code, Name: name}), 200, &session)
	return session
}

func snapshot(name string) syncproto.Snapshot {
	return syncproto.Snapshot{Database: json.RawMessage(fmt.Sprintf(`{"schemaVersion":1,"decks":[{"id":"d","name":%q}],"cards":[],"documents":[],"settings":{},"reviewLogs":[],"tasks":[],"focusSessions":[]}`, name))}
}

func TestPairingAndRevocation(t *testing.T) {
	dir := testDir(t)
	h := open(t, dir)
	var health syncproto.Health
	check(t, call(h, "", "GET", "/health", nil), 200, &health)
	if health.Protocol != syncproto.Protocol {
		t.Fatal("wrong protocol")
	}
	for _, path := range []string{"/head", "/versions", "/versions/1", "/media/" + digest("abc")} {
		check(t, call(h, "", "GET", path, nil), 401, nil)
	}
	check(t, call(h, "", "POST", "/media/missing", nil), 401, nil)
	check(t, call(h, "", "PUT", "/head", nil), 401, nil)
	code, err := NewPairCode(dir)
	if err != nil {
		t.Fatal(err)
	}
	p := syncproto.PairRequest{Code: code, Name: "同一台设备"}
	results := make(chan *httptest.ResponseRecorder, 2)
	for range 2 {
		go func() { results <- call(h, "", "POST", "/pair", p) }()
	}
	a, b := <-results, <-results
	if a.Code == 401 {
		a, b = b, a
	}
	var session syncproto.Session
	check(t, a, 200, &session)
	check(t, b, 401, nil)
	record, err := os.ReadFile(filepath.Join(dir, "devices", session.DeviceID))
	if err != nil || len(session.Token) == 0 || bytes.Contains(record, []byte(session.Token)) {
		t.Fatal("credential record contains plaintext or is missing")
	}
	h = open(t, dir)
	second := pair(t, h, dir, "second")
	if session.SpaceID == "" || second.SpaceID != session.SpaceID || second.DeviceID == session.DeviceID {
		t.Fatal("bad identity after reopen")
	}
	devices, err := Devices(dir)
	if err != nil || len(devices) != 2 {
		t.Fatal(err, devices)
	}
	check(t, call(h, session.Token, "GET", "/head", nil), 200, nil)
	if Revoke(dir, "../space-id") == nil || Revoke(dir, session.DeviceID) != nil {
		t.Fatal("expected only a valid device to be revoked")
	}
	check(t, call(h, session.Token, "GET", "/head", nil), 401, nil)
	check(t, call(h, second.Token, "GET", "/head", nil), 200, nil)
}

func TestExpiredCodeAndRateLimit(t *testing.T) {
	dir := testDir(t)
	h := open(t, dir)
	p := syncproto.PairRequest{Code: "expired"}
	if err := os.WriteFile(filepath.Join(dir, "pairings", digest(p.Code)), []byte("2001-01-01T00:00:00Z"), 0600); err != nil {
		t.Fatal(err)
	}
	for range 30 {
		check(t, call(h, "", "POST", "/pair", p), 401, nil)
	}
	check(t, call(h, "", "POST", "/pair", p), 429, nil)
	stale := filepath.Join(dir, "pairings", digest("old"))
	if err := os.WriteFile(stale, []byte("2001-01-01T00:00:00Z"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := NewPairCode(dir); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(stale); !os.IsNotExist(err) {
		t.Fatal("expired code not removed")
	}
}

func TestConditionalCommitHistoryAndRestart(t *testing.T) {
	dir := testDir(t)
	h := open(t, dir)
	token := pair(t, h, dir, "台式机").Token
	laptop := pair(t, h, dir, "笔记本").Token
	var head syncproto.Head
	check(t, call(h, token, "GET", "/head", nil), 200, &head)
	if head.Revision != 0 {
		t.Fatal(head)
	}
	first := snapshot("First")
	check(t, call(h, token, "PUT", "/head", first), 428, nil)
	check(t, call(h, token, "PUT", "/head", syncproto.Snapshot{}, "If-None-Match", "*"), 400, nil)
	check(t, call(h, token, "PUT", "/head", first, "If-None-Match", "*"), 200, &head)
	if head.Revision != 1 || head.Device != "台式机" || head.Decks != 1 || head.Digest != syncproto.Digest(first) {
		t.Fatal(head)
	}
	// Lost response after first commit must not duplicate the version.
	check(t, call(h, token, "PUT", "/head", first, "If-None-Match", "*"), 200, &head)
	if head.Revision != 1 {
		t.Fatal(head)
	}
	check(t, call(h, laptop, "PUT", "/head", snapshot("stale"), "If-None-Match", "*"), 412, nil)
	results := make(chan *httptest.ResponseRecorder, 2)
	for _, auth := range []string{token, laptop} {
		go func() { results <- call(h, auth, "PUT", "/head", snapshot(digest(auth)), "If-Match", etag(1)) }()
	}
	a, b := <-results, <-results
	if a.Code == 412 {
		a, b = b, a
	}
	check(t, a, 200, &head)
	check(t, b, 412, nil)
	if head.Revision != 2 || a.Header().Get("ETag") != etag(2) {
		t.Fatal(head)
	}
	h = open(t, dir)
	var versions []syncproto.Head
	check(t, call(h, laptop, "GET", "/versions", nil), 200, &versions)
	if len(versions) != 2 || versions[0] != head || versions[1].Revision != 1 {
		t.Fatal(versions)
	}
	var restored syncproto.Snapshot
	check(t, call(h, laptop, "GET", "/versions/1", nil), 200, &restored)
	if syncproto.Digest(restored) != syncproto.Digest(first) {
		t.Fatal("snapshot changed")
	}
	check(t, call(h, laptop, "GET", "/versions/3", nil), 404, nil)
	check(t, call(h, laptop, "PUT", "/head", restored, "If-Match", etag(2)), 200, &head)
	if head.Revision != 3 || head.Device != "笔记本" {
		t.Fatal(head)
	}
}

func TestResumableUploadMustBeCompleteAndVerified(t *testing.T) {
	dir := testDir(t)
	h := open(t, dir)
	token := pair(t, h, dir, "desktop").Token
	hash := digest("abcdef")
	asset := syncproto.Asset{ID: hash[:32] + ".pdf", SHA256: hash, Size: 6}
	data := snapshot("dmplan-media://" + asset.ID)
	data.Media = []syncproto.Asset{asset}
	path := "/media/" + hash
	missing := func(want int) {
		t.Helper()
		var list []syncproto.Asset
		check(t, call(h, token, "POST", "/media/missing", data.Media), 200, &list)
		if len(list) != want {
			t.Fatal(list)
		}
	}
	offset := func(want string) {
		t.Helper()
		w := call(h, token, "HEAD", path, nil)
		check(t, w, 200, nil)
		if w.Header().Get("Upload-Offset") != want {
			t.Fatal(w.Header())
		}
	}
	missing(1)
	offset("0")
	check(t, call(h, token, "PUT", "/media/not-valid?size=6&offset=0", []byte("abc")), 400, nil)
	check(t, call(h, token, "PUT", path+"?size=600000000&offset=0", []byte("abc")), 400, nil)
	check(t, call(h, token, "PUT", path+"?size=6&offset=0", []byte("abcdeg")), 400, nil)
	offset("0")
	check(t, call(h, token, "PUT", path+"?size=6&offset=0", []byte("abc")), 204, nil)
	check(t, call(h, token, "PUT", path+"?size=6&offset=0", []byte("abc")), 409, nil)
	check(t, call(h, token, "GET", path, nil), 404, nil)
	check(t, call(h, token, "PUT", "/head", data, "If-None-Match", "*"), 409, nil)
	h = open(t, dir)
	offset("3")
	check(t, call(h, token, "PUT", path+"?size=6&offset=3", []byte("def")), 204, nil)
	// Simulate a crash between persisting the final chunk and publication.
	if err := os.Rename(filepath.Join(dir, "media", hash), filepath.Join(dir, "uploads", hash)); err != nil {
		t.Fatal(err)
	}
	h = open(t, dir)
	missing(1)
	offset("6")
	missing(0)
	check(t, call(h, token, "PUT", "/head", data, "If-None-Match", "*"), 200, nil)
	w := call(h, token, "GET", path, nil, "Range", "bytes=2-4")
	check(t, w, 206, nil)
	if w.Body.String() != "cde" {
		t.Fatal(w.Body)
	}
	w = call(h, token, "GET", path, nil)
	check(t, w, 200, nil)
	if w.Body.String() != "abcdef" {
		t.Fatal(w.Body)
	}
	data.Media = nil
	check(t, call(h, token, "PUT", "/head", data, "If-Match", etag(1)), 400, nil)
}

func TestPruneKeepsDailyAndRecentVersions(t *testing.T) {
	dir := testDir(t)
	s := workspace{dir: dir}
	for n := int64(1); n <= 54; n++ {
		day := time.Now().UTC()
		switch {
		case n == 1:
			day = day.AddDate(0, 0, -40)
		case n < 4:
			day = day.AddDate(0, 0, -2)
		}
		if err := os.MkdirAll(s.versionPath(n), 0700); err != nil {
			t.Fatal(err)
		}
		s.history = append(s.history, syncproto.Head{Revision: n, CreatedAt: day.Format(time.RFC3339)})
	}
	s.prune()
	if len(s.history) != 51 || s.history[0].Revision != 3 || s.history[1].Revision != 5 || s.latest().Revision != 54 {
		t.Fatal(s.history)
	}
	if _, err := os.Stat(s.versionPath(2)); !os.IsNotExist(err) {
		t.Fatal("expired snapshot still available")
	}
	if _, err := New(dir); err == nil || !strings.Contains(err.Error(), "head.json") {
		t.Fatal("incomplete version directory must fail closed")
	}
}

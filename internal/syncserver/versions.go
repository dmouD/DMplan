package syncserver

import (
	"compress/gzip"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"

	"dmplan/internal/syncproto"
)

func revisionName(rev int64) string { return fmt.Sprintf("%020d", rev) }
func etag(rev int64) string         { return fmt.Sprintf(`"rev-%d"`, rev) }

func (s *workspace) versionPath(rev int64) string {
	return filepath.Join(s.dir, "versions", revisionName(rev))
}

// Only complete, atomically renamed directories are visible. The highest
// published revision is the head, eliminating a second mutable pointer file.
func (s *workspace) loadHistory() error {
	dir := filepath.Join(s.dir, "versions")
	entries, err := os.ReadDir(dir)
	if err != nil {
		return err
	}
	for _, entry := range entries { // zero-padded names sort by revision
		if !entry.IsDir() || strings.HasPrefix(entry.Name(), ".") {
			continue
		}
		rev, err := strconv.ParseInt(entry.Name(), 10, 64)
		if err != nil || rev <= 0 || entry.Name() != revisionName(rev) {
			return fmt.Errorf("invalid version directory %q", entry.Name())
		}
		b, err := os.ReadFile(filepath.Join(s.versionPath(rev), "head.json"))
		if err != nil {
			return err
		}
		var h syncproto.Head
		if json.Unmarshal(b, &h) != nil || h.Revision != rev || !validHex(h.Digest, 64) {
			return fmt.Errorf("invalid version metadata at %d", rev)
		}
		if _, err = time.Parse(time.RFC3339, h.CreatedAt); err != nil {
			return err
		}
		if _, err = os.Stat(filepath.Join(s.versionPath(rev), "snapshot.json.gz")); err != nil {
			return err
		}
		s.history = append(s.history, h)
	}
	return nil
}

func (s *workspace) latest() syncproto.Head {
	if n := len(s.history); n != 0 {
		return s.history[n-1]
	}
	return syncproto.Head{}
}

func (s *workspace) head(w http.ResponseWriter, _ *http.Request, _ Device) {
	s.mu.RLock()
	h := s.latest()
	s.mu.RUnlock()
	w.Header().Set("ETag", etag(h.Revision))
	reply(w, h)
}

func (s *workspace) versions(w http.ResponseWriter, _ *http.Request, _ Device) {
	s.mu.RLock()
	history := append([]syncproto.Head{}, s.history...)
	s.mu.RUnlock()
	slices.Reverse(history)
	reply(w, history)
}

func (s *workspace) snapshot(w http.ResponseWriter, r *http.Request, _ Device) {
	rev, err := strconv.ParseInt(r.PathValue("revision"), 10, 64)
	if err != nil || rev <= 0 {
		fail(w, 400, "invalid revision")
		return
	}
	s.mu.RLock()
	f, err := os.Open(filepath.Join(s.versionPath(rev), "snapshot.json.gz"))
	s.mu.RUnlock()
	if err != nil {
		fail(w, 404, "version unavailable")
		return
	}
	defer f.Close()
	reader, err := gzip.NewReader(f)
	if err != nil {
		fail(w, 500, "cannot open version")
		return
	}
	defer reader.Close()
	w.Header().Set("Content-Type", "application/json")
	_, _ = io.Copy(w, reader)
}

func (s *workspace) commit(w http.ResponseWriter, r *http.Request, device Device) {
	match, none := r.Header.Get("If-Match"), r.Header.Get("If-None-Match")
	if match == "" && none == "" {
		fail(w, 428, "version precondition required")
		return
	}
	var snapshot syncproto.Snapshot
	if !decode(w, r, syncproto.MaxSnapshotBytes, &snapshot) {
		return
	}
	if syncproto.Validate(snapshot) != nil {
		fail(w, 400, "invalid snapshot or media manifest")
		return
	}
	for _, asset := range snapshot.Media {
		if !s.available(asset) {
			fail(w, 409, "missing or incomplete media")
			return
		}
	}
	hash := syncproto.Digest(snapshot)
	var counts struct{ Cards, Decks []struct{} }
	if hash == "" || json.Unmarshal(snapshot.Database, &counts) != nil {
		fail(w, 400, "invalid database")
		return
	}

	// Serialize the read-check-publish sequence. A disconnected writer can
	// retry its exact snapshot if a previous response was lost in transit.
	s.mu.Lock()
	h := s.latest()
	if h.Digest != hash {
		create := h.Revision == 0 && none == "*" && match == ""
		update := h.Revision > 0 && none == "" && match == etag(h.Revision)
		if !create && !update {
			s.mu.Unlock()
			fail(w, 412, "version conflict")
			return
		}
		h = syncproto.Head{
			Revision: h.Revision + 1, Digest: hash, Device: device.Name,
			CreatedAt: time.Now().UTC().Format(time.RFC3339),
			Cards:     len(counts.Cards), Decks: len(counts.Decks),
		}
		if err := s.publish(h, snapshot); err != nil {
			s.mu.Unlock()
			failStorage(w, err)
			return
		}
		s.history = append(s.history, h)
		s.prune()
	}
	s.mu.Unlock()
	w.Header().Set("ETag", etag(h.Revision))
	reply(w, h)
}

func (s *workspace) publish(h syncproto.Head, snapshot syncproto.Snapshot) error {
	temp, err := os.MkdirTemp(filepath.Join(s.dir, "versions"), ".pending-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(temp)
	meta, _ := json.Marshal(h)
	if err := writePrivate(filepath.Join(temp, "head.json"), meta); err != nil {
		return err
	}
	f, err := os.OpenFile(filepath.Join(temp, "snapshot.json.gz"), os.O_CREATE|os.O_WRONLY|os.O_EXCL, 0600)
	if err != nil {
		return err
	}
	gz, _ := gzip.NewWriterLevel(f, gzip.BestSpeed)
	enc := json.NewEncoder(gz)
	enc.SetEscapeHTML(false)
	err = enc.Encode(snapshot)
	if gzErr := gz.Close(); err == nil {
		err = gzErr
	}
	if err == nil {
		err = f.Sync()
	}
	if closeErr := f.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	return os.Rename(temp, s.versionPath(h.Revision))
}

// Retain the latest 50 commits and the last commit of each of the past 30
// UTC days. Media are immutable and never deleted here. Unlink retired
// revisions by rename first so a crash cannot leave broken published data.
func (s *workspace) prune() {
	cutoff := time.Now().UTC().AddDate(0, 0, -29).Format(time.DateOnly)
	seen := map[string]bool{}
	for n := len(s.history) - 1; n >= 0; n-- {
		h := s.history[n]
		day := h.CreatedAt[:10]
		keep := n >= len(s.history)-50 || (day >= cutoff && !seen[day])
		seen[day] = true
		if keep {
			continue
		}
		dir := s.versionPath(h.Revision)
		retired := filepath.Join(filepath.Dir(dir), ".retired-"+filepath.Base(dir))
		if os.Rename(dir, retired) == nil {
			s.history = slices.Delete(s.history, n, n+1)
			_ = os.RemoveAll(retired)
		}
	}
}

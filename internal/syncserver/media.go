package syncserver

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"

	"dmplan/internal/syncproto"
)

func (s *workspace) available(a syncproto.Asset) bool {
	fi, err := os.Stat(filepath.Join(s.dir, "media", a.SHA256))
	return err == nil && fi.Mode().IsRegular() && fi.Size() == a.Size
}

func (s *workspace) missing(w http.ResponseWriter, r *http.Request, _ Device) {
	var assets []syncproto.Asset
	if !decode(w, r, syncproto.MaxSnapshotBytes, &assets) {
		return
	}
	missing := []syncproto.Asset{}
	for _, a := range assets {
		if !syncproto.ValidAsset(a) {
			fail(w, 400, "invalid media descriptor")
			return
		}
		if !s.available(a) {
			missing = append(missing, a)
		}
	}
	reply(w, missing)
}

func (s *workspace) paths(w http.ResponseWriter, r *http.Request) (partial, final string, ok bool) {
	hash := r.PathValue("sha256")
	if !validHex(hash, 64) {
		fail(w, 400, "invalid media digest")
		return "", "", false
	}
	return filepath.Join(s.dir, "uploads", hash), filepath.Join(s.dir, "media", hash), true
}

func (s *workspace) download(w http.ResponseWriter, r *http.Request, _ Device) {
	_, final, ok := s.paths(w, r)
	if !ok {
		return
	}
	f, err := os.Open(final)
	if err != nil {
		fail(w, 404, "media unavailable")
		return
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		fail(w, 500, "could not open media")
		return
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Disposition", "attachment")
	http.ServeContent(w, r, "", info.ModTime(), f)
}

// Verify the entire staged object before exposing it to snapshots or readers.
func finish(partial, final string) (bool, error) {
	f, err := os.Open(partial)
	if err != nil {
		return false, err
	}
	hash := sha256.New()
	_, err = io.Copy(hash, f)
	f.Close()
	if err != nil || hex.EncodeToString(hash.Sum(nil)) != filepath.Base(final) {
		return false, err
	}
	return true, os.Rename(partial, final)
}

func (s *workspace) offset(w http.ResponseWriter, r *http.Request, _ Device) {
	partial, final, ok := s.paths(w, r)
	if !ok {
		return
	}
	s.mediaMu.Lock()
	defer s.mediaMu.Unlock()
	info, err := os.Stat(final)
	if errors.Is(err, os.ErrNotExist) {
		info, err = os.Stat(partial)
		if err == nil {
			// A restart may have interrupted the rename after the last write.
			_, err = finish(partial, final)
		}
	}
	var size int64
	if err == nil {
		size = info.Size()
	} else if !errors.Is(err, os.ErrNotExist) {
		fail(w, 500, "could not read upload status")
		return
	}
	w.Header().Set("Upload-Offset", strconv.FormatInt(size, 10))
	w.WriteHeader(200)
}

func (s *workspace) upload(w http.ResponseWriter, r *http.Request, _ Device) {
	partial, final, ok := s.paths(w, r)
	if !ok {
		return
	}
	size, sizeErr := strconv.ParseInt(r.URL.Query().Get("size"), 10, 64)
	offset, offsetErr := strconv.ParseInt(r.URL.Query().Get("offset"), 10, 64)
	if sizeErr != nil || offsetErr != nil || size <= 0 || size > syncproto.MaxMediaBytes || offset < 0 || offset >= size {
		fail(w, 400, "invalid media offset or size")
		return
	}
	chunk, err := io.ReadAll(http.MaxBytesReader(w, r.Body, syncproto.ChunkSize))
	if err != nil {
		fail(w, 413, "invalid or oversized chunk")
		return
	}
	next := offset + int64(len(chunk))
	if len(chunk) == 0 || next > size {
		fail(w, 400, "invalid chunk length")
		return
	}
	s.mediaMu.Lock()
	defer s.mediaMu.Unlock()
	if info, err := os.Stat(final); err == nil {
		if info.Size() != size {
			fail(w, 409, "stored media size mismatch")
			return
		}
		w.Header().Set("Upload-Offset", strconv.FormatInt(size, 10))
		w.WriteHeader(204)
		return
	}
	var received int64
	if info, err := os.Stat(partial); err == nil {
		received = info.Size()
	} else if !errors.Is(err, os.ErrNotExist) {
		fail(w, 500, "cannot inspect partial media")
		return
	}
	if received != offset {
		w.Header().Set("Upload-Offset", strconv.FormatInt(received, 10))
		fail(w, 409, "resume at the current upload offset")
		return
	}
	f, err := os.OpenFile(partial, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0600)
	if err == nil {
		_, err = f.Write(chunk)
		if err == nil {
			err = f.Sync()
		}
		if closeErr := f.Close(); err == nil {
			err = closeErr
		}
	}
	if err != nil {
		failStorage(w, err)
		return
	}
	if next == size {
		valid, err := finish(partial, final)
		if err != nil {
			failStorage(w, err)
			return
		}
		if !valid {
			_ = os.Remove(partial)
			fail(w, 400, "media checksum mismatch")
			return
		}
	}
	w.Header().Set("Upload-Offset", strconv.FormatInt(next, 10))
	w.WriteHeader(204)
}

// Package syncserver serves one self-hosted DMplan workspace per data directory.
package syncserver

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"syscall"

	"dmplan/internal/syncproto"
)

type workspace struct {
	dir     string
	mu      sync.RWMutex
	history []syncproto.Head // oldest first
	mediaMu sync.Mutex
}

type action func(http.ResponseWriter, *http.Request, Device)

// New opens a private single-process sync server. CLI pairing and revocation
// work concurrently because credentials are checked on every request.
func New(dataDir string) (http.Handler, error) {
	for _, sub := range []string{"pairings", "devices", "versions", "media", "uploads"} {
		if err := os.MkdirAll(filepath.Join(dataDir, sub), 0700); err != nil {
			return nil, err
		}
	}
	auth, err := openIdentity(dataDir)
	if err != nil {
		return nil, err
	}
	s := &workspace{dir: dataDir}
	if err := s.loadHistory(); err != nil {
		return nil, err
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /v1/health", func(w http.ResponseWriter, r *http.Request) {
		reply(w, syncproto.Health{Protocol: syncproto.Protocol})
	})
	mux.HandleFunc("POST /v1/pair", auth.pair)
	// Limit simultaneous upload buffers and JSON decoding independently
	// from authentication, which always runs before reading the request body.
	slots := make(chan struct{}, 2)
	register := func(pattern string, handle action) {
		mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
			device, ok := auth.authenticate(r)
			if !ok {
				fail(w, 401, "invalid device credentials")
				return
			}
			if r.Method == http.MethodPut || r.Method == http.MethodPost {
				select {
				case slots <- struct{}{}:
					defer func() { <-slots }()
				case <-r.Context().Done():
					return
				}
			}
			handle(w, r, device)
		})
	}
	register("GET /v1/head", s.head)
	register("PUT /v1/head", s.commit)
	register("GET /v1/versions", s.versions)
	register("GET /v1/versions/{revision}", s.snapshot)
	register("POST /v1/media/missing", s.missing)
	register("HEAD /v1/media/{sha256}", s.offset)
	register("PUT /v1/media/{sha256}", s.upload)
	register("GET /v1/media/{sha256}", s.download)
	mux.HandleFunc("/", func(w http.ResponseWriter, _ *http.Request) {
		fail(w, 404, "unknown endpoint")
	})
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		mux.ServeHTTP(w, r)
	}), nil
}

func reply(w http.ResponseWriter, data any) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(data)
}

func fail(w http.ResponseWriter, status int, message string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": message})
}

func failStorage(w http.ResponseWriter, err error) {
	if errors.Is(err, syscall.ENOSPC) {
		fail(w, 507, "insufficient storage")
		return
	}
	fail(w, 500, "storage error")
}

func decode(w http.ResponseWriter, r *http.Request, limit int64, out any) bool {
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, limit))
	dec.DisallowUnknownFields()
	err := dec.Decode(out)
	if err == nil {
		if err = dec.Decode(new(any)); err == io.EOF {
			return true
		}
	}
	var tooLarge *http.MaxBytesError
	if errors.As(err, &tooLarge) {
		fail(w, 413, "request too large")
	} else {
		fail(w, 400, "invalid JSON")
	}
	return false
}

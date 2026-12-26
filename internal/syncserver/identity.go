package syncserver

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
	"unicode"

	"dmplan/internal/syncproto"
)

// The private server has one owner. Each paired device receives a separate,
// revocable credential. No caller-supplied space or device ID grants access.
type Device struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	CreatedAt string `json:"createdAt"`
}

type credential struct {
	Device
	Hash string `json:"hash"`
}

type identity struct {
	root, spaceID string
	mu            sync.Mutex
	window        time.Time
	attempts      int
}

func validHex(s string, length int) bool {
	if len(s) != length || s != strings.ToLower(s) {
		return false
	}
	_, err := hex.DecodeString(s)
	return err == nil
}

func digest(s string) string { return fmt.Sprintf("%x", sha256.Sum256([]byte(s))) }

func secret(size int) string {
	b := make([]byte, size)
	rand.Read(b)
	return base64.RawURLEncoding.EncodeToString(b)
}

// Write private metadata via a temporary file in the same directory.
func writePrivate(path string, payload []byte) error {
	f, err := os.CreateTemp(filepath.Dir(path), ".write-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	_, err = f.Write(payload)
	if err == nil {
		err = f.Sync()
	}
	if closeErr := f.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	return os.Rename(f.Name(), path)
}

func openIdentity(root string) (*identity, error) {
	path := filepath.Join(root, "space-id")
	id, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		id = []byte(digest(secret(32))[:32])
		err = writePrivate(path, id)
	}
	if err != nil {
		return nil, err
	}
	if !validHex(string(id), 32) {
		return nil, errors.New("invalid space-id")
	}
	return &identity{root: root, spaceID: string(id)}, nil
}

// NewPairCode can be run by the local administrator while the server is live.
func NewPairCode(dataDir string) (string, error) {
	dir := filepath.Join(dataDir, "pairings")
	if err := os.MkdirAll(dir, 0700); err != nil {
		return "", err
	}
	// Expired codes are unusable even in a restored backup. Sweep when
	// issuing a new one, so no background worker is needed on idle servers.
	entries, err := os.ReadDir(dir)
	if err != nil {
		return "", err
	}
	for _, e := range entries {
		if validHex(e.Name(), 64) && e.Type().IsRegular() {
			path := filepath.Join(dir, e.Name())
			if b, err := os.ReadFile(path); err == nil && !validExpiry(b) {
				_ = os.Remove(path)
			}
		}
	}
	code := secret(18)
	expiry := time.Now().Add(10 * time.Minute).UTC().Format(time.RFC3339)
	return code, writePrivate(filepath.Join(dir, digest(code)), []byte(expiry))
}

func validExpiry(b []byte) bool {
	expiry, err := time.Parse(time.RFC3339, string(b))
	return err == nil && time.Now().Before(expiry)
}

func Devices(dataDir string) ([]Device, error) {
	dir := filepath.Join(dataDir, "devices")
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	var devices []Device
	for _, e := range entries {
		if !validHex(e.Name(), 32) {
			continue
		}
		b, err := os.ReadFile(filepath.Join(dir, e.Name()))
		if err != nil {
			return nil, err
		}
		var d Device
		if err := json.Unmarshal(b, &d); err != nil {
			return nil, err
		}
		devices = append(devices, d)
	}
	return devices, nil
}

func Revoke(dataDir, deviceID string) error {
	if !validHex(deviceID, 32) {
		return errors.New("invalid device ID")
	}
	return os.Remove(filepath.Join(dataDir, "devices", deviceID))
}

// Use a small global window because a reverse proxy may mask peer addresses.
// Never accept X-Forwarded-For as proof of identity.
func (i *identity) allowPair() bool {
	i.mu.Lock()
	defer i.mu.Unlock()
	if time.Since(i.window) >= time.Minute {
		i.window, i.attempts = time.Now(), 0
	}
	i.attempts++
	return i.attempts <= 30
}

func (i *identity) consume(code string) bool {
	// Serialize the read and removal, including on Windows where a deleted
	// file may remain available through already-open handles.
	i.mu.Lock()
	defer i.mu.Unlock()
	path := filepath.Join(i.root, "pairings", digest(strings.TrimSpace(code)))
	b, err := os.ReadFile(path)
	if err != nil || os.Remove(path) != nil {
		return false
	}
	return validExpiry(b)
}

func (i *identity) pair(w http.ResponseWriter, r *http.Request) {
	if !i.allowPair() {
		fail(w, 429, "too many pairing attempts")
		return
	}
	var p syncproto.PairRequest
	if !decode(w, r, 2048, &p) {
		return
	}
	p.Name = strings.TrimSpace(p.Name)
	if p.Name == "" {
		p.Name = "DMplan"
	}
	if len(p.Name) > 128 || strings.IndexFunc(p.Name, unicode.IsControl) >= 0 {
		fail(w, 400, "invalid device name")
		return
	}
	if !i.consume(p.Code) {
		fail(w, 401, "invalid or expired pairing code")
		return
	}
	token := secret(32)
	h := digest(token)
	d := Device{ID: h[:32], Name: p.Name, CreatedAt: time.Now().UTC().Format(time.RFC3339)}
	record, _ := json.Marshal(credential{Device: d, Hash: h})
	if err := writePrivate(filepath.Join(i.root, "devices", d.ID), record); err != nil {
		failStorage(w, err)
		return
	}
	reply(w, syncproto.Session{Token: token, DeviceID: d.ID, SpaceID: i.spaceID})
}

func (i *identity) authenticate(r *http.Request) (Device, bool) {
	token, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	if !ok || len(token) != 43 {
		return Device{}, false
	}
	h := digest(token)
	b, err := os.ReadFile(filepath.Join(i.root, "devices", h[:32]))
	var c credential
	ok = err == nil && json.Unmarshal(b, &c) == nil && c.Hash == h && c.ID == h[:32]
	return c.Device, ok
}

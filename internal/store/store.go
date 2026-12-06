package store

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const (
	appDirName     = "DMplan"
	storeFileName  = "dmplan-store.json"
	backupSuffix   = ".bak"
	tempSuffix     = ".tmp"
	backupsDirName = "backups"
	mediaDirName   = "media"
	maxMediaBytes  = 150 * 1024 * 1024
)

// Config configures a Store instance.
type Config struct {
	BaseDir string
	Now     func() time.Time
	Rename  func(oldpath, newpath string) error
}

// SaveResult matches the IPC payload returned when saving the database.
type SaveResult struct {
	Ok   bool   `json:"ok"`
	Path string `json:"path"`
}

// Store provides thread-safe local persistence compatible with DMplan userData layout.
type Store struct {
	mu      sync.Mutex
	baseDir string
	now     func() time.Time
	rename  func(oldpath, newpath string) error
}

// DefaultBaseDir returns the OS-standard DMplan userData directory:
// %APPDATA%\DMplan on Windows and $XDG_CONFIG_HOME/DMplan (~/.config/DMplan) on Linux.
func DefaultBaseDir() (string, error) {
	cfgDir, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(cfgDir, appDirName), nil
}

// New creates a new Store without eagerly creating directories or files on disk.
func New(cfg Config) (*Store, error) {
	baseDir := cfg.BaseDir
	if baseDir == "" {
		var err error
		baseDir, err = DefaultBaseDir()
		if err != nil {
			return nil, err
		}
	}
	now := cfg.Now
	if now == nil {
		now = time.Now
	}
	rename := cfg.Rename
	if rename == nil {
		rename = os.Rename
	}
	return &Store{
		baseDir: baseDir,
		now:     now,
		rename:  rename,
	}, nil
}

// BaseDir returns the base userData directory path.
func (s *Store) BaseDir() string {
	return s.baseDir
}

// FilePath returns the primary store file path (dmplan-store.json).
func (s *Store) FilePath() string {
	return filepath.Join(s.baseDir, storeFileName)
}

// BackupFilePath returns the rolling backup file path (dmplan-store.json.bak).
func (s *Store) BackupFilePath() string {
	return s.FilePath() + backupSuffix
}

// BackupsDir returns the daily snapshots directory path (backups/).
func (s *Store) BackupsDir() string {
	return filepath.Join(s.baseDir, backupsDirName)
}

// MediaDir returns the content-addressed media assets directory path (media/).
func (s *Store) MediaDir() string {
	return filepath.Join(s.baseDir, mediaDirName)
}

// NormalizeMediaExt maps a file extension or MIME type to a canonical lowercase extension and MIME type.
func NormalizeMediaExt(extOrMime string) (ext string, mimeType string, ok bool) {
	v := strings.ToLower(strings.TrimSpace(extOrMime))
	if idx := strings.IndexByte(v, ';'); idx >= 0 {
		v = strings.TrimSpace(v[:idx])
	}
	switch v {
	case ".svg", "svg", "image/svg+xml":
		return ".svg", "image/svg+xml", true
	case ".png", "png", "image/png":
		return ".png", "image/png", true
	case ".jpg", ".jpeg", "jpg", "jpeg", "image/jpeg", "image/jpg":
		return ".jpg", "image/jpeg", true
	case ".gif", "gif", "image/gif":
		return ".gif", "image/gif", true
	case ".webp", "webp", "image/webp":
		return ".webp", "image/webp", true
	case ".bmp", "bmp", "image/bmp":
		return ".bmp", "image/bmp", true
	case ".avif", "avif", "image/avif":
		return ".avif", "image/avif", true
	case ".pdf", "pdf", "application/pdf":
		return ".pdf", "application/pdf", true
	default:
		return "", "", false
	}
}

// IsValidMediaID checks that mediaID is a strict `<16..64 lowercase hex>.<allowed ext>` filename
// with zero path separators or traversal segments.
func IsValidMediaID(mediaID string) bool {
	if mediaID == "" || strings.ContainsAny(mediaID, `/\`) || strings.Contains(mediaID, "..") {
		return false
	}
	if filepath.Base(mediaID) != mediaID {
		return false
	}
	ext := filepath.Ext(mediaID)
	normExt, _, ok := NormalizeMediaExt(ext)
	if !ok || ext != normExt {
		return false
	}
	stem := strings.TrimSuffix(mediaID, ext)
	if len(stem) < 16 || len(stem) > 64 {
		return false
	}
	for i := 0; i < len(stem); i++ {
		c := stem[i]
		if !((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f')) {
			return false
		}
	}
	return true
}

// SaveMedia stores image/SVG bytes under `media/<sha256-128bit>.<ext>` atomically with deduplication.
func (s *Store) SaveMedia(extOrMime string, data []byte) (mediaID string, mimeType string, err error) {
	if len(data) == 0 {
		return "", "", errors.New("empty media payload")
	}
	if len(data) > maxMediaBytes {
		return "", "", fmt.Errorf("media payload exceeds %d MB limit", maxMediaBytes/(1024*1024))
	}
	ext, mimeType, ok := NormalizeMediaExt(extOrMime)
	if !ok {
		return "", "", fmt.Errorf("unsupported media format: %q", extOrMime)
	}

	sum := sha256.Sum256(data)
	mediaID = hex.EncodeToString(sum[:16]) + ext

	s.mu.Lock()
	defer s.mu.Unlock()

	mediaDir := s.MediaDir()
	if err := os.MkdirAll(mediaDir, 0o755); err != nil {
		return "", "", err
	}
	targetPath := filepath.Join(mediaDir, mediaID)
	if info, statErr := os.Stat(targetPath); statErr == nil && !info.IsDir() && info.Size() == int64(len(data)) {
		return mediaID, mimeType, nil
	}
	if err := s.writeFileAtomic(targetPath, data, 0o644); err != nil {
		return "", "", err
	}
	return mediaID, mimeType, nil
}

// LoadMedia reads a content-addressed media asset from `media/<mediaID>`.
func (s *Store) LoadMedia(mediaID string) (data []byte, mimeType string, found bool, err error) {
	cleanID := strings.ToLower(strings.TrimSpace(mediaID))
	if !IsValidMediaID(cleanID) {
		return nil, "", false, errors.New("invalid media ID")
	}
	_, mimeType, _ = NormalizeMediaExt(filepath.Ext(cleanID))

	s.mu.Lock()
	defer s.mu.Unlock()

	targetPath := filepath.Join(s.MediaDir(), cleanID)
	raw, readErr := os.ReadFile(targetPath)
	if readErr != nil {
		if errors.Is(readErr, os.ErrNotExist) {
			return nil, "", false, nil
		}
		return nil, "", false, readErr
	}
	return raw, mimeType, true, nil
}

// ExportAllMediaBase64 returns all valid assets in `media/` encoded as `data:<mime>;base64,...` strings.
func (s *Store) ExportAllMediaBase64() (map[string]string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	out := make(map[string]string)
	entries, err := os.ReadDir(s.MediaDir())
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return out, nil
		}
		return nil, err
	}
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		name := entry.Name()
		if !IsValidMediaID(name) {
			continue
		}
		_, mimeType, ok := NormalizeMediaExt(filepath.Ext(name))
		if !ok {
			continue
		}
		raw, readErr := os.ReadFile(filepath.Join(s.MediaDir(), name))
		if readErr != nil || len(raw) == 0 || len(raw) > maxMediaBytes {
			continue
		}
		out[name] = "data:" + mimeType + ";base64," + base64.StdEncoding.EncodeToString(raw)
	}
	return out, nil
}

// ImportMediaBase64 restores media assets exported by ExportAllMediaBase64 into `media/`.
func (s *Store) ImportMediaBase64(bundle map[string]string) (int, error) {
	if len(bundle) == 0 {
		return 0, nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()

	mediaDir := s.MediaDir()
	if err := os.MkdirAll(mediaDir, 0o755); err != nil {
		return 0, err
	}

	imported := 0
	for rawID, encoded := range bundle {
		cleanID := strings.ToLower(strings.TrimSpace(rawID))
		if !IsValidMediaID(cleanID) {
			continue
		}
		b64 := strings.TrimSpace(encoded)
		if comma := strings.IndexByte(b64, ','); comma >= 0 && strings.HasPrefix(strings.ToLower(b64[:comma]), "data:") {
			b64 = b64[comma+1:]
		}
		raw, decErr := base64.StdEncoding.DecodeString(b64)
		if decErr != nil || len(raw) == 0 || len(raw) > maxMediaBytes {
			continue
		}
		targetPath := filepath.Join(mediaDir, cleanID)
		if err := s.writeFileAtomic(targetPath, raw, 0o644); err != nil {
			return imported, err
		}
		imported++
	}
	return imported, nil
}

// Load reads dmplan-store.json, falling back to dmplan-store.json.bak if missing or invalid JSON.
// Returns (nil, nil) when neither exists or contains valid JSON. Does not create directories or files.
func (s *Store) Load() (*string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if raw, ok := readValidJSON(s.FilePath()); ok {
		return &raw, nil
	}
	if raw, ok := readValidJSON(s.BackupFilePath()); ok {
		return &raw, nil
	}
	return nil, nil
}

// Save validates jsonString as a JSON object, writes atomically via .tmp, preserves a valid
// prior primary file in .bak via an atomic write, renames .tmp -> primary with a copy+remove
// fallback for Windows file locks, and writes/heals the daily UTC snapshot atomically.
func (s *Store) Save(jsonString string) (SaveResult, error) {
	payload := []byte(jsonString)
	if !isValidJSONObject(payload) {
		return SaveResult{}, errors.New("invalid JSON object payload")
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	if err := os.MkdirAll(s.baseDir, 0o755); err != nil {
		return SaveResult{}, err
	}

	storePath := s.FilePath()
	tmpPath := storePath + tempSuffix
	backupPath := s.BackupFilePath()

	if err := os.WriteFile(tmpPath, payload, 0o644); err != nil {
		_ = os.Remove(tmpPath)
		return SaveResult{}, err
	}
	tmpMoved := false
	defer func() {
		if !tmpMoved {
			_ = os.Remove(tmpPath)
		}
	}()

	if existingValid, ok := readValidJSON(storePath); ok {
		if err := s.writeFileAtomic(backupPath, []byte(existingValid), 0o644); err != nil {
			return SaveResult{}, err
		}
	}

	if err := s.renameWithFallback(tmpPath, storePath, 0o644); err != nil {
		return SaveResult{}, err
	}
	tmpMoved = true

	backupsDir := s.BackupsDir()
	if err := os.MkdirAll(backupsDir, 0o755); err != nil {
		return SaveResult{}, err
	}

	todayKey := s.now().UTC().Format("2006-01-02")
	dailySnap := filepath.Join(backupsDir, fmt.Sprintf("dmplan-%s.json", todayKey))
	if _, ok := readValidJSON(dailySnap); !ok {
		if err := s.writeFileAtomic(dailySnap, payload, 0o644); err != nil {
			return SaveResult{}, err
		}
	}

	return SaveResult{
		Ok:   true,
		Path: storePath,
	}, nil
}

func (s *Store) writeFileAtomic(targetPath string, data []byte, perm os.FileMode) error {
	tmpPath := targetPath + tempSuffix
	if err := os.WriteFile(tmpPath, data, perm); err != nil {
		_ = os.Remove(tmpPath)
		return err
	}
	if err := s.renameWithFallback(tmpPath, targetPath, perm); err != nil {
		_ = os.Remove(tmpPath)
		return err
	}
	return nil
}

func (s *Store) renameWithFallback(srcPath, dstPath string, perm os.FileMode) error {
	if err := s.rename(srcPath, dstPath); err != nil {
		// Fallback if Windows antivirus or another reader transiently holds a lock on dstPath.
		if copyErr := copyFile(srcPath, dstPath, perm); copyErr != nil {
			return copyErr
		}
		_ = os.Remove(srcPath)
	}
	return nil
}

func isValidJSONObject(data []byte) bool {
	if !json.Valid(data) {
		return false
	}
	var obj map[string]any
	if err := json.Unmarshal(data, &obj); err != nil {
		return false
	}
	return obj != nil
}

func readValidJSON(path string) (string, bool) {
	data, err := os.ReadFile(path)
	if err != nil {
		return "", false
	}
	if !isValidJSONObject(data) {
		return "", false
	}
	return string(data), true
}

func copyFile(src, dst string, perm os.FileMode) error {
	data, err := os.ReadFile(src)
	if err != nil {
		return err
	}
	return os.WriteFile(dst, data, perm)
}

package store

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"time"
)

const (
	appDirName     = "DMplan"
	storeFileName  = "dmplan-store.json"
	backupSuffix   = ".bak"
	tempSuffix     = ".tmp"
	backupsDirName = "backups"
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

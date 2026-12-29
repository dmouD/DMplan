package store

import (
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"hash"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const (
	appDirName                = "DMplan"
	storeFileName             = "dmplan-store.json"
	backupSuffix              = ".bak"
	tempSuffix                = ".tmp"
	backupsDirName            = "backups"
	mediaDirName              = "media"
	MaxMediaBytes             = 500 * 1024 * 1024
	maxMediaBytes             = MaxMediaBytes
	maxInlineBackupMediaBytes = 50 * 1024 * 1024
	maxMediaReadChunkBytes    = 16 * 1024 * 1024
	defaultMediaReadChunk     = 8 * 1024 * 1024
)

type mediaUploadSession struct {
	file      *os.File
	tmpPath   string
	hasher    hash.Hash
	ext       string
	mimeType  string
	written   int64
	expected  int64
	createdAt time.Time
}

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
	mu       sync.Mutex
	uploadMu sync.Mutex
	uploads  map[string]*mediaUploadSession
	baseDir  string
	now      func() time.Time
	rename   func(oldpath, newpath string) error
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

// SaveMediaFromFile streams an existing local file on disk into `media/<sha256-128bit>.<ext>`
// with constant memory usage (~64 KB buffer) and atomic deduplication, supporting up to 500 MB PDFs
// without reading the whole file into Go heap or Base64-encoding over IPC.
func (s *Store) SaveMediaFromFile(srcPath string) (mediaID string, mimeType string, size int64, err error) {
	ext, mimeType, ok := NormalizeMediaExt(filepath.Ext(srcPath))
	if !ok {
		return "", "", 0, fmt.Errorf("unsupported media format: %q", filepath.Ext(srcPath))
	}

	srcFile, openErr := os.Open(srcPath)
	if openErr != nil {
		return "", "", 0, openErr
	}
	defer srcFile.Close()

	info, statErr := srcFile.Stat()
	if statErr != nil {
		return "", "", 0, statErr
	}
	if !info.Mode().IsRegular() || info.Size() <= 0 {
		return "", "", 0, errors.New("empty media payload")
	}
	if info.Size() > maxMediaBytes {
		return "", "", 0, fmt.Errorf("media payload exceeds %d MB limit", maxMediaBytes/(1024*1024))
	}

	mediaDir := s.MediaDir()
	if err := os.MkdirAll(mediaDir, 0o755); err != nil {
		return "", "", 0, err
	}

	tmpFile, tmpErr := os.CreateTemp(mediaDir, ".ingest-*"+tempSuffix)
	if tmpErr != nil {
		return "", "", 0, tmpErr
	}
	tmpPath := tmpFile.Name()
	tmpClosed := false
	tmpMoved := false
	defer func() {
		if !tmpClosed {
			_ = tmpFile.Close()
		}
		if !tmpMoved {
			_ = os.Remove(tmpPath)
		}
	}()

	hasher := sha256.New()
	buf := make([]byte, 64*1024)
	written, copyErr := io.CopyBuffer(io.MultiWriter(tmpFile, hasher), io.LimitReader(srcFile, maxMediaBytes+1), buf)
	if copyErr != nil {
		return "", "", 0, copyErr
	}
	if err := tmpFile.Close(); err != nil {
		tmpClosed = true
		return "", "", 0, err
	}
	tmpClosed = true

	if written == 0 {
		return "", "", 0, errors.New("empty media payload")
	}
	if written > maxMediaBytes {
		return "", "", 0, fmt.Errorf("media payload exceeds %d MB limit", maxMediaBytes/(1024*1024))
	}

	sum := hasher.Sum(nil)
	mediaID = hex.EncodeToString(sum[:16]) + ext

	s.mu.Lock()
	defer s.mu.Unlock()

	targetPath := filepath.Join(mediaDir, mediaID)
	if existing, existErr := os.Stat(targetPath); existErr == nil && !existing.IsDir() && existing.Size() == written {
		return mediaID, mimeType, written, nil
	}
	if err := s.renameWithFallback(tmpPath, targetPath, 0o644); err != nil {
		return "", "", 0, err
	}
	tmpMoved = true
	return mediaID, mimeType, written, nil
}

// BeginMediaUpload starts a chunked streaming upload session for large media files (up to 500 MB)
// so WebView clients never allocate oversized Base64 strings.
func (s *Store) BeginMediaUpload(extOrMime string, expectedBytes int64) (uploadID string, mimeType string, err error) {
	ext, mimeType, ok := NormalizeMediaExt(extOrMime)
	if !ok {
		return "", "", fmt.Errorf("unsupported media format: %q", extOrMime)
	}
	if expectedBytes < 0 {
		return "", "", errors.New("invalid negative media size")
	}
	if expectedBytes > maxMediaBytes {
		return "", "", fmt.Errorf("media payload exceeds %d MB limit", maxMediaBytes/(1024*1024))
	}

	mediaDir := s.MediaDir()
	if err := os.MkdirAll(mediaDir, 0o755); err != nil {
		return "", "", err
	}

	var tokenBytes [16]byte
	if _, randErr := rand.Read(tokenBytes[:]); randErr != nil {
		return "", "", randErr
	}
	uploadID = hex.EncodeToString(tokenBytes[:])

	tmpFile, tmpErr := os.CreateTemp(mediaDir, ".upload-"+uploadID+"-*"+tempSuffix)
	if tmpErr != nil {
		return "", "", tmpErr
	}

	now := s.now()
	s.uploadMu.Lock()
	if s.uploads == nil {
		s.uploads = make(map[string]*mediaUploadSession)
	}
	// Garbage-collect abandoned sessions older than 30 minutes
	for id, sess := range s.uploads {
		if now.Sub(sess.createdAt) > 30*time.Minute {
			_ = sess.file.Close()
			_ = os.Remove(sess.tmpPath)
			delete(s.uploads, id)
		}
	}
	s.uploads[uploadID] = &mediaUploadSession{
		file:      tmpFile,
		tmpPath:   tmpFile.Name(),
		hasher:    sha256.New(),
		ext:       ext,
		mimeType:  mimeType,
		written:   0,
		expected:  expectedBytes,
		createdAt: now,
	}
	s.uploadMu.Unlock()

	return uploadID, mimeType, nil
}

// AppendMediaUploadChunk appends raw binary bytes to an active upload session.
func (s *Store) AppendMediaUploadChunk(uploadID string, chunk []byte) (written int64, err error) {
	s.uploadMu.Lock()
	sess, ok := s.uploads[uploadID]
	if !ok {
		s.uploadMu.Unlock()
		return 0, errors.New("unknown or expired media upload session")
	}
	if len(chunk) == 0 {
		w := sess.written
		s.uploadMu.Unlock()
		return w, nil
	}
	if sess.written+int64(len(chunk)) > maxMediaBytes {
		_ = sess.file.Close()
		_ = os.Remove(sess.tmpPath)
		delete(s.uploads, uploadID)
		s.uploadMu.Unlock()
		return 0, fmt.Errorf("media payload exceeds %d MB limit", maxMediaBytes/(1024*1024))
	}
	if _, writeErr := sess.file.Write(chunk); writeErr != nil {
		_ = sess.file.Close()
		_ = os.Remove(sess.tmpPath)
		delete(s.uploads, uploadID)
		s.uploadMu.Unlock()
		return 0, writeErr
	}
	_, _ = sess.hasher.Write(chunk)
	sess.written += int64(len(chunk))
	total := sess.written
	s.uploadMu.Unlock()
	return total, nil
}

// CommitMediaUpload finalizes an upload session and atomically moves it to `media/<sha256-128bit>.<ext>`.
func (s *Store) CommitMediaUpload(uploadID string) (mediaID string, mimeType string, err error) {
	s.uploadMu.Lock()
	sess, ok := s.uploads[uploadID]
	if ok {
		delete(s.uploads, uploadID)
	}
	s.uploadMu.Unlock()

	if !ok {
		return "", "", errors.New("unknown or expired media upload session")
	}
	closeErr := sess.file.Close()
	defer func() {
		_ = os.Remove(sess.tmpPath)
	}()
	if closeErr != nil {
		return "", "", closeErr
	}
	if sess.written <= 0 {
		return "", "", errors.New("empty media payload")
	}
	if sess.expected > 0 && sess.written != sess.expected {
		return "", "", fmt.Errorf("media upload size mismatch: received %d bytes, expected %d", sess.written, sess.expected)
	}

	sum := sess.hasher.Sum(nil)
	mediaID = hex.EncodeToString(sum[:16]) + sess.ext
	mimeType = sess.mimeType

	s.mu.Lock()
	defer s.mu.Unlock()

	targetPath := filepath.Join(s.MediaDir(), mediaID)
	if existing, statErr := os.Stat(targetPath); statErr == nil && !existing.IsDir() && existing.Size() == sess.written {
		return mediaID, mimeType, nil
	}
	if err := s.renameWithFallback(sess.tmpPath, targetPath, 0o644); err != nil {
		return "", "", err
	}
	return mediaID, mimeType, nil
}

// AbortMediaUpload cancels an active upload session and removes its temporary file.
func (s *Store) AbortMediaUpload(uploadID string) {
	s.uploadMu.Lock()
	sess, ok := s.uploads[uploadID]
	if ok {
		delete(s.uploads, uploadID)
	}
	s.uploadMu.Unlock()
	if ok {
		_ = sess.file.Close()
		_ = os.Remove(sess.tmpPath)
	}
}

// StatMedia returns the byte size and MIME type of a stored media asset without reading its contents into RAM.
func (s *Store) StatMedia(mediaID string) (size int64, mimeType string, found bool, err error) {
	cleanID := strings.ToLower(strings.TrimSpace(mediaID))
	if !IsValidMediaID(cleanID) {
		return 0, "", false, errors.New("invalid media ID")
	}
	_, mimeType, _ = NormalizeMediaExt(filepath.Ext(cleanID))

	s.mu.Lock()
	defer s.mu.Unlock()

	targetPath := filepath.Join(s.MediaDir(), cleanID)
	info, statErr := os.Stat(targetPath)
	if statErr != nil {
		if errors.Is(statErr, os.ErrNotExist) {
			return 0, "", false, nil
		}
		return 0, "", false, statErr
	}
	if info.IsDir() {
		return 0, "", false, nil
	}
	return info.Size(), mimeType, true, nil
}

// LoadMediaChunk reads a bounded byte range `[offset, offset+length)` from `media/<mediaID>`
// so large PDFs (up to 500 MB) stream smoothly across IPC without large heap or Base64 allocations.
func (s *Store) LoadMediaChunk(mediaID string, offset int64, length int) (chunk []byte, totalSize int64, mimeType string, found bool, err error) {
	cleanID := strings.ToLower(strings.TrimSpace(mediaID))
	if !IsValidMediaID(cleanID) {
		return nil, 0, "", false, errors.New("invalid media ID")
	}
	if offset < 0 {
		return nil, 0, "", false, errors.New("invalid negative chunk offset")
	}
	if length <= 0 {
		length = defaultMediaReadChunk
	}
	if length > maxMediaReadChunkBytes {
		length = maxMediaReadChunkBytes
	}
	_, mimeType, _ = NormalizeMediaExt(filepath.Ext(cleanID))

	s.mu.Lock()
	targetPath := filepath.Join(s.MediaDir(), cleanID)
	f, openErr := os.Open(targetPath)
	s.mu.Unlock()

	if openErr != nil {
		if errors.Is(openErr, os.ErrNotExist) {
			return nil, 0, "", false, nil
		}
		return nil, 0, "", false, openErr
	}
	defer f.Close()

	info, statErr := f.Stat()
	if statErr != nil {
		return nil, 0, "", false, statErr
	}
	totalSize = info.Size()
	if offset >= totalSize {
		return []byte{}, totalSize, mimeType, true, nil
	}
	toRead := int64(length)
	if remaining := totalSize - offset; remaining < toRead {
		toRead = remaining
	}
	buf := make([]byte, toRead)
	n, readErr := f.ReadAt(buf, offset)
	if readErr != nil && !errors.Is(readErr, io.EOF) {
		return nil, 0, "", false, readErr
	}
	return buf[:n], totalSize, mimeType, true, nil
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
		info, infoErr := entry.Info()
		if infoErr != nil {
			return nil, infoErr
		}
		if info.Size() > maxInlineBackupMediaBytes {
			continue
		}
		if !info.Mode().IsRegular() || info.Size() == 0 {
			return nil, fmt.Errorf("附件无法读取或为空：%s", name)
		}
		raw, readErr := os.ReadFile(filepath.Join(s.MediaDir(), name))
		if readErr != nil {
			return nil, readErr
		}
		if int64(len(raw)) != info.Size() {
			return nil, fmt.Errorf("导出时附件大小发生变化：%s", name)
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

	// Validate the entire bundle before exposing any files to the current library.
	// Stage one decoded attachment at a time to bound peak memory for large backups.
	stage, err := os.MkdirTemp(mediaDir, ".restore-")
	if err != nil {
		return 0, err
	}
	defer os.RemoveAll(stage)
	seen := make(map[string]bool, len(bundle))
	var pending []string
	for rawID, encoded := range bundle {
		cleanID := strings.ToLower(strings.TrimSpace(rawID))
		if !IsValidMediaID(cleanID) || seen[cleanID] {
			return 0, errors.New("备份中的附件 ID 无效或重复")
		}
		seen[cleanID] = true
		b64 := strings.TrimSpace(encoded)
		if comma := strings.IndexByte(b64, ','); comma >= 0 && strings.HasPrefix(strings.ToLower(b64[:comma]), "data:") {
			b64 = b64[comma+1:]
		}
		raw, decErr := base64.StdEncoding.DecodeString(b64)
		if decErr != nil || len(raw) == 0 || len(raw) > maxMediaBytes {
			return 0, fmt.Errorf("备份附件内容无效：%s", cleanID)
		}
		targetPath := filepath.Join(mediaDir, cleanID)
		// Old browser backups can have non-SHA media IDs. Compare the bytes
		// instead of assuming a particular hash format for existing attachments.
		if info, err := os.Lstat(targetPath); err == nil {
			if info.Mode().IsRegular() && info.Size() == int64(len(raw)) {
				existing, err := os.ReadFile(targetPath)
				if err != nil {
					return 0, err
				}
				if bytes.Equal(existing, raw) {
					continue
				}
			}
			return 0, fmt.Errorf("同名附件内容不同，未覆盖本机文件：%s", cleanID)
		} else if !errors.Is(err, os.ErrNotExist) {
			return 0, err
		}
		if err := os.WriteFile(filepath.Join(stage, cleanID), raw, 0o644); err != nil {
			return 0, err
		}
		pending = append(pending, cleanID)
	}
	for i, id := range pending {
		if err := s.rename(filepath.Join(stage, id), filepath.Join(mediaDir, id)); err != nil {
			for _, added := range pending[:i] {
				_ = os.Remove(filepath.Join(mediaDir, added))
			}
			return 0, err
		}
	}
	return len(bundle), nil
}

var errInvalidStore = errors.New("本地学习库文件内容损坏")

// Load reads dmplan-store.json, falling back to dmplan-store.json.bak if missing or invalid JSON.
// Returns (nil, nil) when neither exists or contains valid JSON. Does not create directories or files.
func (s *Store) Load() (*string, error) {
	raw, _, err := s.LoadWithSource()
	if errors.Is(err, errInvalidStore) {
		return nil, nil
	}
	return raw, err
}

// LoadWithSource reports a fresh workspace only when both files are missing.
// A read error must not trigger initialization or replace a temporarily
// inaccessible primary with an older backup.
func (s *Store) LoadWithSource() (*string, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	primary, err := readValidJSON(s.FilePath())
	if err != nil && !errors.Is(err, errInvalidStore) {
		return nil, false, err
	}
	if primary != "" {
		return &primary, true, nil
	}
	backup, backupErr := readValidJSON(s.BackupFilePath())
	if backupErr != nil {
		return nil, false, backupErr
	}
	if backup != "" {
		return &backup, false, nil
	}
	return nil, false, err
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

	existingValid, err := readValidJSON(storePath)
	if err != nil && !errors.Is(err, errInvalidStore) {
		return SaveResult{}, err
	}
	// An error returned to the UI must not leave a restored database active
	// on disk while the user is still looking at the previous library.
	backupsDir := s.BackupsDir()
	if err := os.MkdirAll(backupsDir, 0o755); err != nil {
		return SaveResult{}, err
	}

	todayKey := s.now().UTC().Format("2006-01-02")
	dailySnap := filepath.Join(backupsDir, fmt.Sprintf("dmplan-%s.json", todayKey))
	snapshot, err := os.ReadFile(dailySnap)
	missing := errors.Is(err, os.ErrNotExist)
	if err != nil && !missing {
		return SaveResult{}, err
	}
	wroteSnapshot := missing || !isValidJSONObject(snapshot)
	if wroteSnapshot {
		if err := s.writeFileAtomic(dailySnap, payload, 0o644); err != nil {
			return SaveResult{}, err
		}
	}

	// The daily file belongs to the first successful save. If a later step
	// fails, roll back only our own write, preserving any pre-existing file.
	failSave := func(cause error) (SaveResult, error) {
		if !wroteSnapshot {
			return SaveResult{}, cause
		}
		current, readErr := os.ReadFile(dailySnap)
		if readErr != nil || !bytes.Equal(current, payload) {
			return SaveResult{}, errors.Join(cause, readErr)
		}
		if missing {
			return SaveResult{}, errors.Join(cause, os.Remove(dailySnap))
		}
		return SaveResult{}, errors.Join(cause, s.writeFileAtomic(dailySnap, snapshot, 0o644))
	}
	if existingValid != "" {
		if err := s.writeFileAtomic(backupPath, []byte(existingValid), 0o644); err != nil {
			return failSave(err)
		}
	}
	if err := s.renameWithFallback(tmpPath, storePath, 0o644); err != nil {
		return failSave(err)
	}
	tmpMoved = true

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

// Only a missing file returns an empty string without an error.
func readValidJSON(path string) (string, error) {
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	if !isValidJSONObject(data) {
		return "", errInvalidStore
	}
	return string(data), nil
}

func copyFile(src, dst string, perm os.FileMode) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()

	out, err := os.OpenFile(dst, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, perm)
	if err != nil {
		return err
	}
	buf := make([]byte, 64*1024)
	_, copyErr := io.CopyBuffer(out, in, buf)
	closeErr := out.Close()
	if copyErr != nil {
		_ = os.Remove(dst)
		return copyErr
	}
	if closeErr != nil {
		_ = os.Remove(dst)
		return closeErr
	}
	return nil
}

package store

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
)

// ReadSyncSource intentionally ignores the rolling fallback. A damaged or
// missing primary must not be silently published as a new sync revision.
func (s *Store) ReadSyncSource() (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	b, err := os.ReadFile(s.FilePath())
	if err != nil {
		return "", errors.New("无法读取本机主库，已暂停同步")
	}
	return string(b), nil
}

// ApplySyncSource compares and replaces under the same lock as Save. A
// separate recovery point survives the next save (which rotates .bak).
func (s *Store) ApplySyncSource(original, replacement string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	existing, err := os.ReadFile(s.FilePath())
	if err != nil || !bytes.Equal(existing, []byte(original)) {
		return errors.New("本机已有新修改，请重新同步")
	}
	if !isValidJSONObject([]byte(replacement)) {
		return errors.New("下载的学习库无效")
	}
	if err = os.MkdirAll(s.BackupsDir(), 0700); err != nil {
		return err
	}
	recovery, err := os.CreateTemp(s.BackupsDir(), "before-sync-"+s.now().UTC().Format("20060102-150405")+"-*.json")
	if err != nil {
		return err
	}
	if _, err = recovery.Write(existing); err == nil {
		err = recovery.Sync()
	}
	closeErr := recovery.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	if err = s.writeFileAtomic(s.BackupFilePath(), existing, 0600); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(s.FilePath()), ".sync-*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	if _, err = tmp.WriteString(replacement); err == nil {
		err = tmp.Sync()
	}
	closeErr = tmp.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	// Do not truncate a locked destination on failure.
	return s.rename(tmp.Name(), s.FilePath())
}

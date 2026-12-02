package store

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"sync"
	"testing"
	"time"
)

func tempStoreBase(t *testing.T, subdirs ...string) string {
	t.Helper()
	tempRoot := t.TempDir()
	if len(subdirs) == 0 {
		subdirs = []string{"DMplan"}
	}
	parts := append([]string{tempRoot}, subdirs...)
	base := filepath.Join(parts...)
	cleanupTarget := filepath.Join(tempRoot, subdirs[0])
	t.Cleanup(func() {
		for i := 0; i < 20; i++ {
			if err := os.RemoveAll(cleanupTarget); err == nil {
				return
			}
			time.Sleep(25 * time.Millisecond)
		}
	})
	return base
}

func TestDefaultBaseDirAndPathAccessors(t *testing.T) {
	switch runtime.GOOS {
	case "windows":
		customAppData := filepath.Join(t.TempDir(), "Roaming")
		t.Setenv("APPDATA", customAppData)

		dir, err := DefaultBaseDir()
		if err != nil {
			t.Fatalf("DefaultBaseDir() error: %v", err)
		}
		want := filepath.Join(customAppData, "DMplan")
		if dir != want {
			t.Fatalf("DefaultBaseDir() = %q, want %q", dir, want)
		}
	case "linux":
		xdgDir := filepath.Join(t.TempDir(), "xdg-config")
		t.Setenv("XDG_CONFIG_HOME", xdgDir)
		dir, err := DefaultBaseDir()
		if err != nil {
			t.Fatalf("DefaultBaseDir() with XDG_CONFIG_HOME error: %v", err)
		}
		if want := filepath.Join(xdgDir, "DMplan"); dir != want {
			t.Fatalf("DefaultBaseDir() = %q, want %q", dir, want)
		}

		homeDir := filepath.Join(t.TempDir(), "home")
		t.Setenv("XDG_CONFIG_HOME", "")
		t.Setenv("HOME", homeDir)
		dir, err = DefaultBaseDir()
		if err != nil {
			t.Fatalf("DefaultBaseDir() with HOME error: %v", err)
		}
		if want := filepath.Join(homeDir, ".config", "DMplan"); dir != want {
			t.Fatalf("DefaultBaseDir() = %q, want %q", dir, want)
		}
	default:
		dir, err := DefaultBaseDir()
		if err != nil {
			t.Fatalf("DefaultBaseDir() error: %v", err)
		}
		if filepath.Base(dir) != "DMplan" {
			t.Fatalf("filepath.Base(DefaultBaseDir()) = %q, want DMplan", filepath.Base(dir))
		}
	}

	base := tempStoreBase(t)
	st, err := New(Config{BaseDir: base})
	if err != nil {
		t.Fatalf("New() error: %v", err)
	}
	if st.BaseDir() != base {
		t.Fatalf("BaseDir() = %q, want %q", st.BaseDir(), base)
	}
	if got, want := st.FilePath(), filepath.Join(base, "dmplan-store.json"); got != want {
		t.Fatalf("FilePath() = %q, want %q", got, want)
	}
	if got, want := st.BackupFilePath(), filepath.Join(base, "dmplan-store.json.bak"); got != want {
		t.Fatalf("BackupFilePath() = %q, want %q", got, want)
	}
	if got, want := st.BackupsDir(), filepath.Join(base, "backups"); got != want {
		t.Fatalf("BackupsDir() = %q, want %q", got, want)
	}
}

func TestLoad_EmptyFirstLaunchDoesNotCreateDirectories(t *testing.T) {
	base := tempStoreBase(t, "nonexistent", "DMplan")
	st, err := New(Config{BaseDir: base})
	if err != nil {
		t.Fatalf("New() error: %v", err)
	}

	got, err := st.Load()
	if err != nil {
		t.Fatalf("Load() error: %v", err)
	}
	if got != nil {
		t.Fatalf("Load() = %q, want nil", *got)
	}
	if _, statErr := os.Stat(base); !os.IsNotExist(statErr) {
		t.Fatalf("Load() should not create baseDir %q, stat err = %v", base, statErr)
	}
}

func TestSaveAndLoad_RoundTripAndBackupCreation(t *testing.T) {
	fixedNow := time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC)
	base := tempStoreBase(t)
	st, err := New(Config{
		BaseDir: base,
		Now:     func() time.Time { return fixedNow },
	})
	if err != nil {
		t.Fatalf("New() error: %v", err)
	}

	v1 := `{"schemaVersion":1,"decks":[{"id":"d1"}],"cards":[]}`
	res1, err := st.Save(v1)
	if err != nil {
		t.Fatalf("first Save() error: %v", err)
	}
	if !res1.Ok || res1.Path != st.FilePath() {
		t.Fatalf("first SaveResult = %+v, want Ok=true Path=%q", res1, st.FilePath())
	}

	if _, err := os.Stat(st.BackupFilePath()); !os.IsNotExist(err) {
		t.Fatalf("expected no .bak on first save, stat err = %v", err)
	}

	v2 := `{"schemaVersion":1,"decks":[{"id":"d1"},{"id":"d2"}],"cards":[{"id":"c1"}]}`
	res2, err := st.Save(v2)
	if err != nil {
		t.Fatalf("second Save() error: %v", err)
	}
	if !res2.Ok || res2.Path != st.FilePath() {
		t.Fatalf("second SaveResult = %+v", res2)
	}

	loaded, err := st.Load()
	if err != nil {
		t.Fatalf("Load() error: %v", err)
	}
	if loaded == nil || *loaded != v2 {
		t.Fatalf("Load() = %v, want %q", loaded, v2)
	}

	bakBytes, err := os.ReadFile(st.BackupFilePath())
	if err != nil {
		t.Fatalf("ReadFile(.bak) error: %v", err)
	}
	if string(bakBytes) != v1 {
		t.Fatalf(".bak = %q, want %q", string(bakBytes), v1)
	}
}

func TestLoad_BakFallbackAndBothCorrupt(t *testing.T) {
	base := tempStoreBase(t)
	st, err := New(Config{BaseDir: base})
	if err != nil {
		t.Fatalf("New() error: %v", err)
	}

	v1 := `{"decks":[{"id":"from-bak"}],"cards":[]}`
	v2 := `{"decks":[{"id":"from-primary"}],"cards":[]}`
	if _, err := st.Save(v1); err != nil {
		t.Fatalf("Save(v1) error: %v", err)
	}
	if _, err := st.Save(v2); err != nil {
		t.Fatalf("Save(v2) error: %v", err)
	}

	// Corrupt primary -> falls back to .bak
	if err := os.WriteFile(st.FilePath(), []byte("{corrupt"), 0o644); err != nil {
		t.Fatalf("corrupt primary error: %v", err)
	}
	loaded, err := st.Load()
	if err != nil {
		t.Fatalf("Load() error: %v", err)
	}
	if loaded == nil || *loaded != v1 {
		t.Fatalf("Load() on corrupt primary = %v, want %q", loaded, v1)
	}

	// Missing primary -> falls back to .bak
	if err := os.Remove(st.FilePath()); err != nil {
		t.Fatalf("remove primary error: %v", err)
	}
	loaded, err = st.Load()
	if err != nil {
		t.Fatalf("Load() error: %v", err)
	}
	if loaded == nil || *loaded != v1 {
		t.Fatalf("Load() on missing primary = %v, want %q", loaded, v1)
	}

	// Both corrupt -> returns (nil, nil)
	if err := os.WriteFile(st.FilePath(), []byte("{bad1"), 0o644); err != nil {
		t.Fatalf("write corrupt primary: %v", err)
	}
	if err := os.WriteFile(st.BackupFilePath(), []byte("{bad2"), 0o644); err != nil {
		t.Fatalf("write corrupt bak: %v", err)
	}
	loaded, err = st.Load()
	if err != nil {
		t.Fatalf("Load() when both corrupt returned error: %v", err)
	}
	if loaded != nil {
		t.Fatalf("Load() when both corrupt = %q, want nil", *loaded)
	}
}

func TestSave_AtomicTmpAndWindowsLockFallback(t *testing.T) {
	base := tempStoreBase(t)
	renameCalled := false
	st, err := New(Config{
		BaseDir: base,
		Rename: func(oldpath, newpath string) error {
			renameCalled = true
			return errors.New("simulated Windows file lock")
		},
	})
	if err != nil {
		t.Fatalf("New() error: %v", err)
	}

	payload := `{"decks":[{"id":"locked-save"}],"cards":[]}`
	res, err := st.Save(payload)
	if err != nil {
		t.Fatalf("Save() with lock fallback error: %v", err)
	}
	if !renameCalled {
		t.Fatal("expected injected Rename to be called")
	}
	if !res.Ok || res.Path != st.FilePath() {
		t.Fatalf("SaveResult = %+v", res)
	}

	tmpPath := st.FilePath() + ".tmp"
	if _, err := os.Stat(tmpPath); !os.IsNotExist(err) {
		t.Fatalf("expected .tmp %q to be removed after fallback, stat err = %v", tmpPath, err)
	}

	loaded, err := st.Load()
	if err != nil {
		t.Fatalf("Load() error: %v", err)
	}
	if loaded == nil || *loaded != payload {
		t.Fatalf("Load() = %v, want %q", loaded, payload)
	}
}

func TestSave_DailySnapshotUTCAndNoOverwrite(t *testing.T) {
	base := tempStoreBase(t)
	// 2026-12-02 01:30:00 +08:00 == 2026-12-01 17:30:00 UTC -> UTC date is 2026-12-01
	current := time.Date(2026, 12, 2, 1, 30, 0, 0, time.FixedZone("UTC+8", 8*3600))
	st, err := New(Config{
		BaseDir: base,
		Now:     func() time.Time { return current },
	})
	if err != nil {
		t.Fatalf("New() error: %v", err)
	}

	firstPayload := `{"snapshot":"day1-first"}`
	if _, err := st.Save(firstPayload); err != nil {
		t.Fatalf("Save(first) error: %v", err)
	}

	snapDay1 := filepath.Join(st.BackupsDir(), "dmplan-2026-12-01.json")
	got1, err := os.ReadFile(snapDay1)
	if err != nil {
		t.Fatalf("ReadFile(%q) error: %v", snapDay1, err)
	}
	if string(got1) != firstPayload {
		t.Fatalf("day1 snapshot = %q, want %q", string(got1), firstPayload)
	}

	// Second save on the same UTC day (23:59:00 UTC) must NOT overwrite existing daily snapshot
	current = time.Date(2026, 12, 1, 23, 59, 0, 0, time.UTC)
	secondPayload := `{"snapshot":"day1-second"}`
	if _, err := st.Save(secondPayload); err != nil {
		t.Fatalf("Save(second) error: %v", err)
	}
	got1Again, err := os.ReadFile(snapDay1)
	if err != nil {
		t.Fatalf("ReadFile(%q) error: %v", snapDay1, err)
	}
	if string(got1Again) != firstPayload {
		t.Fatalf("day1 snapshot was overwritten: got %q, want %q", string(got1Again), firstPayload)
	}

	// Next UTC day creates a new snapshot file
	current = time.Date(2026, 12, 2, 0, 1, 0, 0, time.UTC)
	thirdPayload := `{"snapshot":"day2-first"}`
	if _, err := st.Save(thirdPayload); err != nil {
		t.Fatalf("Save(third) error: %v", err)
	}
	snapDay2 := filepath.Join(st.BackupsDir(), "dmplan-2026-12-02.json")
	got2, err := os.ReadFile(snapDay2)
	if err != nil {
		t.Fatalf("ReadFile(%q) error: %v", snapDay2, err)
	}
	if string(got2) != thirdPayload {
		t.Fatalf("day2 snapshot = %q, want %q", string(got2), thirdPayload)
	}
}

func TestSave_InvalidJSONAndNonObjectJSONParity(t *testing.T) {
	base := tempStoreBase(t)
	st, err := New(Config{BaseDir: base})
	if err != nil {
		t.Fatalf("New() error: %v", err)
	}

	invalidCases := []string{
		"",
		"{bad",
		"\xef\xbb\xbf{}",
		`{"ok":true} trailing`,
		"[]",
		"null",
		"123",
		"true",
		`"string"`,
	}
	for _, input := range invalidCases {
		if _, err := st.Save(input); err == nil {
			t.Fatalf("Save(%q) expected error, got nil", input)
		}
	}
	if _, err := os.Stat(base); !os.IsNotExist(err) {
		t.Fatalf("invalid/non-object JSON saves must not create baseDir %q, stat err = %v", base, err)
	}
}

func TestLoad_ScalarJSONFallsBackToBak(t *testing.T) {
	base := tempStoreBase(t)
	st, err := New(Config{BaseDir: base})
	if err != nil {
		t.Fatalf("New() error: %v", err)
	}

	validBak := `{"schemaVersion":1,"decks":[{"id":"bak-recovery"}],"cards":[]}`
	if err := os.MkdirAll(base, 0o755); err != nil {
		t.Fatalf("MkdirAll error: %v", err)
	}
	if err := os.WriteFile(st.BackupFilePath(), []byte(validBak), 0o644); err != nil {
		t.Fatalf("write .bak error: %v", err)
	}

	for _, scalar := range []string{"null", "[]", "123", "true", `"str"`} {
		if err := os.WriteFile(st.FilePath(), []byte(scalar), 0o644); err != nil {
			t.Fatalf("write primary (%s) error: %v", scalar, err)
		}
		loaded, err := st.Load()
		if err != nil {
			t.Fatalf("Load() on scalar primary %s error: %v", scalar, err)
		}
		if loaded == nil || *loaded != validBak {
			t.Fatalf("Load() on scalar primary %s = %v, want %q", scalar, loaded, validBak)
		}
	}
}

func TestSave_CorruptPrimaryPreservesValidBakAndCleansTmpOnFailure(t *testing.T) {
	base := tempStoreBase(t)
	st, err := New(Config{
		BaseDir: base,
		Rename: func(oldpath, newpath string) error {
			return errors.New("simulated rename lock failure")
		},
	})
	if err != nil {
		t.Fatalf("New() error: %v", err)
	}

	if err := os.MkdirAll(base, 0o755); err != nil {
		t.Fatalf("MkdirAll error: %v", err)
	}
	validBak := `{"schemaVersion":1,"decks":[{"id":"precious-bak"}],"cards":[]}`
	if err := os.WriteFile(st.BackupFilePath(), []byte(validBak), 0o644); err != nil {
		t.Fatalf("write .bak error: %v", err)
	}
	if err := os.WriteFile(st.FilePath(), []byte("{corrupt"), 0o444); err != nil {
		t.Fatalf("write corrupt read-only primary error: %v", err)
	}
	t.Cleanup(func() {
		_ = os.Chmod(st.FilePath(), 0o644)
	})

	if _, err := st.Save(`{"schemaVersion":1,"decks":[{"id":"new"}],"cards":[]}`); err == nil {
		t.Fatal("expected Save() to fail when primary is read-only and rename fails")
	}

	bakAfter, err := os.ReadFile(st.BackupFilePath())
	if err != nil {
		t.Fatalf("ReadFile(.bak) error: %v", err)
	}
	if string(bakAfter) != validBak {
		t.Fatalf(".bak was overwritten on corrupt primary save failure: got %q, want %q", string(bakAfter), validBak)
	}

	if _, statErr := os.Stat(st.FilePath() + tempSuffix); !os.IsNotExist(statErr) {
		t.Fatalf("expected .tmp to be cleaned up on Save failure, stat err = %v", statErr)
	}
	if _, statErr := os.Stat(st.BackupFilePath() + tempSuffix); !os.IsNotExist(statErr) {
		t.Fatalf("expected .bak.tmp not to exist, stat err = %v", statErr)
	}
}

func TestSave_HealsCorruptDailySnapshot(t *testing.T) {
	fixedNow := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)
	base := tempStoreBase(t)
	st, err := New(Config{
		BaseDir: base,
		Now:     func() time.Time { return fixedNow },
	})
	if err != nil {
		t.Fatalf("New() error: %v", err)
	}

	if err := os.MkdirAll(st.BackupsDir(), 0o755); err != nil {
		t.Fatalf("MkdirAll(backups) error: %v", err)
	}
	dailySnap := filepath.Join(st.BackupsDir(), "dmplan-2026-12-01.json")
	if err := os.WriteFile(dailySnap, []byte("{truncated"), 0o644); err != nil {
		t.Fatalf("write truncated daily snap error: %v", err)
	}

	freshPayload := `{"schemaVersion":1,"decks":[{"id":"healed"}],"cards":[]}`
	if _, err := st.Save(freshPayload); err != nil {
		t.Fatalf("Save() error: %v", err)
	}

	healedBytes, err := os.ReadFile(dailySnap)
	if err != nil {
		t.Fatalf("ReadFile(dailySnap) error: %v", err)
	}
	if string(healedBytes) != freshPayload {
		t.Fatalf("dailySnap = %q, want %q", string(healedBytes), freshPayload)
	}
	if _, statErr := os.Stat(dailySnap + tempSuffix); !os.IsNotExist(statErr) {
		t.Fatalf("expected dailySnap .tmp to be cleaned up, stat err = %v", statErr)
	}
}

func TestStore_ConcurrentSaveAndLoad(t *testing.T) {
	base := tempStoreBase(t)
	st, err := New(Config{BaseDir: base})
	if err != nil {
		t.Fatalf("New() error: %v", err)
	}

	const workers = 8
	const iters = 15
	var wg sync.WaitGroup
	errCh := make(chan error, workers*iters*2)

	for w := 0; w < workers; w++ {
		wg.Add(1)
		go func(id int) {
			defer wg.Done()
			for i := 0; i < iters; i++ {
				payload := fmt.Sprintf(`{"worker":%d,"iter":%d,"decks":[],"cards":[]}`, id, i)
				if _, err := st.Save(payload); err != nil {
					errCh <- err
					return
				}
				loaded, err := st.Load()
				if err != nil {
					errCh <- err
					return
				}
				if loaded == nil || !json.Valid([]byte(*loaded)) {
					errCh <- fmt.Errorf("invalid loaded state: %v", loaded)
					return
				}
			}
		}(w)
	}

	wg.Wait()
	close(errCh)

	for err := range errCh {
		t.Fatalf("concurrent store error: %v", err)
	}
}

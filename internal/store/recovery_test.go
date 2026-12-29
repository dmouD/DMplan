package store

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestFailedSaveDoesNotClaimDailySnapshot(t *testing.T) {
	for _, initial := range []string{"", "{broken", `{"first":"existing"}`} {
		t.Run(initial, func(t *testing.T) {
			st, err := New(Config{BaseDir: t.TempDir(), Now: func() time.Time {
				return time.Date(2026, 12, 28, 12, 0, 0, 0, time.UTC)
			}})
			if err != nil {
				t.Fatal(err)
			}
			const original = `{"current":1}`
			if err := os.WriteFile(st.FilePath(), []byte(original), 0o600); err != nil {
				t.Fatal(err)
			}
			if err := os.Mkdir(st.BackupsDir(), 0o700); err != nil {
				t.Fatal(err)
			}
			daily := filepath.Join(st.BackupsDir(), "dmplan-2026-12-28.json")
			if initial != "" {
				if err := os.WriteFile(daily, []byte(initial), 0o600); err != nil {
					t.Fatal(err)
				}
			}
			// Block the rolling backup after the daily snapshot has been prepared.
			if err := os.Mkdir(st.BackupFilePath(), 0o700); err != nil {
				t.Fatal(err)
			}
			if _, err := st.Save(`{"restore":"failed"}`); err == nil {
				t.Fatal("expected blocked save to fail")
			}
			got, err := os.ReadFile(daily)
			if (initial == "" && !os.IsNotExist(err)) || (initial != "" && (err != nil || string(got) != initial)) {
				t.Fatalf("failed save changed the day's backup: %q, %v", got, err)
			}
			if err := os.Remove(st.BackupFilePath()); err != nil {
				t.Fatal(err)
			}
			const success = `{"current":2}`
			if _, err := st.Save(success); err != nil {
				t.Fatal(err)
			}
			want := success
			if isValidJSONObject([]byte(initial)) {
				want = initial
			}
			if got, err := os.ReadFile(daily); err != nil || string(got) != want {
				t.Fatalf("wrong snapshot after retry: %q, %v", got, err)
			}
		})
	}
}

func TestSaveKeepsPrimaryWhenDailyBackupCannotBeCreated(t *testing.T) {
	st, err := New(Config{BaseDir: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}
	const original = `{"decks":[],"cards":[]}`
	if err := os.WriteFile(st.FilePath(), []byte(original), 0o600); err != nil {
		t.Fatal(err)
	}
	// A regular file occupying the snapshot folder also fails under administrator accounts.
	if err := os.WriteFile(st.BackupsDir(), []byte("occupied"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := st.Save(`{"decks":[{"id":"new"}],"cards":[]}`); err == nil {
		t.Fatal("unexpected successful save")
	}
	got, err := os.ReadFile(st.FilePath())
	if err != nil || string(got) != original {
		t.Fatalf("failed restore changed the active library: %s, %v", got, err)
	}
}

func TestLoadWithSource_UnreadablePrimaryDoesNotDowngradeToBackup(t *testing.T) {
	st, err := New(Config{BaseDir: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}
	// Make ReadFile fail even when testing as an administrator.
	if err := os.Mkdir(st.FilePath(), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(st.BackupFilePath(), []byte(`{"decks":[],"cards":[]}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if raw, primary, err := st.LoadWithSource(); err == nil || raw != nil || primary {
		t.Fatalf("LoadWithSource() = %v, %v, %v, want a read error", raw, primary, err)
	}
}

func TestMediaUpload_DeclaredSizeMustMatch(t *testing.T) {
	for _, tc := range []struct {
		name     string
		expected int64
		wantOK   bool
	}{
		{"short", 7, false},
		{"long", 5, false},
		{"exact", 6, true},
		{"unknown", 0, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			st, err := New(Config{BaseDir: t.TempDir()})
			if err != nil {
				t.Fatal(err)
			}
			id, _, err := st.BeginMediaUpload("application/pdf", tc.expected)
			if err != nil {
				t.Fatal(err)
			}
			defer st.AbortMediaUpload(id)
			for _, chunk := range []string{"abc", "def"} {
				if _, err = st.AppendMediaUploadChunk(id, []byte(chunk)); err != nil {
					break
				}
			}
			if err == nil {
				_, _, err = st.CommitMediaUpload(id)
			}
			if (err == nil) != tc.wantOK {
				t.Fatalf("upload of 6 bytes with declared length %d returned %v", tc.expected, err)
			}
			entries, err := os.ReadDir(st.MediaDir())
			if err != nil {
				t.Fatal(err)
			}
			if !tc.wantOK && len(entries) != 0 {
				t.Fatalf("failed upload left files: %v", entries)
			}
		})
	}
}

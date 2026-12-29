package store

import (
	"encoding/base64"
	"os"
	"path/filepath"
	"testing"
)

func TestMediaBackupRejectsUnreadableAsset(t *testing.T) {
	st, err := New(Config{BaseDir: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}
	id, _, err := st.SaveMedia("image/png", []byte("image"))
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Truncate(filepath.Join(st.MediaDir(), id), 0); err != nil {
		t.Fatal(err)
	}
	if bundle, err := st.ExportAllMediaBase64(); err == nil || len(bundle) != 0 {
		t.Fatalf("empty attachment silently omitted, got %v, %v", bundle, err)
	}
}

func TestMediaBackupPreservesExistingFilesOnInvalidRestore(t *testing.T) {
	st, err := New(Config{BaseDir: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}
	id, _, err := st.SaveMedia("image/png", []byte("original"))
	if err != nil {
		t.Fatal(err)
	}
	encode := func(s string) string { return "data:image/png;base64," + base64.StdEncoding.EncodeToString([]byte(s)) }
	const newID = "ffeeddccbbaa9988.png" // Legacy backups can use shorter IDs.
	for _, tc := range []struct {
		name, key, value string
	}{
		{"invalid base64", "1122334455667788.png", "%%%"},
		{"same id with different bytes", id, encode("replaced")},
		{"duplicate normalized id", "FFEEDDCCBBAA9988.png", encode("another")},
	} {
		t.Run(tc.name, func(t *testing.T) {
			n, err := st.ImportMediaBase64(map[string]string{newID: encode("new"), tc.key: tc.value})
			if err == nil || n != 0 {
				t.Errorf("partial or conflicting import reported success: %d, %v", n, err)
			}
			original, _, found, err := st.LoadMedia(id)
			if err != nil || !found || string(original) != "original" {
				t.Errorf("existing data changed: %s, %v", original, err)
			}
			entries, err := os.ReadDir(st.MediaDir())
			if err != nil || len(entries) != 1 || entries[0].Name() != id {
				t.Fatalf("restore left extra files: %v, %v", entries, err)
			}
		})
	}
}

func TestMediaBackupRoundTripAndRepeatedRestore(t *testing.T) {
	src, err := New(Config{BaseDir: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}
	id, _, err := src.SaveMedia("application/pdf", []byte("document"))
	if err != nil {
		t.Fatal(err)
	}
	bundle, err := src.ExportAllMediaBase64()
	if err != nil || len(bundle) != 1 || bundle[id] == "" {
		t.Fatalf("export: %v, %v", bundle, err)
	}
	bundle["abcdef0123456789.png"] = base64.StdEncoding.EncodeToString([]byte("legacy"))
	dest, err := New(Config{BaseDir: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		n, err := dest.ImportMediaBase64(bundle)
		if err != nil || n != 2 {
			t.Fatalf("restore %d: %d, %v", i, n, err)
		}
		got, _, ok, err := dest.LoadMedia(id)
		if err != nil || !ok || string(got) != "document" {
			t.Fatalf("bad attachment: %q, %v", got, err)
		}
	}
}

func TestMediaBackupRollsBackOnCommitError(t *testing.T) {
	calls := 0
	st, err := New(Config{BaseDir: t.TempDir(), Rename: func(from, to string) error {
		calls++
		if calls == 2 {
			return os.ErrPermission
		}
		return os.Rename(from, to)
	}})
	if err != nil {
		t.Fatal(err)
	}
	n, err := st.ImportMediaBase64(map[string]string{
		"0000000000000001.png": "YQ==",
		"0000000000000002.png": "Yg==",
	})
	if err == nil || calls != 2 || n != 0 {
		t.Fatalf("expected failed second rename: %d, %v, calls=%d", n, err, calls)
	}
	if files, err := os.ReadDir(st.MediaDir()); err != nil || len(files) != 0 {
		t.Fatalf("partial restore left files: %v, %v", files, err)
	}
}

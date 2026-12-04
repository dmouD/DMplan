package main

import (
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
)

type deltaEntry struct {
	From      string `json:"from"`
	URL       string `json:"url"`
	Size      int64  `json:"size"`
	Signature string `json:"signature"`
}

type archiveEntry struct {
	Version   string `json:"version"`
	URL       string `json:"url"`
	Size      int64  `json:"size"`
	Signature string `json:"signature"`
}

type manifest struct {
	Version   string         `json:"version"`
	Notes     string         `json:"notes,omitempty"`
	Date      string         `json:"date,omitempty"`
	URL       string         `json:"url"`
	Size      int64          `json:"size"`
	Signature string         `json:"signature"`
	Deltas    []deltaEntry   `json:"deltas,omitempty"`
	Previous  []archiveEntry `json:"previous,omitempty"`
}

func main() {
	manifestPath := flag.String("manifest", "", "path to update-<target>.json")
	archivePath := flag.String("archive", "", "path to archive .tar.gz")
	pubKeyB64 := flag.String("pubkey", "", "base64 Ed25519 public key (required for -verify, optional sanity check for signing)")
	keyFile := flag.String("key-file", "", "optional path to mygo-update.key (defaults to MYGO_UPDATER_PRIVATE_KEY or OS config dir)")
	verifyOnly := flag.Bool("verify", false, "verify manifest size and Ed25519 signature instead of re-signing")
	dropDeltas := flag.Bool("drop-deltas", false, "remove delta entries (used when cross-compiling Linux archives on Windows)")
	flag.Parse()

	if *manifestPath == "" || *archivePath == "" {
		fatalf("-manifest and -archive are required")
	}

	rawManifest, err := os.ReadFile(*manifestPath)
	if err != nil {
		fatalf("read manifest %s: %v", *manifestPath, err)
	}
	var m manifest
	if err := json.Unmarshal(rawManifest, &m); err != nil {
		fatalf("parse manifest %s: %v", *manifestPath, err)
	}

	size, digest, err := hashFile(*archivePath)
	if err != nil {
		fatalf("hash archive %s: %v", *archivePath, err)
	}

	if *verifyOnly {
		if strings.TrimSpace(*pubKeyB64) == "" {
			fatalf("-pubkey is required with -verify")
		}
		pub, err := parsePublicKey(*pubKeyB64)
		if err != nil {
			fatalf("parse -pubkey: %v", err)
		}
		if m.Size != size {
			fatalf("manifest size mismatch for %s: manifest=%d actual=%d", *archivePath, m.Size, size)
		}
		if err := verifySignature(pub, digest, m.Signature); err != nil {
			fatalf("signature verification failed for %s: %v", *archivePath, err)
		}
		manifestDir := filepath.Dir(*manifestPath)
		for _, d := range m.Deltas {
			base := filepath.Base(d.URL)
			deltaFile := filepath.Join(manifestDir, base)
			if _, statErr := os.Stat(deltaFile); statErr != nil {
				continue
			}
			dSize, dDigest, err := hashFile(deltaFile)
			if err != nil {
				fatalf("hash delta %s: %v", deltaFile, err)
			}
			if d.Size != dSize {
				fatalf("delta size mismatch for %s: manifest=%d actual=%d", deltaFile, d.Size, dSize)
			}
			if err := verifySignature(pub, dDigest, d.Signature); err != nil {
				fatalf("delta signature verification failed for %s: %v", deltaFile, err)
			}
		}
		fmt.Printf("[resign-update] Verified Ed25519 signature & size (%d bytes) for %s\n", size, filepath.Base(*archivePath))
		return
	}

	priv, err := loadPrivateKey(*keyFile)
	if err != nil {
		fatalf("load private key: %v", err)
	}
	pub := priv.Public().(ed25519.PublicKey)
	if strings.TrimSpace(*pubKeyB64) != "" {
		wantPub, err := parsePublicKey(*pubKeyB64)
		if err != nil {
			fatalf("parse -pubkey: %v", err)
		}
		if !pub.Equal(wantPub) {
			fatalf("private key does not match expected public key")
		}
	}

	sig := base64.StdEncoding.EncodeToString(ed25519.Sign(priv, digest))
	if err := verifySignature(pub, digest, sig); err != nil {
		fatalf("self-verification failed: %v", err)
	}

	m.Size = size
	m.Signature = sig
	if *dropDeltas {
		manifestDir := filepath.Dir(*manifestPath)
		for _, d := range m.Deltas {
			base := filepath.Base(d.URL)
			if strings.HasSuffix(base, ".delta") {
				_ = os.Remove(filepath.Join(manifestDir, base))
			}
		}
		m.Deltas = nil
	}

	encoded, err := json.MarshalIndent(m, "", "  ")
	if err != nil {
		fatalf("marshal manifest: %v", err)
	}
	encoded = append(encoded, '\n')

	tmpPath := *manifestPath + ".tmp"
	if err := os.WriteFile(tmpPath, encoded, 0o644); err != nil {
		fatalf("write temp manifest: %v", err)
	}
	if err := os.Rename(tmpPath, *manifestPath); err != nil {
		_ = os.Remove(tmpPath)
		fatalf("replace manifest: %v", err)
	}
	fmt.Printf("[resign-update] Re-signed %s (%d bytes) -> %s\n", filepath.Base(*archivePath), size, filepath.Base(*manifestPath))
}

func hashFile(path string) (int64, []byte, error) {
	f, err := os.Open(path)
	if err != nil {
		return 0, nil, err
	}
	defer f.Close()
	h := sha256.New()
	n, err := io.Copy(h, f)
	if err != nil {
		return 0, nil, err
	}
	return n, h.Sum(nil), nil
}

func loadPrivateKey(keyFile string) (ed25519.PrivateKey, error) {
	text := strings.TrimSpace(os.Getenv("MYGO_UPDATER_PRIVATE_KEY"))
	if text == "" {
		path := strings.TrimSpace(keyFile)
		if path == "" {
			cfgDir, err := os.UserConfigDir()
			if err != nil {
				return nil, err
			}
			path = filepath.Join(cfgDir, "mygo", "update-keys", "mygo-update.key")
		}
		raw, err := os.ReadFile(path)
		if err != nil {
			return nil, fmt.Errorf("read %s: %w", path, err)
		}
		text = strings.TrimSpace(string(raw))
	}
	b, err := base64.StdEncoding.DecodeString(text)
	if err != nil || len(b) != ed25519.PrivateKeySize {
		return nil, errors.New("invalid base64 Ed25519 private key")
	}
	return ed25519.PrivateKey(b), nil
}

func parsePublicKey(text string) (ed25519.PublicKey, error) {
	b, err := base64.StdEncoding.DecodeString(strings.TrimSpace(text))
	if err != nil || len(b) != ed25519.PublicKeySize {
		return nil, errors.New("invalid base64 Ed25519 public key")
	}
	return ed25519.PublicKey(b), nil
}

func verifySignature(pub ed25519.PublicKey, digest []byte, sigB64 string) error {
	sig, err := base64.StdEncoding.DecodeString(strings.TrimSpace(sigB64))
	if err != nil || !ed25519.Verify(pub, digest, sig) {
		return errors.New("ed25519 signature mismatch")
	}
	return nil
}

func fatalf(format string, args ...any) {
	fmt.Fprintf(os.Stderr, "[resign-update] ERROR: "+format+"\n", args...)
	os.Exit(1)
}

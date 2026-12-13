package main

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestIsSafeAssetFilename(t *testing.T) {
	valid := []string{"patcher.js", "renderer.css", "OWog.css", "ewog-home.png"}
	for _, v := range valid {
		if !isSafeAssetFilename(v) {
			t.Errorf("expected %q to be valid", v)
		}
	}

	invalid := []string{"", ".", "..", ".hidden", "../evil.js", "sub/file.js", `sub\file.js`}
	for _, v := range invalid {
		if isSafeAssetFilename(v) {
			t.Errorf("expected %q to be invalid", v)
		}
	}
}

func TestIsAllowedDownloadURL(t *testing.T) {
	allowed := []string{
		"https://api.github.com/repos/Gorkem-Taha/Ewog/releases/latest",
		"https://github.com/Gorkem-Taha/Ewog/releases/download/v1.17.2/patcher.js",
		"https://objects.githubusercontent.com/some/asset",
		"https://release-assets.githubusercontent.com/some/asset",
	}
	for _, u := range allowed {
		if !isAllowedDownloadURL(u) {
			t.Errorf("expected %q to be allowed", u)
		}
	}

	blocked := []string{
		"http://github.com/Gorkem-Taha/Ewog",
		"https://evil.example.com/patcher.js",
		"file:///etc/passwd",
	}
	for _, u := range blocked {
		if isAllowedDownloadURL(u) {
			t.Errorf("expected %q to be blocked", u)
		}
	}
}

func TestPatchAndUnpatchRoundTrip(t *testing.T) {
	tmp := t.TempDir()
	resDir := filepath.Join(tmp, "resources")
	if err := os.MkdirAll(resDir, 0o755); err != nil {
		t.Fatal(err)
	}
	origAsar := filepath.Join(resDir, "app.asar")
	if err := os.WriteFile(origAsar, []byte("original-asar-bytes"), 0o644); err != nil {
		t.Fatal(err)
	}

	patcherPath := filepath.Join(tmp, "Ewog", "dist", "patcher.js")
	if err := patchResourcesDir(resDir, patcherPath); err != nil {
		t.Fatalf("patchResourcesDir failed: %v", err)
	}
	if !isAlreadyPatched(resDir) {
		t.Fatalf("expected isAlreadyPatched=true")
	}

	indexBytes, err := os.ReadFile(filepath.Join(origAsar, "index.js"))
	if err != nil {
		t.Fatalf("failed reading patched index.js: %v", err)
	}
	if !strings.Contains(string(indexBytes), "patcher.js") {
		t.Fatalf("unexpected index.js contents: %s", string(indexBytes))
	}

	if err := unpatchResourcesDir(resDir); err != nil {
		t.Fatalf("unpatchResourcesDir failed: %v", err)
	}
	if isAlreadyPatched(resDir) {
		t.Fatalf("expected isAlreadyPatched=false after unpatch")
	}
	restored, err := os.ReadFile(origAsar)
	if err != nil {
		t.Fatalf("failed reading restored app.asar: %v", err)
	}
	if string(restored) != "original-asar-bytes" {
		t.Fatalf("restored app.asar mismatch: %q", string(restored))
	}
}

func TestEnableThemeInSettings(t *testing.T) {
	tmp := t.TempDir()
	if err := enableThemeInSettings(tmp); err != nil {
		t.Fatalf("enableThemeInSettings failed: %v", err)
	}
	raw, err := os.ReadFile(filepath.Join(tmp, "settings", "settings.json"))
	if err != nil {
		t.Fatalf("failed reading settings.json: %v", err)
	}
	if !strings.Contains(string(raw), "OWog.css") {
		t.Fatalf("expected OWog.css in settings.json: %s", string(raw))
	}
}

func TestExtractVerifiedBundleFiles(t *testing.T) {
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	w, err := zw.Create("desktop/patcher.js")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := w.Write([]byte("console.log('ewog');")); err != nil {
		t.Fatal(err)
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}

	zipBytes := buf.Bytes()
	sum := sha256.Sum256(zipBytes)
	validHash := hex.EncodeToString(sum[:])

	files, err := extractVerifiedBundleFiles(zipBytes, validHash)
	if err != nil {
		t.Fatalf("expected valid bundle extraction, got: %v", err)
	}
	if string(files["desktop/patcher.js"]) != "console.log('ewog');" {
		t.Fatalf("unexpected extracted content: %q", string(files["desktop/patcher.js"]))
	}

	if _, err := extractVerifiedBundleFiles(zipBytes, strings.Repeat("0", 64)); err == nil {
		t.Fatalf("expected SHA-256 mismatch error for tampered bundle")
	}
}

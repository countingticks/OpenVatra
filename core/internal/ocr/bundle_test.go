package ocr

// What scripts/fetch-tesseract.mjs puts in resources/tesseract, which the installer carries. A bump of the pin that
// needs a file the list lacks fails here, not on a user's PC.

import (
	"bytes"
	"context"
	"debug/pe"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

const tesseractDir = "../../../resources/tesseract"

type pin struct {
	Files    []string `json:"files"`
	Tessdata struct {
		Files map[string]struct{} `json:"files"`
	} `json:"tessdata"`
}

// bundleDir is resources/tesseract with the fetched files. Without them the test is skipped, and fails on CI.
func bundleDir(t *testing.T) string {
	t.Helper()
	if _, err := os.Stat(filepath.Join(tesseractDir, "bin", ".pin")); err != nil {
		if os.Getenv("CI") != "" {
			t.Fatalf("run npm run fetch:tesseract: %v", err)
		}
		t.Skip("run npm run fetch:tesseract")
	}
	return tesseractDir
}

// bundlePin is resources/tesseract/tesseract.json.
func bundlePin(t *testing.T) pin {
	t.Helper()
	data, err := os.ReadFile(filepath.Join(tesseractDir, "tesseract.json"))
	if err != nil {
		t.Fatal(err)
	}
	var p pin
	if err := json.Unmarshal(data, &p); err != nil {
		t.Fatal(err)
	}
	return p
}

// imports maps each file of the pin to the DLLs it imports, in lower case.
func imports(t *testing.T) map[string][]string {
	t.Helper()
	bin := filepath.Join(bundleDir(t), "bin")
	found := map[string][]string{}
	for _, name := range bundlePin(t).Files {
		file, err := pe.Open(filepath.Join(bin, name))
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		// ImportedLibraries answers nothing for Windows files; the symbols come as symbol:dll.
		symbols, err := file.ImportedSymbols()
		file.Close()
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		var dlls []string
		for _, symbol := range symbols {
			_, dll, _ := strings.Cut(symbol, ":")
			dlls = append(dlls, strings.ToLower(dll))
		}
		slices.Sort(dlls)
		found[strings.ToLower(name)] = slices.Compact(dlls)
	}
	return found
}

func TestBundleHasEveryImportedDLL(t *testing.T) {
	found := imports(t)
	system := filepath.Join(os.Getenv("SystemRoot"), "System32")
	for name, dlls := range found {
		for _, dll := range dlls {
			if _, bundled := found[dll]; bundled || strings.HasPrefix(dll, "api-ms-win-") {
				continue
			}
			if _, err := os.Stat(filepath.Join(system, dll)); err != nil {
				t.Errorf("%s imports %s, which is neither bundled nor part of Windows", name, dll)
			}
		}
	}
}

func TestBundleHasNoUnneededFile(t *testing.T) {
	found := imports(t)
	for name := range found {
		if name == "tesseract.exe" {
			continue
		}
		needed := false
		for other, dlls := range found {
			needed = needed || other != name && slices.Contains(dlls, name)
		}
		if !needed {
			t.Errorf("nothing imports %s", name)
		}
	}
}

func TestBundleHasTheManifest(t *testing.T) {
	if _, err := os.Stat(filepath.Join(bundleDir(t), "bin", "tesseract.exe.manifest")); err != nil {
		t.Error(err)
	}
}

func TestBundleHasTheLanguagesOfThePin(t *testing.T) {
	entries, err := os.ReadDir(filepath.Join(bundleDir(t), "tessdata"))
	if err != nil {
		t.Fatal(err)
	}
	var got, want []string
	for _, entry := range entries {
		got = append(got, entry.Name())
	}
	languages := bundlePin(t).Tessdata.Files
	for name := range languages {
		want = append(want, name+".traineddata")
	}
	slices.Sort(got)
	slices.Sort(want)
	if !slices.Equal(got, want) {
		t.Errorf("tessdata has %v, the pin %v", got, want)
	}
	if len(languages) != 113 {
		t.Errorf("the pin has %d languages, want 113", len(languages))
	}
	for _, name := range []string{"eng", "osd"} {
		if _, ok := languages[name]; !ok {
			t.Errorf("the pin lacks %s", name)
		}
	}
}

// A language file that is cut short or packed wrongly only fails when Tesseract opens it.
func TestTesseractOpensEveryLanguage(t *testing.T) {
	dir := bundleDir(t)
	exe := filepath.Join(dir, "bin", "tesseract.exe")
	page := pngPage(t, 200, 200)

	var wg sync.WaitGroup
	slots := make(chan struct{}, 4)
	for name := range bundlePin(t).Tessdata.Files {
		slots <- struct{}{}
		wg.Go(func() {
			defer func() { <-slots }()
			ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
			defer cancel()
			cmd := exec.CommandContext(ctx, exe, "stdin", "stdout",
				"--tessdata-dir", filepath.Join(dir, "tessdata"), "-l", name, "--dpi", "200")
			cmd.Stdin = bytes.NewReader(page)
			var stderr bytes.Buffer
			cmd.Stderr = &stderr
			if err := cmd.Run(); err != nil {
				t.Errorf("%s: %v: %s", name, err, stderr.String())
			}
		})
	}
	wg.Wait()
}

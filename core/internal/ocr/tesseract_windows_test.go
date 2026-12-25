//go:build windows

package ocr

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"image"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
	"unicode"
)

const maxWrong = 5.0 // percent of the characters; the trial had at most 2.3

// whitePage is a page without text.
func whitePage(t *testing.T) *cleanedPage {
	t.Helper()
	return &cleanedPage{png: pngPage(t, 100, 100)}
}

// testdataPage is a page of testdata as clean leaves it.
func testdataPage(t *testing.T, name string) *cleanedPage {
	t.Helper()
	data, err := os.ReadFile(filepath.Join("testdata", name))
	if err != nil {
		t.Fatal(err)
	}
	page, err := clean(t.Context(), data, 0)
	if err != nil {
		t.Fatal(err)
	}
	return page
}

// pageText is what a page of testdata says.
func pageText(t *testing.T, name string) string {
	t.Helper()
	text, err := os.ReadFile(filepath.Join("testdata", name+".txt"))
	if err != nil {
		t.Fatal(err)
	}
	return string(text)
}

// wrongPercent is how many characters have to change to make want of got, in percent of want. Line breaks count as
// spaces, and marks that only steer the direction and the breaking of lines don't count.
func wrongPercent(want, got string) float64 {
	plain := func(text string) []rune {
		text = strings.Map(func(r rune) rune {
			if r >= 0x200b && r <= 0x200f || r >= 0x202a && r <= 0x202e {
				return -1
			}
			return r
		}, text)
		return []rune(strings.Join(strings.Fields(text), " "))
	}
	a, b := plain(want), plain(got)
	distances := make([]int, len(b)+1) // from the part of a so far to each start of b
	for j := range distances {
		distances[j] = j
	}
	for i, r := range a {
		diagonal := distances[0]
		distances[0] = i + 1
		for j, s := range b {
			change := diagonal
			if r != s {
				change++
			}
			diagonal = distances[j+1]
			distances[j+1] = min(change, diagonal+1, distances[j]+1)
		}
	}
	return 100 * float64(distances[len(b)]) / float64(len(a))
}

func withoutSpace(text string) string {
	return strings.Map(func(r rune) rune {
		if unicode.IsSpace(r) {
			return -1
		}
		return r
	}, text)
}

func TestWrongPercent(t *testing.T) {
	tests := []struct {
		want, got string
		percent   float64
	}{
		{"one two", "one\n two\u200f", 0},
		{"abcd", "abxd", 25},
		{"abcd", "acd", 25},
		{"abcd", "abcde", 25},
		{"abcd", "", 100},
	}
	for _, tt := range tests {
		if got := wrongPercent(tt.want, tt.got); got != tt.percent {
			t.Errorf("%q for %q = %.1f%%, want %.1f%%", tt.got, tt.want, got, tt.percent)
		}
	}
}

func TestTesseractReadsPages(t *testing.T) {
	program := tesseract{dir: bundleDir(t)}
	tests := []struct{ file, language string }{
		{"ron.png", "ron"},
		{"kor.png", "kor"},
		{"tha.png", "tha"},
		{"jpn.png", "jpn"},
		{"ara.png", "ara"},
		{"photocopy.jpg", "ron"}, // grey, noisy and turned by 3 degrees
		{"columns.png", "eng"},   // the left column comes before the right one
		{"contents.png", "ron"},  // dots between the titles and their page numbers
		{"form.png", "ron"},      // dots in the empty fields
	}
	for _, tt := range tests {
		t.Run(tt.file, func(t *testing.T) {
			got, err := program.read(t.Context(), testdataPage(t, tt.file), tt.language)
			if err != nil {
				t.Fatal(err)
			}
			want, text := pageText(t, strings.TrimSuffix(tt.file, filepath.Ext(tt.file))), got.Text
			if tt.language == "jpn" {
				want, text = withoutSpace(want), withoutSpace(text)
			}
			wrong := wrongPercent(want, text)
			t.Logf("%.1f%% wrong, confidence %.1f", wrong, got.Confidence)
			if wrong > maxWrong {
				t.Errorf("%.1f%% wrong, want at most %.0f%%: %q", wrong, maxWrong, got.Text)
			}
			if tt.file == "ron.png" {
				if strings.ContainsAny(got.Text, "şţ") {
					t.Errorf("the text has letters with a cedilla: %q", got.Text)
				}
				if got.Confidence <= 85 {
					t.Errorf("confidence = %.1f, want over 85", got.Confidence)
				}
			}
			if tt.file == "contents.png" {
				const line = "3.2 Înlocuirea ferestrelor de pe casa scării 28" // the title with its page number
				if !slices.Contains(strings.Split(got.Text, "\n"), line) {
					t.Errorf("no line %q in %q", line, got.Text)
				}
			}
		})
	}
}

func TestTesseractReadsAWhitePageAsNothing(t *testing.T) {
	page, err := clean(t.Context(), pngPage(t, 1240, 1754), 0)
	if err != nil {
		t.Fatal(err)
	}
	got, err := tesseract{dir: bundleDir(t)}.read(t.Context(), page, "eng")
	if err != nil || got.Text != "" || got.Confidence != 0 || got.Words != 0 || got.Boxes != nil {
		t.Errorf("got %+v, %v, want nothing", got, err)
	}
}

func TestTesseractKnowsAnUprightPage(t *testing.T) {
	script, quarters := tesseract{dir: bundleDir(t)}.script(t.Context(), testdataPage(t, "ron.png"))
	if script != "Latin" || quarters != 0 {
		t.Errorf("got %q and %d quarters, want Latin and 0", script, quarters)
	}
}

func TestReadTurnsPagesThatLieOnTheirSideOrUpsideDown(t *testing.T) {
	r := New(bundleDir(t), nil)
	for file, language := range map[string]string{"ron.png": "ron", "rus.jpg": "rus", "ara.png": "ara"} {
		data, err := os.ReadFile(filepath.Join("testdata", file))
		if err != nil {
			t.Fatal(err)
		}
		img, _, err := image.Decode(bytes.NewReader(data))
		if err != nil {
			t.Fatal(err)
		}
		want := pageText(t, strings.TrimSuffix(file, filepath.Ext(file)))
		for quarters := 1; quarters <= 3; quarters++ {
			page := pngOf(t, turnQuarters(toGray(img), quarters))
			for group, answer := range map[string]string{"": language, "ron": "ron"} {
				t.Run(fmt.Sprintf("%s by %d in %q", file, quarters, group), func(t *testing.T) {
					got, err := r.Read(t.Context(), [][]byte{page}, group)
					if err != nil {
						t.Fatal(err)
					}
					if got.Language != answer || got.Pages[0].Language != language {
						t.Errorf("language %q, read in %q, want %q and %q", got.Language, got.Pages[0].Language, answer, language)
					}
					if len(got.Unsure) > 0 {
						t.Error("the page is unsure")
					}
					if wrong := wrongPercent(want, got.Texts[0]); wrong > maxWrong {
						t.Errorf("%.1f%% wrong, want at most %.0f%%: %q", wrong, maxWrong, got.Texts[0])
					}
				})
			}
		}
	}
}

// copiedBundle copies the program and its English into dir.
func copiedBundle(t *testing.T, dir string) {
	t.Helper()
	bundle := bundleDir(t)
	if err := os.CopyFS(filepath.Join(dir, "bin"), os.DirFS(filepath.Join(bundle, "bin"))); err != nil {
		t.Fatal(err)
	}
	const language = "eng.traineddata"
	data, err := os.ReadFile(filepath.Join(bundle, "tessdata", language))
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(filepath.Join(dir, "tessdata"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "tessdata", language), data, 0o644); err != nil {
		t.Fatal(err)
	}
}

// The app installs under the user's folder, whose name may have letters outside the PC's old code page.
func TestTesseractRunsInAFolderOfAnyName(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "Ștefan 日本")
	copiedBundle(t, dir)
	got, err := tesseract{dir: dir}.read(t.Context(), testdataPage(t, "columns.png"), "eng")
	if err != nil {
		t.Fatal(err)
	}
	if wrong := wrongPercent(pageText(t, "columns"), got.Text); wrong > maxWrong {
		t.Errorf("%.1f%% wrong, want at most %.0f%%: %q", wrong, maxWrong, got.Text)
	}
}

func TestTesseractThatIsMissing(t *testing.T) {
	for name, dir := range map[string]string{"no folder": "", "a folder without the exe": t.TempDir()} {
		t.Run(name, func(t *testing.T) {
			if _, err := (tesseract{dir: dir}).read(t.Context(), whitePage(t), "eng"); !errors.Is(err, errNotStarted) {
				t.Errorf("err = %v, want errNotStarted", err)
			}
		})
	}
}

// An antivirus may take one: Windows then starts the process and ends it before the program runs.
func TestTesseractWithoutOneOfItsDLLs(t *testing.T) {
	dir := t.TempDir()
	copiedBundle(t, dir)
	if err := os.Remove(filepath.Join(dir, "bin", "libtesseract-5.dll")); err != nil {
		t.Fatal(err)
	}
	if _, err := (tesseract{dir: dir}).read(t.Context(), whitePage(t), "eng"); !errors.Is(err, errNotStarted) {
		t.Errorf("err = %v, want errNotStarted", err)
	}
}

func TestTesseractLogsAFailedPage(t *testing.T) {
	var log bytes.Buffer
	dir := t.TempDir()
	copiedBundle(t, dir)
	program := tesseract{dir: dir, logger: slog.New(slog.NewTextHandler(&log, nil))}
	page := whitePage(t)

	ended, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := program.read(ended, page, "eng"); !errors.Is(err, context.Canceled) {
		t.Errorf("err = %v, want Canceled", err)
	}
	if log.Len() > 0 {
		t.Errorf("an ended context logged %q", log.String())
	}

	if _, err := program.read(t.Context(), page, "ron"); !errors.Is(err, errPage) {
		t.Errorf("err = %v, want errPage", err)
	}
	got := log.String()
	if strings.Count(got, "\n") != 1 {
		t.Errorf("logged %q, want one line", got)
	}
	// The missing file's name comes from stderr only.
	for _, part := range []string{"level=WARN", "exit=1 ", "ron.traineddata"} {
		if !strings.Contains(got, part) {
			t.Errorf("logged %q, want %q in it", got, part)
		}
	}
}

func TestTesseractWithoutTheLanguage(t *testing.T) {
	dir := t.TempDir()
	copiedBundle(t, dir)
	_, err := tesseract{dir: dir}.read(t.Context(), whitePage(t), "ron")
	if !errors.Is(err, errPage) || errors.Is(err, errNotStarted) {
		t.Errorf("err = %v, want errPage", err)
	}
}

func TestTesseractRefusesWhatIsNotALanguage(t *testing.T) {
	for _, language := range []string{"../eng", "eng+ron", "", "-l", "eng\n", "osd", "xxx"} {
		// With no program, a name that isn't refused first would be errNotStarted.
		_, err := tesseract{}.read(t.Context(), whitePage(t), language)
		if err == nil || errors.Is(err, errNotStarted) {
			t.Errorf("%q: err = %v, want it refused", language, err)
		}
	}
}

func TestTesseractEndsWithItsContext(t *testing.T) {
	program, page := tesseract{dir: bundleDir(t)}, testdataPage(t, "photocopy.jpg")
	ended, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := program.read(ended, page, "ron"); !errors.Is(err, context.Canceled) {
		t.Errorf("ended before: err = %v, want Canceled", err)
	}
	// Shorter than a page takes, so the process is killed.
	short, cancel := context.WithTimeout(t.Context(), 50*time.Millisecond)
	defer cancel()
	if _, err := program.read(short, page, "ron"); !errors.Is(err, context.DeadlineExceeded) {
		t.Errorf("ended while reading: err = %v, want DeadlineExceeded", err)
	}
}

//go:build windows

package ocr

import (
	"bytes"
	"fmt"
	"image/jpeg"
	"image/png"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// testPage is a page of testdata as it came in; most are a .png.
func testPage(t *testing.T, name string) []byte {
	t.Helper()
	page, err := os.ReadFile(filepath.Join("testdata", name+".png"))
	if os.IsNotExist(err) {
		page, err = os.ReadFile(filepath.Join("testdata", name+".jpg"))
	}
	if err != nil {
		t.Fatal(err)
	}
	return page
}

// wantText checks the text of a page of testdata, read in language.
func wantText(t *testing.T, name, language, got string) {
	t.Helper()
	want, text := pageText(t, name), got
	if language == "jpn" || language == "chi_sim" {
		want, text = withoutSpace(want), withoutSpace(text)
	}
	wrong := wrongPercent(want, text)
	t.Logf("%s: %.1f%% wrong", name, wrong)
	if wrong > maxWrong {
		t.Errorf("%s: %.1f%% wrong, want at most %.0f%%: %q", name, wrong, maxWrong, got)
	}
}

func TestReadFindsTheLanguageOfRealPages(t *testing.T) {
	r := New(bundleDir(t), nil)
	languages := map[string]string{ // page -> its language
		"photocopy": "ron", "columns": "eng", "kor_long": "kor", "contents": "ron", "form": "ron",
	}
	for _, name := range []string{"ron", "eng", "deu", "fra", "spa", "ita", "pol", "ces", "hun", "tur", "rus", "ukr",
		"ell", "ara", "heb", "hin", "tha", "chi_sim", "jpn"} {
		languages[name] = name
	}
	// Under enoughLetters: it is read in its language, but that is too little text to name one for the next pages.
	languages["kor"] = ""
	for name, language := range languages {
		t.Run(name, func(t *testing.T) {
			got, err := r.Read(t.Context(), [][]byte{testPage(t, name)}, "")
			if err != nil {
				t.Fatal(err)
			}
			if got.Language != language {
				t.Errorf("language = %q, want %q", got.Language, language)
			}
			wantText(t, name, language, got.Texts[0])
			if len(got.Unsure) != 0 {
				t.Errorf("unsure = %v, want none", got.Unsure)
			}
		})
	}
}

// readTurned is what Read makes of ron.png turned by degrees.
func readTurned(t *testing.T, degrees float64) Result {
	t.Helper()
	img, err := png.Decode(bytes.NewReader(testPage(t, "ron")))
	if err != nil {
		t.Fatal(err)
	}
	got, err := New(bundleDir(t), nil).Read(t.Context(), [][]byte{pngOf(t, turn(toGray(img), degrees))}, "ron")
	if err != nil {
		t.Fatal(err)
	}
	return got
}

func TestReadReadsASlantedPage(t *testing.T) {
	got := readTurned(t, 10)
	wantText(t, "ron", "ron", got.Texts[0])
	if len(got.Unsure) != 0 {
		t.Errorf("unsure = %v, want none", got.Unsure)
	}
}

// Straightening ends at 20 degrees, so Tesseract reads nothing on it.
func TestReadNamesASlantedPageWithoutWords(t *testing.T) {
	got := readTurned(t, 25)
	if got.Texts[0] != "" || !slices.Equal(got.Unsure, []int{0}) {
		t.Errorf("got %+v, want no text and page 0 unsure", got)
	}
}

func TestReadReadsPagesInTwoLanguages(t *testing.T) {
	got, err := New(bundleDir(t), nil).Read(t.Context(), [][]byte{testPage(t, "ron"), testPage(t, "rus")}, "")
	if err != nil {
		t.Fatal(err)
	}
	if got.Language != "ron" {
		t.Errorf("language = %q, want ron", got.Language)
	}
	wantText(t, "ron", "ron", got.Texts[0])
	wantText(t, "rus", "rus", got.Texts[1])
}

// The JPEG of the contents page is read with more confidence in Spanish, which loses the Romanian letters.
func TestReadFindsRomanianInAPageThatSpanishReadsMoreSurely(t *testing.T) {
	r, english := New(bundleDir(t), nil), testPage(t, "eng")
	img, err := png.Decode(bytes.NewReader(testPage(t, "contents")))
	if err != nil {
		t.Fatal(err)
	}
	for _, quality := range []int{92, 95} {
		var contents bytes.Buffer
		if err := jpeg.Encode(&contents, img, &jpeg.Options{Quality: quality}); err != nil {
			t.Fatal(err)
		}
		for _, tt := range []struct {
			name, group string
			pages       [][]byte
			at          int // which page has the contents
			want        string
		}{
			{"alone", "", [][]byte{contents.Bytes()}, 0, "ron"},
			{"before an English page", "", [][]byte{contents.Bytes(), english}, 0, "ron"},
			{"after an English page", "", [][]byte{english, contents.Bytes()}, 1, "eng"},
			{"in an English group", "eng", [][]byte{english, contents.Bytes()}, 1, "eng"},
		} {
			t.Run(fmt.Sprintf("%s, quality %d", tt.name, quality), func(t *testing.T) {
				got, err := r.Read(t.Context(), tt.pages, tt.group)
				if err != nil {
					t.Fatal(err)
				}
				if got.Language != tt.want {
					t.Errorf("language = %q, want %q", got.Language, tt.want)
				}
				for i, text := range got.Texts {
					if i != tt.at {
						wantText(t, "eng", "eng", text)
						continue
					}
					wantText(t, "contents", "ron", text)
					for _, word := range []string{"asociației", "25"} {
						if !slices.Contains(strings.Fields(text), word) {
							t.Errorf("%q isn't in the text: %q", word, text)
						}
					}
				}
			})
		}
	}
}

func TestReadFindsPagesInAnotherLanguageThanTheOthers(t *testing.T) {
	r := New(bundleDir(t), nil)
	for _, tt := range []struct{ group, page string }{
		{"eng", "ron"}, // read in English it has 90, and no diacritics
		{"tha", "rus"}, // read in Thai it has 76, and its text is named Thai
		{"tha", "ron"},
	} {
		t.Run(tt.page+" in "+tt.group, func(t *testing.T) {
			got, err := r.Read(t.Context(), [][]byte{testPage(t, tt.page), testPage(t, tt.group)}, tt.group)
			if err != nil {
				t.Fatal(err)
			}
			if got.Language != tt.group {
				t.Errorf("language = %q, want that of the others, %s", got.Language, tt.group)
			}
			wantText(t, tt.page, tt.page, got.Texts[0])
			wantText(t, tt.group, tt.group, got.Texts[1])
		})
	}
}

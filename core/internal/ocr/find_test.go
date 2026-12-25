package ocr

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"image"
	"math"
	"slices"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"
	"unicode"
)

// fakePage is what the engine finds on a page: its script, the quarters that put it upright, its reading per language and,
// once turned, what it finds then. Any other language fails.
type fakePage struct {
	script   string
	quarters int
	reads    map[string]reading
	turned   *fakePage
}

// says is a reading whose text fakeDetect names as names, e.g. "ro fr it".
func says(confidence float64, names string) reading {
	return reading{Text: names + "\nwords", Confidence: confidence, Words: 1}
}

// spelled is a reading whose text fakeDetect names as names. It has all letters, the names' own counted, of which own
// are "ă" and the rest ASCII.
func spelled(confidence float64, names string, own, all int) reading {
	read := says(confidence, names)
	ascii := 0
	for _, r := range read.Text {
		if unicode.IsLetter(r) {
			ascii++
		}
	}
	read.Text += strings.Repeat("x", all-ascii-own) + strings.Repeat("ă", own)
	return read
}

func fakeDetect(text string) []string {
	names, _, _ := strings.Cut(text, "\n")
	return strings.Fields(names)
}

// fakeEngine answers from page and records what it was asked. Every method may run at the same time as others.
type fakeEngine struct {
	page func(page []byte) fakePage
	hold func(ctx context.Context, page []byte, language string) error // what a reading waits for; its error is the reading's
	err  error                                                         // of every reading

	mu            sync.Mutex
	asked         []string // the languages read, with " turned" on a turned page, "script" and "turn" with the quarters
	running, most int
}

// onePage is an engine that finds the same on every page.
func onePage(page fakePage) *fakeEngine {
	return &fakeEngine{page: func([]byte) fakePage { return page }}
}

func (e *fakeEngine) started(what string) func() {
	e.mu.Lock()
	defer e.mu.Unlock()
	e.asked = append(e.asked, what)
	e.running++
	e.most = max(e.most, e.running)
	return func() {
		e.mu.Lock()
		defer e.mu.Unlock()
		e.running--
	}
}

// pngIn is the picture of a page; many tests have none.
func pngIn(page *cleanedPage) []byte {
	if page == nil {
		return nil
	}
	return page.png
}

// turnedMark begins the picture of a page that fakeFinder turned; the page as it came in follows.
const turnedMark = "turned "

// on is what the engine finds on page.
func (e *fakeEngine) on(page *cleanedPage) fakePage {
	source, turned := bytes.CutPrefix(pngIn(page), []byte(turnedMark))
	finds := e.page(source)
	if !turned {
		return finds
	}
	if finds.turned == nil {
		return fakePage{}
	}
	return *finds.turned
}

func (e *fakeEngine) read(ctx context.Context, page *cleanedPage, language string) (reading, error) {
	what := language
	if page != nil && page.turned {
		what += " turned"
	}
	defer e.started(what)()
	if e.hold != nil {
		if err := e.hold(ctx, pngIn(page), language); err != nil {
			return reading{}, err
		}
	}
	if e.err != nil {
		return reading{}, e.err
	}
	if read, ok := e.on(page).reads[language]; ok {
		return read, nil
	}
	return reading{}, errPage
}

func (e *fakeEngine) script(_ context.Context, page *cleanedPage) (string, int) {
	defer e.started("script")()
	finds := e.on(page)
	return finds.script, finds.quarters
}

// count is how often what was asked for.
func (e *fakeEngine) count(what string) int {
	e.mu.Lock()
	defer e.mu.Unlock()
	count := 0
	for _, one := range e.asked {
		if one == what {
			count++
		}
	}
	return count
}

func fakeFinder(e *fakeEngine) finder {
	turn := func(_ context.Context, page []byte, quarters int) (*cleanedPage, error) {
		defer e.started(fmt.Sprintf("turn %d", quarters))()
		return &cleanedPage{png: append([]byte(turnedMark), page...), source: page, turned: true}, nil
	}
	return finder{engine: e, detect: fakeDetect, slots: make(chan struct{}, 4), clean: turn}
}

// cameIn is a page as it came in.
var cameIn = &cleanedPage{png: []byte("page"), source: []byte("page")}

// firstAndBest is what Read does with a page whose language isn't known.
func firstAndBest(t *testing.T, f finder) found {
	t.Helper()
	from, err := f.first(t.Context(), cameIn)
	if err != nil {
		t.Fatal(err)
	}
	got, err := f.best(t.Context(), from)
	if err != nil {
		t.Fatal(err)
	}
	return got
}

func TestFirstLooksForTheScriptWhenEnglishCantReadThePage(t *testing.T) {
	for confidence, want := range map[float64]int{70: 0, 69: 1} {
		e := onePage(fakePage{script: "Latin", reads: map[string]reading{"eng": says(confidence, "en")}})
		got, err := fakeFinder(e).first(t.Context(), nil)
		if err != nil || got.Language != "eng" {
			t.Errorf("%v: got %+v, %v, want the English reading", confidence, got, err)
		}
		if asked := e.count("script"); asked != want {
			t.Errorf("%v: the script was looked for %d times, want %d", confidence, asked, want)
		}
	}
}

func TestFirstReadsWithTheReaderOfTheScript(t *testing.T) {
	readers := map[string]string{
		"Latin": "eng", "Fraktur": "deu", "Cyrillic": "rus", "Greek": "ell", "Arabic": "ara", "Hebrew": "heb",
		"Devanagari": "hin", "Bengali": "ben", "Tamil": "tam", "Telugu": "tel", "Kannada": "kan", "Malayalam": "mal",
		"Thai": "tha", "Han": "chi_sim", "Hiragana": "jpn", "Katakana": "jpn", "Japanese": "jpn", "Hangul": "kor",
		"Korean": "kor",
	}
	if len(readers) != len(scriptReader) {
		t.Errorf("%d scripts are tested, the table has %d", len(readers), len(scriptReader))
	}
	readers[""], readers["Common"] = "eng", "eng"
	for script, want := range readers {
		t.Run(script, func(t *testing.T) {
			e := onePage(fakePage{script: script, reads: map[string]reading{"eng": says(40, ""), want: says(41, "")}})
			got, err := fakeFinder(e).first(t.Context(), nil)
			if err != nil || got.Language != want || got.Confidence != 41 {
				t.Errorf("got %+v, %v, want the reading of %s", got, err, want)
			}
			if asked := e.count("eng"); asked != 1 {
				t.Errorf("English was read %d times, want once", asked)
			}
		})
	}
}

func TestBestFindsTheLanguage(t *testing.T) {
	tests := map[string]struct {
		page  fakePage
		want  string
		never []string // languages that aren't read
		asked []string // languages that are, besides others
	}{
		"Romanian, though Italian is a little surer": {
			page: fakePage{reads: map[string]reading{"eng": says(90.5, "ro fr it"), "ron": says(92.1, "ro"),
				"fra": says(90, "ro"), "ita": says(92.5, "ro")}},
			want: "ron", never: []string{"script", "hin"},
		},
		"Ukrainian, named as Russian": {
			page: fakePage{script: "Cyrillic", reads: map[string]reading{"eng": says(50, ""),
				"rus": says(82.8, "ru uk bg"), "ukr": says(96, "uk")}},
			want: "ukr", never: []string{"hin", "mon"},
		},
		"Danish, named as Norwegian": {
			page: fakePage{reads: map[string]reading{"eng": says(92, "nb da sv"), "nor": says(94, "nb"),
				"dan": says(95.5, "nb")}},
			want: "dan", never: []string{"cym"},
		},
		"Persian, which Arabic reads with more confidence": {
			page: fakePage{script: "Arabic", reads: map[string]reading{"eng": says(30, ""), "ara": says(91, "fa ps"),
				"fas": says(87, "fa")}},
			want: "fas",
		},
		"Romanian, named only fourth": {
			page: fakePage{reads: map[string]reading{"eng": says(91.1, "ca es fr ro it"), "cat": says(91.4, "ca"),
				"spa": says(93.4, "ca"), "fra": says(92.2, "ca"), "ron": says(92.8, "ro")}},
			want: "ron", never: []string{"ita"},
		},
		"Pashto, with Arabic among the other names": {
			page: fakePage{script: "Arabic", reads: map[string]reading{"eng": says(30, ""), "ara": says(92, "ps ar fa"),
				"pus": says(85, "ps")}},
			want: "pus",
		},
		"Welsh, which Windows can't name": {
			page: fakePage{reads: map[string]reading{"eng": says(91, "ro et fi"), "ron": says(91, "ro"),
				"est": says(90, "ro"), "fin": says(88, "ro"), "cym": says(97, "ro")}},
			want: "cym",
		},
		"Welsh, though Gaelic reads it too": {
			page: fakePage{reads: map[string]reading{"eng": says(91, "ro"), "ron": says(91, "ro"), "cym": says(97, "ro"),
				"gla": says(94, "ro")}},
			want: "cym",
		},
		"a poor English page, which two languages read about as well": {
			page: fakePage{reads: map[string]reading{"eng": says(90, "en"), "ton": says(93.5, "en"), "gla": says(92.8, "en")}},
			want: "eng",
		},
		"Tongan, just far enough surer than the next": {
			page: fakePage{reads: map[string]reading{"eng": says(90, "en"), "ton": says(93.5, "en"), "gla": says(92.5, "en")}},
			want: "ton",
		},
		"Sanskrit, which Nepali reads about as well": {
			page: fakePage{script: "Devanagari", reads: map[string]reading{"eng": says(20, ""), "hin": says(74, "hi"),
				"san": says(83, "hi"), "nep": says(82.8, "hi")}},
			want: "san",
		},
		"formulas, which Latin reads badly too": {
			page: fakePage{reads: map[string]reading{"eng": says(70, "en"), "lat": says(76.9, "en")}},
			want: "eng",
		},
		"Latin, just sure enough": {
			page: fakePage{reads: map[string]reading{"eng": says(70, "en"), "lat": says(77, "en")}},
			want: "lat",
		},
		"French, sure enough": {
			page: fakePage{reads: map[string]reading{"eng": says(90, "fr"), "fra": says(95, "fr"), "oci": says(96, "fr")}},
			want: "fra", never: []string{"oci"},
		},
		"Italian, with Latin not clearly surer": {
			page: fakePage{reads: map[string]reading{"eng": says(90, "it"), "ita": says(92, "it"), "lat": says(94, "it")}},
			want: "ita",
		},
		"Georgian, whose script isn't known": {
			page: fakePage{script: "Latin", reads: map[string]reading{"eng": says(17, ""), "kat": says(96, "ka")}},
			want: "kat",
		},
		"a blurred English page, which Thaana's reader is a little surer of": {
			page: fakePage{script: "Latin", reads: map[string]reading{"eng": says(48, "en"), "div": says(66, "dv")}},
			want: "eng",
		},
		"Khmer": {
			page: fakePage{reads: map[string]reading{"eng": says(16, ""), "khm": says(59, "km")}},
			want: "khm",
		},
		"Georgian, just far enough surer": {
			page: fakePage{reads: map[string]reading{"eng": says(40, "en"), "kat": says(60, "ka")}},
			want: "kat",
		},
		"English, with Georgian not far enough surer": {
			page: fakePage{reads: map[string]reading{"eng": says(40, "en"), "kat": says(59.9, "ka")}},
			want: "eng",
		},
		"a bad Latin page": {
			page: fakePage{reads: map[string]reading{"eng": says(75, "en"), "kat": says(96, "ka")}},
			want: "eng", never: otherScripts,
		},
		"Romanian by its letters, though Spanish is surer": {
			page: fakePage{reads: map[string]reading{"eng": says(90, "ro es ca"), "spa": says(92.9, "ro"),
				"ron": spelled(90.8, "ro", 3, 100)}},
			want: "ron",
		},
		"Spanish, with too few letters of Romanian": {
			page: fakePage{reads: map[string]reading{"eng": says(90, "ro es ca"), "spa": says(92.9, "ro"),
				"ron": spelled(90.8, "ro", 2, 100)}},
			want: "spa",
		},
		"Spanish, with a Romanian reading named as Spanish": {
			page: fakePage{reads: map[string]reading{"eng": says(90, "ro es ca"), "spa": says(92.9, "ro"),
				"ron": spelled(90.8, "es", 3, 100)}},
			want: "spa",
		},
		"Romanian by its letters, just near enough": {
			page: fakePage{reads: map[string]reading{"eng": says(85, "ro es"), "spa": says(94.9, "ro"),
				"ron": spelled(90, "ro", 3, 100)}},
			want: "ron",
		},
		"Spanish, just far enough surer than the letters": {
			page: fakePage{reads: map[string]reading{"eng": says(85, "ro es"), "spa": says(95, "ro"),
				"ron": spelled(90, "ro", 3, 100)}},
			want: "spa",
		},
		"a faint page, whose letters are noise": {
			page: fakePage{script: "Arabic", reads: map[string]reading{"eng": says(20, ""), "ara": says(63, "ar ps"),
				"pus": spelled(61, "ps", 3, 100)}},
			want: "ara",
		},
		"Romanian by its letters, with the names of Windows Server": {
			page: fakePage{reads: map[string]reading{"eng": says(90, "ca es fr ro"), "cat": says(92.9, "ca"),
				"ron": spelled(90.8, "ro", 3, 100)}},
			want: "ron",
		},
		"three languages whose letters beat each other in a circle": {
			page: fakePage{reads: map[string]reading{
				"eng": says(85, "ro es ca"),
				"ron": {Text: "ro\n" + strings.Repeat("ă", 5) + "ț" + strings.Repeat("x", 92), Confidence: 90, Words: 1},
				"spa": {Text: "es\n" + strings.Repeat("ș", 5) + "ă" + strings.Repeat("x", 92), Confidence: 91, Words: 1},
				"cat": {Text: "ca\n" + strings.Repeat("ț", 5) + "ș" + strings.Repeat("x", 92), Confidence: 92, Words: 1},
			}},
			want: "cat",
		},
		"Romanian, clearly surer than English": {
			page: fakePage{reads: map[string]reading{"eng": says(81, "ro fr it"), "ron": says(88, "ro")}},
			want: "ron", never: []string{"cym", "lat"},
		},
		"Romanian, not clearly surer than English": {
			page: fakePage{reads: map[string]reading{"eng": says(81, "ro fr it"), "ron": says(84.9, "ro")}},
			want: "ron", asked: []string{"lat"},
		},
		"Romanian, not clearly surer, but clear by its letters": {
			page: fakePage{reads: map[string]reading{"eng": says(81, "ro fr it"), "ron": spelled(84.9, "ro", 3, 100)}},
			want: "ron", never: []string{"lat"},
		},
		"Romanian, clearly surer, but named as Italian": {
			page: fakePage{reads: map[string]reading{"eng": says(81, "ro fr it"), "ron": says(88, "it")}},
			want: "ron", asked: []string{"lat"},
		},
		"Icelandic, which Danish reads far better than English": {
			page: fakePage{reads: map[string]reading{"eng": says(77, "da nb nl"), "dan": spelled(89, "da", 3, 100),
				"isl": says(94.5, "da"), "fao": says(91, "da")}},
			want: "isl",
		},
		"Kazakh, which is only clear when English was read first": {
			page: fakePage{script: "Cyrillic", reads: map[string]reading{"eng": says(20, ""), "rus": says(78, "kk"),
				"kaz": says(90, "kk")}},
			want: "kaz", asked: []string{"kir"},
		},
		"traditional Chinese, named as simplified": {
			page: fakePage{script: "Han", reads: map[string]reading{"eng": says(20, ""), "chi_sim": says(70, "zh-Hans"),
				"chi_tra": says(85, "zh-Hans")}},
			want: "chi_tra",
		},
		"no names": {
			page: fakePage{reads: map[string]reading{"eng": says(80, "")}},
			want: "eng", never: []string{"ron"},
		},
		"no names, and a language Windows can't name": {
			page: fakePage{reads: map[string]reading{"eng": says(80, ""), "isl": says(90, "")}},
			want: "isl",
		},
		"one candidate fails": { // French has no reading
			page: fakePage{reads: map[string]reading{"eng": says(90, "fr it"), "ita": says(92, "it")}},
			want: "ita",
		},
		"every candidate fails": {
			page: fakePage{reads: map[string]reading{"eng": says(90, "fr it")}},
			want: "eng",
		},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			e := onePage(tt.page)
			got := firstAndBest(t, fakeFinder(e))
			if want := (found{tt.page.reads[tt.want], tt.want, nil}); !same(got, want) {
				t.Errorf("got %+v, want %+v", got, want)
			}
			for _, language := range tt.never {
				if e.count(language) > 0 {
					t.Errorf("%s was asked for", language)
				}
			}
			for _, language := range tt.asked {
				if e.count(language) == 0 {
					t.Errorf("%s wasn't asked for", language)
				}
			}
			for language := range tt.page.reads {
				if asked := e.count(language); asked > 1 {
					t.Errorf("%s was read %d times", language, asked)
				}
			}
		})
	}
}

func TestBestOfAPageWithoutWords(t *testing.T) {
	e := onePage(fakePage{script: "Cyrillic", reads: map[string]reading{"eng": {}, "rus": {}}})
	if got := firstAndBest(t, fakeFinder(e)); got.Words != 0 || got.Text != "" {
		t.Errorf("got %+v, want nothing", got)
	}
	if want := []string{"eng", "script", "rus"}; !slices.Equal(e.asked, want) {
		t.Errorf("asked for %v, want %v", e.asked, want)
	}
}

func TestOtherLooksForAPagesOwnLanguage(t *testing.T) {
	tests := map[string]struct {
		page  fakePage
		read  string // the language of the group
		want  string
		asked []string // nil = not checked
	}{
		"only a bad page": {
			page: fakePage{reads: map[string]reading{"ron": says(75, "ro"), "eng": says(95, "en")}},
			read: "ron", want: "ron", asked: []string{},
		},
		"an Arabic page, named Romanian": {
			page: fakePage{script: "Arabic", reads: map[string]reading{"ron": says(27, "ro"), "eng": says(30, ""),
				"ara": says(92, "ar")}},
			read: "ron", want: "ara", asked: []string{"ara", "eng", "script"},
		},
		"an English page": {
			page: fakePage{reads: map[string]reading{"ron": says(75, "en"), "eng": says(96, "en")}},
			read: "ron", want: "eng", asked: []string{"eng"},
		},
		"one that is 2 points surer, but not named as its language": {
			page: fakePage{reads: map[string]reading{"ron": says(80, "en"), "eng": says(82, "fr")}},
			read: "ron", want: "ron",
		},
		"one that is 2 points surer after a reading whose name says nothing": {
			page: fakePage{reads: map[string]reading{"ron": says(65, "en"), "eng": says(67, "en")}},
			read: "ron", want: "ron",
		},
		"a Romanian page, which Hungarian reads a little surer": {
			page: fakePage{reads: map[string]reading{"hun": says(92.4, "ro it"), "ron": says(92.1, "ro"),
				"ita": says(92.2, "ro")}},
			read: "hun", want: "ron", asked: []string{"ita", "ron"},
		},
		"a page read a little worse, with three names": {
			page: fakePage{reads: map[string]reading{"ron": says(84, "it es fr"), "ita": says(95, "it"),
				"spa": says(80, "it"), "fra": says(82, "it")}},
			read: "ron", want: "ita", asked: []string{"fra", "ita", "spa"},
		},
		"a Danish page, named as Norwegian": {
			page: fakePage{reads: map[string]reading{"dan": says(92, "nb"), "nor": says(90.5, "nb")}},
			read: "dan", want: "dan",
		},
		"a Russian page, whose Thai letters are named Thai": {
			page: fakePage{script: "Cyrillic", reads: map[string]reading{"tha": says(76, "th"), "eng": says(48, ""),
				"rus": says(96, "ru")}},
			read: "tha", want: "rus", asked: []string{"eng", "rus", "script"},
		},
		"a bad Thai page": {
			page: fakePage{script: "Thai", reads: map[string]reading{"tha": says(76, "th"), "eng": says(5, "")}},
			read: "tha", want: "tha", asked: []string{"eng", "script"},
		},
		"a Romanian page by its letters, though Spanish is surer": {
			page: fakePage{reads: map[string]reading{"spa": says(91, "ro"), "ron": spelled(88, "ro", 3, 100)}},
			read: "spa", want: "ron",
		},
		"a page with too few letters of Romanian": {
			page: fakePage{reads: map[string]reading{"spa": says(91, "ro"), "ron": spelled(88, "ro", 2, 100)}},
			read: "spa", want: "spa",
		},
		"a Romanian page, named Catalan first": {
			page: fakePage{reads: map[string]reading{"eng": longSays(90, "ca es fr ro"), "cat": says(91, "ca"),
				"spa": says(91, "ca"), "fra": says(90, "ca"), "ron": spelled(91, "ro", 3, 100)}},
			read: "eng", want: "ron", asked: []string{"cat", "fra", "ron", "spa"},
		},
		"a Romanian page, which its reader is just enough surer of": {
			page: fakePage{reads: map[string]reading{"eng": says(90, "ro es"), "ron": says(92, "ro"), "spa": says(80, "ro")}},
			read: "eng", want: "ron", asked: []string{"ron"},
		},
		"a Romanian page, which its reader is hardly surer of": {
			page: fakePage{reads: map[string]reading{"eng": says(90, "ro es"), "ron": says(91.9, "ro"), "spa": says(80, "ro")}},
			read: "eng", want: "ron", asked: []string{"ron", "spa"},
		},
		"a page whose first name can't be read": { // Catalan has no reading; it isn't tried twice
			page: fakePage{reads: map[string]reading{"eng": says(90, "ca ro"), "ron": says(93, "ro")}},
			read: "eng", want: "ron", asked: []string{"cat", "ron"},
		},
		"a page read in English": {
			page: fakePage{reads: map[string]reading{"eng": says(80, "fr"), "fra": says(95, "fr")}},
			read: "eng", want: "fra", asked: []string{"fra"},
		},
		"nothing else reads it": {
			page: fakePage{reads: map[string]reading{"ron": says(60, "ro")}},
			read: "ron", want: "ron", asked: []string{"eng"},
		},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			e := onePage(tt.page)
			got, err := fakeFinder(e).other(t.Context(), found{tt.page.reads[tt.read], tt.read, nil})
			if err != nil {
				t.Fatal(err)
			}
			if want := (found{tt.page.reads[tt.want], tt.want, nil}); !same(got, want) {
				t.Errorf("got %+v, want %+v", got, want)
			}
			slices.Sort(e.asked)
			if tt.asked != nil && !slices.Equal(e.asked, tt.asked) {
				t.Errorf("asked for %v, want %v", e.asked, tt.asked)
			}
		})
	}
}

func TestFirstTurnsAPageThatEnglishCantRead(t *testing.T) {
	upsideDown := func(quarters int, turned float64) fakePage {
		return fakePage{script: "Latin", quarters: quarters, reads: map[string]reading{"eng": says(30, "")},
			turned: &fakePage{reads: map[string]reading{"eng": says(turned, "en")}}}
	}
	tests := map[string]struct {
		page  fakePage
		want  float64
		asked []string
	}{
		"not surer enough":  {upsideDown(2, 49.9), 30, []string{"eng", "script", "turn 2", "eng turned"}},
		"just surer enough": {upsideDown(2, 50), 50, []string{"eng", "script", "turn 2", "eng turned"}},
		"upright":           {upsideDown(0, 90), 30, []string{"eng", "script"}},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			e := onePage(tt.page)
			got, err := fakeFinder(e).first(t.Context(), cameIn)
			if err != nil || got.Language != "eng" || got.Confidence != tt.want || got.Page.turned != (tt.want != 30) {
				t.Errorf("got %+v, %v, want English with %v", got, err, tt.want)
			}
			if !slices.Equal(e.asked, tt.asked) {
				t.Errorf("asked for %v, want %v", e.asked, tt.asked)
			}
		})
	}
}

func TestFindingGoesOnWithTheTurnedPage(t *testing.T) {
	tests := map[string]struct {
		page  fakePage
		want  string
		asked []string
	}{
		"Romanian, upside down": {
			page: fakePage{script: "Latin", quarters: 2, reads: map[string]reading{"eng": says(30, "")},
				turned: &fakePage{reads: map[string]reading{"eng": says(90, "ro"), "ron": says(95, "ro")}}},
			want: "ron", asked: []string{"eng", "script", "turn 2", "eng turned", "ron turned"},
		},
		"Russian, on its side": {
			page: fakePage{script: "Cyrillic", quarters: 1, reads: map[string]reading{"eng": says(30, "")},
				turned: &fakePage{reads: map[string]reading{"eng": says(40, ""), "rus": says(94, "ru")}}},
			want: "rus", asked: []string{"eng", "script", "turn 1", "eng turned", "rus turned"},
		},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			e := onePage(tt.page)
			got := firstAndBest(t, fakeFinder(e))
			if want := (found{tt.page.turned.reads[tt.want], tt.want, nil}); !same(got, want) || !got.Page.turned {
				t.Errorf("got %+v of a page turned: %v, want %+v of the turned page", got, got.Page.turned, want)
			}
			if !slices.Equal(e.asked, tt.asked) {
				t.Errorf("asked for %v, want %v", e.asked, tt.asked)
			}
		})
	}
}

func TestOtherReadsATurnedPageInTheLanguageOfTheGroupFirst(t *testing.T) {
	page := fakePage{script: "Latin", quarters: 2, reads: map[string]reading{"ron": says(27, "ro"), "eng": says(30, "")},
		turned: &fakePage{reads: map[string]reading{"eng": says(90, "ro it"), "ron": says(95, "ro"), "ita": says(97, "it")}}}
	e := onePage(page)
	got, err := fakeFinder(e).other(t.Context(), found{page.reads["ron"], "ron", cameIn})
	if err != nil {
		t.Fatal(err)
	}
	if want := (found{page.turned.reads["ron"], "ron", nil}); !same(got, want) || !got.Page.turned {
		t.Errorf("got %+v, want %+v of the turned page", got, want)
	}
	if want := []string{"eng", "script", "turn 2", "eng turned", "ron turned"}; !slices.Equal(e.asked, want) {
		t.Errorf("asked for %v, want %v", e.asked, want)
	}
}

func TestUprightTurnsAPageWhoseWordsStand(t *testing.T) {
	// words is a reading with so many words, the first of them taller than wide.
	words := func(confidence float64, tall, all int) reading {
		read := says(confidence, "")
		read.Words = all
		for i := range all {
			box := image.Rect(0, 0, 50, 20)
			if i < tall {
				box = image.Rect(0, 0, 20, 50)
			}
			read.Boxes = append(read.Boxes, box)
		}
		return read
	}
	tests := map[string]struct {
		language  string
		tall, all int
		turned    float64 // the confidence of the turned page
		want      float64
		asked     []string
	}{
		"half of the words":              {"eng", 6, 12, 90, 90, []string{"turn 3", "eng turned"}},
		"under half of the words":        {"eng", 5, 12, 90, 91, nil},
		"too few words":                  {"eng", 9, 9, 90, 91, nil},
		"Japanese, in single characters": {"jpn", 12, 12, 90, 91, nil},
		"Thai, in single characters":     {"tha", 12, 12, 90, 91, nil},
		"badly read once turned":         {"eng", 6, 12, 69, 91, []string{"turn 3", "eng turned"}},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			e := onePage(fakePage{turned: &fakePage{reads: map[string]reading{tt.language: says(tt.turned, "")}}})
			got, err := fakeFinder(e).upright(t.Context(), found{words(91, tt.tall, tt.all), tt.language, cameIn})
			if err != nil || got.Language != tt.language || got.Confidence != tt.want || got.Page.turned != (tt.want == 90) {
				t.Errorf("got %+v, %v, want a reading with %v", got, err, tt.want)
			}
			if !slices.Equal(e.asked, tt.asked) {
				t.Errorf("asked for %v, want %v", e.asked, tt.asked)
			}
		})
	}
}

func TestOwnLettersAreThoseTheOtherTextLacks(t *testing.T) {
	plain := strings.Repeat("x", 97)
	romanian := plain + "ăăă"
	tests := map[string]struct {
		text, other string
		want        float64
	}{
		"three of a hundred":      {romanian, plain, 0.03},
		"the other way round":     {plain, romanian, -0.03},
		"in both":                 {romanian, plain + "ă", 0},
		"no letters":              {"12 %", "", 0},
		"no letters in the other": {romanian, "12 %", 0.03},
		"capitals":                {plain + "ĂĂĂ", plain + "ă", 0},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			if got := ownLetters(tt.text, tt.other); math.Abs(got-tt.want) > 1e-9 {
				t.Errorf("ownLetters = %v, want %v", got, tt.want)
			}
		})
	}
}

func TestForeignIsAPageThatMayBeInAnotherLanguage(t *testing.T) {
	tests := map[string]struct {
		read reading
		want bool
	}{
		"read badly":                         {says(84, "ro"), true},
		"named as its language":              {longSays(85, "ro"), false},
		"named as another":                   {longSays(85, "en"), true},
		"named as another, surely read":      {longSays(94, "en"), false},
		"named as another, with little text": {says(85, "en"), false},
		"without names":                      {longSays(85, ""), false},
		"without words":                      {reading{}, false},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			if got := fakeFinder(nil).foreign(found{tt.read, "ron", nil}); got != tt.want {
				t.Errorf("foreign = %v, want %v", got, tt.want)
			}
		})
	}
}

func TestFindingEndsWithoutTesseract(t *testing.T) {
	e := onePage(fakePage{})
	e.err = errNotStarted
	f, read := fakeFinder(e), found{says(60, "fr"), "ron", nil}
	if _, err := f.first(t.Context(), nil); !errors.Is(err, errNotStarted) {
		t.Errorf("first: err = %v, want errNotStarted", err)
	}
	if _, err := f.best(t.Context(), read); !errors.Is(err, errNotStarted) {
		t.Errorf("best: err = %v, want errNotStarted", err)
	}
	if _, err := f.other(t.Context(), read); !errors.Is(err, errNotStarted) {
		t.Errorf("other: err = %v, want errNotStarted", err)
	}
}

func TestFindingEndsWithItsContext(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	f, read := fakeFinder(onePage(fakePage{})), found{says(60, "fr"), "ron", nil}
	if _, err := f.first(ctx, nil); !errors.Is(err, context.Canceled) {
		t.Errorf("first: err = %v, want Canceled", err)
	}
	if _, err := f.best(ctx, read); !errors.Is(err, context.Canceled) {
		t.Errorf("best: err = %v, want Canceled", err)
	}
	if _, err := f.other(ctx, read); !errors.Is(err, context.Canceled) {
		t.Errorf("other: err = %v, want Canceled", err)
	}
}

func TestFindingRunsNoMoreProcessesThanSlots(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		e := onePage(fakePage{script: "Latin", reads: map[string]reading{"eng": says(17, "")}})
		e.hold = func(context.Context, []byte, string) error {
			time.Sleep(time.Millisecond) // on the fake clock: every reading that may run has started by then
			return nil
		}
		f := fakeFinder(e)
		f.slots = make(chan struct{}, 3)
		firstAndBest(t, f)
		if e.most != 3 {
			t.Errorf("%d readings ran at once, want 3", e.most)
		}
	})
}

func TestFindingStopsAfterItsTime(t *testing.T) {
	// Only French is read in time; Italian hangs.
	reads := map[string]reading{"eng": says(80, "fr it"), "fra": says(90, "fr"), "ita": says(99, "it"), "ron": says(60, "")}
	hold := func(ctx context.Context, _ []byte, language string) error {
		if language != "ita" {
			return nil
		}
		<-ctx.Done()
		return ctx.Err()
	}
	searches := map[string]func(ctx context.Context, f finder) (found, error){
		"best": func(ctx context.Context, f finder) (found, error) {
			return f.best(ctx, found{reads["eng"], "eng", nil})
		},
		"other": func(ctx context.Context, f finder) (found, error) {
			return f.other(ctx, found{reads["ron"], "ron", nil})
		},
	}
	for name, search := range searches {
		t.Run(name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				e := onePage(fakePage{reads: reads})
				e.hold = hold
				start := time.Now()
				got, err := search(t.Context(), fakeFinder(e))
				if want := (found{reads["fra"], "fra", nil}); err != nil || !same(got, want) {
					t.Errorf("got %+v, %v, want %+v", got, err, want)
				}
				if took := time.Since(start); took != findTimeout {
					t.Errorf("it took %v, want %v", took, findTimeout)
				}
			})
		})
	}
}

// same compares two readings without the places of their words.
func same(a, b found) bool {
	return a.Language == b.Language && a.Confidence == b.Confidence && a.Text == b.Text
}

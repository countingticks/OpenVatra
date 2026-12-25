package ocr

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"hash/crc32"
	"image"
	"image/color/palette"
	"image/gif"
	"image/jpeg"
	"image/png"
	"log/slog"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"
)

const testDeadline = 10 * time.Second

type recognizeFunc = func(ctx context.Context, pages [][]byte, language string) ([]recognized, error)

// fakeReader is a Reader whose recogniser is recognize.
func fakeReader(recognize recognizeFunc) *Reader {
	r := New("", nil)
	r.recognize = recognize
	return r
}

// answers is a recogniser that always reads the same.
func answers(read ...recognized) recognizeFunc {
	return func(context.Context, [][]byte, string) ([]recognized, error) { return read, nil }
}

// pngPage is an all-white PNG.
func pngPage(t *testing.T, width, height int) []byte {
	t.Helper()
	img := image.NewGray(image.Rect(0, 0, width, height))
	for i := range img.Pix {
		img.Pix[i] = 0xff
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

// pngHeader is a PNG that ends after a valid header.
func pngHeader(width, height uint32) []byte {
	chunk := []byte("IHDR")
	chunk = binary.BigEndian.AppendUint32(chunk, width)
	chunk = binary.BigEndian.AppendUint32(chunk, height)
	chunk = append(chunk, 8, 0, 0, 0, 0) // 8-bit grey
	out := []byte("\x89PNG\r\n\x1a\n\x00\x00\x00\x0d")
	out = append(out, chunk...)
	return binary.BigEndian.AppendUint32(out, crc32.ChecksumIEEE(chunk))
}

func TestReadRefusesWhatIsNotAPage(t *testing.T) {
	page := pngPage(t, 10, 10)
	var gifPage bytes.Buffer
	if err := gif.Encode(&gifPage, image.NewPaletted(image.Rect(0, 0, 10, 10), palette.Plan9), nil); err != nil {
		t.Fatal(err)
	}
	tests := map[string][][]byte{
		"no page":            nil,
		"six pages":          {page, page, page, page, page, page},
		"over 8 MB":          {append(bytes.Clone(page), make([]byte, MaxPageBytes)...)},
		"a GIF":              {gifPage.Bytes()},
		"a cut PNG header":   {pngHeader(10, 10)[:20]},
		"a side of 10,001":   {pngHeader(10, 10_001)},
		"the second is text": {page, []byte("hello")},
	}
	for name, pages := range tests {
		t.Run(name, func(t *testing.T) {
			called := false
			r := fakeReader(func(context.Context, [][]byte, string) ([]recognized, error) {
				called = true
				return nil, nil
			})
			if _, err := r.Read(t.Context(), pages, ""); !errors.Is(err, ErrImage) {
				t.Errorf("err = %v, want ErrImage", err)
			}
			if called {
				t.Error("the recogniser was called")
			}
		})
	}
	// The limit itself is allowed, so the header above is refused for its size and nothing else.
	r := fakeReader(answers(recognized{Language: "en-US", Texts: []string{""}}))
	if _, err := r.Read(t.Context(), [][]byte{pngHeader(10, 10_000)}, ""); err != nil {
		t.Errorf("a side of 10,000: %v", err)
	}
}

func TestReadRunsOneCallAtATime(t *testing.T) {
	started := make(chan string, 2)
	release := make(chan struct{})
	r := fakeReader(func(_ context.Context, _ [][]byte, language string) ([]recognized, error) {
		started <- language
		<-release
		return []recognized{{Language: language, Texts: []string{""}}}, nil
	})
	pages := [][]byte{pngPage(t, 10, 10)}
	first, second := make(chan error, 1), make(chan error, 1)
	wait := func(what string, c <-chan error) error {
		t.Helper()
		select {
		case err := <-c:
			return err
		case <-time.After(testDeadline):
			t.Fatalf("%s didn't end", what)
			return nil
		}
	}
	waitStart := func(want string) {
		t.Helper()
		select {
		case got := <-started:
			if got != want {
				t.Fatalf("%q started, want %q", got, want)
			}
		case <-time.After(testDeadline):
			t.Fatalf("%q didn't start", want)
		}
	}

	go func() {
		_, err := r.Read(t.Context(), pages, "first")
		first <- err
	}()
	waitStart("first")

	// One that waits gives up when its context ends, while the first still runs.
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Millisecond)
	defer cancel()
	if _, err := r.Read(ctx, pages, "gives up"); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("waiting call: err = %v, want DeadlineExceeded", err)
	}

	go func() {
		_, err := r.Read(t.Context(), pages, "second")
		second <- err
	}()
	select {
	case got := <-started:
		t.Fatalf("%q started while the first ran", got)
	case <-time.After(50 * time.Millisecond):
	}
	release <- struct{}{}
	if err := wait("first", first); err != nil {
		t.Fatal(err)
	}
	waitStart("second")
	release <- struct{}{}
	if err := wait("second", second); err != nil {
		t.Fatal(err)
	}
}

func TestReadChecksTheAnswer(t *testing.T) {
	pages := [][]byte{pngPage(t, 10, 10), pngPage(t, 10, 10)}
	tests := map[string]struct {
		read []recognized
		want error
	}{
		"an empty answer": {nil, ErrUnavailable},
		"one text for two pages": {
			[]recognized{{Language: "en-US", Texts: []string{"a", "b"}}, {Language: "ro-RO", Texts: []string{"a b"}}},
			ErrFailed,
		},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			if _, err := fakeReader(answers(tt.read...)).Read(t.Context(), pages, ""); !errors.Is(err, tt.want) {
				t.Errorf("err = %v, want %v", err, tt.want)
			}
		})
	}
}

func TestReadPicksTheLanguageOfThePages(t *testing.T) {
	en := recognized{Language: "en-US", Texts: []string{"english", "one"}}
	ro := recognized{Language: "ro-RO", Texts: []string{"romanian", "two"}}
	nb := recognized{Language: "nb-NO", Texts: []string{"norwegian", "three"}}
	tests := map[string]struct {
		read   []recognized
		detect []string // for every reading
		want   Result
	}{
		"both named ro":            {[]recognized{en, ro}, []string{"ro"}, Result{Texts: ro.Texts, Language: "ro-RO"}},
		"both named en":            {[]recognized{en, ro}, []string{"en"}, Result{Texts: en.Texts, Language: "en-US"}},
		"no recogniser for de":     {[]recognized{en, ro}, []string{"de"}, Result{Texts: en.Texts, Language: ""}},
		"no language named":        {[]recognized{en, ro}, nil, Result{Texts: en.Texts, Language: ""}},
		"nn first, nb installed":   {[]recognized{en, nb}, []string{"nn", "nb"}, Result{Texts: nb.Texts, Language: "nb-NO"}},
		"named with another shape": {[]recognized{en, ro}, []string{"RO-md"}, Result{Texts: ro.Texts, Language: "ro-RO"}},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			var asked []string
			r := fakeReader(answers(tt.read...))
			r.detect = func(text string) []string {
				asked = append(asked, text)
				return tt.detect
			}
			got, err := r.Read(t.Context(), [][]byte{pngPage(t, 10, 10), pngPage(t, 10, 10)}, "")
			if err != nil {
				t.Fatal(err)
			}
			if got.Language != tt.want.Language || !slices.Equal(got.Texts, tt.want.Texts) {
				t.Errorf("got %+v, want %+v", got, tt.want)
			}
			if asked[0] != "english\none" {
				t.Errorf("detect got %q, want the pages joined by a line break", asked[0])
			}
		})
	}
}

func TestReadDetectsFromTheFirstCharacters(t *testing.T) {
	long := strings.Repeat("ă", detectChars+5)
	r := fakeReader(answers(recognized{"en-US", []string{long}}, recognized{"ro-RO", []string{long}}))
	r.detect = func(text string) []string {
		if text != long[:detectChars*len("ă")] {
			t.Errorf("detect got %d bytes", len(text))
		}
		return nil
	}
	if _, err := r.Read(t.Context(), [][]byte{pngPage(t, 10, 10)}, ""); err != nil {
		t.Fatal(err)
	}
}

func TestReadWithOneRecogniserDetectsNothing(t *testing.T) {
	var handed string
	r := fakeReader(func(_ context.Context, _ [][]byte, language string) ([]recognized, error) {
		handed = language
		return []recognized{{Language: "ro-RO", Texts: []string{"a"}}}, nil
	})
	r.detect = func(string) []string {
		t.Error("detect was called")
		return nil
	}
	got, err := r.Read(t.Context(), [][]byte{pngPage(t, 10, 10)}, "ro-RO")
	if err != nil {
		t.Fatal(err)
	}
	if handed != "ro-RO" || got.Language != "ro-RO" || !slices.Equal(got.Texts, []string{"a"}) {
		t.Errorf("handed %q, got %+v", handed, got)
	}
}

// longSays is says with enough letters to settle a language.
func longSays(confidence float64, names string) reading {
	read := says(confidence, names)
	read.Text += strings.Repeat("x", enoughLetters)
	return read
}

// tesseractReader is a Reader whose Tesseract finds pages[i] on a page 10+i wide, and whose Windows is recognize.
func tesseractReader(recognize recognizeFunc, pages ...fakePage) (*Reader, *fakeEngine) {
	e := &fakeEngine{page: func(data []byte) fakePage {
		c, err := png.DecodeConfig(bytes.NewReader(data))
		if err != nil || c.Width < 10 || c.Width-10 >= len(pages) {
			return fakePage{}
		}
		return pages[c.Width-10]
	}}
	r := fakeReader(recognize)
	r.engine, r.detect = e, fakeDetect
	return r, e
}

// widePages are count pages, each one wider than the one before, as tesseractReader tells them apart.
func widePages(t *testing.T, count int) [][]byte {
	t.Helper()
	var pages [][]byte
	for i := range count {
		pages = append(pages, pngPage(t, 10+i, 10))
	}
	return pages
}

// noWindows is a recogniser that must not be called.
func noWindows(t *testing.T) recognizeFunc {
	return func(context.Context, [][]byte, string) ([]recognized, error) {
		t.Error("Windows was asked")
		return nil, ErrUnavailable
	}
}

func wantResult(t *testing.T, got Result, err error, want Result) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
	if got.Language != want.Language || !slices.Equal(got.Texts, want.Texts) || !slices.Equal(got.Unsure, want.Unsure) {
		t.Errorf("got %+v, want %+v", got, want)
	}
}

func TestReadFindsTheLanguageOnThePageWithEnoughText(t *testing.T) {
	few := fakePage{reads: map[string]reading{"eng": says(90, "ro"), "ron": says(95, "ro")}}
	enough := fakePage{reads: map[string]reading{"eng": longSays(90, "ro"), "ron": longSays(96, "ro")}}
	last := fakePage{reads: map[string]reading{"eng": says(90, "en"), "ron": says(97, "ro")}}
	r, e := tesseractReader(noWindows(t), few, enough, last)
	got, err := r.Read(t.Context(), widePages(t, 3), "")
	wantResult(t, got, err, Result{Texts: []string{few.reads["ron"].Text, enough.reads["ron"].Text, last.reads["ron"].Text}, Language: "ron"})
	if eng, ron := e.count("eng"), e.count("ron"); eng != 3 || ron != 3 {
		t.Errorf("read %d times in English and %d in Romanian, want 3 and 3", eng, ron)
	}
}

func TestReadNamesNoLanguageForLittleText(t *testing.T) {
	page := fakePage{reads: map[string]reading{"eng": says(90, "ro"), "ron": says(95, "ro")}}
	r, _ := tesseractReader(noWindows(t), page, page)
	got, err := r.Read(t.Context(), widePages(t, 2), "")
	wantResult(t, got, err, Result{Texts: []string{page.reads["ron"].Text, page.reads["ron"].Text}, Language: ""})
}

func TestReadAnswersWhitePagesWithoutText(t *testing.T) {
	white := fakePage{reads: map[string]reading{"eng": {}}}
	r, _ := tesseractReader(noWindows(t), white, white)
	got, err := r.Read(t.Context(), widePages(t, 2), "")
	wantResult(t, got, err, Result{Texts: []string{"", ""}, Language: ""})
}

func TestReadInAGivenLanguage(t *testing.T) {
	page := fakePage{reads: map[string]reading{"eng": longSays(90, "ro"), "ron": longSays(95, "ro")}}
	tests := []struct {
		language string
		found    bool // the language is looked for
	}{{"ron", false}, {"ro-RO", true}, {"../eng", true}}
	for _, tt := range tests {
		t.Run(tt.language, func(t *testing.T) {
			r, e := tesseractReader(noWindows(t), page)
			got, err := r.Read(t.Context(), widePages(t, 1), tt.language)
			wantResult(t, got, err, Result{Texts: []string{page.reads["ron"].Text}, Language: "ron"})
			if english := e.count("eng") > 0; english != tt.found {
				t.Errorf("read in English: %v, want %v", english, tt.found)
			}
			if e.count("script") > 0 {
				t.Error("the script was looked for")
			}
		})
	}
}

func TestReadReadsAPageInItsOwnLanguage(t *testing.T) {
	romanian := fakePage{reads: map[string]reading{"eng": longSays(90, "ro"), "ron": longSays(95, "ro")}}
	english := fakePage{reads: map[string]reading{"eng": longSays(96, "en"), "ron": longSays(75, "en")}}
	r, _ := tesseractReader(noWindows(t), romanian, english)
	got, err := r.Read(t.Context(), widePages(t, 2), "")
	wantResult(t, got, err, Result{Texts: []string{romanian.reads["ron"].Text, english.reads["eng"].Text}, Language: "ron"})
}

func TestReadNamesPagesWithALowConfidence(t *testing.T) {
	page := func(confidence float64) fakePage {
		return fakePage{reads: map[string]reading{"ron": longSays(confidence, "ro")}}
	}
	r, _ := tesseractReader(noWindows(t), page(95), page(84.9), page(85))
	got, err := r.Read(t.Context(), widePages(t, 3), "ron")
	text := page(95).reads["ron"].Text
	wantResult(t, got, err, Result{Texts: []string{text, text, text}, Language: "ron", Unsure: []int{1}})
}

func TestReadNamesThePageTheLanguageIsFoundOn(t *testing.T) {
	page := fakePage{reads: map[string]reading{"eng": longSays(80, "en")}}
	r, _ := tesseractReader(noWindows(t), page)
	got, err := r.Read(t.Context(), widePages(t, 1), "")
	wantResult(t, got, err, Result{Texts: []string{page.reads["eng"].Text}, Language: "eng", Unsure: []int{0}})
}

func TestReadNamesAPageWithTextThatWasNotRead(t *testing.T) {
	img, words := textPage(16)
	read := longSays(95, "ro")
	read.Boxes = allOf(words[2:])
	read.Words = len(read.Boxes)
	r, e := tesseractReader(noWindows(t))
	e.page = func([]byte) fakePage { return fakePage{reads: map[string]reading{"ron": read}} }
	got, err := r.Read(t.Context(), [][]byte{pngOf(t, img)}, "ron")
	wantResult(t, got, err, Result{Texts: []string{read.Text}, Language: "ron", Unsure: []int{0}})
}

// A page waits for its turn while others use the slots; the end of the request ends the wait.
func TestLookingForUnsurePagesEndsWithTheRequest(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		img, _ := textPage(16)
		page := &cleanedPage{png: pngOf(t, img)}
		f := finder{slots: make(chan struct{}, 1)}
		f.slots <- struct{}{}
		ctx, cancel := context.WithCancel(t.Context())
		var err error
		ended := false
		go func() {
			_, err = unsurePages(ctx, f, []*found{{Page: page}, {Page: page}})
			ended = true
		}()
		synctest.Wait()
		if ended {
			t.Fatal("it didn't wait for a slot")
		}
		cancel()
		synctest.Wait()
		if !ended || !errors.Is(err, context.Canceled) {
			t.Errorf("ended %v with %v, want it ended with context.Canceled", ended, err)
		}
		if len(f.slots) != 1 {
			t.Errorf("%d slots are taken, want the one of before", len(f.slots))
		}
	})
}

// upsideDownReader is a Reader of Romanian pages with text, some of which come in upside down. It answers their texts too.
func upsideDownReader(t *testing.T, upsideDown ...bool) (*Reader, *fakeEngine, [][]byte, []string) {
	t.Helper()
	var pages, upright [][]byte
	var texts []string
	var finds []fakePage // on the upright pages
	for i, turned := range upsideDown {
		img, words := textPage(16 - i)
		read := func(confidence float64) reading {
			one := longSays(confidence, "ro")
			one.Text += strings.Repeat("y", i) // each page has its own
			one.Boxes = allOf(words)
			one.Words = len(one.Boxes)
			return one
		}
		finds = append(finds, fakePage{reads: map[string]reading{"eng": read(90), "ron": read(95)}})
		texts = append(texts, read(95).Text)
		upright = append(upright, cleanPage(t, pngOf(t, img)))
		if turned {
			img = turnQuarters(img, 2)
		}
		pages = append(pages, pngOf(t, img))
	}
	r, e := tesseractReader(noWindows(t))
	e.page = func(page []byte) fakePage {
		if i := slices.IndexFunc(upright, func(one []byte) bool { return bytes.Equal(one, page) }); i >= 0 {
			return finds[i]
		}
		return fakePage{script: "Latin", quarters: 2, reads: map[string]reading{"eng": says(20, ""), "ron": says(25, "")}}
	}
	return r, e, pages, texts
}

// The words are only where they were read on the turned page: on the page as it came in, text would be left over.
func TestReadTurnsAnUpsideDownPage(t *testing.T) {
	var log bytes.Buffer
	r, _, pages, texts := upsideDownReader(t, false, true, false)
	r.logger = slog.New(slog.NewTextHandler(&log, nil))
	got, err := r.Read(t.Context(), pages, "ron")
	wantResult(t, got, err, Result{Texts: texts, Language: "ron"})
	if !strings.Contains(log.String(), " turned=1 ") {
		t.Errorf("logged %q, want one turned page in it", log.String())
	}
}

func TestReadLooksAtAPageWithoutWordsThatHasText(t *testing.T) {
	r, e, pages, texts := upsideDownReader(t, true)
	reads := e.page
	e.page = func(page []byte) fakePage {
		finds := reads(page)
		if finds.quarters > 0 {
			finds.reads = map[string]reading{"eng": {}, "ron": {}}
		}
		return finds
	}
	got, err := r.Read(t.Context(), pages, "ron")
	wantResult(t, got, err, Result{Texts: texts, Language: "ron"})

	empty, _ := textPage(0)
	r, e = tesseractReader(noWindows(t))
	e.page = func([]byte) fakePage { return fakePage{reads: map[string]reading{"ron": {}}} }
	got, err = r.Read(t.Context(), [][]byte{pngOf(t, empty)}, "ron")
	wantResult(t, got, err, Result{Texts: []string{""}, Language: "ron"})
	if want := []string{"ron"}; !slices.Equal(e.asked, want) {
		t.Errorf("asked for %v on an empty page, want %v", e.asked, want)
	}
}

// Turning takes a slot: a page that still held its own would wait for ever, which ends the test.
func TestReadTurnsPagesWithOneSlot(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		r, _, pages, texts := upsideDownReader(t, true, true, true)
		r.slots = make(chan struct{}, 1)
		got, err := r.Read(t.Context(), pages, "")
		wantResult(t, got, err, Result{Texts: texts, Language: "ron"})
	})
}

func TestReadGivesFailedPagesToWindows(t *testing.T) {
	good := fakePage{reads: map[string]reading{"ron": longSays(95, "ro")}}
	pages := widePages(t, 3)
	tests := map[string]struct {
		text   string
		err    error
		unsure []int
	}{"Windows reads it": {"by windows", nil, nil}, "Windows can't either": {"", ErrFailed, []int{1}}}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			calls := 0
			r, _ := tesseractReader(func(_ context.Context, handed [][]byte, language string) ([]recognized, error) {
				calls++
				if len(handed) != 1 || !bytes.Equal(handed[0], pages[1]) || language != "" {
					t.Errorf("Windows got %d pages in %q, want the second page as it came in", len(handed), language)
				}
				return []recognized{{Language: "en-US", Texts: []string{tt.text}}}, tt.err
			}, good, fakePage{}, good)
			got, err := r.Read(t.Context(), pages, "ron")
			text := good.reads["ron"].Text
			wantResult(t, got, err, Result{Texts: []string{text, tt.text, text}, Language: "ron", Unsure: tt.unsure})
			if calls != 1 {
				t.Errorf("Windows was asked %d times, want once", calls)
			}
		})
	}
}

func TestReadWithoutTesseractGivesAllPagesToWindows(t *testing.T) {
	pages := widePages(t, 3)
	r, e := tesseractReader(func(_ context.Context, handed [][]byte, language string) ([]recognized, error) {
		if !slices.EqualFunc(handed, pages, bytes.Equal) || language != "" {
			t.Errorf("Windows got %d pages in %q, want all three as they came in", len(handed), language)
		}
		return []recognized{{Language: "ro-RO", Texts: []string{"a", "b", "c"}}}, nil
	})
	e.err = errNotStarted
	got, err := r.Read(t.Context(), pages, "")
	wantResult(t, got, err, Result{Texts: []string{"a", "b", "c"}, Language: "ro-RO"})
	if len(e.asked) != 1 {
		t.Errorf("Tesseract was tried %d times, want once", len(e.asked))
	}

	r, e = tesseractReader(answers())
	e.err = errNotStarted
	if _, err := r.Read(t.Context(), pages, ""); !errors.Is(err, ErrUnavailable) {
		t.Errorf("no recogniser: err = %v, want ErrUnavailable", err)
	}
}

func TestReadRefusesACutPicture(t *testing.T) {
	var whole bytes.Buffer
	if err := jpeg.Encode(&whole, image.NewGray(image.Rect(0, 0, 200, 200)), nil); err != nil {
		t.Fatal(err)
	}
	r, _ := tesseractReader(noWindows(t))
	pages := [][]byte{pngPage(t, 10, 10), whole.Bytes()[:whole.Len()-100]}
	if _, err := r.Read(t.Context(), pages, ""); !errors.Is(err, ErrImage) {
		t.Errorf("err = %v, want ErrImage", err)
	}
}

func TestReadLooksAtAllPagesAtOnceWhenTheFirstHasLittleText(t *testing.T) {
	little := fakePage{reads: map[string]reading{"eng": says(90, "ro"), "ron": says(95, "ro")}}
	romanian := fakePage{reads: map[string]reading{"eng": longSays(90, "ro"), "ron": longSays(95, "ro")}}
	french := fakePage{reads: map[string]reading{"eng": longSays(90, "fr"), "ron": longSays(90, "ro"),
		"fra": longSays(95, "fr")}}
	synctest.Test(t, func(t *testing.T) {
		r, e := tesseractReader(noWindows(t), little, romanian, french, french, french)
		r.slots = make(chan struct{}, 4)
		most := 0 // readings at once while the language is looked for
		e.hold = func(_ context.Context, page []byte, language string) error {
			if language != "eng" {
				return nil
			}
			c, err := png.DecodeConfig(bytes.NewReader(page))
			if err != nil {
				return err
			}
			// The later the page, the sooner it is read.
			time.Sleep(time.Duration(20-c.Width) * time.Second)
			e.mu.Lock()
			defer e.mu.Unlock()
			most = max(most, e.most)
			return nil
		}
		got, err := r.Read(t.Context(), widePages(t, 5), "")
		if err != nil {
			t.Fatal(err)
		}
		if got.Language != "ron" || got.Texts[1] != romanian.reads["ron"].Text {
			t.Errorf("language = %q, want that of the second page, ron", got.Language)
		}
		if most != cap(r.slots) {
			t.Errorf("%d pages were read at once, want %d", most, cap(r.slots))
		}
	})
}

func TestReadEndsWithEveryReading(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		r, e := tesseractReader(noWindows(t))
		r.slots = make(chan struct{}, 4)
		e.hold = func(ctx context.Context, _ []byte, _ string) error {
			<-ctx.Done()
			time.Sleep(time.Second) // a killed process takes a moment to end
			return ctx.Err()
		}
		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()
		done := make(chan error, 1)
		go func() {
			_, err := r.Read(ctx, widePages(t, 5), "ron")
			e.mu.Lock()
			defer e.mu.Unlock()
			if e.running != 0 {
				t.Errorf("%d readings still run", e.running)
			}
			done <- err
		}()
		synctest.Wait()
		e.mu.Lock()
		if e.running != 4 {
			t.Errorf("%d readings ran, want 4", e.running)
		}
		e.mu.Unlock()
		cancel()
		if err := <-done; !errors.Is(err, context.Canceled) {
			t.Errorf("err = %v, want Canceled", err)
		}
	})
}

func TestReadGivesAllPagesToWindowsWhenTesseractBreaksLater(t *testing.T) {
	little := fakePage{reads: map[string]reading{"eng": says(90, "ro")}}
	pages := widePages(t, 4)
	calls := 0
	r, e := tesseractReader(func(_ context.Context, handed [][]byte, _ string) ([]recognized, error) {
		calls++
		if !slices.EqualFunc(handed, pages, bytes.Equal) {
			t.Errorf("Windows got %d pages, want all four as they came in", len(handed))
		}
		return []recognized{{Language: "ro-RO", Texts: []string{"a", "b", "c", "d"}}}, nil
	}, little, little, little, little)
	e.hold = func(_ context.Context, page []byte, _ string) error {
		if bytes.Equal(page, cleanPage(t, pages[2])) {
			return errNotStarted
		}
		return nil
	}
	got, err := r.Read(t.Context(), pages, "")
	wantResult(t, got, err, Result{Texts: []string{"a", "b", "c", "d"}, Language: "ro-RO"})
	if calls != 1 {
		t.Errorf("Windows was asked %d times, want once", calls)
	}
}

// cleanPage is a page as clean leaves it.
func cleanPage(t *testing.T, page []byte) []byte {
	t.Helper()
	cleaned, err := clean(t.Context(), page, 0)
	if err != nil {
		t.Error(err)
	}
	return pngIn(cleaned)
}

func TestReadPutsTheTextsOfFailedPagesInTheirPlaces(t *testing.T) {
	good := fakePage{reads: map[string]reading{"ron": longSays(95, "ro")}}
	pages := widePages(t, 4)
	r, _ := tesseractReader(func(_ context.Context, handed [][]byte, _ string) ([]recognized, error) {
		if !slices.EqualFunc(handed, [][]byte{pages[0], pages[2]}, bytes.Equal) {
			t.Errorf("Windows got %d pages, want the first and the third", len(handed))
		}
		return []recognized{{Language: "ro-RO", Texts: []string{"first", "third"}}}, nil
	}, fakePage{}, good, fakePage{}, good)
	got, err := r.Read(t.Context(), pages, "ron")
	text := good.reads["ron"].Text
	wantResult(t, got, err, Result{Texts: []string{"first", text, "third", text}, Language: "ron"})
}

func TestReadSaysHowItReadEachPage(t *testing.T) {
	romanian := fakePage{reads: map[string]reading{"eng": longSays(90, "ro"), "ron": longSays(95, "ro")}}
	english := fakePage{reads: map[string]reading{"eng": longSays(96, "en"), "ron": longSays(75, "en")}}
	wantPages := func(t *testing.T, got Result, err error, want ...Page) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
		if !slices.Equal(got.Pages, want) {
			t.Errorf("pages = %+v, want %+v", got.Pages, want)
		}
	}
	t.Run("a second page in its own language", func(t *testing.T) {
		r, _ := tesseractReader(noWindows(t), romanian, english)
		got, err := r.Read(t.Context(), widePages(t, 2), "")
		wantPages(t, got, err, Page{"ron", 95, 1}, Page{"eng", 96, 1})
	})
	t.Run("a failed page that Windows reads", func(t *testing.T) {
		r, _ := tesseractReader(answers(recognized{Language: "en-US", Texts: []string{"by windows"}}),
			romanian, fakePage{}, romanian)
		got, err := r.Read(t.Context(), widePages(t, 3), "ron")
		wantPages(t, got, err, Page{"ron", 95, 1}, Page{}, Page{"ron", 95, 1})
	})
	t.Run("without Tesseract", func(t *testing.T) {
		r := fakeReader(answers(recognized{Language: "ro-RO", Texts: []string{"a", "b"}}))
		got, err := r.Read(t.Context(), widePages(t, 2), "")
		wantPages(t, got, err, Page{}, Page{})
	})
}

func TestReadNeverLogsTheText(t *testing.T) {
	var log bytes.Buffer
	r := New("", slog.New(slog.NewTextHandler(&log, &slog.HandlerOptions{Level: slog.LevelDebug})))
	r.recognize = answers(recognized{Language: "ro-RO", Texts: []string{"secretwindows"}})
	e := onePage(fakePage{})
	e.page = func(page []byte) fakePage {
		if !bytes.Equal(page, cleanPage(t, pngPage(t, 10, 10))) {
			return fakePage{} // fails
		}
		read := longSays(95, "ro")
		read.Text += "secrettesseract"
		return fakePage{reads: map[string]reading{"ron": read}}
	}
	r.engine, r.detect = e, fakeDetect
	got, err := r.Read(t.Context(), widePages(t, 2), "ron")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasSuffix(got.Texts[0], "secrettesseract") || got.Texts[1] != "secretwindows" {
		t.Errorf("texts = %q", got.Texts)
	}
	if strings.Contains(log.String(), "secret") {
		t.Errorf("the log has the text: %s", log.String())
	}
	for _, part := range []string{"level=INFO", "tesseract=1", "windows=1", "unsure=0", "language=ron"} {
		if !strings.Contains(log.String(), part) {
			t.Errorf("logged %q, want %q in it", log.String(), part)
		}
	}
}

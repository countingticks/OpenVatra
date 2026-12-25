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
	"image/png"
	"testing"
	"time"
)

const testDeadline = 10 * time.Second

type recognizeFunc = func(ctx context.Context, pages [][]byte, language string) ([]recognized, error)

// fakeReader is a Reader whose recogniser is recognize.
func fakeReader(recognize recognizeFunc) *Reader {
	r := New(nil)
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

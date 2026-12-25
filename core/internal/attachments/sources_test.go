package attachments

import (
	"encoding/json"
	"errors"
	"image/color"
	"maps"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/countingticks/openvatra/core/internal/event"
	"github.com/countingticks/openvatra/core/internal/store"
)

// userDir is a folder of the user's, as Windows names it, without 8.3 names.
func userDir(t *testing.T) string {
	t.Helper()
	dir, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	return dir
}

func writeFile(t *testing.T, path, text string) string {
	t.Helper()
	if err := os.WriteFile(path, []byte(text), 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

// linked uploads a text file and links it to a file on disk with the same bytes.
func (f *fixture) linked(t *testing.T, path, text string) event.Attachment {
	t.Helper()
	a := f.put(t, Upload{Name: filepath.Base(path), Data: []byte(text)})
	if err := f.svc.LinkSource(ctx, a.ID, writeFile(t, path, text), hashOf([]byte(text))); err != nil {
		t.Fatal(err)
	}
	return a
}

func (f *fixture) wantSource(t *testing.T, want Source) {
	t.Helper()
	if got, err := f.svc.Source(ctx, want.ID); err != nil || got != want {
		t.Fatalf("source = %+v, %v, want %+v", got, err, want)
	}
}

func (f *fixture) wantContent(t *testing.T, id, mime, text string) {
	t.Helper()
	if m, data, err := f.svc.SourceContent(ctx, id); err != nil || m != mime || string(data) != text {
		t.Fatalf("content = %q, %q, %v, want %q, %q", m, data, err, mime, text)
	}
}

// wantUnread checks that neither the content nor the verified path is given.
func (f *fixture) wantUnread(t *testing.T, id string, want error) {
	t.Helper()
	if _, data, err := f.svc.SourceContent(ctx, id); !errors.Is(err, want) || data != nil {
		t.Errorf("content = %q, %v, want %v", data, err, want)
	}
	if path, err := f.svc.VerifiedSource(ctx, id); !errors.Is(err, want) || path != "" {
		t.Errorf("verified = %q, %v, want %v", path, err, want)
	}
}

func TestALinkedPDFAnswersItsBytes(t *testing.T) {
	f := newFixture(t)
	const pdf = "%PDF-1.7 \xff\x00 bytes"
	path := writeFile(t, filepath.Join(userDir(t), "Report.pdf"), pdf)
	a := f.put(t, Upload{Name: "Report.pdf", Data: []byte("its text"), Source: "pdf"})
	if err := f.svc.LinkSource(ctx, a.ID, strings.ToUpper(path), hashOf([]byte(pdf))); err != nil {
		t.Fatal(err)
	}
	f.wantSource(t, Source{ID: a.ID, Name: "Report.pdf", Path: path, State: "ok"})
	f.wantContent(t, a.ID, "application/pdf", pdf)
	if got, err := f.svc.VerifiedSource(ctx, a.ID); err != nil || got != path {
		t.Fatalf("verified = %q, %v", got, err)
	}
	if got := f.text(t, a.ID); got != "its text" {
		t.Fatalf("stored text = %q", got)
	}
}

func TestALinkThatDoesNotFitStoresNothing(t *testing.T) {
	f := newFixture(t)
	dir := userDir(t)
	path := writeFile(t, filepath.Join(dir, "a.txt"), "hello")
	for name, c := range map[string]struct {
		path, sha256 string
		want         error
	}{
		"a wrong hash":   {path, hashOf([]byte("other")), ErrSourceChanged},
		"a missing path": {filepath.Join(dir, "none.txt"), hashOf([]byte("hello")), ErrSourceMissing},
		"a network path": {`\\server\x.pdf`, hashOf([]byte("hello")), ErrSourceMissing},
	} {
		t.Run(name, func(t *testing.T) {
			a := f.put(t, Upload{Name: "a.txt", Data: []byte("hello")})
			if err := f.svc.LinkSource(ctx, a.ID, c.path, c.sha256); !errors.Is(err, c.want) {
				t.Fatalf("link = %v, want %v", err, c.want)
			}
			f.wantSource(t, Source{ID: a.ID, Name: "a.txt", State: "moved"})
			f.wantUnread(t, a.ID, ErrSourceMissing)
		})
	}
}

func TestAnImageAndAnUnknownIDHaveNoSource(t *testing.T) {
	f := newFixture(t)
	data := encodeImage(t, "image/png", 4, 4, color.White)
	path := writeFile(t, filepath.Join(userDir(t), "a.png"), string(data))
	image := f.put(t, Upload{Name: "a.png", Data: data})
	for name, id := range map[string]string{"image": image.ID, "unknown": store.NewID(), "malformed": "../x"} {
		t.Run(name, func(t *testing.T) {
			if err := f.svc.LinkSource(ctx, id, path, hashOf(data)); !errors.Is(err, ErrNotFound) {
				t.Errorf("link = %v", err)
			}
			if _, err := f.svc.Source(ctx, id); !errors.Is(err, ErrNotFound) {
				t.Errorf("source = %v", err)
			}
			f.wantUnread(t, id, ErrNotFound)
		})
	}
}

func TestAnotherFileOfTheSameSizeAndDateIsChanged(t *testing.T) {
	f := newFixture(t)
	path := filepath.Join(userDir(t), "a.txt")
	a := f.linked(t, path, "hello")
	before, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	writeFile(t, path, "HELLO")
	if err := os.Chtimes(path, before.ModTime(), before.ModTime()); err != nil {
		t.Fatal(err)
	}
	f.wantSource(t, Source{ID: a.ID, Name: "a.txt", Path: path, State: "ok"})
	f.wantUnread(t, a.ID, ErrSourceChanged)
}

func TestALongerFileIsChangedAndADeletedOneMoved(t *testing.T) {
	f := newFixture(t)
	path := filepath.Join(userDir(t), "a.txt")
	a := f.linked(t, path, "hello")

	writeFile(t, path, "hello again")
	f.wantSource(t, Source{ID: a.ID, Name: "a.txt", Path: path, State: "changed"})
	f.wantUnread(t, a.ID, ErrSourceChanged)

	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	f.wantSource(t, Source{ID: a.ID, Name: "a.txt", Path: path, State: "moved"})
	f.wantUnread(t, a.ID, ErrSourceMissing)
}

func TestAJunctionPutInThePathLaterIsMoved(t *testing.T) {
	f := newFixture(t)
	dir := userDir(t)
	docs, other := filepath.Join(dir, "docs"), filepath.Join(dir, "other")
	if err := os.Mkdir(docs, 0o700); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(docs, "a.txt")
	a := f.linked(t, path, "hello")
	if err := os.Rename(docs, other); err != nil {
		t.Fatal(err)
	}
	if out, err := exec.Command("cmd", "/c", "mklink", "/J", docs, other).CombinedOutput(); err != nil {
		t.Fatalf("mklink: %v %s", err, out)
	}
	f.wantSource(t, Source{ID: a.ID, Name: "a.txt", Path: path, State: "moved"})
	f.wantUnread(t, a.ID, ErrSourceMissing)
}

func TestOpenSourceAnswersTheFileAsItIsNow(t *testing.T) {
	f := newFixture(t)
	path := writeFile(t, filepath.Join(userDir(t), "Notes.md"), "first")
	open := func(path string) Source {
		t.Helper()
		src, err := f.svc.OpenSource(ctx, path)
		if err != nil {
			t.Fatal(err)
		}
		return src
	}
	src := open(path)
	if want := (Source{ID: src.ID, Name: "Notes.md", Path: path, State: "ok"}); src != want || src.ID == "" {
		t.Fatalf("open = %+v, want %+v", src, want)
	}
	if again := open(strings.ToUpper(path)); again != src {
		t.Fatalf("again = %+v, want %+v", again, src)
	}
	f.wantContent(t, src.ID, "text/plain; charset=utf-8", "first")

	writeFile(t, path, "edited since")
	f.wantSource(t, src)
	f.wantContent(t, src.ID, "text/plain; charset=utf-8", "edited since")
	if got, err := f.svc.VerifiedSource(ctx, src.ID); err != nil || got != path {
		t.Fatalf("verified = %q, %v", got, err)
	}

	word := open(writeFile(t, filepath.Join(userDir(t), "a.docx"), string(docx(t, para("", run("Hello Word"))))))
	f.wantContent(t, word.ID, "text/plain; charset=utf-8", "Hello Word")

	book := xlsx(t, testSheet{name: "Sales", rows: `<row>` + inline("A1", "Hello Excel") + `</row>`})
	excel := open(writeFile(t, filepath.Join(userDir(t), "a.xlsx"), string(book)))
	f.wantContent(t, excel.ID, "text/plain; charset=utf-8", "## Sales\nHello Excel")

	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	src.State = "moved"
	f.wantSource(t, src)
	f.wantUnread(t, src.ID, ErrSourceMissing)
}

func TestOpenSourceRefuses(t *testing.T) {
	f := newFixture(t)
	dir := userDir(t)
	large := writeFile(t, filepath.Join(dir, "large.txt"), "")
	if err := os.Truncate(large, 20<<20+1); err != nil {
		t.Fatal(err)
	}
	for name, c := range map[string]struct {
		path string
		want error
	}{
		"a program":       {writeFile(t, filepath.Join(dir, "a.exe"), "MZ"), ErrType},
		"an image":        {writeFile(t, filepath.Join(dir, "a.png"), "png"), ErrType},
		"over 20 MB":      {large, ErrSourceTooLarge},
		"a missing file":  {filepath.Join(dir, "none.txt"), ErrSourceMissing},
		"a network path":  {`\\server\x.pdf`, ErrSourceMissing},
		"a relative path": {`x.txt`, ErrSourceMissing},
	} {
		t.Run(name, func(t *testing.T) {
			if src, err := f.svc.OpenSource(ctx, c.path); !errors.Is(err, c.want) || src != (Source{}) {
				t.Fatalf("open = %+v, %v, want %v", src, err, c.want)
			}
		})
	}
}

func TestANewServiceDoesNotKnowAnOpenedFile(t *testing.T) {
	f := newFixture(t)
	src, err := f.svc.OpenSource(ctx, writeFile(t, filepath.Join(userDir(t), "a.txt"), "hello"))
	if err != nil {
		t.Fatal(err)
	}
	f.svc = New(Config{Dir: f.dir, Store: f.store})
	if _, err := f.svc.Source(ctx, src.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("source = %v", err)
	}
	f.wantUnread(t, src.ID, ErrNotFound)
}

func TestCopyToChatCopiesTheSource(t *testing.T) {
	f := newFixture(t)
	from, to := f.newChat(t), f.newChat(t)
	path := filepath.Join(userDir(t), "a.txt")
	a := f.linked(t, path, "hello")
	if err := f.svc.Claim(ctx, from, []string{a.ID}); err != nil {
		t.Fatal(err)
	}
	unlinked := f.put(t, Upload{Name: "b.txt", Data: []byte("hi"), ChatID: from})
	ids, err := f.svc.CopyToChat(ctx, []string{a.ID, unlinked.ID}, to)
	if err != nil {
		t.Fatal(err)
	}
	want := Source{ID: ids[a.ID], Name: "a.txt", Path: path, State: "ok"}
	f.wantSource(t, want)
	f.wantSource(t, Source{ID: ids[unlinked.ID], Name: "b.txt", State: "moved"})

	if err := f.svc.DeleteChat(ctx, from); err != nil {
		t.Fatal(err)
	}
	f.wantSource(t, want)
	f.wantContent(t, want.ID, "text/plain; charset=utf-8", "hello")
}

// types.json is what the window and main read the attachable types from.
func TestTypesFileListsTheAttachableTypes(t *testing.T) {
	data, err := os.ReadFile("testdata/types.json")
	if err != nil {
		t.Fatal(err)
	}
	var types struct{ Attachable, Names []string }
	if err := json.Unmarshal(data, &types); err != nil {
		t.Fatal(err)
	}
	extensions := append(slices.Collect(maps.Keys(textExtensions)), "pdf")
	extensions = append(extensions, slices.Collect(maps.Keys(documentTypes))...)
	slices.Sort(extensions)
	if !slices.Equal(types.Attachable, extensions) {
		t.Errorf("attachable = %v, want %v", types.Attachable, extensions)
	}
	if names := slices.Sorted(maps.Keys(textNames)); !slices.Equal(types.Names, names) {
		t.Errorf("names = %v, want %v", types.Names, names)
	}
	for _, ext := range types.Attachable {
		if !Attachable("File." + strings.ToUpper(ext)) {
			t.Errorf("%s isn't attachable", ext)
		}
	}
	for _, name := range types.Names {
		if !Attachable(name) {
			t.Errorf("%s isn't attachable", name)
		}
	}
	for _, name := range []string{"a.png", "png", "a.exe", "a.xlsm", "report.pdf.exe"} {
		if Attachable(name) {
			t.Errorf("%s is attachable", name)
		}
	}
}

package attachments

import (
	"errors"
	"maps"
	"testing"
)

const xhtml = "application/xhtml+xml"

func page(body string) string {
	return `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml">` +
		`<head><title/></head><body>` + body + `</body></html>`
}

// book is an EPUB with the package file in OEBPS/, and these manifest items and spine.
func book(manifest, spine string, files map[string]string) map[string]string {
	all := map[string]string{
		"META-INF/container.xml": `<container><rootfiles><rootfile full-path="OEBPS/book.opf"/></rootfiles></container>`,
		"OEBPS/book.opf":         `<package><manifest>` + manifest + `</manifest><spine>` + spine + `</spine></package>`,
	}
	maps.Copy(all, files)
	return all
}

func item(id, href, mediaType string) string {
	return `<item id="` + id + `" href="` + href + `" media-type="` + mediaType + `"/>`
}

func itemref(id string) string { return `<itemref idref="` + id + `"/>` }

func wantBook(t *testing.T, want string, files map[string]string) {
	t.Helper()
	got, err := Extract("novel.EPUB", zipOf(t, files), "")
	if want := (Extracted{Kind: "text", Mime: mimeEpub, Text: want}); err != nil || got != want {
		t.Fatalf("Extract = %+v, %v; want %+v", got, err, want)
	}
}

func TestExtractBookInTheSpinesOrder(t *testing.T) {
	wantBook(t, "first\n\nsecond", book(
		item("b", "a.xhtml", xhtml)+item("a", "b.xhtml", "text/html"),
		itemref("a")+`<itemref idref="b" linear="no"/>`,
		map[string]string{"OEBPS/a.xhtml": page("<p>second</p>"), "OEBPS/b.xhtml": page("<p>first</p>")}))
}

func TestExtractBookFindsItsChapters(t *testing.T) {
	wantBook(t, "found\n\nabove", book(
		item("a", "chapter%201.xhtml#start", xhtml)+item("b", "../above.xhtml", xhtml),
		itemref("a")+itemref("b"),
		map[string]string{"OEBPS/chapter 1.xhtml": page("<p>found</p>"), "above.xhtml": page("<p>above</p>")}))
}

func TestExtractBookSkipsWhatItCannotRead(t *testing.T) {
	wantBook(t, "text", book(
		item("img", "cover.jpg", "image/jpeg")+item("gone", "gone.xhtml", xhtml)+item("a", "a.xhtml", xhtml)+
			item("blank", "blank.xhtml", xhtml),
		itemref("img")+itemref("gone")+itemref("unknown")+itemref("blank")+itemref("a"),
		map[string]string{"OEBPS/cover.jpg": "<p>not a page</p>", "OEBPS/a.xhtml": page("<p>text</p>"),
			"OEBPS/blank.xhtml": page("")}))
}

func TestExtractBookEncryption(t *testing.T) {
	protected := func(uri string) map[string]string {
		return book(item("a", "chapter%201.xhtml", xhtml), itemref("a"), map[string]string{
			"OEBPS/chapter 1.xhtml": page("<p>text</p>"),
			"META-INF/encryption.xml": `<encryption><EncryptedData><CipherData><CipherReference URI="` + uri +
				`"/></CipherData></EncryptedData></encryption>`,
		})
	}
	t.Run("a chapter", func(t *testing.T) {
		_, err := Extract("novel.epub", zipOf(t, protected("OEBPS/chapter%201.xhtml")), "")
		if !errors.Is(err, ErrUnreadable) {
			t.Fatalf("err = %v", err)
		}
	})
	t.Run("a font", func(t *testing.T) {
		wantBook(t, "text", protected("OEBPS/fonts/serif.otf"))
	})
}

func TestExtractBookRefuses(t *testing.T) {
	noContainer := book("", "", nil)
	delete(noContainer, "META-INF/container.xml")
	noPackage := book("", "", nil)
	delete(noPackage, "OEBPS/book.opf")
	for name, tc := range map[string]struct {
		files map[string]string
		want  error
	}{
		"no container":    {noContainer, ErrUnreadable},
		"no package file": {noPackage, ErrUnreadable},
		"no text": {book(item("a", "a.xhtml", xhtml), itemref("a"),
			map[string]string{"OEBPS/a.xhtml": page("")}), ErrEmpty},
	} {
		t.Run(name, func(t *testing.T) {
			if _, err := Extract("novel.epub", zipOf(t, tc.files), ""); !errors.Is(err, tc.want) {
				t.Fatalf("err = %v, want %v", err, tc.want)
			}
		})
	}
}

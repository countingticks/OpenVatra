package attachments

import (
	"errors"
	"fmt"
	"strings"
	"testing"
)

type testSlide struct{ shapes, notes string }

// presentationFiles are the parts of a presentation. The slides' files are numbered from the last one to the first.
func presentationFiles(slides ...testSlide) map[string]string {
	const ns = `xmlns:r="` + relsNS + `" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"`
	var list, rels strings.Builder
	files := map[string]string{}
	for i, s := range slides {
		n := len(slides) - i
		fmt.Fprintf(&list, `<p:sldId id="%d" r:id="rId%d"/>`, 256+i, n)
		fmt.Fprintf(&rels, `<Relationship Id="rId%d" Type="%s/slide" Target="slides/slide%d.xml"/>`, n, relsNS, n)
		files[fmt.Sprintf("ppt/slides/slide%d.xml", n)] = `<p:sld ` + ns + `><p:cSld><p:spTree>` + s.shapes +
			`</p:spTree></p:cSld></p:sld>`
		if s.notes != "" {
			files[fmt.Sprintf("ppt/slides/_rels/slide%d.xml.rels", n)] = fmt.Sprintf(`<Relationships><Relationship `+
				`Id="rId1" Type="%s/notesSlide" Target="../notesSlides/notesSlide%d.xml"/></Relationships>`, relsNS, n)
			files[fmt.Sprintf("ppt/notesSlides/notesSlide%d.xml", n)] = `<p:notes><p:cSld><p:spTree>` + s.notes +
				`</p:spTree></p:cSld></p:notes>`
		}
	}
	files["ppt/presentation.xml"] = `<p:presentation ` + ns + `><p:sldIdLst>` + list.String() +
		`</p:sldIdLst></p:presentation>`
	files["ppt/_rels/presentation.xml.rels"] = `<Relationships>` + rels.String() + `</Relationships>`
	return files
}

// shape is a text box; placeholder "" is no placeholder.
func shape(placeholder string, paragraphs ...string) string {
	ph := ""
	if placeholder != "" {
		ph = `<p:ph type="` + placeholder + `"/>`
	}
	return `<p:sp><p:nvSpPr><p:nvPr>` + ph + `</p:nvPr></p:nvSpPr><p:txBody>` + strings.Join(paragraphs, "") +
		`</p:txBody></p:sp>`
}

func line(text string) string { return `<a:p><a:r><a:t>` + text + `</a:t></a:r></a:p>` }

func wantSlides(t *testing.T, want string, slides ...testSlide) {
	t.Helper()
	got, err := Extract("slides.PPTX", zipOf(t, presentationFiles(slides...)), "")
	if want := (Extracted{Kind: "text", Mime: mimePptx, Text: want}); err != nil || got != want {
		t.Fatalf("Extract = %+v, %v; want %+v", got, err, want)
	}
}

func TestExtractSlidesInTheShowsOrder(t *testing.T) {
	wantSlides(t, "## Slide 1\nfirst\n\n## Slide 2\nsecond",
		testSlide{shapes: shape("", line("first"))}, testSlide{shapes: shape("", line("second"))})
}

func TestExtractSlidesWithSections(t *testing.T) {
	files := presentationFiles(testSlide{shapes: shape("", line("first"))}, testSlide{shapes: shape("", line("second"))})
	files["ppt/presentation.xml"] = strings.Replace(files["ppt/presentation.xml"], `</p:sldIdLst>`,
		`</p:sldIdLst><p:extLst><p:ext><p14:sectionLst><p14:section name="A"><p14:sldIdLst>`+
			`<p14:sldId id="256"/><p14:sldId id="257"/></p14:sldIdLst></p14:section></p14:sectionLst></p:ext></p:extLst>`, 1)
	got, err := Extract("slides.pptx", zipOf(t, files), "")
	if want := "## Slide 1\nfirst\n\n## Slide 2\nsecond"; err != nil || got.Text != want {
		t.Fatalf("Extract = %q, %v; want %q", got.Text, err, want)
	}
}

func TestExtractSlideTitleGroupAndTable(t *testing.T) {
	cell := func(paragraphs ...string) string {
		return `<a:tc><a:txBody>` + strings.Join(paragraphs, "") + `</a:txBody></a:tc>`
	}
	table := `<p:graphicFrame><a:graphic><a:graphicData><a:tbl>` +
		`<a:tr>` + cell(line("a"), line("more")) + cell(line("b")) + `</a:tr>` +
		`<a:tr>` + cell(line("c")) + cell(`<a:p/>`) + `</a:tr>` +
		`</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`
	wantSlides(t, "## Slide 1\nTitle\nin a group\nalso grouped\na more\tb\nc\t\nafter",
		testSlide{shapes: shape("title", line("Title")) +
			`<p:grpSp>` + shape("", line("in a group"), `<a:p/>`) + `<p:grpSp>` + shape("body", line("also grouped")) +
			`</p:grpSp></p:grpSp>` + table + shape("", line("after"))})
}

func TestExtractSlideBreak(t *testing.T) {
	wantSlides(t, "## Slide 1\none two",
		testSlide{shapes: shape("", `<a:p><a:r><a:t>one</a:t></a:r><a:br/><a:r><a:t>two</a:t></a:r></a:p>`)})
}

func TestExtractSlideLeavesOutNumberDateAndFooter(t *testing.T) {
	wantSlides(t, "## Slide 1\ntext",
		testSlide{shapes: shape("sldNum", line("7")) + shape("dt", line("today")) + shape("ftr", line("footer")) +
			shape("", line("text"))})
}

func TestExtractSlideNotes(t *testing.T) {
	wantSlides(t, "## Slide 1\nshown\nNotes:\nsaid\nalso said\n\n## Slide 2\nNotes:\nonly notes",
		testSlide{shapes: shape("", line("shown")),
			notes: shape("sldImg") + shape("body", line("said"), line("also said")) + shape("sldNum", line("1"))},
		testSlide{notes: shape("body", line("only notes"))})
}

func TestExtractSlidesKeepTheirNumbers(t *testing.T) {
	wantSlides(t, "## Slide 1\none\n\n## Slide 3\nthree",
		testSlide{shapes: shape("", line("one"))}, testSlide{shapes: shape("sldNum", line("2"))},
		testSlide{shapes: shape("", line("three"))})
}

func TestExtractSlideAlternateContentOnce(t *testing.T) {
	wantSlides(t, "## Slide 1\nnew form\nafter",
		testSlide{shapes: `<mc:AlternateContent><mc:Choice Requires="a14">` + shape("", line("new form")) +
			`</mc:Choice><mc:Fallback>` + shape("", line("old form")) + `</mc:Fallback></mc:AlternateContent>` +
			shape("", line("after"))})
}

func TestExtractSlidesRefuses(t *testing.T) {
	for name, tc := range map[string]struct {
		files map[string]string
		want  error
	}{
		"no presentation": {map[string]string{"ppt/other.xml": "<a/>"}, ErrUnreadable},
		"no text at all":  {presentationFiles(testSlide{}, testSlide{shapes: shape("ftr", line("x"))}), ErrEmpty},
	} {
		t.Run(name, func(t *testing.T) {
			if _, err := Extract("slides.pptx", zipOf(t, tc.files), ""); !errors.Is(err, tc.want) {
				t.Fatalf("err = %v, want %v", err, tc.want)
			}
		})
	}
}

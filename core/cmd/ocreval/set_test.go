package main

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// makeSet is a set folder with these files; drawings and scans are a few bytes, as they aren't opened.
func makeSet(t *testing.T, files map[string]string) string {
	t.Helper()
	dir := t.TempDir()
	for name, content := range files {
		file := filepath.Join(dir, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(file), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(file, []byte(content), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	return dir
}

func load(t *testing.T, files map[string]string) []page {
	t.Helper()
	pages, err := loadSet(makeSet(t, files))
	if err != nil {
		t.Fatal(err)
	}
	return pages
}

func TestLoadSetReadsSetJSON(t *testing.T) {
	pages := load(t, map[string]string{
		"set.json": `[
			{"page":"ro01","language":"ron","kind":"book page","note":"old spelling","checked":"two","scored":true},
			{"page":"ja01","language":"jpn","kind":"book page","checked":"two","scored":false},
			{"page":"ro02","language":"ro","kind":"table","checked":"","scored":true}]`,
		"drawn/pages/ro01.jpg": "x", "drawn/pages/ja01.jpg": "x", "drawn/pages/ro02.jpg": "x",
		"pages/ro01.txt": "Un text\r\n", "pages/ja01.txt": "a", "pages/ro02.txt": "a",
	})
	var got []string
	for _, p := range pages {
		got = append(got, strings.Join([]string{p.name, p.document, p.language, p.kind, p.note, p.truth, p.problem}, "|"))
	}
	want := []string{
		"pages/ja01|pages/ja01|jpn|book page|||not scored",
		"pages/ro01|pages/ro01|ron|book page|old spelling|Un text\n|",
		"pages/ro02|pages/ro02|ron|table|||text not checked",
	}
	if !slices.Equal(got, want) {
		t.Errorf("got %q, want %q", got, want)
	}
}

func TestLoadSetListsTheDrawnScans(t *testing.T) {
	pages := load(t, map[string]string{
		"scans/ro/a.pdf":          "x",
		"drawn/scans/ro/a-10.jpg": "x", "drawn/scans/ro/a-2.jpg": "x",
		"drawn/scans/ron/table/invoice.jpg": "x",
		"drawn/scans/en/photo/img-1.jpg":    "x",
		"drawn/scans/en/note.jpg":           "x",
		"scans/ro/a-2.txt":                  "two",
	})
	var got []string
	for _, p := range pages {
		got = append(got, strings.Join([]string{p.name, p.document, p.language, p.kind, p.problem}, "|"))
	}
	want := []string{
		"scans/en/note|scans/en/note|eng|plain|no text",
		"scans/en/photo/img-1|scans/en/photo/img-1|eng|photo|no text",
		"scans/ro/a-2|scans/ro/a|ron|plain|",
		"scans/ro/a-10|scans/ro/a|ron|plain|no text",
		"scans/ron/table/invoice|scans/ron/table/invoice|ron|table|no text",
	}
	if !slices.Equal(got, want) {
		t.Errorf("got %q, want %q", got, want)
	}
}

func TestLoadSetCountsOnlyCheckedTexts(t *testing.T) {
	tests := map[string]struct{ text, problem, truth string }{
		"checked":              {"a line\n", "", "a line\n"},
		"a mark and CRLF":      {"\ufeffa line\r\nnext\r\n", "", "a line\nnext\n"},
		"empty":                {" \n\n", "empty text", ""},
		"unchecked":            {"\n\nUNCHECKED - compare\n\ntext", "still UNCHECKED", ""},
		"choices left":         {"one\n[[a|b]]\n\n[[|de]] [[c|d]]", "[[…|…]] left in line 2, 4", ""},
		"brackets are allowed": {"[[see]] a | b", "", "[[see]] a | b"},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			p := load(t, map[string]string{"drawn/scans/ro/a.jpg": "x", "scans/ro/a.txt": tt.text})[0]
			if p.problem != tt.problem || p.truth != tt.truth {
				t.Errorf("problem %q truth %q, want %q and %q", p.problem, p.truth, tt.problem, tt.truth)
			}
		})
	}
	t.Run("missing", func(t *testing.T) {
		if p := load(t, map[string]string{"drawn/scans/ro/a.jpg": "x"})[0]; p.problem != "no text" || p.truth != "" {
			t.Errorf("problem %q truth %q", p.problem, p.truth)
		}
	})
}

func TestLoadSetRefuses(t *testing.T) {
	tests := map[string]struct {
		files map[string]string
		names string
	}{
		"an unknown folder":   {map[string]string{"drawn/scans/xx/a.jpg": "x"}, `"xx"`},
		"an unknown language": {map[string]string{"set.json": `[{"page":"p","language":"yy"}]`}, `"yy"`},
		"an entry without its drawing": {
			map[string]string{"set.json": `[{"page":"p","language":"ron"}]`}, "p isn't drawn"},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			if _, err := loadSet(makeSet(t, tt.files)); err == nil || !strings.Contains(err.Error(), tt.names) {
				t.Errorf("err = %v, want it to name %s", err, tt.names)
			}
		})
	}
}

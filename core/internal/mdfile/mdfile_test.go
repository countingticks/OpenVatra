package mdfile

import (
	"errors"
	"slices"
	"testing"
)

// pairs is a file's fields as key, value, key, value…
func pairs(f File) []string {
	out := []string{}
	for _, x := range f.Fields {
		out = append(out, x.Key, x.Value)
	}
	return out
}

func parsed(t *testing.T, data string) File {
	t.Helper()
	f, err := Parse([]byte(data))
	if err != nil {
		t.Fatalf("Parse(%q) = %v", data, err)
	}
	return f
}

func TestParseReadsFieldsAndBody(t *testing.T) {
	cases := map[string]struct {
		data   string
		fields []string
		body   string
	}{
		"no frontmatter":                {data: "Hello\n\nworld\n", body: "Hello\n\nworld"},
		"first line isn't just ---":     {data: "--- x\na: b\n", body: "--- x\na: b"},
		"spaces after ---":              {data: "---  \na: b\n--- \nbody", fields: []string{"a", "b"}, body: "body"},
		"a --- line in the body":        {data: "---\na: b\n---\n\n\none\n---\ntwo  \n\n", fields: []string{"a", "b"}, body: "one\n---\ntwo"},
		"crlf with a byte order mark":   {data: "\ufeff---\r\na: b\r\n---\r\none\r\ntwo\r\n", fields: []string{"a", "b"}, body: "one\ntwo"},
		"comments and empty lines":      {data: "---\n# note\n\na: b\n---\n", fields: []string{"a", "b"}},
		"a key without a value":         {data: "---\na:\nb:   \n---\n", fields: []string{"a", "", "b", ""}},
		"the first colon divides":       {data: "---\ndescription: a: b\n---\n", fields: []string{"description", "a: b"}},
		"a hash in double quotes":       {data: "---\nx: \"a # b\"\n---\n", fields: []string{"x", "a # b"}},
		"a comment after a bare value":  {data: "---\nx: a # b\n---\n", fields: []string{"x", "a"}},
		"only a comment as the value":   {data: "---\nx: # b\n---\n", fields: []string{"x", ""}},
		"a comment after quotes":        {data: "---\nx: 'a' # why\ny: \"b\"   # why\n---\n", fields: []string{"x", "a", "y", "b"}},
		"two single quotes are one":     {data: "---\nx: 'it''s'\n---\n", fields: []string{"x", "it's"}},
		"escapes in double quotes":      {data: "---\nx: \"a\\n\\\"b\\\"\"\n---\n", fields: []string{"x", "a\n\"b\""}},
		"lists and the like stay text":  {data: "---\na: [a, b]\nb: true\nc: 3\n---\n", fields: []string{"a", "[a, b]", "b", "true", "c", "3"}},
		"keys with digits and dashes":   {data: "---\nA-1_b: x\n---\n", fields: []string{"A-1_b", "x"}},
		"block sign with text after it": {data: "---\na: |x\n---\n", fields: []string{"a", "|x"}},
		"empty file":                    {data: ""},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			f := parsed(t, tc.data)
			if got := pairs(f); !slices.Equal(got, tc.fields) || f.Body != tc.body {
				t.Errorf("fields = %q, body = %q, want %q, %q", got, f.Body, tc.fields, tc.body)
			}
		})
	}
}

func TestParseSaysWhichLineItCantRead(t *testing.T) {
	const (
		notText = "The file isn't UTF-8 text."
		noClose = "The frontmatter that starts here has no closing ---."
	)
	cases := map[string]struct {
		data    string
		line    int
		message string
	}{
		"not UTF-8":                   {"a\xff", 1, notText},
		"a NUL":                       {"a\x00b", 1, notText},
		"no closing line":             {"---\na: b\n", 1, noClose},
		"only the opening line":       {"---", 1, noClose},
		"below a comment and a blank": {"---\n# c\n\nnope\n---\n", 4, notAField},
		"no space after the colon":    {"---\na:b\n---\n", 2, notAField},
		"a key that starts badly":     {"---\n1a: b\n---\n", 2, notAField},
		"an indented line":            {"---\na:\n  b: c\n---\n", 3, notSimple},
		"a tab":                       {"---\n\tb: c\n---\n", 2, notSimple},
		"a list item":                 {"---\na:\n- b\n---\n", 3, notSimple},
		"a literal block":             {"---\na: |\n---\n", 2, notSimple},
		"a folded block":              {"---\na: >\n---\n", 2, notSimple},
		"a key twice":                 {"---\na: 1\nb: 2\na: 3\n---\n", 4, `"a" is there twice.`},
		"no end of a double quote":    {"---\na: \"b\n---\n", 2, noEnd},
		"text after a double quote":   {"---\na: \"b\" c\n---\n", 2, noEnd},
		"a # right after a quote":     {"---\na: 'b'#c\n---\n", 2, noEnd},
		"no end of a single quote":    {"---\na: 'b''\n---\n", 2, noEnd},
		"text after a single quote":   {"---\na: 'b' c\n---\n", 2, noEnd},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			_, err := Parse([]byte(tc.data))
			var e *Error
			if !errors.As(err, &e) || e.Line != tc.line || e.Message != tc.message {
				t.Errorf("Parse(%q) = %v, want line %d: %s", tc.data, err, tc.line, tc.message)
			}
		})
	}
}

func TestFormatWritesTheFile(t *testing.T) {
	set := func(body string, keyValues ...string) File {
		f := File{Body: body}
		for i := 0; i < len(keyValues); i += 2 {
			f.Set(keyValues[i], keyValues[i+1])
		}
		return f
	}
	cases := map[string]struct {
		file File
		want string
	}{
		"no fields":                 {set("text"), "text\n"},
		"fields and body":           {set("text", "a", "b", "c", "<d> & e"), "---\na: b\nc: <d> & e\n---\ntext\n"},
		"fields without a body":     {set("", "a", "b"), "---\na: b\n---\n"},
		"a quoted value":            {set("x", "a", "<b>: c"), "---\na: \"<b>: c\"\n---\nx\n"},
		"a body that looks like it": {set("---\nx"), "---\n---\n---\nx\n"},
		"nothing":                   {File{}, "\n"},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			if got := string(tc.file.Format()); got != tc.want {
				t.Errorf("Format() = %q, want %q", got, tc.want)
			}
		})
	}
}

func TestSetValuesComeBack(t *testing.T) {
	values := []string{"", "plain", "a, b", "true", "a: b", "a # b", "ends:", " lead", "trail ", "\ttab", "a\nb", "a\r\nb",
		`say "hi"`, `back\slash`, "<a & b>", "rezumă", "a\u2028b"}
	for _, c := range "!&*-?|>@`\"'%{}[],#:" {
		values = append(values, string(c), string(c)+"x")
	}
	for _, v := range values {
		f := File{Body: "body"}
		f.Set("k", v)
		out := f.Format()
		back := parsed(t, string(out))
		if got, ok := back.Get("k"); !ok || got != v || back.Body != "body" {
			t.Errorf("Set(%q) wrote %q and read back %q", v, out, got)
		}
	}
}

func TestAFieldNobodySetIsWrittenAsItWas(t *testing.T) {
	const kept = "allowed-tools: Bash(git add:*)\nargument-hint: [file]\nquoted: 'it''s'\nbare: a   # why\n"
	f := parsed(t, "---\n"+kept+"other: 1\ngone: 2\n---\nbody\n")
	f.Set("other", "3")
	f.Set("new", "4")
	f.Drop("gone")
	want := "---\n" + kept + "other: 3\nnew: 4\n---\nbody\n"
	if got := string(f.Format()); got != want {
		t.Errorf("Format() = %q, want %q", got, want)
	}
	if v, ok := f.Get("gone"); ok {
		t.Errorf("Get(gone) = %q after Drop", v)
	}
}

func FuzzParse(f *testing.F) {
	for _, seed := range []string{"", "text", "---\na: b\n---\nbody", "---\n# c\n---\n---\nx", "\ufeff\ufeff---\r\r\n---\r\n",
		"---\nx: \"a\"\ny: 'b'\n---\n\n\n  c\n", "\n---\nz"} {
		f.Add([]byte(seed))
	}
	f.Fuzz(func(t *testing.T, data []byte) {
		first, err := Parse(data)
		if err != nil {
			return
		}
		out := first.Format()
		second, err := Parse(out)
		if err != nil {
			t.Fatalf("Parse(%q) after Format of %q = %v", out, data, err)
		}
		if !slices.Equal(pairs(first), pairs(second)) || first.Body != second.Body {
			t.Fatalf("%q: fields %q body %q, after Format %q body %q", data, pairs(first), first.Body, pairs(second),
				second.Body)
		}
	})
}

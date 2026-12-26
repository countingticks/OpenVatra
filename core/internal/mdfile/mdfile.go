// Package mdfile reads and writes a Markdown file whose frontmatter is flat "key: value" lines.
package mdfile

import (
	"bytes"
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"
)

// Field is one "key: value" line of the frontmatter.
type Field struct {
	Key, Value string
	line       string // the line as read, so a field nobody Set is written back as it was; "" = Set
}

// File is a Markdown file taken apart.
type File struct {
	Fields []Field // in the file's order
	Body   string
}

// Get is the value of the field called key.
func (f File) Get(key string) (value string, ok bool) {
	if i := f.index(key); i >= 0 {
		return f.Fields[i].Value, true
	}
	return "", false
}

// Set replaces the value of key where it stands, or appends the field.
func (f *File) Set(key, value string) {
	if i := f.index(key); i >= 0 {
		f.Fields[i] = Field{Key: key, Value: value}
		return
	}
	f.Fields = append(f.Fields, Field{Key: key, Value: value})
}

// Drop removes the field called key.
func (f *File) Drop(key string) {
	f.Fields = slices.DeleteFunc(f.Fields, func(x Field) bool { return x.Key == key })
}

func (f File) index(key string) int {
	return slices.IndexFunc(f.Fields, func(x Field) bool { return x.Key == key })
}

// Error is a line Parse can't read; Line counts from 1 in the whole file.
type Error struct {
	Line    int
	Message string
}

func (e *Error) Error() string { return fmt.Sprintf("line %d: %s", e.Line, e.Message) }

const (
	bom   = "\ufeff"
	fence = "---"

	notSimple = `Only simple "key: value" lines can be read here.`
	notAField = `This line isn't "key: value".`
	noEnd     = "This quoted text has no end."
)

// Parse reads a file's bytes.
func Parse(data []byte) (File, error) {
	if !utf8.Valid(data) || bytes.IndexByte(data, 0) >= 0 {
		return File{}, &Error{1, "The file isn't UTF-8 text."}
	}
	// Every mark and every CR before a line's end goes, not just one, so that writing and reading again changes nothing.
	text := string(data)
	for strings.HasPrefix(text, bom) {
		text = text[len(bom):]
	}
	lines := strings.Split(text, "\n")
	for i := range lines[:len(lines)-1] {
		lines[i] = strings.TrimRight(lines[i], "\r")
	}
	text = strings.Join(lines, "\n")

	first, rest, _ := strings.Cut(text, "\n")
	if !isFence(first) {
		return File{Body: trimEnd(text)}, nil
	}
	lines = strings.Split(rest, "\n")
	end := slices.IndexFunc(lines, isFence)
	if end < 0 {
		return File{}, &Error{1, "The frontmatter that starts here has no closing ---."}
	}
	f := File{Body: body(strings.Join(lines[end+1:], "\n"))}
	for i, line := range lines[:end] {
		if strings.TrimSpace(line) == "" || strings.HasPrefix(line, "#") {
			continue
		}
		field, message := parseLine(line)
		if message == "" && f.index(field.Key) >= 0 {
			message = fmt.Sprintf("%q is there twice.", field.Key)
		}
		if message != "" {
			return File{}, &Error{i + 2, message}
		}
		f.Fields = append(f.Fields, field)
	}
	return f, nil
}

// Format writes the file back.
func (f File) Format() []byte {
	var b strings.Builder
	// A body that would be read as a frontmatter, or lose its first character, needs an empty one before it.
	first, _, _ := strings.Cut(f.Body, "\n")
	if len(f.Fields) > 0 || isFence(first) || strings.HasPrefix(f.Body, bom) {
		b.WriteString(fence + "\n")
		for _, x := range f.Fields {
			if x.line != "" {
				b.WriteString(x.line)
			} else {
				b.WriteString(x.Key + ": " + format(x.Value))
			}
			b.WriteByte('\n')
		}
		b.WriteString(fence + "\n")
		if f.Body == "" {
			return []byte(b.String())
		}
	}
	b.WriteString(f.Body + "\n")
	return []byte(b.String())
}

func isFence(line string) bool { return strings.TrimRight(line, " \t") == fence }

func trimEnd(s string) string { return strings.TrimRightFunc(s, unicode.IsSpace) }

// body is s without empty lines at its start and white space at its end.
func body(s string) string {
	s = trimEnd(s)
	for {
		line, rest, more := strings.Cut(s, "\n")
		if !more || strings.TrimSpace(line) != "" {
			return s
		}
		s = rest
	}
}

// parseLine reads one field, or says why it can't.
func parseLine(line string) (Field, string) {
	if line[0] == ' ' || line[0] == '\t' || strings.HasPrefix(line, "- ") {
		return Field{}, notSimple
	}
	key, rest, found := strings.Cut(line, ":")
	if !found || !isKey(key) || (strings.TrimSpace(rest) != "" && rest[0] != ' ' && rest[0] != '\t') {
		return Field{}, notAField
	}
	value := strings.TrimSpace(rest)
	switch {
	case strings.HasPrefix(value, `"`):
		var ok bool
		if value, ok = doubleQuoted(value); !ok {
			return Field{}, noEnd
		}
	case strings.HasPrefix(value, "'"):
		var ok bool
		if value, ok = singleQuoted(value); !ok {
			return Field{}, noEnd
		}
	default:
		if i := strings.Index(rest, " #"); i >= 0 {
			value = strings.TrimSpace(rest[:i])
		}
		if value == "|" || value == ">" {
			return Field{}, notSimple
		}
	}
	return Field{Key: key, Value: value, line: line}, ""
}

func isKey(s string) bool {
	for i, r := range s {
		letter := r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z'
		if !letter && (i == 0 || r != '_' && r != '-' && (r < '0' || r > '9')) {
			return false
		}
	}
	return s != ""
}

// doubleQuoted reads s as one JSON string, with at most a comment after it.
func doubleQuoted(s string) (string, bool) {
	var out string
	dec := json.NewDecoder(strings.NewReader(s))
	if err := dec.Decode(&out); err != nil {
		return "", false
	}
	return out, isRest(s[dec.InputOffset():])
}

// isRest reports whether s can follow a quoted value: nothing, or a comment.
func isRest(s string) bool {
	return strings.TrimSpace(s) == "" || strings.HasPrefix(s, " ") && strings.HasPrefix(strings.TrimSpace(s), "#")
}

// singleQuoted reads '…', where two quotes are one, with at most a comment after it.
func singleQuoted(s string) (string, bool) {
	var b strings.Builder
	for i := 1; i < len(s); i++ {
		if s[i] == '\'' {
			if i == len(s)-1 || s[i+1] != '\'' {
				return b.String(), isRest(s[i+1:])
			}
			i++
		}
		b.WriteByte(s[i])
	}
	return "", false
}

// format writes a value bare, or in double quotes where bare would read as something else.
func format(value string) string {
	if !needsQuotes(value) {
		return value
	}
	var b strings.Builder
	enc := json.NewEncoder(&b)
	enc.SetEscapeHTML(false)
	_ = enc.Encode(value) // a string can't fail
	return strings.TrimSuffix(b.String(), "\n")
}

func needsQuotes(v string) bool {
	return v == "" ||
		strings.ContainsRune("!&*-?|>@`\"'%{}[],#:", rune(v[0])) ||
		strings.Contains(v, ": ") || strings.Contains(v, " #") || strings.HasSuffix(v, ":") ||
		v != strings.TrimSpace(v) ||
		// A line break or another control character would end or break the line.
		strings.ContainsFunc(v, unicode.IsControl)
}

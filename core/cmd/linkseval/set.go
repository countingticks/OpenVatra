package main

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/countingticks/openvatra/core/internal/rag"
)

// question is one of questions.json. Mixed: it also asks for something the files don't hold.
type question struct {
	ID       string   `json:"id"`
	Files    []string `json:"files"`
	Language string   `json:"language"`
	Question string   `json:"question"`
	Mixed    bool     `json:"mixed"`
}

// answer is a recorded answer, answers/<id>.json.
type answer struct {
	Answer    string `json:"answer"`
	Sentences []mark `json:"sentences"`
}

// mark is a sentence that can be linked and the passages that say it, as "<file>#<ord>": nil = not marked yet, empty =
// none does.
type mark struct {
	Text string   `json:"text"`
	Fits []string `json:"fits"`
}

// vectors is vectors.json.gz: by embedding model, then by the SHA-256 of the text, as base64 of float32s.
type vectors map[string]map[string]string

// set is a loaded folder.
type set struct {
	dir       string
	questions []question
	docs      map[string]rag.Doc
	passages  map[string][]rag.Passage // by file, in file order
	answers   map[string]answer
	vectors   vectors
}

func loadSet(dir string) (*set, error) {
	s := &set{dir: dir, docs: map[string]rag.Doc{}, passages: map[string][]rag.Passage{},
		answers: map[string]answer{}, vectors: vectors{}}
	if err := readJSON(filepath.Join(dir, "questions.json"), &s.questions); err != nil {
		return nil, fmt.Errorf("questions.json: %w", err)
	}
	seen := map[string]bool{}
	for _, q := range s.questions {
		if q.ID == "" || q.ID != filepath.Base(q.ID) || seen[q.ID] {
			return nil, fmt.Errorf("questions.json: %q is no id, or there twice", q.ID)
		}
		seen[q.ID] = true
		if len(q.Files) == 0 || q.Question == "" || q.Language != "en" && q.Language != "ro" {
			return nil, fmt.Errorf("questions.json: %s needs files, a question and the language en or ro", q.ID)
		}
		for _, name := range q.Files {
			if err := s.loadFile(name); err != nil {
				return nil, fmt.Errorf("%s: %w", q.ID, err)
			}
		}
		var a answer
		if err := readJSON(s.answerPath(q.ID), &a); err == nil {
			s.answers[q.ID] = a
		} else if !errors.Is(err, fs.ErrNotExist) {
			return nil, fmt.Errorf("answers/%s.json: %w", q.ID, err)
		}
	}
	if err := s.loadVectors(); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return nil, fmt.Errorf("vectors.json.gz: %w", err)
	}
	return s, nil
}

func (s *set) answerPath(id string) string { return filepath.Join(s.dir, "answers", id+".json") }

func (s *set) vectorsPath() string { return filepath.Join(s.dir, "vectors.json.gz") }

func (s *set) loadFile(name string) error {
	if _, ok := s.docs[name]; ok {
		return nil
	}
	if name != filepath.Base(name) || filepath.Ext(name) != ".txt" {
		return fmt.Errorf("%q is no .txt file of the set", name)
	}
	text, err := os.ReadFile(filepath.Join(s.dir, "files", name))
	if err != nil {
		return err
	}
	d := rag.Doc{ID: name, Name: name, Text: string(text)}
	s.docs[name] = d
	s.passages[name] = rag.Rank([]rag.Doc{d}, "") // without a query: all of them, in file order
	return nil
}

func (s *set) docsOf(q question) []rag.Doc {
	out := make([]rag.Doc, len(q.Files))
	for i, name := range q.Files {
		out[i] = s.docs[name]
	}
	return out
}

// place names a passage the way the marks do.
func place(p rag.Passage) string { return fmt.Sprintf("%s#%d", p.DocID, p.Ord) }

// passage is the one a mark names.
func (s *set) passage(name string) (rag.Passage, bool) {
	file, _, _ := strings.Cut(name, "#")
	for _, p := range s.passages[file] {
		if place(p) == name {
			return p, true
		}
	}
	return rag.Passage{}, false
}

// embedded is the text of a passage that is embedded, as core's index does it.
func embedded(p rag.Passage) string { return p.Heading + "\n" + p.Text }

func hash(text string) string {
	sum := sha256.Sum256([]byte(text))
	return hex.EncodeToString(sum[:])
}

func (s *set) loadVectors() error {
	f, err := os.Open(s.vectorsPath())
	if err != nil {
		return err
	}
	defer f.Close()
	z, err := gzip.NewReader(f)
	if err != nil {
		return err
	}
	return json.NewDecoder(z).Decode(&s.vectors)
}

func (s *set) saveVectors() error {
	var b bytes.Buffer
	z := gzip.NewWriter(&b)
	if err := json.NewEncoder(z).Encode(s.vectors); err != nil {
		return err
	}
	if err := z.Close(); err != nil {
		return err
	}
	return writeFile(s.vectorsPath(), b.Bytes())
}

func (s *set) saveAnswer(id string, a answer) error {
	var b bytes.Buffer
	e := json.NewEncoder(&b)
	e.SetEscapeHTML(false)
	e.SetIndent("", "  ")
	if err := e.Encode(a); err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(s.answerPath(id)), 0o755); err != nil {
		return err
	}
	if err := writeFile(s.answerPath(id), b.Bytes()); err != nil {
		return err
	}
	s.answers[id] = a
	return nil
}

// writeFile replaces path in one step, so an interrupted run leaves no half file.
func writeFile(path string, b []byte) error {
	if err := os.WriteFile(path+".tmp", b, 0o644); err != nil {
		return err
	}
	return os.Rename(path+".tmp", path)
}

func readJSON(path string, v any) error {
	b, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	return json.Unmarshal(b, v)
}

func encode(v []float32) string {
	b := make([]byte, 0, 4*len(v))
	for _, x := range v {
		b = binary.LittleEndian.AppendUint32(b, math.Float32bits(x))
	}
	return base64.StdEncoding.EncodeToString(b)
}

func decode(text string) ([]float32, error) {
	b, err := base64.StdEncoding.DecodeString(text)
	if err != nil {
		return nil, err
	}
	if len(b) == 0 || len(b)%4 != 0 {
		return nil, fmt.Errorf("%d bytes are no vector", len(b))
	}
	out := make([]float32, len(b)/4)
	for i := range out {
		out[i] = math.Float32frombits(binary.LittleEndian.Uint32(b[4*i:]))
	}
	return out, nil
}

// embedModel is the model whose vectors are measured: the one asked for, else the only one.
func (s *set) embedModel(asked string) (string, error) {
	if asked != "" {
		return asked, nil
	}
	names := slices.Sorted(maps.Keys(s.vectors))
	if len(names) != 1 {
		return "", fmt.Errorf("vectors.json.gz has %d embedding models (%s): choose one with --embed-model, or --record",
			len(names), strings.Join(names, ", "))
	}
	return names[0], nil
}

package main

import (
	"bytes"
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const testModel = "embedder"

// aim is a sentence's vector: at the cosine given to the vector of passage n of the set, at 0 to the others.
func aim(n int, cosine float64) []float32 {
	v := make([]float32, 9)
	v[n], v[8] = float32(cosine), float32(math.Sqrt(1-cosine*cosine))
	return v
}

// fixture is a set to write. A file is its passages: each starts with its own heading, so Split keeps them apart.
type fixture struct {
	questions []question
	files     map[string][]string
	passages  map[string]int // by text: the place of its vector's 1
	answers   map[string]answer
	sentences map[string][]float32
}

func (f fixture) write(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	put := func(v any, path ...string) {
		t.Helper()
		b, ok := v.([]byte)
		if !ok {
			var err error
			if b, err = json.Marshal(v); err != nil {
				t.Fatal(err)
			}
		}
		full := filepath.Join(append([]string{dir}, path...)...)
		if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, b, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	put(f.questions, "questions.json")
	for name, texts := range f.files {
		put([]byte(strings.Join(texts, "\n")), "files", name)
	}
	for id, a := range f.answers {
		put(a, "answers", id+".json")
	}
	if f.sentences != nil {
		s := set{dir: dir, vectors: vectors{testModel: {}}}
		for text, n := range f.passages {
			heading, _, _ := strings.Cut(text, "\n")
			s.vectors[testModel][hash(heading+"\n"+text)] = encode(aim(n, 1))
		}
		for text, v := range f.sentences {
			s.vectors[testModel][hash(text)] = encode(v)
		}
		if err := s.saveVectors(); err != nil {
			t.Fatal(err)
		}
	}
	return dir
}

// list is an answer with one sentence per list item.
func list(marks ...mark) answer {
	a := answer{Sentences: marks}
	for _, m := range marks {
		a.Answer += "- " + m.Text + "\n"
	}
	return a
}

const (
	boiler = "The old boiler leaks water."
	pump   = "The new pump hums loudly."
	tank   = "The steel tank holds rain."
	roof   = "The slate roof keeps warm."
	cats   = "Small cats chase grey mice."
)

// measured is a set with 4 links, of which 1 is wrong, whatever the limits: a sentence is its passage or nothing like it.
func measured() fixture {
	return fixture{
		questions: []question{
			{ID: "q-en", Files: []string{"a.txt"}, Language: "en", Question: "What is broken?"},
			{ID: "q-ro", Files: []string{"b.txt"}, Language: "ro", Question: "Ce e bun?", Mixed: true},
		},
		files:    map[string][]string{"a.txt": {"# A\n" + boiler, "# B\n" + pump}, "b.txt": {"# C\n" + tank, "# D\n" + roof}},
		passages: map[string]int{"# A\n" + boiler: 0, "# B\n" + pump: 1, "# C\n" + tank: 2, "# D\n" + roof: 3},
		answers: map[string]answer{
			"q-en": list(mark{boiler, []string{"a.txt#0"}}, mark{pump, []string{"a.txt#1"}}, mark{cats, []string{"a.txt#1"}}),
			"q-ro": list(mark{tank, []string{"b.txt#0"}}, mark{roof, []string{"b.txt#0"}}),
		},
		sentences: map[string][]float32{boiler: aim(0, 1), pump: aim(1, 1), cats: aim(8, 0), tank: aim(2, 1), roof: aim(3, 1)},
	}
}

func eval(t *testing.T, args ...string) (code int, stdout, stderr string) {
	t.Helper()
	var out, errs bytes.Buffer
	code = run(args, &out, &errs)
	return code, out.String(), errs.String()
}

// row is a row of the table under a heading, with single spaces.
func row(t *testing.T, out, heading, name string) string {
	t.Helper()
	_, table, ok := strings.Cut(out, heading)
	if !ok {
		t.Fatalf("no %q in\n%s", heading, out)
	}
	for _, line := range strings.Split(table, "\n") {
		if fields := strings.Join(strings.Fields(line), " "); strings.HasPrefix(fields, name+" ") {
			return strings.TrimPrefix(fields, name+" ")
		}
	}
	t.Fatalf("no row %q under %q in\n%s", name, heading, out)
	return ""
}

func TestMeasure(t *testing.T) {
	code, out, errs := eval(t, "--set", measured().write(t))
	if code != 0 {
		t.Fatalf("exit %d: %s", code, errs)
	}
	for _, heading := range []string{"meaning and keywords, set limits", "keywords alone, set limits"} {
		for name, want := range map[string]string{
			"all":   "4 25.0% (1/4) 60.0% (3/5)",
			"en":    "2 0.0% (0/2) 66.7% (2/3)",
			"ro":    "2 50.0% (1/2) 50.0% (1/2)",
			"mixed": "2 50.0% (1/2) 50.0% (1/2)",
		} {
			if got := row(t, out, heading, name); got != want {
				t.Errorf("%s, %s: got %q, want %q", heading, name, got, want)
			}
		}
	}
	if want := `q-ro: "` + roof + `" got b.txt#1, fits b.txt#0`; strings.Count(out, want) != 2 {
		t.Errorf("the wrong link is not listed for both:\n%s", out)
	}
}

func TestBestLimits(t *testing.T) {
	// File a has a wrong link just under its right ones, file b right ones far lower and nothing wrong. No sentence
	// shares a word with a passage.
	right := []string{"a.txt#0"}
	f := fixture{
		questions: []question{
			{ID: "qa", Files: []string{"a.txt"}, Language: "en", Question: "?"},
			{ID: "qb", Files: []string{"b.txt"}, Language: "en", Question: "?"},
		},
		files:    map[string][]string{"a.txt": {"# A\nalpha", "# B\nbeta"}, "b.txt": {"# C\ngamma"}},
		passages: map[string]int{"# A\nalpha": 0, "# B\nbeta": 1, "# C\ngamma": 2},
		answers: map[string]answer{
			"qa": list(mark{boiler, right}, mark{pump, right}, mark{cats, []string{}}),
			"qb": list(mark{tank, []string{"b.txt#0"}}),
		},
		sentences: map[string][]float32{boiler: aim(0, 0.955), pump: aim(0, 0.965), cats: aim(1, 0.9), tank: aim(2, 0.5)},
	}
	code, out, errs := eval(t, "--set", f.write(t))
	if code != 0 {
		t.Fatalf("exit %d: %s", code, errs)
	}
	const heading = "meaning and keywords, best limits"
	if !strings.Contains(out, heading+" (words 0.00, limit 0.95)") {
		t.Errorf("other limits in\n%s", out)
	}
	if got, want := row(t, out, heading, "all"), "2 0.0% (0/2) 66.7% (2/3)"; got != want {
		t.Errorf("got %q, want %q", got, want)
	}
	// Without a's answers the limit is b's low one, which links a's wrong sentence; without b's it is a's high one.
	if got, want := row(t, out, heading, "limits chosen without the file"), "3 33.3% (1/3) 66.7% (2/3)"; got != want {
		t.Errorf("got %q, want %q", got, want)
	}
}

func TestMeasureRefuses(t *testing.T) {
	for _, c := range []struct {
		name   string
		change func(f *fixture)
		want   string
	}{
		{"a changed sentence", func(f *fixture) { f.answers["q-ro"].Sentences[1].Text = tank }, "q-ro, sentence 2: recorded as"},
		{"an unmarked sentence", func(f *fixture) { f.answers["q-ro"].Sentences[1].Fits = nil }, "q-ro, sentence 2: not marked"},
		{"an unknown ord", func(f *fixture) { f.answers["q-ro"].Sentences[1].Fits[0] = "b.txt#7" }, "q-ro, sentence 2: no passage b.txt#7"},
		{"a missing vector", func(f *fixture) { delete(f.passages, "# D\n"+roof) }, "b.txt#1: no vector"},
	} {
		t.Run(c.name, func(t *testing.T) {
			f := measured()
			c.change(&f)
			code, out, errs := eval(t, "--set", f.write(t))
			if code != 1 || out != "" || !strings.Contains(errs, c.want) {
				t.Fatalf("exit %d, want 1 naming %q: %s", code, c.want, errs)
			}
		})
	}
	t.Run("a bad flag", func(t *testing.T) {
		if code, _, _ := eval(t, "--nothing"); code != 2 {
			t.Fatalf("exit %d, want 2", code)
		}
	})
}

func TestMarkPrintsNoPick(t *testing.T) {
	f := measured()
	f.answers["q-en"].Sentences[1].Fits = nil
	dir := f.write(t)
	_, out, _ := eval(t, "--set", dir, "--mark")
	for _, want := range []string{"What is broken?", "--- a.txt#0\n[# A]\n# A\n" + boiler, "--- a.txt#1\n[# B]\n# B\n" + pump, "\n2. " + pump} {
		if !strings.Contains(out, want) {
			t.Errorf("no %q in\n%s", want, out)
		}
	}
	if strings.Contains(out, "1. "+boiler) || strings.Contains(out, "q-ro") {
		t.Errorf("a marked sentence is in\n%s", out)
	}
	// A pick would need the vectors: without them the output is the same.
	if err := os.Remove(filepath.Join(dir, "vectors.json.gz")); err != nil {
		t.Fatal(err)
	}
	if _, without, _ := eval(t, "--set", dir, "--mark"); without != out {
		t.Errorf("the vectors change the output")
	}
}

func TestParts(t *testing.T) {
	f := measured()
	f.questions[1].Question = tank // so tank says nothing more and is grey as a whole, without its label
	labelled := "Storage: " + tank
	f.answers["q-ro"] = list(append(f.answers["q-ro"].Sentences, mark{labelled, []string{"b.txt#0"}})...)
	f.sentences[labelled] = aim(2, 1)
	dir := f.write(t)
	code, first, errs := eval(t, "--set", dir, "--parts", "5", "--seed", "7")
	if code != 0 {
		t.Fatalf("exit %d: %s", code, errs)
	}
	for name, want := range map[string]string{
		"all": "5 60.0% (3/5) 80.8% (63/78)",
		"en":  "2 100.0% (2/2) 80.8% (42/52)",
		"ro":  "3 33.3% (1/3) 80.8% (21/26)",
	} {
		if got := row(t, first, "grey in those", name); got != want {
			t.Errorf("%s: got %q, want %q", name, got, want)
		}
	}
	for _, want := range []string{
		"(q-en) What is broken?\nThe [[old boiler leaks water]].\n--- " + boiler + "\n",
		"(q-ro) " + tank + "\n[[" + tank + "]]\n--- " + tank + "\n",
		"(q-ro) " + tank + "\nStorage: [[" + tank + "]]\n--- " + tank + "\n",
	} {
		if !strings.Contains(first, want) {
			t.Errorf("no %q in\n%s", want, first)
		}
	}
	if _, again, _ := eval(t, "--set", dir, "--parts", "5", "--seed", "7"); again != first {
		t.Fatalf("the same seed gave\n%s\nthen\n%s", first, again)
	}
}

func TestSample(t *testing.T) {
	f := measured()
	for _, i := range []int{0, 1} {
		f.answers["q-en"].Sentences[i].Fits = []string{}
	}
	dir := f.write(t)
	_, first, _ := eval(t, "--set", dir, "--sample", "4", "--seed", "7")
	if n := strings.Count(first, "\nnone\n"); strings.Count(first, "=== ") != 4 || n != 2 {
		t.Fatalf("want 4 sentences, 2 with none:\n%s", first)
	}
	if _, again, _ := eval(t, "--set", dir, "--sample", "4", "--seed", "7"); again != first {
		t.Fatalf("the same seed gave\n%s\nthen\n%s", first, again)
	}
}

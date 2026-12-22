package rag

import (
	"context"
	"errors"
	"fmt"
	"math"
	"reflect"
	"strings"
	"testing"
)

// meanings makes the fixture's embedder answer each text with the vector of the one key it contains, and fail for a
// text without any.
func (f *indexFixture) meanings(vectors map[string][]float32) {
	f.embed.answer = func(_ context.Context, _ int, texts []string) ([][]float32, error) {
		out := make([][]float32, len(texts))
		for i, text := range texts {
			for key, v := range vectors {
				if strings.Contains(text, key) {
					out[i] = v
				}
			}
			if out[i] == nil {
				return nil, fmt.Errorf("no vector for %.40q", text)
			}
		}
		return out, nil
	}
}

// indexed waits until x has all vectors of doc.
func (f *indexFixture) indexed(t *testing.T, x *Index, doc Doc) {
	t.Helper()
	x.Ensure(doc)
	for {
		e := receive(t, f.events, "progress of "+doc.ID)
		if e.Failed {
			t.Fatalf("indexing %s failed", doc.ID)
		}
		if e.ID == doc.ID && e.Done == e.Total {
			return
		}
	}
}

// at is a vector of length 1 whose cosine with {1, 0} is cos.
func at(cos float64) []float32 { return []float32{float32(cos), float32(math.Sqrt(1 - cos*cos))} }

// ranked is each passage as "<doc id><ord>", with "*" when it matches.
func ranked(ps []Passage) string {
	out := make([]string, len(ps))
	for i, p := range ps {
		out[i] = fmt.Sprintf("%s%d", p.DocID, p.Ord)
		if p.Match {
			out[i] += "*"
		}
	}
	return strings.Join(out, " ")
}

func (f *indexFixture) callCount() int {
	f.embed.mu.Lock()
	defer f.embed.mu.Unlock()
	return len(f.embed.calls)
}

func TestIndexRank(t *testing.T) {
	const query = "boiler serial"
	none := []float32{0, 0} // kept as an empty vector
	for _, c := range []struct {
		name    string
		lines   []string
		vectors map[string][]float32
		want    string
	}{
		{"by meaning alone, before a passage with neither", []string{"garden", "heating unit"},
			map[string][]float32{"garden": none, "heating": at(0.9)}, "a1* a0"},
		{"first in both rankings beats the others in one", []string{"heating unit", "the boiler serial", "a boiler"},
			map[string][]float32{"heating": at(0.8), "the boiler": at(0.9), "a boiler": none}, "a1* a0* a2"},
		{"second in both rankings beats first in one", []string{"heating unit", "a boiler", "the boiler serial"},
			map[string][]float32{"heating": at(0.9), "a boiler": at(0.8), "the boiler": none}, "a1* a0* a2*"},
		{"a cosine under the limit does not match, one at it does", []string{"cellar", "garden"},
			map[string][]float32{"cellar": at(0.44), "garden": at(0.45)}, "a1* a0"},
		{"an empty vector: by keywords only", []string{"cellar", "the boiler serial"},
			map[string][]float32{"cellar": at(0.3), "the boiler": none}, "a0 a1*"},
		{"a vector of another length is ignored", []string{"garden", "cellar"},
			map[string][]float32{"garden": {1, 0, 0}, "cellar": at(0.5)}, "a1* a0"},
	} {
		t.Run(c.name, func(t *testing.T) {
			f := newIndexFixture(t)
			c.vectors["boiler serial?"] = []float32{2, 0}
			f.meanings(c.vectors)
			x := f.start(t, 0)
			a := f.docOf(t, "a", c.lines...)
			f.indexed(t, x, a)
			if got := ranked(x.Rank(ctx, []Doc{a}, query+"?")); got != c.want {
				t.Fatalf("got %q, want %q", got, c.want)
			}
		})
	}

	t.Run("a file without vectors is ranked by keywords next to one with", func(t *testing.T) {
		f := newIndexFixture(t)
		f.meanings(map[string][]float32{"boiler serial?": {1, 0}, "garden": at(0.1), "heating": at(0.9)})
		x := f.start(t, 0)
		a := f.docOf(t, "a", "garden", "heating unit")
		b := f.docOf(t, "b", "roof", "the boiler serial")
		f.indexed(t, x, a)
		// a1 and b1 are first in one ranking each, a0 is second in one and b0 in none.
		if got, want := ranked(x.Rank(ctx, []Doc{a, b}, query+"?")), "a1* b1* a0 b0"; got != want {
			t.Fatalf("got %q, want %q", got, want)
		}
	})
}

func TestIndexRankWithoutMatch(t *testing.T) {
	// Passages 0 to 13 get closer and closer to the query, up to best; none has a word of it.
	rankedUpTo := func(t *testing.T, best float64, extra ...string) string {
		t.Helper()
		f := newIndexFixture(t)
		vectors := map[string][]float32{"boiler serial?": {1, 0}, "the boiler serial": at(0)}
		var lines []string
		for i := range 14 {
			line := fmt.Sprintf("garden %02d", i)
			lines = append(lines, line)
			vectors[line] = at(best - float64(13-i)/100)
		}
		f.meanings(vectors)
		x := f.start(t, 0)
		a := f.docOf(t, "a", append(lines, extra...)...)
		f.indexed(t, x, a)
		return ranked(x.Rank(ctx, []Doc{a}, "boiler serial?"))
	}
	for _, c := range []struct {
		name  string
		best  float64
		extra []string
		want  string
	}{
		{"the best 12 match when the closest is close enough", 0.32, nil,
			"a13* a12* a11* a10* a9* a8* a7* a6* a5* a4* a3* a2* a1 a0"},
		{"none matches when the closest is too far", 0.31, nil, "a13 a12 a11 a10 a9 a8 a7 a6 a5 a4 a3 a2 a1 a0"},
		{"one that matches by itself is the only one", 0.44, []string{"the boiler serial"},
			"a14* a13 a12 a11 a10 a9 a8 a7 a6 a5 a4 a3 a2 a1 a0"},
	} {
		t.Run(c.name, func(t *testing.T) {
			if got := rankedUpTo(t, c.best, c.extra...); got != c.want {
				t.Fatalf("got %q, want %q", got, c.want)
			}
		})
	}
}

func TestIndexRankQueryText(t *testing.T) {
	for model, want := range map[string]string{
		"Qwen3-Embedding-0.6B-Q8_0": "Instruct: Given a question, retrieve the passages of a document that answer it\nQuery: boiler?",
		"bge-m3":                    "boiler?",
	} {
		t.Run(model, func(t *testing.T) {
			f := newIndexFixture(t)
			f.model.Store(model)
			x := f.start(t, 0)
			a := f.doc(t, "a", 1)
			f.indexed(t, x, a)
			x.Rank(ctx, []Doc{a}, "boiler?")
			if n := f.callCount(); n != 2 || len(f.embed.calls[1]) != 1 || f.embed.calls[1][0] != want {
				t.Fatalf("%d calls, the last %q, want %q", n, f.embed.calls[n-1], want)
			}
		})
	}
}

func TestIndexRankFallsBackToKeywords(t *testing.T) {
	for _, c := range []struct {
		name, model, query string
		calls              int // made for the query
	}{
		{"the query can't be embedded", "m1", "boiler serial", 1},
		{"no embedding model", "", "boiler serial", 0},
		{"a query of stop words", "m1", "what is the", 0},
	} {
		t.Run(c.name, func(t *testing.T) {
			f := newIndexFixture(t)
			x := f.start(t, 0)
			docs := []Doc{f.docOf(t, "a", "garden", "the boiler is old", "the boiler has a serial number")}
			f.indexed(t, x, docs[0])
			before := f.callCount()
			f.embed.mu.Lock()
			f.embed.answer = func(context.Context, int, []string) ([][]float32, error) { return nil, errors.New("server gone") }
			f.embed.mu.Unlock()
			f.model.Store(c.model)

			if got, want := x.Rank(ctx, docs, c.query), Rank(docs, c.query); !reflect.DeepEqual(got, want) {
				t.Fatalf("got %q, want %q", ranked(got), ranked(want))
			}
			if got := f.callCount() - before; got != c.calls {
				t.Fatalf("%d calls for the query, want %d", got, c.calls)
			}
		})
	}
}

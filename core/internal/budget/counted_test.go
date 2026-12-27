package budget

import (
	"errors"
	"slices"
	"strings"
	"testing"
	"unicode/utf8"
)

// textsAt is Counts with each text's count.
func textsAt(counts map[string]int) Counts { return Counts{Texts: counts} }

// blockOf is the block of a file as it is counted.
func blockOf(f File) string { return FileBlock(f.Name, f.Text) }

func TestAssembleByCounts(t *testing.T) {
	w := NewWindow(8192) // Room 6,144, Trigger 4,916, Target 3,072
	eight := withImages(msg(1, "user", "look"), "1.png", "2.png", "3.png", "4.png", "5.png", "6.png", "7.png", "8.png")
	images := func(m Message, tokens int) Counts {
		counts := map[string]int{}
		for _, img := range m.Images {
			counts[img.ID] = tokens
		}
		return Counts{Images: counts}
	}
	two := withImages(msg(1, "user", "look"), "1.png", "2.png")

	for _, c := range []struct {
		name    string
		msgs    []Message
		counts  Counts
		verdict Verdict
		err     error
		cutAt   int64
	}{
		{name: "a message estimated over Room is refused", msgs: []Message{msg(1, "user", words(7000))}, verdict: Refuse, err: ErrMessageTooLong},
		{name: "one that counts less is sent", msgs: []Message{msg(1, "user", words(7000))}, counts: textsAt(map[string]int{words(7000): 5000})},
		{name: "one that counts over Room is refused", msgs: []Message{msg(1, "user", words(5000))},
			counts: textsAt(map[string]int{words(5000): 6500}), verdict: Refuse, err: ErrMessageTooLong},

		{name: "a chat estimated under the trigger is sent", msgs: chat(6, 400)},
		{name: "one that counts over it is summarised", msgs: chat(6, 400), counts: textsAt(map[string]int{words(400): 450}), verdict: Compact, cutAt: 7},
		{name: "a chat estimated over the trigger is summarised", msgs: chat(8, 400), verdict: Compact, cutAt: 11},
		{name: "one that counts under it is sent", msgs: chat(8, 400), counts: textsAt(map[string]int{words(400): 250})},

		{name: "three turns fit the target by the estimate", msgs: chat(12, 400), verdict: Compact, cutAt: 19},
		{name: "five turns fit it by their counts", msgs: chat(12, 400), counts: textsAt(map[string]int{words(400): 250}), verdict: Compact, cutAt: 15},

		{name: "eight images are estimated over Room", msgs: []Message{eight}, verdict: Refuse, err: ErrMessageTooLong},
		{name: "eight small images are sent", msgs: []Message{eight}, counts: images(eight, 90)},
		{name: "two large images are refused", msgs: []Message{two}, counts: images(two, 3200), verdict: Refuse, err: ErrMessageTooLong},
	} {
		t.Run(c.name, func(t *testing.T) {
			p := Assemble(Input{Fixed: "S", Vision: true, Messages: c.msgs, Counts: c.counts}, w)
			if p.Verdict != c.verdict || !errors.Is(p.Err, c.err) || p.CutAt != c.cutAt {
				t.Fatalf("verdict %d, err %v, cut at %d of %d tokens; want %d, %v, %d",
					p.Verdict, p.Err, p.CutAt, p.Tokens, c.verdict, c.err, c.cutAt)
			}
		})
	}

	t.Run("only the counts after a known size change it", func(t *testing.T) {
		msgs := []Message{msg(1, "user", "aaaa"), msg(2, "assistant", "bbbb"), msg(3, "user", "cccc")}
		tokens := func(counts map[string]int) int {
			return Assemble(Input{Fixed: "S", Messages: msgs, Known: Known{PromptTokens: 100, Seq: 2}, Counts: textsAt(counts)}, w).Tokens
		}
		for _, c := range []struct {
			counts map[string]int
			want   int
		}{{nil, 120}, {map[string]int{"aaaa": 50, "S": 70}, 120}, {map[string]int{"cccc": 50}, 168}} {
			if got := tokens(c.counts); got != c.want {
				t.Errorf("counted %v: %d tokens, want %d", c.counts, got, c.want)
			}
		}
	})

	t.Run("with everything counted the parts add up, and Measure gives what it gives without", func(t *testing.T) {
		in := Input{Fixed: "SYS", Summary: &Summary{Text: "what was said"}, Search: "Web results of the boiler", Vision: true,
			Messages: []Message{withFiles(msg(1, "user", "aaaa"), file("a", 30), file("b", 20)), msg(2, "assistant", "bbbb"),
				withImages(withFiles(msg(3, "user", "cccc"), file("c", 10)), "x.png")}}
		plain := Assemble(in, w)
		all := Counts{Texts: counted(slices.Concat(in.Texts(w), plain.Texts(), plain.MessageTexts())...), Images: map[string]int{"x": 70}}
		in.Counts = all
		p := Assemble(in, w)
		if addUp(p.Parts) != p.Tokens || p.Tokens == plain.Tokens {
			t.Fatalf("%+v don't add up to %d (%d by the estimates)", p.Parts, p.Tokens, plain.Tokens)
		}
		if want := 3 + perMessageTokens; p.Parts.System != want || p.Parts.Search != len(in.Search) {
			t.Fatalf("parts %+v, want %d for the system prompt and %d for the results", p.Parts, want, len(in.Search))
		}
		if got, want := p.Measure(all), plain.Measure(all); got.Tokens != want.Tokens || got.Parts != want.Parts || !slices.Equal(got.Estimated, want.Estimated) {
			t.Fatalf("measured %+v, want %+v", got, want)
		}
	})
}

func TestTheTurnBeforeTheLast(t *testing.T) {
	w := NewWindow(8192) // Room 6,144
	for _, c := range []struct {
		name  string
		in    Input
		cutAt int64 // 0 = sent
	}{
		{"two turns over Room: the first is summarised", Input{Messages: chat(2, 1600)}, 3},
		{"the turn kept is sent with the summary", Input{Messages: chat(2, 1600)[2:], Summary: &Summary{Text: words(500), FirstKeptSeq: 3, Seq: 9}}, 0},
		{"two turns between the trigger and Room are sent", Input{Messages: chat(2, 1300)}, 0},
		{"they are summarised once the server refused them", Input{Messages: chat(2, 1300), Force: true}, 3},
		{"one turn is sent whatever the server said", Input{Messages: chat(1, 1300), Force: true}, 0},
	} {
		t.Run(c.name, func(t *testing.T) {
			c.in.Fixed = "S"
			want := Send
			if c.cutAt != 0 {
				want = Compact
			}
			if p := Assemble(c.in, w); p.Verdict != want || p.CutAt != c.cutAt {
				t.Fatalf("verdict %d cut at %d, want %d at %d", p.Verdict, p.CutAt, want, c.cutAt)
			}
		})
	}
}

func TestSearchRoom(t *testing.T) {
	w := NewWindow(8192)
	in := Input{Fixed: "S", Messages: []Message{msg(1, "user", words(5500))}}
	if got := in.SearchRoom(w); got != 627 { // Room less 9 and 5,508
		t.Errorf("room for the results is %d, want 627", got)
	}
	if got := (Input{Fixed: "S", Messages: []Message{msg(1, "user", "q")}}).SearchRoom(w); got != w.SearchCap {
		t.Errorf("room beside a short message is %d, want SearchCap, %d", got, w.SearchCap)
	}
	if got := (Input{Fixed: "S", Messages: []Message{msg(1, "user", words(7000))}}).SearchRoom(w); got != 0 {
		t.Errorf("room beside a message over Room is %d, want 0", got)
	}
	in.Search = words(900)
	if p := Assemble(in, w); p.Verdict != Send {
		t.Errorf("verdict %d, err %v: the results must not make the message too long", p.Verdict, p.Err)
	}
}

func TestMarkSearchedByCounts(t *testing.T) {
	w := NewWindow(8192) // whole files may take 3,072
	a, b := file("a", 2500), file("b", 1000)
	for _, c := range []struct {
		name   string
		files  []File
		counts map[string]int
		want   string
	}{
		{"a file of 4,000 is searched", []File{file("a", 4000)}, nil, "a"},
		{"it counts 2,500: whole", []File{file("a", 4000)}, map[string]int{blockOf(file("a", 4000)): 2500}, ""},
		{"a file of 2,000 that counts 4,000 is searched", []File{file("a", 2000)}, map[string]int{blockOf(file("a", 2000)): 4000}, "a"},
		{"of two files the one that counts less is taken first", []File{a, b}, map[string]int{blockOf(a): 1000, blockOf(b): 2500}, "b"},
	} {
		t.Run(c.name, func(t *testing.T) {
			in := Input{Fixed: "S", Messages: []Message{withFiles(msg(1, "user", "q"), c.files...)}, Counts: textsAt(c.counts)}
			if got := searchedIDs(MarkSearched(in, w)); got != c.want {
				t.Fatalf("searched %q, want %q", got, c.want)
			}
		})
	}
}

func TestInputTexts(t *testing.T) {
	w := NewWindow(8192)
	failed, retracted := msg(3, "assistant", "broken"), msg(4, "user", "oops")
	failed.Failed, retracted.Retracted = true, true
	small, large, huge := file("small", 100), file("large", 4000), file("huge", 2*w.Room+10)
	in := Input{Fixed: "S", Summary: &Summary{Text: "said"}, Search: "Web results", Messages: []Message{
		withFiles(msg(1, "user", "same"), small, huge), msg(2, "assistant", "answer"), failed, retracted,
		msg(5, "user", "same"), msg(6, "assistant", words(2*w.Room+10)), withFiles(msg(7, "user", "last"), large, small)}}

	t.Run("each text once, and none that isn't sent or can't fit", func(t *testing.T) {
		want := []string{"S", "S" + summaryHeading + "said", "same", blockOf(small), "answer", "last", blockOf(large), "Web results"}
		if got := in.Texts(w); !slices.Equal(got, want) {
			t.Fatalf("texts %.60q, want %.60q", got, want)
		}
	})

	t.Run("the texts that decide the files are nil without a file", func(t *testing.T) {
		if got := (Input{Fixed: "S", Messages: chat(2, 10)}).FileTexts(w); got != nil {
			t.Fatalf("texts %q, want nil", got)
		}
	})

	t.Run("they alone mark the files as all texts do", func(t *testing.T) {
		texts, all := in.FileTexts(w), in.Texts(w)
		// A quarter of the estimate: the large file gets whole.
		count := func(texts []string) Counts {
			counts := map[string]int{}
			for _, text := range texts {
				if !slices.Contains(all, text) {
					t.Fatalf("%.60q is not one of Texts", text)
				}
				counts[text] = EstimateTokens(text) / 4
			}
			return textsAt(counts)
		}
		some, every := in, in
		some.Counts, every.Counts = count(texts), count(all)
		got, want := searchedIDs(MarkSearched(some, w)), searchedIDs(MarkSearched(every, w))
		if before := searchedIDs(MarkSearched(in, w)); got != want || got != "huge" || before != "huge large" {
			t.Fatalf("searched %q, %q with every text counted and %q with none", got, want, before)
		}
	})
}

func TestPiecesByCounts(t *testing.T) {
	w := NewWindow(8192) // a piece takes 3,036

	t.Run("a message that counts twice its estimate is cut to half as much text", func(t *testing.T) {
		m := msg(1, "user", words(5000))
		kept := func(counts Counts) int {
			line := pieceLines(Pieces([]Message{m}, counts, w, 20)[0])
			if !strings.Contains(line, "characters cut") {
				t.Fatal("the message is not cut")
			}
			return utf8.RuneCountInString(line)
		}
		plain, half := kept(Counts{}), kept(textsAt(map[string]int{words(5000): 10_000}))
		if diff := plain - 2*half; diff < -100 || diff > 100 {
			t.Fatalf("%d characters, %d uncounted; want half", half, plain)
		}
	})

	t.Run("lines that count twice their estimate make more pieces", func(t *testing.T) {
		msgs := chat(10, 400)
		plain, twice := len(Pieces(msgs, Counts{}, w, 20)), len(Pieces(msgs, textsAt(map[string]int{words(400): 800}), w, 20))
		if plain != 3 || twice != 7 {
			t.Fatalf("%d pieces, %d uncounted; want 7 and 3", twice, plain)
		}
	})
}

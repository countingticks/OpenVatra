package budget

import (
	"reflect"
	"strings"
	"testing"
)

// file is a file of n tokens by the estimate, a little more with its name and fence.
func file(id string, n int) File {
	return File{ID: id, Name: id + ".txt", Text: words(n)}
}

// searchedIDs is the ids of the files of msgs that are searched, in order.
func searchedIDs(msgs []Message) string {
	var ids []string
	for _, m := range msgs {
		for _, f := range m.Files {
			if f.Searched {
				ids = append(ids, f.ID)
			}
		}
	}
	return strings.Join(ids, " ")
}

func TestMarkSearched(t *testing.T) {
	w := NewWindow(8192) // Room 6,144, so whole files may take 3,072
	retracted := withFiles(msg(3, "user", "gone"), file("new", 2000))
	retracted.Retracted = true
	gone := File{ID: "gone", Name: "gone.txt", Text: words(4000), Gone: true}
	stale := file("stale", 100)
	stale.Searched = true

	for _, c := range []struct {
		name string
		w    Window
		msgs []Message
		want string
	}{
		{"a file under half of the room is whole", w, []Message{withFiles(msg(1, "user", "q"), file("a", 2000))}, ""},
		{"a file over half of the room is searched", w, []Message{withFiles(msg(1, "user", "q"), file("a", 4000))}, "a"},
		{"a larger context has room for the same file", NewWindow(32768), []Message{withFiles(msg(1, "user", "q"), file("a", 4000))}, ""},
		{"the newer message's file is whole, the older one's searched", w, []Message{
			withFiles(msg(1, "user", "q"), file("old", 2000)), msg(2, "assistant", "a"), withFiles(msg(3, "user", "q"), file("new", 2000))}, "old"},
		{"in one message the cheapest file is taken first", w, []Message{
			withFiles(msg(1, "user", "q"), file("large", 2500), file("small", 1000))}, "large"},
		{"an older file that fits is whole after a newer one that doesn't", w, []Message{
			withFiles(msg(1, "user", "q"), file("old", 1000)), msg(2, "assistant", "a"), withFiles(msg(3, "user", "q"), file("new", 4000))}, "new"},
		{"a retracted message's file takes nothing", w, []Message{withFiles(msg(1, "user", "q"), file("old", 2000)), retracted}, ""},
		{"a file that is gone is never searched and takes nothing", w, []Message{
			withFiles(msg(1, "user", "q"), gone, file("a", 2000))}, ""},
		{"a mark already set is computed again", w, []Message{withFiles(msg(1, "user", "q"), stale)}, ""},
	} {
		t.Run(c.name, func(t *testing.T) {
			if got := searchedIDs(MarkSearched(Input{Fixed: "S", Messages: c.msgs}, c.w)); got != c.want {
				t.Fatalf("searched %q, want %q", got, c.want)
			}
		})
	}

	t.Run("a long text leaves less for its file, and the prompt is not refused", func(t *testing.T) {
		in := Input{Fixed: "S", Messages: []Message{withFiles(msg(1, "user", words(5000)), file("a", 1500))}}
		if got := searchedIDs(MarkSearched(in, w)); got != "a" {
			t.Fatalf("searched %q", got)
		}
		if p := Assemble(in, w); p.Verdict != Send {
			t.Fatalf("verdict %d, err %v", p.Verdict, p.Err)
		}
	})

	t.Run("the input is not changed", func(t *testing.T) {
		build := func() []Message { return []Message{withFiles(msg(1, "user", "q"), file("a", 4000), stale)} }
		in := Input{Fixed: "S", Messages: build()}
		MarkSearched(in, w)
		if !reflect.DeepEqual(in.Messages, build()) {
			t.Fatal("in.Messages changed")
		}
	})
}

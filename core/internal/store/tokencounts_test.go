package store

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"maps"
	"testing"
)

var tokenFile = TokenFile{Model: "m1", Bytes: 1000, ModTime: 1_700_000_000_123_456_789}

func countKey(kind byte, text string) CountKey {
	sum := sha256.Sum256([]byte(text))
	return CountKey(append([]byte{kind}, sum[:]...))
}

func wantCounts(t *testing.T, s *Store, chatID string, f TokenFile, keys []CountKey, want map[CountKey]int) {
	t.Helper()
	if got := must(s.TokenCounts(ctx, chatID, f, keys)); !maps.Equal(got, want) {
		t.Fatalf("counts of %s by %+v = %v, want %v", chatID, f, got, want)
	}
}

// countRows is how many counts the table has, of every chat and file.
func countRows(t *testing.T, s *Store) int {
	t.Helper()
	var n int
	if err := s.reader().QueryRow("SELECT count(*) FROM token_counts").Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func TestTokenCountsComeBackByKey(t *testing.T) {
	s := newStore(t)
	chatID, _ := newChat(t, s, "hello")
	other, _ := newChat(t, s, "other")
	text, image, request := countKey(CountText, "a"), countKey(CountImage, "a"), countKey(CountRequest, "a")
	missing := countKey(CountText, "never counted")
	counts := map[CountKey]int{text: 3, image: 268, request: 0}
	must(0, s.PutTokenCounts(ctx, chatID, tokenFile, counts))

	keys := []CountKey{text, missing, image, request}
	wantCounts(t, s, chatID, tokenFile, keys, counts)
	wantCounts(t, s, chatID, tokenFile, []CountKey{image}, map[CountKey]int{image: 268})
	wantCounts(t, s, chatID, tokenFile, []CountKey{missing}, map[CountKey]int{})
	wantCounts(t, s, chatID, tokenFile, nil, map[CountKey]int{})
	wantCounts(t, s, other, tokenFile, keys, map[CountKey]int{})

	must(0, s.PutTokenCounts(ctx, chatID, tokenFile, map[CountKey]int{text: 4}))
	must(0, s.PutTokenCounts(ctx, chatID, tokenFile, nil))
	wantCounts(t, s, chatID, tokenFile, keys, map[CountKey]int{text: 4, image: 268, request: 0})
}

func TestTokenCountsOfManyKeys(t *testing.T) {
	s := newStore(t)
	chatID, _ := newChat(t, s, "hello")
	var keys []CountKey
	counts := map[CountKey]int{}
	for i := range 2000 {
		k := countKey(CountText, fmt.Sprint(i))
		keys = append(keys, k)
		counts[k] = i
	}
	must(0, s.PutTokenCounts(ctx, chatID, tokenFile, counts))
	wantCounts(t, s, chatID, tokenFile, keys, counts)
}

func TestPutTokenCountsKeepsOneFileOfAModel(t *testing.T) {
	for name, changed := range map[string]TokenFile{
		"another size": {Model: "m1", Bytes: 1001, ModTime: tokenFile.ModTime},
		"another time": {Model: "m1", Bytes: 1000, ModTime: tokenFile.ModTime + 1},
	} {
		t.Run(name, func(t *testing.T) {
			s := newStore(t)
			chatID, _ := newChat(t, s, "hello")
			second, _ := newChat(t, s, "second")
			a, b := countKey(CountText, "a"), countKey(CountText, "b")
			model2 := TokenFile{Model: "m2", Bytes: 1000, ModTime: tokenFile.ModTime}
			must(0, s.PutTokenCounts(ctx, chatID, tokenFile, map[CountKey]int{a: 1, b: 2}))
			must(0, s.PutTokenCounts(ctx, chatID, model2, map[CountKey]int{a: 5}))
			must(0, s.PutTokenCounts(ctx, second, tokenFile, map[CountKey]int{a: 1}))

			keys := []CountKey{a, b}
			wantCounts(t, s, chatID, changed, keys, map[CountKey]int{})
			must(0, s.PutTokenCounts(ctx, chatID, changed, map[CountKey]int{a: 7}))
			wantCounts(t, s, chatID, changed, keys, map[CountKey]int{a: 7})
			wantCounts(t, s, chatID, tokenFile, keys, map[CountKey]int{})
			wantCounts(t, s, chatID, model2, keys, map[CountKey]int{a: 5})
			wantCounts(t, s, second, tokenFile, keys, map[CountKey]int{a: 1})
		})
	}
}

func TestPutTokenCountsKeepsTheNewestRequest(t *testing.T) {
	s := newStore(t)
	chatID, _ := newChat(t, s, "hello")
	model2 := TokenFile{Model: "m2", Bytes: 1, ModTime: 1}
	text, image := countKey(CountText, "a"), countKey(CountImage, "a")
	first, second := countKey(CountRequest, "first"), countKey(CountRequest, "second")
	keys := []CountKey{text, image, first, second}
	must(0, s.PutTokenCounts(ctx, chatID, tokenFile, map[CountKey]int{text: 1, image: 2, first: 30}))
	must(0, s.PutTokenCounts(ctx, chatID, model2, map[CountKey]int{first: 31}))

	must(0, s.PutTokenCounts(ctx, chatID, tokenFile, map[CountKey]int{text: 1})) // no request: the first stays
	wantCounts(t, s, chatID, tokenFile, keys, map[CountKey]int{text: 1, image: 2, first: 30})

	must(0, s.PutTokenCounts(ctx, chatID, tokenFile, map[CountKey]int{second: 40}))
	wantCounts(t, s, chatID, tokenFile, keys, map[CountKey]int{text: 1, image: 2, second: 40})
	wantCounts(t, s, chatID, model2, keys, map[CountKey]int{first: 31})
}

func TestDeletingAChatRemovesItsTokenCounts(t *testing.T) {
	s := newStore(t)
	gone, _ := newChat(t, s, "gone")
	kept, _ := newChat(t, s, "kept")
	key := countKey(CountText, "a")
	for _, id := range []string{gone, kept} {
		must(0, s.PutTokenCounts(ctx, id, tokenFile, map[CountKey]int{key: 1}))
	}
	must(0, s.DeleteChat(ctx, gone))
	if n := countRows(t, s); n != 1 {
		t.Fatalf("%d counts left, want the kept chat's one", n)
	}
	wantCounts(t, s, kept, tokenFile, []CountKey{key}, map[CountKey]int{key: 1})
}

func TestTokenCountsOfAnUnknownChat(t *testing.T) {
	s := newStore(t)
	key := countKey(CountText, "a")
	if err := s.PutTokenCounts(ctx, "nope", tokenFile, map[CountKey]int{key: 1}); !errors.Is(err, ErrNotFound) {
		t.Fatalf("err = %v, want ErrNotFound", err)
	}
	wantCounts(t, s, "nope", tokenFile, []CountKey{key}, map[CountKey]int{})
}

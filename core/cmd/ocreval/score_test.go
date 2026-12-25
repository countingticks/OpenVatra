package main

import (
	"strings"
	"testing"
	"time"
)

func TestCompare(t *testing.T) {
	tests := map[string]struct {
		truth, read, language string
		want                  score
	}{
		"equal texts": {"a b", "a b", "ron", score{chars: 3, words: 2}},
		"other marks": {"Întreținerea coșului", "Intreținerea cosului", "ron",
			score{chars: 20, wrongChars: 2, words: 2, wrongWords: 2, lostWords: 2, diacritics: 2}},
		"an empty reading":         {"ab cd", "", "eng", score{chars: 5, wrongChars: 5, words: 2, wrongWords: 2, lostWords: 2}},
		"other spaces in Japanese": {"日本 の\n本", "日 本の本", "jpn", score{chars: 4, words: 4}},
		"line breaks are spaces":   {"one\ntwo\r\n  three", "one two three", "eng", score{chars: 13, words: 3}},
		"signs typed another way": {`„a” – b…`, `"a" - b...`, "ron",
			score{chars: 10, words: 3}},
		"a hyphen at the end of a line": {"Wort-\nteil", "Wortteil", "deu", score{chars: 8, words: 1}},
		"full-width in Chinese":         {"一，二", "一,二", "chi_sim", score{chars: 3, words: 3}},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			if got := compare(tt.truth, tt.read, tt.language); got != tt.want {
				t.Errorf("got %+v, want %+v", got, tt.want)
			}
		})
	}
}

func TestCompareKeepsSwappedLinesAsFound(t *testing.T) {
	got := compare("first line\nsecond row", "second row\nfirst line", "eng")
	if got.wrongChars == 0 || got.wrongWords == 0 || got.lostWords != 0 {
		t.Errorf("got %+v, want wrong characters and words but no lost words", got)
	}
}

func TestCompareIsQuickOnAFullPage(t *testing.T) {
	truth, read := strings.Repeat("word ", 1200), strings.Repeat("ward ", 1200)
	start := time.Now()
	got := compare(truth, read, "eng")
	if took := time.Since(start); took > time.Second {
		t.Errorf("took %v", took)
	}
	if got.chars != 5999 || got.wrongChars != 1200 {
		t.Errorf("got %+v", got)
	}
}

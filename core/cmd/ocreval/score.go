package main

import (
	"regexp"
	"slices"
	"strings"
	"unicode"
)

// score is how a reading differs from the right text.
type score struct {
	chars, wrongChars int // characters of the text; least changes that make the text of the reading
	words, wrongWords int // the same with words
	lostWords         int // words of the text that the reading has nowhere, whatever the order
	diacritics        int // of wrongChars: a letter read as the same letter with other marks
}

// unspaced are the languages whose words aren't set apart by spaces: each character counts as a word.
var unspaced = []string{"jpn", "chi_sim", "chi_tra", "kor"}

func compare(truth, read, language string) score {
	a, b := []rune(normalize(truth, language)), []rune(normalize(read, language))
	var s score
	s.chars = len(a)
	s.wrongChars, s.diacritics = distance(a, b, plainText(a), plainText(b))
	first, second := words(string(a), language), words(string(b), language)
	s.words = len(first)
	s.wrongWords, _ = distance(first, second, first, second)
	left := map[string]int{}
	for _, word := range second {
		left[word]++
	}
	for _, word := range first {
		if left[word] > 0 {
			left[word]--
		} else {
			s.lostWords++
		}
	}
	return s
}

func words(text, language string) []string {
	if !slices.Contains(unspaced, language) {
		return strings.Fields(text)
	}
	var all []string
	for _, r := range text {
		all = append(all, string(r))
	}
	return all
}

// signs are what a volunteer may type in more than one way.
var signs = strings.NewReplacer(
	"„", `"`, "”", `"`, "“", `"`, "«", `"`, "»", `"`, "″", `"`,
	"’", "'", "‘", "'", "‚", "'", "‹", "'", "›", "'", "`", "'", "´", "'", "ʼ", "'",
	"–", "-", "—", "-", "‐", "-", "‑", "-", "−", "-",
	"ş", "ș", "ţ", "ț", "Ş", "Ș", "Ţ", "Ț", "…", "...",
)

var (
	hyphenated = regexp.MustCompile(`([\p{L}\p{M}\p{N}_])-[\t\f\r \p{Z}]*\n[\s\p{Z}]*(\p{L})`)
	dots       = regexp.MustCompile(`\.([\s\p{Z}]?\.){2,}`)
)

func normalize(text, language string) string {
	wide := language == "jpn" || language == "chi_sim" || language == "chi_tra"
	text = strings.Map(func(r rune) rune {
		switch {
		case r >= 0x200B && r <= 0x200F, r >= 0x202A && r <= 0x202E, r == 0x00AD:
			return -1
		case wide && r >= 0xFF01 && r <= 0xFF5E:
			return r - 0xFEE0
		}
		return r
	}, text)
	text = strings.ReplaceAll(signs.Replace(text), "''", `"`)
	text = hyphenated.ReplaceAllString(text, "$1$2")
	text = dots.ReplaceAllString(text, "...")
	if slices.Contains(unspaced, language) {
		return strings.Join(strings.Fields(text), "")
	}
	return strings.Join(strings.Fields(text), " ")
}

// plainLetters are the letters with marks of the measured languages, each with its letter without them.
var plainLetters = func() map[rune]rune {
	marked := []rune("ăâîșțşţáàäãåąćčçďéèêëěęğíìïıłľňńñóòôöőøřśšťúùûüůűýźżž")
	plain := []rune("aaiststaaaaaacccdeeeeeegiiiillnnnoooooorsstuuuuuuyzzz")
	letters := map[rune]rune{'İ': 'I'}
	for i, r := range marked {
		letters[r] = plain[i]
		letters[unicode.ToUpper(r)] = unicode.ToUpper(plain[i])
	}
	return letters
}()

// plainText is text with every letter without its marks.
func plainText(text []rune) []rune {
	plain := slices.Clone(text)
	for i, r := range plain {
		if other, ok := plainLetters[r]; ok {
			plain[i] = other
		}
	}
	return plain
}

// distance is the least number of items added, left out or replaced that make b of a, and how many of the replaced ones
// are the same in plainA and plainB; of the ways with that number it takes one with the most of those.
// It keeps one row, as a page has thousands of characters. A cell is the changes above 32 bits less the alike ones, so
// that the smaller number is the better way.
func distance[T comparable](a, b, plainA, plainB []T) (changes, alikes int) {
	const change = 1 << 32
	row := make([]int64, len(b)+1)
	for j := range row {
		row[j] = int64(j) * change
	}
	for i, x := range a {
		diagonal := row[0]
		row[0] = int64(i+1) * change
		left := row[0]
		for j, y := range b {
			best := diagonal
			if x != y {
				best += change
				if plainA[i] == plainB[j] {
					best--
				}
			}
			diagonal = row[j+1]
			left = min(best, diagonal+change, left+change)
			row[j+1] = left
		}
	}
	changes = int((row[len(b)] + change - 1) / change)
	return changes, int(int64(changes)*change - row[len(b)])
}

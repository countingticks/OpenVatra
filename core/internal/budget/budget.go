// Package budget decides what of a conversation goes into the prompt so it fits the model's context: Assemble plans
// one prompt (send, prune, compact or refuse) and the compaction helpers summarise the conversation's start.
package budget

import "strings"

const (
	// maxAnswerRoom caps the space kept free for the answer, however large the context is.
	maxAnswerRoom = 4096
	// perMessageTokens covers the role markers a chat template adds around each message.
	perMessageTokens = 8
)

// Costs are counted in 21sts of a token so they add up exactly: a digit is 1 token, a CJK character 1/1.5 and any
// other 1/3.5, a rough average for English and code. Being a little pessimistic is safe because the run compacts and
// retries once if the server still says the prompt doesn't fit.
const (
	tokenUnits = 21
	digitUnits = 21
	cjkUnits   = 14
	otherUnits = 6
)

func runeUnits(r rune) int {
	switch {
	case r >= '0' && r <= '9':
		return digitUnits
	case r >= 0x3000 && r <= 0x30FF, // CJK punctuation, Hiragana, Katakana
		r >= 0x3400 && r <= 0x4DBF, r >= 0x4E00 && r <= 0x9FFF, // CJK ideographs
		r >= 0xAC00 && r <= 0xD7A3,                             // Hangul syllables
		r >= 0xF900 && r <= 0xFAFF, r >= 0xFF00 && r <= 0xFFEF: // compatibility ideographs, full-width forms
		return cjkUnits
	}
	return otherUnits
}

// EstimateTokens guesses the token count of a text from its characters, rounded up.
func EstimateTokens(s string) int {
	units := 0
	for _, r := range s {
		units += runeUnits(r)
	}
	return (units + tokenUnits - 1) / tokenUnits
}

// headRunes is how many runes from the start of r cost at most tokens.
func headRunes(r []rune, tokens int) int {
	units := 0
	for i, c := range r {
		units += runeUnits(c)
		if units > tokens*tokenUnits {
			return i
		}
	}
	return len(r)
}

// tailRunes is how many runes from the end of r cost at most tokens.
func tailRunes(r []rune, tokens int) int {
	units := 0
	for i := len(r) - 1; i >= 0; i-- {
		units += runeUnits(r[i])
		if units > tokens*tokenUnits {
			return len(r) - 1 - i
		}
	}
	return len(r)
}

// FileBlock is how an attached file's text appears in the prompt: its name, then the text in a backtick fence longer
// than any run of backticks inside it, so the file can't close the fence early.
func FileBlock(name, text string) string {
	longest, run := 0, 0
	for _, r := range text {
		if r == '`' {
			run++
			longest = max(longest, run)
		} else {
			run = 0
		}
	}
	fence := strings.Repeat("`", max(4, longest+1))
	return "File: " + name + "\n" + fence + "\n" + text + "\n" + fence
}

// ImageTokens is what one image is estimated to cost in the prompt until the server's count corrects it.
const ImageTokens = 768

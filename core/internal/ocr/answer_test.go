package ocr

import (
	"image"
	"math"
	"slices"
	"strings"
	"testing"
)

const answerHeader = "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext\r\n"

// tsvWord is the TSV line of one word.
func tsvWord(confidence, text string) string {
	return "5\t1\t1\t1\t1\t1\t10\t10\t50\t20\t" + confidence + "\t" + text + "\r\n"
}

// answer is what Tesseract writes: the TSV with the page's own line and these words, then the text.
func answer(text string, words ...string) []byte {
	page := "1\t1\t0\t0\t0\t0\t0\t0\t800\t600\t-1\t\r\n"
	return []byte(answerHeader + page + strings.Join(words, "") + strings.ReplaceAll(text, "\n", "\r\n"))
}

func TestParseAnswer(t *testing.T) {
	word := tsvWord("90", "word")
	tests := map[string]struct {
		out      []byte
		language string
		want     reading
	}{
		"two paragraphs": {
			answer("  The first  line \nand its second.   \n\n \n\nThe last.\n\f",
				tsvWord("90.5", "The"), tsvWord("12", " "), tsvWord("80", "first"), tsvWord("99.5", "line")),
			"eng",
			reading{Text: "The first line\nand its second.\n\nThe last.", Confidence: 90, Words: 3},
		},
		"an empty page": {answer(""), "eng", reading{}},
		"Korean keeps the spaces of the text": {
			answer("기술자는 매년\n", tsvWord("90", "기"), tsvWord("90", "술"), tsvWord("90", "자")), "kor",
			reading{Text: "기술자는 매년", Confidence: 90, Words: 3},
		},
		"Japanese loses its spaces": {
			answer("記録簿に   書きます\nあ い う\n", word), "jpn",
			reading{Text: "記録簿に書きます\nあいう", Confidence: 90, Words: 1},
		},
		"Japanese keeps those next to Latin and digits": {
			answer("Windows 11 の\n", word), "jpn", reading{Text: "Windows 11 の", Confidence: 90, Words: 1},
		},
		"Romanian gets its comma letters": {
			answer("ş ţ Ş Ţ ș\n", word), "ron", reading{Text: "ș ț Ș Ț ș", Confidence: 90, Words: 1},
		},
		"Turkish keeps its cedilla": {
			answer("ş Ş\n", word), "tur", reading{Text: "ş Ş", Confidence: 90, Words: 1},
		},
		"a tab in the text": {
			answer("Name\tPrice\nBread\t4\n", word), "eng",
			reading{Text: "Name\tPrice\nBread\t4", Confidence: 90, Words: 1},
		},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			got, err := parseAnswer(tt.out, tt.language)
			if err != nil {
				t.Fatal(err)
			}
			if got.Text != tt.want.Text || got.Words != tt.want.Words ||
				math.Abs(got.Confidence-tt.want.Confidence) > 0.001 {
				t.Errorf("got %+v, want %+v", got, tt.want)
			}
			// Every word of tsvWord has the same place.
			boxes := slices.Repeat([]image.Rectangle{image.Rect(10, 10, 60, 30)}, tt.want.Words)
			if !slices.Equal(got.Boxes, boxes) {
				t.Errorf("got boxes %v, want %v", got.Boxes, boxes)
			}
		})
	}
}

func TestParseAnswerRefusesWhatIsNotAnAnswer(t *testing.T) {
	tests := map[string]string{
		"nothing":                 "",
		"text without the header": "The first line\r\n",
		"a word without a number": answerHeader + tsvWord("high", "word"),
		"a word without a width":  answerHeader + strings.Replace(tsvWord("90", "word"), "\t50\t", "\twide\t", 1),
	}
	for name, out := range tests {
		t.Run(name, func(t *testing.T) {
			if got, err := parseAnswer([]byte(out), "eng"); err == nil {
				t.Errorf("got %+v, want an error", got)
			}
		})
	}
}

func TestLettersCountsWithoutWhiteSpace(t *testing.T) {
	if got := letters(" ab\tș\n\u00a0記 1. "); got != 6 {
		t.Errorf("got %d, want 6", got)
	}
}

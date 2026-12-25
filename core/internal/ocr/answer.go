package ocr

import (
	"errors"
	"fmt"
	"image"
	"regexp"
	"strconv"
	"strings"
	"unicode"
)

// reading is one page read in one language.
type reading struct {
	Text       string
	Confidence float64 // mean of its words, 0 to 100; 0 without words
	Words      int
	Boxes      []image.Rectangle // where each word is on the cleaned page, in pixels; nil without words
}

const (
	tsvHeader = "level\tpage_num\t"
	tsvTabs   = 11 // in every line of the TSV
	wordLevel = "5"
)

var (
	spaces     = regexp.MustCompile(` {2,}`)
	lineEnds   = regexp.MustCompile(` +\n`)
	blankLines = regexp.MustCompile(`\n{3,}`)
	// The model writes a mix of the letters with a cedilla and the right ones with a comma.
	romanian = strings.NewReplacer("ş", "ș", "ţ", "ț", "Ş", "Ș", "Ţ", "Ț")
)

// parseAnswer reads what tesseract.exe writes with both the TSV and the text switched on: first the TSV, then the text.
// The TSV gives only the confidence and the words' places: it cuts Thai, Korean, Chinese and Japanese into single letters.
func parseAnswer(out []byte, language string) (reading, error) {
	rest := strings.ReplaceAll(string(out), "\r\n", "\n")
	if !strings.HasPrefix(rest, tsvHeader) {
		return reading{}, errors.New("the answer has no TSV header")
	}
	var read reading
	total := 0.0
	for {
		line, after, _ := strings.Cut(rest, "\n")
		if strings.Count(line, "\t") != tsvTabs {
			break
		}
		rest = after
		fields := strings.Split(line, "\t")
		if fields[0] != wordLevel || strings.TrimSpace(fields[tsvTabs]) == "" {
			continue
		}
		confidence, err := strconv.ParseFloat(fields[tsvTabs-1], 64)
		if err != nil {
			return reading{}, fmt.Errorf("a word's confidence: %w", err)
		}
		var box [4]int // left, top, width, height
		for i := range box {
			if box[i], err = strconv.Atoi(fields[6+i]); err != nil {
				return reading{}, fmt.Errorf("a word's box: %w", err)
			}
		}
		read.Boxes = append(read.Boxes, image.Rect(box[0], box[1], box[0]+box[2], box[1]+box[3]))
		total += confidence
		read.Words++
	}
	if read.Words > 0 {
		read.Confidence = total / float64(read.Words)
	}
	read.Text = tidy(rest, language)
	return read, nil
}

// tidy is Tesseract's text without what only its layout needed, in the letters its language is written with.
func tidy(text, language string) string {
	text = strings.ReplaceAll(text, "\f", "")
	text = spaces.ReplaceAllString(text, " ")
	text = lineEnds.ReplaceAllString(text, "\n")
	text = strings.TrimSpace(blankLines.ReplaceAllString(text, "\n\n"))
	switch language {
	case "chi_sim", "chi_tra", "jpn":
		return joinIdeographs(text)
	case "ron":
		return romanian.Replace(text)
	}
	return text
}

// joinIdeographs removes the spaces between two Chinese or Japanese characters, which are written without any.
func joinIdeographs(text string) string {
	runes := []rune(text)
	var out strings.Builder
	for i, r := range runes {
		if r == ' ' && i > 0 && i+1 < len(runes) && ideograph(runes[i-1]) && ideograph(runes[i+1]) {
			continue
		}
		out.WriteRune(r)
	}
	return out.String()
}

// ideograph tells whether r is a Chinese or Japanese character, or a mark or letter as wide as one.
func ideograph(r rune) bool {
	return r >= 0x3000 && r <= 0x30ff || r >= 0x3400 && r <= 0x9fff || r >= 0xff00 && r <= 0xffef
}

// letters counts the characters that aren't white space.
func letters(text string) int {
	count := 0
	for _, r := range text {
		if !unicode.IsSpace(r) {
			count++
		}
	}
	return count
}

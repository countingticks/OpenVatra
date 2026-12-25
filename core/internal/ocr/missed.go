package ocr

import (
	"bytes"
	"errors"
	"image"
	"image/png"
)

// Tesseract drops what it can't read and its confidence in the rest stays high, so the cleaned page is searched for ink
// that looks like text outside the words that were read. Sizes are pixels of the page made half as large.
const (
	inkUnder  = 200 // darker pixels are ink
	minHeight = 4   // lower spots are dots and dust
	maxHeight = 32  // higher ones are rules, pictures and big stamps

	// With words on the page, a left-over line is a spot shaped like one. 10% of all lines is what tells the badly read
	// pages from the well-read ones: of 28 pages with lost lines it names 21, of 314 well-read ones one.
	lineGap      = 20 // joins the words of a line
	lineAspect   = 4  // times as wide as high
	lineInk      = 12 // at least 1/12 of its box is ink
	lineRuns     = 3  // runs per 100 pixels of its box; a solid bar or the edge of a sheet has fewer
	missingShare = 10 // percent

	// Without words, a page with ink is one Tesseract couldn't read, such as a slanted one: it has 56 to 170 spots shaped
	// like words, a picture at most 11 and an empty or dirty page none.
	wordGap      = 4  // joins the letters of a word
	wordAspect   = 12 // tenths: at least 1.2 times as wide as high
	wordInkFrom  = 10 // percent of its box
	wordInkTo    = 80
	missingSpots = 25
)

// The room around a word's box that is cleared with it, for the edges of its letters.
const (
	beforeWord = 3 // to the left and above
	afterWord  = 4 // to the right and below
)

// spot is ink that hangs together.
type spot struct {
	box  image.Rectangle
	ink  int // its pixels
	runs int // its unbroken stretches of ink, added over its rows
}

// missed tells whether a page that clean made has text that isn't in words, the places of the words read on it.
func missed(page []byte, words []image.Rectangle) (bool, error) {
	decoded, err := png.Decode(bytes.NewReader(page))
	if err != nil {
		return false, err
	}
	img, ok := decoded.(*image.Gray)
	if !ok {
		return false, errors.New("the page isn't grey")
	}
	if img.Rect.Dx() < minSide || img.Rect.Dy() < minSide {
		return false, nil
	}
	small := shrink(img, 2)
	width, height := small.Rect.Dx(), small.Rect.Dy()
	ink := make([]bool, width*height)
	for y := range height {
		for x, v := range small.Pix[y*small.Stride:][:width] {
			ink[y*width+x] = v < inkUnder
		}
	}
	read := 0
	for _, word := range words {
		read += word.Dx() / 2
		left, right := max(word.Min.X/2-beforeWord, 0), min(word.Max.X/2+afterWord, width)
		if left >= right {
			continue
		}
		for y := max(word.Min.Y/2-beforeWord, 0); y < min(word.Max.Y/2+afterWord, height); y++ {
			clear(ink[y*width+left : y*width+right])
		}
	}
	if len(words) == 0 {
		return unreadWords(spots(ink, width, height, wordGap, minHeight, maxHeight)), nil
	}
	return unreadLines(spots(ink, width, height, lineGap, minHeight, maxHeight), read), nil
}

// unreadWords tells whether a page without words has enough spots that look like words.
func unreadWords(all []spot) bool {
	count := 0
	for _, s := range all {
		width, height := s.box.Dx(), s.box.Dy()
		area := width * height
		if 10*width >= wordAspect*height && 100*s.ink >= wordInkFrom*area && 100*s.ink <= wordInkTo*area {
			count++
		}
	}
	return count >= missingSpots
}

// unreadLines tells whether the left-over lines are a large enough part of all lines; read is the width of the words.
func unreadLines(all []spot, read int) bool {
	left := 0
	for _, s := range all {
		width, height := s.box.Dx(), s.box.Dy()
		area := width * height
		if width >= lineAspect*height && lineInk*s.ink >= area && 100*s.runs >= lineRuns*area {
			left += width
		}
	}
	return left > 0 && 100*left >= missingShare*(left+read)
}

// spots are the spots of a page that are lowest to highest pixels high: in a row, ink with a gap of at most gap pixels is
// one piece, and pieces of neighbouring rows that overlap or touch at a corner are one spot.
func spots(ink []bool, width, height, gap, lowest, highest int) []spot {
	type piece struct{ first, last, id int } // the columns of its first and last ink
	var all []spot
	var parent []int // of each spot; a spot that joined another points at it
	root := func(i int) int {
		for parent[i] != i {
			parent[i] = parent[parent[i]]
			i = parent[i]
		}
		return i
	}
	var above, here []piece
	for y := range height {
		row := ink[y*width:][:width]
		above, here = here, above[:0]
		for x := 0; x < width; x++ {
			if !row[x] {
				continue
			}
			first, last, count, runs := x, x, 0, 1
			for ; x < width && x-last <= gap+1; x++ {
				if row[x] {
					if x-last > 1 {
						runs++
					}
					count++
					last = x
				}
			}
			x = last
			id := len(all)
			all = append(all, spot{image.Rect(first, y, last+1, y+1), count, runs})
			parent = append(parent, id)
			for _, p := range above {
				if p.first > last+1 || p.last < first-1 {
					continue
				}
				keep, gone := root(p.id), root(id)
				if keep == gone {
					continue
				}
				if gone < keep {
					keep, gone = gone, keep
				}
				parent[gone] = keep
				all[keep].box = all[keep].box.Union(all[gone].box)
				all[keep].ink += all[gone].ink
				all[keep].runs += all[gone].runs
			}
			here = append(here, piece{first, last, id})
		}
	}
	var out []spot
	for i, s := range all {
		if parent[i] == i && s.box.Dy() >= lowest && s.box.Dy() <= highest {
			out = append(out, s)
		}
	}
	return out
}

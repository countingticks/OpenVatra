package ocr

import (
	"bytes"
	"image"
	"testing"
)

// lineTop is the top of line l on a dottedPage.
func lineTop(l int) int { return 60 + 45*l }

// drawWord draws a word of 5 letters, 74 wide and 16 high.
func drawWord(img *image.Gray, left, top int) {
	for letter := range 5 {
		fill(img, image.Rect(left+16*letter, top, left+16*letter+10, top+16), 30)
	}
}

// drawDots draws a row of square dots, each starting one of steps after the one before, in turn.
func drawDots(img *image.Gray, left, top, count, size int, steps ...int) {
	for i := range count {
		fill(img, image.Rect(left, top, left+size, top+size), 30)
		left += steps[i%len(steps)]
	}
}

// drawContents draws lines of a page of contents, dots between a word and a word at x after; 0 = no word there.
func drawContents(words, dots *image.Gray, left, from, lines, count, after int) {
	for l := from; l < from+lines; l++ {
		drawWord(words, left, lineTop(l))
		if after > 0 {
			drawWord(words, after, lineTop(l))
		}
		drawDots(dots, left+90, lineTop(l)+12, count, 4, 10)
	}
}

// drawText draws lines of three words, 254 wide.
func drawText(img *image.Gray, left, from, lines int) {
	for l := from; l < from+lines; l++ {
		for w := range 3 {
			drawWord(img, left+90*w, lineTop(l))
		}
	}
}

// dottedPage is a white page of 1000 x 900 as draw makes it, with its dots and without them.
func dottedPage(draw func(words, dots *image.Gray)) (whole, words *image.Gray) {
	whole = image.NewGray(image.Rect(0, 0, 1000, 900))
	fill(whole, whole.Rect, 255)
	draw(whole, whole)
	words = image.NewGray(whole.Rect)
	fill(words, words.Rect, 255)
	draw(words, image.NewGray(whole.Rect))
	return whole, words
}

func TestClearDots(t *testing.T) {
	tests := map[string]struct {
		draw    func(words, dots *image.Gray)
		cleared bool // all dots are white; else nothing changes
		list    bool
	}{
		"12 lines of contents": {
			draw:    func(words, dots *image.Gray) { drawContents(words, dots, 100, 0, 12, 50, 700) },
			cleared: true, list: true,
		},
		"4 lines are no list": {
			draw:    func(words, dots *image.Gray) { drawContents(words, dots, 100, 0, 4, 50, 700) },
			cleared: true,
		},
		"12 lines and 4 empty fields are no list": {
			draw: func(words, dots *image.Gray) {
				drawContents(words, dots, 100, 0, 12, 50, 700)
				drawContents(words, dots, 100, 12, 4, 50, 0)
			},
			cleared: true,
		},
		"two columns of contents are no list": {
			draw: func(words, dots *image.Gray) {
				drawContents(words, dots, 100, 0, 6, 25, 450)
				drawContents(words, dots, 550, 0, 6, 25, 900)
			},
			cleared: true,
		},
		"contents beside a column of text are no list": {
			draw: func(words, dots *image.Gray) {
				drawContents(words, dots, 100, 0, 12, 25, 450)
				drawText(words, 600, 0, 12)
			},
			cleared: true,
		},
		"a column of text beside contents is no list": {
			draw: func(words, dots *image.Gray) {
				drawText(words, 100, 0, 12)
				drawContents(words, dots, 500, 0, 12, 25, 850)
			},
			cleared: true,
		},
		"contents above two columns of text are no list": {
			draw: func(words, dots *image.Gray) {
				drawContents(words, dots, 100, 0, 6, 50, 700)
				drawText(words, 100, 8, 8)
				drawText(words, 500, 8, 8)
			},
			cleared: true,
		},
		"a list with long names after the dots": {
			draw: func(words, dots *image.Gray) {
				for l := range 8 {
					drawText(words, 100, l, 1)
					drawDots(dots, 370, lineTop(l)+12, 20, 4, 10)
					drawText(words, 580, l, 1)
				}
			},
			cleared: true, list: true,
		},
		"rows of dots without words": {
			draw: func(_, dots *image.Gray) {
				for l := range 6 {
					drawDots(dots, 190, lineTop(l)+12, 50, 4, 10)
				}
			},
		},
		"dots right under a line of words": {
			draw: func(words, dots *image.Gray) {
				for w := range 8 {
					drawWord(words, 100+98*w, 60)
				}
				drawDots(dots, 100, 80, 70, 4, 10)
			},
		},
		"7 dots after a word": {
			draw: func(words, dots *image.Gray) { drawContents(words, dots, 100, 0, 1, 7, 0) },
		},
		"8 dots after a word": {
			draw:    func(words, dots *image.Gray) { drawContents(words, dots, 100, 0, 1, 8, 0) },
			cleared: true,
		},
		"dots at uneven distances": {
			draw: func(words, dots *image.Gray) {
				drawWord(words, 100, 60)
				drawDots(dots, 190, 72, 30, 4, 8, 22)
			},
		},
		"dots as large as small letters": {
			draw: func(words, dots *image.Gray) {
				drawWord(words, 100, 60)
				drawDots(dots, 190, 68, 30, 8, 10)
			},
		},
		"an empty page": {draw: func(_, _ *image.Gray) {}},
		"a black page":  {draw: func(words, _ *image.Gray) { fill(words, words.Rect, 0) }},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			got, want := dottedPage(tt.draw)
			if !tt.cleared {
				want, _ = dottedPage(tt.draw)
			}
			if list := clearDots(got); list != tt.list {
				t.Errorf("list = %v, want %v", list, tt.list)
			}
			if !bytes.Equal(got.Pix, want.Pix) {
				t.Errorf("the page isn't as expected, with its dots cleared: %v", tt.cleared)
			}
		})
	}
}

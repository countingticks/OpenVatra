package ocr

import (
	"cmp"
	"image"
	"image/draw"
	"slices"
)

// Tesseract takes a row of dots for letters and loses the text beside it: contents pages had 22 to 217% of their
// characters wrong, forms with dotted fields lost 8 to 25% of their words. So these dots are cleared before reading.
// Sizes are pixels of the page at 200 dpi.
const (
	minDot = 2 // smaller spots are dust
	maxDot = 6 // with 9 the letters of 7 pt text counted as dots

	// From the left edge of one dot to that of the next.
	minStep = 3
	maxStep = 40

	minDots = 8 // an ellipsis is never a row

	// The strip right above a row. With ink there the dots are the broken underline of a text, or very faint letters.
	aboveFrom  = 14
	aboveTo    = 3
	aboveEnds  = 3   // left out at either end, for the letters beside the row
	aboveUnder = 230 // darker pixels are ink there; faint letters count too
	aboveShare = 3   // percent

	minLetter   = 10
	maxLetter   = 64
	letterAbove = 8  // how much higher than the dots a letter beside them may end
	letterFrom  = -2 // how far a letter is from the first or last dot: the edges of the two may overlap a little
	letterTo    = 60

	aroundDot = 2 // cleared with each dot, for its soft edges

	// A page of contents. Reading it line by line mixes columns, so nearly all rows must stand between a title and a number,
	// and none beside another one.
	listRows  = 5
	listShare = 80 // percent of all rows
	listApart = 4  // rows closer than this in height stand side by side
)

// dotRow is a row of dots, as between a title and its page number or in an empty field of a form.
type dotRow struct {
	box           image.Rectangle
	dots          []image.Rectangle
	before, after bool // text stands right before its first dot, right after its last
}

// clearDots whitens the rows of dots beside text, in place, and tells whether the page is a list, such as a page of
// contents, that has to be read line by line.
func clearDots(img *image.Gray) (list bool) {
	rows := dotRows(img)
	var between []image.Rectangle // the rows with text on both sides
	sideBySide := false
	for _, row := range rows {
		// The others do no harm, and in drawings they are grid lines.
		if row.before || row.after {
			for _, dot := range row.dots {
				draw.Draw(img, dot.Inset(-aroundDot), image.White, image.Point{}, draw.Src)
			}
		}
		if !row.before || !row.after {
			continue
		}
		sideBySide = sideBySide || slices.ContainsFunc(between, func(other image.Rectangle) bool {
			return other.Min.Y < row.box.Max.Y+listApart && row.box.Min.Y < other.Max.Y+listApart
		})
		between = append(between, row.box)
	}
	return len(between) >= listRows && 100*len(between) >= listShare*len(rows) && !sideBySide
}

// dotRows are the rows of dots on a clean and straight page.
func dotRows(img *image.Gray) []dotRow {
	width, height := img.Rect.Dx(), img.Rect.Dy()
	ink := make([]bool, width*height)
	for y := range height {
		for x, v := range img.Pix[y*img.Stride:][:width] {
			ink[y*width+x] = v < inkUnder
		}
	}
	var dots, letters []image.Rectangle
	for _, s := range spots(ink, width, height, 0, minDot, maxLetter) {
		if s.box.Dy() <= maxDot && s.box.Dx() >= minDot && s.box.Dx() <= maxDot {
			dots = append(dots, s.box)
		} else if s.box.Dy() >= minLetter {
			letters = append(letters, s.box)
		}
	}
	var rows []dotRow
	for _, chain := range dotChains(dots) {
		row := dotRow{box: chain[0], dots: chain}
		for _, dot := range chain {
			row.box = row.box.Union(dot)
		}
		if inkAbove(img, row.box) {
			continue
		}
		for _, letter := range letters {
			if letter.Min.Y > row.box.Max.Y || letter.Max.Y < row.box.Max.Y-letterAbove {
				continue
			}
			left, right := row.box.Min.X-letter.Max.X, letter.Min.X-row.box.Max.X
			row.before = row.before || left >= letterFrom && left <= letterTo
			row.after = row.after || right >= letterFrom && right <= letterTo
		}
		rows = append(rows, row)
	}
	return rows
}

// dotChains are the dots that follow each other from left to right in even steps, at least minDots of them. A dot is in
// one chain only.
func dotChains(dots []image.Rectangle) [][]image.Rectangle {
	slices.SortFunc(dots, func(a, b image.Rectangle) int {
		return cmp.Or(cmp.Compare(a.Min.X, b.Min.X), cmp.Compare(a.Max.Y, b.Max.Y))
	})
	// By their lower edge, as a page of grain has hundreds of thousands.
	lines := map[int][]int{}
	for i, dot := range dots {
		lines[dot.Max.Y] = append(lines[dot.Max.Y], i)
	}
	used := make([]bool, len(dots))
	// next is the first dot after the last one that continues its chain, -1 when none does. step is the chain's first
	// distance, 0 when it has none yet.
	next := func(last, step int) int {
		first, from := -1, dots[last]
		for y := from.Max.Y - 1; y <= from.Max.Y+1; y++ {
			line := lines[y]
			at, _ := slices.BinarySearch(line, last+1)
			for _, i := range line[at:] {
				distance := dots[i].Min.X - from.Min.X
				if distance > maxStep || first >= 0 && i > first {
					break
				}
				higher := dots[i].Dy() - from.Dy()
				if used[i] || distance < minStep || higher < -2 || higher > 2 {
					continue
				}
				// 0.7 times the first distance less 1 to 1.3 times it plus 1.
				if step > 0 && (10*distance < 7*step-10 || 10*distance > 13*step+10) {
					continue
				}
				first = i
				break
			}
		}
		return first
	}
	var chains [][]image.Rectangle
	for i := range dots {
		if used[i] {
			continue
		}
		chain, step := []int{i}, 0
		for at := next(i, 0); at >= 0; at = next(at, step) {
			if step == 0 {
				step = dots[at].Min.X - dots[i].Min.X
			}
			chain = append(chain, at)
		}
		if len(chain) < minDots {
			continue
		}
		row := make([]image.Rectangle, len(chain))
		for k, at := range chain {
			used[at] = true
			row[k] = dots[at]
		}
		chains = append(chains, row)
	}
	return chains
}

// inkAbove tells whether something stands right above a row of dots.
func inkAbove(img *image.Gray, row image.Rectangle) bool {
	strip := image.Rect(row.Min.X+aboveEnds, row.Min.Y-aboveFrom, row.Max.X-aboveEnds, row.Min.Y-aboveTo).Intersect(img.Rect)
	dark := 0
	for y := strip.Min.Y; y < strip.Max.Y; y++ {
		for _, v := range img.Pix[y*img.Stride:][strip.Min.X:strip.Max.X] {
			if v < aboveUnder {
				dark++
			}
		}
	}
	return dark > 0 && 100*dark >= aboveShare*strip.Dx()*strip.Dy()
}

package ocr

import (
	"bytes"
	"context"
	"errors"
	"image"
	"image/draw"
	"image/png"
	"math"
)

const (
	maxPixels = 20_000_000 // a page over it isn't cleaned: it would take hundreds of MB
	minSide   = 64         // a smaller page has no lines to straighten and too little paper to measure
	minSlant  = 0.2        // degrees; turning blurs a little, which less slant isn't worth
	grainy    = 1.5        // soft pages, which lose lines when blurred, have at most 0.8; slightly grainy ones 1.5 to 2
)

// errPixels: the page is larger than maxPixels.
var errPixels = errors.New("the page is too large to clean")

// cleanedPage is what clean makes of a page.
type cleanedPage struct {
	png  []byte
	list bool // read line by line: Tesseract would take the numbers of a contents page for a column of their own
	// source is the page as it came in, to clean it again the other way up.
	source []byte
	turned bool // clean turned it by quarters; that is done once at most
}

// clean decodes a PNG or JPEG page and answers it as a new grey PNG: turned clockwise by quarters times 90 degrees first,
// 0 to 3, then with even white paper, no grain, straight lines and no rows of dots beside text. ErrImage when it can't be
// decoded, errPixels when it is too large.
func clean(ctx context.Context, page []byte, quarters int) (*cleanedPage, error) {
	c, format, err := image.DecodeConfig(bytes.NewReader(page))
	if err != nil || format != "png" && format != "jpeg" || c.Width < 1 || c.Height < 1 {
		return nil, ErrImage
	}
	if c.Width > maxPixels/c.Height {
		return nil, errPixels
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	decoded, _, err := image.Decode(bytes.NewReader(page))
	if err != nil {
		return nil, ErrImage
	}
	// Before anything is measured: the slant and the rows of dots can only be found on the upright page.
	img, list := turnQuarters(toGray(decoded), quarters), false
	if c.Width >= minSide && c.Height >= minSide {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		evenPaper(img)
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		// Never on another page: on soft pages it loses whole lines while the confidence stays high.
		if grain(img) >= grainy {
			soften(img)
		}
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		if angle := slant(img); math.Abs(angle) >= minSlant {
			if err := ctx.Err(); err != nil {
				return nil, err
			}
			img = turn(img, angle)
		}
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		list = clearDots(img)
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	var out bytes.Buffer
	encoder := png.Encoder{CompressionLevel: png.BestSpeed}
	if err := encoder.Encode(&out, img); err != nil {
		return nil, err
	}
	return &cleanedPage{png: out.Bytes(), list: list, source: page, turned: quarters > 0}, nil
}

// toGray is a picture in grey levels, on white where it is transparent.
func toGray(src image.Image) *image.Gray {
	if img, ok := src.(*image.Gray); ok {
		return img
	}
	const band = 64 // rows at a time: image/draw is fast into RGBA only, and a whole RGBA page takes 80 MB
	bounds := src.Bounds()
	width, height := bounds.Dx(), bounds.Dy()
	img := image.NewGray(image.Rect(0, 0, width, height))
	rgba := image.NewRGBA(image.Rect(0, 0, width, band))
	for top := 0; top < height; top += band {
		draw.Draw(rgba, rgba.Rect, image.White, image.Point{}, draw.Src)
		draw.Draw(rgba, rgba.Rect, src, bounds.Min.Add(image.Pt(0, top)), draw.Over)
		for y := top; y < min(top+band, height); y++ {
			row, from := img.Pix[y*img.Stride:][:width], rgba.Pix[(y-top)*rgba.Stride:]
			for x := range row {
				r, g, b := uint32(from[4*x]), uint32(from[4*x+1]), uint32(from[4*x+2])
				row[x] = uint8((19595*r + 38470*g + 7471*b + 1<<15) >> 16) // the weights of color.GrayModel
			}
		}
	}
	return img
}

// evenPaper turns shadows and grey paper white, in place. Each pixel is divided by the paper around it. Ink isn't made
// darker: on noisy pages that does harm.
func evenPaper(img *image.Gray) {
	const scale = 8
	width, height := img.Rect.Dx(), img.Rect.Dy()
	small := shrink(img, scale)
	columns, rows := small.Rect.Dx(), small.Rect.Dy()
	paper := localPaper(small)
	blur(paper, columns, rows)

	// The small page is made as large as the page again, bilinear between the centres of its pixels.
	left, part := make([]int, width), make([]float32, width)
	for x := range width {
		left[x], part[x] = between(x, scale, columns)
	}
	line := make([]float32, columns+1)
	for y := range height {
		top, down := between(y, scale, rows)
		upper, lower := paper[top*columns:][:columns], paper[min(top+1, rows-1)*columns:][:columns]
		for x := range columns {
			line[x] = upper[x] + (lower[x]-upper[x])*down
		}
		line[columns] = line[columns-1]
		row := img.Pix[y*img.Stride:][:width]
		for x, v := range row {
			at := left[x]
			white := max(line[at]+(line[at+1]-line[at])*part[x], 1)
			row[x] = uint8(min(float32(v)*255/white, 255) + 0.5)
		}
	}
}

// between is where pixel i of a page lies in the page made scale times smaller: after which pixel, and how far.
func between(i, scale, size int) (int, float32) {
	at := (float32(i)+0.5)/float32(scale) - 0.5
	at = min(max(at, 0), float32(size-1))
	return int(at), at - float32(int(at))
}

// shrink makes a page scale times smaller by averaging; what is left at the edges is averaged too.
func shrink(img *image.Gray, scale int) *image.Gray {
	width, height := img.Rect.Dx(), img.Rect.Dy()
	small := image.NewGray(image.Rect(0, 0, (width+scale-1)/scale, (height+scale-1)/scale))
	sums := make([]int, small.Rect.Dx())
	for y := range small.Rect.Dy() {
		clear(sums)
		top, bottom := y*scale, min((y+1)*scale, height)
		for from := top; from < bottom; from++ {
			row := img.Pix[from*img.Stride:][:width]
			for x := range sums {
				for _, v := range row[x*scale : min((x+1)*scale, width)] {
					sums[x] += int(v)
				}
			}
		}
		for x, sum := range sums {
			count := (bottom - top) * (min((x+1)*scale, width) - x*scale)
			small.Pix[y*small.Stride+x] = uint8((sum + count/2) / count)
		}
	}
	return small
}

// localPaper is the 80th percentile of the 25 x 25 window around each pixel: ink covers less of it than that, and the few
// brightest pixels may be noise.
func localPaper(img *image.Gray) []float32 {
	const (
		reach = 12
		above = (2*reach + 1) * (2*reach + 1) / 5 // pixels of the window brighter than its 80th percentile
	)
	width, height := img.Rect.Dx(), img.Rect.Dy()
	paper := make([]float32, width*height)
	columns := make([]int, width+2*reach)
	for i := range columns {
		columns[i] = mirror(i-reach, width)
	}
	for y := range height {
		var rows [2*reach + 1][]uint8
		for i := range rows {
			rows[i] = img.Pix[mirror(y+i-reach, height)*img.Stride:]
		}
		var counts [256]int
		for _, row := range rows {
			for _, x := range columns[:2*reach] {
				counts[row[x]]++
			}
		}
		for x := range width {
			for _, row := range rows {
				counts[row[columns[x+2*reach]]]++
			}
			level, seen := 255, counts[255]
			for seen < above {
				level--
				seen += counts[level]
			}
			paper[y*width+x] = float32(level)
			for _, row := range rows {
				counts[row[columns[x]]]--
			}
		}
	}
	return paper
}

// blur is a Gaussian blur of sigma 8, in place.
func blur(values []float32, width, height int) {
	const (
		sigma = 8
		reach = 4 * sigma
	)
	var weights [2*reach + 1]float32
	var total float32
	for i := range weights {
		d := float64(i-reach) / sigma
		weights[i] = float32(math.Exp(-d * d / 2))
		total += weights[i]
	}
	for i := range weights {
		weights[i] /= total
	}
	// One line at a time, in a copy with the mirrored edges.
	pass := func(start, step, size int) {
		line := make([]float32, size+2*reach)
		for i := range line {
			line[i] = values[start+step*mirror(i-reach, size)]
		}
		for i := range size {
			var sum float32
			for k, v := range line[i : i+len(weights)] {
				sum += v * weights[k]
			}
			values[start+step*i] = sum
		}
	}
	for y := range height {
		pass(y*width, 1, width)
	}
	for x := range width {
		pass(x, width, height)
	}
}

// mirror is the pixel that stands for i in a line of size pixels: past an edge the line runs back.
func mirror(i, size int) int {
	i = ((i % (2 * size)) + 2*size) % (2 * size)
	return min(i, 2*size-1-i)
}

// grain is how much neighbouring pixels of the paper differ, in grey levels.
func grain(img *image.Gray) float64 {
	const (
		step = 3
		ink  = 150 // darker pixels aren't paper
	)
	sum, count := 0, 0
	for y := 1; y < img.Rect.Dy()-1; y += step {
		for x := 1; x < img.Rect.Dx()-1; x += step {
			at := y*img.Stride + x
			pixel := img.Pix[at]
			left, right, up, down := img.Pix[at-1], img.Pix[at+1], img.Pix[at-img.Stride], img.Pix[at+img.Stride]
			if min(pixel, left, right, up, down) < ink {
				continue
			}
			difference := int(left) + int(right) + int(up) + int(down) - 4*int(pixel)
			sum += max(difference, -difference)
			count++
		}
	}
	if count == 0 {
		return 0
	}
	return float64(sum) / 4 / float64(count)
}

// soften blurs a page lightly, in place.
func soften(img *image.Gray) {
	width, height := img.Rect.Dx(), img.Rect.Dy()
	// The rows above and at y as they were before; the first row stands for the one above it, the last for the one below.
	above := bytes.Clone(img.Pix[:width])
	row := bytes.Clone(above)
	sums := make([]int, width)
	for y := range height {
		here := img.Pix[y*img.Stride:][:width]
		below := img.Pix[min(y+1, height-1)*img.Stride:][:width]
		for x := range sums {
			sums[x] = int(above[x]) + 2*int(row[x]) + int(below[x])
		}
		for x := range here {
			here[x] = uint8((sums[max(x-1, 0)] + 2*sums[x] + sums[min(x+1, width-1)] + 8) / 16)
		}
		above, row = row, above
		if y+1 < height {
			copy(row, below)
		}
	}
}

// slant is how far the page has to be turned to be straight, in degrees, counter-clockwise, -20 to 20. On a straight page
// the rows of text and the gaps between them differ most.
func slant(img *image.Gray) float64 {
	const (
		scale  = 2
		strip  = 4 // columns that move together; at 20 degrees their ends are one and a half pixels apart
		margin = 0.12

		// In tenths of a degree.
		near = 50
		far  = 200
		// How much better than the best angle up to near one beyond it has to be: on a page with one number the search to
		// far finds nonsense with 1.24 times the score, real slants of 8 degrees and more have at least 1.68.
		clearlyBetter = 1.5
	)
	small := shrink(img, scale)
	width, height := small.Rect.Dx(), small.Rect.Dy()
	left := int(float64(width) * margin)
	count := (width - 2*left) / strip
	// The ink of each strip, from top to bottom.
	ink := make([]int32, count*height)
	for y := range height {
		row := small.Pix[y*small.Stride+left:]
		for s := range count {
			for _, v := range row[s*strip : (s+1)*strip] {
				ink[s*height+y] += int32(255 - v)
			}
		}
	}

	// Moving the strips up and down stands for turning the page: within 5 degrees the rows come out the same, up to 20
	// nearly so.
	sums := make([]int32, height)
	made := make(map[int]float64) // the scores so far, by tenths of a degree
	score := func(tenths int) float64 {
		if s, ok := made[tenths]; ok {
			return s
		}
		clear(sums)
		slope := math.Tan(float64(tenths) / 10 * math.Pi / 180)
		for s := range count {
			up := int(math.Round((float64(s) - float64(count-1)/2) * strip * slope))
			from := ink[s*height:][:height]
			first, last := max(up, 0), min(height+up, height)
			if first >= last {
				continue
			}
			to := sums[first-up : last-up]
			for i, v := range from[first:last] {
				to[i] += v
			}
		}
		total := 0.0
		for y := 1; y < height; y++ {
			d := float64(sums[y] - sums[y-1])
			total += d * d
		}
		made[tenths] = total
		return total
	}

	// search is the best angle up to end tenths of a degree either way, with its score. It goes from the middle outwards,
	// so with equal scores the angle nearest 0 wins.
	search := func(end int) (int, float64) {
		best, bestScore := 0, score(0)
		try := func(tenths int) {
			if tenths < -end || tenths > end {
				return
			}
			s := score(tenths)
			if s > bestScore || s == bestScore && max(tenths, -tenths) < max(best, -best) {
				best, bestScore = tenths, s
			}
		}
		for tenths := 5; tenths <= end; tenths += 5 {
			try(tenths)
			try(-tenths)
		}
		middle := best
		for tenths := 1; tenths <= 5; tenths++ {
			try(middle + tenths)
			try(middle - tenths)
		}
		return best, bestScore
	}
	best, bestScore := search(near)
	if wide, wideScore := search(far); wideScore >= clearlyBetter*bestScore {
		best = wide
	}
	return float64(best) / 10
}

// turnQuarters turns a page clockwise by quarters times 90 degrees, 0 to 3, pixel for pixel.
func turnQuarters(img *image.Gray, quarters int) *image.Gray {
	width, height := img.Rect.Dx(), img.Rect.Dy()
	// Where the new page's first pixel is in img, and how far it is from there to the next one right and down.
	var first, right, down int
	switch quarters {
	case 1:
		first, right, down = (height-1)*img.Stride, -img.Stride, 1
	case 2:
		first, right, down = (height-1)*img.Stride+width-1, -1, -img.Stride
	case 3:
		first, right, down = width-1, img.Stride, -1
	default:
		return img
	}
	if quarters != 2 {
		width, height = height, width
	}
	out := image.NewGray(image.Rect(0, 0, width, height))
	for y := range height {
		row, from := out.Pix[y*out.Stride:][:width], first+y*down
		for x := range row {
			row[x] = img.Pix[from]
			from += right
		}
	}
	return out
}

// turn turns a page counter-clockwise around its middle, with white in the corners. The size stays.
func turn(img *image.Gray, degrees float64) *image.Gray {
	width, height := img.Rect.Dx(), img.Rect.Dy()
	out := image.NewGray(image.Rect(0, 0, width, height))
	at := func(x, y int) int {
		if x < 0 || y < 0 || x >= width || y >= height {
			return 255
		}
		return int(img.Pix[y*img.Stride+x])
	}
	const one = 1 << 16 // positions are whole numbers of 1/65536 pixel
	sin, cos := math.Sincos(degrees * math.Pi / 180)
	stepX, stepY := int(math.Round(cos*one)), int(math.Round(sin*one))
	middleX, middleY := float64(width-1)/2, float64(height-1)/2
	for y := range height {
		dy := float64(y) - middleY
		fromX := int(math.Round((middleX - middleX*cos - dy*sin) * one))
		fromY := int(math.Round((middleY - middleX*sin + dy*cos) * one))
		row := out.Pix[y*out.Stride:][:width]
		for x := range row {
			// The shift and the mask round down for negative positions too.
			px, py, partX, partY := fromX>>16, fromY>>16, fromX&(one-1)>>8, fromY&(one-1)>>8
			var a, b, c, d int
			if px >= 0 && py >= 0 && px < width-1 && py < height-1 {
				i := py*img.Stride + px
				a, b = int(img.Pix[i]), int(img.Pix[i+1])
				c, d = int(img.Pix[i+img.Stride]), int(img.Pix[i+img.Stride+1])
			} else {
				a, b, c, d = at(px, py), at(px+1, py), at(px, py+1), at(px+1, py+1)
			}
			upper, lower := a*(256-partX)+b*partX, c*(256-partX)+d*partX
			row[x] = uint8((upper*(256-partY) + lower*partY + 1<<15) >> 16)
			fromX += stepX
			fromY += stepY
		}
	}
	return out
}

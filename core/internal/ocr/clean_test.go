package ocr

import (
	"bytes"
	"context"
	"errors"
	"image"
	"image/jpeg"
	"image/png"
	"math"
	"math/rand/v2"
	"slices"
	"testing"
)

const (
	drawnWidth  = 1000
	drawnHeight = 600
	barPeriod   = 40 // from one bar to the next
	barHeight   = 12
)

// barAt tells whether a pixel belongs to a bar, and whether it is far enough from its edge to have the bar's own level.
// The bars stand for lines of text: two "words" in each, away from the page's edges.
func barAt(x, y float64) (inside, core bool) {
	distance := func(v, from, to float64) float64 { return min(v-from, to-v) }
	line := math.Mod(y, barPeriod)
	deep := min(distance(y, 60, drawnHeight-60), distance(line, 14, 14+barHeight),
		max(distance(x, 100, 480), distance(x, 520, 900)))
	return deep >= 0, deep >= 3
}

// drawn is a page of bars turned counter-clockwise around its middle.
func drawn(degrees float64, paper func(x, y int) uint8, ink uint8) *image.Gray {
	img := image.NewGray(image.Rect(0, 0, drawnWidth, drawnHeight))
	sin, cos := math.Sincos(degrees * math.Pi / 180)
	for y := range drawnHeight {
		for x := range drawnWidth {
			// The share of the pixel that is ink, from 4 x 4 points in it.
			covered := 0
			for i := range 16 {
				dx := float64(x) + (float64(i%4)+0.5)/4 - drawnWidth/2
				dy := float64(y) + (float64(i/4)+0.5)/4 - drawnHeight/2
				if inside, _ := barAt(dx*cos-dy*sin+drawnWidth/2, dx*sin+dy*cos+drawnHeight/2); inside {
					covered++
				}
			}
			white := int(paper(x, y))
			img.Pix[y*img.Stride+x] = uint8(white + (int(ink)-white)*covered/16)
		}
	}
	return img
}

func flat(level uint8) func(x, y int) uint8 { return func(int, int) uint8 { return level } }

// noisy is img with evenly spread noise of up to reach levels either way, always the same.
func noisy(img *image.Gray, reach int) *image.Gray {
	random := rand.New(rand.NewPCG(1, 2))
	out := image.NewGray(img.Rect)
	for i, v := range img.Pix {
		out.Pix[i] = uint8(min(max(int(v)+random.IntN(2*reach+1)-reach, 0), 255))
	}
	return out
}

// levels are the darkest and brightest pixel of the straight page's bars and of its paper, without the edges of the bars.
func levels(img *image.Gray) (bars, paper [2]uint8) {
	bars, paper = [2]uint8{255, 0}, [2]uint8{255, 0}
	for y := range drawnHeight {
		for x := range drawnWidth {
			inside, core := barAt(float64(x)+0.5, float64(y)+0.5)
			to := &paper
			if core {
				to = &bars
			} else if inside {
				continue
			}
			v := img.Pix[y*img.Stride+x]
			to[0], to[1] = min(to[0], v), max(to[1], v)
		}
	}
	return bars, paper
}

func encoded(t *testing.T, img image.Image) []byte {
	t.Helper()
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

// cleaned is what clean makes of img; it must be a grey PNG of the same size.
func cleaned(t *testing.T, img *image.Gray) *image.Gray {
	t.Helper()
	page, err := clean(t.Context(), encoded(t, img))
	if err != nil {
		t.Fatal(err)
	}
	decoded, err := png.Decode(bytes.NewReader(page.png))
	if err != nil {
		t.Fatal(err)
	}
	out, ok := decoded.(*image.Gray)
	if !ok || out.Rect != img.Rect {
		t.Fatalf("got a %T of %v, want a grey page of %v", decoded, decoded.Bounds(), img.Rect)
	}
	return out
}

func TestEvenPaperWhitensASlopeOfGrey(t *testing.T) {
	img := drawn(0, func(x, _ int) uint8 { return uint8(250 - 80*x/(drawnWidth-1)) }, 60)
	evenPaper(img)
	bars, paper := levels(img)
	if paper[0] <= 240 {
		t.Errorf("the darkest paper is %d, want over 240", paper[0])
	}
	if bars[1] >= 100 {
		t.Errorf("the brightest bar is %d, want under 100", bars[1])
	}
}

func TestEvenPaperDoesNotDarkenFaintInk(t *testing.T) {
	img := drawn(0, flat(205), 150)
	evenPaper(img)
	bars, paper := levels(img)
	if paper[0] <= 240 {
		t.Errorf("the darkest paper is %d, want over 240", paper[0])
	}
	if bars[0] < 170 || bars[1] > 200 {
		t.Errorf("the bars are %d to %d, want 170 to 200", bars[0], bars[1])
	}
}

func TestEvenPaperKeepsAnEmptyPageWhite(t *testing.T) {
	for name, level := range map[string]uint8{"white": 255, "grey": 128} {
		for _, noise := range []int{0, 3} {
			img := image.NewGray(image.Rect(0, 0, 300, 200))
			for i := range img.Pix {
				img.Pix[i] = level
			}
			if noise > 0 {
				img = noisy(img, noise)
			}
			evenPaper(img)
			if darkest := slices.Min(img.Pix); darkest < 200 || noise == 0 && darkest != 255 {
				t.Errorf("%s with noise of %d: the darkest pixel is %d", name, noise, darkest)
			}
		}
	}
}

// slightNoise gives the drawn page a grain of 1.75, once its paper is even.
const slightNoise = 5

func TestGrainTellsNoisyPagesApart(t *testing.T) {
	page := drawn(0, flat(230), 60)
	if got := grain(page); got >= 0.8 {
		t.Errorf("a clean page has %.2f, want under 0.8", got)
	}
	if got := grain(noisy(page, 20)); got <= grainy {
		t.Errorf("a noisy page has %.2f, want over %.1f", got, grainy)
	}
	slightly := noisy(page, slightNoise)
	evenPaper(slightly) // as clean does before it measures
	if got := grain(slightly); got <= grainy || got >= 2 {
		t.Errorf("a slightly noisy page has %.2f, want over %.1f and under 2", got, grainy)
	}
	if got := grain(image.NewGray(image.Rect(0, 0, 100, 100))); got != 0 {
		t.Errorf("a black page has %.2f, want 0", got)
	}
}

func TestCleanSoftensOnlyGrainyPages(t *testing.T) {
	page := drawn(0, flat(230), 60)
	grained := noisy(page, 20)
	soft := cleaned(t, grained)
	evenPaper(grained)
	if got, alone := grain(soft), grain(grained); got >= alone/2 {
		t.Errorf("the noisy page has a grain of %.2f, want under half of %.2f", got, alone)
	}

	slightly := noisy(page, slightNoise)
	soft = cleaned(t, slightly)
	evenPaper(slightly)
	if got, alone := grain(soft), grain(slightly); got >= alone {
		t.Errorf("the slightly noisy page has a grain of %.2f, want under %.2f", got, alone)
	}

	sharp := cleaned(t, page)
	evenPaper(page)
	if !bytes.Equal(sharp.Pix, page.Pix) {
		t.Error("the clean page has other pixels than after evenPaper")
	}
}

func TestSlantFindsHowFarToTurnBack(t *testing.T) {
	for _, degrees := range []float64{3, -1.5, 0.5, 8, -13, 19} {
		if got := slant(drawn(degrees, flat(255), 60)); math.Abs(got+degrees) > 0.2 {
			t.Errorf("a page turned by %.1f has %.1f, want %.1f", degrees, got, -degrees)
		}
	}
}

func TestSlantOverFiveDegreesHasToBeClearlyBetter(t *testing.T) {
	// A page with one block of this size, turned by 12 degrees.
	block := func(width, height int) *image.Gray {
		img := image.NewGray(image.Rect(0, 0, drawnWidth, drawnHeight))
		fill(img, img.Rect, 255)
		left, top := (drawnWidth-width)/2, (drawnHeight-height)/2
		fill(img, image.Rect(left, top, left+width, top+height), 30)
		return turn(img, 12)
	}
	// The best angle up to 20 degrees is -7.2, with 1.15 times the score of the best up to 5.
	if got := slant(block(16, 16)); math.Abs(got) > 5 {
		t.Errorf("a page with a small block has %.1f, want at most 5 either way", got)
	}
	// Here it has 2.16 times the score.
	if got := slant(block(60, 16)); math.Abs(got+12) > 0.5 {
		t.Errorf("a page with a long block has %.1f, want about -12", got)
	}
}

func TestCleanTurnsASlantedPageStraight(t *testing.T) {
	for _, degrees := range []float64{3, -1.5, 0.5, 8, -13} {
		out := cleaned(t, drawn(degrees, flat(255), 60))
		if got := slant(out); math.Abs(got) > 0.2 {
			t.Errorf("a page turned by %.1f still has %.1f", degrees, got)
		}
		if corner := out.Pix[0]; corner != 255 {
			t.Errorf("a page turned by %.1f has a corner of %d, want white", degrees, corner)
		}
	}
}

func TestCleanLeavesAStraightPage(t *testing.T) {
	page := drawn(0, flat(255), 60)
	if got := slant(page); math.Abs(got) >= 0.2 {
		t.Errorf("slant = %.1f, want under 0.2", got)
	}
	if got := slant(drawn(0, flat(255), 255)); got != 0 {
		t.Errorf("an empty page has a slant of %.1f, want 0", got)
	}
	out := cleaned(t, page)
	evenPaper(page)
	if !bytes.Equal(out.Pix, page.Pix) {
		t.Error("the page was turned")
	}
}

func TestCleanClearsTheDotsOfAPageOfContents(t *testing.T) {
	made := func(img *image.Gray) *cleanedPage {
		t.Helper()
		page, err := clean(t.Context(), encoded(t, img))
		if err != nil {
			t.Fatal(err)
		}
		return page
	}
	whole, words := dottedPage(func(words, dots *image.Gray) { drawContents(words, dots, 100, 0, 12, 50, 700) })
	got := made(whole)
	if !got.list {
		t.Error("the page is no list")
	}
	if !bytes.Equal(got.png, made(words).png) {
		t.Error("the page isn't the one without dots")
	}
	if made(drawn(0, flat(255), 60)).list {
		t.Error("a page of bars is a list")
	}
}

func TestCleanPutsATransparentPageOnWhite(t *testing.T) {
	page, err := clean(t.Context(), encoded(t, image.NewNRGBA(image.Rect(0, 0, 100, 100))))
	if err != nil {
		t.Fatal(err)
	}
	img, err := png.Decode(bytes.NewReader(page.png))
	if err != nil {
		t.Fatal(err)
	}
	if darkest := slices.Min(img.(*image.Gray).Pix); darkest != 255 {
		t.Errorf("the darkest pixel is %d, want 255", darkest)
	}
}

func TestCleanRefusesWhatItCannotRead(t *testing.T) {
	var whole bytes.Buffer
	if err := jpeg.Encode(&whole, drawn(0, flat(255), 60), nil); err != nil {
		t.Fatal(err)
	}
	tests := map[string]struct {
		page []byte
		want error
	}{
		"a cut JPEG":        {whole.Bytes()[:whole.Len()/2], ErrImage},
		"text":              {[]byte("hello"), ErrImage},
		"5,000 x 5,000":     {pngHeader(5000, 5000), errPixels},
		"the limit, no end": {pngHeader(5000, 4000), ErrImage},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			if _, err := clean(t.Context(), tt.page); !errors.Is(err, tt.want) {
				t.Errorf("err = %v, want %v", err, tt.want)
			}
		})
	}
}

func TestCleanTakesATinyPage(t *testing.T) {
	page, err := clean(t.Context(), pngPage(t, 10, 10))
	if err != nil {
		t.Fatal(err)
	}
	c, err := png.DecodeConfig(bytes.NewReader(page.png))
	if err != nil || c.Width != 10 || c.Height != 10 {
		t.Errorf("got %d x %d, %v, want 10 x 10", c.Width, c.Height, err)
	}
}

func TestCleanEndsWithItsContext(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := clean(ctx, pngPage(t, 100, 100)); !errors.Is(err, context.Canceled) {
		t.Errorf("err = %v, want Canceled", err)
	}
}

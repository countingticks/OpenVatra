package ocr

import (
	"bytes"
	"image"
	"image/color"
	"image/draw"
	"image/png"
	"testing"
)

// textPage is a white page of 1000 x 900 with lines of 8 words, and the places of the words, line by line.
func textPage(lines int) (*image.Gray, [][]image.Rectangle) {
	img := image.NewGray(image.Rect(0, 0, 1000, 900))
	fill(img, img.Rect, 255)
	words := make([][]image.Rectangle, lines)
	for l := range lines {
		for w := range 8 {
			left, top := 100+98*w, 60+45*l
			for letter := range 5 {
				fill(img, image.Rect(left+16*letter, top, left+16*letter+10, top+16), 30)
			}
			words[l] = append(words[l], image.Rect(left, top, left+74, top+16))
		}
	}
	return img, words
}

func fill(img *image.Gray, area image.Rectangle, level uint8) {
	draw.Draw(img, area, image.NewUniform(color.Gray{Y: level}), image.Point{}, draw.Src)
}

func pngOf(t *testing.T, img image.Image) []byte {
	t.Helper()
	var out bytes.Buffer
	if err := png.Encode(&out, img); err != nil {
		t.Fatal(err)
	}
	return out.Bytes()
}

// allOf is the words of all these lines, one after the other.
func allOf(lines [][]image.Rectangle) []image.Rectangle {
	var words []image.Rectangle
	for _, line := range lines {
		words = append(words, line...)
	}
	return words
}

func TestMissed(t *testing.T) {
	sixteen, words := textPage(16)
	four, _ := textPage(4)
	three, _ := textPage(3)

	decorated, one := textPage(1)
	for y := 300; y < 700; y++ {
		for x := 200; x < 600; x++ {
			decorated.SetGray(x, y, color.Gray{Y: uint8(x * y % 200)})
		}
	}
	fill(decorated, image.Rect(100, 800, 900, 812), 0)

	empty, _ := textPage(0)
	tiny := image.NewGray(image.Rect(0, 0, 10, 10))

	tests := map[string]struct {
		page  *image.Gray
		words []image.Rectangle
		want  bool
	}{
		"all words read":                 {sixteen, allOf(words), false},
		"one line left out":              {sixteen, allOf(words[1:]), false},
		"two lines left out":             {sixteen, allOf(words[2:]), true},
		"16 lines and no words":          {sixteen, nil, true},
		"4 lines and no words":           {four, nil, true},
		"3 lines and no words":           {three, nil, false},
		"a picture and a solid bar":      {decorated, allOf(one), false},
		"an empty page":                  {empty, nil, false},
		"an empty page with words":       {empty, allOf(words), false},
		"a page too small to have lines": {tiny, nil, false},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			got, err := missed(pngOf(t, tt.page), tt.words)
			if err != nil {
				t.Fatal(err)
			}
			if got != tt.want {
				t.Errorf("got %v, want %v", got, tt.want)
			}
		})
	}
}

func TestMissedRefusesWhatIsNoPicture(t *testing.T) {
	if got, err := missed([]byte("no picture"), nil); err == nil {
		t.Errorf("got %v, want an error", got)
	}
}

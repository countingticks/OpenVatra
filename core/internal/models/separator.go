package models

import (
	"bufio"
	"errors"
	"io"
	"os"
)

// Separator is the text of the model's end token, which stands between texts that are counted in one go; "" when the
// file names none. path is the first file of a split model. It reads the whole vocabulary: keep the answer.
func Separator(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", errors.New("can't open the file")
	}
	defer f.Close()
	return readSeparator(f)
}

func readSeparator(r io.Reader) (string, error) {
	g := &ggufReader{r: bufio.NewReaderSize(r, 1<<16)}
	_, count, err := g.start()
	if err != nil {
		return "", err
	}
	id := int64(-1)
	var tokens []string
	for range count {
		key, err := g.str()
		if err != nil {
			return "", err
		}
		t, err := g.u32()
		if err != nil {
			return "", err
		}
		switch {
		case key == "tokenizer.ggml.eos_token_id":
			v, ok, err := g.readInt(t)
			if err != nil {
				return "", err
			}
			if ok {
				id = v
			}
		case key == "tokenizer.ggml.tokens" && t == typeArray:
			if tokens, err = g.readStrings(); err != nil {
				return "", err
			}
		default:
			if err := g.skipValue(t); err != nil {
				return "", err
			}
		}
		if id >= 0 && tokens != nil {
			break
		}
	}
	if id < 0 || id >= int64(len(tokens)) {
		return "", nil
	}
	return tokens[id], nil
}

// readStrings reads an array; one of anything but strings is skipped and gives none.
func (g *ggufReader) readStrings() ([]string, error) {
	et, err := g.u32()
	if err != nil {
		return nil, err
	}
	count, err := g.u64()
	if err != nil {
		return nil, err
	}
	if et != typeString {
		return nil, g.skipElements(et, count)
	}
	var list []string // grown as it is read: a lying count allocates nothing
	for range count {
		s, err := g.str()
		if err != nil {
			return nil, err
		}
		list = append(list, s)
	}
	return list, nil
}

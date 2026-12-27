// Command fake-tokenize stands in for llama-tokenize.exe in tests: no model, only its way of reading stdin and of
// answering. "<end>" is its special token, with the id 1; a line break is 2, a carriage return 3 and every word 4.
// The model argument's file name picks how it behaves:
//
//	slow.gguf     never answers
//	fail.gguf     ends with an error
//	rubbish.gguf  answers something else than a list, the text in it
//	swallow.gguf  drops the space after a special token, as some tokenizers do
//
// Beside the model it writes <model>.starts, one JSON line per start, and <model>.overlap when two run at once.
package main

import (
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// start is one line of <model>.starts.
type start struct {
	PID  int      `json:"pid"`
	Args []string `json:"args"`
	Env  []string `json:"env"`
}

const special = "<end>"

func main() {
	args := os.Args[1:]
	model := args[1] // -m <model>
	running := model + ".running"
	lock, err := os.OpenFile(running, os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		must(os.WriteFile(model+".overlap", nil, 0o600))
	}
	line, err := json.Marshal(start{os.Getpid(), args, os.Environ()})
	must(err)
	f, err := os.OpenFile(model+".starts", os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	must(err)
	_, err = f.Write(append(line, '\n'))
	must(err)
	must(f.Close())

	text := readText()
	time.Sleep(20 * time.Millisecond) // so that two starts at once would meet
	name := filepath.Base(model)
	if name == "slow.gguf" {
		time.Sleep(time.Hour)
	}
	lock.Close()
	os.Remove(running)
	switch name {
	case "fail.gguf":
		fmt.Fprintln(os.Stderr, "can't read", text)
		os.Exit(3)
	case "rubbish.gguf":
		fmt.Println("tokens of", text)
		return
	}
	list, err := json.Marshal(tokenize(text, name == "swallow.gguf"))
	must(err)
	fmt.Println(strings.ReplaceAll(string(list), ",", ", "))
}

// readText reads stdin as a Windows program does in text mode.
func readText() string {
	data, err := io.ReadAll(os.Stdin)
	must(err)
	text, _, _ := strings.Cut(string(data), "\x1a")
	return strings.ReplaceAll(text, "\r\n", "\n")
}

func tokenize(text string, swallow bool) []int {
	ids := []int{}
	for text != "" {
		rest, found := strings.CutPrefix(text, special)
		switch {
		case found:
			ids, text = append(ids, 1), rest
			if swallow {
				text = strings.TrimLeft(text, " \r\n")
			}
		case text[0] == '\n':
			ids, text = append(ids, 2), text[1:]
		case text[0] == '\r':
			ids, text = append(ids, 3), text[1:]
		case text[0] == ' ':
			text = text[1:]
		default:
			end := len(text)
			if i := strings.IndexAny(text, " \r\n"); i >= 0 {
				end = i
			}
			if i := strings.Index(text[:end], special); i >= 0 {
				end = i
			}
			ids, text = append(ids, 4), text[end:]
		}
	}
	return ids
}

func must(err error) {
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

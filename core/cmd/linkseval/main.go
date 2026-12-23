// Command linkseval measures which sentences of recorded answers get linked with a passage of their files, and which of
// those links are wrong. It is a dev tool behind `npm run eval:links`: not bundled, not run by CI.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"net/url"
	"os"
	"strings"
)

func main() {
	os.Exit(run(os.Args[1:], os.Stdout, os.Stderr))
}

const usage = `usage: linkseval [--set dir] [--embed-model name]
       linkseval --record --llm <url> --model <name> --embed <url> --embed-model <name>
       linkseval --mark
       linkseval --sample <n> [--seed <n>]
       linkseval --parts <n> [--seed <n>] [--embed-model name]
the servers have to be on http://127.0.0.1 or http://localhost`

func run(args []string, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("linkseval", flag.ContinueOnError)
	fs.SetOutput(stderr)
	dir := fs.String("set", "../private/eval/links", "folder of files, questions, marked answers and vectors")
	record := fs.Bool("record", false, "ask the questions without an answer and embed what has no vector")
	llm := fs.String("llm", "", "base URL of a local OpenAI-compatible server with the chat model")
	model := fs.String("model", "", "the chat model's name")
	embed := fs.String("embed", "", "base URL of a local OpenAI-compatible server with the embedding model")
	embedModel := fs.String("embed-model", "", "the embedding model's name; to measure, only needed when the set has several")
	mark := fs.Bool("mark", false, "print the sentences that still have to be marked, with the files' passages")
	sample := fs.Int("sample", 0, "print this many marked sentences drawn at random")
	parts := fs.Int("parts", 0, "print how much of the linked sentences turns grey, and this many of them drawn at random")
	seed := fs.Int64("seed", 1, "another seed draws other sentences")
	if err := fs.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return 0
		}
		return 2
	}
	sampling, parting := false, false
	fs.Visit(func(f *flag.Flag) {
		sampling, parting = sampling || f.Name == "sample", parting || f.Name == "parts"
	})
	modes := 0
	for _, on := range []bool{*record, *mark, sampling, parting} {
		if on {
			modes++
		}
	}
	if modes > 1 || fs.NArg() > 0 || sampling && *sample < 1 || parting && *parts < 1 ||
		*record && (*model == "" || *embedModel == "" || !local(*llm) || !local(*embed)) {
		fmt.Fprintln(stderr, usage)
		return 2
	}

	s, err := loadSet(*dir)
	if err != nil {
		fmt.Fprintln(stderr, err)
		return 1
	}
	switch {
	case *record:
		r := recorder{set: s, llm: newServer(*llm, *model), embed: newServer(*embed, *embedModel), log: stderr}
		if err := r.record(context.Background()); err != nil {
			fmt.Fprintln(stderr, err)
			return 1
		}
	case *mark:
		writeUnmarked(stdout, s)
	case sampling:
		writeSample(stdout, s, *sample, *seed)
	default:
		cases, problems := s.cases(*embedModel)
		if len(problems) > 0 {
			fmt.Fprintf(stderr, "the set can't be measured:\n%s\n", strings.Join(problems, "\n"))
			return 1
		}
		if parting {
			writeParts(stdout, cases, *parts, *seed)
		} else {
			writeReport(stdout, cases)
		}
	}
	return 0
}

// local says whether base is a server on this PC: the files' text goes nowhere else.
func local(base string) bool {
	u, err := url.Parse(base)
	return err == nil && u.Scheme == "http" && u.User == nil && (u.Hostname() == "127.0.0.1" || u.Hostname() == "localhost")
}

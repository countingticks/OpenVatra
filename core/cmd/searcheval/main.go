// Command searcheval replays recorded web searches through the pipeline a chat uses and prints how often the block
// the model reads holds the answer. It is a dev tool behind `npm run eval:search`: not bundled, not run by CI.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"strings"
	"time"

	"github.com/countingticks/openvatra/core/internal/web"
)

const defaultContext = 32768

// keyVar holds the key of the --llm server; a flag would leave it in the shell's history.
const keyVar = "OPENVATRA_API_KEY"

func main() {
	os.Exit(run(os.Args[1:], os.Stdout, os.Stderr))
}

// env is what the tool reaches outside the fixtures; tests replace it.
type env struct {
	searcher web.Searcher
	get      func(ctx context.Context, url string) (web.Raw, error)
	pause    time.Duration
}

func run(args []string, stdout, stderr io.Writer) int {
	return runWith(args, stdout, stderr, env{
		searcher: web.NewDuckDuckGo("", nil, userAgent),
		get:      web.NewFetcher(web.FetchConfig{UserAgent: userAgent}).Get,
		pause:    searchPause,
	})
}

func runWith(args []string, stdout, stderr io.Writer, e env) int {
	fs := flag.NewFlagSet("searcheval", flag.ContinueOnError)
	fs.SetOutput(stderr)
	dir := fs.String("fixtures", "../private/eval/search", "folder of recorded questions, searches and pages")
	only := fs.String("only", "", "comma-separated question ids")
	ctxSize := fs.Int("context", defaultContext, "context size in tokens; the block may use a fifth of it")
	recordFlag := fs.Bool("record", false, "search the web for the questions without a recording and save it")
	queriesMode := fs.String("queries", "", "live: print the queries the model writes now; nothing is searched or saved")
	repeat := fs.Int("repeat", 1, "how often --queries live asks for each question; answers vary")
	llmBase := fs.String("llm", "", "base URL of a local OpenAI-compatible server, without /v1")
	model := fs.String("model", "", "model name to ask for queries")
	if err := fs.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return 0
		}
		return 2
	}
	live := *queriesMode == "live"
	if (*queriesMode != "" && !live) || (*recordFlag && live) || *repeat < 1 || ((*recordFlag || live) && (*llmBase == "" || *model == "")) {
		fmt.Fprintln(stderr, "usage: searcheval [--fixtures dir] [--only ids] [--context n]\n"+
			"       searcheval --record --llm <url> --model <name>\n"+
			"       searcheval --queries live [--repeat n] --llm <url> --model <name>\n"+
			"the server's key, if it asks for one: "+keyVar)
		return 2
	}

	fx, err := loadFixtures(*dir)
	if err != nil {
		fmt.Fprintln(stderr, err)
		return 1
	}
	questions := fx.questions
	if *only != "" {
		var kept []question
		for _, id := range strings.Split(*only, ",") {
			id = strings.TrimSpace(id)
			q, ok := fx.find(id)
			if !ok {
				fmt.Fprintln(stderr, "unknown question: "+id)
				return 1
			}
			kept = append(kept, q)
		}
		questions = kept
	}
	if *recordFlag || live {
		r := &recorder{llm: newLLM(*llmBase, *model, os.Getenv(keyVar)), searcher: e.searcher, get: e.get, pause: e.pause}
		if live {
			return r.live(context.Background(), questions, *repeat, stdout, stderr)
		}
		return r.record(context.Background(), fx, questions, stderr)
	}
	return replayAll(questions, fx, *ctxSize, stdout, stderr)
}

package budget

import (
	"cmp"
	"slices"
	"strings"

	"github.com/countingticks/openvatra/core/internal/event"
	"github.com/countingticks/openvatra/core/internal/passages"
)

const (
	recallHeading = "Earlier in this conversation (use it only if it helps):"
	maxRecalled   = 3
)

// Recall is the passages of earlier that match query, each labelled "User: " or "Assistant: ", in conversation order.
// limit is the most tokens (estimated) their block may cost, heading included.
func Recall(query string, earlier []Message, limit int) []string {
	terms := passages.Terms(query)
	if len(terms) == 0 || limit <= 0 {
		return nil
	}
	wanted := map[string]bool{}
	for _, t := range terms {
		wanted[t] = true
	}

	var labelled []string
	var docs [][]string
	for _, m := range earlier {
		var label string
		switch m.Role {
		case "user":
			label = "User: "
		case "assistant":
			label = "Assistant: "
		default:
			continue
		}
		text, ok := ownText(m)
		if !ok {
			continue
		}
		for _, p := range passages.Split(text) {
			labelled = append(labelled, label+p.Text)
			docs = append(docs, passages.Terms(p.Text))
		}
	}

	scores := passages.NewBM25(docs).Score(terms)
	var ranked []int
	for i, d := range docs {
		held := map[string]bool{}
		for _, t := range d {
			if wanted[t] {
				held[t] = true
			}
		}
		if len(held) >= min(2, len(wanted)) {
			ranked = append(ranked, i)
		}
	}
	slices.SortFunc(ranked, func(a, b int) int {
		return cmp.Or(cmp.Compare(scores[b], scores[a]), cmp.Compare(b, a)) // a tie goes to the later one
	})

	var kept []int
	var out []string
	for _, i := range ranked {
		if len(kept) == maxRecalled {
			break
		}
		if EstimateTokens(recallBlock(append(slices.Clip(out), labelled[i]))) <= limit {
			kept, out = append(kept, i), append(out, labelled[i])
		}
	}
	slices.Sort(kept)
	out = nil
	for _, i := range kept {
		out = append(out, labelled[i])
	}
	return out
}

// recallBlock is the block for the prompt: recallHeading and the passages, joined by blank lines; "" for none.
func recallBlock(passages []string) string {
	if len(passages) == 0 {
		return ""
	}
	return recallHeading + "\n\n" + strings.Join(passages, "\n\n")
}

// ownText is m's quotes and typed text, or an answer's text: sentText without its files, images and prompts, which
// are the same words in every message that names them.
func ownText(m Message) (string, bool) {
	m.Files, m.Images = nil, nil
	m.Parts = slices.DeleteFunc(slices.Clone(m.Parts), func(p event.MessagePart) bool { return p.Kind == "prompt" })
	return sentText(m, true)
}

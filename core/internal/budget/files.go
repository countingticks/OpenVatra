package budget

import (
	"cmp"
	"fmt"
	"slices"
	"strings"

	"github.com/countingticks/openvatra/core/internal/rag"
)

const (
	passagesHeading = "From the attached files (only the parts that match, not the whole text):"
	projectHeading  = "From the project's files (only the parts that match, not the whole text):"
)

// projectCap is the most tokens the project's block may cost (decision 307).
const projectCap = 4000

// searchedLine is what stands for a searched file in its message.
func searchedLine(name string) string {
	return "[file: " + name + ", too long to include whole; the parts that match a question are given with it]"
}

// systemCost is what the system message costs without the summary.
func systemCost(in Input) int {
	return in.Counts.text(in.Fixed).tokens() + perMessageTokens
}

// systemText is the whole system message.
func systemText(in Input) string {
	if in.Summary == nil {
		return in.Fixed
	}
	return in.Fixed + summaryHeading + in.Summary.Text
}

// summaryCost is what the summary adds to the system message; 0 without one.
func summaryCost(in Input) int {
	if in.Summary == nil {
		return 0
	}
	whole, counted := in.Counts.Texts[systemText(in)]
	fixed, ok := in.Counts.Texts[in.Fixed]
	if counted && (ok || in.Fixed == "") {
		return whole - fixed
	}
	return EstimateTokens(summaryHeading + in.Summary.Text)
}

// textWithoutFiles is m's text as sent without the blocks of its files, as it is counted; "" = none, and for a tool's
// result, which is never counted.
func textWithoutFiles(m Message, imageParts bool) string {
	if m.Role == "tool" {
		return ""
	}
	m.Files = nil
	text, _ := sentText(m, imageParts)
	if strings.TrimSpace(text) == "" {
		return ""
	}
	return text
}

// sentUser reports whether m is a user message the model reads.
func sentUser(m Message) bool {
	return m.Role == "user" && !m.Retracted && !m.Failed
}

// MarkSearched is in.Messages with Searched set on the files that are not sent whole. It copies what it changes.
//
// Whole files share half of Room, or what the fixed part and the last message leave of it when that is less, so
// files alone never make a message too long. The newest message's files come first, its cheapest first.
func MarkSearched(in Input, w Window) []Message {
	msgs := slices.Clone(in.Messages)
	left := max(min(w.Room/2, w.Room-systemCost(in)-ownCost(in)), 0)
	for i := len(msgs) - 1; i >= 0; i-- {
		if !sentUser(msgs[i]) || len(msgs[i].Files) == 0 {
			continue
		}
		files := slices.Clone(msgs[i].Files)
		msgs[i].Files = files
		costs := make([]int, len(files))
		var order []int
		for j := range files {
			files[j].Searched = false
			if !files[j].Gone {
				costs[j] = in.Counts.text(FileBlock(files[j].Name, files[j].Text)).tokens()
				order = append(order, j)
			}
		}
		slices.SortStableFunc(order, func(a, b int) int { return cmp.Compare(costs[a], costs[b]) })
		for _, j := range order {
			if costs[j] <= left {
				left -= costs[j]
			} else {
				files[j].Searched = true
			}
		}
	}
	return msgs
}

// ownCost is what the last message costs with none of its files whole; 0 when it is not a user message that is sent.
func ownCost(in Input) int {
	n := len(in.Messages)
	if n == 0 || !sentUser(in.Messages[n-1]) {
		return 0
	}
	last := in.Messages[n-1]
	last.Files = slices.Clone(last.Files)
	for i := range last.Files {
		last.Files[i].Searched = true
	}
	imageParts := imageWindow(in.Messages, in.Vision)[n-1]
	text, _ := sentText(last, imageParts)
	size := EstimateTokens(joinBlocks(text, in.Search)) + perMessageTokens +
		in.Counts.more(textWithoutFiles(last, imageParts)) + in.Counts.more(in.Search)
	if imageParts {
		size += in.Counts.images(last.Images).tokens()
	}
	return size
}

// SearchRoom is the most tokens the web results block may take: SearchCap, or what the system prompt and the last message leave of
// Room when that is less; never below 0.
func (in Input) SearchRoom(w Window) int {
	in.Search = ""
	return max(min(w.SearchCap, w.Room-systemCost(in)-ownCost(in)), 0)
}

// carriedIDs is the ids of m's searched files, in order.
func carriedIDs(m Message) []string {
	var ids []string
	for _, f := range m.Files {
		if f.Searched {
			ids = append(ids, f.ID)
		}
	}
	return ids
}

// wholeFiles is the ids of the files whose text is whole in a message that is sent, each once, in conversation order.
func wholeFiles(msgs []Message) []string {
	var ids []string
	for _, m := range msgs {
		if !sentUser(m) {
			continue
		}
		for _, f := range m.Files {
			if !f.Gone && !f.Searched && !slices.Contains(ids, f.ID) {
				ids = append(ids, f.ID)
			}
		}
	}
	return ids
}

// fromStart is a project's passages in the order filePassages tries them: as ranked, and after those the ones of the
// named files that don't match, from each file's start on.
func fromStart(ranked []rag.Passage, named []string) []rag.Passage {
	var out, rest []rag.Passage
	for _, p := range ranked {
		if !p.Match && slices.Contains(named, p.DocID) {
			rest = append(rest, p)
		} else {
			out = append(out, p)
		}
	}
	slices.SortFunc(rest, func(a, b rag.Passage) int { return cmp.Or(cmp.Compare(a.Ord, b.Ord), cmp.Compare(a.Doc, b.Doc)) })
	return append(out, rest...)
}

// filePassages is the block of the passages to send under heading, "" for none. carried are the ids of the searched files of the
// message being answered: their first passages come before anything else, and their others are given matching or
// not. The block's estimate is at most limit. It also returns the ids of the files that gave a passage, in the block's
// order.
func filePassages(heading string, ranked []rag.Passage, carried []string, limit int) (string, []string) {
	total := map[string]int{}
	for _, p := range ranked {
		total[p.DocID]++
	}
	var try []rag.Passage
	for _, id := range carried {
		if i := slices.IndexFunc(ranked, func(p rag.Passage) bool { return p.DocID == id && p.Ord == 0 }); i >= 0 {
			try = append(try, ranked[i])
		}
	}
	for _, p := range ranked {
		if p.Match || slices.Contains(carried, p.DocID) {
			try = append(try, p)
		}
	}

	type place struct{ doc, ord int }
	taken := map[place]bool{}
	count := map[string]int{} // passages taken per file
	var kept []rag.Passage
	// Each piece is rounded up on its own, so the sum is never under the whole block's estimate.
	used := EstimateTokens(heading)
	for _, p := range try {
		if taken[place{p.Doc, p.Ord}] {
			continue
		}
		cost := EstimateTokens("\n\n" + labelled(p))
		if count[p.DocID] == 0 {
			cost += EstimateTokens("\n\n" + countLine(total[p.DocID], total[p.DocID], p.Name))
		}
		if used+cost > limit {
			continue
		}
		used += cost
		taken[place{p.Doc, p.Ord}] = true
		count[p.DocID]++
		kept = append(kept, p)
	}
	if len(kept) == 0 {
		return "", nil
	}

	slices.SortFunc(kept, func(a, b rag.Passage) int { return cmp.Or(cmp.Compare(a.Doc, b.Doc), cmp.Compare(a.Ord, b.Ord)) })
	blocks := []string{heading}
	var ids []string
	for i, p := range kept {
		blocks = append(blocks, labelled(p))
		if i == len(kept)-1 || kept[i+1].Doc != p.Doc {
			blocks = append(blocks, countLine(count[p.DocID], total[p.DocID], p.Name))
			ids = append(ids, p.DocID)
		}
	}
	return strings.Join(blocks, "\n\n"), ids
}

// labelled is p under a line that says where it is from: "[report.pdf · page 12 · # A › ## B]", the parts it has.
func labelled(p rag.Passage) string {
	label := p.Name
	if p.Page != 0 {
		label += fmt.Sprintf(" · page %d", p.Page)
	}
	if p.Heading != "" {
		label += " · " + p.Heading
	}
	return "[" + label + "]\n" + p.Text
}

// countLine tells the model that it didn't read the whole file.
func countLine(taken, all int, name string) string {
	return fmt.Sprintf("(%d of %d passages of %s)", taken, all, name)
}

// sameFiles reports whether the files of msgs are whole or searched as they were for the known answer.
func sameFiles(msgs []Message, known Known) bool {
	for _, m := range msgs {
		if !sentUser(m) {
			continue
		}
		for _, f := range m.Files {
			if !f.Gone && f.Searched != slices.Contains(known.Searched, f.ID) {
				return false
			}
		}
	}
	return true
}

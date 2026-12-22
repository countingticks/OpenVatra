package budget

import (
	"cmp"
	"slices"
)

// searchedLine is what stands for a searched file in its message.
func searchedLine(name string) string {
	return "[file: " + name + ", too long to include whole; the parts that match a question are given with it]"
}

// systemCost is what the system message costs without the summary.
func systemCost(in Input) int {
	fixed := in.FixedTokens
	if fixed == 0 {
		fixed = EstimateTokens(in.Fixed)
	}
	return fixed + perMessageTokens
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
				costs[j] = EstimateTokens(FileBlock(files[j].Name, files[j].Text))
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
	cost := EstimateTokens(joinBlocks(text, in.Search)) + perMessageTokens
	if imageParts {
		cost += ImageTokens * len(last.Images)
	}
	return cost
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

package budget

import (
	"strings"
	"testing"
)

func TestEstimateTokens(t *testing.T) {
	t.Run("EstimateTokens rounds up", func(t *testing.T) {
		for in, want := range map[string]int{
			"": 0, "abcdefg": 2, "abcdefgh": 3, strings.Repeat("x", 35): 10, "ăîș": 1,
			"1234567": 7, "a1": 2, "日本語": 2, "你好吗啊": 3, "한국어": 2, "１２３": 2, "、。": 2, "привет!": 2,
			strings.Repeat("x", 21): 6, strings.Repeat("x", 2100): 600,
		} {
			if got := EstimateTokens(in); got != want {
				t.Errorf("EstimateTokens(%q) = %d, want %d", in, got, want)
			}
		}
	})
}

func TestHeadAndTailRunes(t *testing.T) {
	text := []rune("aaaaaaa777")
	for _, c := range []struct{ tokens, head, tail int }{{3, 8, 3}, {2, 7, 2}, {0, 0, 0}, {100, 10, 10}} {
		if head, tail := headRunes(text, c.tokens), tailRunes(text, c.tokens); head != c.head || tail != c.tail {
			t.Errorf("%d tokens: head %d, tail %d; want %d, %d", c.tokens, head, tail, c.head, c.tail)
		}
	}
}

func TestFileBlockFenceIsLongerThanAnyInside(t *testing.T) {
	for name, tc := range map[string]struct{ text, want string }{
		"plain text gets 4": {"hello\nworld", "File: a.md\n````\nhello\nworld\n````"},
		"5 backticks get 6": {"x ````` y ``` z", "File: a.md\n``````\nx ````` y ``` z\n``````"},
	} {
		t.Run(name, func(t *testing.T) {
			if got := FileBlock("a.md", tc.text); got != tc.want {
				t.Errorf("FileBlock = %q, want %q", got, tc.want)
			}
		})
	}
}

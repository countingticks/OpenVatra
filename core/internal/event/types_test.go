package event

import (
	"encoding/json"
	"slices"
	"testing"
)

func TestInputParts(t *testing.T) {
	file := Attachment{ID: "a1", Kind: "text", Name: "a.txt", Size: 3, Mime: "text/plain", Tokens: 2}
	tests := []struct {
		name   string
		text   string
		quotes []Quote
		files  []Attachment
		want   []MessagePart
	}{
		{"with a quote", "t", []Quote{{Text: "q"}}, nil, []MessagePart{{Kind: "quote", Text: "q"}, {Kind: "text", Text: "t"}}},
		{"InputParts puts every quote first, in order", "t", []Quote{{Text: "q1"}, {Text: "q2"}}, nil,
			[]MessagePart{{Kind: "quote", Text: "q1"}, {Kind: "quote", Text: "q2"}, {Kind: "text", Text: "t"}}},
		{"InputParts puts the reply on its quote part, and leaves a blank text out", " ", []Quote{{Text: "q", Reply: "why?"}}, nil,
			[]MessagePart{{Kind: "quote", Text: "q", Reply: "why?"}}},
		{"without", "t", nil, nil, []MessagePart{{Kind: "text", Text: "t"}}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := InputParts(tt.text, tt.quotes, nil, tt.files); !slices.Equal(got, tt.want) {
				t.Errorf("InputParts = %v, want %v", got, tt.want)
			}
		})
	}
	t.Run("InputParts puts attachments first, then quotes, then the text", func(t *testing.T) {
		got := InputParts("t", []Quote{{Text: "q"}}, nil, []Attachment{file, {ID: "a2", Name: "b.md"}})
		kinds := []string{}
		for _, p := range got {
			kinds = append(kinds, p.Kind)
		}
		if !slices.Equal(kinds, []string{"attachment", "attachment", "quote", "text"}) {
			t.Fatalf("kinds = %v", kinds)
		}
		if got[0].Attachment == nil || *got[0].Attachment != file || got[0].Text != "" || got[1].Attachment.ID != "a2" {
			t.Errorf("attachment parts = %+v, %+v", got[0], got[1])
		}
	})
}

func TestInputPartsWithPrompts(t *testing.T) {
	got := InputParts("t", []Quote{{Text: "q"}}, []UsedPrompt{{Name: "a", Text: "A."}, {Name: "b", Text: "B."}},
		[]Attachment{{ID: "a1", Name: "a.txt"}})
	kinds := []string{}
	for _, p := range got {
		kinds = append(kinds, p.Kind)
	}
	if !slices.Equal(kinds, []string{"attachment", "quote", "prompt", "prompt", "text"}) {
		t.Fatalf("kinds = %v", kinds)
	}
	if got[2].Name != "a" || got[2].Text != "A." || got[3].Name != "b" || got[3].Text != "B." {
		t.Errorf("prompt parts = %+v, %+v", got[2], got[3])
	}
}

func TestPromptsOf(t *testing.T) {
	t.Run("PromptsOf gives back what InputParts stored, in order", func(t *testing.T) {
		want := []UsedPrompt{{Name: "b", Text: "B."}, {Name: "a", Text: "A."}}
		if got := PromptsOf(InputParts("t", []Quote{{Text: "q"}}, want, nil)); !slices.Equal(got, want) {
			t.Errorf("PromptsOf = %v, want %v", got, want)
		}
	})
	t.Run("nil without prompts", func(t *testing.T) {
		if got := PromptsOf(InputParts("t", nil, nil, nil)); got != nil {
			t.Errorf("PromptsOf without prompts = %v", got)
		}
	})
}

func TestInputWords(t *testing.T) {
	prompts := []UsedPrompt{{Name: "summary", Text: "Sum up."}, {Name: "rezumă", Text: "Rezumă."}}
	for _, tt := range []struct {
		name    string
		text    string
		prompts []UsedPrompt
		want    string
	}{
		{"one name", "/summary", prompts, "Sum up."},
		{"two names", "/summary /rezumă", prompts, "Sum up.\n\nRezumă."},
		{"capitals and punctuation", "/Summary, /REZUMĂ!", prompts, "Sum up.\n\nRezumă."},
		{"a word after the name", "/summary the notes", prompts, "/summary the notes"},
		{"a name of no prompt", "/summary /other", prompts, "/summary /other"},
		{"blank", "", prompts, ""},
		{"without prompt parts", "/summary", nil, "/summary"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			if got := InputWords(InputParts(tt.text, nil, tt.prompts, nil)); got != tt.want {
				t.Errorf("InputWords = %q, want %q", got, tt.want)
			}
		})
	}
}

func TestAttachmentsOf(t *testing.T) {
	t.Run("AttachmentsOf round-trips what InputParts stored, in order", func(t *testing.T) {
		want := []Attachment{{ID: "a1", Kind: "text", Name: "a.txt", Size: 3, Mime: "text/plain", Tokens: 2}, {ID: "a2", Name: "b.md"}}
		if got := AttachmentsOf(InputParts("t", []Quote{{Text: "q"}}, nil, want)); !slices.Equal(got, want) {
			t.Errorf("AttachmentsOf = %v, want %v", got, want)
		}
	})
	t.Run("nil without attachments", func(t *testing.T) {
		if got := AttachmentsOf(InputParts("t", nil, nil, nil)); got != nil {
			t.Errorf("AttachmentsOf without attachments = %v", got)
		}
	})
}

func TestQuotesOf(t *testing.T) {
	t.Run("QuotesOf lists the quote parts in order, with their replies", func(t *testing.T) {
		want := []Quote{{Text: "q1", Reply: "r1"}, {Text: "q2"}}
		if got := QuotesOf(InputParts("t", want, nil, nil)); !slices.Equal(got, want) {
			t.Errorf("QuotesOf = %v, want %v", got, want)
		}
	})
	t.Run("nil without a quote", func(t *testing.T) {
		if got := QuotesOf(InputParts("t", nil, nil, nil)); got != nil {
			t.Errorf("QuotesOf without a quote = %q", got)
		}
	})
}

func TestSearchShapes(t *testing.T) {
	t.Run("input.received has a search key only when the input asks", func(t *testing.T) {
		for _, tt := range []struct{ search, want string }{
			{"", `{"chatId":"c1","text":"t","requestId":"r"}`},
			{"always", `{"chatId":"c1","text":"t","requestId":"r","search":"always"}`},
		} {
			b, err := json.Marshal(InputReceived{ChatID: "c1", Text: "t", RequestID: "r", Search: tt.search})
			if err != nil {
				t.Fatal(err)
			}
			if string(b) != tt.want {
				t.Errorf("search %q: %s, want %s", tt.search, b, tt.want)
			}
		}
	})
	t.Run("chat.options without search decodes to false", func(t *testing.T) {
		var got ChatOptions
		if err := json.Unmarshal([]byte(`{"thinking":true,"effort":"medium","preset":"default","instructions":""}`), &got); err != nil {
			t.Fatal(err)
		}
		if got.Search {
			t.Errorf("Search = true, want false")
		}
	})
	t.Run("a search part round-trips with its outcome", func(t *testing.T) {
		want := MessagePart{Kind: "search", Search: &WebSearch{
			Queries: []string{"go 1.26"},
			Sources: []SearchSource{{N: 1, Title: "Go", URL: "https://go.dev/", Snippet: "s", Fetched: true}},
			Failed:  "",
		}}
		b, err := json.Marshal(want)
		if err != nil {
			t.Fatal(err)
		}
		var got MessagePart
		if err := json.Unmarshal(b, &got); err != nil {
			t.Fatal(err)
		}
		if got.Kind != "search" || got.Search == nil || !slices.Equal(got.Search.Queries, want.Search.Queries) ||
			!slices.Equal(got.Search.Sources, want.Search.Sources) || got.Search.Failed != "" {
			t.Errorf("decoded %+v from %s", got, b)
		}
	})
	t.Run("a search part with linked round-trips, and one stored without it decodes to false", func(t *testing.T) {
		b, err := json.Marshal(MessagePart{Kind: "search", Search: &WebSearch{Linked: true}})
		if err != nil {
			t.Fatal(err)
		}
		var linked, old MessagePart
		if err := json.Unmarshal(b, &linked); err != nil {
			t.Fatal(err)
		}
		if linked.Search == nil || !linked.Search.Linked {
			t.Errorf("decoded %+v from %s", linked.Search, b)
		}
		if err := json.Unmarshal([]byte(`{"kind":"search","search":{"queries":["q"],"sources":[]}}`), &old); err != nil {
			t.Fatal(err)
		}
		if old.Search == nil || old.Search.Linked {
			t.Errorf("decoded %+v from a part without linked", old.Search)
		}
	})
}

func TestQuoteDecodes(t *testing.T) {
	t.Run("a Quote decodes from a bare string, and from an object with a reply", func(t *testing.T) {
		var got []Quote
		if err := json.Unmarshal([]byte(`["old",{"text":"new","reply":"why?"},{"text":"plain"}]`), &got); err != nil {
			t.Fatal(err)
		}
		if want := []Quote{{Text: "old"}, {Text: "new", Reply: "why?"}, {Text: "plain"}}; !slices.Equal(got, want) {
			t.Errorf("decoded %v, want %v", got, want)
		}
	})
	t.Run("a quote of another JSON type is an error", func(t *testing.T) {
		var got Quote
		if err := json.Unmarshal([]byte(`5`), &got); err == nil {
			t.Errorf("decoded %v from a number", got)
		}
	})
}

func TestChatOptionsEqualFollowsTheSamplingPointers(t *testing.T) {
	f := func(v float64) *float64 { return &v }
	mk := func(temp float64) ChatOptions {
		return ChatOptions{Effort: "low", Preset: "custom", Sampling: &ChatSampling{Temperature: f(temp)}}
	}
	for name, tc := range map[string]struct {
		a, b ChatOptions
		want bool
	}{
		"equal values in separate pointers": {mk(0.4), mk(0.4), true},
		"one field differs":                 {mk(0.4), mk(0.5), false},
		"only one has sampling":             {mk(0.4), ChatOptions{Effort: "low", Preset: "custom"}, false},
		"neither has sampling":              {ChatOptions{Effort: "low"}, ChatOptions{Effort: "low"}, true},
		"same persona":                      {ChatOptions{Persona: "a"}, ChatOptions{Persona: "a"}, true},
		"another persona":                   {ChatOptions{Persona: "a"}, ChatOptions{Persona: "b"}, false},
	} {
		t.Run(name, func(t *testing.T) {
			if got := tc.a.Equal(tc.b); got != tc.want {
				t.Errorf("Equal = %v, want %v", got, tc.want)
			}
		})
	}
}

func TestChatOptionsWithoutSamplingDecodeToNilAndMarshalWithoutTheKey(t *testing.T) {
	var o ChatOptions
	if err := json.Unmarshal([]byte(`{"thinking":true,"effort":"low","preset":"default","instructions":""}`), &o); err != nil {
		t.Fatal(err)
	}
	if o.Sampling != nil {
		t.Errorf("sampling = %+v, want nil", o.Sampling)
	}
	b, err := json.Marshal(o)
	if err != nil {
		t.Fatal(err)
	}
	var m map[string]json.RawMessage
	if err := json.Unmarshal(b, &m); err != nil {
		t.Fatal(err)
	}
	if _, has := m["sampling"]; has {
		t.Errorf("marshalled %s", b)
	}
}

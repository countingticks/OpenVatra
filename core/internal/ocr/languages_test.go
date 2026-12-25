package ocr

import (
	"slices"
	"strings"
	"testing"
)

func TestEveryLanguageHasItsFile(t *testing.T) {
	files := bundlePin(t).Tessdata.Files
	for name := range languageFiles {
		if _, ok := files[name]; !ok {
			t.Errorf("%s is in a table and not in the pin", name)
		}
	}
	for name := range files {
		if want := name != "osd"; isLanguage(name) != want {
			t.Errorf("isLanguage(%q) = %v, want %v", name, !want, want)
		}
	}
}

func TestLanguagesOf(t *testing.T) {
	tests := []struct{ tags, want []string }{
		{[]string{"nb", "da", "nn", "sv"}, []string{"nor", "dan", "swe"}},
		{[]string{"zh-Hant", "zh"}, []string{"chi_tra"}},
		{[]string{"sr-Latn", "hr"}, []string{"srp_latn", "hrv"}},
		{[]string{"RO-md"}, []string{"ron"}},
		{[]string{"rw", "tn"}, nil},
	}
	for _, tt := range tests {
		t.Run(strings.Join(tt.tags, " "), func(t *testing.T) {
			if got := languagesOf(tt.tags); !slices.Equal(got, tt.want) {
				t.Errorf("got %v, want %v", got, tt.want)
			}
		})
	}
}

func TestLanguageOf(t *testing.T) {
	tests := []struct{ name, want string }{
		{"ron", "ron"}, {"ro", "ron"}, {"RO-md", "ron"}, {"sr-Latn", "srp_latn"}, {"zh-Hans", "chi_sim"},
		{"nb", "nor"}, {"osd", ""}, {"xx", ""}, {"", ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := LanguageOf(tt.name); got != tt.want {
				t.Errorf("LanguageOf(%q) = %q, want %q", tt.name, got, tt.want)
			}
		})
	}
}

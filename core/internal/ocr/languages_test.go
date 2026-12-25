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

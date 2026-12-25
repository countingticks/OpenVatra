package ocr

import (
	"slices"
	"strings"
)

// The files are named here and not listed from the folder: a file that isn't in a table would never be used, and a test
// compares the tables with the pin.

// scriptReader is the language that reads a script. All names that Tesseract's script detection can give; anything else
// is read as Latin.
var scriptReader = map[string]string{
	"Latin": "eng", "Fraktur": "deu", "Cyrillic": "rus", "Greek": "ell", "Arabic": "ara", "Hebrew": "heb",
	"Devanagari": "hin", "Bengali": "ben", "Tamil": "tam", "Telugu": "tel", "Kannada": "kan", "Malayalam": "mal",
	"Thai": "tha", "Han": "chi_sim", "Hiragana": "jpn", "Katakana": "jpn", "Japanese": "jpn", "Hangul": "kor",
	"Korean": "kor",
}

// tagLanguage is the file for a language as Windows' detection names it.
var tagLanguage = map[string]string{
	"af": "afr", "am": "amh", "ar": "ara", "az": "aze", "be": "bel", "bg": "bul", "bn": "ben", "ca": "cat",
	"chr": "chr", "cs": "ces", "da": "dan", "de": "deu", "dv": "div", "el": "ell", "en": "eng", "es": "spa",
	"et": "est", "eu": "eus", "fa": "fas", "fi": "fin", "fr": "fra", "gu": "guj", "he": "heb", "hi": "hin",
	"hr": "hrv", "hu": "hun", "hy": "hye", "id": "ind", "it": "ita", "iu-cans": "iku", "ja": "jpn", "ka": "kat",
	"kk": "kaz", "km": "khm", "kn": "kan", "ko": "kor", "lo": "lao", "lt": "lit", "lv": "lav", "mk": "mkd",
	"ml": "mal", "mr": "mar", "ms": "msa", "mt": "mlt", "my": "mya", "nb": "nor", "nl": "nld", "nn": "nor",
	"or": "ori", "pa": "pan", "pl": "pol", "ps": "pus", "pt": "por", "ro": "ron", "ru": "rus", "si": "sin",
	"sk": "slk", "sl": "slv", "sq": "sqi", "sr-cyrl": "srp", "sr-latn": "srp_latn", "sv": "swe", "ta": "tam",
	"te": "tel", "th": "tha", "tr": "tur", "uk": "ukr", "ur": "urd", "vi": "vie", "yo": "yor",
	"zh-hans": "chi_sim", "zh-hant": "chi_tra",
	// Scripts that Windows names in place of a language.
	"ethi": "amh", "syrc": "syr", "tibt": "bod",
}

// unnamed are the languages Windows never names, by the reader of their script.
var unnamed = map[string][]string{
	"eng": {"bos", "bre", "ceb", "cos", "cym", "epo", "fao", "fil", "fry", "gla", "gle", "glg", "hat", "isl", "jav",
		"kmr", "lat", "ltz", "mri", "oci", "que", "sun", "swa", "ton", "uzb"},
	"rus":     {"mon", "kir", "tat", "tgk", "uzb_cyrl", "aze_cyrl"},
	"ara":     {"uig", "snd"},
	"heb":     {"yid"},
	"hin":     {"nep", "san"},
	"ben":     {"asm"},
	"amh":     {"tir"},
	"bod":     {"dzo"},
	"chi_sim": {"chi_tra"},
}

// otherScripts read scripts that the detection can't name or often misses. Not Thai: its reader is falsely sure of
// Khmer, Lao and Burmese pages.
var otherScripts = []string{"hin", "kat", "hye", "amh", "khm", "lao", "mya", "sin", "guj", "pan", "ori", "bod", "chr",
	"iku", "div", "syr"}

// languageFiles are all languages of the tables.
var languageFiles = func() map[string]bool {
	files := map[string]bool{}
	for _, name := range scriptReader {
		files[name] = true
	}
	for _, name := range tagLanguage {
		files[name] = true
	}
	for reader, names := range unnamed {
		files[reader] = true
		for _, name := range names {
			files[name] = true
		}
	}
	for _, name := range otherScripts {
		files[name] = true
	}
	return files
}()

// languagesOf are the files for Windows' names, in their order, each once; names without a file are left out.
func languagesOf(tags []string) []string {
	var languages []string
	for _, tag := range tags {
		language, ok := tagLanguage[strings.ToLower(tag)]
		if !ok {
			language, ok = tagLanguage[primaryTag(tag)]
		}
		if ok && !slices.Contains(languages, language) {
			languages = append(languages, language)
		}
	}
	return languages
}

// isLanguage tells whether name is a language file, e.g. "ron"; "osd" isn't.
func isLanguage(name string) bool { return languageFiles[name] }

// LanguageOf is the language file for a file's own name ("ron") or for a language tag ("ro", "ro-RO"); "" = none.
func LanguageOf(name string) string {
	if isLanguage(name) {
		return name
	}
	if files := languagesOf([]string{name}); len(files) > 0 {
		return files[0]
	}
	return ""
}

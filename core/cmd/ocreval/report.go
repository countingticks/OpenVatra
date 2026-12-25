package main

import (
	"fmt"
	"io"
	"slices"
	"strings"
	"text/tabwriter"
	"time"

	"github.com/countingticks/openvatra/core/internal/ocr"
)

const (
	badPage     = 5.0 // wrong characters, in percent, over which a page should be named unsure
	mostWorse   = 0.5 // points by which Tesseract may be worse than Windows in a language and stay the default
	columnNames = "chars%\twords%\tlost%\tdiacritics%"
)

// rates are one engine's errors in percent.
type rates struct{ chars, words, lost, marks float64 }

func rateOf(s score) rates {
	percent := func(part, all int) float64 {
		if all == 0 {
			return 0
		}
		return 100 * float64(part) / float64(all)
	}
	return rates{percent(s.wrongChars, s.chars), percent(s.wrongWords, s.words), percent(s.lostWords, s.words),
		percent(s.diacritics, s.chars)}
}

func (r rates) String() string {
	return fmt.Sprintf("%.1f\t%.1f\t%.1f\t%.1f", r.chars, r.words, r.lost, r.marks)
}

// weighted is the mean of the pages' rates, each counting by the characters of its text.
func weighted(results []result, engine func(result) score) rates {
	var sum rates
	chars := 0.0
	for _, r := range results {
		s := engine(r)
		one, weight := rateOf(s), float64(s.chars)
		sum.chars += one.chars * weight
		sum.words += one.words * weight
		sum.lost += one.lost * weight
		sum.marks += one.marks * weight
		chars += weight
	}
	if chars == 0 {
		return rates{}
	}
	return rates{sum.chars / chars, sum.words / chars, sum.lost / chars, sum.marks / chars}
}

func tesseractScore(r result) score { return r.tesseract.score }
func windowsScore(r result) score   { return r.windows.score }

func writeReport(w io.Writer, set []page, results []result) {
	for _, part := range []struct{ title, prefix string }{
		{"Public scans (pages/)", "pages/"},
		{"Own scans (scans/)", "scans/"},
	} {
		var own []result
		for _, r := range results {
			if strings.HasPrefix(r.page.name, part.prefix) {
				own = append(own, r)
			}
		}
		if len(own) == 0 {
			continue
		}
		fmt.Fprintln(w, part.title)
		writePages(w, own)
		writeTotals(w, "language", own, func(r result) string { return r.page.language })
		writeTotals(w, "kind", own, func(r result) string { return r.page.kind })
		writeTotals(w, "all", own, func(result) string { return "all" })
		writeUnsure(w, own)
		fmt.Fprintln(w)
	}
	var skipped []page
	for _, p := range set {
		if p.truth == "" {
			skipped = append(skipped, p)
		}
	}
	if len(skipped) > 0 {
		fmt.Fprintln(w, "Not counted:")
		for _, p := range skipped {
			fmt.Fprintf(w, "  %s: %s\n", p.name, p.problem)
		}
		fmt.Fprintln(w)
	}
	writeDefault(w, results)
}

func table(w io.Writer) *tabwriter.Writer { return tabwriter.NewWriter(w, 0, 0, 2, ' ', 0) }

func seconds(d time.Duration) string { return fmt.Sprintf("%.1fs", d.Seconds()) }

func writePages(w io.Writer, results []result) {
	tw := table(w)
	fmt.Fprintf(tw, "page\ttesseract:\t%s\twindows:\t%s\tread as\tconf\tunsure\ttess time\twin time\tnote\n",
		columnNames, columnNames)
	for _, r := range results {
		language, confidence, unsure := r.read.Language, fmt.Sprintf("%.0f", r.read.Confidence), ""
		if language != r.page.language {
			language += "!"
		}
		if r.read == (ocr.Page{}) {
			language, confidence = "failed", "-"
		}
		if r.unsure {
			unsure = "unsure"
		}
		fmt.Fprintf(tw, "%s\t\t%s\t\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n", r.page.name, rateOf(r.tesseract.score),
			rateOf(r.windows.score), language, confidence, unsure, seconds(r.tesseract.took), seconds(r.windows.took),
			r.page.note)
	}
	tw.Flush()
}

func writeTotals(w io.Writer, by string, results []result, key func(result) string) {
	groups := map[string][]result{}
	var keys []string
	for _, r := range results {
		if _, ok := groups[key(r)]; !ok {
			keys = append(keys, key(r))
		}
		groups[key(r)] = append(groups[key(r)], r)
	}
	slices.Sort(keys)
	fmt.Fprintln(w)
	tw := table(w)
	fmt.Fprintf(tw, "%s\tpages\ttesseract:\t%s\twindows:\t%s\n", by, columnNames, columnNames)
	for _, k := range keys {
		fmt.Fprintf(tw, "%s\t%d\t\t%s\t\t%s\n", k, len(groups[k]), weighted(groups[k], tesseractScore),
			weighted(groups[k], windowsScore))
	}
	tw.Flush()
}

func writeUnsure(w io.Writer, results []result) {
	bad, badNamed, good, goodNamed := 0, 0, 0, 0
	for _, r := range results {
		named := 0
		if r.unsure {
			named = 1
		}
		if rateOf(r.tesseract.score).chars > badPage {
			bad, badNamed = bad+1, badNamed+named
		} else {
			good, goodNamed = good+1, goodNamed+named
		}
	}
	fmt.Fprintf(w, "\nunsure: %d of %d pages with over %.0f%% wrong characters are named, %d of %d others\n",
		badNamed, bad, badPage, goodNamed, good)
}

// writeDefault applies the spec's rule for the default engine to the whole set.
func writeDefault(w io.Writer, results []result) {
	has := map[string]bool{}
	for _, r := range results {
		if r.windowsLanguage == r.page.language {
			has[r.page.language] = true
		}
	}
	first, second := weighted(results, tesseractScore).chars, weighted(results, windowsScore).chars
	fmt.Fprintf(w, "Default engine, wrong characters: all pages Tesseract %.1f%%, Windows %.1f%%\n", first, second)
	var reasons []string
	if first >= second {
		reasons = append(reasons, "Tesseract isn't better over the whole set")
	}
	var languages []string
	for language := range has {
		languages = append(languages, language)
	}
	slices.Sort(languages)
	for _, language := range languages {
		var own []result
		for _, r := range results {
			if r.page.language == language {
				own = append(own, r)
			}
		}
		tess, windows := weighted(own, tesseractScore).chars, weighted(own, windowsScore).chars
		fmt.Fprintf(w, "  %s: Tesseract %.1f%%, Windows %.1f%%\n", language, tess, windows)
		if tess-windows > mostWorse+1e-9 {
			reasons = append(reasons, fmt.Sprintf("Tesseract is %.1f points worse in %s", tess-windows, language))
		}
	}
	if len(reasons) > 0 {
		fmt.Fprintf(w, "the owner decides: %s\n", strings.Join(reasons, "; "))
		return
	}
	fmt.Fprintf(w, "Tesseract stays the default: fewer errors over the whole set and at most %.1f points worse in any "+
		"language Windows has\n", mostWorse)
}

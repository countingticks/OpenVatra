package ocr

import (
	"context"
	"errors"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode"
)

const (
	enoughLetters = 300  // less text doesn't settle a language
	lostUnder     = 70   // a reading below it is probably in another script
	sureFrom      = 94   // from here on no other language is tried
	clearly       = 3    // how much surer a language Windows can't name, or another language, has to be
	standsOut     = 1    // how much surer the surest of many unnamed languages has to be than the next one
	manyLanguages = 5    // a list of unnamed languages longer than this has many
	soundFrom     = 77   // a page really in an unnamed language has at least 80; a poor one in another language 75 or less
	farSurer      = 20   // how much surer the reader of a script that the detection can't name has to be
	ownName       = 1    // what a reading gains when its text is named as its own language
	ownUnder      = 85   // a page below it may be in another language than the others, whatever its text is named
	itsLetters    = 0.03 // the share of its own letters from which a reading shows what language the page is in
	lettersLead   = 5    // how much surer another reading may be and still lose to it
	gains         = 4    // how much surer than English the reader of the named language is on a page that is really in it
	worthIt       = 2    // how much surer the first name's reading has to be, or the other names are tried too
	findTimeout   = 30 * time.Second

	// How many of the names of a text are tried. Versions of Windows order them differently: Server names a Romanian page of
	// contents read in English as Catalan, Spanish, French and only then Romanian.
	maxNames = 4
)

// nordic are the languages Icelandic is taken for: their readers gain 12 to 18 points on it, with letters of their own.
var nordic = []string{"dan", "nor", "swe"}

// errFindTime is why a search ended that took too long; the surest reading so far is its answer.
var errFindTime = errors.New("finding the language took too long")

// engine is what finding a language needs; tesseract implements it.
type engine interface {
	read(ctx context.Context, page *cleanedPage, language string) (reading, error)
	script(ctx context.Context, page *cleanedPage) string // "" = not known
}

// finder reads pages without knowing their language.
type finder struct {
	engine engine
	detect func(text string) []string
	slots  chan struct{} // one value per process that runs; the Reader's
}

// found is a reading with the language it was read in.
type found struct {
	reading
	Language string
	Page     *cleanedPage // the page it was made of
}

// first is the English reading, or that of the script's own reader when English can't read the page.
func (f finder) first(ctx context.Context, page *cleanedPage) (found, error) {
	return f.firstAfter(ctx, page, found{})
}

// firstAfter is first for a page that has a reading already, which isn't made again.
func (f finder) firstAfter(ctx context.Context, page *cleanedPage, made found) (found, error) {
	readIn := func(language string) (found, error) {
		if language == made.Language {
			return made, nil
		}
		return f.read(ctx, page, language)
	}
	english, err := readIn("eng")
	if err != nil || english.Confidence >= lostUnder {
		return english, err
	}
	reader, ok := scriptReader[f.script(ctx, page)]
	if !ok || reader == "eng" {
		return english, stops(ctx, nil)
	}
	own, err := readIn(reader)
	if err != nil {
		return english, stops(ctx, err)
	}
	return own, nil
}

// best compares languages, starting from what first gave.
func (f finder) best(ctx context.Context, page *cleanedPage, from found) (found, error) {
	if from.Words == 0 {
		return from, nil
	}
	ctx, cancel := context.WithTimeoutCause(ctx, findTimeout, errFindTime)
	defer cancel()

	made := []found{from}
	if from.Confidence < lostUnder {
		read, err := f.readAll(ctx, page, otherScripts, made)
		if err != nil {
			return found{}, err
		}
		made = append(made, read...)
		// Pages really in these scripts lead by 42 and more, a bad Latin page by as little as 1.
		if other := surest(found{}, read); other.Confidence >= from.Confidence+farSurer {
			from = other
		}
	}
	won, made, err := f.compareNames(ctx, page, from, made, maxNames)
	if err != nil || won.Confidence >= sureFrom || f.clearlyRight(won, from) {
		return won, err
	}
	languages := unnamed[from.Language]
	read, err := f.readAll(ctx, page, languages, made)
	if err != nil {
		return found{}, err
	}
	for _, one := range made {
		if slices.Contains(languages, one.Language) {
			read = append(read, one)
		}
	}
	other := surest(found{}, read)
	if other.Confidence < max(won.Confidence+clearly, soundFrom) {
		return won, nil
	}
	// A page really in one of many languages is read well by its own reader only, a poor page in another language about
	// equally by several. In a short list they are close on a page that is right: Nepali and Sanskrit by 0.4.
	if len(languages) > manyLanguages {
		next := surest(found{}, slices.DeleteFunc(read, func(one found) bool { return one.Language == other.Language }))
		if other.Confidence < next.Confidence+standsOut {
			return won, nil
		}
	}
	return other, nil
}

// clearlyRight tells whether the winner of the names gains so much on the English reading that the page can't be in a
// language Windows can't name. Only on English: Tatar read as Kazakh gains 5 on Russian, and the other lists are short.
func (f finder) clearlyRight(won, from found) bool {
	if from.Language != "eng" || !f.namedAsRead(won) || slices.Contains(nordic, won.Language) {
		return false
	}
	return won.Confidence >= from.Confidence+gains || ownLetters(won.Text, from.Text) >= itsLetters
}

// foreign tells whether a page read in the language of the others may be in another one: it was read badly, or its text is
// named as another language. A Romanian page read in English has 90, with every tenth character wrong.
func (f finder) foreign(read found) bool {
	if read.Words == 0 || read.Confidence >= sureFrom {
		return false
	}
	if read.Confidence < ownUnder {
		return true
	}
	return letters(read.Text) >= enoughLetters && f.believes(read) && !f.namedAsRead(read)
}

// believes tells whether the name of a reading's text says something about the page. It doesn't when the page is probably
// in another script: an Arabic page read in Romanian is named Romanian. And Thai letters are always named Thai, while the
// Thai reader has up to 79 on pages in any other script.
func (f finder) believes(read found) bool {
	return read.Confidence >= lostUnder && read.Language != "tha" && len(f.names(read.Text)) > 0
}

// other looks for the language of a foreign page. It never tries otherScripts or unnamed: a long bad scan would take
// minutes.
func (f finder) other(ctx context.Context, page *cleanedPage, read found) (found, error) {
	believed := f.believes(read)
	if believed && f.namedAsRead(read) {
		return read, nil // only a bad page
	}
	ctx, cancel := context.WithTimeoutCause(ctx, findTimeout, errFindTime)
	defer cancel()

	from := read
	if !believed {
		var err error
		from, err = f.firstAfter(ctx, page, read)
		if err = stops(ctx, err); err != nil {
			return found{}, err
		}
		if from.Words == 0 {
			return read, nil
		}
	}
	most := maxNames
	if believed && read.Confidence >= ownUnder {
		most = 1 // enough on nearly all such pages, and every other name costs a reading
	}
	won, made, err := f.compareNames(ctx, page, from, []found{read, from}, most)
	if err != nil {
		return found{}, err
	}
	// The right language is 2 points surer or more on nearly every page; where the first name is wrong, its reading hardly
	// helps: a Romanian page of contents may be named Catalan first.
	if most < maxNames && (!f.namedAsRead(won) || won.Confidence < read.Confidence+worthIt) {
		if won, _, err = f.compareNames(ctx, page, from, made, maxNames); err != nil {
			return found{}, err
		}
	}
	lead := float64(clearly)
	if believed && f.namedAsRead(won) {
		lead = -ownName // both texts name this language, as in compareNames
	}
	if won.Confidence >= read.Confidence+lead || f.beats(won, read) {
		return won, nil
	}
	return read, nil
}

// compareNames reads the page in the first most languages the text of from is named as, and answers the surest reading.
// made are the page's readings so far; they are answered with the new ones.
func (f finder) compareNames(ctx context.Context, page *cleanedPage, from found, made []found, most int) (found, []found, error) {
	names := f.names(from.Text)
	names = names[:min(len(names), most)]
	read, err := f.readAll(ctx, page, names, made)
	if err != nil {
		return found{}, nil, err
	}
	made = append(made, read...)

	var candidates []found
	// A reading that is named as another language is out, however sure: Arabic reads Persian with more confidence than
	// Persian does, and a fifth of it wrong.
	if len(names) == 0 || names[0] == from.Language {
		candidates = append(candidates, from)
	}
	for _, name := range names {
		at := slices.IndexFunc(made, func(one found) bool { return one.Language == name })
		if at >= 0 && name != from.Language {
			candidates = append(candidates, made[at])
		}
	}
	var left []found
	for _, one := range candidates {
		if !slices.ContainsFunc(candidates, func(by found) bool { return f.beats(by, one) }) {
			left = append(left, one)
		}
	}
	if len(left) == 0 {
		left = candidates // three can beat each other in a circle
	}
	won, highest := from, 0.0
	for _, one := range left {
		sure := one.Confidence
		if f.namedAsRead(one) {
			sure += ownName
		}
		if sure > highest {
			won, highest = one, sure
		}
	}
	return won, made, nil
}

// beats tells whether the letters of one settle the language against other, though other may be surer. Two languages with
// about the same letters, such as Croatian and Serbian in Latin ones, are left to the names. The letters of a reading under
// lostUnder are noise: a faint Arabic page became Pashto by them.
func (f finder) beats(one, other found) bool {
	return one.Language != other.Language && one.Confidence >= lostUnder && other.Confidence < one.Confidence+lettersLead &&
		ownLetters(one.Text, other.Text) >= itsLetters && f.namedAsRead(one)
}

// ownLetters is the share of text's letters that are beyond ASCII and nowhere in other, less the same share of other
// against text. A Spanish reading of a Romanian page has 4%, the Romanian one 8%: 0.04 for the Romanian one.
func ownLetters(text, other string) float64 {
	text, other = strings.ToLower(text), strings.ToLower(other)
	return shareBeyond(text, other) - shareBeyond(other, text)
}

// shareBeyond is the share of text's letters that are beyond ASCII and nowhere in other; both are in lower case.
func shareBeyond(text, other string) float64 {
	known := map[rune]bool{}
	for _, r := range other {
		known[r] = true
	}
	own, all := 0, 0
	for _, r := range text {
		if !unicode.IsLetter(r) {
			continue
		}
		all++
		if r > unicode.MaxASCII && !known[r] {
			own++
		}
	}
	if all == 0 {
		return 0
	}
	return float64(own) / float64(all)
}

// names are the languages a text may be in, best first.
func (f finder) names(text string) []string {
	return languagesOf(f.detect(firstChars(text, detectChars)))
}

// namedAsRead tells whether the text of a reading is named first as the language it was read in.
func (f finder) namedAsRead(one found) bool {
	names := f.names(one.Text)
	return len(names) > 0 && names[0] == one.Language
}

// surest is the reading with the highest confidence, the earlier one of equals.
func surest(from found, others []found) found {
	for _, one := range others {
		if one.Confidence > from.Confidence {
			from = one
		}
	}
	return from
}

// readAll reads the page in each of the languages that made lacks, at the same time, and keeps their order. A reading that
// failed or has no words comes without text and confidence, so that it never wins and isn't made again.
func (f finder) readAll(ctx context.Context, page *cleanedPage, languages []string, made []found) ([]found, error) {
	read, errs := make([]found, len(languages)), make([]error, len(languages))
	var wg sync.WaitGroup
	for i, language := range languages {
		if slices.ContainsFunc(made, func(one found) bool { return one.Language == language }) {
			continue
		}
		wg.Go(func() {
			read[i], errs[i] = f.read(ctx, page, language)
			if read[i].Words == 0 {
				read[i] = found{Language: language, Page: page}
			}
		})
	}
	wg.Wait()
	if err := stops(ctx, errors.Join(errs...)); err != nil {
		return nil, err
	}
	return slices.DeleteFunc(read, func(one found) bool { return one.Language == "" }), nil
}

// read reads the page in one language once a process may run.
func (f finder) read(ctx context.Context, page *cleanedPage, language string) (found, error) {
	if err := f.take(ctx); err != nil {
		return found{}, err
	}
	defer f.free()
	read, err := f.engine.read(ctx, page, language)
	if err != nil {
		return found{}, err
	}
	return found{read, language, page}, nil
}

// script is the page's script once a process may run; "" when it isn't known.
func (f finder) script(ctx context.Context, page *cleanedPage) string {
	if f.take(ctx) != nil {
		return ""
	}
	defer f.free()
	return f.engine.script(ctx, page)
}

// take waits until another process may run; free gives its place back.
func (f finder) take(ctx context.Context) error {
	select {
	case f.slots <- struct{}{}:
	case <-ctx.Done():
		return ctx.Err()
	}
	// With both ready, select picks either.
	if err := ctx.Err(); err != nil {
		f.free()
		return err
	}
	return nil
}

func (f finder) free() { <-f.slots }

// stops is the error that ends the search: Tesseract that can't be started, or the end of the caller's context. A page
// that one language couldn't read isn't one, and neither is a search that took too long.
func stops(ctx context.Context, err error) error {
	if ctx.Err() != nil && !errors.Is(context.Cause(ctx), errFindTime) {
		return ctx.Err()
	}
	if errors.Is(err, errNotStarted) {
		return errNotStarted
	}
	return nil
}

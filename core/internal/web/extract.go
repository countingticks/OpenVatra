package web

import (
	"regexp"
	"strings"
	"unicode/utf8"

	"golang.org/x/net/html"
)

// skipped elements hold no text a reader wants: code, styling, navigation and page chrome.
var skipped = map[string]bool{
	"script": true, "style": true, "noscript": true, "template": true, "svg": true, "iframe": true,
	"nav": true, "header": true, "footer": true, "aside": true, "form": true,
}

// blocks end the line they are in.
var blocks = map[string]bool{
	"p": true, "div": true, "section": true, "article": true, "main": true, "blockquote": true, "pre": true,
	"ul": true, "ol": true, "table": true, "br": true, "dd": true, "dt": true,
}

var headings = map[string]string{"h1": "# ", "h2": "## ", "h3": "### ", "h4": "#### ", "h5": "##### ", "h6": "###### "}

// Extract reads an HTML page: its <title> and its readable text, both empty when the page can't be parsed.
func Extract(page string) (title, text string) {
	doc, err := html.Parse(strings.NewReader(strings.ToValidUTF8(page, string(utf8.RuneError))))
	if err != nil { // the parser refuses elements nested too deep (over 512) and returns no document
		return "", ""
	}
	root, keepChrome := pickRoot(doc)
	text = render(root, keepChrome, true)
	// the rules can empty a page whose text sits in a block they distrust; then the old whole-page text is better
	if utf8.RuneCountInString(text) < minRoot {
		if all := render(doc, false, false); utf8.RuneCountInString(all) > utf8.RuneCountInString(text) {
			text = all
		}
	}
	return findTitle(doc), text
}

// selfClosed is a start tag closed at once. Attribute values are stepped over, as they may hold "/>".
var selfClosed = regexp.MustCompile(`<([a-zA-Z][\w:.-]*)((?:\s+[^\s"'<>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>]+))?)*)\s*/>`)

// voids are the elements HTML closes by itself.
var voids = map[string]bool{
	"area": true, "base": true, "br": true, "col": true, "embed": true, "hr": true, "img": true, "input": true,
	"keygen": true, "link": true, "meta": true, "param": true, "source": true, "track": true, "wbr": true,
}

// Document reads all the text of an XHTML page that is a document, not a web site: a chapter of a book. It is empty
// when the page can't be parsed.
func Document(page string) string {
	// The HTML parser takes a self-closed element as open, so <title/> or <script/> would swallow the rest of the page.
	page = selfClosed.ReplaceAllStringFunc(strings.ToValidUTF8(page, string(utf8.RuneError)), func(tag string) string {
		m := selfClosed.FindStringSubmatch(tag)
		if voids[strings.ToLower(m[1])] {
			return tag
		}
		return "<" + m[1] + m[2] + "></" + m[1] + ">"
	})
	doc, err := html.Parse(strings.NewReader(page))
	if err != nil {
		return ""
	}
	e := &extractor{keepChrome: true, document: true}
	e.walk(doc) // the head holds only elements that are skipped
	e.flush()
	return strings.Join(e.lines, "\n")
}

// minRoot is the size, in runes, a main or article needs to be read alone.
const minRoot = 200

// pickRoot chooses where reading starts: the first <main> with enough text, else the largest <article>, else the
// body. Only under a main or article are <header> and <footer> read (an article's title and date line sit there).
func pickRoot(doc *html.Node) (root *html.Node, keepChrome bool) {
	var mains, articles []*html.Node
	var body *html.Node
	var find func(*html.Node)
	find = func(n *html.Node) {
		if n.Type == html.ElementNode {
			if skipped[n.Data] || hidden(n) || roleSkipped(n) {
				return
			}
			switch {
			case n.Data == "body":
				body = n
			case n.Data == "main" || strings.EqualFold(strings.TrimSpace(attr(n, "role")), "main"):
				mains = append(mains, n)
			case n.Data == "article":
				articles = append(articles, n)
			}
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			find(c)
		}
	}
	find(doc)

	size := func(n *html.Node) int { return utf8.RuneCountInString(render(n, true, true)) }
	for _, m := range mains {
		if size(m) >= minRoot {
			return m, true
		}
	}
	var best *html.Node
	bestSize := minRoot - 1
	for _, a := range articles {
		if s := size(a); s > bestSize {
			best, bestSize = a, s
		}
	}
	if best != nil {
		return best, true
	}
	if body == nil {
		return doc, false
	}
	return body, false
}

// render reads the text under root. Without rules only the plain skipped elements and hidden ones are left out.
func render(root *html.Node, keepChrome, rules bool) string {
	e := &extractor{keepChrome: keepChrome, rules: rules, root: root}
	e.walk(root)
	e.flush()
	return strings.Join(e.lines, "\n")
}

// findTitle returns the first <title> of the document, wherever the root is.
func findTitle(n *html.Node) string {
	if n.Type == html.ElementNode {
		if skipped[n.Data] || hidden(n) {
			return ""
		}
		if n.Data == "title" {
			return collapse(textOf(n))
		}
	}
	for c := n.FirstChild; c != nil; c = c.NextSibling {
		if t := findTitle(c); t != "" {
			return t
		}
	}
	return ""
}

// extractor builds the text line by line; a table row's line holds one segment per cell.
type extractor struct {
	keepChrome bool // read <header> and <footer> as blocks (the root is a main or article)
	rules      bool // also skip landmark roles and boilerplate blocks
	document   bool // read <aside> too
	root       *html.Node
	lines      []string
	prefix     string
	segs       []*strings.Builder
	inRow      int
}

func (e *extractor) walk(n *html.Node) {
	switch n.Type {
	case html.TextNode:
		e.write(n.Data)
		return
	case html.ElementNode:
		if e.skips(n) {
			return
		}
	case html.DocumentNode:
	default:
		return
	}

	if e.inRow > 0 {
		// inside a table row everything stays on the row's line; a cell starts a segment
		if n.Data == "td" || n.Data == "th" {
			e.segs = append(e.segs, &strings.Builder{})
		} else if blocks[n.Data] {
			e.write(" ")
		}
		if n.Data == "tr" {
			e.inRow++
			defer func() { e.inRow-- }()
		}
		e.children(n)
		return
	}

	switch {
	case n.Data == "tr":
		e.flush()
		e.inRow++
		e.children(n)
		e.inRow--
		e.flush()
	case headings[n.Data] != "":
		e.flush()
		e.prefix = headings[n.Data]
		e.children(n)
		e.flush()
	case n.Data == "li":
		e.flush()
		e.prefix = "- "
		e.children(n)
		e.flush()
	case blocks[n.Data] || e.chrome(n.Data):
		e.flush()
		e.children(n)
		e.flush()
	default:
		e.children(n)
	}
}

// chrome reports a page-chrome element that is read, as a block.
func (e *extractor) chrome(name string) bool {
	return e.keepChrome && (name == "header" || name == "footer") || e.document && name == "aside"
}

func (e *extractor) skips(n *html.Node) bool {
	if (skipped[n.Data] && !e.chrome(n.Data)) || hidden(n) || n.Data == "title" {
		return true
	}
	return e.rules && (roleSkipped(n) || (n != e.root && (boilerplate(n) || linkDense(n))))
}

func (e *extractor) children(n *html.Node) {
	for c := n.FirstChild; c != nil; c = c.NextSibling {
		e.walk(c)
	}
}

func (e *extractor) write(s string) {
	if len(e.segs) == 0 {
		if e.inRow > 0 && strings.TrimSpace(s) == "" {
			return // the markup's indentation before a row's first cell is no cell
		}
		e.segs = append(e.segs, &strings.Builder{})
	}
	e.segs[len(e.segs)-1].WriteString(s)
}

// flush ends the current line: a row's cells are joined by a tab, an empty line is dropped.
func (e *extractor) flush() {
	cells := make([]string, len(e.segs))
	empty := true
	for i, s := range e.segs {
		cells[i] = collapse(s.String())
		empty = empty && cells[i] == ""
	}
	if !empty {
		e.lines = append(e.lines, e.prefix+strings.Join(cells, "\t"))
	}
	e.prefix, e.segs = "", nil
}

func hidden(n *html.Node) bool {
	for _, a := range n.Attr {
		if a.Namespace != "" {
			continue
		}
		if a.Key == "hidden" || (a.Key == "aria-hidden" && strings.EqualFold(strings.TrimSpace(a.Val), "true")) {
			return true
		}
	}
	return false
}

// skippedRoles mark page furniture: navigation, dialogs, banners and side content.
var skippedRoles = map[string]bool{
	"navigation": true, "dialog": true, "alertdialog": true, "banner": true, "contentinfo": true,
	"complementary": true, "search": true, "menu": true, "menubar": true,
}

func roleSkipped(n *html.Node) bool {
	return skippedRoles[strings.ToLower(strings.TrimSpace(attr(n, "role")))] ||
		strings.EqualFold(strings.TrimSpace(attr(n, "aria-modal")), "true")
}

// boilerplateWords in an id or class name mark banners, share bars, related lists and comments.
var boilerplateWords = []string{
	"cookie", "consent", "gdpr", "newsletter", "subscribe", "share", "social", "related", "breadcrumb",
	"comment", "sidebar", "promo", "advert", "popup", "modal",
}

func boilerplate(n *html.Node) bool {
	names := strings.ToLower(attr(n, "id") + " " + attr(n, "class"))
	for _, w := range boilerplateWords {
		if strings.Contains(names, w) {
			return true
		}
	}
	return false
}

// linkDensityTags lists the elements that are skipped when more than half of their visible text is link text: menus, related lists.
var linkDensityTags = map[string]bool{"div": true, "section": true, "ul": true, "ol": true, "dl": true, "table": true, "p": true}

func linkDense(n *html.Node) bool {
	if !linkDensityTags[n.Data] {
		return false
	}
	var all, inLinks strings.Builder
	var visit func(n *html.Node, link bool)
	visit = func(n *html.Node, link bool) {
		if n.Type == html.TextNode {
			all.WriteString(n.Data)
			if link {
				inLinks.WriteString(n.Data)
			}
			return
		}
		if n.Type == html.ElementNode {
			if skipped[n.Data] || hidden(n) || roleSkipped(n) {
				return
			}
			link = link || n.Data == "a"
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			visit(c, link)
		}
	}
	visit(n, false)
	total := utf8.RuneCountInString(collapse(all.String()))
	return total > 0 && 2*utf8.RuneCountInString(collapse(inLinks.String())) > total
}

func textOf(n *html.Node) string {
	var b strings.Builder
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if n.Type == html.TextNode {
			b.WriteString(n.Data)
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			walk(c)
		}
	}
	walk(n)
	return b.String()
}

// collapse turns every run of whitespace into one space and trims the ends.
func collapse(s string) string {
	return strings.Join(strings.Fields(s), " ")
}

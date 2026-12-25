package attachments

import (
	"encoding/xml"
	"strconv"
	"strings"
)

func pptxText(p *parts) (string, error) {
	const presentation = "ppt/presentation.xml"
	body, err := p.read(presentation)
	if err != nil {
		return "", err
	}
	var ids []string
	err = walkXML(body, func(t xml.StartElement) {
		// the sections in extLst list the slides again, as sldId elements without a relation id
		if t.Name.Local == "sldId" && relationID(t) != "" {
			ids = append(ids, relationID(t))
		}
	}, nil, nil)
	if err != nil {
		return "", err
	}
	rels, err := p.relations(presentation)
	if err != nil {
		return "", err
	}
	var text strings.Builder
	for i, id := range ids {
		slide, ok := rels[id]
		if !ok {
			return "", ErrUnreadable
		}
		lines, err := slideText(p, slide.target)
		if err != nil {
			return "", err
		}
		if len(lines) == 0 {
			continue
		}
		if text.Len() > 0 {
			text.WriteString("\n\n")
		}
		text.WriteString("## Slide " + strconv.Itoa(i+1) + "\n" + strings.Join(lines, "\n"))
		if text.Len() > maxTextBytes {
			return "", ErrTooMuchText
		}
	}
	return text.String(), nil
}

// slideText is a slide's lines, its notes after them.
func slideText(p *parts, name string) ([]string, error) {
	lines, err := shapeLines(p, name, func(placeholder string) bool {
		return placeholder != "sldNum" && placeholder != "dt" && placeholder != "ftr"
	})
	if err != nil {
		return nil, err
	}
	rels, err := p.relations(name)
	if err != nil {
		return nil, err
	}
	for _, r := range rels {
		if r.kind != "notesSlide" {
			continue
		}
		notes, err := shapeLines(p, r.target, func(placeholder string) bool { return placeholder == "body" })
		if err != nil {
			return nil, err
		}
		if len(notes) > 0 {
			lines = append(append(lines, "Notes:"), notes...)
		}
		break
	}
	return lines, nil
}

// slideWriter turns the paragraphs and tables of a slide or notes page into lines.
type slideWriter struct {
	// keep tells whether the shape with this placeholder type ("" = none) is read.
	keep        func(placeholder string) bool
	placeholder string
	lines       []string
	para        strings.Builder
	inPara      bool
	inText      bool
	inTable     bool
	cells, cell []string
}

func shapeLines(p *parts, name string, keep func(string) bool) ([]string, error) {
	body, err := p.read(name)
	if err != nil {
		return nil, err
	}
	w := &slideWriter{keep: keep}
	// Only the first Choice of an AlternateContent is read, or its text would come twice.
	var chosen []bool // one per open AlternateContent: a Choice was read
	skipped := 0      // open elements inside a branch that isn't read
	err = walkXML(body, func(t xml.StartElement) {
		if skipped > 0 {
			skipped++
			return
		}
		switch t.Name.Local {
		case "AlternateContent":
			chosen = append(chosen, false)
		case "Choice":
			if n := len(chosen) - 1; n >= 0 {
				if chosen[n] {
					skipped = 1
				}
				chosen[n] = true
			}
		case "Fallback":
			skipped = 1
		default:
			w.start(t)
		}
	}, func(n xml.Name) {
		if skipped > 0 {
			skipped--
			return
		}
		if n.Local == "AlternateContent" && len(chosen) > 0 {
			chosen = chosen[:len(chosen)-1]
		}
		w.end(n.Local)
	}, func(b []byte) {
		if skipped == 0 && w.inPara && w.inText {
			w.para.Write(b)
		}
	})
	return w.lines, err
}

func (w *slideWriter) start(t xml.StartElement) {
	switch t.Name.Local {
	case "sp", "pic", "graphicFrame":
		w.placeholder = ""
	case "ph":
		w.placeholder = attrOf(t, "type")
	case "p":
		w.inPara = true
		w.para.Reset()
	case "t":
		w.inText = true
	case "br":
		if w.inPara {
			w.para.WriteByte(' ')
		}
	case "tbl":
		w.inTable = true
	case "tr":
		w.cells = nil
	case "tc":
		w.cell = nil
	}
}

func (w *slideWriter) end(local string) {
	switch local {
	case "sp", "pic", "graphicFrame":
		w.placeholder = ""
	case "t":
		w.inText = false
	case "p":
		w.inPara = false
		text := w.para.String()
		w.para.Reset()
		switch {
		case strings.TrimSpace(text) == "":
		case w.inTable:
			w.cell = append(w.cell, text)
		case w.keep(w.placeholder):
			w.lines = append(w.lines, text)
		}
	case "tc":
		w.cells = append(w.cells, strings.Join(w.cell, " "))
	case "tr":
		if row := strings.Join(w.cells, "\t"); strings.TrimSpace(row) != "" && w.keep(w.placeholder) {
			w.lines = append(w.lines, row)
		}
	case "tbl":
		w.inTable = false
	}
}

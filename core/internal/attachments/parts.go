package attachments

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"io"
	"path"
	"strings"
)

// parts are the files inside a zip document. What is read from them all together is capped at maxUnpacked.
type parts struct {
	files    map[string]*zip.File
	unpacked int // bytes unpacked so far
}

func openParts(data []byte) (*parts, error) {
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return nil, ErrUnreadable
	}
	p := &parts{files: map[string]*zip.File{}}
	for _, f := range zr.File {
		if _, ok := p.files[partName(f.Name)]; !ok {
			p.files[partName(f.Name)] = f
		}
	}
	return p, nil
}

func partName(name string) string { return strings.ToLower(strings.TrimPrefix(name, "/")) }

func (p *parts) has(name string) bool { return p.files[partName(name)] != nil }

// read unpacks a part. What comes out is counted, not the size the zip states.
func (p *parts) read(name string) ([]byte, error) {
	f := p.files[partName(name)]
	if f == nil {
		return nil, ErrUnreadable
	}
	rc, err := f.Open()
	if err != nil {
		return nil, ErrUnreadable
	}
	defer rc.Close()
	body, err := io.ReadAll(io.LimitReader(rc, int64(maxUnpacked-p.unpacked)+1))
	p.unpacked += len(body)
	if p.unpacked > maxUnpacked {
		return nil, ErrTooLarge
	}
	if err != nil {
		return nil, ErrUnreadable
	}
	return body, nil
}

type relation struct{ target, kind string }

// relations reads the .rels file of a part: id → its target's name in the zip and its type.
func (p *parts) relations(of string) (map[string]relation, error) {
	out := map[string]relation{}
	rels := path.Join(path.Dir(of), "_rels", path.Base(of)+".rels")
	if !p.has(rels) {
		return out, nil
	}
	body, err := p.read(rels)
	if err != nil {
		return nil, err
	}
	err = walkXML(body, func(t xml.StartElement) {
		if t.Name.Local != "Relationship" || attrOf(t, "TargetMode") == "External" {
			return
		}
		target := attrOf(t, "Target")
		if strings.HasPrefix(target, "/") {
			target = strings.TrimPrefix(target, "/")
		} else {
			target = path.Join(path.Dir(of), target)
		}
		kind := attrOf(t, "Type")
		out[attrOf(t, "Id")] = relation{target: target, kind: kind[strings.LastIndexByte(kind, '/')+1:]}
	}, nil, nil)
	if err != nil {
		return nil, err
	}
	return out, nil
}

// walkXML calls the functions that aren't nil for the elements and text of body, in the file's order.
func walkXML(body []byte, start func(xml.StartElement), end func(xml.Name), chars func([]byte)) error {
	d := xml.NewDecoder(bytes.NewReader(body))
	for {
		tok, err := d.Token()
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return ErrUnreadable
		}
		switch t := tok.(type) {
		case xml.StartElement:
			if start != nil {
				start(t)
			}
		case xml.EndElement:
			if end != nil {
				end(t.Name)
			}
		case xml.CharData:
			if chars != nil {
				chars(t)
			}
		}
	}
}

// attrOf is the attribute of this name that has no namespace.
func attrOf(t xml.StartElement, name string) string {
	for _, a := range t.Attr {
		if a.Name.Space == "" && a.Name.Local == name {
			return a.Value
		}
	}
	return ""
}

// relationID is the element's r:id; a plain id can stand beside it.
func relationID(t xml.StartElement) string {
	for _, a := range t.Attr {
		if a.Name.Local == "id" && a.Name.Space != "" && a.Name.Space != "xmlns" {
			return a.Value
		}
	}
	return ""
}

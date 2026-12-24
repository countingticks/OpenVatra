package attachments

import (
	"encoding/xml"
	"net/url"
	"path"
	"strings"

	"github.com/countingticks/openvatra/core/internal/web"
)

func epubText(p *parts) (string, error) {
	name, err := packageFile(p)
	if err != nil {
		return "", err
	}
	chapters, err := spine(p, name)
	if err != nil {
		return "", err
	}
	if err := refuseEncrypted(p, chapters); err != nil {
		return "", err
	}
	var text strings.Builder
	for _, c := range chapters {
		if !c.readable || !p.has(c.name) {
			continue
		}
		body, err := p.read(c.name)
		if err != nil {
			return "", err
		}
		chapter := web.Document(string(body))
		if chapter == "" {
			continue
		}
		if text.Len() > 0 {
			text.WriteString("\n\n")
		}
		text.WriteString(chapter)
		if text.Len() > maxTextBytes {
			return "", ErrTooMuchText
		}
	}
	return text.String(), nil
}

// packageFile is the book's package document, named by its container.
func packageFile(p *parts) (string, error) {
	body, err := p.read("META-INF/container.xml")
	if err != nil {
		return "", err
	}
	name := ""
	err = walkXML(body, func(t xml.StartElement) {
		if t.Name.Local == "rootfile" && name == "" {
			name = attrOf(t, "full-path")
		}
	}, nil, nil)
	if err != nil {
		return "", err
	}
	if name == "" {
		return "", ErrUnreadable
	}
	return name, nil
}

type chapter struct {
	name     string
	readable bool // it is a page of text
}

// spine is the files of the book in its reading order.
func spine(p *parts, packageName string) ([]chapter, error) {
	body, err := p.read(packageName)
	if err != nil {
		return nil, err
	}
	manifest := map[string]chapter{}
	var order []string
	err = walkXML(body, func(t xml.StartElement) {
		switch t.Name.Local {
		case "item":
			href, _, _ := strings.Cut(attrOf(t, "href"), "#")
			kind := attrOf(t, "media-type")
			manifest[attrOf(t, "id")] = chapter{
				name:     path.Join(path.Dir(packageName), unescape(href)),
				readable: kind == "application/xhtml+xml" || kind == "text/html",
			}
		case "itemref":
			order = append(order, attrOf(t, "idref"))
		}
	}, nil, nil)
	if err != nil {
		return nil, err
	}
	var out []chapter
	for _, id := range order {
		if c, ok := manifest[id]; ok {
			out = append(out, c)
		}
	}
	return out, nil
}

// refuseEncrypted is ErrUnreadable for a copy-protected book; scrambled fonts and the like don't matter.
func refuseEncrypted(p *parts, chapters []chapter) error {
	const name = "META-INF/encryption.xml"
	if !p.has(name) {
		return nil
	}
	body, err := p.read(name)
	if err != nil {
		return err
	}
	encrypted := map[string]bool{}
	err = walkXML(body, func(t xml.StartElement) {
		if t.Name.Local == "CipherReference" {
			encrypted[partName(unescape(attrOf(t, "URI")))] = true
		}
	}, nil, nil)
	if err != nil {
		return err
	}
	for _, c := range chapters {
		if encrypted[partName(c.name)] {
			return ErrUnreadable
		}
	}
	return nil
}

// unescape percent-decodes a path; one that isn't encoded properly stays as it is.
func unescape(s string) string {
	if out, err := url.PathUnescape(s); err == nil {
		return out
	}
	return s
}

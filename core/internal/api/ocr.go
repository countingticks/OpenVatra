package api

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"mime/multipart"
	"net/http"
	"reflect"

	"github.com/countingticks/openvatra/core/internal/attachments"
	"github.com/countingticks/openvatra/core/internal/ocr"
)

// PageReader reads page images; *ocr.Reader implements it.
type PageReader interface {
	Read(ctx context.Context, pages [][]byte, language string) (ocr.Result, error)
}

// RecognizeForm documents the multipart body.
type RecognizeForm struct {
	File     string `json:"file" format:"binary" doc:"a page as PNG or JPEG, at most 8 MB; 1 to 5 of them, in order"`
	Language string `json:"language,omitempty" doc:"the language an earlier answer named; left out = find it"`
}

type RecognizedPages struct {
	Texts    []string `json:"texts" doc:"one per page; empty when it has no text"`
	Language string   `json:"language" doc:"for the next pages; empty when it isn't known yet"`
	Unsure   []int    `json:"unsure" doc:"positions in texts, from 0, of pages whose text may be wrong or incomplete"`
}

// recognizeCap is the largest body: the pages plus room for the multipart framing and the language.
const recognizeCap = ocr.MaxPages*ocr.MaxPageBytes + 1<<20

var errPages = &Error{Status: http.StatusBadRequest, Code: "bad_request",
	Message: "The request needs 1 to 5 pages in the field file."}

// ocrRoutes read the text of scanned pages. They store nothing, so they work without a database.
func ocrRoutes(reader PageReader) []Route {
	return []Route{
		Raw(http.MethodPost, "/api/attachments/ocr", UI, "recognizePages",
			"Read the text in images of pages; stores nothing",
			func(w http.ResponseWriter, r *http.Request) {
				pages, language, err := pageImages(w, r)
				if err != nil {
					writeError(w, r, err)
					return
				}
				read, err := reader.Read(r.Context(), pages, language)
				if err != nil {
					writeError(w, r, err)
					return
				}
				w.Header().Set("Content-Type", "application/json")
				_ = json.NewEncoder(w).Encode(RecognizedPages{Texts: read.Texts, Language: read.Language,
					Unsure: append([]int{}, read.Unsure...)}) // an array, never null
			}).
			WithDoc(reflect.TypeFor[RecognizeForm](), reflect.TypeFor[RecognizedPages](), "").
			WithBody("multipart/form-data").
			WithErrors("bad_request", "attachment_too_large", "attachment_unreadable", "ocr_unavailable", "ocr_failed"),
	}
}

// pageImages reads the multipart body. The memory limit is the body's, so no page is ever put in a temporary file.
func pageImages(w http.ResponseWriter, r *http.Request) (pages [][]byte, language string, err error) {
	r.Body = http.MaxBytesReader(w, r.Body, recognizeCap)
	if err := r.ParseMultipartForm(recognizeCap); err != nil {
		if r.MultipartForm != nil {
			defer r.MultipartForm.RemoveAll()
		}
		var tooBig *http.MaxBytesError
		if errors.As(err, &tooBig) {
			return nil, "", attachments.ErrTooLarge
		}
		return nil, "", errPages
	}
	defer r.MultipartForm.RemoveAll()

	parts := r.MultipartForm.File["file"]
	languages := r.MultipartForm.Value["language"]
	if len(parts) < 1 || len(parts) > ocr.MaxPages || len(languages) > 1 {
		return nil, "", errPages
	}
	for _, part := range parts {
		if part.Size > ocr.MaxPageBytes {
			return nil, "", attachments.ErrTooLarge
		}
		page, err := readPart(part)
		if err != nil {
			return nil, "", err
		}
		pages = append(pages, page)
	}
	if len(languages) == 1 {
		language = languages[0]
	}
	return pages, language, nil
}

func readPart(part *multipart.FileHeader) ([]byte, error) {
	f, err := part.Open()
	if err != nil {
		return nil, err
	}
	defer f.Close()
	return io.ReadAll(f)
}

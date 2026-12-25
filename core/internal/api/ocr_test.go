package api

import (
	"bytes"
	"context"
	"errors"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/countingticks/openvatra/core/internal/ocr"
)

// pageReader is a PageReader that records what it gets.
type pageReader struct {
	result   ocr.Result
	err      error
	calls    int
	pages    []string
	language string
}

func (p *pageReader) Read(_ context.Context, pages [][]byte, language string) (ocr.Result, error) {
	p.calls++
	for _, page := range pages {
		p.pages = append(p.pages, string(page))
	}
	p.language = language
	return p.result, p.err
}

// pageReaderFunc is a PageReader in one function.
type pageReaderFunc func(ctx context.Context) (ocr.Result, error)

func (f pageReaderFunc) Read(ctx context.Context, _ [][]byte, _ string) (ocr.Result, error) {
	return f(ctx)
}

// pagesForm is a body with these pages and languages.
func pagesForm(t *testing.T, pages, languages []string) (contentType string, body *bytes.Buffer) {
	t.Helper()
	body = &bytes.Buffer{}
	mw := multipart.NewWriter(body)
	for _, page := range pages {
		part, err := mw.CreateFormFile("file", "page.jpg")
		if err != nil {
			t.Fatal(err)
		}
		if _, err := part.Write([]byte(page)); err != nil {
			t.Fatal(err)
		}
	}
	for _, language := range languages {
		if err := mw.WriteField("language", language); err != nil {
			t.Fatal(err)
		}
	}
	if err := mw.Close(); err != nil {
		t.Fatal(err)
	}
	return mw.FormDataContentType(), body
}

func recognizeOn(t *testing.T, reader PageReader, contentType string, body *bytes.Buffer) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, "/api/attachments/ocr", body)
	req.Host = "127.0.0.1:53121"
	req.Header.Set("Authorization", "Bearer "+testToken)
	req.Header.Set("Content-Type", contentType)
	rec := httptest.NewRecorder()
	testHandler(t, Deps{OCR: reader}).ServeHTTP(rec, req)
	return rec
}

func TestRecognizeHandsThePagesOnAndAnswersTheirTexts(t *testing.T) {
	reader := &pageReader{result: ocr.Result{Texts: []string{"a", ""}, Language: "ro-RO", Unsure: []int{1}}}
	contentType, body := pagesForm(t, []string{"first", "second"}, []string{"en-US"})
	rec := recognizeOn(t, reader, contentType, body)
	if got := strings.TrimSpace(rec.Body.String()); rec.Code != http.StatusOK || got != `{"texts":["a",""],"language":"ro-RO","unsure":[1]}` {
		t.Errorf("answer = %d %s", rec.Code, got)
	}
	if !slices.Equal(reader.pages, []string{"first", "second"}) || reader.language != "en-US" {
		t.Errorf("the reader got %q, language %q", reader.pages, reader.language)
	}
}

func TestRecognizeAnswersNoUnsurePagesAsAnEmptyArray(t *testing.T) {
	reader := &pageReader{result: ocr.Result{Texts: []string{"a"}}}
	contentType, body := pagesForm(t, []string{"first"}, nil)
	rec := recognizeOn(t, reader, contentType, body)
	if got := strings.TrimSpace(rec.Body.String()); rec.Code != http.StatusOK || !strings.Contains(got, `"unsure":[]`) {
		t.Errorf("answer = %d %s", rec.Code, got)
	}
}

func TestRecognizeWithoutALanguage(t *testing.T) {
	reader := &pageReader{result: ocr.Result{Texts: []string{"a"}}, language: "not called"}
	contentType, body := pagesForm(t, []string{"first"}, nil)
	if rec := recognizeOn(t, reader, contentType, body); rec.Code != http.StatusOK || reader.language != "" {
		t.Errorf("answer = %d %s, language %q", rec.Code, rec.Body, reader.language)
	}
}

func TestRecognizeRefusesABadBody(t *testing.T) {
	form := func(pages, languages []string) func(*testing.T) (string, *bytes.Buffer) {
		return func(t *testing.T) (string, *bytes.Buffer) { return pagesForm(t, pages, languages) }
	}
	tests := map[string]struct {
		body   func(*testing.T) (string, *bytes.Buffer)
		status int
		code   string
	}{
		"no file":       {form(nil, []string{"en-US"}), 400, "bad_request"},
		"six files":     {form([]string{"1", "2", "3", "4", "5", "6"}, nil), 400, "bad_request"},
		"two languages": {form([]string{"1"}, []string{"en-US", "ro-RO"}), 400, "bad_request"},
		"a JSON body": {func(*testing.T) (string, *bytes.Buffer) {
			return "application/json", bytes.NewBufferString(`{"file":"x"}`)
		}, 400, "bad_request"},
		"a page over 8 MB": {form([]string{"1", strings.Repeat("x", ocr.MaxPageBytes+1)}, nil), 413, "attachment_too_large"},
		"a body over the limit": {form([]string{strings.Repeat("x", recognizeCap)}, nil), 413,
			"attachment_too_large"},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			reader := &pageReader{}
			contentType, body := tt.body(t)
			rec := recognizeOn(t, reader, contentType, body)
			wantError(t, routeResult{code: rec.Code, body: rec.Body.String()}, tt.status, tt.code, "")
			if reader.calls != 0 {
				t.Error("the reader was called")
			}
		})
	}
}

func TestRecognizeAnswersTheReadersErrors(t *testing.T) {
	tests := []struct {
		err     error
		status  int
		code    string
		message string
	}{
		{ocr.ErrUnavailable, 422, "ocr_unavailable", "Install a Windows language with text recognition."},
		{ocr.ErrFailed, 500, "ocr_failed", "The text of this file couldn't be read."},
		{ocr.ErrImage, 422, "attachment_unreadable", "This file couldn't be read."},
	}
	for _, tt := range tests {
		t.Run(tt.code, func(t *testing.T) {
			contentType, body := pagesForm(t, []string{"1"}, nil)
			rec := recognizeOn(t, &pageReader{err: tt.err}, contentType, body)
			wantError(t, routeResult{code: rec.Code, body: rec.Body.String()}, tt.status, tt.code, tt.message)
		})
	}
}

func TestRecognizeEndsWhenTheClientGoesAway(t *testing.T) {
	started, ended := make(chan struct{}), make(chan error, 1)
	reader := pageReaderFunc(func(ctx context.Context) (ocr.Result, error) {
		close(started)
		<-ctx.Done()
		ended <- ctx.Err()
		return ocr.Result{}, ctx.Err()
	})
	// Not testHandler: nothing is answered to a client that left, which its check of every answer refuses.
	srv := httptest.NewServer(NewHandler(testDeps(Deps{OCR: reader})))
	defer srv.Close()
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	contentType, body := pagesForm(t, []string{"1"}, nil)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, srv.URL+"/api/attachments/ocr", body)
	if err != nil {
		t.Fatal(err)
	}
	req.Host = "127.0.0.1:53121"
	req.Header.Set("Authorization", "Bearer "+testToken)
	req.Header.Set("Content-Type", contentType)
	go func() {
		<-started
		cancel()
	}()
	if res, err := http.DefaultClient.Do(req); !errors.Is(err, context.Canceled) {
		if err == nil {
			res.Body.Close()
		}
		t.Fatalf("err = %v, want Canceled", err)
	}
	select {
	case err := <-ended:
		if !errors.Is(err, context.Canceled) {
			t.Errorf("the reader's context ended with %v", err)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("the reading went on")
	}
}

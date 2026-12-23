package api

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/countingticks/openvatra/core/internal/attachments"
	"github.com/countingticks/openvatra/core/internal/store"
)

const testPDF = "%PDF-1.7 \xff\x00 bytes"

// userFile writes a file of the user's and returns its path as Windows names it, without 8.3 names.
func userFile(t *testing.T, name, text string) string {
	t.Helper()
	dir, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, name)
	rewrite(t, path, text)
	return path
}

func rewrite(t *testing.T, path, text string) {
	t.Helper()
	if err := os.WriteFile(path, []byte(text), 0o600); err != nil {
		t.Fatal(err)
	}
}

func hashOf(text string) string {
	sum := sha256.Sum256([]byte(text))
	return hex.EncodeToString(sum[:])
}

func jsonBody(t *testing.T, fields map[string]string) string {
	t.Helper()
	b, err := json.Marshal(fields)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func link(t *testing.T, h http.Handler, id, path, hash string) *httptest.ResponseRecorder {
	t.Helper()
	return callHandler(h, http.MethodPut, "/api/sources/"+id, jsonBody(t, map[string]string{"path": path, "sha256": hash}))
}

// linkedPDF uploads the text of a PDF on disk and links the two.
func linkedPDF(t *testing.T, h http.Handler) (id, path string) {
	t.Helper()
	path = userFile(t, "report.pdf", testPDF)
	id = uploaded(t, uploadTo(t, h, "report.pdf", []byte("its text"), map[string]string{"source": "pdf"})).ID
	if rec := link(t, h, id, path, hashOf(testPDF)); rec.Code != http.StatusNoContent {
		t.Fatalf("link = %d %s", rec.Code, rec.Body)
	}
	return id, path
}

func wantSource(t *testing.T, rec *httptest.ResponseRecorder, want attachments.Source) {
	t.Helper()
	var got attachments.Source
	if err := json.Unmarshal(rec.Body.Bytes(), &got); rec.Code != http.StatusOK || err != nil || got != want {
		t.Fatalf("source = %d %s, want %+v", rec.Code, rec.Body, want)
	}
}

func wantContent(t *testing.T, rec *httptest.ResponseRecorder, contentType, text string) {
	t.Helper()
	if rec.Code != http.StatusOK || rec.Body.String() != text {
		t.Fatalf("content = %d %q, want %q", rec.Code, rec.Body, text)
	}
	for name, want := range map[string]string{"Content-Type": contentType, "X-Content-Type-Options": "nosniff",
		"Cache-Control": "no-store"} {
		if got := rec.Header().Get(name); got != want {
			t.Errorf("%s = %q, want %q", name, got, want)
		}
	}
}

func TestALinkedFileIsReadBackByItsID(t *testing.T) {
	h, _ := newAttachmentsHandlerOn(t)
	id, path := linkedPDF(t, h)
	ui := issueUI(t, h)

	wantSource(t, callWith(h, http.MethodGet, "/api/sources/"+id, ui),
		attachments.Source{ID: id, Name: "report.pdf", Path: path, State: "ok"})
	wantContent(t, callWith(h, http.MethodGet, "/api/sources/"+id+"/content", ui), "application/pdf", testPDF)

	rec := callHandler(h, http.MethodGet, "/api/sources/"+id+"/verified", "")
	var got VerifiedSource
	if err := json.Unmarshal(rec.Body.Bytes(), &got); rec.Code != http.StatusOK || err != nil || got.Path != path {
		t.Fatalf("verified = %d %s", rec.Code, rec.Body)
	}
}

func TestAnOpenedFileIsAnsweredAsText(t *testing.T) {
	h, _ := newAttachmentsHandlerOn(t)
	path := userFile(t, "notes.md", "# Notes")
	rec := callHandler(h, http.MethodPost, "/api/sources", jsonBody(t, map[string]string{"path": path}))
	var src attachments.Source
	if err := json.Unmarshal(rec.Body.Bytes(), &src); err != nil {
		t.Fatal(err)
	}
	wantSource(t, rec, attachments.Source{ID: src.ID, Name: "notes.md", Path: path, State: "ok"})
	wantContent(t, callWith(h, http.MethodGet, "/api/sources/"+src.ID+"/content", issueUI(t, h)),
		"text/plain; charset=utf-8", "# Notes")

	rewrite(t, path, "\x00binary")
	wantErrorCode(t, callHandler(h, http.MethodGet, "/api/sources/"+src.ID+"/content", ""), 415, "attachment_type")
	wantErrorCode(t, callHandler(h, http.MethodPost, "/api/sources",
		jsonBody(t, map[string]string{"path": userFile(t, "a.exe", "MZ")})), 415, "attachment_type")
}

func TestOnlyTheShellNamesAPath(t *testing.T) {
	h, _ := newAttachmentsHandlerOn(t)
	id, _ := linkedPDF(t, h)
	ui := issueUI(t, h)
	for _, c := range []struct {
		method, path string
		shell        bool
	}{
		{http.MethodPut, "/api/sources/" + id, true},
		{http.MethodPost, "/api/sources", true},
		{http.MethodGet, "/api/sources/" + id + "/verified", true},
		{http.MethodGet, "/api/sources/" + id, false},
		{http.MethodGet, "/api/sources/" + id + "/content", false},
	} {
		t.Run(c.method+" "+c.path, func(t *testing.T) {
			if c.shell {
				wantErrorCode(t, callWith(h, c.method, c.path, ui), 403, "forbidden_scope")
			}
			wantErrorCode(t, callWith(h, c.method, c.path, ""), 401, "unauthorized")
		})
	}
}

func TestSourceRoutesOfAnUnknownIDAreNotFound(t *testing.T) {
	h, _ := newAttachmentsHandlerOn(t)
	id := store.NewID()
	wantErrorCode(t, link(t, h, id, userFile(t, "a.txt", "hi"), hashOf("hi")), 404, "attachment_not_found")
	for _, path := range []string{"", "/content", "/verified"} {
		wantErrorCode(t, callHandler(h, http.MethodGet, "/api/sources/"+id+path, ""), 404, "attachment_not_found")
	}
}

func TestReplacedRemovedAndRefusedFiles(t *testing.T) {
	h, _ := newAttachmentsHandlerOn(t)
	id, path := linkedPDF(t, h)
	wantUnread := func(status int, code string) {
		t.Helper()
		for _, part := range []string{"/content", "/verified"} {
			wantErrorCode(t, callHandler(h, http.MethodGet, "/api/sources/"+id+part, ""), status, code)
		}
	}
	rewrite(t, path, strings.ToLower(testPDF))
	wantUnread(409, "source_changed")
	wantErrorCode(t, link(t, h, id, path, hashOf(testPDF)), 409, "source_changed")

	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	wantUnread(404, "source_missing")
	wantErrorCode(t, link(t, h, id, path, hashOf(testPDF)), 404, "source_missing")

	const network = `\\server\x.pdf`
	wantErrorCode(t, link(t, h, id, network, hashOf(testPDF)), 404, "source_missing")
	wantErrorCode(t, callHandler(h, http.MethodPost, "/api/sources", jsonBody(t, map[string]string{"path": network})),
		404, "source_missing")
}

func TestBadSourceInput(t *testing.T) {
	h, _ := newAttachmentsHandlerOn(t)
	id, path := linkedPDF(t, h)
	for name, c := range map[string]struct{ path, hash string }{
		"a hash in capitals": {path, strings.ToUpper(hashOf(testPDF))},
		"a short hash":       {path, "ab"},
		"an empty path":      {"", hashOf(testPDF)},
		"a path too long":    {`C:\` + strings.Repeat("a", 32_765), hashOf(testPDF)},
	} {
		t.Run(name, func(t *testing.T) { wantErrorCode(t, link(t, h, id, c.path, c.hash), 400, "bad_request") })
	}
	wantErrorCode(t, callHandler(h, http.MethodPost, "/api/sources", `{"path":""}`), 400, "bad_request")
	wantErrorCode(t, callHandler(h, http.MethodPost, "/api/sources", `{}`), 400, "invalid_request")
}

func TestSourceRoutesWithoutTheServiceAnswer503(t *testing.T) {
	h := testHandler(t, Deps{})
	id := store.NewID()
	wantErrorCode(t, link(t, h, id, `C:\a.pdf`, hashOf("hi")), 503, "chat_unavailable")
	wantErrorCode(t, callHandler(h, http.MethodPost, "/api/sources", `{"path":"C:\\a.pdf"}`), 503, "chat_unavailable")
	for _, path := range []string{"", "/content", "/verified"} {
		wantErrorCode(t, callHandler(h, http.MethodGet, "/api/sources/"+id+path, ""), 503, "chat_unavailable")
	}
}

package api

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/countingticks/openvatra/core/internal/attachments"
	"github.com/countingticks/openvatra/core/internal/event"
	"github.com/countingticks/openvatra/core/internal/projects"
	"github.com/countingticks/openvatra/core/internal/rag"
	"github.com/countingticks/openvatra/core/internal/store"
)

// fakeFileIndex is the work it answers by file id.
type fakeFileIndex map[string]rag.Work

func (x fakeFileIndex) Work(ids []string) []rag.Work {
	out := make([]rag.Work, len(ids))
	for i, id := range ids {
		out[i] = x[id]
	}
	return out
}

// newProjectsFixture is newRunsFixture with the projects service over the same store, chats and files.
func newProjectsFixture(t *testing.T) *runsFixture {
	t.Helper()
	f := newRunsFixture(t, chatModels, hiTurn)
	f.deps.Projects = projects.New(projects.Config{Store: f.store, Chats: f.deps.Chats, Files: f.deps.Attachments})
	f.h = testHandler(t, f.deps)
	return f
}

func projectOf(t *testing.T, rec *httptest.ResponseRecorder, status int) ProjectBody {
	t.Helper()
	if rec.Code != status {
		t.Fatalf("got %d %s, want %d", rec.Code, rec.Body, status)
	}
	var body ProjectBody
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	return body
}

func TestProjectRoutesMakeListReadAndChangeProjects(t *testing.T) {
	f := newProjectsFixture(t)
	if rec := f.call(http.MethodGet, "/api/projects", ""); rec.Code != 200 || !strings.Contains(rec.Body.String(), `"projects":[]`) {
		t.Errorf("GET without projects = %d %s, want an empty list", rec.Code, rec.Body)
	}
	trip := projectOf(t, f.call(http.MethodPost, "/api/projects", `{"name":" Trip "}`), http.StatusCreated)
	if p := trip.Project; p.ID == "" || p.Name != "Trip" || p.Instructions != "" || p.CreatedAt == 0 || trip.Seq == 0 {
		t.Errorf("POST = %+v", trip)
	}
	work := projectOf(t, f.call(http.MethodPost, "/api/projects", `{"name":"Work"}`), http.StatusCreated)

	path := "/api/projects/" + trip.Project.ID
	want := trip.Project
	want.Instructions = "Prices in euro."
	got := projectOf(t, f.call(http.MethodPatch, path, `{"instructions":"Prices in euro."}`), http.StatusOK)
	if got.Project != want || got.Seq <= work.Seq {
		t.Errorf("PATCH instructions = %+v, want %+v after %d", got, want, work.Seq)
	}
	want.Name = "Lisbon"
	got = projectOf(t, f.call(http.MethodPatch, path, `{"name":"Lisbon"}`), http.StatusOK)
	if got.Project != want {
		t.Errorf("PATCH name = %+v, want %+v", got.Project, want)
	}
	if read := projectOf(t, f.call(http.MethodGet, path, ""), http.StatusOK); read != got {
		t.Errorf("GET = %+v, want %+v", read, got)
	}

	var list ProjectList
	f.get("/api/projects", &list)
	if len(list.Projects) != 2 || list.Projects[0] != work.Project || list.Projects[1] != want || list.Seq != got.Seq {
		t.Errorf("list = %+v, want Work then Lisbon at %d", list, got.Seq)
	}
}

func TestDeleteProjectDeletesItsChatsToo(t *testing.T) {
	f := newProjectsFixture(t)
	project := projectOf(t, f.call(http.MethodPost, "/api/projects", `{"name":"Trip"}`), http.StatusCreated).Project
	ref := f.start(`{"requestId":"r1","text":"hello"}`)
	f.waitFor("run.finished", ref.RunID)
	if _, err := f.store.Log().Append(context.Background(), "chat:"+ref.ChatID,
		event.ChatProject{ProjectID: project.ID}); err != nil {
		t.Fatal(err)
	}

	path := "/api/projects/" + project.ID
	if rec := f.call(http.MethodDelete, path, ""); rec.Code != http.StatusNoContent {
		t.Fatalf("DELETE = %d %s, want 204", rec.Code, rec.Body)
	}
	wantErrorCode(t, f.call(http.MethodGet, path, ""), 404, "project_not_found")
	wantErrorCode(t, f.call(http.MethodGet, "/api/chats/"+ref.ChatID, ""), 404, "chat_not_found")
}

func TestProjectRouteErrors(t *testing.T) {
	f := newProjectsFixture(t)
	f.call(http.MethodPost, "/api/projects", `{"name":"Științe"}`)
	id := projectOf(t, f.call(http.MethodPost, "/api/projects", `{"name":"Trip"}`), http.StatusCreated).Project.ID
	const (
		missing = "No project with that id."
		taken   = "There is already a project with this name."
		badName = "project: name must be 1 to 80 characters on one line"
	)
	for _, c := range []struct {
		method, path, body string
		status             int
		code, message      string // message "" = not checked
	}{
		{http.MethodPost, "/api/projects", `{"name":" "}`, 400, "bad_request", badName},
		{http.MethodPost, "/api/projects", `{}`, 400, "invalid_request", ""},
		{http.MethodPost, "/api/projects", `{"name":"ȘTIINȚE"}`, 409, "project_exists", taken},
		{http.MethodPatch, "/api/projects/" + id, `{"name":"științe"}`, 409, "project_exists", taken},
		{http.MethodPatch, "/api/projects/" + id, `{"name":"a\nb"}`, 400, "bad_request", badName},
		{http.MethodPatch, "/api/projects/" + id, `{"instructions":"` + strings.Repeat("a", 4001) + `"}`, 400, "bad_request",
			"project: instructions must be at most 4,000 characters"},
		{http.MethodGet, "/api/projects/nope", "", 404, "project_not_found", missing},
		{http.MethodPatch, "/api/projects/nope", `{"name":"x"}`, 404, "project_not_found", missing},
		{http.MethodDelete, "/api/projects/nope", "", 404, "project_not_found", missing},
	} {
		rec := f.call(c.method, c.path, c.body)
		wantErrorCode(t, rec, c.status, c.code)
		if got := errorBody(t, rec)["message"]; c.message != "" && got != c.message {
			t.Errorf("%s %s: message %q, want %q", c.method, c.path, got, c.message)
		}
	}
}

func (f *runsFixture) newProject(name string) string {
	f.t.Helper()
	return projectOf(f.t, f.call(http.MethodPost, "/api/projects", `{"name":"`+name+`"}`), http.StatusCreated).Project.ID
}

func (f *runsFixture) addFile(project, name string, data []byte, fields map[string]string) *httptest.ResponseRecorder {
	f.t.Helper()
	contentType, body := multipartBody(f.t, name, data, fields)
	req := httptest.NewRequest(http.MethodPost, "/api/projects/"+project+"/files", body)
	req.Host = "127.0.0.1:53121"
	req.Header.Set("Authorization", "Bearer "+testToken)
	req.Header.Set("Content-Type", contentType)
	rec := httptest.NewRecorder()
	f.h.ServeHTTP(rec, req)
	return rec
}

func (f *runsFixture) projectFiles(project string) []ProjectFile {
	f.t.Helper()
	var list ProjectFiles
	f.get("/api/projects/"+project+"/files", &list)
	if list.Files == nil || list.MaxFiles != 50 || list.MaxTokens != 3_000_000 {
		f.t.Fatalf("list = %+v, want files, 50 and 3,000,000", list)
	}
	return list.Files
}

func TestProjectFileRoutesAddListAndRemoveFiles(t *testing.T) {
	f := newProjectsFixture(t)
	index := fakeFileIndex{}
	f.deps.FileIndex = index
	f.h = testHandler(t, f.deps)
	project, other := f.newProject("Trip"), f.newProject("Work")
	if files := f.projectFiles(project); len(files) != 0 {
		t.Fatalf("files of a new project = %+v", files)
	}

	// The chat in the form doesn't exist, which an attachment's upload would refuse.
	notes := uploaded(t, f.addFile(project, "notes.txt", []byte("hi"), map[string]string{"chatId": store.NewID()}))
	law := uploaded(t, f.addFile(project, "law.pdf", []byte("Article 1"), map[string]string{"source": "pdf"}))
	if notes.Name != "notes.txt" || notes.Kind != "text" || law.Name != "law.pdf" || law.Mime != "application/pdf" {
		t.Errorf("added %+v and %+v", notes, law)
	}
	index[notes.ID] = rag.Work{State: "indexing", Done: 16, Total: 40}
	got := map[string]ProjectFile{}
	for _, file := range f.projectFiles(project) {
		got[file.ID] = file
	}
	if n := got[notes.ID]; len(got) != 2 || n.Attachment != notes || n.Index == nil ||
		*n.Index != (ProjectFileIndex{State: "indexing", Done: 16, Total: 40}) {
		t.Errorf("list = %+v, want notes.txt being indexed", got)
	}
	if l := got[law.ID]; l.Attachment != law || l.Index != nil {
		t.Errorf("law.pdf = %+v, want nothing left to index", l)
	}
	if files := f.projectFiles(other); len(files) != 0 {
		t.Errorf("files of another project = %+v", files)
	}

	content := f.call(http.MethodGet, "/api/attachments/"+law.ID+"/content", "")
	if content.Code != http.StatusOK || content.Body.String() != "Article 1" {
		t.Errorf("content = %d %s", content.Code, content.Body)
	}
	wantErrorCode(t, f.call(http.MethodDelete, "/api/attachments/"+law.ID, ""), 409, "attachment_in_use")

	wantErrorCode(t, f.call(http.MethodDelete, "/api/projects/"+other+"/files/"+law.ID, ""), 404, "attachment_not_found")
	if rec := f.call(http.MethodDelete, "/api/projects/"+project+"/files/"+law.ID, ""); rec.Code != http.StatusNoContent {
		t.Fatalf("DELETE = %d %s, want 204", rec.Code, rec.Body)
	}
	wantErrorCode(t, f.call(http.MethodGet, "/api/attachments/"+law.ID, ""), 404, "attachment_not_found")
	if files := f.projectFiles(project); len(files) != 1 || files[0].ID != notes.ID {
		t.Errorf("list after the delete = %+v, want notes.txt", files)
	}
}

func TestProjectFileErrors(t *testing.T) {
	f := newProjectsFixture(t)
	seed := func(project string, n, tokens int) {
		t.Helper()
		for range n {
			id := store.NewID()
			if err := f.store.InsertAttachment(t.Context(), store.AttachmentRow{ID: id, ProjectID: project, Kind: "text",
				Name: id + ".txt", Mime: "text/plain", Tokens: tokens, CreatedAt: 1, ClaimedAt: 1}); err != nil {
				t.Fatal(err)
			}
		}
	}
	project, full, heavy := f.newProject("Trip"), f.newProject("Full"), f.newProject("Heavy")
	uploaded(t, f.addFile(project, "report.txt", []byte("hi"), nil))
	seed(full, attachments.MaxProjectFiles, 1)
	seed(heavy, 1, attachments.MaxProjectTokens)

	const missing = "No project with that id."
	text := []byte("hi")
	for _, c := range []struct {
		name          string
		rec           *httptest.ResponseRecorder
		status        int
		code, message string
	}{
		{"an image", f.addFile(project, "shot.png", testPNG(t, 4, 4), nil), 415, "attachment_type",
			"Images can't be added to a project."},
		{"the 51st file", f.addFile(full, "a.txt", text, nil), 409, "project_full", "A project can have at most 50 files."},
		{"too much text", f.addFile(heavy, "a.txt", text, nil), 409, "project_full",
			"There isn't enough room left in this project for this file's text."},
		{"a name in use", f.addFile(project, "Report.TXT", text, nil), 409, "project_file_exists",
			"This project already has a file with this name. Remove it first."},
		{"add without a project", f.addFile("nope", "a.txt", text, nil), 404, "project_not_found", missing},
		{"list without a project", f.call(http.MethodGet, "/api/projects/nope/files", ""), 404, "project_not_found", missing},
		{"remove without a project", f.call(http.MethodDelete, "/api/projects/nope/files/x", ""), 404, "project_not_found",
			missing},
		{"remove an unknown file", f.call(http.MethodDelete, "/api/projects/"+project+"/files/"+store.NewID(), ""), 404,
			"attachment_not_found", "No attachment with that id."},
	} {
		t.Run(c.name, func(t *testing.T) {
			wantErrorCode(t, c.rec, c.status, c.code)
			if got := errorBody(t, c.rec)["message"]; got != c.message {
				t.Errorf("message %q, want %q", got, c.message)
			}
		})
	}
}

func TestDeleteProjectDeletesItsFilesToo(t *testing.T) {
	f := newProjectsFixture(t)
	project, other := f.newProject("Trip"), f.newProject("Work")
	gone := uploaded(t, f.addFile(project, "a.txt", []byte("a"), nil))
	kept := uploaded(t, f.addFile(other, "a.txt", []byte("b"), nil))
	if rec := f.call(http.MethodDelete, "/api/projects/"+project, ""); rec.Code != http.StatusNoContent {
		t.Fatalf("DELETE = %d %s, want 204", rec.Code, rec.Body)
	}
	wantErrorCode(t, f.call(http.MethodGet, "/api/attachments/"+gone.ID, ""), 404, "attachment_not_found")
	if files := f.projectFiles(other); len(files) != 1 || files[0].Attachment != kept {
		t.Errorf("files of the other project = %+v, want %+v", files, kept)
	}
}

func TestProjectRoutesWithoutADatabaseAre503(t *testing.T) {
	h := testHandler(t, Deps{})
	for _, c := range []struct{ method, path, body string }{
		{http.MethodGet, "/api/projects", ""},
		{http.MethodPost, "/api/projects", `{"name":"x"}`},
		{http.MethodGet, "/api/projects/x", ""},
		{http.MethodPatch, "/api/projects/x", `{"name":"x"}`},
		{http.MethodDelete, "/api/projects/x", ""},
		{http.MethodGet, "/api/projects/x/files", ""},
		{http.MethodPost, "/api/projects/x/files", ""},
		{http.MethodDelete, "/api/projects/x/files/y", ""},
	} {
		t.Run(c.method+" "+c.path, func(t *testing.T) {
			wantErrorCode(t, callHandler(h, c.method, c.path, c.body), 503, "chat_unavailable")
		})
	}
}

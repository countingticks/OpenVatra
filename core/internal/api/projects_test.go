package api

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/countingticks/openvatra/core/internal/event"
	"github.com/countingticks/openvatra/core/internal/projects"
)

// newProjectsFixture is newRunsFixture with the projects service over the same store and chats.
func newProjectsFixture(t *testing.T) *runsFixture {
	t.Helper()
	f := newRunsFixture(t, chatModels, hiTurn)
	f.deps.Projects = projects.New(projects.Config{Store: f.store, Chats: f.deps.Chats})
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

func TestProjectRoutesWithoutADatabaseAre503(t *testing.T) {
	h := testHandler(t, Deps{})
	for _, c := range []struct{ method, path, body string }{
		{http.MethodGet, "/api/projects", ""},
		{http.MethodPost, "/api/projects", `{"name":"x"}`},
		{http.MethodGet, "/api/projects/x", ""},
		{http.MethodPatch, "/api/projects/x", `{"name":"x"}`},
		{http.MethodDelete, "/api/projects/x", ""},
	} {
		t.Run(c.method+" "+c.path, func(t *testing.T) {
			wantErrorCode(t, callHandler(h, c.method, c.path, c.body), 503, "chat_unavailable")
		})
	}
}

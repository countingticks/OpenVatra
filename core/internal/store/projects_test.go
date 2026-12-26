package store

import (
	"errors"
	"slices"
	"testing"
	"time"

	"github.com/countingticks/openvatra/core/internal/event"
)

// newProject creates a project called name.
func newProject(t *testing.T, s *Store, name string) string {
	t.Helper()
	id := NewID()
	appendTo(t, s, "project:"+id, event.ProjectCreated{Name: name})
	return id
}

func TestProjectEventsMakeAndChangeTheRow(t *testing.T) {
	s, _ := newEventStore(t)
	id := NewID()
	created := appendTo(t, s, "project:"+id, event.ProjectCreated{Name: "Trip"})[0]
	want := ProjectRow{ID: id, Name: "Trip", CreatedAt: created.Time, LastSeq: created.Seq}
	if got, seq, err := s.Project(ctx, id); err != nil || got != want || seq != created.Seq {
		t.Errorf("created: %+v at %d, %v, want %+v at %d", got, seq, err, want, created.Seq)
	}

	updated := appendTo(t, s, "project:"+id, event.ProjectUpdated{Name: "Lisbon", Instructions: "Prices in euro."})[0]
	want.Name, want.Instructions, want.LastSeq = "Lisbon", "Prices in euro.", updated.Seq
	if got, seq, err := s.Project(ctx, id); err != nil || got != want || seq != updated.Seq {
		t.Errorf("updated: %+v at %d, %v, want %+v at %d", got, seq, err, want, updated.Seq)
	}
	if got, err := s.ProjectNamed(ctx, "lisbon"); err != nil || got != id {
		t.Errorf("ProjectNamed(lisbon) = %q, %v, want %s", got, err, id)
	}
	if got, err := s.ProjectNamed(ctx, "Trip"); err != nil || got != "" {
		t.Errorf("ProjectNamed(Trip) = %q, %v, want none", got, err)
	}
}

func TestAnUpdateOfAnUnknownProjectChangesNothing(t *testing.T) {
	s, _ := newEventStore(t)
	appendTo(t, s, "project:ghost", event.ProjectUpdated{Name: "x", Instructions: "y"})
	if rows, _, err := s.Projects(ctx); err != nil || len(rows) != 0 {
		t.Errorf("Projects = %+v, %v, want none", rows, err)
	}
	if _, _, err := s.Project(ctx, "ghost"); !errors.Is(err, ErrNotFound) {
		t.Errorf("Project = %v, want ErrNotFound", err)
	}
}

func TestProjectsAreListedNewestFirst(t *testing.T) {
	s, _ := newEventStore(t)
	first, second, third := newProject(t, s, "b"), newProject(t, s, "c"), newProject(t, s, "a")
	appendTo(t, s, "project:"+first, event.ProjectUpdated{Name: "b", Instructions: "changed last"})

	rows, seq, err := s.Projects(ctx)
	if err != nil {
		t.Fatal(err)
	}
	ids := []string{}
	for _, p := range rows {
		ids = append(ids, p.ID)
	}
	if want := []string{third, second, first}; !slices.Equal(ids, want) {
		t.Errorf("Projects = %v, want %v", ids, want)
	}
	if seq != head(t, s) {
		t.Errorf("seq = %d, want head %d", seq, head(t, s))
	}
}

func TestProjectNamedIgnoresCaseInAnyAlphabet(t *testing.T) {
	s, _ := newEventStore(t)
	id := newProject(t, s, "Științe")
	for name, want := range map[string]string{"științe": id, "ȘTIINȚE": id, "Stiinte": ""} {
		if got, err := s.ProjectNamed(ctx, name); err != nil || got != want {
			t.Errorf("ProjectNamed(%s) = %q, %v, want %q", name, got, err, want)
		}
	}
}

func TestASecondProjectWithTheNameInAnotherCaseFailsAndWritesNothing(t *testing.T) {
	s, _ := newEventStore(t)
	id := newProject(t, s, "Științe")
	other := newProject(t, s, "Trip")
	before := head(t, s)

	if _, err := s.Log().Append(ctx, "project:"+NewID(), event.ProjectCreated{Name: "ȘTIINȚE"}); err == nil {
		t.Error("a second created with the name was appended")
	}
	if _, err := s.Log().Append(ctx, "project:"+other, event.ProjectUpdated{Name: "științe"}); err == nil {
		t.Error("an update to the name was appended")
	}
	if after := head(t, s); after != before {
		t.Errorf("head moved from %d to %d", before, after)
	}
	if got := tableRows(t, s, "SELECT id, name FROM projects ORDER BY created_at"); !slices.Equal(got,
		[]string{"[" + id + " Științe]", "[" + other + " Trip]"}) {
		t.Errorf("projects = %v", got)
	}
}

func TestChatProjectMovesAChatAndKeepsUpdatedAt(t *testing.T) {
	s, _ := newEventStore(t)
	chatID, _ := newChat(t, s, "one")
	a, b := newProject(t, s, "a"), newProject(t, s, "b")
	before, _, err := s.Chat(ctx, chatID)
	if err != nil {
		t.Fatal(err)
	}
	for _, step := range []struct{ name, to, want string }{
		{"into a project", a, a},
		{"to another", b, b},
		{"out", "", ""},
		{"back in", a, a},
		{"to an unknown one", "ghost", ""},
	} {
		e := appendTo(t, s, "chat:"+chatID, event.ChatProject{ProjectID: step.to})[0]
		c, _, err := s.Chat(ctx, chatID)
		if err != nil {
			t.Fatal(err)
		}
		if c.ProjectID != step.want {
			t.Errorf("%s: ProjectID %q, want %q", step.name, c.ProjectID, step.want)
		}
		if c.UpdatedAt != before.UpdatedAt || c.LastSeq != e.Seq {
			t.Errorf("%s: UpdatedAt %d, LastSeq %d, want %d, %d", step.name, c.UpdatedAt, c.LastSeq, before.UpdatedAt, e.Seq)
		}
	}
}

func TestProjectChatsListsChatsWithoutAMessageToo(t *testing.T) {
	s, _ := newEventStore(t)
	id := newProject(t, s, "a")
	written, _ := newChat(t, s, "one")
	newChat(t, s, "in no project")
	empty := NewID()
	appendTo(t, s, "chat:"+empty, event.ChatCreated{Model: "m1", Profile: "chat"})
	for _, chatID := range []string{written, empty} {
		appendTo(t, s, "chat:"+chatID, event.ChatProject{ProjectID: id})
	}
	if got, err := s.ProjectChats(ctx, id); err != nil || !slices.Equal(got, []string{written, empty}) {
		t.Errorf("ProjectChats = %v, %v, want %v", got, err, []string{written, empty})
	}
}

func TestDeleteProjectTakesItsChatsOutThenPublishesProjectDeleted(t *testing.T) {
	s, bus := newEventStore(t)
	id, kept := newProject(t, s, "gone"), newProject(t, s, "kept")
	appendTo(t, s, "project:"+id, event.ProjectUpdated{Name: "gone", Instructions: "x"})
	first, _ := newChat(t, s, "one")
	second, _ := newChat(t, s, "two")
	other, _ := newChat(t, s, "in the kept project")
	for chatID, project := range map[string]string{first: id, second: id, other: kept} {
		appendTo(t, s, "chat:"+chatID, event.ChatProject{ProjectID: project})
	}
	before := head(t, s)
	_, live, cancel := bus.Subscribe(event.Filter{})
	defer cancel()

	if err := s.DeleteProject(ctx, id); err != nil {
		t.Fatal(err)
	}

	want := []string{
		`chat:` + first + ` chat.project {"projectId":""}`,
		`chat:` + second + ` chat.project {"projectId":""}`,
		`system project.deleted {"projectId":"` + id + `"}`,
	}
	line := func(e event.Event) string { return e.Stream + " " + e.Type + " " + string(e.Data) }
	var published []string
	for range want {
		select {
		case e := <-live:
			published = append(published, line(e))
		case <-time.After(5 * time.Second):
			t.Fatalf("published only %v", published)
		}
	}
	if !slices.Equal(published, want) {
		t.Errorf("published %v\nwant %v", published, want)
	}
	events, err := s.Log().Read(ctx, 0, event.Filter{}, 1000)
	if err != nil {
		t.Fatal(err)
	}
	var stored []string
	for _, e := range events {
		if e.Stream == "project:"+id {
			t.Errorf("left in the log: %s", line(e))
		}
		if e.Seq > before {
			stored = append(stored, line(e))
		}
	}
	if !slices.Equal(stored, want) {
		t.Errorf("stored %v\nwant %v", stored, want)
	}
	if _, _, err := s.Project(ctx, id); !errors.Is(err, ErrNotFound) {
		t.Errorf("Project = %v, want ErrNotFound", err)
	}
	for chatID, project := range map[string]string{first: "", second: "", other: kept} {
		if c, _, err := s.Chat(ctx, chatID); err != nil || c.ProjectID != project {
			t.Errorf("chat %s: ProjectID %q, %v, want %q", chatID, c.ProjectID, err, project)
		}
	}
	if got, err := s.ProjectNamed(ctx, "gone"); err != nil || got != "" {
		t.Errorf("ProjectNamed = %q, %v, want the name free", got, err)
	}
}

func TestDeleteProjectOfUnknownProjectIsErrNotFoundAndAppendsNothing(t *testing.T) {
	s, _ := newEventStore(t)
	newProject(t, s, "a")
	before := head(t, s)
	if err := s.DeleteProject(ctx, "nope"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("err = %v", err)
	}
	if after := head(t, s); after != before {
		t.Errorf("head moved from %d to %d", before, after)
	}
}

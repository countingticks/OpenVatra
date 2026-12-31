package projects

import (
	"context"
	"errors"
	"slices"
	"strings"
	"sync"
	"testing"

	"github.com/countingticks/openvatra/core/internal/event"
	"github.com/countingticks/openvatra/core/internal/store"
	"github.com/countingticks/openvatra/core/internal/store/storetest"
)

var bg = context.Background()

// fakeChats deletes chats from the store and records the ids it was asked for.
type fakeChats struct {
	store  *store.Store
	asked  []string
	before func(id string)  // nil = nothing; runs before each delete
	errors map[string]error // what Delete returns for an id instead of deleting it
}

func (f *fakeChats) Delete(ctx context.Context, id string) error {
	f.asked = append(f.asked, id)
	if f.before != nil {
		f.before(id)
	}
	if err, ok := f.errors[id]; ok {
		return err
	}
	return f.store.DeleteChat(ctx, id)
}

// fakeFiles records the projects whose files it was asked to delete, and whether each was gone by then.
type fakeFiles struct {
	store *store.Store
	asked []string
	gone  []bool
	err   error
}

func (f *fakeFiles) DeleteProject(ctx context.Context, id string) error {
	_, _, err := f.store.Project(ctx, id)
	f.asked, f.gone = append(f.asked, id), append(f.gone, errors.Is(err, store.ErrNotFound))
	return f.err
}

type fixture struct {
	t     *testing.T
	store *store.Store
	chats *fakeChats
	files *fakeFiles
	svc   *Service

	instructed []string        // the project of each InstructionsChanged
	heard      func(id string) // run at each, after it is recorded; nil = nothing
}

func newFixture(t *testing.T) *fixture {
	t.Helper()
	st, err := store.Open(storetest.Dir(t), event.NewBus(256))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	chats := &fakeChats{store: st, errors: map[string]error{}}
	files := &fakeFiles{store: st}
	f := &fixture{t: t, store: st, chats: chats, files: files}
	f.svc = New(Config{Store: st, Chats: chats, Files: files, InstructionsChanged: func(id string) {
		f.instructed = append(f.instructed, id)
		if f.heard != nil {
			f.heard(id)
		}
	}})
	return f
}

func (f *fixture) create(name string) store.ProjectRow {
	f.t.Helper()
	p, _, err := f.svc.Create(bg, name)
	if err != nil {
		f.t.Fatal(err)
	}
	return p
}

// chatIn makes a chat in a project ("" = none), then appends more to it.
func (f *fixture) chatIn(project string, more ...event.Payload) string {
	f.t.Helper()
	id := store.NewID()
	events := append([]event.Payload{event.ChatCreated{Model: "m1", Profile: "chat"},
		event.ChatProject{ProjectID: project}}, more...)
	if _, err := f.store.Log().Append(bg, "chat:"+id, events...); err != nil {
		f.t.Fatal(err)
	}
	return id
}

func (f *fixture) wantGone(chatID string) {
	f.t.Helper()
	if _, _, err := f.store.Chat(bg, chatID); !errors.Is(err, store.ErrNotFound) {
		f.t.Errorf("chat %s = %v, want ErrNotFound", chatID, err)
	}
}

func (f *fixture) head() int64 {
	f.t.Helper()
	info, err := f.store.Log().Info(bg)
	if err != nil {
		f.t.Fatal(err)
	}
	return info.Head
}

func (f *fixture) names() []string {
	f.t.Helper()
	rows, _, err := f.svc.List(bg)
	if err != nil {
		f.t.Fatal(err)
	}
	names := []string{}
	for _, p := range rows {
		names = append(names, p.Name)
	}
	return names
}

func TestNamesAreTrimmedAndChecked(t *testing.T) {
	long := strings.Repeat("ș", 80)
	for _, c := range []struct {
		name, in, want string // want "" = refused
	}{
		{"plain", "Trip", "Trip"},
		{"trimmed", "  Trip\n", "Trip"},
		{"80 characters", long, long},
		{"81 characters", long + "ș", ""},
		{"empty", "", ""},
		{"blank", " \t\n", ""},
		{"line feed", "a\nb", ""},
		{"carriage return", "a\rb", ""},
		{"line separator", "a\u2028b", ""},
	} {
		t.Run(c.name, func(t *testing.T) {
			f := newFixture(t)
			project := f.create("before")
			before := f.head()
			created, _, createErr := f.svc.Create(bg, c.in)
			if c.want == "" {
				_, _, updateErr := f.svc.Update(bg, project.ID, Change{Name: &c.in})
				for op, err := range map[string]error{"Create": createErr, "Update": updateErr} {
					if !errors.Is(err, ErrBadProject) || !strings.Contains(err.Error(), "name") {
						t.Errorf("%s = %v, want ErrBadProject about the name", op, err)
					}
				}
				if after := f.head(); after != before {
					t.Errorf("head moved from %d to %d", before, after)
				}
				return
			}
			if createErr != nil || created.Name != c.want {
				t.Errorf("Create = %q, %v, want %q", created.Name, createErr, c.want)
			}
		})
	}
}

func TestANameInUseWhateverItsCaseIsErrProjectExists(t *testing.T) {
	f := newFixture(t)
	science, trip := f.create("Științe"), f.create("Trip")
	before := f.head()
	taken := "ȘTIINȚE"
	if _, _, err := f.svc.Create(bg, taken); !errors.Is(err, store.ErrProjectExists) {
		t.Errorf("Create = %v, want ErrProjectExists", err)
	}
	if _, _, err := f.svc.Update(bg, trip.ID, Change{Name: &taken}); !errors.Is(err, store.ErrProjectExists) {
		t.Errorf("Update = %v, want ErrProjectExists", err)
	}
	if after := f.head(); after != before {
		t.Errorf("head moved from %d to %d", before, after)
	}

	got, seq, err := f.svc.Update(bg, science.ID, Change{Name: &taken})
	if err != nil || got.Name != taken || seq != before+1 {
		t.Errorf("changing the case of its own name = %+v at %d, %v, want %s at %d", got, seq, err, taken, before+1)
	}
}

func TestInstructionsAreTrimmedAndAtMost4000Characters(t *testing.T) {
	f := newFixture(t)
	p := f.create("Trip")
	most := strings.Repeat("ș", 4000)
	padded := " " + most + "\n"
	got, _, err := f.svc.Update(bg, p.ID, Change{Instructions: &padded})
	if err != nil || got.Instructions != most || got.Name != "Trip" {
		t.Errorf("4,000 characters: %d kept, name %q, %v", len([]rune(got.Instructions)), got.Name, err)
	}
	before := f.head()
	over := most + "ș"
	if _, _, err := f.svc.Update(bg, p.ID, Change{Instructions: &over}); !errors.Is(err, ErrBadProject) ||
		!strings.Contains(err.Error(), "instructions") {
		t.Errorf("4,001 characters = %v, want ErrBadProject about the instructions", err)
	}
	if after := f.head(); after != before {
		t.Errorf("head moved from %d to %d", before, after)
	}
}

func TestAnUpdateThatChangesNothingAppendsNothing(t *testing.T) {
	f := newFixture(t)
	p := f.create("Trip")
	text := "Prices in euro."
	want, _, err := f.svc.Update(bg, p.ID, Change{Instructions: &text})
	if err != nil {
		t.Fatal(err)
	}
	before := f.head()
	name, padded := " Trip ", text+"\n"
	for label, c := range map[string]Change{"nothing": {}, "the same": {Name: &name, Instructions: &padded}} {
		if got, seq, err := f.svc.Update(bg, p.ID, c); err != nil || got != want || seq != before {
			t.Errorf("%s: %+v at %d, %v, want %+v at %d", label, got, seq, err, want, before)
		}
	}
	if after := f.head(); after != before {
		t.Errorf("head moved from %d to %d", before, after)
	}
}

func TestOnlyOtherInstructionsAreTold(t *testing.T) {
	f := newFixture(t)
	p := f.create("Trip")
	text, same, name, long := "Prices in euro.", " Prices in euro.\n", "Journey", strings.Repeat("x", 4001)
	for _, c := range []struct {
		name    string
		change  Change
		refused bool
		want    []string
	}{
		{"new instructions", Change{Instructions: &text}, false, []string{p.ID}},
		{"a name alone", Change{Name: &name}, false, nil},
		{"the same instructions", Change{Instructions: &same}, false, nil},
		{"too long", Change{Instructions: &long}, true, nil},
	} {
		f.instructed = nil
		if _, _, err := f.svc.Update(bg, p.ID, c.change); (err != nil) != c.refused {
			t.Fatalf("%s: %v", c.name, err)
		}
		if !slices.Equal(f.instructed, c.want) {
			t.Errorf("%s: told %q, want %q", c.name, f.instructed, c.want)
		}
	}
}

func TestTheServiceCanBeUsedWhileOtherInstructionsAreTold(t *testing.T) {
	f := newFixture(t)
	p := f.create("Trip")
	text, name := "Prices in euro.", "Journey"
	var seen store.ProjectRow
	f.heard = func(id string) { // would deadlock under the mutex
		var err error
		if seen, _, err = f.svc.Get(bg, id); err != nil {
			t.Error(err)
		}
		if _, _, err := f.svc.Update(bg, id, Change{Name: &name}); err != nil {
			t.Error(err)
		}
	}
	if _, _, err := f.svc.Update(bg, p.ID, Change{Instructions: &text}); err != nil {
		t.Fatal(err)
	}
	if seen.Instructions != text || !slices.Equal(f.names(), []string{name}) {
		t.Errorf("Get inside it = %+v, names after = %q", seen, f.names())
	}
}

func TestDeleteDeletesEachOfItsChatsOnceAndKeepsOthers(t *testing.T) {
	f := newFixture(t)
	p, other := f.create("Trip"), f.create("Other")
	plain := f.chatIn(p.ID)
	pinned := f.chatIn(p.ID, event.ChatPinned{Pinned: true})
	archived := f.chatIn(p.ID, event.ChatArchived{Archived: true})
	elsewhere, loose := f.chatIn(other.ID), f.chatIn("")
	if err := f.svc.Delete(bg, p.ID); err != nil {
		t.Fatal(err)
	}
	want := []string{plain, pinned, archived}
	if !slices.Equal(f.chats.asked, want) {
		t.Errorf("deleted chats %v, want %v", f.chats.asked, want)
	}
	for _, id := range want {
		f.wantGone(id)
	}
	for id, project := range map[string]string{elsewhere: other.ID, loose: ""} {
		if c, _, err := f.store.Chat(bg, id); err != nil || c.ProjectID != project {
			t.Errorf("a chat outside the project: ProjectID %q, %v, want %q", c.ProjectID, err, project)
		}
	}
	if got := f.names(); !slices.Equal(got, []string{"Other"}) {
		t.Errorf("projects = %v, want only Other", got)
	}
}

func TestDeleteTakesAChatAddedMeanwhileToo(t *testing.T) {
	f := newFixture(t)
	p := f.create("Trip")
	first := f.chatIn(p.ID)
	var added string
	f.chats.before = func(string) {
		if added == "" {
			added = f.chatIn(p.ID)
		}
	}
	if err := f.svc.Delete(bg, p.ID); err != nil {
		t.Fatal(err)
	}
	if want := []string{first, added}; !slices.Equal(f.chats.asked, want) {
		t.Errorf("deleted chats %v, want %v", f.chats.asked, want)
	}
	f.wantGone(first)
	f.wantGone(added)
	if got := f.names(); len(got) != 0 {
		t.Errorf("projects = %v, want none", got)
	}
}

func TestDeleteGoesOnWhenAChatIsAlreadyGone(t *testing.T) {
	f := newFixture(t)
	p := f.create("Trip")
	first, second := f.chatIn(p.ID), f.chatIn(p.ID)
	f.chats.before = func(id string) { // deleted from the sidebar at the same time
		if id == first {
			if err := f.store.DeleteChat(bg, first); err != nil {
				t.Error(err)
			}
		}
	}
	if err := f.svc.Delete(bg, p.ID); err != nil {
		t.Fatal(err)
	}
	f.wantGone(second)
	if got := f.names(); len(got) != 0 {
		t.Errorf("projects = %v, want none", got)
	}
}

func TestDeleteStopsWhenADeletedChatIsStillThere(t *testing.T) {
	f := newFixture(t)
	p := f.create("Trip")
	chatID := f.chatIn(p.ID)
	f.chats.errors[chatID] = nil // says it is deleted, and isn't
	if err := f.svc.Delete(bg, p.ID); err == nil {
		t.Error("Delete = nil, want an error")
	}
	if !slices.Equal(f.chats.asked, []string{chatID}) {
		t.Errorf("asked for %v, want %s once", f.chats.asked, chatID)
	}
	if _, _, err := f.svc.Get(bg, p.ID); err != nil {
		t.Errorf("Get = %v, want the project still there", err)
	}
}

func TestDeleteKeepsTheProjectWhenAChatFails(t *testing.T) {
	f := newFixture(t)
	p := f.create("Trip")
	first, second := f.chatIn(p.ID), f.chatIn(p.ID)
	locked := errors.New("disk locked")
	f.chats.errors[second] = locked
	if err := f.svc.Delete(bg, p.ID); !errors.Is(err, locked) {
		t.Fatalf("Delete = %v, want %v", err, locked)
	}
	if !slices.Equal(f.chats.asked, []string{first, second}) {
		t.Errorf("deleted chats %v, want %v", f.chats.asked, []string{first, second})
	}
	if _, _, err := f.svc.Get(bg, p.ID); err != nil {
		t.Errorf("Get = %v, want the project still there", err)
	}
	if left, err := f.store.ProjectChats(bg, p.ID); err != nil || !slices.Equal(left, []string{second}) {
		t.Errorf("chats left = %v, %v, want %v", left, err, []string{second})
	}

	delete(f.chats.errors, second)
	if err := f.svc.Delete(bg, p.ID); err != nil {
		t.Errorf("a second Delete = %v", err)
	}
	if got := f.names(); len(got) != 0 {
		t.Errorf("projects = %v, want none", got)
	}
}

func TestDeleteDeletesTheFilesAfterTheProject(t *testing.T) {
	for name, fails := range map[string]error{"deleted": nil, "a failure keeps the delete": errors.New("disk locked")} {
		t.Run(name, func(t *testing.T) {
			f := newFixture(t)
			p := f.create("Trip")
			f.files.err = fails
			if err := f.svc.Delete(bg, p.ID); err != nil {
				t.Fatal(err)
			}
			if !slices.Equal(f.files.asked, []string{p.ID}) || !slices.Equal(f.files.gone, []bool{true}) {
				t.Errorf("files deleted of %v, project gone %v, want %s once, gone", f.files.asked, f.files.gone, p.ID)
			}
			if _, _, err := f.svc.Get(bg, p.ID); !errors.Is(err, ErrNotFound) {
				t.Errorf("Get = %v, want ErrNotFound", err)
			}
		})
	}
}

func TestDeleteKeepsTheFilesWhenAChatFails(t *testing.T) {
	f := newFixture(t)
	p := f.create("Trip")
	f.chats.errors[f.chatIn(p.ID)] = errors.New("disk locked")
	if err := f.svc.Delete(bg, p.ID); err == nil {
		t.Fatal("Delete = nil, want an error")
	}
	if len(f.files.asked) != 0 {
		t.Errorf("files deleted of %v, want none", f.files.asked)
	}
}

func TestAnUnknownProjectIsErrNotFound(t *testing.T) {
	f := newFixture(t)
	before := f.head()
	name := "x"
	_, _, get := f.svc.Get(bg, "nope")
	_, _, update := f.svc.Update(bg, "nope", Change{Name: &name})
	for op, err := range map[string]error{
		"Get": get, "Update": update, "Delete": f.svc.Delete(bg, "nope"),
	} {
		if !errors.Is(err, ErrNotFound) || errors.Is(err, store.ErrNotFound) {
			t.Errorf("%s = %v, want projects.ErrNotFound", op, err)
		}
	}
	if after := f.head(); after != before {
		t.Errorf("head moved from %d to %d", before, after)
	}
}

func TestTwoCreatesOfOneNameAtOnceMakeOneProject(t *testing.T) {
	f := newFixture(t)
	errs := make([]error, 2)
	var wg sync.WaitGroup
	for i, name := range []string{"Trip", "TRIP"} {
		wg.Go(func() { _, _, errs[i] = f.svc.Create(bg, name) })
	}
	wg.Wait()
	made, refused := 0, 0
	for _, err := range errs {
		switch {
		case err == nil:
			made++
		case errors.Is(err, store.ErrProjectExists):
			refused++
		default:
			t.Errorf("Create = %v", err)
		}
	}
	if made != 1 || refused != 1 || len(f.names()) != 1 {
		t.Errorf("%d made, %d refused, projects %v, want one of each", made, refused, f.names())
	}
}

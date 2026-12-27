package attachments

import (
	"errors"
	"image/color"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"sync"
	"testing"
	"time"

	"github.com/countingticks/openvatra/core/internal/event"
	"github.com/countingticks/openvatra/core/internal/rag"
	"github.com/countingticks/openvatra/core/internal/store"
)

func (f *fixture) newProject(t *testing.T) string {
	t.Helper()
	id := store.NewID()
	if _, err := f.store.Log().Append(ctx, "project:"+id, event.ProjectCreated{Name: "Project " + id}); err != nil {
		t.Fatal(err)
	}
	return id
}

// seed adds n rows of a project without files, each of that many tokens.
func (f *fixture) seed(t *testing.T, project string, n, tokens int) {
	t.Helper()
	at := f.now.UnixMilli()
	for i := range n {
		if err := f.store.InsertAttachment(ctx, store.AttachmentRow{ID: store.NewID(), ProjectID: project, Kind: "text",
			Name: "seeded " + strconv.Itoa(i) + ".txt", Mime: mimeText, Tokens: tokens, CreatedAt: at, ClaimedAt: at}); err != nil {
			t.Fatal(err)
		}
	}
}

func (f *fixture) wantProjectFiles(t *testing.T, project string, want ...event.Attachment) {
	t.Helper()
	if got, err := f.svc.ProjectFiles(ctx, project); err != nil || !slices.Equal(got, want) {
		t.Fatalf("project files = %+v, %v, want %+v", got, err, want)
	}
}

func (f *fixture) wantFiles(t *testing.T, want ...string) {
	t.Helper()
	slices.Sort(want)
	if got := f.files(t); !slices.Equal(got, want) {
		t.Fatalf("files = %v, want %v", got, want)
	}
}

// onDisk is the two files of each of a folder's attachments.
func onDisk(folder string, as ...event.Attachment) []string {
	var out []string
	for _, a := range as {
		out = append(out, folder+"/"+a.ID, folder+"/"+a.ID+".txt")
	}
	return out
}

func TestPutInAProjectStoresAndIndexesEveryFile(t *testing.T) {
	f, x := newIndexedFixture(t)
	project := f.newProject(t)
	notes := f.put(t, Upload{Name: "notes.txt", Data: []byte("hi"), ProjectID: project})
	f.now = f.now.Add(time.Second)
	law := f.put(t, Upload{Name: "law.pdf", Data: []byte("Article 1"), Source: "pdf", ProjectID: project})

	f.wantFiles(t, onDisk(project, notes, law)...)
	f.wantProjectFiles(t, project, law, notes)
	if f.text(t, notes.ID) != "hi" || f.text(t, law.ID) != "Article 1" {
		t.Error("a file's text is not what was put")
	}
	row, err := f.store.Attachment(ctx, notes.ID)
	if err != nil || row.ProjectID != project || row.ChatID != "" || row.ClaimedAt != row.CreatedAt {
		t.Errorf("row = %+v, %v", row, err)
	}
	want := []rag.Doc{{ID: notes.ID, Name: "notes.txt", Text: "hi"}, {ID: law.ID, Name: "law.pdf", Text: "Article 1"}}
	if !slices.Equal(x.ensured, want) {
		t.Errorf("indexed %+v, want %+v", x.ensured, want)
	}
}

func TestPutInAProjectRefuses(t *testing.T) {
	small := Upload{Name: "small.txt", Data: []byte("hi")}
	measured := newFixture(t)
	tokens := measured.put(t, small).Tokens

	for _, c := range []struct {
		name   string
		before func(t *testing.T, f *fixture, project string)
		upload Upload
		want   error // nil = accepted
	}{
		{"an image", nil,
			Upload{Name: "shot.png", Data: encodeImage(t, "image/png", 4, 4, color.NRGBA{1, 2, 3, 255})}, ErrProjectImage},
		{"a name in use whatever its case", func(t *testing.T, f *fixture, project string) {
			at := f.now.UnixMilli()
			if err := f.store.InsertAttachment(ctx, store.AttachmentRow{ID: store.NewID(), ProjectID: project, Kind: "text",
				Name: "report.txt", Mime: mimeText, CreatedAt: at, ClaimedAt: at}); err != nil {
				t.Fatal(err)
			}
		}, Upload{Name: `C:\docs\Report.TXT`, Data: []byte("hi")}, ErrProjectFileNamed},
		{"the 50th file", func(t *testing.T, f *fixture, project string) { f.seed(t, project, 49, 1) }, small, nil},
		{"the 51st file", func(t *testing.T, f *fixture, project string) { f.seed(t, project, 50, 1) }, small, ErrProjectFull},
		{"text exactly at the limit", func(t *testing.T, f *fixture, project string) {
			f.seed(t, project, 1, MaxProjectTokens-tokens)
		}, small, nil},
		{"text one token over the limit", func(t *testing.T, f *fixture, project string) {
			f.seed(t, project, 1, MaxProjectTokens-tokens+1)
		}, small, ErrProjectTooMuch},
	} {
		t.Run(c.name, func(t *testing.T) {
			f, x := newIndexedFixture(t)
			project := f.newProject(t)
			f.seed(t, f.newProject(t), 50, MaxProjectTokens) // another project's files don't count
			if c.before != nil {
				c.before(t, f, project)
			}
			before, err := f.svc.ProjectFiles(ctx, project)
			if err != nil {
				t.Fatal(err)
			}
			c.upload.ProjectID = project
			a, err := f.svc.Put(ctx, c.upload)
			if !errors.Is(err, c.want) {
				t.Fatalf("Put = %v, want %v", err, c.want)
			}
			if c.want == nil {
				f.wantFiles(t, onDisk(project, a)...)
				return
			}
			f.wantFiles(t)
			f.wantProjectFiles(t, project, before...)
			if len(x.ensured) != 0 {
				t.Errorf("indexed %+v", x.ensured)
			}
		})
	}
}

func TestUploadsAtOnceStayWithinTheProjectsLimit(t *testing.T) {
	f, _ := newIndexedFixture(t)
	project := f.newProject(t)
	errs := make([]error, 60)
	var wg sync.WaitGroup
	for i := range errs {
		wg.Go(func() {
			_, errs[i] = f.svc.Put(ctx, Upload{Name: strconv.Itoa(i) + ".txt", Data: []byte("hi"), ProjectID: project})
		})
	}
	wg.Wait()
	refused := 0
	for _, err := range errs {
		if errors.Is(err, ErrProjectFull) {
			refused++
		} else if err != nil {
			t.Error(err)
		}
	}
	files, err := f.svc.ProjectFiles(ctx, project)
	if err != nil || len(files) != 50 || refused != 10 {
		t.Fatalf("%d files, %d refused, %v, want 50 and 10", len(files), refused, err)
	}
	f.wantFiles(t, onDisk(project, files...)...)
}

func TestCleanPendingKeepsTheFilesOfAProjectThatExists(t *testing.T) {
	f, x := newIndexedFixture(t)
	project := f.newProject(t)
	a := f.put(t, Upload{Name: "a.txt", Data: []byte("hi"), ProjectID: project})
	f.now = f.now.Add(25 * time.Hour)
	if err := f.svc.CleanPending(ctx); err != nil {
		t.Fatal(err)
	}
	f.wantProjectFiles(t, project, a)
	f.wantFiles(t, onDisk(project, a)...)
	if len(x.removed) != 0 {
		t.Errorf("left the index: %v", x.removed)
	}
}

func TestCleanPendingRemovesTheFilesOfADeletedProject(t *testing.T) {
	f, x := newIndexedFixture(t)
	gone, kept := f.newProject(t), f.newProject(t)
	if err := f.store.DeleteProject(ctx, gone); err != nil {
		t.Fatal(err)
	}
	a := f.put(t, Upload{Name: "a.txt", Data: []byte("a"), ProjectID: gone}) // its upload ended after the delete
	b := f.put(t, Upload{Name: "b.txt", Data: []byte("b"), ProjectID: kept})
	if err := f.svc.CleanPending(ctx); err != nil {
		t.Fatal(err)
	}
	if _, err := f.store.Attachment(ctx, a.ID); !errors.Is(err, store.ErrNotFound) {
		t.Errorf("row = %v, want ErrNotFound", err)
	}
	if !slices.Equal(x.removed, []string{a.ID}) {
		t.Errorf("left the index: %v, want %s", x.removed, a.ID)
	}
	if f.exists(gone) {
		t.Error("the folder is still there")
	}
	f.wantProjectFiles(t, kept, b)
	f.wantFiles(t, onDisk(kept, b)...)
}

func TestCleanPendingFinishesAProjectDeleteThatFailed(t *testing.T) {
	f, _ := newIndexedFixture(t)
	project := f.newProject(t)
	f.put(t, Upload{Name: "a.txt", Data: []byte("a"), ProjectID: project})
	if err := f.store.DeleteProject(ctx, project); err != nil {
		t.Fatal(err)
	}
	t.Chdir(filepath.Join(f.dir, project)) // Windows doesn't remove a folder a process is in
	if err := f.svc.DeleteProject(ctx, project); err == nil {
		t.Fatal("DeleteProject = nil, want an error")
	}
	if err := os.Chdir(f.dir); err != nil { // not t.Chdir, which would keep the project's folder open
		t.Fatal(err)
	}
	if err := f.svc.CleanPending(ctx); err != nil {
		t.Fatal(err)
	}
	if f.exists(project) {
		t.Error("the folder is still there")
	}
	f.wantProjectFiles(t, project)
}

func TestAProjectsFileIsNotAMessagesAttachment(t *testing.T) {
	f, _ := newIndexedFixture(t)
	chat, project := f.newChat(t), f.newProject(t)
	a := f.put(t, Upload{Name: "a.txt", Data: []byte("hi"), ProjectID: project})
	own := f.put(t, Upload{Name: "own.txt", Data: []byte("own"), ChatID: chat})

	if err := f.svc.Delete(ctx, a.ID); !errors.Is(err, ErrInUse) {
		t.Errorf("Delete = %v, want ErrInUse", err)
	}
	if got, err := f.svc.Check(ctx, chat, []string{own.ID, a.ID}); !errors.Is(err, ErrNotFound) || got != nil {
		t.Errorf("Check = %+v, %v, want ErrNotFound", got, err)
	}
	if err := f.svc.Claim(ctx, chat, []string{a.ID}); !errors.Is(err, ErrNotFound) {
		t.Errorf("Claim = %v, want ErrNotFound", err)
	}
	if got, err := f.svc.Check(ctx, chat, []string{own.ID}); err != nil || !slices.Equal(got, []event.Attachment{own}) {
		t.Errorf("Check of the chat's own file = %+v, %v", got, err)
	}
	f.wantProjectFiles(t, project, a)
	f.wantFiles(t, append(onDisk(project, a), onDisk(chat, own)...)...)
}

func TestOfProjects(t *testing.T) {
	f, _ := newIndexedFixture(t)
	project := f.newProject(t)
	a := f.put(t, Upload{Name: "a.txt", Data: []byte("a"), ProjectID: project})
	gone := f.put(t, Upload{Name: "gone.txt", Data: []byte("b"), ProjectID: project})
	own := f.put(t, Upload{Name: "own.txt", Data: []byte("own"), ChatID: f.newChat(t)})
	if err := f.svc.DeleteProjectFile(ctx, project, gone.ID); err != nil {
		t.Fatal(err)
	}
	got, err := f.svc.OfProjects(ctx, []string{own.ID, a.ID, gone.ID, store.NewID(), "../x"})
	if want := map[string]bool{a.ID: true}; err != nil || !maps.Equal(got, want) {
		t.Fatalf("OfProjects = %v, %v, want %v", got, err, want)
	}
}

func TestAProjectThatGotOrLostAFileIsTold(t *testing.T) {
	f := newFixture(t)
	project := f.newProject(t)
	var inside []event.Attachment
	f.heard = func(id string) {
		var err error
		if inside, err = f.svc.ProjectFiles(ctx, id); err != nil {
			t.Error(err)
		}
	}
	a := f.put(t, Upload{Name: "a.txt", Data: []byte("a"), ProjectID: project})
	if !slices.Equal(f.told, []string{project}) || !slices.Equal(inside, []event.Attachment{a}) {
		t.Errorf("added: told %q, files inside it %+v; want the project once, with the file", f.told, inside)
	}
	f.told = nil
	if err := f.svc.DeleteProjectFile(ctx, project, a.ID); err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(f.told, []string{project}) || len(inside) != 0 {
		t.Errorf("removed: told %q, files inside it %+v; want the project once, without the file", f.told, inside)
	}
}

func TestNoProjectIsToldWhenItsFilesStay(t *testing.T) {
	f := newFixture(t)
	project, chatID := f.newProject(t), f.newChat(t)
	f.seed(t, project, MaxProjectFiles, 1)
	if _, err := f.svc.Put(ctx, Upload{Name: "more.txt", Data: []byte("x"), ProjectID: project}); !errors.Is(err, ErrProjectFull) {
		t.Errorf("a file over the limit = %v, want ErrProjectFull", err)
	}
	if err := f.svc.DeleteProjectFile(ctx, project, store.NewID()); !errors.Is(err, ErrNotFound) {
		t.Errorf("delete an unknown file = %v, want ErrNotFound", err)
	}
	f.put(t, Upload{Name: "chat.txt", Data: []byte("x"), ChatID: chatID})
	f.put(t, Upload{Name: "pending.txt", Data: []byte("x")})
	if err := f.svc.DeleteProject(ctx, project); err != nil {
		t.Fatal(err)
	}
	if len(f.told) != 0 {
		t.Errorf("told %q, want nothing", f.told)
	}
}

func TestDeleteProjectFiles(t *testing.T) {
	f, x := newIndexedFixture(t)
	project, other := f.newProject(t), f.newProject(t)
	a := f.put(t, Upload{Name: "a.txt", Data: []byte("a"), ProjectID: project})
	b := f.put(t, Upload{Name: "b.txt", Data: []byte("b"), ProjectID: project})
	c := f.put(t, Upload{Name: "c.txt", Data: []byte("c"), ProjectID: other})
	loose := f.put(t, Upload{Name: "loose.txt", Data: []byte("d")})

	for name, id := range map[string]string{"another project's": c.ID, "no project's": loose.ID,
		"unknown": store.NewID(), "malformed": "../x"} {
		if err := f.svc.DeleteProjectFile(ctx, project, id); !errors.Is(err, ErrNotFound) {
			t.Errorf("delete a file, %s = %v, want ErrNotFound", name, err)
		}
	}
	if err := f.svc.DeleteProjectFile(ctx, project, a.ID); err != nil {
		t.Fatal(err)
	}
	f.wantProjectFiles(t, project, b)
	f.wantFiles(t, slices.Concat(onDisk(project, b), onDisk(other, c), onDisk("pending", loose))...)

	if err := f.svc.DeleteProject(ctx, project); err != nil {
		t.Fatal(err)
	}
	f.wantProjectFiles(t, project)
	if f.exists(project) {
		t.Error("the folder is still there")
	}
	f.wantProjectFiles(t, other, c)
	f.wantFiles(t, append(onDisk(other, c), onDisk("pending", loose)...)...)
	if want := []string{a.ID, b.ID}; !slices.Equal(x.removed, want) {
		t.Errorf("left the index: %v, want %v", x.removed, want)
	}
}

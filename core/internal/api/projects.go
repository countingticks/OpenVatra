package api

import (
	"context"
	"encoding/json"
	"net/http"
	"reflect"

	"github.com/countingticks/openvatra/core/internal/attachments"
	"github.com/countingticks/openvatra/core/internal/event"
	"github.com/countingticks/openvatra/core/internal/projects"
	"github.com/countingticks/openvatra/core/internal/rag"
	"github.com/countingticks/openvatra/core/internal/store"
)

type ProjectItem struct {
	ID           string `json:"id"`
	Name         string `json:"name"`
	Instructions string `json:"instructions"`
	CreatedAt    int64  `json:"createdAt" doc:"Unix ms"`
}

type ProjectList struct {
	Seq      int64         `json:"seq"`
	Projects []ProjectItem `json:"projects"`
}

type ProjectBody struct {
	Seq     int64       `json:"seq"`
	Project ProjectItem `json:"project"`
}

type ProjectPath struct {
	ID string `path:"id"`
}

type CreateProject struct {
	Name string `json:"name" doc:"1 to 80 characters on one line; no two projects share a name, whatever its case"`
}

type UpdateProject struct {
	ID           string  `path:"id"`
	Name         *string `json:"name,omitempty"`
	Instructions *string `json:"instructions,omitempty" doc:"at most 4,000 characters"`
}

// FileIndex tells what is left to index of files; *rag.Index implements it.
type FileIndex interface {
	Work(ids []string) []rag.Work
}

type ProjectFile struct {
	event.Attachment
	Index *ProjectFileIndex `json:"index,omitempty" doc:"absent = nothing left to index"`
}

type ProjectFileIndex struct {
	State string `json:"state" enum:"waiting,indexing,failed"`
	Done  int    `json:"done,omitempty"`
	Total int    `json:"total,omitempty"`
}

type ProjectFiles struct {
	Files     []ProjectFile `json:"files"`
	MaxFiles  int           `json:"maxFiles"`
	MaxTokens int           `json:"maxTokens" doc:"the most the files' tokens may add up to"`
}

// ProjectFileForm documents the path and the multipart body of a project file's upload.
type ProjectFileForm struct {
	ID     string `path:"id"`
	File   string `json:"file" format:"binary" doc:"the file, at most 20 MB; not an image"`
	Source string `json:"source,omitempty" enum:"pdf" doc:"pdf: the file is text the client extracted from a PDF, named as the PDF"`
}

type ProjectFilePath struct {
	ID     string `path:"id"`
	FileID string `path:"fileId"`
}

// projectRoutes are the project endpoints. Without a database each one answers 503, instead of not existing.
func projectRoutes(svc *projects.Service) []Route {
	ready := func() error {
		if svc == nil {
			return event.ErrUnavailable
		}
		return nil
	}

	return []Route{
		JSON(http.MethodGet, "/api/projects", UI, "listProjects", "List the projects, newest first",
			func(ctx context.Context, _ struct{}) (ProjectList, error) {
				if err := ready(); err != nil {
					return ProjectList{}, err
				}
				rows, seq, err := svc.List(ctx)
				if err != nil {
					return ProjectList{}, err
				}
				items := make([]ProjectItem, 0, len(rows))
				for _, p := range rows {
					items = append(items, projectItem(p))
				}
				return ProjectList{Seq: seq, Projects: items}, nil
			}).
			WithErrors("chat_unavailable"),
		JSON(http.MethodPost, "/api/projects", UI, "createProject", "Make a project",
			func(ctx context.Context, in CreateProject) (ProjectBody, error) {
				if err := ready(); err != nil {
					return ProjectBody{}, err
				}
				p, seq, err := svc.Create(ctx, in.Name)
				return ProjectBody{Seq: seq, Project: projectItem(p)}, err
			}).
			WithStatus(http.StatusCreated).
			WithErrors("invalid_request", "bad_request", "project_exists", "chat_unavailable"),
		JSON(http.MethodGet, "/api/projects/{id}", UI, "getProject", "One project",
			func(ctx context.Context, in ProjectPath) (ProjectBody, error) {
				if err := ready(); err != nil {
					return ProjectBody{}, err
				}
				p, seq, err := svc.Get(ctx, in.ID)
				return ProjectBody{Seq: seq, Project: projectItem(p)}, err
			}).
			WithErrors("project_not_found", "chat_unavailable"),
		JSON(http.MethodPatch, "/api/projects/{id}", UI, "updateProject", "Rename a project or change its instructions",
			func(ctx context.Context, in UpdateProject) (ProjectBody, error) {
				if err := ready(); err != nil {
					return ProjectBody{}, err
				}
				p, seq, err := svc.Update(ctx, in.ID, projects.Change{Name: in.Name, Instructions: in.Instructions})
				return ProjectBody{Seq: seq, Project: projectItem(p)}, err
			}).
			WithErrors("invalid_request", "bad_request", "project_not_found", "project_exists", "chat_unavailable"),
		JSON(http.MethodDelete, "/api/projects/{id}", UI, "deleteProject",
			"Delete a project and all its chats, stopping their answers first",
			func(ctx context.Context, in ProjectPath) (NoContent, error) {
				if err := ready(); err != nil {
					return NoContent{}, err
				}
				return NoContent{}, svc.Delete(ctx, in.ID)
			}).
			WithErrors("project_not_found", "chat_unavailable"),
	}
}

// projectFileRoutes list, add and remove a project's files. Each checks the project first, and answers 503 without a
// database.
func projectFileRoutes(svc *projects.Service, files *attachments.Service, index FileIndex) []Route {
	check := func(ctx context.Context, projectID string) error {
		if svc == nil || files == nil {
			return event.ErrUnavailable
		}
		_, _, err := svc.Get(ctx, projectID)
		return err
	}

	return []Route{
		JSON(http.MethodGet, "/api/projects/{id}/files", UI, "listProjectFiles", "List a project's files, newest first",
			func(ctx context.Context, in ProjectPath) (ProjectFiles, error) {
				if err := check(ctx, in.ID); err != nil {
					return ProjectFiles{}, err
				}
				list, err := files.ProjectFiles(ctx, in.ID)
				if err != nil {
					return ProjectFiles{}, err
				}
				return ProjectFiles{Files: projectFiles(list, index), MaxFiles: attachments.MaxProjectFiles,
					MaxTokens: attachments.MaxProjectTokens}, nil
			}).
			WithErrors("project_not_found", "chat_unavailable"),
		Raw(http.MethodPost, "/api/projects/{id}/files", UI, "addProjectFile", "Add a text file to a project",
			func(w http.ResponseWriter, r *http.Request) {
				id := r.PathValue("id")
				if err := check(r.Context(), id); err != nil {
					writeError(w, r, err)
					return
				}
				a, err := upload(w, r, files, id)
				if err != nil {
					writeError(w, r, err)
					return
				}
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusCreated)
				_ = json.NewEncoder(w).Encode(projectFiles([]event.Attachment{a}, index)[0])
			}).
			WithDoc(reflect.TypeFor[ProjectFileForm](), reflect.TypeFor[ProjectFile](), "").
			WithBody("multipart/form-data").
			WithStatus(http.StatusCreated).
			WithErrors("bad_request", "project_not_found", "project_full", "project_file_exists", "attachment_too_large",
				"attachment_type", "attachment_empty", "attachment_unreadable", "chat_unavailable"),
		JSON(http.MethodDelete, "/api/projects/{id}/files/{fileId}", UI, "removeProjectFile", "Remove a file from a project",
			func(ctx context.Context, in ProjectFilePath) (NoContent, error) {
				if err := check(ctx, in.ID); err != nil {
					return NoContent{}, err
				}
				return NoContent{}, files.DeleteProjectFile(ctx, in.ID, in.FileID)
			}).
			WithErrors("project_not_found", "attachment_not_found", "chat_unavailable"),
	}
}

// projectFiles joins files with what is left to index of each.
func projectFiles(list []event.Attachment, index FileIndex) []ProjectFile {
	out, ids := make([]ProjectFile, len(list)), make([]string, len(list))
	for i, a := range list {
		out[i].Attachment, ids[i] = a, a.ID
	}
	if index == nil {
		return out
	}
	for i, w := range index.Work(ids) {
		if w.State != "" {
			out[i].Index = &ProjectFileIndex{State: w.State, Done: w.Done, Total: w.Total}
		}
	}
	return out
}

func projectItem(p store.ProjectRow) ProjectItem {
	return ProjectItem{ID: p.ID, Name: p.Name, Instructions: p.Instructions, CreatedAt: p.CreatedAt}
}

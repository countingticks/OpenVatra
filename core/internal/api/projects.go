package api

import (
	"context"
	"net/http"

	"github.com/countingticks/openvatra/core/internal/event"
	"github.com/countingticks/openvatra/core/internal/projects"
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

func projectItem(p store.ProjectRow) ProjectItem {
	return ProjectItem{ID: p.ID, Name: p.Name, Instructions: p.Instructions, CreatedAt: p.CreatedAt}
}

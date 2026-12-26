package api

import (
	"context"
	"net/http"

	"github.com/countingticks/openvatra/core/internal/prompts"
)

type PromptItem struct {
	Name        string         `json:"name"`
	Description string         `json:"description"`
	Body        string         `json:"body"`
	Persona     bool           `json:"persona" doc:"instructions a chat can take, not a text for the message box"`
	UpdatedAt   int64          `json:"updatedAt" doc:"Unix ms"`
	Problem     *PromptProblem `json:"problem,omitempty" doc:"why the file can't be used; absent = it can"`
}

type PromptProblem struct {
	Message string `json:"message"`
	Line    int    `json:"line,omitempty"`
}

type PromptList struct {
	Prompts []PromptItem `json:"prompts"`
}

type PromptPath struct {
	Name string `path:"name"`
}

type CreatePrompt struct {
	Name        string `json:"name" doc:"1 to 40 small letters, digits and hyphens, starting with a letter or digit"`
	Description string `json:"description" doc:"at most 120 characters on one line"`
	Body        string `json:"body" doc:"at most 20,000 characters, a persona's 4,000"`
	Persona     bool   `json:"persona"`
}

type UpdatePrompt struct {
	Current     string `path:"name"`
	Name        string `json:"name" doc:"another name renames the prompt"`
	Description string `json:"description" doc:"at most 120 characters on one line"`
	Body        string `json:"body" doc:"at most 20,000 characters, a persona's 4,000"`
	Persona     bool   `json:"persona"`
}

// promptRoutes are the saved prompts and personas. They are files, so they work without a database.
func promptRoutes(svc *prompts.Service) []Route {
	return []Route{
		JSON(http.MethodGet, "/api/prompts", UI, "listPrompts", "List the saved prompts and personas, by name",
			func(context.Context, struct{}) (PromptList, error) {
				list, err := svc.List()
				if err != nil {
					return PromptList{}, err
				}
				items := make([]PromptItem, 0, len(list))
				for _, p := range list {
					items = append(items, promptItem(p))
				}
				return PromptList{Prompts: items}, nil
			}),
		JSON(http.MethodPost, "/api/prompts", UI, "createPrompt", "Save a new prompt",
			func(_ context.Context, in CreatePrompt) (PromptItem, error) {
				p, err := svc.Create(prompts.Input{Name: in.Name, Description: in.Description, Body: in.Body, Persona: in.Persona})
				return promptItem(p), err
			}).
			WithStatus(http.StatusCreated).
			WithErrors("invalid_request", "bad_prompt", "prompt_exists"),
		JSON(http.MethodPut, "/api/prompts/{name}", UI, "updatePrompt", "Change or rename a prompt",
			func(_ context.Context, in UpdatePrompt) (PromptItem, error) {
				p, err := svc.Update(in.Current,
					prompts.Input{Name: in.Name, Description: in.Description, Body: in.Body, Persona: in.Persona})
				return promptItem(p), err
			}).
			WithErrors("invalid_request", "bad_prompt", "prompt_not_found", "prompt_exists"),
		JSON(http.MethodDelete, "/api/prompts/{name}", UI, "deletePrompt", "Move a prompt's file to the Recycle Bin",
			func(_ context.Context, in PromptPath) (NoContent, error) {
				return NoContent{}, svc.Delete(in.Name)
			}).
			WithErrors("prompt_not_found", "trash_failed"),
	}
}

func promptItem(p prompts.Prompt) PromptItem {
	item := PromptItem{Name: p.Name, Description: p.Description, Body: p.Body, Persona: p.Persona, UpdatedAt: p.UpdatedAt}
	if p.Problem != nil {
		item.Problem = &PromptProblem{Message: p.Problem.Message, Line: p.Problem.Line}
	}
	return item
}

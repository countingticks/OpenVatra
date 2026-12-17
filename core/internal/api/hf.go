package api

import (
	"context"
	"net/http"

	"github.com/countingticks/openvatra/core/internal/hf"
)

// HF is what the hf routes need; *hf.Client in production, a stub in tests.
type HF interface {
	Search(ctx context.Context, q, sort string, page int) (hf.SearchPage, error)
	Files(ctx context.Context, owner, name string) (hf.Listing, error)
	Check(ctx context.Context, repo, revision string, f hf.GroupFile) (string, error)
}

// HFToken is what the token routes need; *hf.Tokens implements it.
type HFToken interface {
	Saved() bool
	Set(token string) error
	Delete() error
}

type HFStatus struct {
	Token string `json:"token" enum:"none,saved"`
}

type HFTokenBody struct {
	Token string `json:"token" doc:"a Hugging Face access token; 1 to 200 printable characters once trimmed"`
}

type HFSearchQuery struct {
	Q    string `query:"q" doc:"2 to 100 characters after trimming"`
	Sort string `query:"sort" enum:"trending,downloads,newest" doc:"default trending"`
	Page int    `query:"page" doc:"0 to 9; default 0"`
}

type HFSearchBody struct {
	Repos   []hf.Repo `json:"repos"`
	Page    int       `json:"page"`
	HasMore bool      `json:"hasMore"`
}

type HFRepoPath struct {
	Owner string `path:"owner"`
	Name  string `path:"name"`
}

// hfRoutes are the only callers of Hugging Face: nothing asks it at start or in the background. The token goes in
// and never comes back out.
func hfRoutes(h HF, token HFToken) []Route {
	return []Route{
		JSON(http.MethodGet, "/api/hf/search", UI, "searchHf", "Search Hugging Face for GGUF models",
			func(ctx context.Context, in HFSearchQuery) (HFSearchBody, error) {
				p, err := h.Search(ctx, in.Q, in.Sort, in.Page)
				if err != nil {
					return HFSearchBody{}, err
				}
				if p.Repos == nil {
					p.Repos = []hf.Repo{}
				}
				return HFSearchBody{Repos: p.Repos, Page: p.Page, HasMore: p.HasMore}, nil
			}).
			WithErrors("invalid_request", "bad_request", "hf_unreachable", "hf_bad_answer", "hf_rate_limited"),
		JSON(http.MethodGet, "/api/hf/repos/{owner}/{name}/files", UI, "listHfFiles", "A Hugging Face repo's GGUF files for this PC",
			func(ctx context.Context, in HFRepoPath) (hf.Listing, error) { return h.Files(ctx, in.Owner, in.Name) }).
			WithErrors("hf_repo_not_found", "hf_gated", "hf_token_refused", "hf_unreachable", "hf_bad_answer",
				"hf_rate_limited"),
		JSON(http.MethodGet, "/api/hf", UI, "getHf", "Whether a Hugging Face token is saved",
			func(context.Context, struct{}) (HFStatus, error) {
				if token.Saved() {
					return HFStatus{Token: "saved"}, nil
				}
				return HFStatus{Token: "none"}, nil
			}),
		JSON(http.MethodPut, "/api/hf/token", UI, "setHfToken", "Save the Hugging Face token, encrypted",
			func(_ context.Context, in HFTokenBody) (NoContent, error) { return NoContent{}, token.Set(in.Token) }).
			WithErrors("invalid_key", "internal"),
		JSON(http.MethodDelete, "/api/hf/token", UI, "deleteHfToken", "Remove the saved Hugging Face token",
			func(context.Context, struct{}) (NoContent, error) { return NoContent{}, token.Delete() }).
			WithErrors("internal"),
	}
}

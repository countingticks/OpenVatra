package api

import (
	"context"
	"net/http"

	"github.com/countingticks/openvatra/core/internal/catalog"
)

// Catalog is what the catalog endpoints need; *catalog.Catalog in production, a stub in tests.
type Catalog interface {
	View() catalog.View
}

// CatalogRefresh checks for a newer signed list of suggested models; *catalog.Refresher in production.
type CatalogRefresh interface {
	Refresh(ctx context.Context) (catalog.RefreshResult, error)
}

// Removal takes a model off the disk, by catalog entry or by model id; *removal.Remover in production.
type Removal interface {
	Remove(ctx context.Context, id string) error
	RemoveModel(ctx context.Context, id string) error
}

func catalogRoutes(c Catalog, rm Removal, refresh CatalogRefresh) []Route {
	return []Route{
		JSON(http.MethodGet, "/api/catalog", UI, "getCatalog", "The models to download, judged against this PC",
			func(context.Context, struct{}) (catalog.View, error) { return c.View(), nil }),
		// Answers when the folder is in the Recycle Bin, which can take a while: the model is stopped first.
		JSON(http.MethodPost, "/api/catalog/{id}/remove", UI, "removeCatalogEntry", "Move a downloaded model to the Recycle Bin",
			func(ctx context.Context, in ModelPath) (NoContent, error) { return NoContent{}, rm.Remove(ctx, in.ID) }).
			WithErrors("unknown_catalog_entry", "no_models_folder", "outside_models_folder", "not_installed",
				"unload_timeout", "trash_failed", "internal"),
		JSON(http.MethodPost, "/api/catalog/refresh", UI, "refreshCatalog", "Check for a newer signed list of suggested models",
			func(ctx context.Context, _ struct{}) (catalog.RefreshResult, error) { return refresh.Refresh(ctx) }).
			WithErrors("catalog_unreachable", "catalog_bad_signature", "catalog_bad_file"),
	}
}

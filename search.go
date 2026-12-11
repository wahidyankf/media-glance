package main

import (
	"context"
	"net/http"
	"time"

	"github.com/wahidyankf/media-glance/internal/application"
	"github.com/wahidyankf/media-glance/internal/domain/search"
)

type searchEntry struct {
	Name string `json:"name"`
	Path string `json:"path"`
}

func (v *viewer) search(w http.ResponseWriter, r *http.Request) {
	found, err := v.browser().Search(r.Context(), r.URL.Query().Get("q"))
	if err != nil {
		writeFailure(w, err)
		return
	}
	result := make([]searchEntry, len(found.Entries))
	for i, entry := range found.Entries {
		result[i] = searchEntry(entry)
	}
	writeJSON(w, struct {
		Entries    []searchEntry `json:"entries"`
		Incomplete bool          `json:"incomplete"`
	}{result, found.Incomplete})
}

func (v *viewer) searchWorkspace(ctx context.Context, query string, limits search.Limits, now func() time.Time) ([]search.Entry, bool) {
	deps := browseDeps()
	deps.Clock = hostClock{now: now}
	return application.NewBrowser(v.root, v.files, deps).Scan(ctx, query, limits)
}

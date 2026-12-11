package main

import (
	"context"
	"time"

	"github.com/wahidyankf/media-glance/internal/application"
	"github.com/wahidyankf/media-glance/internal/domain/search"
)

func (v *viewer) searchWorkspace(ctx context.Context, query string, limits search.Limits, now func() time.Time) ([]search.Entry, bool) {
	deps := browseDeps()
	deps.Clock = hostClock{now: now}
	return application.NewBrowser(v.root, v.files, deps).Scan(ctx, query, limits)
}

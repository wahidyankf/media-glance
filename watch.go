package main

import (
	"github.com/wahidyankf/media-glance/internal/application"
)

const maxWatchPaths = application.MaxWatchPaths

func (v *viewer) watcher() *application.Watcher {
	if v.session != nil {
		return v.session.Watcher
	}
	return application.NewWatcher(v.browser(), application.WatchDeps{Subscribe: newSubscription, Clock: hostClock{}, Diag: hostDiag{}})
}

func (v *viewer) canonicalFileParent(name string) string {
	return v.watcher().CanonicalFileParent(name)
}

func (v *viewer) watchPaths(dirs []string, selected string) []string {
	return v.watcher().WatchPaths(dirs, selected)
}

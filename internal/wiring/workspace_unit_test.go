package wiring_test

import (
	"context"
	"io"
	"strings"
	"testing"
)

func TestWorkspaceOwnershipFailures(t *testing.T) {
	t.Parallel()

	for name, closing := range map[string]bool{"root open failure": false, "root close failure": true} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			host := newTestHost(t)
			prepareServe(t, host)
			original := host.OpenRoot
			if closing {
				host.OpenRoot = func(name string) (workspaceFiles, error) {
					files, e := original(name)
					if e != nil {
						return nil, e
					}
					m, ok := files.(*memoryWorkspace)
					if !ok {
						t.Fatal("unexpected fake")
					}
					m.closeErr = errBoundary
					return m, nil
				}
			} else {
				host.OpenRoot = func(string) (workspaceFiles, error) { return nil, errBoundary }
			}
			e := host.serve(context.Background(), "/workspace", "/state", 1, io.NopCloser(strings.NewReader("")), io.Discard)
			if !closing && (e == nil) {
				t.Fatal("startup root failure")
			}
		})
	}
}

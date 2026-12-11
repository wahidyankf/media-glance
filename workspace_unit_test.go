package main

import (
	"context"
	"io"
	"strings"
	"testing"
)

func TestWorkspaceOwnershipFailures(t *testing.T) {
	for name, closing := range map[string]bool{"root open failure": false, "root close failure": true} {
		t.Run(name, func(t *testing.T) {
			prepareServe(t)
			original := host.openRoot
			if closing {
				host.openRoot = func(name string) (workspaceFiles, error) {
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
				host.openRoot = func(string) (workspaceFiles, error) { return nil, errBoundary }
			}
			e := serve(context.Background(), "/workspace", "/state", "", 1, io.NopCloser(strings.NewReader("")), io.Discard)
			if !closing && (e == nil) {
				t.Fatal("startup root failure")
			}
		})
	}
}

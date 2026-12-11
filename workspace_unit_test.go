package main

import (
	"bytes"
	"context"
	"io"
	"io/fs"
	"strings"
	"testing"
)

func TestRootedResolutionAndReadFailures(t *testing.T) {
	v := unitViewer(t)
	savedRel := host.rel
	calls := 0
	host.rel = func(a, b string) (string, error) {
		calls++
		if calls == 2 {
			return "", errBoundary
		}
		return savedRel(a, b)
	}
	if _, _, e := v.resolve("README.md"); e == nil {
		t.Fatal("relative failure")
	}
	host.rel = savedRel
	originalStat := host.stat
	count := 0
	host.stat = func(p string) (fs.FileInfo, error) {
		count++
		if count == 2 {
			return nil, errBoundary
		}
		return originalStat(p)
	}
	if _, _, e := v.resolve("README.md"); e == nil {
		t.Fatal("rooted stat")
	}
	host.stat = originalStat
	if _, e := v.readContent("/workspace/README.md"); e != nil {
		t.Fatal(e)
	}
	host.open = func(string) (io.ReadSeekCloser, error) { return nil, errBoundary }
	if _, e := v.readContent("/workspace/README.md"); e == nil {
		t.Fatal("open content")
	}
	host.open = func(string) (io.ReadSeekCloser, error) {
		return &readStream{Reader: bytes.NewReader(nil), errorRead: errBoundary, closeErr: errBoundary}, nil
	}
	if _, e := v.readContent("/workspace/README.md"); e == nil {
		t.Fatal("read/close content")
	}
}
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
func TestCanonicalReadRelativeFailures(t *testing.T) {
	v := unitViewer(t)
	host.rel = func(string, string) (string, error) { return "", errBoundary }
	if _, e := v.open("/workspace/README.md"); e == nil {
		t.Fatal("open relative failure")
	}
	if _, e := v.readDirectory("/workspace"); e == nil {
		t.Fatal("directory relative failure")
	}
}

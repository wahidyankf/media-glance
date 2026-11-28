package main

import "testing"

func TestViewerOpenDirectoryUsesRootedRelativePath(t *testing.T) {
	v := unitViewer(t)
	directory, err := v.openDirectory(v.root)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := directory.ReadDir(1); err != nil {
		t.Fatal(err)
	}
	if err := directory.Close(); err != nil {
		t.Fatal(err)
	}
	host.rel = func(string, string) (string, error) { return "", errBoundary }
	if _, err := v.openDirectory(v.root); err == nil {
		t.Fatal("relative path failure was ignored")
	}
}

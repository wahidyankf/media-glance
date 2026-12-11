package main

import (
	"errors"
	"os"
	"testing"
)

// TestMigrationRootAdaptersForwardFailures covers the root package's remaining adapter hooks until the wiring package
// replaces them.
func TestMigrationRootAdaptersForwardFailures(t *testing.T) {
	savedOpen, savedTemp, savedOps := rawOpen, rawTemp, workspaceOps
	t.Cleanup(func() { rawOpen, rawTemp, workspaceOps = savedOpen, savedTemp, savedOps })
	rawOpen = func(string) (*os.File, error) { return nil, errBoundary }
	if _, e := host.open("input"); !errors.Is(e, errBoundary) {
		t.Fatal(e)
	}
	rawTemp = func(string, string) (*os.File, error) { return nil, errBoundary }
	if _, e := host.temp("state", "pattern"); !errors.Is(e, errBoundary) {
		t.Fatal(e)
	}
	workspaceOps.OpenRoot = func(string) (*os.Root, error) { return nil, errBoundary }
	if _, e := openWorkspace("/workspace"); !errors.Is(e, errBoundary) {
		t.Fatal(e)
	}
	workspaceOps.OpenRoot = func(string) (*os.Root, error) { return nil, nil }
	if _, e := openWorkspace("/workspace"); e != nil {
		t.Fatal(e)
	}
}

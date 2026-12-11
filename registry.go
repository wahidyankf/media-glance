package main

import (
	"context"
	"errors"
	"io"
	"syscall"

	"github.com/wahidyankf/media-glance/internal/application"

	"github.com/wahidyankf/media-glance/internal/adapters/out/diag"
	"github.com/wahidyankf/media-glance/internal/adapters/out/registryfs"
	"github.com/wahidyankf/media-glance/internal/adapters/out/viewerclient"
	"github.com/wahidyankf/media-glance/internal/domain/registry"
)

type readyRecord = registry.Ready

type registryRecord = registry.Record

// entropy reads random bytes through the host's random source.
type entropy struct{}

func (entropy) Read(b []byte) (int, error) { return host.random(b) }

func newRecord(root string, port, owner int, initial string) (registryRecord, error) {
	return registry.New(entropy{}, registry.Params{Root: root, Port: port, Owner: owner, Initial: initial, PID: host.pid(), Started: host.now()})
}

// registryStore builds the registry adapter over the host's file operations.
func registryStore() *registryfs.Store {
	return registryfs.New(registryfs.Ops{
		MkdirAll: host.mkdir, Chmod: host.chmod, Link: host.link, Remove: host.remove, Lstat: host.lstat,
		ReadFile: host.readFile, ReadDir: host.readDir,
		CreateTemp: func(dir, pattern string) (io.WriteCloser, string, error) {
			file, err := host.temp(dir, pattern)
			if err != nil {
				return nil, "", err
			}
			return file, file.Name(), nil
		},
	})
}

// viewerClient builds the client adapter over the host's transport.
func viewerClient() *viewerclient.Client {
	return viewerclient.New(viewerclient.Ops{Request: host.request}, diag.New(host.stderr.Writer()))
}

func writeRecord(state string, record registryRecord) error {
	return registryStore().Publish(state, record)
}

func stageRecord(state string, record registryRecord) (string, error) {
	return registryStore().Stage(state, record)
}

func publishRecord(state string, record registryRecord, temporary string) error {
	return registryStore().Commit(state, record, temporary)
}

func removeRecord(state, instance string) error { return registryStore().Remove(state, instance) }

func readRecord(state, instance string) (registryRecord, []byte, error) {
	return registryStore().Read(state, instance)
}

func registryAdmin() *application.Registry {
	return application.NewRegistry(registryStore(), viewerClient())
}

func probe(ctx context.Context, record registryRecord) error {
	return registryAdmin().Probe(ctx, record)
}

func listServers(ctx context.Context, state string) ([]readyRecord, error) {
	return registryAdmin().List(ctx, state)
}

func stopServer(ctx context.Context, state, instance string) error {
	return registryAdmin().Stop(ctx, state, instance)
}

func isPortOccupied(err error) bool { return errors.Is(err, syscall.EADDRINUSE) }

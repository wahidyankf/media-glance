package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"sort"
	"syscall"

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

func probe(ctx context.Context, record registryRecord) error {
	if !registry.Valid(record) {
		return registry.ErrInvalidRecord
	}
	ready, err := viewerClient().Info(ctx, record)
	if err != nil {
		return err
	}
	if ready != record.Ready {
		return fmt.Errorf("server identity does not match registry")
	}
	return nil
}

func listServers(ctx context.Context, state string) ([]readyRecord, error) {
	servers := []readyRecord{}
	store := registryStore()
	ids, err := store.Names(state)
	if err != nil {
		return nil, err
	}
	for _, id := range ids {
		record, data, err := store.Read(state, id)
		if err == nil {
			err = probe(ctx, record)
		}
		if err == nil {
			servers = append(servers, record.Ready)
			continue
		}
		// A concurrent replacement is not ours to prune.
		current, readErr := store.Raw(state, id)
		if readErr == nil && data != nil && bytes.Equal(current, data) {
			if err := store.Remove(state, id); err != nil {
				return nil, err
			}
		}
	}
	sort.Slice(servers, func(i, j int) bool { return servers[i].Port < servers[j].Port })
	return servers, nil
}

func stopServer(ctx context.Context, state, instance string) error {
	record, _, err := readRecord(state, instance)
	if err != nil {
		return err
	}
	if err := probe(ctx, record); err != nil {
		return fmt.Errorf("refusing to stop unverified server: %w", err)
	}
	return viewerClient().RequestStop(ctx, record)
}

func isPortOccupied(err error) bool { return errors.Is(err, syscall.EADDRINUSE) }

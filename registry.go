package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/wahidyankf/media-glance/internal/domain/registry"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"syscall"
	"time"
)

type readyRecord = registry.Ready

type registryRecord = registry.Record

// entropy reads random bytes through the host's random source.
type entropy struct{}

func (entropy) Read(b []byte) (int, error) { return host.random(b) }

func newRecord(root string, port, owner int, initial string) (registryRecord, error) {
	return registry.New(entropy{}, registry.Params{Root: root, Port: port, Owner: owner, Initial: initial, PID: host.pid(), Started: host.now()})
}

func writeRecord(state string, record registryRecord) error {
	temporary, err := stageRecord(state, record)
	if err != nil {
		return err
	}
	return publishRecord(state, record, temporary)
}

func stageRecord(state string, record registryRecord) (string, error) {
	if err := host.mkdir(state, 0700); err != nil {
		return "", err
	}
	if err := host.chmod(state, 0700); err != nil {
		return "", err
	}
	// The registry scanner ignores this name until a complete, closed record
	// is atomically published under its UUID. CreateTemp uses private mode 0600.
	file, err := host.temp(state, ".media-viewer-*")
	if err != nil {
		return "", err
	}
	writeErr := json.NewEncoder(file).Encode(record)
	closeErr := file.Close()
	if err := errors.Join(writeErr, closeErr); err != nil {
		return "", errors.Join(err, host.remove(file.Name()))
	}
	return file.Name(), nil
}

func publishRecord(state string, record registryRecord, temporary string) error {
	final := filepath.Join(state, record.Instance+".json")
	// Linking within the state directory publishes atomically without replacing
	// a record another process already owns.
	if err := host.link(temporary, final); err != nil {
		return errors.Join(err, host.remove(temporary))
	}
	if err := host.remove(temporary); err != nil {
		return errors.Join(err, host.remove(final))
	}
	return nil
}

func removeRecord(state, instance string) error {
	err := host.remove(filepath.Join(state, instance+".json"))
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	return err
}

func probe(ctx context.Context, record registryRecord) error {
	if !registry.Valid(record) {
		return registry.ErrInvalidRecord
	}
	address := registry.InfoURL(record)
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, address, nil)
	if err != nil {
		return err
	}
	response, err := host.request(request, 500*time.Millisecond)
	if err != nil {
		return err
	}
	defer func() {
		if err := response.Body.Close(); err != nil {
			host.stderr.Println("probe close:", err)
		}
	}()
	if response.StatusCode != http.StatusOK {
		return fmt.Errorf("server did not authenticate")
	}
	var ready readyRecord
	if err := json.NewDecoder(io.LimitReader(response.Body, 8192)).Decode(&ready); err != nil {
		return err
	}
	if ready != record.Ready {
		return fmt.Errorf("server identity does not match registry")
	}
	return nil
}

func readRecord(state, instance string) (registryRecord, []byte, error) {
	path := filepath.Join(state, instance+".json")
	info, err := host.lstat(path)
	if err != nil {
		return registryRecord{}, nil, err
	}
	if !info.Mode().IsRegular() || info.Size() > 16384 {
		return registryRecord{}, nil, fmt.Errorf("invalid registry file")
	}
	data, err := host.readFile(path)
	if err != nil {
		return registryRecord{}, nil, err
	}
	var record registryRecord
	if err := json.Unmarshal(data, &record); err != nil {
		return record, data, err
	}
	if record.Instance != instance || !registry.Valid(record) {
		return record, data, fmt.Errorf("invalid registry identity")
	}
	return record, data, nil
}

func listServers(ctx context.Context, state string) ([]readyRecord, error) {
	servers := []readyRecord{}
	entries, err := host.readDir(state)
	if errors.Is(err, os.ErrNotExist) {
		return servers, nil
	}
	if err != nil {
		return nil, err
	}
	for _, entry := range entries {
		id := strings.TrimSuffix(entry.Name(), ".json")
		if !strings.HasSuffix(entry.Name(), ".json") || !registry.ValidIdentity(id) {
			continue
		}
		record, data, err := readRecord(state, id)
		if err == nil {
			err = probe(ctx, record)
		}
		if err == nil {
			servers = append(servers, record.Ready)
			continue
		}
		// A concurrent replacement is not ours to prune.
		current, readErr := host.readFile(filepath.Join(state, entry.Name()))
		if readErr == nil && data != nil && bytes.Equal(current, data) {
			if err := removeRecord(state, id); err != nil {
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
	address := registry.StopURL(record)
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, address, nil)
	if err != nil {
		return err
	}
	response, err := host.request(request, 2*time.Second)
	if err != nil {
		return err
	}
	defer func() {
		if err := response.Body.Close(); err != nil {
			host.stderr.Println("stop close:", err)
		}
	}()
	if response.StatusCode != http.StatusOK {
		return fmt.Errorf("server refused authenticated close")
	}
	return nil
}

func isPortOccupied(err error) bool { return errors.Is(err, syscall.EADDRINUSE) }

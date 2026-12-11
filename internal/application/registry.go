package application

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"sort"

	"github.com/wahidyankf/media-glance/internal/domain/registry"
)

// ErrIdentityMismatch reports a viewer that answers with an identity other than its record's.
var ErrIdentityMismatch = errors.New("server identity does not match registry")

// Registry lists and stops the viewers recorded in a state directory.
type Registry struct {
	store  RegistryStore
	client ViewerClient
}

// NewRegistry returns a registry over a record store and a viewer client.
func NewRegistry(store RegistryStore, client ViewerClient) *Registry {
	return &Registry{store: store, client: client}
}

// Probe verifies that the viewer of a valid record answers with exactly that record's identity.
func (r *Registry) Probe(ctx context.Context, record registry.Record) error {
	if !registry.Valid(record) {
		return registry.ErrInvalidRecord
	}
	ready, err := r.client.Info(ctx, record)
	if err != nil {
		return err
	}
	if ready != record.Ready {
		return ErrIdentityMismatch
	}
	return nil
}

// Publish records a viewer in the state directory.
func (r *Registry) Publish(state string, record registry.Record) error {
	return r.store.Publish(state, record)
}

// Remove deletes a viewer's record.
func (r *Registry) Remove(state, instance string) error {
	return r.store.Remove(state, instance)
}

// List returns the verified viewers by port. A record that fails verification is pruned, unless it changed since
// it was read: a concurrent replacement is not ours to prune.
func (r *Registry) List(ctx context.Context, state string) ([]registry.Ready, error) {
	servers := []registry.Ready{}
	ids, err := r.store.Names(state)
	if err != nil {
		return nil, err
	}
	for _, identity := range ids {
		record, data, err := r.store.Read(state, identity)
		if err == nil {
			err = r.Probe(ctx, record)
		}
		if err == nil {
			servers = append(servers, record.Ready)
			continue
		}
		current, readErr := r.store.Raw(state, identity)
		if readErr == nil && data != nil && bytes.Equal(current, data) {
			if err := r.store.Remove(state, identity); err != nil {
				return nil, err
			}
		}
	}
	sort.Slice(servers, func(i, j int) bool { return servers[i].Port < servers[j].Port })
	return servers, nil
}

// Stop asks a recorded viewer to stop after verifying its identity.
func (r *Registry) Stop(ctx context.Context, state, instance string) error {
	record, _, err := r.store.Read(state, instance)
	if err != nil {
		return err
	}
	if err := r.Probe(ctx, record); err != nil {
		return fmt.Errorf("refusing to stop unverified server: %w", err)
	}
	return r.client.RequestStop(ctx, record)
}

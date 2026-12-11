// Package registryfs keeps viewer registry records as private JSON files in a state directory. A record is written
// to a temporary file and then linked under its identity, so a reader never sees a partial record.
package registryfs

import (
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"github.com/wahidyankf/media-glance/internal/domain/registry"
)

const (
	stateMode     = 0o700
	maxRecordSize = 16384
	tempPattern   = ".media-viewer-*"
	recordSuffix  = ".json"
)

// The errors of a registry file that cannot be a viewer's record.
var (
	ErrInvalidFile     = errors.New("invalid registry file")
	ErrInvalidIdentity = errors.New("invalid registry identity")
)

// Ops are the file system calls the store forwards to.
type Ops struct {
	MkdirAll   func(path string, mode fs.FileMode) error
	Chmod      func(path string, mode fs.FileMode) error
	CreateTemp func(dir, pattern string) (io.WriteCloser, string, error)
	Link       func(oldname, newname string) error
	Remove     func(name string) error
	Lstat      func(name string) (fs.FileInfo, error)
	ReadFile   func(name string) ([]byte, error)
	ReadDir    func(name string) ([]fs.DirEntry, error)
}

// System returns the operations of the host file system.
func System() Ops {
	return Ops{
		MkdirAll: os.MkdirAll, Chmod: os.Chmod, CreateTemp: tempFrom(os.CreateTemp), Link: os.Link, Remove: os.Remove,
		Lstat: os.Lstat, ReadFile: os.ReadFile, ReadDir: os.ReadDir,
	}
}

// tempFrom returns a temporary file factory over a constructor such as os.CreateTemp, which creates a private 0600
// file.
func tempFrom(create func(dir, pattern string) (*os.File, error)) func(dir, pattern string) (io.WriteCloser, string, error) {
	return func(dir, pattern string) (io.WriteCloser, string, error) {
		file, err := create(dir, pattern)
		if err != nil {
			return nil, "", err
		}
		return file, file.Name(), nil
	}
}

// Store reads and writes registry records through its operations.
type Store struct {
	ops Ops
}

// New returns a store over ops.
func New(ops Ops) *Store {
	return &Store{ops: ops}
}

// Publish stages a record and then publishes it under its identity.
func (s *Store) Publish(state string, record registry.Record) error {
	temporary, err := s.Stage(state, record)
	if err != nil {
		return err
	}
	return s.Commit(state, record, temporary)
}

// Stage writes a record to a private temporary file in a private state directory and returns the file's name. The
// list command ignores this name until Commit publishes it.
func (s *Store) Stage(state string, record registry.Record) (string, error) {
	if err := s.ops.MkdirAll(state, stateMode); err != nil {
		return "", err
	}
	if err := s.ops.Chmod(state, stateMode); err != nil {
		return "", err
	}
	file, name, err := s.ops.CreateTemp(state, tempPattern)
	if err != nil {
		return "", err
	}
	writeErr := json.NewEncoder(file).Encode(record)
	closeErr := file.Close()
	if err := errors.Join(writeErr, closeErr); err != nil {
		return "", errors.Join(err, s.ops.Remove(name))
	}
	return name, nil
}

// Commit links a staged file under the record's identity and removes the staged name. Linking publishes atomically
// without replacing a record another process already owns.
func (s *Store) Commit(state string, record registry.Record, temporary string) error {
	final := s.path(state, record.Instance)
	if err := s.ops.Link(temporary, final); err != nil {
		return errors.Join(err, s.ops.Remove(temporary))
	}
	if err := s.ops.Remove(temporary); err != nil {
		return errors.Join(err, s.ops.Remove(final))
	}
	return nil
}

// Remove deletes the record of an instance; a record that is already gone is not an error.
func (s *Store) Remove(state, instance string) error {
	err := s.ops.Remove(s.path(state, instance))
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	return err
}

// Read returns the record of an instance with the bytes it was decoded from. A record that does not decode or does
// not validate still returns the bytes it read.
func (s *Store) Read(state, instance string) (registry.Record, []byte, error) {
	path := s.path(state, instance)
	info, err := s.ops.Lstat(path)
	if err != nil {
		return registry.Record{}, nil, err
	}
	if !info.Mode().IsRegular() || info.Size() > maxRecordSize {
		return registry.Record{}, nil, ErrInvalidFile
	}
	data, err := s.ops.ReadFile(path)
	if err != nil {
		return registry.Record{}, nil, err
	}
	var record registry.Record
	if err := json.Unmarshal(data, &record); err != nil {
		return record, data, err //nolint:wrapcheck // the decode error text is part of the command line output
	}
	if record.Instance != instance || !registry.Valid(record) {
		return record, data, ErrInvalidIdentity
	}
	return record, data, nil
}

// Names returns the instance identities whose records the state directory holds. A missing directory holds none.
func (s *Store) Names(state string) ([]string, error) {
	entries, err := s.ops.ReadDir(state)
	if errors.Is(err, fs.ErrNotExist) {
		return []string{}, nil
	}
	if err != nil {
		return nil, err
	}
	names := []string{}
	for _, entry := range entries {
		id := strings.TrimSuffix(entry.Name(), recordSuffix)
		if !strings.HasSuffix(entry.Name(), recordSuffix) || !registry.ValidIdentity(id) {
			continue
		}
		names = append(names, id)
	}
	return names, nil
}

// Raw returns the current bytes of an instance's record.
func (s *Store) Raw(state, instance string) ([]byte, error) {
	return s.ops.ReadFile(s.path(state, instance))
}

func (s *Store) path(state, instance string) string {
	return filepath.Join(state, instance+recordSuffix)
}

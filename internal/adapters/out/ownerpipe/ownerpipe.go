// Package ownerpipe makes an inherited ownership pipe interruptible, so closing it ends a blocked read during
// shutdown even while the owner keeps its end open.
package ownerpipe

import (
	"fmt"
	"io"
	"os"
	"syscall"
)

// Ops are the descriptor calls the adapter forwards to.
type Ops struct {
	Dup         func(fd int) (int, error)
	CloseOnExec func(fd int)
	SetNonblock func(fd int, nonblocking bool) error
	CloseFD     func(fd int) error
	NewFile     func(fd uintptr, name string) io.ReadCloser
	CloseFile   func(c io.Closer) error
}

// System returns the operations of the running process.
func System() Ops {
	return Ops{
		Dup: syscall.Dup, CloseOnExec: syscall.CloseOnExec, SetNonblock: syscall.SetNonblock, CloseFD: syscall.Close,
		NewFile: newFile, CloseFile: closeFile,
	}
}

func newFile(fd uintptr, name string) io.ReadCloser { return os.NewFile(fd, name) }

func closeFile(c io.Closer) error {
	return c.Close() //nolint:wrapcheck // the close error text is printed as command line output and must stay byte-identical
}

// descriptorFile is an inherited ownership pipe: a readable, closable handle that also names its descriptor. An
// *os.File is one.
type descriptorFile interface {
	io.ReadCloser
	Fd() uintptr
	Name() string
}

// Pipe replaces inherited descriptors through its operations.
type Pipe struct {
	ops Ops
}

// New returns a pipe adapter over ops.
func New(ops Ops) *Pipe {
	return &Pipe{ops: ops}
}

// Interruptible returns input unchanged unless it is a descriptor file. Inherited stdin starts as a blocking
// descriptor, so it is replaced by a nonblocking duplicate registered with Go's poller, and Close then interrupts
// a scanner that reads it.
func (p *Pipe) Interruptible(input io.ReadCloser) (io.ReadCloser, error) {
	file, ok := input.(descriptorFile)
	if !ok {
		return input, nil
	}
	descriptor, err := p.ops.Dup(int(file.Fd()))
	if err != nil {
		return nil, fmt.Errorf("duplicate ownership pipe: %w", err)
	}
	p.ops.CloseOnExec(descriptor)
	if err := p.ops.SetNonblock(descriptor, true); err != nil {
		if closeErr := p.ops.CloseFD(descriptor); closeErr != nil {
			return nil, fmt.Errorf("set ownership pipe nonblocking: %w; close: %w", err, closeErr)
		}
		return nil, fmt.Errorf("set ownership pipe nonblocking: %w", err)
	}
	replacement := p.ops.NewFile(uintptr(descriptor), file.Name())
	if err := p.ops.CloseFile(file); err != nil {
		if closeErr := replacement.Close(); closeErr != nil {
			return nil, fmt.Errorf("close inherited ownership pipe: %w; close replacement: %w", err, closeErr)
		}
		return nil, fmt.Errorf("close inherited ownership pipe: %w", err)
	}
	return replacement, nil
}

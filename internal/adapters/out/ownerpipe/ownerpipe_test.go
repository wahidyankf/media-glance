package ownerpipe_test

import (
	"bytes"
	"errors"
	"io"
	"os"
	"strings"
	"testing"

	"github.com/wahidyankf/media-glance/internal/adapters/out/ownerpipe"
)

var errBoundary = errors.New("injected boundary failure")

type readStream struct {
	*bytes.Reader

	closeErr error
}

func (r *readStream) Close() error { return r.closeErr }

// fakeDescriptor stands in for an inherited ownership pipe. It has a descriptor
// and a name, but no operating-system resource behind them.
type fakeDescriptor struct {
	readStream

	name string
}

func (f *fakeDescriptor) Fd() uintptr  { return 0 }
func (f *fakeDescriptor) Name() string { return f.name }

func TestOwnershipPipeErrors(t *testing.T) {
	t.Parallel()
	file := &fakeDescriptor{name: "pipe"}
	ops := ownerpipe.Ops{Dup: func(int) (int, error) { return 0, errBoundary }}
	if _, e := ownerpipe.New(ops).Interruptible(file); e == nil {
		t.Fatal("dup")
	}
	ops.Dup = func(int) (int, error) { return 1, nil }
	ops.CloseOnExec = func(int) {}
	ops.SetNonblock = func(int, bool) error { return errBoundary }
	ops.CloseFD = func(int) error { return nil }
	if _, e := ownerpipe.New(ops).Interruptible(file); e == nil {
		t.Fatal("nonblock")
	}
	ops.CloseFD = func(int) error { return errBoundary }
	if _, e := ownerpipe.New(ops).Interruptible(file); e == nil {
		t.Fatal("descriptor close")
	}
	ops.SetNonblock = func(int, bool) error { return nil }
	ops.NewFile = func(uintptr, string) io.ReadCloser { return &readStream{Reader: bytes.NewReader(nil)} }
	ops.CloseFile = func(io.Closer) error { return errBoundary }
	if _, e := ownerpipe.New(ops).Interruptible(file); e == nil {
		t.Fatal("inherited close")
	}
	ops.NewFile = func(uintptr, string) io.ReadCloser {
		return &readStream{Reader: bytes.NewReader(nil), closeErr: errBoundary}
	}
	if _, e := ownerpipe.New(ops).Interruptible(file); e == nil {
		t.Fatal("replacement close")
	}
	ops.CloseFile = func(io.Closer) error { return nil }
	if _, e := ownerpipe.New(ops).Interruptible(file); e != nil {
		t.Fatal(e)
	}
	if e := ownerpipe.System().CloseFile(&fakeDescriptor{readStream: readStream{closeErr: errBoundary}}); !errors.Is(e, errBoundary) {
		t.Fatal(e)
	}
}

func TestOwnerPipeLeavesPlainInputUnchanged(t *testing.T) {
	t.Parallel()
	input := io.NopCloser(strings.NewReader("stop\n"))
	got, err := ownerpipe.New(ownerpipe.Ops{}).Interruptible(input)
	if err != nil || got != input {
		t.Fatal(got, err)
	}
}

func TestOwnerPipeSystemOperationsForwardTheDescriptor(t *testing.T) {
	t.Parallel()
	ops := ownerpipe.System()
	if ops.Dup == nil || ops.CloseOnExec == nil || ops.SetNonblock == nil || ops.CloseFD == nil {
		t.Fatal("system descriptor operation missing")
	}
	f := ops.NewFile(^uintptr(0), "invalid")
	if file, ok := f.(*os.File); !ok || file != nil {
		t.Fatal("invalid descriptor unexpectedly produced file")
	}
}

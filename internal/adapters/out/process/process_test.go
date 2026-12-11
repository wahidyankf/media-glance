package process_test

import (
	"context"
	"errors"
	"os"
	"syscall"
	"testing"

	"github.com/wahidyankf/media-glance/internal/adapters/out/process"
	"github.com/wahidyankf/media-glance/internal/application"
)

func TestProcessesForwardEachCall(t *testing.T) {
	t.Parallel()
	var killed int
	var signals []os.Signal
	p := process.New(process.Ops{
		PID: func() int { return 42 },
		Kill: func(pid int, _ syscall.Signal) error {
			killed = pid
			if pid == 3 {
				return syscall.ESRCH
			}
			if pid == 4 {
				return syscall.EPERM
			}
			return nil
		},
		Notify: func(ctx context.Context, s ...os.Signal) (context.Context, context.CancelFunc) {
			signals = s
			return context.WithCancel(ctx)
		},
	})
	if p.Self() != 42 {
		t.Fatal("pid")
	}
	if err := p.Alive(2); err != nil || killed != 2 {
		t.Fatal(err)
	}
	gone := p.Alive(3)
	if !errors.Is(gone, application.ErrProcessGone) || !errors.Is(gone, syscall.ESRCH) || gone.Error() != syscall.ESRCH.Error() {
		t.Fatal(gone)
	}
	denied := p.Alive(4)
	if denied == nil || errors.Is(denied, application.ErrProcessGone) {
		t.Fatal(denied)
	}
	_, cancel := p.NotifyContext(context.Background())
	cancel()
	if len(signals) != 2 || signals[0] != os.Interrupt || signals[1] != syscall.SIGTERM {
		t.Fatal(signals)
	}
}

func TestSystemProcessOperationsAreSet(t *testing.T) {
	t.Parallel()
	ops := process.System()
	if ops.PID == nil || ops.Kill == nil || ops.Notify == nil {
		t.Fatal("system process operation missing")
	}
}

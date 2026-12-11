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
	processes := process.New(process.Ops{
		PID: func() int { return 42 },
		Kill: func(pid int, _ syscall.Signal) error {
			killed = pid
			return map[int]error{3: syscall.ESRCH, 4: syscall.EPERM}[pid]
		},
		Notify: func(ctx context.Context, s ...os.Signal) (context.Context, context.CancelFunc) {
			signals = s
			return context.WithCancel(ctx)
		},
	})
	if processes.Self() != 42 {
		t.Fatal("pid")
	}
	if err := processes.Alive(2); err != nil || killed != 2 {
		t.Fatal(err)
	}
	checkProcessFailures(t, processes)
	_, cancel := processes.NotifyContext(context.Background())
	cancel()
	if len(signals) != 2 || signals[0] != os.Interrupt || signals[1] != syscall.SIGTERM {
		t.Fatal(signals)
	}
}

// checkProcessFailures checks that a missing process is gone and a refused signal is not.
func checkProcessFailures(t *testing.T, processes *process.Processes) {
	t.Helper()
	gone := processes.Alive(3)
	if gone == nil || !errors.Is(gone, application.ErrProcessGone) || !errors.Is(gone, syscall.ESRCH) || gone.Error() != syscall.ESRCH.Error() {
		t.Fatal(gone)
	}
	denied := processes.Alive(4)
	if denied == nil || errors.Is(denied, application.ErrProcessGone) {
		t.Fatal(denied)
	}
}

func TestSystemProcessOperationsAreSet(t *testing.T) {
	t.Parallel()
	ops := process.System()
	if ops.PID == nil || ops.Kill == nil || ops.Notify == nil {
		t.Fatal("system process operation missing")
	}
}

package testkit_test

import (
	"errors"
	"net/http"
	"testing"

	"github.com/wahidyankf/media-glance/internal/testkit"
)

func TestListenerAcceptsUntilClosed(t *testing.T) {
	t.Parallel()

	accepted := make(chan struct{})
	listener := &testkit.Listener{Accepted: accepted, CloseErr: testkit.ErrBoundary}
	result := make(chan error, 1)
	go func() {
		_, err := listener.Accept()
		result <- err
	}()
	<-accepted
	if err := listener.Close(); !errors.Is(err, testkit.ErrBoundary) {
		t.Fatalf("close = %v", err)
	}
	if err := <-result; !errors.Is(err, testkit.ErrListenerClosed) {
		t.Fatalf("accept = %v", err)
	}
	if err := listener.Close(); !errors.Is(err, testkit.ErrBoundary) {
		t.Fatalf("second close = %v", err)
	}
	if got := listener.Addr().String(); got != "127.0.0.1:57300" {
		t.Fatalf("addr = %s", got)
	}
	failing := &testkit.Listener{Err: testkit.ErrBoundary}
	if _, err := failing.Accept(); !errors.Is(err, testkit.ErrBoundary) {
		t.Fatalf("failing accept = %v", err)
	}
}

func TestListenFunctions(t *testing.T) {
	t.Parallel()

	listener := &testkit.Listener{}
	if got, err := testkit.Listening(listener)("tcp4", "a"); err != nil || got != listener {
		t.Fatalf("listening = %v %v", got, err)
	}
	if got, err := testkit.ListenFailing(testkit.ErrBoundary)("tcp4", "a"); got != nil || !errors.Is(err, testkit.ErrBoundary) {
		t.Fatalf("failing = %v %v", got, err)
	}
	checkListenAt(t, listener)
	current := testkit.ListenFailing(testkit.ErrBoundary)
	forward := testkit.Forward(func() testkit.ListenFunc { return current })
	if _, err := forward("tcp4", "a"); !errors.Is(err, testkit.ErrBoundary) {
		t.Fatalf("forward = %v", err)
	}
	current = testkit.Listening(listener)
	if got, err := forward("tcp4", "a"); err != nil || got != listener {
		t.Fatalf("forward after change = %v %v", got, err)
	}
}

// checkListenAt checks that ListenAt hands out what the pick function returns for each address.
func checkListenAt(t *testing.T, listener *testkit.Listener) {
	t.Helper()
	pick := testkit.ListenAt(func(address string) (*testkit.Listener, error) {
		if address == "bad" {
			return nil, testkit.ErrBoundary
		}
		return listener, nil
	})
	if got, err := pick("tcp4", "bad"); got != nil || !errors.Is(err, testkit.ErrBoundary) {
		t.Fatalf("pick bad = %v %v", got, err)
	}
	if got, err := pick("tcp4", "good"); err != nil || got != listener {
		t.Fatalf("pick good = %v %v", got, err)
	}
}

func TestServerServesUntilClosed(t *testing.T) {
	t.Parallel()

	immediate := &testkit.Server{ServeErr: testkit.ErrBoundary}
	if err := immediate.Serve(nil); !errors.Is(err, testkit.ErrBoundary) {
		t.Fatalf("serve = %v", err)
	}
	waiting := &testkit.Server{Wait: true, CloseErr: testkit.ErrBoundary}
	result := make(chan error, 1)
	go func() { result <- waiting.Serve(nil) }()
	if err := waiting.Close(); !errors.Is(err, testkit.ErrBoundary) {
		t.Fatalf("close = %v", err)
	}
	if err := waiting.Close(); !errors.Is(err, testkit.ErrBoundary) {
		t.Fatalf("second close = %v", err)
	}
	if err := <-result; !errors.Is(err, http.ErrServerClosed) {
		t.Fatalf("waiting serve = %v", err)
	}
	select {
	case <-waiting.Closed():
	default:
		t.Fatal("closed server does not report closed")
	}
}

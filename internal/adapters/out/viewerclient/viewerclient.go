// Package viewerclient talks to a running viewer over its authenticated loopback routes: it reads the identity a
// viewer reports and asks a verified viewer to stop.
package viewerclient

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"time"

	"github.com/wahidyankf/media-glance/internal/application"
	"github.com/wahidyankf/media-glance/internal/domain/registry"
)

const (
	infoTimeout  = 500 * time.Millisecond
	stopTimeout  = 2 * time.Second
	maxInfoBytes = 8192
)

// The errors of a viewer that answers but refuses.
var (
	ErrNotAuthenticated = errors.New("server did not authenticate")
	ErrStopRefused      = errors.New("server refused authenticated close")
)

// Ops are the transport calls the client forwards to.
type Ops struct {
	Request func(request *http.Request, timeout time.Duration) (*http.Response, error)
}

// System returns the operations of the default HTTP transport.
func System() Ops {
	return Ops{Request: Requester{Transport: http.DefaultTransport}.Request}
}

// Requester sends requests over a transport.
type Requester struct {
	Transport http.RoundTripper
}

// Request sends request, never follows a redirect, and gives up after the timeout.
func (r Requester) Request(request *http.Request, timeout time.Duration) (*http.Response, error) {
	client := &http.Client{Timeout: timeout, CheckRedirect: RejectRedirect, Transport: r.Transport}
	// The request goes to a loopback viewer address read from the private registry, and the client
	// forwards the transport error as it is because its text is part of the command line output.
	return client.Do(request) //nolint:gosec,wrapcheck // G704: loopback registry address; text is CLI output
}

// RejectRedirect keeps a redirect response instead of following it.
func RejectRedirect(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }

// Client sends requests through its operations and reports response close failures.
type Client struct {
	ops  Ops
	diag application.Diagnostics
}

// New returns a client over ops.
func New(ops Ops, diag application.Diagnostics) *Client {
	return &Client{ops: ops, diag: diag}
}

// Info returns the ready record the viewer of record reports on its info route.
func (c *Client) Info(ctx context.Context, record registry.Record) (registry.Ready, error) {
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, registry.InfoURL(record), nil)
	if err != nil {
		return registry.Ready{}, fmt.Errorf("build info request: %w", err)
	}
	response, err := c.ops.Request(request, infoTimeout)
	if err != nil {
		return registry.Ready{}, err
	}
	defer c.closeBody(response, "probe close")
	if response.StatusCode != http.StatusOK {
		return registry.Ready{}, ErrNotAuthenticated
	}
	var ready registry.Ready
	if err := json.NewDecoder(io.LimitReader(response.Body, maxInfoBytes)).Decode(&ready); err != nil {
		return registry.Ready{}, err //nolint:wrapcheck // the decode error text is part of the command line output
	}
	return ready, nil
}

// RequestStop asks the viewer of record to stop.
func (c *Client) RequestStop(ctx context.Context, record registry.Record) error {
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, registry.StopURL(record), nil)
	if err != nil {
		return fmt.Errorf("build stop request: %w", err)
	}
	response, err := c.ops.Request(request, stopTimeout)
	if err != nil {
		return err
	}
	defer c.closeBody(response, "stop close")
	if response.StatusCode != http.StatusOK {
		return ErrStopRefused
	}
	return nil
}

func (c *Client) closeBody(response *http.Response, label string) {
	if err := response.Body.Close(); err != nil {
		c.diag.Report(label, err)
	}
}

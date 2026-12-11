package viewerclient_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/wahidyankf/media-glance/internal/adapters/out/viewerclient"
	"github.com/wahidyankf/media-glance/internal/domain/registry"
)

var errBoundary = errors.New("injected boundary failure")

type reports struct{ labels []string }

func (r *reports) Report(label string, _ error) { r.labels = append(r.labels, label) }

type body struct {
	io.Reader

	closeErr error
}

func (b body) Close() error { return b.closeErr }

func record(t *testing.T) registry.Record {
	t.Helper()
	r, err := registry.New(bytes.NewReader(make([]byte, 48)), registry.Params{Root: "/w", Port: registry.LowPort, Owner: 1, PID: 2})
	if err != nil {
		t.Fatal(err)
	}
	return r
}

func respond(status int, text string, closeErr error) func(*http.Request, time.Duration) (*http.Response, error) {
	return func(*http.Request, time.Duration) (*http.Response, error) {
		return &http.Response{StatusCode: status, Body: body{Reader: strings.NewReader(text), closeErr: closeErr}}, nil
	}
}

func TestInfoReadsTheReportedIdentity(t *testing.T) {
	t.Parallel()
	r := record(t)
	ready, err := json.Marshal(r.Ready)
	if err != nil {
		t.Fatal(err)
	}
	var seen *http.Request
	var timeout time.Duration
	diag := &reports{}
	client := viewerclient.New(viewerclient.Ops{Request: func(req *http.Request, d time.Duration) (*http.Response, error) {
		seen, timeout = req, d
		return respond(http.StatusOK, string(ready), errBoundary)(req, d)
	}}, diag)
	got, err := client.Info(context.Background(), r)
	if err != nil || got != r.Ready || seen.Method != http.MethodGet || seen.URL.String() != registry.InfoURL(r) {
		t.Fatal(got, err)
	}
	if timeout != 500*time.Millisecond || len(diag.labels) != 1 || diag.labels[0] != "probe close" {
		t.Fatal(timeout, diag.labels)
	}
	cases := map[string]viewerclient.Ops{
		"transport": {Request: func(*http.Request, time.Duration) (*http.Response, error) { return nil, errBoundary }},
		"status":    {Request: respond(http.StatusForbidden, "", nil)},
		"decode":    {Request: respond(http.StatusOK, "invalid", nil)},
	}
	for name, ops := range cases {
		if _, err := viewerclient.New(ops, diag).Info(context.Background(), r); err == nil {
			t.Error(name)
		}
	}
	var missing context.Context
	if _, err := client.Info(missing, r); err == nil {
		t.Fatal("nil context")
	}
}

func TestRequestStopPostsToTheStopRoute(t *testing.T) {
	t.Parallel()
	r := record(t)
	var seen *http.Request
	diag := &reports{}
	client := viewerclient.New(viewerclient.Ops{Request: func(req *http.Request, d time.Duration) (*http.Response, error) {
		seen = req
		if d != 2*time.Second {
			t.Error(d)
		}
		return respond(http.StatusOK, "{}", errBoundary)(req, d)
	}}, diag)
	if err := client.RequestStop(context.Background(), r); err != nil || seen.Method != http.MethodPost ||
		seen.URL.String() != registry.StopURL(r) || diag.labels[0] != "stop close" {
		t.Fatal(err)
	}
	refused := viewerclient.New(viewerclient.Ops{Request: respond(http.StatusForbidden, "", nil)}, diag)
	if err := refused.RequestStop(context.Background(), r); !errors.Is(err, viewerclient.ErrStopRefused) {
		t.Fatal(err)
	}
	failing := viewerclient.New(viewerclient.Ops{Request: func(*http.Request, time.Duration) (*http.Response, error) {
		return nil, errBoundary
	}}, diag)
	if err := failing.RequestStop(context.Background(), r); !errors.Is(err, errBoundary) {
		t.Fatal(err)
	}
	var missing context.Context
	if err := client.RequestStop(missing, r); err == nil {
		t.Fatal("nil context")
	}
}

type roundTrip func(*http.Request) (*http.Response, error)

func (fn roundTrip) RoundTrip(r *http.Request) (*http.Response, error) { return fn(r) }

func TestNativeAdapterForwarding(t *testing.T) {
	t.Parallel()
	request := viewerclient.Requester(roundTrip(func(*http.Request) (*http.Response, error) { return nil, errBoundary }))
	if _, e := request(httptest.NewRequest(http.MethodGet, "http://localhost/", nil), time.Second); e == nil {
		t.Fatal("adapter swallowed failure")
	}
	if e := viewerclient.RejectRedirect(nil, nil); !errors.Is(e, http.ErrUseLastResponse) {
		t.Fatal(e)
	}
	if viewerclient.System().Request == nil {
		t.Fatal("system transport missing")
	}
}

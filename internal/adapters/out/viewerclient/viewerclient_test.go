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
	r, err := registry.New(bytes.NewReader(make([]byte, 48)), registry.Params{Root: "/w", Port: registry.LowPort, Owner: 1, Initial: "", PID: 2, Started: time.Time{}})
	if err != nil {
		t.Fatal(err)
	}
	return r
}

// responder answers every request with one status and body.
type responder struct {
	status   int
	text     string
	closeErr error
}

func (r responder) Request(*http.Request, time.Duration) (*http.Response, error) {
	return &http.Response{StatusCode: r.status, Body: body{Reader: strings.NewReader(r.text), closeErr: r.closeErr}}, nil
}

// checkSent checks that a request was sent with the method to the target.
func checkSent(t *testing.T, seen *http.Request, method, target string) {
	t.Helper()
	if seen == nil || seen.Method != method || seen.URL.String() != target {
		t.Fatalf("sent %v, want %s %s", seen, method, target)
	}
}

func TestInfoReadsTheReportedIdentity(t *testing.T) {
	t.Parallel()
	record := record(t)
	ready, err := json.Marshal(record.Ready)
	if err != nil {
		t.Fatal(err)
	}
	var seen *http.Request
	var timeout time.Duration
	diag := &reports{}
	client := viewerclient.New(viewerclient.Ops{Request: func(req *http.Request, d time.Duration) (*http.Response, error) {
		seen, timeout = req, d
		return responder{http.StatusOK, string(ready), errBoundary}.Request(req, d)
	}}, diag)
	got, err := client.Info(context.Background(), record)
	if err != nil || got != record.Ready {
		t.Fatal(got, err)
	}
	checkSent(t, seen, http.MethodGet, registry.InfoURL(record))
	if timeout != 500*time.Millisecond || len(diag.labels) != 1 || diag.labels[0] != "probe close" {
		t.Fatal(timeout, diag.labels)
	}
	checkInfoFailures(t, record, diag)
	var missing context.Context
	if _, err := client.Info(missing, record); err == nil {
		t.Fatal("nil context")
	}
}

// checkInfoFailures checks that a transport failure, a refused status, and an undecodable body each fail.
func checkInfoFailures(t *testing.T, record registry.Record, diag *reports) {
	t.Helper()
	cases := map[string]viewerclient.Ops{
		"transport": {Request: func(*http.Request, time.Duration) (*http.Response, error) { return nil, errBoundary }},
		"status":    {Request: responder{http.StatusForbidden, "", nil}.Request},
		"decode":    {Request: responder{http.StatusOK, "invalid", nil}.Request},
	}
	for name, ops := range cases {
		if _, err := viewerclient.New(ops, diag).Info(context.Background(), record); err == nil {
			t.Error(name)
		}
	}
}

func TestRequestStopPostsToTheStopRoute(t *testing.T) {
	t.Parallel()
	record := record(t)
	var seen *http.Request
	diag := &reports{}
	client := viewerclient.New(viewerclient.Ops{Request: func(req *http.Request, d time.Duration) (*http.Response, error) {
		seen = req
		if d != 2*time.Second {
			t.Error(d)
		}
		return responder{http.StatusOK, "{}", errBoundary}.Request(req, d)
	}}, diag)
	if err := client.RequestStop(context.Background(), record); err != nil || seen == nil || seen.Method != http.MethodPost ||
		seen.URL.String() != registry.StopURL(record) || diag.labels[0] != "stop close" {
		t.Fatal(err)
	}
	refused := viewerclient.New(viewerclient.Ops{Request: responder{http.StatusForbidden, "", nil}.Request}, diag)
	if err := refused.RequestStop(context.Background(), record); !errors.Is(err, viewerclient.ErrStopRefused) {
		t.Fatal(err)
	}
	failing := viewerclient.New(viewerclient.Ops{Request: func(*http.Request, time.Duration) (*http.Response, error) {
		return nil, errBoundary
	}}, diag)
	if err := failing.RequestStop(context.Background(), record); !errors.Is(err, errBoundary) {
		t.Fatal(err)
	}
	var missing context.Context
	if err := client.RequestStop(missing, record); err == nil {
		t.Fatal("nil context")
	}
}

type roundTrip func(*http.Request) (*http.Response, error)

func (fn roundTrip) RoundTrip(r *http.Request) (*http.Response, error) { return fn(r) }

func TestNativeAdapterForwarding(t *testing.T) {
	t.Parallel()
	requester := viewerclient.Requester{Transport: roundTrip(func(*http.Request) (*http.Response, error) { return nil, errBoundary })}
	response, e := requester.Request(httptest.NewRequestWithContext(t.Context(), http.MethodGet, "http://localhost/", nil), time.Second)
	if e == nil {
		if closeErr := response.Body.Close(); closeErr != nil {
			t.Error(closeErr)
		}
		t.Fatal("adapter swallowed failure")
	}
	if e := viewerclient.RejectRedirect(nil, nil); !errors.Is(e, http.ErrUseLastResponse) {
		t.Fatal(e)
	}
	if viewerclient.System().Request == nil {
		t.Fatal("system transport missing")
	}
}

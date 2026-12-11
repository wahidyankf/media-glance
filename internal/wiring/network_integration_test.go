//go:build integration

package wiring_test

import (
	"bufio"
	"context"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// fetched is what a test keeps of a response whose body it has already read and closed.
type fetched struct {
	StatusCode int
	Header     http.Header
}

// get sends a GET request for target through client, bound to the test's context.
func get(t *testing.T, client *http.Client, target string) (*http.Response, error) {
	t.Helper()
	request, err := http.NewRequestWithContext(t.Context(), http.MethodGet, target, nil)
	if err != nil {
		return nil, err
	}
	return client.Do(request)
}

// listen binds a real socket for the test.
func listen(t *testing.T, network, address string) (net.Listener, error) {
	t.Helper()
	var config net.ListenConfig
	return config.Listen(t.Context(), network, address)
}

// dial connects a real socket for the test.
func dial(t *testing.T, network, address string) (net.Conn, error) {
	t.Helper()
	var dialer net.Dialer
	return dialer.DialContext(t.Context(), network, address)
}

// openEvents opens the event stream that watches the root and docs folders and the file at path, checks that it
// was accepted, and returns a reader over it. The returned function closes the stream.
func openEvents(t *testing.T, client *http.Client, address, path string, timeout time.Duration) (*bufio.Scanner, func()) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	query := url.Values{"dirs": {`["","docs"]`}, "path": {path}}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, address+"api/events?"+query.Encode(), nil)
	if err != nil {
		cancel()
		t.Fatal(err)
	}
	response, err := client.Do(req)
	if err != nil {
		cancel()
		t.Fatal(err)
	}
	closeEvents := func() {
		if err := response.Body.Close(); err != nil {
			t.Error(err)
		}
		cancel()
	}
	if response.StatusCode != http.StatusOK {
		closeEvents()
		t.Fatalf("stream status=%d", response.StatusCode)
	}
	return bufio.NewScanner(response.Body), closeEvents
}

// awaitChange reads the event stream up to its next change event and reports whether one arrived.
func awaitChange(scanner *bufio.Scanner) bool {
	for scanner.Scan() {
		if scanner.Text() == "event: change" {
			return true
		}
	}
	return false
}

// writeFolders makes each named folder under root.
func writeFolders(t *testing.T, root string, folders ...string) {
	t.Helper()
	for _, folder := range folders {
		if err := os.Mkdir(filepath.Join(root, folder), 0o700); err != nil {
			t.Fatal(err)
		}
	}
}

// Package registry holds the identity of a running viewer: the ready record it announces and the private record it
// publishes for the list and stop commands.
package registry

import (
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/url"
	"path/filepath"
	"strings"
	"time"
)

// The protocol values and the loopback port range of a viewer.
const (
	Protocol  = 1
	TypeReady = "ready"
	LowPort   = 57300
	HighPort  = 57399
)

const (
	identityBytes = 16
	tokenBytes    = 32
	identityChars = 36
	tokenChars    = 2 * tokenBytes
)

// ErrInvalidRecord reports a record that breaks one of the rules of Valid.
var ErrInvalidRecord = errors.New("invalid registry record")

// Ready is the record a viewer prints once it serves, and the answer of its info route.
type Ready struct {
	Type     string `json:"type"`
	Version  int    `json:"version"`
	Instance string `json:"instance"`
	Root     string `json:"root"`
	Port     int    `json:"port"`
	URL      string `json:"url"`
	OwnerPID int    `json:"ownerPid"`
	PID      int    `json:"pid"`
}

// Record is the private registry file of a viewer: its ready record, its access token, and its start time.
type Record struct {
	Ready

	Token     string `json:"token"`
	StartedAt string `json:"startedAt"`
}

// Params names the viewer a new record describes.
type Params struct {
	Root    string
	Port    int
	Owner   int
	Initial string
	PID     int
	Started time.Time
}

// ValidIdentity reports whether a value is a lowercase UUID, the form of an instance identity.
func ValidIdentity(value string) bool {
	if len(value) != identityChars {
		return false
	}
	for i, c := range value {
		if i == 8 || i == 13 || i == 18 || i == 23 {
			if c != '-' {
				return false
			}
		} else if !strings.ContainsRune("0123456789abcdef", c) {
			return false
		}
	}
	return true
}

// Host returns the loopback host and port a viewer on port answers as.
func Host(port int) string {
	return fmt.Sprintf("127.0.0.1:%d", port)
}

// The version and variant bits of a random (version 4) UUID, as RFC 9562 section 5.4 lays them out.
const (
	versionByte    = 6
	versionKeep    = 0x0f
	version4       = 0x40
	variantByte    = 8
	variantKeep    = 0x3f
	variantRFC4122 = 0x80
)

// New draws a random version 4 identity and access token from entropy and returns the record of a viewer.
func New(entropy io.Reader, params Params) (Record, error) {
	var identity [identityBytes]byte
	var token [tokenBytes]byte
	if _, err := io.ReadFull(entropy, identity[:]); err != nil {
		return Record{}, fmt.Errorf("draw identity: %w", err)
	}
	if _, err := io.ReadFull(entropy, token[:]); err != nil {
		return Record{}, fmt.Errorf("draw token: %w", err)
	}
	identity[versionByte] = (identity[versionByte] & versionKeep) | version4
	identity[variantByte] = (identity[variantByte] & variantKeep) | variantRFC4122
	h := hex.EncodeToString(identity[:])
	instance := h[:8] + "-" + h[8:12] + "-" + h[12:16] + "-" + h[16:20] + "-" + h[20:]
	secret := hex.EncodeToString(token[:])
	address := "http://" + Host(params.Port) + "/v/" + secret + "/"
	if params.Initial != "" {
		address += "?file=" + url.QueryEscape(params.Initial)
	}
	ready := Ready{
		Type: TypeReady, Version: Protocol, Instance: instance, Root: params.Root, Port: params.Port, URL: address,
		OwnerPID: params.Owner, PID: params.PID,
	}
	return Record{Ready: ready, Token: secret, StartedAt: params.Started.UTC().Format(time.RFC3339Nano)}, nil
}

// Valid reports whether a record names a loopback viewer of this protocol with a well-formed identity and token.
func Valid(record Record) bool {
	return validFields(record) && validToken(record.Token) && validURL(record)
}

// validFields reports whether a record's protocol, identity, ports, processes, root, and token length are valid.
func validFields(record Record) bool {
	return record.Version == Protocol && record.Type == TypeReady && ValidIdentity(record.Instance) &&
		record.Port >= LowPort && record.Port <= HighPort && record.OwnerPID >= 1 && record.PID >= 1 &&
		filepath.IsAbs(record.Root) && len(record.Token) == tokenChars
}

// validToken reports whether a token is hexadecimal.
func validToken(token string) bool {
	_, err := hex.DecodeString(token)
	return err == nil
}

// validURL reports whether a record's URL is the plain loopback viewer address of its port and token.
func validURL(record Record) bool {
	parsed, err := url.Parse(record.URL)
	if err != nil {
		return false
	}
	return parsed.Scheme == "http" && parsed.Host == Host(record.Port) &&
		parsed.Path == "/v/"+record.Token+"/" && parsed.User == nil
}

// InfoURL returns the authenticated info route of a record's viewer.
func InfoURL(record Record) string {
	return "http://" + Host(record.Port) + "/v/" + record.Token + "/api/info"
}

// StopURL returns the authenticated stop route of a record's viewer.
func StopURL(record Record) string {
	return "http://" + Host(record.Port) + "/v/" + record.Token + "/api/stop"
}

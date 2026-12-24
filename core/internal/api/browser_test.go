package api

import (
	"bytes"
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"testing"
)

// fakeRelay stands in for *web.Relay and counts the calls.
type fakeRelay struct {
	err           error
	starts, stops int
}

func (f *fakeRelay) Start() (int, string, error) {
	f.starts++
	if f.err != nil {
		return 0, "", f.err
	}
	return 4711, "relay-password", nil
}

func (f *fakeRelay) Stop() { f.stops++ }

func TestBrowserRelayStartsAndStops(t *testing.T) {
	relay := &fakeRelay{}
	var logged bytes.Buffer
	h := testHandler(t, Deps{Relay: relay, Logger: slog.New(slog.NewTextHandler(&logged, nil))})

	rec := callHandler(h, http.MethodPost, "/api/browser/relay", "")
	if rec.Code != http.StatusOK || strings.TrimSpace(rec.Body.String()) != `{"port":4711,"password":"relay-password"}` {
		t.Fatalf("POST = %d %s", rec.Code, rec.Body)
	}
	rec = callHandler(h, http.MethodDelete, "/api/browser/relay", "")
	if rec.Code != http.StatusNoContent || relay.starts != 1 || relay.stops != 1 {
		t.Fatalf("DELETE = %d %s; started %d, stopped %d times", rec.Code, rec.Body, relay.starts, relay.stops)
	}
	if strings.Contains(logged.String(), "relay-password") {
		t.Errorf("the log holds the password: %s", logged.String())
	}
}

func TestBrowserRelayRefusesTheUIToken(t *testing.T) {
	relay := &fakeRelay{}
	h := testHandler(t, Deps{Relay: relay})
	ui := issueUI(t, h)
	for _, method := range []string{http.MethodPost, http.MethodDelete} {
		wantCode(t, callWith(h, method, "/api/browser/relay", ui), http.StatusForbidden, "forbidden_scope")
	}
	if relay.starts != 0 || relay.stops != 0 {
		t.Fatalf("the relay was called: Start %d, Stop %d", relay.starts, relay.stops)
	}
}

func TestBrowserRelayThatDoesNotStart(t *testing.T) {
	var logged bytes.Buffer
	h := testHandler(t, Deps{Relay: &fakeRelay{err: errors.New("no free port")},
		Logger: slog.New(slog.NewTextHandler(&logged, nil))})
	wantCode(t, callHandler(h, http.MethodPost, "/api/browser/relay", ""), http.StatusInternalServerError, "relay_failed")
	if !strings.Contains(logged.String(), "no free port") {
		t.Errorf("log = %q, want the error", logged.String())
	}
}

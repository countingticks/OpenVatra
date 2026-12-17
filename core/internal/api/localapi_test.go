package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// stubLocalAPI stands in for *LocalServer and counts the key calls.
type stubLocalAPI struct {
	status        LocalAPIStatus
	key           string
	err           error
	keys, rotates int
}

func (s *stubLocalAPI) Status() LocalAPIStatus { return s.status }

func (s *stubLocalAPI) Key() (string, error) {
	s.keys++
	return s.key, s.err
}

func (s *stubLocalAPI) RotateKey() (string, error) {
	s.rotates++
	return s.key, s.err
}

// issueUI asks h for a ui token with the shell token.
func issueUI(t *testing.T, h http.Handler) string {
	t.Helper()
	rec := callHandler(h, http.MethodPost, "/api/tokens", `{"scope":"ui"}`)
	var got TokenBody
	if err := json.Unmarshal(rec.Body.Bytes(), &got); rec.Code != http.StatusCreated || err != nil {
		t.Fatalf("POST /api/tokens = %d %s", rec.Code, rec.Body)
	}
	return got.Token
}

func callWith(h http.Handler, method, path, token string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, nil)
	req.Host = "127.0.0.1:53121"
	req.Header.Set("Authorization", "Bearer "+token)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestLocalAPIStatusForTheUI(t *testing.T) {
	cases := map[string]LocalAPIStatus{
		"listening": {Enabled: true, Port: 11435, Listening: true, KeySet: true},
		"in use":    {Enabled: true, Port: 4321, Error: "Port 4321 is in use by another program."},
	}
	for name, status := range cases {
		t.Run(name, func(t *testing.T) {
			h := testHandler(t, Deps{LocalAPI: &stubLocalAPI{status: status}})
			rec := callWith(h, http.MethodGet, "/api/api", issueUI(t, h))
			var got LocalAPIStatus
			if err := json.Unmarshal(rec.Body.Bytes(), &got); rec.Code != http.StatusOK || err != nil {
				t.Fatalf("GET /api/api = %d %s", rec.Code, rec.Body)
			}
			if got != status {
				t.Fatalf("status = %+v; want %+v", got, status)
			}
			if hasError := strings.Contains(rec.Body.String(), `"error"`); hasError != (status.Error != "") {
				t.Fatalf("body %s: error present = %v", rec.Body, hasError)
			}
		})
	}
}

func TestLocalAPIKeyRoutesRefuseTheUIToken(t *testing.T) {
	stub := &stubLocalAPI{key: "ov-key"}
	h := testHandler(t, Deps{LocalAPI: stub})
	ui := issueUI(t, h)
	for _, method := range []string{http.MethodGet, http.MethodPost} {
		wantCode(t, callWith(h, method, "/api/api/key", ui), http.StatusForbidden, "forbidden_scope")
	}
	if stub.keys != 0 || stub.rotates != 0 {
		t.Fatalf("the stub was called: Key %d, RotateKey %d", stub.keys, stub.rotates)
	}
}

func TestLocalAPIKeyRoutesForTheShell(t *testing.T) {
	stub := &stubLocalAPI{key: "ov-key"}
	h := testHandler(t, Deps{LocalAPI: stub})
	rec := callHandler(h, http.MethodGet, "/api/api/key", "")
	if rec.Code != http.StatusOK || strings.TrimSpace(rec.Body.String()) != `{"key":"ov-key"}` {
		t.Fatalf("GET /api/api/key = %d %s", rec.Code, rec.Body)
	}

	stub.key = "ov-new"
	rec = callHandler(h, http.MethodPost, "/api/api/key", "")
	if rec.Code != http.StatusOK || strings.TrimSpace(rec.Body.String()) != `{"key":"ov-new"}` {
		t.Fatalf("POST /api/api/key = %d %s", rec.Code, rec.Body)
	}
	if stub.rotates != 1 {
		t.Fatalf("RotateKey ran %d times; want 1", stub.rotates)
	}

	stub.err = errors.New("disk full")
	for _, method := range []string{http.MethodGet, http.MethodPost} {
		wantCode(t, callHandler(h, method, "/api/api/key", ""), http.StatusInternalServerError, "internal")
	}
}

func TestLocalAPISettingsValidate(t *testing.T) {
	for _, tc := range []struct {
		port int
		ok   bool
	}{{1023, false}, {1024, true}, {11435, true}, {65535, true}, {65536, false}} {
		err := LocalAPISettings{Enabled: true, Port: tc.port}.Validate()
		if (err == nil) != tc.ok {
			t.Errorf("port %d: Validate = %v; want ok %v", tc.port, err, tc.ok)
		}
	}
}

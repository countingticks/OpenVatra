package api

import (
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/countingticks/openvatra/core/internal/models"
)

const testAPIKey = "ov-test"

// fakeKeys stands in for *APIKeys: the key is "ov-test" until Rotate, and Get is "" until Ensure or Rotate.
type fakeKeys struct {
	mu               sync.Mutex
	value            string
	saved            bool
	ensures, rotates int
}

func newFakeKeys() *fakeKeys { return &fakeKeys{value: testAPIKey} }

func (k *fakeKeys) Get() string {
	k.mu.Lock()
	defer k.mu.Unlock()
	if !k.saved {
		return ""
	}
	return k.value
}

func (k *fakeKeys) Ensure() (string, error) {
	k.mu.Lock()
	defer k.mu.Unlock()
	k.ensures++
	k.saved = true
	return k.value, nil
}

func (k *fakeKeys) Rotate() (string, error) {
	k.mu.Lock()
	defer k.mu.Unlock()
	k.rotates++
	k.saved, k.value = true, "ov-rotated"
	return k.value, nil
}

func (k *fakeKeys) Matches(token string) bool {
	k.mu.Lock()
	defer k.mu.Unlock()
	return token != "" && token == k.value
}

func localDeps() Deps {
	return testDeps(Deps{ListModels: func() ([]models.Model, error) { return []models.Model{{ID: "qwen"}}, nil }})
}

// localReq is one request to the local handler; empty fields take the defaults of a program calling port 4321.
type localReq struct {
	path, remote, host, auth, origin string
	noAuth                           bool
}

func sendLocal(h http.Handler, q localReq) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodGet, q.path, nil)
	req.RemoteAddr = "127.0.0.1:50000"
	if q.remote != "" {
		req.RemoteAddr = q.remote
	}
	req.Host = "127.0.0.1:4321"
	if q.host != "" {
		req.Host = q.host
	}
	if q.auth == "" && !q.noAuth {
		q.auth = "Bearer " + testAPIKey
	}
	if q.auth != "" {
		req.Header.Set("Authorization", q.auth)
	}
	if q.origin != "" {
		req.Header.Set("Origin", q.origin)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func wantModelList(t *testing.T, status int, body []byte) {
	t.Helper()
	var got struct {
		Object string `json:"object"`
		Data   []struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	if err := json.Unmarshal(body, &got); status != http.StatusOK || err != nil || got.Object != "list" ||
		len(got.Data) != 1 || got.Data[0].ID != "qwen" {
		t.Fatalf("got %d %s; want 200 and a list of qwen", status, body)
	}
}

func TestLocalHandlerAnswersTheKeyOnEitherHost(t *testing.T) {
	h := NewLocalHandler(localDeps(), newFakeKeys(), 4321)
	for _, host := range []string{"127.0.0.1:4321", "localhost:4321"} {
		rec := sendLocal(h, localReq{path: "/v1/models", host: host})
		if rec.Header().Get("Access-Control-Allow-Origin") != "" {
			t.Fatalf("host %s: CORS header sent", host)
		}
		wantModelList(t, rec.Code, rec.Body.Bytes())
	}
}

func TestLocalHandlerRefuses(t *testing.T) {
	ui, err := newTokens(testToken).issue(UI)
	if err != nil {
		t.Fatal(err)
	}
	cases := []struct {
		name   string
		req    localReq
		status int
		code   string
	}{
		{"another host", localReq{host: "evil.test:4321"}, http.StatusForbidden, "forbidden_host"},
		{"another PC", localReq{remote: "192.0.2.1:1"}, http.StatusForbidden, "forbidden_remote"},
		{"a web page", localReq{origin: "http://127.0.0.1:4321"}, http.StatusForbidden, "forbidden_origin"},
		{"no token", localReq{noAuth: true}, http.StatusUnauthorized, "unauthorized"},
		{"the ui token", localReq{auth: "Bearer " + ui}, http.StatusUnauthorized, "unauthorized"},
		{"the shell token", localReq{auth: "Bearer " + testToken}, http.StatusUnauthorized, "unauthorized"},
	}
	h := NewLocalHandler(localDeps(), newFakeKeys(), 4321)
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			tc.req.path = "/v1/models"
			wantCode(t, sendLocal(h, tc.req), tc.status, tc.code)
		})
	}
}

func TestLocalHandlerServesOnlyTheV1Rows(t *testing.T) {
	h := NewLocalHandler(localDeps(), newFakeKeys(), 4321)
	for _, path := range []string{"/api/version", "/health"} {
		if rec := sendLocal(h, localReq{path: path}); rec.Code != http.StatusNotFound {
			t.Fatalf("GET %s with the key = %d %s; want 404", path, rec.Code, rec.Body)
		}
	}
}

func TestMainHandlerRefusesTheAPIKey(t *testing.T) {
	h := testHandler(t, localDeps())
	rec := callWith(h, http.MethodGet, "/v1/models", testAPIKey)
	wantCode(t, rec, http.StatusUnauthorized, "unauthorized")
}

// listenRecorder is a fake Listen: it records each address and listens on a free port instead.
type listenRecorder struct {
	mu    sync.Mutex
	addrs []string
	lns   []net.Listener
	err   error // returned instead of listening when set
}

func (l *listenRecorder) listen(network, addr string) (net.Listener, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.addrs = append(l.addrs, addr)
	if l.err != nil {
		return nil, l.err
	}
	ln, err := net.Listen(network, "127.0.0.1:0")
	if err == nil {
		l.lns = append(l.lns, ln)
	}
	return ln, err
}

func (l *listenRecorder) calls() []string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return append([]string(nil), l.addrs...)
}

type localFixture struct {
	set    LocalAPISettings
	keys   *fakeKeys
	listen *listenRecorder
	srv    *LocalServer
}

// newLocalFixture is a LocalServer over settings the test changes, the fake key and, unless real, the fake Listen.
func newLocalFixture(t *testing.T, real bool) *localFixture {
	t.Helper()
	f := &localFixture{set: DefaultLocalAPISettings(), keys: newFakeKeys(), listen: &listenRecorder{}}
	c := LocalServerConfig{
		Settings: func() LocalAPISettings { return f.set },
		Keys:     f.keys,
		Handler:  func(port int) http.Handler { return NewLocalHandler(localDeps(), f.keys, port) },
	}
	if !real {
		c.Listen = f.listen.listen
	}
	f.srv = NewLocalServer(c)
	t.Cleanup(f.srv.Close)
	return f
}

func (f *localFixture) apply(enabled bool, port int) {
	f.set = LocalAPISettings{Enabled: enabled, Port: port}
	f.srv.Apply()
}

// wantClosed fails unless Accept on ln fails, i.e. the server closed it.
func wantClosed(t *testing.T, ln net.Listener) {
	t.Helper()
	done := make(chan error, 1)
	go func() {
		c, err := ln.Accept()
		if c != nil {
			_ = c.Close()
		}
		done <- err
	}()
	select {
	case err := <-done:
		if err == nil {
			t.Fatal("Accept succeeded on a listener that should be closed")
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the listener is still open")
	}
}

func TestLocalServerFollowsTheSettings(t *testing.T) {
	f := newLocalFixture(t, false)
	f.srv.Apply()
	if st := f.srv.Status(); st.Enabled || st.Listening || st.KeySet || st.Error != "" || len(f.listen.calls()) != 0 {
		t.Fatalf("disabled: status %+v, listens %v", st, f.listen.calls())
	}

	f.apply(true, 4321)
	if st := f.srv.Status(); !st.Enabled || st.Port != 4321 || !st.Listening || !st.KeySet || st.Error != "" {
		t.Fatalf("enabled: status %+v", st)
	}
	if got := f.listen.calls(); len(got) != 1 || got[0] != "127.0.0.1:4321" || f.keys.ensures != 1 {
		t.Fatalf("listens %v, Ensure %d; want one on 127.0.0.1:4321 and one Ensure", got, f.keys.ensures)
	}

	f.srv.Apply()
	if got := f.listen.calls(); len(got) != 1 {
		t.Fatalf("Apply on the same port listened again: %v", got)
	}

	f.apply(true, 4322)
	wantClosed(t, f.listen.lns[0])
	if got := f.listen.calls(); len(got) != 2 || got[1] != "127.0.0.1:4322" {
		t.Fatalf("listens %v; want a second on 127.0.0.1:4322", got)
	}

	f.apply(false, 4322)
	wantClosed(t, f.listen.lns[1])
	if st := f.srv.Status(); st.Enabled || st.Listening || st.Error != "" {
		t.Fatalf("disabled again: status %+v", st)
	}
}

func TestLocalServerPortInUse(t *testing.T) {
	held, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer held.Close()
	// The error the system gives for an address another socket holds.
	_, inUse := net.Listen("tcp", held.Addr().String())
	if !addrInUse(inUse) {
		t.Fatalf("addrInUse(%v) = false", inUse)
	}

	f := newLocalFixture(t, false)
	f.listen.err = inUse
	f.apply(true, 4321)
	if st := f.srv.Status(); st.Listening || st.Error != "Port 4321 is in use by another program." {
		t.Fatalf("status %+v; want the in-use error", st)
	}

	f.listen.err = nil
	f.srv.Apply()
	if st := f.srv.Status(); !st.Listening || st.Error != "" || len(f.listen.calls()) != 2 {
		t.Fatalf("retry: status %+v, listens %v", st, f.listen.calls())
	}
}

func getModels(t *testing.T, port int, key string) int {
	t.Helper()
	req, err := http.NewRequest(http.MethodGet, fmt.Sprintf("http://127.0.0.1:%d/v1/models", port), nil)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Authorization", "Bearer "+key)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	return res.StatusCode
}

func freePort(t *testing.T) int {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := ln.Addr().(*net.TCPAddr).Port
	_ = ln.Close()
	return port
}

func TestLocalServerOnRealSockets(t *testing.T) {
	held, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer held.Close()
	heldPort := held.Addr().(*net.TCPAddr).Port

	f := newLocalFixture(t, true)
	f.apply(true, heldPort)
	if st := f.srv.Status(); st.Listening || st.Error != fmt.Sprintf("Port %d is in use by another program.", heldPort) {
		t.Fatalf("held port: status %+v", st)
	}

	port := freePort(t)
	f.apply(true, port)
	if st := f.srv.Status(); !st.Listening {
		t.Fatalf("free port: status %+v", st)
	}
	if code := getModels(t, port, testAPIKey); code != http.StatusOK {
		t.Fatalf("GET /v1/models with the key = %d", code)
	}
	fresh, err := f.srv.RotateKey()
	if err != nil {
		t.Fatal(err)
	}
	if code := getModels(t, port, testAPIKey); code != http.StatusUnauthorized {
		t.Fatalf("the old key = %d; want 401", code)
	}
	if code := getModels(t, port, fresh); code != http.StatusOK {
		t.Fatalf("the new key = %d; want 200", code)
	}

	f.srv.Close()
	if c, err := net.DialTimeout("tcp", fmt.Sprintf("127.0.0.1:%d", port), time.Second); err == nil {
		_ = c.Close()
		t.Fatal("the port still takes connections after Close")
	}
	f.srv.Apply()
	if st := f.srv.Status(); st.Listening {
		t.Fatalf("Apply after Close listened: %+v", st)
	}
}

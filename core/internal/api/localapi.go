package api

import (
	"context"
	"net/http"

	"github.com/countingticks/openvatra/core/internal/config"
)

// LocalAPIID is the config section of the local OpenAI API.
const LocalAPIID = "api"

const defaultLocalAPIPort = 11435

// LocalAPISettings is the "api" config section.
type LocalAPISettings struct {
	Enabled bool `json:"enabled"`
	Port    int  `json:"port" doc:"1024 to 65535; default 11435"`
}

// DefaultLocalAPISettings is off: other programs reach core only when the user turns it on (decision 12).
func DefaultLocalAPISettings() LocalAPISettings {
	return LocalAPISettings{Enabled: false, Port: defaultLocalAPIPort}
}

// Validate checks the port; ports below 1024 are the system's.
func (s LocalAPISettings) Validate() error {
	if s.Port < 1024 || s.Port > 65535 {
		return &config.InvalidError{Message: "port must be 1024 to 65535"}
	}
	return nil
}

// LocalAPI is what the local api routes need; *LocalServer in production.
type LocalAPI interface {
	Status() LocalAPIStatus
	Key() (string, error)
	RotateKey() (string, error)
}

type LocalAPIStatus struct {
	Enabled   bool   `json:"enabled"`
	Port      int    `json:"port"`
	Listening bool   `json:"listening"`
	Error     string `json:"error,omitempty" doc:"why it is on but not listening"`
	KeySet    bool   `json:"keySet"`
}

type LocalAPIKeyBody struct {
	Key string `json:"key" doc:"the local API key; send it as Authorization: Bearer on 127.0.0.1:<port>"`
}

// localAPIRoutes report the local listener to the UI; the key leaves core only to the shell token, which hands it
// to the user on request (decision 101).
func localAPIRoutes(l LocalAPI) []Route {
	return []Route{
		JSON(http.MethodGet, "/api/api", UI, "getLocalApi", "Whether the local OpenAI API is on and listening",
			func(context.Context, struct{}) (LocalAPIStatus, error) { return l.Status(), nil }),
		JSON(http.MethodGet, "/api/api/key", Shell, "getLocalApiKey", "The local API key, made when none is saved",
			func(context.Context, struct{}) (LocalAPIKeyBody, error) {
				key, err := l.Key()
				return LocalAPIKeyBody{Key: key}, err
			}).
			WithErrors("internal"),
		JSON(http.MethodPost, "/api/api/key", Shell, "rotateLocalApiKey", "Replace the local API key with a new one",
			func(context.Context, struct{}) (LocalAPIKeyBody, error) {
				key, err := l.RotateKey()
				return LocalAPIKeyBody{Key: key}, err
			}).
			WithErrors("internal"),
	}
}

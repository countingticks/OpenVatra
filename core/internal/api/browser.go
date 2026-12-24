package api

import (
	"context"
	"net/http"
)

// BrowserRelay is the answer of POST /api/browser/relay.
type BrowserRelay struct {
	Port     int    `json:"port" doc:"the relay's port on 127.0.0.1"`
	Password string `json:"password" doc:"the relay's proxy password, new with every start; any user name goes with it"`
}

// Relay is the side panel browser's way out; *web.Relay in production.
type Relay interface {
	Start() (port int, password string, err error)
	Stop()
}

// browserRoutes start and stop the relay. Only main may: the window never needs the password.
func browserRoutes(r Relay) []Route {
	return []Route{
		JSON(http.MethodPost, "/api/browser/relay", Shell, "startBrowserRelay",
			"Start the relay of the side panel's browser, ending the one that runs",
			func(ctx context.Context, _ struct{}) (BrowserRelay, error) {
				port, password, err := r.Start()
				if err != nil {
					if info, ok := ctx.Value(requestInfoKey{}).(requestInfo); ok {
						info.logger.Error("start the browser relay", "err", err)
					}
					return BrowserRelay{}, &Error{Status: http.StatusInternalServerError, Code: "relay_failed",
						Message: "The browser's connection couldn't be started."}
				}
				return BrowserRelay{Port: port, Password: password}, nil
			}).
			WithErrors("relay_failed"),
		JSON(http.MethodDelete, "/api/browser/relay", Shell, "stopBrowserRelay",
			"Stop the relay of the side panel's browser and close its connections",
			func(context.Context, struct{}) (NoContent, error) {
				r.Stop()
				return NoContent{}, nil
			}),
	}
}

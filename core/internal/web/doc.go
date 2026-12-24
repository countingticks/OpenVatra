// Package web reads the public web: for a chat it searches with Brave or a SearXNG instance, fetches pages from
// public addresses only, and extracts their readable text; for the side panel's browser it relays connections to
// public addresses. It logs nothing, so no query, URL or key ends up in the log.
package web

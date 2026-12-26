// Package syncclient coordinates opt-in sync without putting network calls
// in the local save path. A downloaded version is only applied after the
// WebView confirms the user has no pending edits.
package syncclient

import (
	"dmplan/internal/syncproto"
)

type CloudConnectRequest struct {
	Provider string `json:"provider"`
	URL      string `json:"url"`
	Code     string `json:"code"`
	Name     string `json:"name"`
}
type CloudSyncRequest struct {
	Action   string `json:"action"`
	Revision int64  `json:"revision"`
}
type CloudVersion syncproto.Head
type CloudStatus struct {
	Enabled  bool         `json:"enabled"`
	Provider string       `json:"provider"`
	URL      string       `json:"url"`
	Device   string       `json:"device"`
	Phase    string       `json:"phase"`
	LastSync string       `json:"lastSync"`
	Revision int64        `json:"revision"`
	Remote   CloudVersion `json:"remote"`
	Ticket   string       `json:"ticket"`
	Database string       `json:"database"`
	Message  string       `json:"message"`
}

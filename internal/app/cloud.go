package app

import (
	"context"
	"dmplan/internal/syncclient"
)

// CloudStatus reads local configuration only. It never probes a server.
func (a *DMplanAPI) CloudStatus() (syncclient.CloudStatus, error) {
	return a.cloud.Status()
}
func (a *DMplanAPI) CloudConnect(ctx context.Context, req syncclient.CloudConnectRequest) (syncclient.CloudStatus, error) {
	return a.cloud.Connect(ctx, req)
}
func (a *DMplanAPI) CloudDisconnect() (syncclient.CloudStatus, error) {
	return a.cloud.Disconnect()
}
func (a *DMplanAPI) CloudSync(ctx context.Context, req syncclient.CloudSyncRequest) (syncclient.CloudStatus, error) {
	return a.cloud.Sync(ctx, req)
}
func (a *DMplanAPI) CloudApply(ticket string) (syncclient.CloudStatus, error) {
	return a.cloud.Apply(ticket)
}
func (a *DMplanAPI) CloudHistory(ctx context.Context) ([]syncclient.CloudVersion, error) {
	return a.cloud.History(ctx)
}

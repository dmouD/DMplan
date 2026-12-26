package app

import (
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"dmplan/internal/syncclient"
	"dmplan/internal/syncserver"
	"github.com/zalando/go-keyring"
)

func TestRecoveredPrimaryCannotOverwriteCloud(t *testing.T) {
	keyring.MockInit()
	dir := t.TempDir()
	handler, err := syncserver.New(dir)
	if err != nil {
		t.Fatal(err)
	}
	server := httptest.NewServer(handler)
	defer server.Close()
	st := newTestStore(t)
	api, err := NewDMplanAPI(Config{Store: st})
	if err != nil {
		t.Fatal(err)
	}
	old := `{"schemaVersion":1,"decks":[{"id":"d","name":"old"}],"cards":[],"documents":[],"settings":{},"reviewLogs":[],"tasks":[],"focusSessions":[]}`
	for _, src := range []string{old, strings.Replace(old, "old", "new", 1)} {
		if _, err = api.SaveDatabase(src); err != nil {
			t.Fatal(err)
		}
	}
	code, err := syncserver.NewPairCode(dir)
	if err != nil {
		t.Fatal(err)
	}
	_, err = api.CloudConnect(t.Context(), syncclient.CloudConnectRequest{Provider: "self-hosted", URL: server.URL, Name: "recovery", Code: code})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = api.CloudSync(t.Context(), syncclient.CloudSyncRequest{Action: "push"}); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(st.FilePath(), []byte("corrupt"), 0600); err != nil {
		t.Fatal(err)
	}
	recovered, err := api.LoadDatabase()
	if err != nil || recovered == nil || *recovered != old {
		t.Fatal("expected fallback", err)
	}
	if _, err = api.SaveDatabase(strings.Replace(old, "old", "recovered edit", 1)); err != nil {
		t.Fatal(err)
	}
	got, err := api.CloudSync(t.Context(), syncclient.CloudSyncRequest{Action: "auto"})
	if err != nil || got.Phase != "conflict" || got.Remote.Revision != 1 {
		t.Fatal(got, err)
	}
}

package syncproto

import (
	"bytes"
	"encoding/json"
	"strings"
	"testing"
)

const sample = `{"schemaVersion":1,"settings":{"dayRolloverHour":4,"theme":"dark","updateMirrorPrefix":"local-only"},"decks":[{"id":"d","name":"课程"}],"cards":[{"id":"c","deckId":"d","front":"题","back":"解","tags":["标签"],"cardType":"basic","fsrs":{"state":"review","due":"2026-12-25T00:00:00Z"}}],"documents":[{"id":"doc","title":"书","markdown":"正文","sections":[{"id":"s","heading":"第一章","content":"内容","highlights":[]}]}],"tasks":[],"focusSessions":[],"reviewLogs":[{"id":"log1","deckId":"d","cardId":"c","reviewedAt":"2026-12-24T00:00:00Z","dateKey":"2026-12-24"}]}`

func TestRoundTripKeepsLocalPreferencesAndLearningState(t *testing.T) {
	db, empty, err := Project([]byte(sample))
	if err != nil || empty || bytes.Contains(db, []byte("local-only")) || bytes.Contains(db, []byte("theme")) {
		t.Fatal(string(db), err)
	}
	snap := Snapshot{Database: db}
	if err = Validate(snap); err != nil {
		t.Fatal(err)
	}
	other := strings.NewReplacer("dark", "light", "local-only", "device-b", "Hour\":4", "Hour\":7").Replace(sample)
	restored, err := WithPreferences(db, []byte(other))
	if err != nil || !bytes.Contains(restored, []byte("device-b")) || !bytes.Contains(restored, []byte("light")) || !bytes.Contains(restored, []byte(`"dayRolloverHour":4`)) {
		t.Fatal(string(restored), err)
	}
	projected, _, err := Project(restored)
	if err != nil || Digest(Snapshot{Database: projected}) != Digest(snap) {
		t.Fatal("projected database changed on restore", err)
	}
}

func TestRejectInvalidVersionsAndData(t *testing.T) {
	db, _, _ := Project([]byte(sample))
	for _, change := range [][2]string{
		{`"schemaVersion":1`, `"schemaVersion":2`},
		{`"name":"课程"`, `"name":{}`},
		{`"id":"d"`, `"id":"d","parentId":"d"`},
		{`"front":"题"`, `"front":[]`},
		{`"tags":["标签"]`, `"tags":[{}]`},
		{`"sections":[`, `"sections":[false,`},
		{`"dayRolloverHour":4`, `"updateMirrorPrefix":"remote"`},
		{`"tasks":[]`, `"tasks":[{"id":"t","title":"a","dueDate":"1"},{"id":"t","title":"b","dueDate":"1"}]`},
	} {
		raw := strings.Replace(string(db), change[0], change[1], 1)
		if !json.Valid([]byte(raw)) || Validate(Snapshot{Database: json.RawMessage(raw)}) == nil {
			t.Errorf("invalid fixture or not rejected: %s", change[1])
		}
	}
}

func TestManifestReferencesAndIntegrity(t *testing.T) {
	hash := strings.Repeat("a", 64)
	asset := Asset{ID: hash[:32] + ".png", SHA256: hash, Size: 42}
	uri := "dmplan-media://" + asset.ID
	raw := strings.Replace(sample, "正文", "![]("+uri+") "+uri+"#test", 1)
	db, _, err := Project([]byte(raw))
	if err != nil {
		t.Fatal(err)
	}
	snap := Snapshot{Database: db}
	if Validate(snap) == nil {
		t.Fatal("missing media accepted")
	}
	snap.Media = []Asset{asset}
	if err = Validate(snap); err != nil {
		t.Fatal(err)
	}
	snap.Media[0].SHA256 = strings.Repeat("f", 64)
	if Validate(snap) == nil {
		t.Fatal("mismatched hash accepted")
	}
}

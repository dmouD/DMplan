package syncproto

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"
)

func planFixture() []byte {
	return []byte(strings.NewReplacer(
		`"title":"书"`, `"title":"书","pdfProgressBaseline":4,"pdfProgressByDate":{"2026-01-01":7}`,
		`"heading":"第一章"`, `"heading":"第一章","completedAt":"2026-01-12T09:00:00Z"`,
		`"tasks":[]`, `"tasks":[
			{"id":"legacy","title":"旧版单次任务","dueDate":"legacy","note":"保留旧数据"},
			{"id":"q","title":"做题","dueDate":"2024-02-29","plan":{
				"schedule":"once","tracking":"quantity","missed":"skip","target":9999999,"unit":"道",
				"startDate":"2024-02-29","endDate":"2024-02-29","records":{"2024-02-29":{"amount":9007199254740991}}}},
			{"id":"w","title":"周一、周日","dueDate":"2026-01-11","plan":{
				"schedule":"weekly","tracking":"check","missed":"carry","weekdays":[1,7],
				"startDate":"2026-01-05","endDate":"2026-01-11","records":{"2026-01-05":{"amount":0},"2026-01-11":{"amount":1}}}},
			{"id":"s","title":"大作业","dueDate":"2026-02-28","plan":{
				"schedule":"range","tracking":"subtasks","missed":"skip","startDate":"2026-02-01","endDate":"2026-02-28",
				"steps":[{"id":"a","title":"提纲"},{"id":"b","title":"正文"}],"records":{"2026-02-02":{"stepIds":["a"]}}}},
			{"id":"f","title":"长期专注","dueDate":"2026-03-09","plan":{
				"schedule":"daily","tracking":"focus","missed":"skip","startDate":"2026-03-09","unit":"分钟","target":15}},
			{"id":"d","title":"复习","dueDate":"2026-04-30","linkedDeckId":"deleted","plan":{
				"schedule":"range","tracking":"deck","missed":"redistribute","startDate":"2026-04-01","endDate":"2026-04-30"}},
			{"id":"r","title":"精读","dueDate":"2026-05-31","linkedDocId":"removed","plan":{
				"schedule":"range","tracking":"reading","missed":"redistribute","startDate":"2026-05-01","endDate":"2026-05-31"}}
		]`,
	).Replace(sample))
}

func TestPlanRoundTrip(t *testing.T) {
	raw := planFixture()
	projected, empty, err := Project(raw)
	if err != nil || empty {
		t.Fatal("project", err)
	}
	if err := Validate(Snapshot{Database: projected}); err != nil {
		t.Fatal("validate", err)
	}
	restored, err := WithPreferences(projected, []byte(sample))
	if err != nil {
		t.Fatal("restore", err)
	}
	before, err := parse(raw)
	if err != nil {
		t.Fatal(err)
	}
	after, err := parse(restored)
	if err != nil {
		t.Fatal(err)
	}
	for _, table := range []string{"tasks", "documents"} {
		if !reflect.DeepEqual(before[table], after[table]) {
			t.Errorf("round trip changed %s: %#v", table, after[table])
		}
	}
}

func TestRejectInvalidPlansAndReadingProgress(t *testing.T) {
	projected, _, err := Project(planFixture())
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct{ name, from, to string }{
		{"plan object", `"plan":{`, `"plan":[],"unknown":{`},
		{"schedule", `"schedule":"once"`, `"schedule":"monthly"`},
		{"tracking", `"tracking":"check"`, `"tracking":{}`},
		{"policy", `"missed":"carry"`, `"missed":"future"`},
		{"leap year", `"startDate":"2024-02-29"`, `"startDate":"2023-02-29"`},
		{"year zero", `"startDate":"2026-03-09"`, `"startDate":"0000-01-01"`},
		{"reversed range", `"endDate":"2026-04-30"`, `"endDate":"2026-03-31"`},
		{"missing range end", `"endDate":"2026-02-28"`, `"unused":0`},
		{"missing once end", `"endDate":"2024-02-29"`, `"unused":0`},
		{"once spans days", `"endDate":"2024-02-29"`, `"endDate":"2024-03-01"`},
		{"invalid end type", `"schedule":"daily"`, `"schedule":"daily","endDate":null`},
		{"open redistribution", `"missed":"skip","schedule":"daily"`, `"missed":"redistribute","schedule":"daily"`},
		{"weekdays outside weekly", `"schedule":"daily"`, `"schedule":"daily","weekdays":[1]`},
		{"empty weekdays", `[1,7]`, `[]`},
		{"duplicate weekdays", `[1,7]`, `[1,7,7]`},
		{"Sunday zero", `[1,7]`, `[1,7,0]`},
		{"weekday eight", `[1,7]`, `[1,7,8]`},
		{"weekday decimal", `[1,7]`, `[1,7,2.5]`},
		{"empty schedule", `"schedule":"daily"`, `"schedule":"weekly","weekdays":[7],"endDate":"2026-03-10"`},
		{"target too high", `"target":9999999`, `"target":10000000`},
		{"zero target", `"target":15`, `"target":0`},
		{"fractional target", `"target":15`, `"target":1.5`},
		{"empty unit", `"unit":"分钟"`, `"unit":" "`},
		{"deck outside range", `"tracking":"focus"`, `"tracking":"deck"`},
		{"reading outside range", `"tracking":"focus"`, `"tracking":"reading"`},
		{"deck ID", `"linkedDeckId":"deleted"`, `"linkedDeckId":[]`},
		{"document ID", `"linkedDocId":"removed"`, `"linkedDocId":false`},
		{"missing steps", `"steps":`, `"unused":`},
		{"steps outside subtasks", `"tracking":"focus"`, `"tracking":"focus","steps":[]`},
		{"empty steps", `"steps":`, `"steps":[],"unused":`},
		{"duplicate IDs", `"id":"b"`, `"id":"a"`},
		{"missing title", `"title":"提纲"`, `"title":null`},
		{"unknown step", `"stepIds":["a"]`, `"stepIds":["unknown"]`},
		{"repeated step", `"stepIds":["a"]`, `"stepIds":["a","a"]`},
		{"mistyped steps", `"stepIds":["a"]`, `"stepIds":"a"`},
		{"mixed progress", `"stepIds":["a"]`, `"stepIds":["a"],"amount":1`},
		{"mixed check", `"amount":0`, `"amount":0,"stepIds":[]`},
		{"records array", `"records":`, `"records":[],"unused":`},
		{"record value", `{"amount":0}`, `null`},
		{"invalid date key", `"2026-02-02":`, `"2026-02-30":`},
		{"rest day", `"2026-01-05":`, `"2026-01-06":`},
		{"before start", `"2026-02-02":`, `"2026-01-31":`},
		{"after end", `"2026-02-02":`, `"2026-03-01":`},
		{"check amount", `"amount":1`, `"amount":2`},
		{"unsafe amount", `9007199254740991`, `9007199254740992`},
		{"negative amount", `9007199254740991`, `-1`},
		{"fractional amount", `9007199254740991`, `0.5`},
		{"manual focus", `"tracking":"focus"`, `"tracking":"focus","records":{"2026-03-09":{"amount":1}}`},
		{"PDF baseline", `"pdfProgressBaseline":4`, `"pdfProgressBaseline":-1`},
		{"PDF date", `"2026-01-01":7`, `"2026-01-32":7`},
		{"PDF page number", `"2026-01-01":7`, `"2026-01-01":"7"`},
		{"PDF map", `"pdfProgressByDate":`, `"pdfProgressByDate":[],"unused":`},
		{"section timestamp", `"completedAt":`, `"completedAt":{},"unused":`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			raw := strings.Replace(string(projected), tc.from, tc.to, 1)
			if raw == string(projected) || !json.Valid([]byte(raw)) {
				t.Fatal("bad test fixture")
			}
			if _, _, err := Project([]byte(raw)); err == nil {
				t.Error("invalid learning data was projected")
			}
			if err := Validate(Snapshot{Database: json.RawMessage(raw)}); err == nil {
				t.Error("invalid snapshot was accepted")
			}
			if _, err := WithPreferences([]byte(raw), []byte(sample)); err == nil {
				t.Error("invalid snapshot was restored")
			}
		})
	}
}

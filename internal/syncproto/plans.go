package syncproto

import (
	"encoding/json"
	"strings"
	"time"
)

// Every accepted amount must survive a round trip through JavaScript.
const maxSafeInteger = 1<<53 - 1

func wholeNumber(value any, min, max int64) (int64, bool) {
	n, ok := value.(json.Number) // parse uses Decoder.UseNumber.
	if !ok {
		return 0, false
	}
	i, err := n.Int64()
	return i, err == nil && min <= i && i <= max
}

func planDate(value any) (time.Time, bool) {
	s, ok := value.(string)
	if !ok || len(s) != len(time.DateOnly) {
		return time.Time{}, false
	}
	day, err := time.Parse(time.DateOnly, s)
	return day, err == nil && day.Year() >= 1
}

func validPDFProgress(doc map[string]any) bool {
	if value := doc["pdfProgressBaseline"]; value != nil {
		if _, ok := wholeNumber(value, 0, maxSafeInteger); !ok {
			return false
		}
	}
	if value := doc["pdfProgressByDate"]; value != nil {
		pages, ok := value.(map[string]any)
		if !ok {
			return false
		}
		for date, page := range pages {
			if _, ok := planDate(date); !ok {
				return false
			}
			if _, ok := wholeNumber(page, 0, maxSafeInteger); !ok {
				return false
			}
		}
	}
	return true
}

type planCalendar struct {
	start, end time.Time
	weekdays   map[time.Weekday]bool
}

func (c planCalendar) includes(day time.Time) bool {
	return !day.Before(c.start) && !day.After(c.end) && (c.weekdays == nil || c.weekdays[day.Weekday()])
}

func readCalendar(p map[string]any) (planCalendar, bool) {
	var c planCalendar
	schedule, _ := p["schedule"].(string)
	switch schedule {
	case "once", "range", "daily", "weekly":
	default:
		return c, false
	}
	missed, _ := p["missed"].(string)
	switch missed {
	case "skip", "carry", "redistribute":
	default:
		return c, false
	}
	var ok bool
	if c.start, ok = planDate(p["startDate"]); !ok {
		return c, false
	}
	if value, exists := p["endDate"]; exists {
		if c.end, ok = planDate(value); !ok || c.end.Before(c.start) || (schedule == "once" && !c.end.Equal(c.start)) {
			return c, false
		}
	} else if schedule == "once" || schedule == "range" || missed == "redistribute" {
		return c, false
	} else {
		c.end = time.Date(9999, 12, 31, 0, 0, 0, 0, time.UTC)
	}
	if schedule != "weekly" {
		_, hasWeekdays := p["weekdays"]
		return c, !hasWeekdays
	}
	weekdays, ok := p["weekdays"].([]any)
	if !ok || len(weekdays) == 0 || len(weekdays) > 7 {
		return c, false
	}
	c.weekdays = make(map[time.Weekday]bool, len(weekdays))
	for _, value := range weekdays {
		iso, ok := wholeNumber(value, 1, 7)
		day := time.Weekday(iso % 7) // ISO Sunday 7 is Go Sunday 0.
		if !ok || c.weekdays[day] {
			return c, false
		}
		c.weekdays[day] = true
	}
	// Even an indefinite schedule needs at most one week to find its first day.
	for i := 0; i < 7; i++ {
		if c.includes(c.start.AddDate(0, 0, i)) {
			return c, true
		}
	}
	return c, false
}

func validPlan(row map[string]any) bool {
	p, _ := row["plan"].(map[string]any)
	calendar, ok := readCalendar(p)
	if !ok {
		return false
	}
	// A deleted source can leave a saved plan behind. Keep its history visible.
	for _, key := range []string{"linkedDeckId", "linkedDocId"} {
		if row[key] != nil && !textFields(row, key) {
			return false
		}
	}
	tracking, _ := p["tracking"].(string)
	if _, hasSteps := p["steps"]; hasSteps && tracking != "subtasks" {
		return false
	}
	var stepIDs map[string]bool
	switch tracking {
	case "check":
	case "quantity", "focus":
		unit, _ := p["unit"].(string)
		if _, ok := wholeNumber(p["target"], 1, 9_999_999); !ok || strings.TrimSpace(unit) == "" {
			return false
		}
	case "deck", "reading":
		if p["schedule"] != "range" {
			return false
		}
	case "subtasks":
		steps, ok := p["steps"].([]any)
		if !ok || len(steps) == 0 {
			return false
		}
		stepIDs = make(map[string]bool, len(steps))
		for _, value := range steps {
			step, _ := value.(map[string]any)
			id, _ := step["id"].(string)
			title, _ := step["title"].(string)
			if strings.TrimSpace(id) == "" || strings.TrimSpace(title) == "" || stepIDs[id] {
				return false
			}
			stepIDs[id] = true
		}
	default:
		return false
	}
	value, exists := p["records"]
	if !exists {
		return true
	}
	records, ok := value.(map[string]any)
	if !ok {
		return false
	}
	for date, value := range records {
		day, ok := planDate(date)
		record, object := value.(map[string]any)
		if !ok || !calendar.includes(day) || !object || !validPlanRecord(record, tracking, stepIDs) {
			return false
		}
	}
	return true
}

func validPlanRecord(record map[string]any, tracking string, stepIDs map[string]bool) bool {
	switch tracking {
	case "check", "quantity":
		max := int64(maxSafeInteger)
		if tracking == "check" {
			max = 1
		}
		_, ok := wholeNumber(record["amount"], 0, max)
		_, hasSteps := record["stepIds"]
		return ok && !hasSteps
	case "subtasks":
		ids, ok := record["stepIds"].([]any)
		if _, hasAmount := record["amount"]; !ok || hasAmount || len(ids) > len(stepIDs) {
			return false
		}
		seen := make(map[string]bool, len(ids))
		for _, value := range ids {
			id, _ := value.(string)
			if !stepIDs[id] || seen[id] {
				return false
			}
			seen[id] = true
		}
		return true
	default:
		// Linked progress is computed from source documents, cards or sessions.
		return false
	}
}

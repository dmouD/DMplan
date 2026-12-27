package syncproto

// Validate the fields used directly by the desktop renderer before a remote
// snapshot can become the primary database. Optional older fields stay valid.
func textFields(row map[string]any, keys ...string) bool {
	for _, key := range keys {
		if _, ok := row[key].(string); !ok {
			return false
		}
	}
	return true
}

func stringList(value any) bool {
	entries, ok := value.([]any)
	if !ok {
		return false
	}
	for _, entry := range entries {
		if _, ok := entry.(string); !ok {
			return false
		}
	}
	return true
}

func objects(value any, fields ...string) bool {
	if value == nil {
		return true
	}
	entries, ok := value.([]any)
	if !ok {
		return false
	}
	for _, entry := range entries {
		row, _ := entry.(map[string]any)
		if !textFields(row, fields...) {
			return false
		}
	}
	return true
}

func validRow(kind string, row map[string]any) bool {
	for _, key := range []string{"name", "title", "description", "icon", "note", "docNote", "passageNote", "mnemonic", "coverImageUri", "sourceMediaUri", "imageDataUrl"} {
		if row[key] != nil && !textFields(row, key) {
			return false
		}
	}
	switch kind {
	case "decks", "readerFolders":
		return textFields(row, "name")
	case "cards":
		state, _ := row["fsrs"].(map[string]any)
		return textFields(row, "deckId", "cardType", "front", "back") && textFields(state, "state", "due") &&
			stringList(row["tags"]) && (row["checkpoints"] == nil || stringList(row["checkpoints"])) &&
			objects(row["options"], "id", "label", "text") && objects(row["masks"], "id", "label") &&
			objects(row["highlights"], "id", "quote")
	case "documents":
		sections, ok := row["sections"].([]any)
		if !ok || !textFields(row, "title", "markdown") || !validPDFProgress(row) {
			return false
		}
		for _, section := range sections {
			s, _ := section.(map[string]any)
			if !textFields(s, "id", "heading", "content") || !objects(s["highlights"], "id", "quote") ||
				(s["note"] != nil && !textFields(s, "note")) || (s["completedAt"] != nil && !textFields(s, "completedAt")) {
				return false
			}
		}
	case "tasks":
		return textFields(row, "title", "dueDate") && (row["plan"] == nil || validPlan(row))
	case "focusSessions":
		return textFields(row, "startedAt", "dateKey")
	case "reviewLogs":
		return textFields(row, "cardId", "deckId", "dateKey", "reviewedAt")
	}
	return true
}

// Reject cycles in linear time, including cycles with no root node.
func validTree(rows []any) bool {
	parent := make(map[string]string, len(rows))
	for _, v := range rows {
		row := v.(map[string]any)
		id := row["id"].(string)
		if row["parentId"] != nil && !textFields(row, "parentId") {
			return false
		}
		parent[id], _ = row["parentId"].(string)
	}
	state := map[string]byte{}
	for start := range parent {
		id := start
		for id != "" && state[id] == 0 {
			next, ok := parent[id]
			if !ok {
				return false
			}
			state[id] = 1
			id = next
		}
		if state[id] == 1 {
			return false
		}
		for id = start; id != "" && state[id] == 1; id = parent[id] {
			state[id] = 2
		}
	}
	return true
}

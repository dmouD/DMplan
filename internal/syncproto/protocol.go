// Package syncproto defines the versioned wire format shared by the desktop and sync server.
// The sync revision belongs to the server. It is independent of Database.schemaVersion.
package syncproto

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"sort"
	"strings"
)

const (
	Protocol         = 1
	MaxDatabaseBytes = 64 << 20
	MaxSnapshotBytes = 72 << 20
	MaxMediaBytes    = 500 << 20
	ChunkSize        = 4 << 20
)

type Health struct {
	Protocol int `json:"protocol"`
}
type PairRequest struct {
	Code string `json:"code"`
	Name string `json:"name"`
}
type Session struct {
	Token    string `json:"token"`
	DeviceID string `json:"deviceId"`
	SpaceID  string `json:"spaceId"`
}
type Head struct {
	Revision  int64  `json:"revision"`
	Digest    string `json:"digest"`
	Device    string `json:"device"`
	CreatedAt string `json:"createdAt"`
	Cards     int    `json:"cards"`
	Decks     int    `json:"decks"`
}
type Asset struct {
	ID     string `json:"id"`
	SHA256 string `json:"sha256"`
	Size   int64  `json:"size"`
}
type Snapshot struct {
	Database json.RawMessage `json:"database"`
	Media    []Asset         `json:"media"`
}

var (
	mediaID  = regexp.MustCompile(`^[0-9a-f]{16,64}\.(?:svg|png|jpg|gif|webp|bmp|avif|pdf)$`)
	mediaRef = regexp.MustCompile(`(?i)dmplan-media://([0-9a-f]{16,64}\.[a-z0-9]+)`)
	sha      = regexp.MustCompile(`^[a-f0-9]{64}$`)
)

func ValidAsset(a Asset) bool {
	id, _, _ := strings.Cut(a.ID, ".")
	return a.Size > 0 && a.Size <= MaxMediaBytes && sha.MatchString(a.SHA256) &&
		mediaID.MatchString(a.ID) && strings.HasPrefix(a.SHA256, id)
}

var tables = []string{"decks", "cards", "documents", "readerFolders", "reviewLogs", "tasks", "focusSessions"}
var studySettings = []string{"schedulerAlgorithm", "dayRolloverHour", "vacationPostponeDays"}

type database map[string]any

func parse(raw []byte) (database, error) {
	if !json.Valid(raw) {
		return nil, errors.New("学习库 JSON 无效")
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber()
	var d database
	if err := dec.Decode(&d); err != nil || d["schemaVersion"] != json.Number("1") {
		return nil, errors.New("不支持此学习库格式，请检查客户端版本")
	}
	if _, ok := d["settings"].(map[string]any); !ok {
		return nil, errors.New("缺少学习设置")
	}
	for _, k := range tables {
		if k == "readerFolders" && d[k] == nil {
			d[k] = []any{}
		}
		rows, ok := d[k].([]any)
		if !ok {
			return nil, fmt.Errorf("学习库缺少 %s 列表", k)
		}
		seen := make(map[string]bool, len(rows))
		for _, row := range rows {
			r, _ := row.(map[string]any)
			id, _ := r["id"].(string)
			if strings.TrimSpace(id) == "" || seen[id] {
				return nil, fmt.Errorf("%s 存在缺失或重复的 ID", k)
			}
			seen[id] = true
			if !validRow(k, r) {
				return nil, fmt.Errorf("%s 记录格式无效", k)
			}
		}
	}
	if !validTree(d["decks"].([]any)) {
		return nil, errors.New("牌组存在循环引用或上级牌组不存在")
	}
	return d, nil
}

func (d database) empty() bool {
	for _, k := range tables {
		if len(d[k].([]any)) > 0 {
			return false
		}
	}
	return true
}

// Project whitelists learning state. Update mirrors, layout, credentials and
// any backup-only fields stay on this machine.
func Project(raw []byte) (json.RawMessage, bool, error) {
	d, err := parse(raw)
	if err != nil {
		return nil, false, err
	}
	settings := map[string]any{}
	for _, k := range studySettings {
		if v, ok := d["settings"].(map[string]any)[k]; ok {
			settings[k] = v
		}
	}
	out := database{"schemaVersion": 1, "settings": settings}
	for _, k := range tables {
		out[k] = d[k]
	}
	if v, ok := d["lastPostponeSnapshot"]; ok {
		out["lastPostponeSnapshot"] = v
	}
	encoded, err := json.Marshal(out)
	if len(encoded) > MaxDatabaseBytes {
		return nil, false, errors.New("学习库 JSON 超过 64 MiB，无法上传。可从历史版本恢复")
	}
	return encoded, d.empty(), err
}

// WithPreferences keeps device-only preferences on restore, even when the
// remote peer sends additional fields.
func WithPreferences(remote, local []byte) ([]byte, error) {
	d, err := parse(remote)
	if err != nil {
		return nil, err
	}
	// Local pretty-printed JSON may be larger than the wire limit. Only
	// decode local preferences here, so a smaller cloud version can recover it.
	var current struct {
		SchemaVersion int            `json:"schemaVersion"`
		Settings      map[string]any `json:"settings"`
	}
	if json.Unmarshal(local, &current) != nil || current.SchemaVersion != 1 || current.Settings == nil {
		return nil, errors.New("无法读取当前版本的本机偏好")
	}
	settings := current.Settings
	for _, k := range studySettings {
		if v, ok := d["settings"].(map[string]any)[k]; ok {
			settings[k] = v
		} else {
			delete(settings, k)
		}
	}
	d["settings"] = settings
	return json.Marshal(d)
}

// References scans decoded strings, including Markdown, covers, cards and PDF sources.
func References(raw []byte) ([]string, error) {
	var v any
	if err := json.Unmarshal(raw, &v); err != nil {
		return nil, err
	}
	ids := map[string]bool{}
	var walk func(any)
	walk = func(x any) {
		switch val := x.(type) {
		case string:
			for _, m := range mediaRef.FindAllStringSubmatch(val, -1) {
				ids[strings.ToLower(m[1])] = true
			}
		case []any:
			for _, e := range val {
				walk(e)
			}
		case map[string]any:
			for _, e := range val {
				walk(e)
			}
		}
	}
	walk(v)
	out := make([]string, 0, len(ids))
	for id := range ids {
		if !mediaID.MatchString(id) {
			return nil, errors.New("不支持的媒体文件类型")
		}
		out = append(out, id)
	}
	sort.Strings(out)
	return out, nil
}

func Validate(s Snapshot) error {
	if len(s.Database) > MaxDatabaseBytes {
		return errors.New("学习库 JSON 超过 64 MiB")
	}
	d, err := parse(s.Database)
	if err != nil {
		return err
	}
	for k := range d {
		if k != "schemaVersion" && k != "settings" && k != "lastPostponeSnapshot" && !slices.Contains(tables, k) {
			return fmt.Errorf("不支持的同步字段 %s", k)
		}
	}
	for k := range d["settings"].(map[string]any) {
		if !slices.Contains(studySettings, k) {
			return errors.New("不支持的同步设置")
		}
	}
	ids, err := References(s.Database)
	if err != nil {
		return err
	}
	if len(ids) != len(s.Media) {
		return errors.New("媒体清单与学习库不一致")
	}
	for i, a := range s.Media {
		if !ValidAsset(a) || a.ID != ids[i] {
			return errors.New("媒体清单无效或未按 ID 排序")
		}
	}
	return nil
}

// Digest normalizes object key order and whitespace. Arrays retain application order.
func Digest(s Snapshot) string {
	var d any
	dec := json.NewDecoder(bytes.NewReader(s.Database))
	dec.UseNumber()
	if err := dec.Decode(&d); err != nil {
		return ""
	}
	h := sha256.New()
	enc := json.NewEncoder(h)
	if enc.Encode(d) != nil || enc.Encode(append([]Asset{}, s.Media...)) != nil {
		return ""
	}
	return hex.EncodeToString(h.Sum(nil))
}

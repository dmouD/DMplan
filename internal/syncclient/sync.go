package syncclient

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"net/http"
	"strconv"

	"dmplan/internal/syncproto"
)

// Decide using the last acknowledged common ancestor, never either device's
// clock. A first pairing, a divergent history or clearing a library requires
// an explicit decision even when only one computer has ever connected.
func decide(p profile, h CloudVersion, localDigest string, empty bool) (phase string, automatic bool) {
	if h.Revision == 0 {
		if empty {
			return "empty", false
		}
		return "upload", false
	}
	if h.Digest == localDigest {
		return "synced", false
	}
	if p.Paused || p.Base.Revision == 0 || h.Revision < p.Base.Revision || (h.Revision == p.Base.Revision && h.Digest != p.Base.Digest) {
		if empty && p.Base.Revision == 0 && !p.Paused {
			return "download", false
		}
		return "conflict", false
	}
	if h.Digest == p.Base.Digest {
		if empty {
			return "conflict", false
		}
		return "upload", true
	}
	if p.Base.Digest == localDigest {
		return "download", true
	}
	return "conflict", false
}

func (r remote) head(ctx context.Context) (CloudVersion, error) {
	head := CloudVersion{Revision: -1}
	if err := r.json(ctx, "GET", "/head", nil, &head, nil); err != nil {
		return CloudVersion{}, err
	}
	if head.Revision < 0 || (head.Revision == 0 && head.Digest != "") || (head.Revision > 0 && len(head.Digest) != 64) {
		return CloudVersion{}, errors.New("无法确认云端版本，请检查服务端")
	}
	return head, nil
}

func (c *Client) Sync(ctx context.Context, req CloudSyncRequest) (CloudStatus, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	p, err := c.load()
	if err != nil {
		return CloudStatus{}, err
	}
	st := p.status()
	c.prepared = nil
	if !st.Enabled {
		return st, nil
	}
	switch req.Action {
	case "pause":
		p.Paused = true
		st.Phase = "conflict"
		if p.Base.Revision == 0 {
			st.Phase = "upload"
		}
		st.Message = "已暂停自动覆盖，请重新检查并选择要使用的版本"
		return st, c.save(p)
	case "check", "auto", "push", "pull", "restore":
	default:
		return st, errors.New("未知同步操作")
	}
	raw, err := c.store.ReadSyncSource()
	if err != nil {
		return st, err
	}
	r, err := p.remote()
	if err != nil {
		return st, err
	}
	head, err := r.head(ctx)
	if err != nil {
		return st, err
	}
	st.Remote = head
	if (req.Action == "push" || req.Action == "pull") && req.Revision != head.Revision {
		return st, errConflict
	}
	if req.Action == "restore" || req.Action == "pull" {
		return c.prepare(ctx, r, p, head, req.Revision, raw, req.Action)
	}
	db, empty, err := syncproto.Project([]byte(raw))
	if err != nil {
		return st, err
	}
	snap, err := c.build(db)
	if err != nil {
		if head.Revision > 0 && req.Action != "push" {
			st.Phase = "download"
			st.Message = err.Error() + "。可选择从完整云端版本恢复，当前本机库会先备份。"
			return st, nil
		}
		return st, err
	}
	digest := syncproto.Digest(snap)
	phase, auto := decide(p, head, digest, empty)
	st.Phase = phase
	if phase == "synced" {
		return c.synced(p, head)
	}
	if req.Action != "push" && !(auto && req.Action == "auto") {
		if p.Paused {
			st.Message = "本机已切换学习库，自动覆盖已暂停，请选择要保留的版本"
		} else if empty && phase == "conflict" {
			st.Message = "本机学习库为空，请确认要从云端恢复，还是将空库上传到云端"
		}
		return st, nil
	}
	if phase == "download" && req.Action != "push" {
		return c.prepare(ctx, r, p, head, head.Revision, raw, req.Action)
	}
	if empty && head.Revision == 0 {
		return st, nil
	}
	if err = c.sendMissing(ctx, r, snap.Media); err != nil {
		return st, err
	}
	if err = ctx.Err(); err != nil {
		return st, err
	}
	headers := make(http.Header)
	if head.Revision == 0 {
		headers.Set("If-None-Match", "*")
	} else {
		headers.Set("If-Match", fmt.Sprintf(`"rev-%d"`, head.Revision))
	}
	var committed CloudVersion
	if err = r.json(ctx, "PUT", "/head", snap, &committed, headers); err != nil {
		return st, err
	}
	if committed.Revision <= head.Revision || committed.Digest != digest {
		return st, errors.New("服务器未确认上传内容，请重新检查同步状态")
	}
	return c.synced(p, committed)
}

func (c *Client) prepare(ctx context.Context, r remote, p profile, head CloudVersion, revision int64, raw, action string) (CloudStatus, error) {
	st := p.status()
	st.Remote = head
	if revision <= 0 || revision > head.Revision {
		return st, errors.New("指定的云端版本不存在")
	}
	digest := head.Digest
	if revision != head.Revision {
		var versions []CloudVersion
		if err := r.json(ctx, "GET", "/versions", nil, &versions, nil); err != nil {
			return st, err
		}
		digest = ""
		for _, v := range versions {
			if v.Revision == revision {
				digest = v.Digest
				break
			}
		}
		if digest == "" {
			return st, errors.New("历史版本已不可用，请刷新列表")
		}
	}
	var snap syncproto.Snapshot
	if err := r.json(ctx, "GET", "/versions/"+strconv.FormatInt(revision, 10), nil, &snap, nil); err != nil {
		return st, err
	}
	if err := syncproto.Validate(snap); err != nil {
		return st, err
	}
	if syncproto.Digest(snap) != digest {
		return st, errors.New("云端内容与版本摘要不一致，已停止恢复")
	}
	if action == "auto" {
		_, empty, err := syncproto.Project(snap.Database)
		if err != nil {
			return st, err
		}
		if empty {
			st.Phase = "conflict"
			st.Message = "云端学习库已清空，请确认是否应用到本机"
			return st, nil
		}
	}
	next, err := syncproto.WithPreferences(snap.Database, []byte(raw))
	if err != nil {
		return st, err
	}
	if err = c.receive(ctx, r, snap.Media); err != nil {
		return st, err
	}
	// Another device may have published a newer version during a download.
	// Only an explicit historical restore may still apply the selected version.
	latest, err := r.head(ctx)
	if err != nil {
		return st, err
	}
	st.Remote = latest
	if latest.Revision != head.Revision || latest.Digest != head.Digest {
		if action != "restore" || latest.Revision <= head.Revision {
			return st, errConflict
		}
	}
	if err = ctx.Err(); err != nil {
		return st, err
	}
	st.Phase = "ready"
	st.Ticket = rand.Text()
	st.Database = string(next)
	c.prepared = &prepared{
		ticket: st.Ticket, original: raw, database: st.Database, media: snap.Media,
		profile: p, head: latest, digest: digest,
	}
	return st, nil
}

func (c *Client) Apply(ticket string) (CloudStatus, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	d := c.prepared
	if d == nil || d.ticket != ticket {
		return CloudStatus{}, errors.New("待应用版本已失效，请重新同步")
	}
	c.prepared = nil
	p, err := c.load()
	if err != nil {
		return CloudStatus{}, err
	}
	if p != d.profile {
		return p.status(), errors.New("同步配置已变化，请重新同步")
	}
	for _, a := range d.media {
		if existing, err := c.asset(a.ID); err != nil || existing != a {
			return p.status(), fmt.Errorf("本机附件已变化，请重新同步：%s", a.ID)
		}
	}
	// Pause before replacing the file. A crash between the two writes must
	// never authorize an old local library to overwrite a newer remote one.
	p.Paused = true
	if err = c.save(p); err != nil {
		return p.status(), err
	}
	if err = c.store.ApplySyncSource(d.original, d.database); err != nil {
		return p.status(), err
	}
	if d.digest == d.head.Digest {
		if st, err := c.synced(p, d.head); err == nil {
			return st, nil
		}
	}
	// Applying an older version is local only. Publishing it needs a second,
	// explicit decision and a new conditional write.
	st := p.status()
	st.Phase = "conflict"
	st.Remote = d.head
	st.Message = "已恢复到本机，云端当前版本未变。可选择上传本机版本或重新下载云端版本。"
	return st, nil
}

package syncclient

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"time"

	"dmplan/internal/store"
	"dmplan/internal/syncproto"
)

type fileDigest struct {
	asset    syncproto.Asset
	modified time.Time
}

func (c *Client) asset(id string) (syncproto.Asset, error) {
	if !store.IsValidMediaID(id) {
		return syncproto.Asset{}, errors.New("无效的附件 ID")
	}
	path := filepath.Join(c.store.MediaDir(), id)
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() || info.Size() > syncproto.MaxMediaBytes {
		return syncproto.Asset{}, fmt.Errorf("本机附件缺失或无效：%s", id)
	}
	if cached, ok := c.cache[id]; ok && info.ModTime().Equal(cached.modified) && cached.asset.Size == info.Size() {
		return cached.asset, nil
	}
	file, err := os.Open(path)
	if err != nil {
		return syncproto.Asset{}, err
	}
	defer file.Close()
	hash := sha256.New()
	n, err := io.Copy(hash, io.LimitReader(file, syncproto.MaxMediaBytes+1))
	a := syncproto.Asset{ID: id, SHA256: hex.EncodeToString(hash.Sum(nil)), Size: n}
	if err != nil || n != info.Size() || !syncproto.ValidAsset(a) {
		return syncproto.Asset{}, fmt.Errorf("本机附件校验失败：%s", id)
	}
	c.cache[id] = fileDigest{a, info.ModTime()}
	return a, nil
}

func (c *Client) build(db []byte) (syncproto.Snapshot, error) {
	ids, err := syncproto.References(db)
	if err != nil {
		return syncproto.Snapshot{}, err
	}
	s := syncproto.Snapshot{Database: db, Media: make([]syncproto.Asset, 0, len(ids))}
	for _, id := range ids {
		a, err := c.asset(id)
		if err != nil {
			return s, err
		}
		s.Media = append(s.Media, a)
	}
	return s, nil
}

func (c *Client) sendMissing(ctx context.Context, r remote, media []syncproto.Asset) error {
	if len(media) == 0 {
		return nil
	}
	var missing []syncproto.Asset
	if err := r.json(ctx, "POST", "/media/missing", media, &missing, nil); err != nil {
		return err
	}
	// A remote peer must never get to request arbitrary local files.
	allowed := make(map[string]syncproto.Asset, len(media))
	for _, a := range media {
		allowed[a.ID] = a
	}
	for _, a := range missing {
		if local, ok := allowed[a.ID]; !ok || local != a {
			return errors.New("服务器请求了学习库之外的附件")
		}
		delete(allowed, a.ID)
		if err := c.upload(ctx, r, a); err != nil {
			return err
		}
	}
	return nil
}

func (c *Client) upload(ctx context.Context, r remote, a syncproto.Asset) error {
	path := "/media/" + a.SHA256
	probe, cancel := context.WithTimeout(ctx, 30*time.Second)
	resp, err := r.request(probe, "HEAD", path, nil, nil)
	if err != nil {
		cancel()
		return err
	}
	resp.Body.Close()
	cancel()
	offset, err := strconv.ParseInt(resp.Header.Get("Upload-Offset"), 10, 64)
	if err != nil || offset < 0 || offset > a.Size {
		return errors.New("服务器返回了无效的续传位置")
	}
	file, err := os.Open(filepath.Join(c.store.MediaDir(), a.ID))
	if err != nil {
		return err
	}
	defer file.Close()
	for offset < a.Size {
		n := min(int64(syncproto.ChunkSize), a.Size-offset)
		chunk := io.NewSectionReader(file, offset, n)
		target := fmt.Sprintf("%s?offset=%d&size=%d", path, offset, a.Size)
		resp, err := r.request(ctx, "PUT", target, chunk, http.Header{"Content-Type": {"application/octet-stream"}})
		if err != nil {
			return err
		}
		resp.Body.Close()
		offset += n
	}
	return nil
}

func (c *Client) receive(ctx context.Context, r remote, media []syncproto.Asset) error {
	for _, a := range media {
		if existing, err := c.asset(a.ID); err == nil && existing == a {
			continue
		}
		if err := c.download(ctx, r, a); err != nil {
			return fmt.Errorf("下载附件 %s 失败：%w", a.ID, err)
		}
	}
	return nil
}

// Keep incomplete data separate from the visible library. A server that
// ignores Range can still be used, by restarting the download from byte zero.
func (c *Client) download(ctx context.Context, r remote, a syncproto.Asset) error {
	if !syncproto.ValidAsset(a) {
		return errors.New("无效的媒体文件清单")
	}
	dir := c.store.MediaDir()
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	path := filepath.Join(dir, ".sync-"+a.SHA256+".part")
	f, err := os.OpenFile(path, os.O_RDWR|os.O_CREATE, 0600)
	if err != nil {
		return err
	}
	defer f.Close()
	offset, err := f.Seek(0, io.SeekEnd)
	if err != nil {
		return err
	}
	if offset > a.Size {
		offset = 0
	}
	if offset < a.Size {
		headers := make(http.Header)
		if offset > 0 {
			headers.Set("Range", fmt.Sprintf("bytes=%d-", offset))
		}
		resp, err := r.request(ctx, "GET", "/media/"+a.SHA256, nil, headers)
		if err != nil {
			return err
		}
		defer resp.Body.Close()
		if resp.StatusCode == http.StatusOK {
			offset = 0
			if err = f.Truncate(0); err != nil {
				return err
			}
			if _, err = f.Seek(0, io.SeekStart); err != nil {
				return err
			}
		} else if resp.StatusCode != http.StatusPartialContent || resp.Header.Get("Content-Range") != fmt.Sprintf("bytes %d-%d/%d", offset, a.Size-1, a.Size) {
			return errors.New("服务器返回了无效的下载范围")
		}
		n, err := io.Copy(f, io.LimitReader(resp.Body, a.Size-offset+1))
		if err != nil || n != a.Size-offset {
			return errors.New("附件未传完，将在下次同步时续传")
		}
	}
	if _, err = f.Seek(0, io.SeekStart); err != nil {
		return err
	}
	hash := sha256.New()
	if _, err = io.Copy(hash, f); err != nil {
		return err
	}
	if hex.EncodeToString(hash.Sum(nil)) != a.SHA256 {
		_ = f.Close()
		_ = os.Remove(path)
		return errors.New("附件摘要与清单不符")
	}
	if err = f.Sync(); err != nil {
		return err
	}
	info, err := f.Stat()
	if err != nil {
		return err
	}
	if err = f.Close(); err != nil {
		return err
	}
	if err = os.Rename(path, filepath.Join(dir, a.ID)); err != nil {
		return err
	}
	// Apply checks the whole manifest again. Reuse this verified digest while
	// the local file is unchanged, especially for large PDFs.
	c.cache[a.ID] = fileDigest{a, info.ModTime()}
	return nil
}

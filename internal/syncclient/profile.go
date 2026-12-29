package syncclient

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"dmplan/internal/store"
	"dmplan/internal/syncproto"

	"github.com/zalando/go-keyring"
)

const service = "DMplan-sync-v1"

// Only the synchronization baseline and connection metadata live next to the
// local database. Every network operation resolves its own scoped OS secret.
type profile struct {
	Provider string       `json:"provider"`
	URL      string       `json:"url"`
	Device   string       `json:"device"`
	DeviceID string       `json:"deviceId"`
	SpaceID  string       `json:"spaceId"`
	Base     CloudVersion `json:"base"`
	LastSync string       `json:"lastSync"`
	Paused   bool         `json:"paused"`
}

func (p profile) account() string {
	return fmt.Sprintf("%x", sha256.Sum256([]byte(p.Provider+"\x00"+p.URL+"\x00"+p.SpaceID+"\x00"+p.DeviceID)))
}

func (p profile) status() CloudStatus {
	if p.URL == "" {
		return CloudStatus{Phase: "offline"}
	}
	return CloudStatus{Enabled: true, Phase: "connected", Provider: p.Provider, URL: p.URL, Device: p.Device, LastSync: p.LastSync, Revision: p.Base.Revision, Remote: p.Base}
}

func (p profile) remote() (remote, error) {
	if p.URL == "" {
		return remote{}, errors.New("请先连接自建服务器")
	}
	prov, err := resolveProvider(p.Provider)
	if err != nil {
		return remote{}, err
	}
	addr, err := prov.endpoint(p.URL)
	if err != nil || addr != p.URL {
		return remote{}, errors.New("连接配置无效，请重新配对")
	}
	token, err := keyring.Get(service, p.account())
	if err != nil || token == "" {
		return remote{}, errors.New("无法读取设备凭据，请解锁系统密钥环或重新配对")
	}
	return newRemote(addr, token), nil
}

type prepared struct {
	ticket   string
	original string
	database string
	media    []syncproto.Asset
	profile  profile
	head     CloudVersion
	digest   string
}

type Client struct {
	mu       sync.Mutex
	store    *store.Store
	prepared *prepared
	cache    map[string]fileDigest
}

func New(s *store.Store) *Client {
	return &Client{store: s, cache: make(map[string]fileDigest)}
}

func (c *Client) path() string { return filepath.Join(c.store.BaseDir(), "sync-profile.json") }

func (c *Client) load() (profile, error) {
	var p profile
	b, err := os.ReadFile(c.path())
	if errors.Is(err, os.ErrNotExist) {
		return p, nil
	}
	if err != nil || json.Unmarshal(b, &p) != nil || p.URL == "" || p.DeviceID == "" || p.SpaceID == "" {
		return profile{}, errors.New("本机同步配置读取失败，请检查 sync-profile.json")
	}
	return p, nil
}

func (c *Client) save(p profile) error {
	data, err := json.Marshal(p)
	if err != nil {
		return err
	}
	if err = os.MkdirAll(c.store.BaseDir(), 0700); err != nil {
		return err
	}
	f, err := os.CreateTemp(c.store.BaseDir(), ".sync-profile-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if _, err = f.Write(data); err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(f.Name(), c.path())
}

func (c *Client) Status() (CloudStatus, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	p, err := c.load()
	return p.status(), err
}

// PauseAfterRecovery is local-only. Persist the guard before the WebView
// can save an older fallback or initialize an empty primary.
func (c *Client) PauseAfterRecovery() error {
	c.mu.Lock()
	defer c.mu.Unlock()
	p, err := c.load()
	if err != nil || p.URL == "" || p.Paused {
		// An unreadable profile cannot authorize any transfer.
		return nil
	}
	c.prepared = nil
	p.Paused = true
	return c.save(p)
}

func (c *Client) Connect(ctx context.Context, req CloudConnectRequest) (CloudStatus, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	current, err := c.load()
	if err != nil {
		return CloudStatus{}, err
	}
	if current.URL != "" {
		return current.status(), errors.New("请先停用当前同步连接，再连接新服务器")
	}
	prov, err := resolveProvider(req.Provider)
	if err != nil {
		return CloudStatus{}, err
	}
	addr, err := prov.endpoint(req.URL)
	if err != nil {
		return CloudStatus{}, err
	}
	req.Name = strings.TrimSpace(req.Name)
	req.Code = strings.TrimSpace(req.Code)
	session, err := prov.authorize(ctx, newRemote(addr, ""), req)
	if err != nil {
		return CloudStatus{}, err
	}
	p := profile{Provider: req.Provider, URL: addr, Device: req.Name, DeviceID: session.DeviceID, SpaceID: session.SpaceID}
	if err = keyring.Set(service, p.account(), session.Token); err != nil {
		return CloudStatus{}, errors.New("无法保存设备凭据。请解锁系统凭据库（Linux 需 Secret Service），撤销本次设备并重新生成配对码")
	}
	if err = c.save(p); err != nil {
		_ = keyring.Delete(service, p.account())
		return CloudStatus{}, err
	}
	return p.status(), nil
}

func (c *Client) Disconnect() (CloudStatus, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	p, err := c.load()
	if err != nil {
		return CloudStatus{}, err
	}
	c.prepared = nil
	s := CloudStatus{Phase: "offline"}
	if p.URL == "" {
		return s, nil
	}
	if err = os.Remove(c.path()); err != nil {
		return CloudStatus{}, err
	}
	if err = keyring.Delete(service, p.account()); err != nil && !errors.Is(err, keyring.ErrNotFound) {
		s.Message = "已停用同步，系统凭据未删除，请在服务器撤销该设备"
	}
	return s, nil
}

func (c *Client) History(ctx context.Context) ([]CloudVersion, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	p, err := c.load()
	if err != nil {
		return nil, err
	}
	r, err := p.remote()
	if err != nil {
		return nil, err
	}
	var versions []CloudVersion
	err = r.json(ctx, "GET", "/versions", nil, &versions, nil)
	if versions == nil {
		versions = []CloudVersion{}
	}
	return versions, err
}

func (c *Client) synced(p profile, h CloudVersion) (CloudStatus, error) {
	p.Base = h
	p.Paused = false
	p.LastSync = time.Now().UTC().Format(time.RFC3339)
	if err := c.save(p); err != nil {
		return CloudStatus{}, err
	}
	status := p.status()
	status.Phase = "synced"
	return status, nil
}

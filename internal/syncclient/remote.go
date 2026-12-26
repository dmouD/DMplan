package syncclient

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"

	"dmplan/internal/syncproto"
)

// An official account provider can implement the same discovery and login
// boundary later. Never accept an arbitrary URL for another provider's login.
type provider interface {
	endpoint(string) (string, error)
	authorize(context.Context, remote, CloudConnectRequest) (syncproto.Session, error)
}

type selfHosted struct{}

func resolveProvider(id string) (provider, error) {
	switch id {
	case "self-hosted":
		return selfHosted{}, nil
	case "official":
		return nil, errors.New("官方云服务尚未开放")
	default:
		return nil, errors.New("不支持的云服务类型")
	}
}

func (selfHosted) endpoint(raw string) (string, error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Hostname() == "" || u.User != nil || (u.Path != "" && u.Path != "/") || u.RawPath != "" || u.ForceQuery || u.RawQuery != "" || u.Fragment != "" {
		return "", errors.New("请输入服务器根地址，例如 https://sync.example.com")
	}
	ip := net.ParseIP(u.Hostname())
	if u.Scheme != "https" && !(u.Scheme == "http" && (ip.IsLoopback() || strings.EqualFold(u.Hostname(), "localhost"))) {
		return "", errors.New("请使用 HTTPS，仅本机测试允许 HTTP")
	}
	return u.Scheme + "://" + u.Host, nil
}

func (selfHosted) authorize(ctx context.Context, r remote, req CloudConnectRequest) (syncproto.Session, error) {
	var session syncproto.Session
	if req.Code == "" || len(req.Code) > 256 || req.Name == "" || len(req.Name) > 128 {
		return session, errors.New("请填写有效配对码和设备名称（不超过 128 字节）")
	}
	var h syncproto.Health
	if err := r.json(ctx, "GET", "/health", nil, &h, nil); err != nil {
		return session, err
	}
	if h.Protocol != syncproto.Protocol {
		return session, errors.New("同步协议版本不匹配，请检查客户端和服务端版本")
	}
	if err := r.json(ctx, "POST", "/pair", syncproto.PairRequest{Code: req.Code, Name: req.Name}, &session, nil); err != nil {
		return session, err
	}
	if session.DeviceID == "" || session.SpaceID == "" || session.Token == "" || len(session.Token) > 1024 || strings.ContainsAny(session.Token, "\r\n") {
		return session, errors.New("服务器返回的设备凭据无效")
	}
	return session, nil
}

var errConflict = errors.New("云端已有新版本，请重新同步后再选择")

type remote struct {
	client     *http.Client
	url, token string
}

func newRemote(url, token string) remote {
	return remote{
		client: &http.Client{
			Timeout:       15 * time.Minute,
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		},
		url: url, token: token,
	}
}

// Never follow redirects with credentials or surface untrusted response bodies in the UI.
func (r remote) request(ctx context.Context, method, path string, body io.Reader, headers http.Header) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, method, r.url+"/v1"+path, body)
	if err != nil {
		return nil, errors.New("服务器地址无效")
	}
	for k, v := range headers {
		req.Header[k] = v
	}
	if r.token != "" {
		req.Header.Set("Authorization", "Bearer "+r.token)
	}
	resp, err := r.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("连接同步服务失败，请检查网络和证书：%w", err)
	}
	if resp.StatusCode >= 200 && resp.StatusCode < 300 {
		return resp, nil
	}
	resp.Body.Close()
	switch resp.StatusCode {
	case 401, 403:
		if path == "/pair" {
			return nil, errors.New("配对码无效、已使用或已过期，请重新生成")
		}
		return nil, errors.New("设备授权已失效，请停用后重新配对")
	case 409, 412:
		return nil, errConflict
	case 413:
		return nil, errors.New("请求超过大小限制，请检查反向代理和同步服务配置")
	case 429:
		return nil, errors.New("请求过于频繁，请稍后再试")
	case 507:
		return nil, errors.New("服务器空间不足，请联系管理员")
	default:
		return nil, fmt.Errorf("同步请求失败（HTTP %d），请检查服务器地址和服务配置", resp.StatusCode)
	}
}

func (r remote) json(ctx context.Context, method, path string, body, result any, headers http.Header) error {
	var reader io.Reader
	if headers == nil {
		headers = make(http.Header)
	}
	if body != nil {
		data, err := json.Marshal(body)
		if err != nil {
			return err
		}
		if len(data) > syncproto.MaxSnapshotBytes {
			return errors.New("快照超过 72 MiB 限制")
		}
		reader = bytes.NewReader(data)
		headers.Set("Content-Type", "application/json")
	}
	limit := int64(8 << 20)
	timeout := 30 * time.Second
	if strings.HasPrefix(path, "/versions/") || (path == "/head" && method == "PUT") {
		limit = syncproto.MaxSnapshotBytes
		timeout = 5 * time.Minute
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	resp, err := r.request(ctx, method, path, reader, headers)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil || int64(len(data)) > limit || json.Unmarshal(data, result) != nil {
		return errors.New("服务器响应不完整或格式不兼容，未确认同步")
	}
	return nil
}

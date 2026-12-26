# 自建 DMplan 同步服务器

本指南写给服务器管理员。**一套服务对应一个私人学习库**。所有配对成功的设备都能读取和修改这个库。给第二台电脑生成新码即可，给其他人提供独立空间则应另建服务、独立数据目录和域名。桌面端默认仅保存在本机，安装服务不会自动上传学习数据。

| 你现在的情况 | 从这里开始 |
| --- | --- |
| 已拿到服务器地址和配对码 | 直接看[客户端接入指南](./client.md) |
| 想先在 Windows 上试一试 | [本机试用](#本机试用) |
| 有一台 Linux 服务器，可使用 Docker | 准备源码 → 方式 A → HTTPS → 配对 |
| 不想装 Docker，服务器使用 systemd | 准备源码 → 方式 B → HTTPS → 配对 |
| 已经在使用，需要迁移或修复 | [备份与恢复](#备份与恢复)或[常见问题](#常见问题) |

## 本机试用

先准备带有 `cmd/dmplan-sync` 的源码，以及 [Go](https://go.dev/doc/install) 1.27.4 或更高版本。请用独立的系统测试用户或虚拟机试同步，避免把日常学习库上传到测试服务。服务器的测试目录与桌面端的数据目录必须分开。

在 Windows PowerShell 中打开仓库根目录，运行下面的命令。最后一条会占用当前窗口。

```powershell
go version
go build -trimpath -o "$env:TEMP\dmplan-sync.exe" ./cmd/dmplan-sync
& "$env:TEMP\dmplan-sync.exe" serve -data "$env:LOCALAPPDATA\DMplanSync-Test" -listen 127.0.0.1:8787
```

另开一个 PowerShell 窗口，保持同一个 Windows 用户。

```powershell
Invoke-RestMethod http://127.0.0.1:8787/v1/health
& "$env:TEMP\dmplan-sync.exe" pair -data "$env:LOCALAPPDATA\DMplanSync-Test"
```

看到协议版本 `1` 和一行配对码后，在**同一台电脑**的 DMplan 桌面端填入 `http://127.0.0.1:8787` 和该码，按[客户端指南](./client.md)验证。首个窗口按 Ctrl+C 即可停服，重启时沿用原目录。这个地址只指向客户端所在电脑，另一台电脑无法用它连接测试机。

## 准备 Linux 服务器和源码

以下示例使用 Ubuntu、带 sudo 权限的 SSH 账号、宿主机上的 HTTPS 反向代理。请把 `sync.example.com`、`alice`、`203.0.113.10` 换成自己的域名、SSH 用户名和服务器 IP。

1. 在域名管理页面添加一条 A 记录，让 `sync.example.com` 指向云服务器的公网 IPv4。若也配置了 AAAA，确认 IPv6 同样可达。
2. 在云安全组和服务器防火墙中将网站入口的 TCP 80、443 指向反向代理。SSH 只允许自己的管理来源。**无需也不应把 8787 开放给公网**。已有网站可共用入口，另加一个子域名。
3. 预留持久化磁盘空间。服务端把学习库、图片、PDF、上传临时文件和多份历史版本写进 `/var/lib/dmplan-sync`。这里不能设成网站静态文件目录。服务器管理员有权读取其中的资料，请选择自己信任的服务器。HTTPS 只保护传输过程。
4. 确认服务器系统时间准确，以免影响一次性配对码和证书。了解磁盘和端口占用。

```bash
date -u
df -h /var/lib
sudo ss -ltnp | grep -E ':(80|443|8787) ' || true
```

如果云服务器上已经有本版源码，进入仓库根目录即可。若新功能只在开发电脑上，可从 Windows 仓库根目录只打包服务端所需源码和模板，无需上传桌面安装包、学习资料、签名密钥或整个 Git 目录。打包前检查这几个源码目录里没有放个人文件。

```powershell
tar.exe -czf "$env:TEMP\dmplan-sync-src.tar.gz" go.mod go.sum cmd/dmplan-sync internal/syncproto internal/syncserver deploy
scp "$env:TEMP\dmplan-sync-src.tar.gz" alice@203.0.113.10:~/dmplan-sync-src.tar.gz
ssh alice@203.0.113.10
```

第一次连接应核对 SSH 主机指纹。然后在服务器的 Bash 中解压到一个新目录。

```bash
mkdir "$HOME/dmplan-src" && tar -xzf "$HOME/dmplan-sync-src.tar.gz" -C "$HOME/dmplan-src"
cd "$HOME/dmplan-src"
ls go.mod cmd/dmplan-sync deploy/compose.yaml
```

下文的 Compose、Go 和模板安装命令都从源码根目录运行。**方式 A 和 B 只选一种**，同一个数据目录只运行一个服务进程。

## 方式 A · Docker Compose

示例使用常规 Linux Docker Engine 28 或更新版本及 Compose 插件。没有安装时，按 [Ubuntu 安装指南](https://docs.docker.com/engine/install/ubuntu/)配置官方软件源并安装 Docker Engine、Buildx 和 Compose 插件。旧版 Docker 的本机端口映射有额外网络限制，参考 [Docker 端口发布说明](https://docs.docker.com/engine/network/port-publishing/)。

```bash
sudo docker version
sudo docker compose version
getent passwd 10001 || true
sudo ls -ld /var/lib/dmplan-sync
```

新服务器上最后一行通常显示目录不存在。容器以 UID/GID `10001:10001` 运行。如果这个 UID 已分给其他用户，建议改用方式 B，避免其他账号访问数据。若已有同名目录，先确认它的来源和备份状态。下面的创建命令仅用于首次部署。

```bash
sudo install -d -o 10001 -g 10001 -m 0700 /var/lib/dmplan-sync
sudo docker compose -f deploy/compose.yaml config
sudo docker compose -f deploy/compose.yaml up -d --build
sudo docker compose -f deploy/compose.yaml ps
sudo docker compose -f deploy/compose.yaml logs --tail 50 sync
curl -fsS http://127.0.0.1:8787/v1/health
```

看到包含 `"protocol":1` 的 JSON 后，继续配置 HTTPS。首次构建需要拉取 Go 基础镜像，无需在宿主机安装 Go 或 Node.js。

- [部署配置](../../deploy/compose.yaml)只绑定宿主机的 `127.0.0.1:8787`，将宿主目录 `/var/lib/dmplan-sync` 挂载为容器的 `/data`。容器重建时重新挂载这个目录即可。
- [Dockerfile](../../deploy/Dockerfile)使用多阶段构建，最终镜像只有服务程序。命令一律通过 `exec sync /dmplan-sync ...` 调用，容器内没有 shell。构建时保留旁边的 [Dockerfile.dockerignore](../../deploy/Dockerfile.dockerignore)，它限制发给构建器的文件范围。[Docker 构建上下文说明](https://docs.docker.com/build/concepts/context/#dockerignore-files)

## 方式 B · Go 二进制和 systemd

在服务器安装 [Go](https://go.dev/doc/install) 1.27.4 或更新版本，使用专用系统账号运行。首次部署前确认没有其他同名用户或服务使用该目录。

```bash
go version
CGO_ENABLED=0 go build -trimpath -o ./dmplan-sync ./cmd/dmplan-sync
sudo useradd --system --user-group --no-create-home --home-dir /var/lib/dmplan-sync --shell /usr/sbin/nologin dmplan-sync
sudo install -m 0755 ./dmplan-sync /usr/local/bin/dmplan-sync
sudo install -m 0644 deploy/dmplan-sync.service /etc/systemd/system/dmplan-sync.service
sudo systemctl daemon-reload
sudo systemctl enable --now dmplan-sync
sudo systemctl status dmplan-sync --no-pager
curl -fsS http://127.0.0.1:8787/v1/health
```

[服务单元](../../deploy/dmplan-sync.service)通过 `StateDirectory` 创建并管理 `/var/lib/dmplan-sync`，权限为 `0700`。首次启动后看到 `active (running)` 且接口返回协议版本 `1` 即可继续。启动失败可执行 `sudo journalctl -u dmplan-sync -n 50 --no-pager`。[systemd 目录权限说明](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html#StateDirectory=)

## 配置 HTTPS

桌面端连接公网服务器要使用 HTTPS。请选择一个专用域名的根地址，例如 `https://sync.example.com`。不要在客户端填 `/v1` 或 `/dmplan` 等路径。下面两种代理只选一种，均假设代理直接运行在宿主机上。

### 新服务器使用 Caddy

根据 [Caddy 官方安装说明](https://caddyserver.com/docs/install)安装适用的系统软件包。执行 `sudoedit /etc/caddy/Caddyfile`，将[示例站点](../../deploy/Caddyfile.example)添加到配置，并替换域名。保留原有站点，避免定义两条相同域名的配置。

```caddyfile
sync.example.com {
    reverse_proxy 127.0.0.1:8787
}
```

```bash
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl enable --now caddy
sudo systemctl reload caddy
sudo journalctl -u caddy -n 30 --no-pager
```

正常情况下，域名解析和端口准备好后，Caddy 会申请并续期证书。若已有 Nginx 或面板占用 80、443，请沿用现有入口。[Caddy 自动 HTTPS 条件](https://caddyserver.com/docs/automatic-https#activation)

### 已有 Nginx 或服务器管理面板

新建 `sync.example.com` 站点，为其申请有效证书并启用 HTTPS。面板中将反向代理目标设为 `http://127.0.0.1:8787`，保留完整路径，关闭该站点的响应缓存。手动配置时将下列片段放进这个站点现有的 HTTPS `server` 块，替换该站点原有的 `location /`，不要重复添加。

```nginx
client_max_body_size 80m;
location / {
    proxy_pass http://127.0.0.1:8787;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_cache off;
    proxy_request_buffering off;
    proxy_buffering off;
    proxy_read_timeout 300s;
    proxy_send_timeout 300s;
}
```

使用系统安装的 Nginx 时运行 `sudo nginx -t && sudo systemctl reload nginx`，面板管理的配置则在面板中保存、检查并重载。不要去掉 `Authorization`、`If-Match` 等请求头，也不要将请求正文、配对码或身份凭据记入日志。Nginx 的默认请求体大小限制可能拦截较大的学习库或上传分块。[请求体大小](https://nginx.org/en/docs/http/ngx_http_core_module.html#client_max_body_size)和[路径转发规则](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_pass)

> 如果面板的反向代理本身运行在容器中，`127.0.0.1` 指向代理容器自身。可让两个容器加入同一个专用 Docker 网络，改用服务名 `http://sync:8787`。不要通过向公网开放 8787 来解决此问题。

### 从另一台电脑验证

在你平时用的电脑上打开 `https://sync.example.com/v1/health`。应直接返回协议版本 `1`，无证书告警、重定向或其他网站的 HTML。还可在 PowerShell 用下面的命令检查未配对请求是否被拒绝，预期分别是 HTTP 200 和 401。若第二条直接显示学习库信息，请先检查代理缓存和访问控制。

```powershell
curl.exe -i https://sync.example.com/v1/health
curl.exe -i https://sync.example.com/v1/head
```

## 配对与撤销设备

以下两组按部署方式选择。每次添加一台设备时执行一次 `pair`。配对码只可使用一次，有效期为 10 分钟。**拿到该码的人能访问整个学习库**，不要把配对码放到公开的截图、工单或脚本中。所有管理命令的 `-data` 必须指向正在运行的服务目录。若省略该参数，程序会使用当前工作目录下的 `./dmplan-sync-data`，导致配对码和服务器不匹配。

**Docker Compose**

```bash
sudo docker compose -f deploy/compose.yaml exec sync /dmplan-sync pair -data /data
```

**systemd**

```bash
sudo -u dmplan-sync /usr/local/bin/dmplan-sync pair -data /var/lib/dmplan-sync
```

在 DMplan 桌面端进入「数据与设置 → 云同步 → 连接自建服务器」，填入 `https://sync.example.com`、本次配对码和易识别的设备名，点「配对设备」。按[客户端接入指南](./client.md)确认首次传输方向。等第一台显示同步成功，再给第二台生成新码。建议先用一张测试卡片和一份带图笔记验证两台设备的内容，测试期间避免同时修改。

设备丢失、配对码被他人使用或准备转让电脑时，先运行第一条命令查看设备列表。确认设备名称、授权时间和 ID，再将第二条里的 `DEVICE_ID` 换成该设备的完整 ID。吊销后，该设备后续请求将失去授权，已经下载的本地副本会保留。

```bash
# Docker Compose
sudo docker compose -f deploy/compose.yaml exec sync /dmplan-sync devices -data /data
sudo docker compose -f deploy/compose.yaml exec sync /dmplan-sync revoke -data /data -id DEVICE_ID
```

```bash
# systemd
sudo -u dmplan-sync /usr/local/bin/dmplan-sync devices -data /var/lib/dmplan-sync
sudo -u dmplan-sync /usr/local/bin/dmplan-sync revoke -data /var/lib/dmplan-sync -id DEVICE_ID
```

## 备份与恢复

日常误删优先在客户端查看历史版本。服务器每次新增版本后，保留最近 50 版和近 30 个 UTC 自然日内每天的最后一版，重叠版本只存一份。附件和未传完的文件会继续占用磁盘，当前没有总配额和自动附件清理。定期用 `sudo du -sh /var/lib/dmplan-sync` 和 `df -h /var/lib` 检查空间，为新文件和备份预留余量，避免手动删除历史仍引用的附件。

| 服务端目录 | 用途 |
| --- | --- |
| `space-id` | 当前私人空间的稳定标识，迁移时保留 |
| `versions/` | 按版本分目录的元数据和压缩学习库 |
| `media/`、`uploads/` | 图片和 PDF 原文件、尚未传完的文件 |
| `devices/`、`pairings/` | 授权设备记录、尚未使用的配对码记录 |

### 停机备份

同步会传播删除操作，服务器损坏也可能影响全部历史。请定期备份到另一块磁盘或独立存储，并在升级前额外执行一次。备份含私人学习数据，应限制访问并加密存放。下面用短暂停服确保索引和文件对应。先等待设备完成上传并退出桌面端，在源码根目录按部署方式二选一停服。

- 方式 A 停服命令为 `sudo docker compose -f deploy/compose.yaml stop sync`。
- 方式 B 停服命令为 `sudo systemctl stop dmplan-sync`。

确认已停止后在同一个 Bash 窗口执行。压缩包保存在数据目录外。

```bash
sudo install -d -m 0700 /var/backups/dmplan-sync
BACKUP="/var/backups/dmplan-sync/$(date -u +%Y%m%dT%H%M%SZ).tar.gz"
sudo tar -czf "$BACKUP" -C /var/lib/dmplan-sync . &&
  sudo tar -tzf "$BACKUP" >/dev/null &&
  echo "备份已生成 $BACKUP"
```

检查是否输出备份路径。即使备份失败，也应及时重启服务、检查日志和磁盘空间并安排重试。按部署方式二选一启动，随后检查健康接口。

- 方式 A 启动命令为 `sudo docker compose -f deploy/compose.yaml start sync`。
- 方式 B 启动命令为 `sudo systemctl start dmplan-sync`。

```bash
curl -fsS http://127.0.0.1:8787/v1/health
```

请将压缩包安全地复制到另一处存储。只验证压缩包能打开还不够，建议在隔离的测试机上恢复一次，确认能同步卡片和打开附件。

### 整机恢复或迁移

先给当前目录做独立备份，再关闭所有客户端，停掉服务，并确认没有其他实例在写。新主机先按前文部署并确认健康接口可用，再停服。下面的命令假定当前的 `/var/lib/dmplan-sync` 是普通目录，若它本身是磁盘挂载点，请在新磁盘上恢复并切换挂载。

1. 指定自己的可信备份，先解压到空目录。示例主动跳过旧的设备和配对记录，以免重新授权曾被撤销的设备。恢复后所有电脑都要重新配对。

```bash
BACKUP=/var/backups/dmplan-sync/20261226T090000Z.tar.gz
STAGE=$(sudo mktemp -d /var/lib/dmplan-restore.XXXXXXXX)
sudo tar -xzf "$BACKUP" -C "$STAGE" --exclude='./devices' --exclude='./pairings' &&
  sudo test -s "$STAGE/space-id" &&
  sudo test -d "$STAGE/versions" &&
  sudo test -d "$STAGE/media" &&
  sudo test ! -e "$STAGE/devices" &&
  sudo test ! -e "$STAGE/pairings" &&
  echo "临时恢复目录已就绪 $STAGE"
```

2. 仅当看到「临时恢复目录已就绪」并核对路径正确后，在同一个 Bash 窗口设置所有者。下列命令二选一。

   - 方式 A 执行 `sudo chown -R 10001:10001 "${STAGE:?}"`。
   - 方式 B 执行 `sudo chown -R dmplan-sync:dmplan-sync "${STAGE:?}"`。

3. 保留旧目录，切换到已解压的副本。若任何一步失败，请停止操作，核对两个目录。切换失败时可在原路径不存在的情况下将旧目录移回原位。

```bash
OLD="/var/lib/dmplan-before-restore-$(date -u +%Y%m%dT%H%M%SZ)"
[[ "${STAGE:?}" == /var/lib/dmplan-restore.???????? ]] &&
  sudo test -s "$STAGE/space-id" &&
  sudo test ! -e "$OLD" &&
  sudo mv -T /var/lib/dmplan-sync "$OLD" &&
  sudo mv -T "${STAGE:?}" /var/lib/dmplan-sync &&
  echo "已保留原目录 $OLD"
```

4. 按上面的启动命令重启并检查健康接口。先让一台设备停用原连接，再用新码配对。核对历史版本、最近学习进度、大文件和笔记后，再接入其余设备。恢复的服务器可能比本机旧，先保护各机未上传的数据，再选择同步方向。

## 升级和停止使用

升级前先备份，保留旧版源码或镜像和旧配置。将新版源码放到新目录，在新版源码根目录按部署方式更新。

**Docker Compose** 使用相同的项目名和数据目录。先完成镜像构建，再重建服务。

```bash
sudo docker compose -f deploy/compose.yaml build --pull sync &&
  sudo docker compose -f deploy/compose.yaml up -d --no-build sync
```

**systemd** 先编译新文件。如果修改过本地服务单元，请先比较配置，保留本地修改。

```bash
CGO_ENABLED=0 go build -trimpath -o ./dmplan-sync ./cmd/dmplan-sync &&
  sudo systemctl stop dmplan-sync &&
  sudo install -m 0755 ./dmplan-sync /usr/local/bin/dmplan-sync &&
  sudo install -m 0644 deploy/dmplan-sync.service /etc/systemd/system/dmplan-sync.service &&
  sudo systemctl daemon-reload &&
  sudo systemctl start dmplan-sync
```

升级后从客户端重新检查 HTTPS、配对状态、最近版本和一个 PDF。若失败，停掉新版，使用旧版部署文件重新构建。若存储格式变化，请恢复升级前备份再启动旧版。

停用时先完成各设备的最后一次同步，然后在客户端停用同步。Docker 部署执行 `sudo docker compose -f deploy/compose.yaml down`，systemd 部署执行 `sudo systemctl disable --now dmplan-sync`。移除该域名的代理配置并检查重载结果。这些操作会保留数据目录和备份。

## 常见问题

| 现象 | 排查方法 |
| --- | --- |
| 启动时报目录不存在或 `permission denied` | 检查 `sudo ls -ldn /var/lib/dmplan-sync`。Docker 使用 UID 10001，systemd 使用专用用户。确认目录可写，不要放开所有人的读写权限。 |
| 本机检查通过，公网返回 502 | 检查域名、安全组、证书和代理目标。代理运行在容器时核对其网络，避免误用容器自己的回环地址。 |
| 健康接口正常，访问域名根目录返回 404 | 同步服务器没有网页管理台，使用 `/v1/health` 检查，在桌面端填写域名根地址。 |
| 配对码失效或 401 | 检查是否拿错数据目录、已用过或超过 10 分钟。已吊销的设备要重新配对。代理需保留授权请求头。 |
| 429 或暂时不能配对 | 整个服务每分钟最多尝试 30 次配对。暂停重试后再试，检查是否有外部流量占用配对入口。 |
| 409、412 或提示双方都改过 | 先确认所有附件已传完，在客户端重新检查版本并按提示处理冲突。不要手工修改服务器版本号。 |
| 上传报 413 或较大的 PDF 失败 | 依次检查入口、反向代理及服务端限制。单个附件最大 500 MiB，单块最大 4 MiB，学习库 JSON 最大 64 MiB，含清单的单次快照请求最大 72 MiB。 |
| 服务重启后显示全新空间 | 先停掉自动上传。核对 `-data`、挂载目录与 `space-id`。使用相对路径时，切换工作目录可能指向另一个库。 |
| 没有域名，想先验证云服务器 | 可在测试电脑运行 `ssh -N -L 127.0.0.1:8787:127.0.0.1:8787 alice@203.0.113.10`，保留终端，客户端填写 `http://127.0.0.1:8787`。确保本机 8787 未被占用，关闭 SSH 后隧道会断开。 |

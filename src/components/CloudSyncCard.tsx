import { useState } from 'react';
import {
  AlertTriangle, Cloud, CloudDownload, CloudUpload, History, KeyRound,
  LoaderCircle, Monitor, RefreshCw, Server,
} from 'lucide-react';
import type { CloudVersion } from '../mygo';
import type { DMplanDatabase } from '../types/models';
import type { CloudSyncController } from '../core/useCloudSync';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Field, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';

type Decision = { action: 'push' | 'pull' | 'restore' | 'disconnect'; revision: number };
const labels = {
  push: '上传本机', pull: '采用云端', restore: '恢复到本机', disconnect: '停用同步',
};
const phases: Record<string, string> = {
  connected: '已配对', synced: '已同步', empty: '两边均为空', ready: '有更新',
  upload: '待确认上传', download: '待确认下载', conflict: '需要选择版本', blocked: '同步暂停',
};

function localTime(value: string) {
  return new Date(value).toLocaleString('zh-CN', { hour12: false });
}

function versionLabel({ revision, device, createdAt }: CloudVersion) {
  return `第 ${revision} 版 · ${device} · ${localTime(createdAt)}`;
}

function PairForm({ cloud, onCancel }: { cloud: CloudSyncController; onCancel: () => void }) {
  const [url, setURL] = useState('');
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  return (
    <form className="space-y-4 rounded-xl border bg-subtle p-4" autoComplete="off"
      onSubmit={(event) => {
        event.preventDefault();
        if (cloud.busy || !url.trim() || !name.trim() || !code.trim()) return;
        void cloud.connect({ provider: 'self-hosted', url: url.trim(), code: code.trim(), name: name.trim() });
        setCode('');
      }}>
      <div className="grid gap-3 lg:grid-cols-[2fr_1fr_1fr]">
        <Field className="min-w-0 gap-2">
          <FieldLabel htmlFor="cloud-url">服务器地址</FieldLabel>
          <Input id="cloud-url" type="url" placeholder="https://sync.example.com" spellCheck={false}
            required value={url} disabled={cloud.busy} onChange={e => setURL(e.target.value)} />
        </Field>
        <Field className="min-w-0 gap-2">
          <FieldLabel htmlFor="cloud-device">设备名称</FieldLabel>
          <Input id="cloud-device" placeholder="我的笔记本" maxLength={32}
            required value={name} disabled={cloud.busy} onChange={e => setName(e.target.value)} />
        </Field>
        <Field className="min-w-0 gap-2">
          <FieldLabel htmlFor="cloud-code">一次性配对码</FieldLabel>
          <Input id="cloud-code" type="password" autoComplete="one-time-code" placeholder="由服务端生成"
            required value={code} disabled={cloud.busy} onChange={e => setCode(e.target.value)} />
        </Field>
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">
        配对后先比较两个学习库，确认后才传输内容。请使用可信的服务器，管理员可以读取你上传的笔记和文件。
      </p>
      <div className="flex gap-2">
        <Button type="submit" disabled={cloud.busy || !url.trim() || !name.trim() || !code.trim()}>
          <KeyRound />配对设备
        </Button>
        <Button type="button" variant="ghost" disabled={cloud.busy} onClick={onCancel}>取消</Button>
      </div>
    </form>
  );
}

export function CloudSyncCard({ cloud, db }: { cloud: CloudSyncController; db: DMplanDatabase }) {
  const [pairing, setPairing] = useState(false);
  const [decision, setDecision] = useState<Decision | null>(null);
  const { status, busy, error, enabled, canApply, loadWarning } = cloud;
  const remote = status?.remote;
  const phase = status?.phase ?? '';
  const upload = phase === 'upload' || phase === 'conflict';
  const download = phase === 'download' || phase === 'conflict';
  const needsChoice = upload || download;
  const stale = (decision?.action === 'push' || decision?.action === 'pull') &&
    (remote?.revision !== decision.revision || !!error || !needsChoice);
  const empty = !db.cards.length && !db.decks.length && !db.documents.length && !db.readerFolders?.length &&
    !db.reviewLogs.length && !db.tasks.length && !db.focusSessions.length;
  const badge = cloud.activity || (!enabled ? '仅本机' : error ? '同步未完成'
    : cloud.pending && (phase === 'synced' || phase === 'empty') ? '有更改待同步' : phases[phase] ?? '已连接');
  const description = decision && {
    push: empty ? '本机学习库为空。继续上传将以空白版本替换云端学习库，影响所有已配对的设备。' :
      `将本机全部学习记录、笔记和引用的附件上传到 ${status?.url}。` +
      (decision.revision ? `本机内容将取代云端第 ${decision.revision} 版，成为其他设备同步的新版本。` : ''),
    pull: `用云端第 ${decision.revision} 版替换本机的整个学习库。本机未同步的改动不会合并，旧数据会保存在本机 backups 文件夹中。`,
    restore: `用第 ${decision.revision} 版替换本机的整个学习库。当前数据将备份到本机 backups 文件夹，云端最新版本暂时保留。`,
    disconnect: '移除这台设备上的连接凭据，停止上传和下载。两边的数据都会保留，再次连接需要新配对码。若要撤销设备授权，请在服务器上操作。',
  }[decision.action];

  function confirm() {
    if (!decision || stale) return;
    setDecision(null);
    if (decision.action === 'disconnect') {
      setPairing(false);
      void cloud.disconnect();
    } else {
      void cloud.sync(decision.action, decision.revision);
    }
  }

  return (
    <Card className="gap-4" data-testid="cloud-sync-card">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <CardTitle className="flex items-center gap-2 text-[17px] font-bold">
            <Cloud className="size-[18px] text-primary" />云同步
            <Badge role="status" variant={error || needsChoice ? 'warning' : enabled ? 'soft' : 'secondary'}>
              {busy && <LoaderCircle className="animate-spin" />}{badge}
            </Badge>
          </CardTitle>
          {cloud.supported && !enabled && !pairing && (
            <Button type="button" variant="outline" size="sm" disabled={busy || !!loadWarning}
              onClick={() => setPairing(true)}><Server />连接自建服务器</Button>
          )}
        </div>
        <CardDescription className="leading-relaxed">
          {!cloud.supported ? '当前环境只保存在本机。使用 Windows 或 Ubuntu 桌面版可连接自建服务器。'
            : enabled ? '先保存在本机，联网后自动同步学习进度、牌组、笔记和附件。断网仍可继续学习。'
            : '学习数据默认只保存在本机。用自己的服务器连接多台电脑，可以在另一台设备上接着学习。'}
        </CardDescription>
      </CardHeader>
      {cloud.supported && (
        <CardContent className="space-y-4">
          {!enabled && pairing && <PairForm cloud={cloud} onCancel={() => setPairing(false)} />}
          {!enabled && status?.message && <p className="text-sm text-hard">{status.message}</p>}
          {error && (
            <Alert variant="destructive"><AlertTriangle />
              <AlertDescription className="break-all">{error}</AlertDescription>
            </Alert>
          )}
          {enabled && status && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-subtle px-4 py-3 text-sm">
                <div className="min-w-0 space-y-1">
                  <p className="flex items-center gap-2 font-semibold"><Server className="size-4 shrink-0 text-primary" />
                    <span className="break-all">{status.url}</span>
                  </p>
                  <p className="break-all text-xs text-muted-foreground">
                    {status.device} · {status.lastSync ? `上次同步 ${localTime(status.lastSync)}` : '尚未完成首次同步'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="button" size="sm" disabled={busy || !!loadWarning}
                    onClick={() => void cloud.sync()}><RefreshCw />立即同步</Button>
                  <Button type="button" size="sm" variant="outline" disabled={busy || !!loadWarning}
                    onClick={() => void cloud.history()}><History />历史版本</Button>
                  <Button type="button" size="sm" variant="ghost" disabled={busy}
                    onClick={() => setDecision({ action: 'disconnect', revision: 0 })}>停用同步</Button>
                </div>
              </div>
              {cloud.cancel ? (
                <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
                  <p>大文件传输可能需要几分钟。取消不会撤销已提交的版本，之后仍会自动重试。</p>
                  <Button type="button" size="sm" variant="outline" onClick={cloud.cancel}>取消传输</Button>
                </div>
              ) : status.message && <p className="text-sm text-muted-foreground">{status.message}</p>}
              {needsChoice && !error && (
                <div className="space-y-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-2 rounded-xl border p-4">
                      <p className="flex items-center gap-2 text-sm font-semibold"><Monitor className="size-4" />
                        本机 · {db.decks.length} 个牌组 · {db.cards.length} 张卡片</p>
                      <p className="text-xs text-muted-foreground">{db.documents.length} 篇文档 · {db.reviewLogs.length} 条复习记录</p>
                      {upload && <Button type="button" size="sm" variant="outline" disabled={busy}
                        onClick={() => setDecision({ action: 'push', revision: remote?.revision ?? 0 })}>
                        <CloudUpload />上传本机</Button>}
                    </div>
                    <div className="space-y-2 rounded-xl border p-4">
                      <p className="flex items-center gap-2 text-sm font-semibold"><Cloud className="size-4" />
                        云端 · {remote?.decks ?? 0} 个牌组 · {remote?.cards ?? 0} 张卡片</p>
                      <p className="break-all text-xs text-muted-foreground">{remote?.revision ? versionLabel(remote) : '暂无版本'}</p>
                      {download && remote && <Button type="button" size="sm" variant="outline" disabled={busy || !canApply}
                        onClick={() => setDecision({ action: 'pull', revision: remote.revision })}>
                        <CloudDownload />采用云端</Button>}
                    </div>
                  </div>
                  <p className="text-xs text-muted-foreground">整库同步不会自动合并两边的修改。{!canApply && '结束专注或学习后才能替换本机数据。'}</p>
                </div>
              )}
              {cloud.versions && (
                <div className="max-h-72 divide-y overflow-y-auto rounded-xl border px-4">
                  <div className="flex items-center justify-between py-2 text-sm font-semibold">
                    {cloud.versions.length ? '选择要恢复的版本' : '还没有历史版本'}
                    <Button type="button" variant="ghost" size="sm" onClick={cloud.closeHistory}>收起</Button>
                  </div>
                  {cloud.versions.map(version => (
                    <div key={version.revision} className="flex items-center justify-between gap-2 py-3 text-sm">
                      <div className="min-w-0 break-all">
                        <p>{versionLabel(version)}</p>
                        <p className="text-xs text-muted-foreground">{version.decks} 个牌组 · {version.cards} 张卡片</p>
                      </div>
                      <Button type="button" size="sm" variant="outline" disabled={busy || !canApply || !!loadWarning}
                        onClick={() => setDecision({ action: 'restore', revision: version.revision })}>恢复到本机</Button>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
          <details className="text-xs leading-relaxed text-muted-foreground">
            <summary className="w-fit cursor-pointer font-medium text-brand-ink">接入说明</summary>
            <ol className="mt-2 list-decimal space-y-1 pl-5">
              <li>在自己的服务器上部署 DMplan 同步服务，填写完整 HTTPS 地址，无需添加 /v1。本机测试可用 http://127.0.0.1:8787。</li>
              <li>用服务端的 pair 命令为每台电脑分别生成一次性配对码。配对的设备共享同一学习库，请妥善保管。</li>
              <li>第一台电脑上传本机数据，其他电脑确认版本后采用云端。换机前请检查最近同步时间。</li>
            </ol>
            <p className="mt-2">使用仓库中的 Docker Compose 模板时，可在项目根目录运行以下命令。其他安装方式请查阅仓库中的 docs/sync/deployment.md。</p>
            <code className="mt-2 block break-all rounded-lg border bg-subtle p-3 select-text">
              sudo docker compose -f deploy/compose.yaml exec sync /dmplan-sync pair -data /data
            </code>
          </details>
        </CardContent>
      )}
      <Dialog open={!!decision} onOpenChange={open => { if (!open) setDecision(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>确认{decision && labels[decision.action]}？</DialogTitle>
            <DialogDescription className="break-all leading-relaxed">
              {stale ? '待比较的版本已变化，请取消后重新选择。' : description}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDecision(null)}>取消</Button>
            <Button type="button" disabled={busy || stale} onClick={confirm}>确认{decision && labels[decision.action]}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

#!/usr/bin/env node
/**
 * Build (optional `--build`) and stage DMplan cross-platform release deliverables
 * into clean per-platform directories under `dist-release/`:
 *   - dist-release/windows/
 *       - dmplan-setup-<version>-amd64.exe    (NSIS installer when makensis is available)
 *       - dmplan-portable-<version>-amd64.exe (standalone single-file executable)
 *   - dist-release/linux/
 *       - dmplan_<version>_amd64.deb          (Debian / Ubuntu amd64 package)
 *       - dmplan-<version>-linux-amd64.tar.gz (portable Linux archive with install.sh)
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const version = pkg.version || '1.0.2';
const shouldBuild = process.argv.includes('--build');

function buildEnv() {
  const env = { ...process.env };
  const home = os.homedir();
  const extraDirs = [
    path.join(home, '.local', 'go', 'bin'),
    path.join(home, 'go', 'bin'),
    path.join(home, '.local', 'nsis', 'Bin'),
    path.join(home, '.local', 'nsis'),
  ].filter((d) => fs.existsSync(d));

  const pathKey = Object.keys(env).find((k) => k.toLowerCase() === 'path') || 'PATH';
  const current = (env[pathKey] || '').split(path.delimiter).filter(Boolean);
  const merged = [...extraDirs.filter((d) => !current.includes(d)), ...current];
  env[pathKey] = merged.join(path.delimiter);
  env.CGO_ENABLED = '0';
  if (!env.GOPROXY) {
    env.GOPROXY = 'https://mirrors.aliyun.com/goproxy/,direct';
  }
  return env;
}

function hasMakensis(env) {
  const probe = process.platform === 'win32' ? 'where' : 'which';
  const res = spawnSync(probe, ['makensis'], { env, stdio: 'ignore', shell: process.platform === 'win32' });
  return res.status === 0;
}

function runChecked(cmdLine, env) {
  console.log(`[release] Running: ${cmdLine}`);
  const res = spawnSync(cmdLine, {
    cwd: rootDir,
    env,
    stdio: 'inherit',
    shell: true,
  });
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
}

function formatMb(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const env = buildEnv();

if (shouldBuild) {
  const winFlags = hasMakensis(env) ? '' : ' -skip-installer';
  runChecked(`pnpm exec mygo build -platform windows/amd64${winFlags}`, env);
  runChecked('pnpm run build:linux', env);
}

const distRelease = path.join(rootDir, 'dist-release');
const winOutDir = path.join(distRelease, 'windows');
const linuxOutDir = path.join(distRelease, 'linux');

// Clean legacy flat artifacts and recreate platform subdirectories
fs.rmSync(distRelease, { recursive: true, force: true });
fs.mkdirSync(winOutDir, { recursive: true });
fs.mkdirSync(linuxOutDir, { recursive: true });

const staged = [];

// 1. Stage Windows deliverables
const winBuildDir = path.join(rootDir, 'build', 'windows-amd64');
const winSetupName = `dmplan-setup-${version}-amd64.exe`;
const winSetupSrc = path.join(winBuildDir, winSetupName);
if (fs.existsSync(winSetupSrc)) {
  const dst = path.join(winOutDir, winSetupName);
  fs.copyFileSync(winSetupSrc, dst);
  staged.push({ platform: 'windows', path: dst, size: fs.statSync(dst).size });
}

const winPortableSrc = path.join(winBuildDir, 'DMplan.exe');
if (fs.existsSync(winPortableSrc)) {
  const winPortableName = `dmplan-portable-${version}-amd64.exe`;
  const dst = path.join(winOutDir, winPortableName);
  fs.copyFileSync(winPortableSrc, dst);
  staged.push({ platform: 'windows', path: dst, size: fs.statSync(dst).size });
}

// 2. Stage Linux / Ubuntu deliverables
const linuxBuildDir = path.join(rootDir, 'build', 'linux-amd64');
for (const fileName of [
  `dmplan_${version}_amd64.deb`,
  `dmplan-${version}-linux-amd64.tar.gz`,
]) {
  const src = path.join(linuxBuildDir, fileName);
  if (fs.existsSync(src)) {
    const dst = path.join(linuxOutDir, fileName);
    fs.copyFileSync(src, dst);
    staged.push({ platform: 'linux', path: dst, size: fs.statSync(dst).size });
  }
}

if (staged.length === 0) {
  console.error('[release] No built deliverables found in build/. Run `pnpm run dist:all` first.');
  process.exit(1);
}

console.log('\n[release] Organized release deliverables in dist-release/:');
for (const item of staged) {
  const rel = path.relative(rootDir, item.path).replace(/\\/g, '/');
  console.log(`  - [${item.platform}] ${rel} (${formatMb(item.size)})`);
}

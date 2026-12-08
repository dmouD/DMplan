#!/usr/bin/env node
/**
 * Build (optional `--build`) and stage DMplan cross-platform release deliverables
 * into clean per-platform directories under `dist-release/`:
 *   - dist-release/windows/
 *       - dmplan-setup-<version>-amd64.exe       (NSIS installer when makensis is available)
 *       - dmplan-portable-<version>-amd64.exe    (standalone single-file executable)
 *       - dmplan-<version>-windows-amd64.tar.gz  (Ed25519-signed auto-update archive)
 *       - update-windows-amd64.json              (Ed25519-signed auto-update manifest)
 *       - dmplan-*-to-<version>-windows-amd64.delta (optional bsdiff binary deltas)
 *   - dist-release/linux/
 *       - dmplan_<version>_amd64.deb             (Debian / Ubuntu amd64 package)
 *       - dmplan-<version>-linux-amd64.tar.gz    (0755-verified & Ed25519-signed Linux archive)
 *       - update-linux-amd64.json                (Ed25519-signed Linux auto-update manifest)
 *       - dmplan-*-to-<version>-linux-amd64.delta (optional bsdiff deltas on Linux hosts)
 */
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const version = pkg.version || '1.1.1';
const shouldBuild = process.argv.includes('--build');

function findDefaultUpdateKeyPath() {
  const candidates = [];
  if (process.platform === 'win32' && process.env.APPDATA) {
    candidates.push(path.join(process.env.APPDATA, 'mygo', 'update-keys', 'mygo-update.key'));
  }
  const home = os.homedir();
  candidates.push(path.join(home, '.config', 'mygo', 'update-keys', 'mygo-update.key'));
  candidates.push(
    path.join(home, 'Library', 'Application Support', 'mygo', 'update-keys', 'mygo-update.key')
  );
  return candidates.find((p) => fs.existsSync(p)) || '';
}

function readUpdatePublicKey() {
  const cfgPath = path.join(rootDir, 'mygo.config.ts');
  if (!fs.existsSync(cfgPath)) return '';
  const text = fs.readFileSync(cfgPath, 'utf8');
  const m = text.match(/publicKey\s*:\s*["']([^"']+)["']/);
  return m ? m[1].trim() : '';
}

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
  if (!env.MYGO_UPDATER_PRIVATE_KEY) {
    const keyPath = findDefaultUpdateKeyPath();
    if (keyPath) {
      env.MYGO_UPDATER_PRIVATE_KEY = fs.readFileSync(keyPath, 'utf8').trim();
      console.log(`[release] Auto-loaded Ed25519 updater signing key from ${keyPath}`);
    } else {
      console.warn('[release] Warning: MYGO_UPDATER_PRIVATE_KEY not found; builds will not emit signed update manifests.');
    }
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

function verifyStagedManifest(manifestPath, archivePath, pubKey, env) {
  if (!fs.existsSync(manifestPath)) return;
  if (!fs.existsSync(archivePath)) {
    console.error(`[release] Manifest ${manifestPath} exists but archive ${archivePath} is missing!`);
    process.exit(1);
  }
  if (!pubKey) {
    console.error('[release] Cannot verify staged manifest: updates.publicKey missing in mygo.config.ts');
    process.exit(1);
  }
  const res = spawnSync(
    'go',
    [
      'run',
      './cmd/resign-update',
      '-verify',
      '-manifest',
      manifestPath,
      '-archive',
      archivePath,
      '-pubkey',
      pubKey,
    ],
    { cwd: rootDir, env, stdio: 'inherit' }
  );
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
}

function formatMb(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const env = buildEnv();
const pubKey = readUpdatePublicKey();

if (shouldBuild) {
  const winFlags = hasMakensis(env) ? '' : ' -skip-installer';
  runChecked(`pnpm exec mygo build -platform windows/amd64${winFlags}`, env);
  runChecked('pnpm run build:linux', env);
}

const distRelease = path.join(rootDir, 'dist-release');
const winOutDir = path.join(distRelease, 'windows');
const linuxOutDir = path.join(distRelease, 'linux');

// Clean legacy flat artifacts and recreate platform subdirectories
// (gracefully fall back to per-entry cleanup when Windows Explorer holds an open handle on dist-release/)
try {
  fs.rmSync(distRelease, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
} catch {
  if (fs.existsSync(distRelease)) {
    for (const entry of fs.readdirSync(distRelease, { withFileTypes: true })) {
      const fullPath = path.join(distRelease, entry.name);
      if (entry.isDirectory()) {
        for (const sub of fs.readdirSync(fullPath)) {
          try {
            fs.rmSync(path.join(fullPath, sub), { force: true, maxRetries: 4, retryDelay: 150 });
          } catch {
            // Will surface if copyFileSync below also cannot overwrite a locked running binary
          }
        }
      } else {
        try {
          fs.rmSync(fullPath, { force: true });
        } catch {
          // Ignore locked root file unless overwritten below
        }
      }
    }
  }
}
fs.mkdirSync(winOutDir, { recursive: true });
fs.mkdirSync(linuxOutDir, { recursive: true });

const staged = [];

function stageFile(platform, src, dst) {
  if (!fs.existsSync(src)) return;
  try {
    fs.copyFileSync(src, dst);
  } catch (err) {
    // On Windows, if the user currently has dmplan-portable-*.exe open, NTFS forbids overwriting
    // in place (EBUSY/EPERM) but permits renaming the running image out of the way first.
    if (
      (err?.code === 'EBUSY' || err?.code === 'EPERM') &&
      fs.existsSync(dst)
    ) {
      const movedOld = `${dst}.old`;
      try {
        if (fs.existsSync(movedOld)) fs.rmSync(movedOld, { force: true });
      } catch {
        // Ignore if previous .old is also still open
      }
      const fallbackOld = fs.existsSync(movedOld) ? `${dst}.${Date.now()}.old` : movedOld;
      fs.renameSync(dst, fallbackOld);
      fs.copyFileSync(src, dst);
    } else {
      throw err;
    }
  }
  staged.push({ platform, path: dst, size: fs.statSync(dst).size });
}

function stageDeltas(platform, srcDir, outDir, targetSuffix) {
  if (!fs.existsSync(srcDir)) return;
  for (const name of fs.readdirSync(srcDir)) {
    if (name.endsWith(`-to-${version}-${targetSuffix}.delta`)) {
      stageFile(platform, path.join(srcDir, name), path.join(outDir, name));
    }
  }
}

// 1. Stage Windows deliverables & auto-updater artifacts
const winBuildDir = path.join(rootDir, 'build', 'windows-amd64');
const winSetupName = `dmplan-setup-${version}-amd64.exe`;
stageFile('windows', path.join(winBuildDir, winSetupName), path.join(winOutDir, winSetupName));

const winPortableSrc = path.join(winBuildDir, 'DMplan.exe');
const winPortableName = `dmplan-portable-${version}-amd64.exe`;
stageFile('windows', winPortableSrc, path.join(winOutDir, winPortableName));

const winUpdateArchive = `dmplan-${version}-windows-amd64.tar.gz`;
const winUpdateManifest = 'update-windows-amd64.json';
stageFile('windows', path.join(winBuildDir, winUpdateArchive), path.join(winOutDir, winUpdateArchive));
stageFile('windows', path.join(winBuildDir, winUpdateManifest), path.join(winOutDir, winUpdateManifest));
stageDeltas('windows', winBuildDir, winOutDir, 'windows-amd64');

verifyStagedManifest(
  path.join(winOutDir, winUpdateManifest),
  path.join(winOutDir, winUpdateArchive),
  pubKey,
  env
);

// 2. Stage Linux / Ubuntu deliverables & auto-updater artifacts
const linuxBuildDir = path.join(rootDir, 'build', 'linux-amd64');
const linuxUpdateArchive = `dmplan-${version}-linux-amd64.tar.gz`;
const linuxUpdateManifest = 'update-linux-amd64.json';
for (const fileName of [
  `dmplan_${version}_amd64.deb`,
  linuxUpdateArchive,
  linuxUpdateManifest,
  'install.sh',
]) {
  stageFile('linux', path.join(linuxBuildDir, fileName), path.join(linuxOutDir, fileName));
}
stageDeltas('linux', linuxBuildDir, linuxOutDir, 'linux-amd64');

verifyStagedManifest(
  path.join(linuxOutDir, linuxUpdateManifest),
  path.join(linuxOutDir, linuxUpdateArchive),
  pubKey,
  env
);

if (staged.length === 0) {
  console.error('[release] No built deliverables found in build/. Run `pnpm run dist:all` first.');
  process.exit(1);
}

// Emit byte-accurate SHA256SUMS across all final staged assets (post Linux 0755 & Ed25519 re-sign)
const shaLines = staged.map((item) => {
  const hash = crypto.createHash('sha256').update(fs.readFileSync(item.path)).digest('hex');
  return `${hash}  ${path.basename(item.path)}`;
});
const shaPath = path.join(distRelease, 'SHA256SUMS');
fs.writeFileSync(shaPath, `${shaLines.join('\n')}\n`, 'utf8');
staged.push({ platform: 'checksums', path: shaPath, size: fs.statSync(shaPath).size });

console.log('\n[release] Organized release deliverables in dist-release/:');
for (const item of staged) {
  const rel = path.relative(rootDir, item.path).replace(/\\/g, '/');
  console.log(`  - [${item.platform}] ${rel} (${formatMb(item.size)})`);
}

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import {
  assertVitestClean,
  extractMarkdownLinks,
  findDebDeliverable,
  findElectronPackagesInLockfile,
  goEnv,
  isApkPath,
  parseCommitMessage,
  parseGitDiffNameStatusLine,
  parseHtmlMetaCsp,
  resolveGoBin,
  runCmd,
  scanBannedTokens,
  snapshotDirState,
  validateDebDeliverable,
  validateELF64Deliverable,
  validateGeneratedMygoTs,
  validatePE64Deliverable,
  validateSmokeReport,
  walkSafeFiles,
  withTempDir,
} from '../lib/helpers.mjs';

const DOCS_BRANCH_SHA = 'd88747ede803170b2fa8817d7a76b43f7a05bc79';

export function getTests() {
  return [
    {
      id: 'T3-01',
      tier: 3,
      feature: 'F1+F7',
      title: 'Electron removal committed cleanly without *.apk or banned names',
      async run(ctx) {
        const diffStatus = runCmd('git', ['diff', '--name-status', 'main..HEAD'], { cwd: ctx.repoRoot });
        assert.equal(diffStatus.status, 0, diffStatus.stderr);
        const deleted = new Set();
        const changed = [];
        for (const line of diffStatus.stdout.split(/\r?\n/).filter(Boolean)) {
          const { status, oldPath, filePath } = parseGitDiffNameStatusLine(line);
          assert.equal(isApkPath(oldPath), false, `*.apk leaked into diff: ${oldPath}`);
          assert.equal(isApkPath(filePath), false, `*.apk leaked into diff: ${filePath}`);
          if (status === 'D') deleted.add(filePath);
          else if (filePath) changed.push(filePath);
        }
        for (const expectedDel of ['electron/main.cjs', 'electron/preload.cjs', 'electron-builder.yml']) {
          assert.ok(deleted.has(expectedDel), `Expected ${expectedDel} deleted in main..HEAD`);
        }
        for (const rel of changed) {
          if (!/\.(ts|tsx|mjs|go|md|json|yml|yaml|html|css|ps1|sh|py|desktop)$/i.test(rel)) continue;
          const full = path.join(ctx.repoRoot, rel);
          if (!fs.existsSync(full)) continue;
          const hits = scanBannedTokens(fs.readFileSync(full, 'utf8'));
          assert.equal(hits.length, 0, `Banned token in ${rel}: ${hits.map((h) => h.token).join(', ')}`);
        }
      },
    },
    {
      id: 'T3-02',
      tier: 3,
      feature: 'F2+F6',
      title: 'Node + npmmirror + Vite + TypeScript + mygo-runtime build integration',
      async run(ctx) {
        validateGeneratedMygoTs(fs.readFileSync(path.join(ctx.repoRoot, 'src', 'mygo.ts'), 'utf8'));
        const testRes = runCmd('pnpm', ['test', '--', '--run'], { cwd: ctx.repoRoot });
        assert.equal(testRes.status, 0, testRes.stderr || testRes.stdout);
        const buildRes = runCmd('pnpm', ['run', 'build:web'], { cwd: ctx.repoRoot });
        assert.equal(buildRes.status, 0, buildRes.stderr || buildRes.stdout);

        const distHtml = fs.readFileSync(path.join(ctx.repoRoot, 'dist', 'index.html'), 'utf8');
        const csp = parseHtmlMetaCsp(distHtml);
        assert.ok(csp && (csp.directives.get('script-src') || []).includes("'self'"));
        const katexFonts = fs
          .readdirSync(path.join(ctx.repoRoot, 'dist', 'assets'))
          .filter((f) => /^KaTeX_.*\.(woff2|woff|ttf)$/i.test(f));
        assert.ok(katexFonts.length >= 50);
      },
    },
    {
      id: 'T3-03',
      tier: 3,
      feature: 'F2+F7',
      title: 'Clean pnpm-lock.yaml + .npmrc + mygo-cli@0.10.0 without Electron binaries',
      async run(ctx) {
        const npmrc = fs.readFileSync(path.join(ctx.repoRoot, '.npmrc'), 'utf8');
        assert.ok(npmrc.includes('registry=https://registry.npmmirror.com/'));
        assert.equal(/electron_mirror|electron_builder_binaries_mirror/i.test(npmrc), false);

        const lock = fs.readFileSync(path.join(ctx.repoRoot, 'pnpm-lock.yaml'), 'utf8');
        assert.match(lock, /mygo-cli@0\.10\.0\b/, 'pnpm-lock.yaml missing mygo-cli@0.10.0');
        assert.match(lock, /mygo-runtime@0\.10\.0\b/, 'pnpm-lock.yaml missing mygo-runtime@0.10.0');
        const electronPkgs = findElectronPackagesInLockfile(lock);
        assert.deepEqual(
          electronPkgs,
          [],
          `pnpm-lock.yaml still contains Electron packages: ${electronPkgs.join(', ')}`
        );

        const goBin = resolveGoBin();
        const envRes = runCmd(goBin, ['env', 'CGO_ENABLED'], { cwd: ctx.repoRoot, env: goEnv() });
        assert.equal(envRes.status, 0);
        assert.equal(envRes.stdout.trim(), '0');
      },
    },
    {
      id: 'T3-04',
      tier: 3,
      feature: 'F6+F7',
      title: 'Frontend runs pure web/Vitest fallback with zero Electron globals',
      async run(ctx) {
        for (const rel of walkSafeFiles(path.join(ctx.repoRoot, 'src'), { skipDirs: [] })) {
          const text = fs.readFileSync(path.join(ctx.repoRoot, 'src', rel), 'utf8');
          assert.equal(/window\.electron|ipcRenderer|require\(['"]electron['"]\)/.test(text), false);
        }
        const res = runCmd('pnpm', ['test', '--', '--run'], { cwd: ctx.repoRoot });
        assert.equal(res.status, 0, res.stderr || res.stdout);
        assertVitestClean(res.stdout, 2);
      },
    },
    {
      id: 'T3-05',
      tier: 3,
      feature: 'F6+F9',
      title: 'Documented pnpm test, build:web, and mygo.config.ts match reality',
      async run(ctx) {
        const pkg = JSON.parse(fs.readFileSync(path.join(ctx.repoRoot, 'package.json'), 'utf8'));
        assert.ok(pkg.scripts.test && pkg.scripts['build:web']);
        const doc = fs.readFileSync(path.join(ctx.repoRoot, 'docs', 'build-and-packaging.md'), 'utf8');
        assert.ok(doc.includes('build:web'));
        const cfg = fs.readFileSync(path.join(ctx.repoRoot, 'mygo.config.ts'), 'utf8');
        assert.match(cfg, /frontendDist\s*:\s*['"]dist['"]/);
        assert.match(cfg, /out\s*:\s*['"]build['"]/);
      },
    },
    {
      id: 'T3-06',
      tier: 3,
      feature: 'F7+F9',
      title: 'Deleted Electron files (electron/, electron-builder.yml) are absent from docs',
      async run(ctx) {
        assert.equal(fs.existsSync(path.join(ctx.repoRoot, 'electron')), false);
        assert.equal(fs.existsSync(path.join(ctx.repoRoot, 'electron-builder.yml')), false);
        for (const rel of ['README.md', 'docs/README.md', 'docs/build-and-packaging.md']) {
          const full = path.join(ctx.repoRoot, rel);
          const text = fs.readFileSync(full, 'utf8');
          assert.equal(/electron\/main\.cjs|electron-builder\.yml|dist-release/i.test(text), false);
          for (const link of extractMarkdownLinks(text)) {
            assert.ok(fs.existsSync(path.resolve(path.dirname(full), link)), `Broken link ${link} in ${rel}`);
          }
        }
      },
    },
    {
      id: 'T3-07',
      tier: 3,
      feature: 'F1+F9',
      title: 'Doc updates live only on refactor/mygo-desktop; docs/packaging-guide untouched',
      async run(ctx) {
        const docsRef = runCmd('git', ['rev-parse', 'refs/heads/docs/packaging-guide'], { cwd: ctx.repoRoot });
        assert.equal(docsRef.status, 0);
        assert.equal(docsRef.stdout.trim(), DOCS_BRANCH_SHA);

        const diffNames = runCmd('git', ['diff', '--name-only', 'main..HEAD'], { cwd: ctx.repoRoot });
        assert.equal(diffNames.status, 0);
        const changed = new Set(diffNames.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean));
        for (const doc of ['README.md', 'docs/README.md', 'docs/build-and-packaging.md']) {
          assert.ok(changed.has(doc), `Expected ${doc} updated in main..HEAD`);
        }

        const log = runCmd('git', ['log', 'main..HEAD', '--format=%s%x00%b%x1e'], { cwd: ctx.repoRoot });
        for (const rec of log.stdout.split('\x1e').map((s) => s.trim()).filter(Boolean)) {
          const [s, ...b] = rec.split('\x00');
          assert.equal(parseCommitMessage(s, b.join('\x00')).valid, true);
        }
      },
    },
    {
      id: 'T3-08',
      tier: 3,
      feature: 'F3+F4',
      title: 'Smoke-Test isolated store non-interference with real %APPDATA%\\DMplan',
      async run(ctx) {
        const exePath = path.join(ctx.repoRoot, 'build', 'windows-amd64', 'DMplan.exe');
        assert.ok(fs.existsSync(exePath), `Missing ${exePath}`);
        const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
        const realDir = path.join(appData, 'DMplan');
        const before = snapshotDirState(realDir);

        await withTempDir('dmplan-t3-08-', async (tmpDir) => {
          const res = runCmd(exePath, ['--smoke-test', `--smoke-out=${tmpDir}`], {
            cwd: ctx.repoRoot,
            timeout: 30_000,
          });
          assert.equal(res.status, 0, res.stderr);
          assert.ok(fs.existsSync(path.join(tmpDir, 'smoke-userdata')));
        });

        const after = snapshotDirState(realDir);
        assert.equal(after.exists, before.exists);
        assert.equal(after.files.size, before.files.size);
        for (const [k, v] of before.files.entries()) {
          assert.equal(after.files.get(k)?.hash, v.hash, `Real userData file mutated: ${k}`);
        }
      },
    },
    {
      id: 'T3-09',
      tier: 3,
      feature: 'F3+F5+F6',
      title: 'Embedded frontend + MyGo IPC runtime + CSP integration in --smoke-test',
      async run(ctx) {
        validateGeneratedMygoTs(fs.readFileSync(path.join(ctx.repoRoot, 'src', 'mygo.ts'), 'utf8'));
        const distHtmlPath = path.join(ctx.repoRoot, 'dist', 'index.html');
        assert.ok(fs.existsSync(distHtmlPath), 'Missing dist/index.html');
        const csp = parseHtmlMetaCsp(fs.readFileSync(distHtmlPath, 'utf8'));
        assert.ok(csp && (csp.directives.get('script-src') || []).includes("'self'"), 'dist/index.html missing strict CSP');

        const exePath = path.join(ctx.repoRoot, 'build', 'windows-amd64', 'DMplan.exe');
        assert.ok(fs.existsSync(exePath), `Missing ${exePath}`);
        await withTempDir('dmplan-t3-09-', async (tmpDir) => {
          const res = runCmd(exePath, ['--smoke-test', `--smoke-out=${tmpDir}`], {
            cwd: ctx.repoRoot,
            timeout: 30_000,
          });
          assert.equal(res.status, 0, res.stderr);
          validateSmokeReport(tmpDir, ctx.repoRoot);
        });
      },
    },
    {
      id: 'T3-10',
      tier: 3,
      feature: 'F4+F5',
      title: 'IPC store round-trip + .bak + daily UTC backup side-effects',
      async run(ctx) {
        const goBin = resolveGoBin();
        const res = runCmd(goBin, ['test', '-v', '-count=1', './internal/store/...', './internal/app/...'], {
          cwd: ctx.repoRoot,
          env: goEnv(),
        });
        assert.equal(res.status, 0, `${res.stdout}\n${res.stderr}`);
        assert.ok(res.stdout.includes('PASS'));
      },
    },
    {
      id: 'T3-11',
      tier: 3,
      feature: 'F2+F3+F8',
      title: 'Pure-Go cross-build footprint & CGO_ENABLED=0 parity across Windows + Linux',
      async run(ctx) {
        const exePath = path.join(ctx.repoRoot, 'build', 'windows-amd64', 'DMplan.exe');
        const elfPath = path.join(ctx.repoRoot, 'build', 'linux-amd64', 'dmplan');
        assert.ok(fs.existsSync(exePath), `Missing ${exePath}`);
        assert.ok(fs.existsSync(elfPath), `Missing ${elfPath}`);
        validatePE64Deliverable(fs.readFileSync(exePath));
        validateELF64Deliverable(fs.readFileSync(elfPath), { requireDynamic: true });
        assert.ok(fs.statSync(exePath).size < 40 * 1024 * 1024);
        assert.ok(fs.statSync(elfPath).size < 40 * 1024 * 1024);
      },
    },
    {
      id: 'T3-12',
      tier: 3,
      feature: 'F5+F6',
      title: 'Generated src/mygo.ts <-> src/core/storage.ts dual-mode compatibility',
      async run(ctx) {
        validateGeneratedMygoTs(fs.readFileSync(path.join(ctx.repoRoot, 'src', 'mygo.ts'), 'utf8'));
        const storage = fs.readFileSync(path.join(ctx.repoRoot, 'src', 'core', 'storage.ts'), 'utf8');
        assert.ok(storage.includes('WEB_STORAGE_KEY'));
        const testRes = runCmd('pnpm', ['test', '--', '--run'], { cwd: ctx.repoRoot });
        assert.equal(testRes.status, 0, testRes.stderr || testRes.stdout);
      },
    },
    {
      id: 'T3-13',
      tier: 3,
      feature: 'F7+F8',
      title: 'Electron removal <-> Linux .deb cleanliness parity',
      async run(ctx) {
        const pkg = JSON.parse(fs.readFileSync(path.join(ctx.repoRoot, 'package.json'), 'utf8'));
        const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
        assert.equal(deps.electron, undefined);
        assert.equal(deps['electron-builder'], undefined);
        const debPath = findDebDeliverable(path.join(ctx.repoRoot, 'build', 'linux-amd64'));
        assert.ok(debPath, 'Missing build/linux-amd64/dmplan_*_amd64.deb');
        validateDebDeliverable(fs.readFileSync(debPath));
      },
    },
    {
      id: 'T3-14',
      tier: 3,
      feature: 'F1+F8',
      title: 'Naming compliance across Windows PE64 .rsrc and Linux .deb metadata',
      async run(ctx) {
        const exePath = path.join(ctx.repoRoot, 'build', 'windows-amd64', 'DMplan.exe');
        assert.ok(fs.existsSync(exePath), `Missing ${exePath}`);
        const pe = validatePE64Deliverable(fs.readFileSync(exePath));
        assert.equal(pe.rsrcHasDMplan, true);
        const debPath = findDebDeliverable(path.join(ctx.repoRoot, 'build', 'linux-amd64'));
        assert.ok(debPath, 'Missing build/linux-amd64/dmplan_*_amd64.deb');
        const { control, desktop } = validateDebDeliverable(fs.readFileSync(debPath));
        assert.equal(control.Package, 'dmplan');
        assert.equal(desktop.Name, 'DMplan');
      },
    },
    {
      id: 'T3-15',
      tier: 3,
      feature: 'F2+F8+F9',
      title: 'Documented Windows & Linux build outputs match actual verified artifacts',
      async run(ctx) {
        const doc = fs.readFileSync(path.join(ctx.repoRoot, 'docs', 'build-and-packaging.md'), 'utf8');
        assert.ok(doc.includes('build/windows-amd64') || doc.includes('DMplan.exe'));
        assert.ok(doc.includes('build/linux-amd64') || doc.includes('.deb'));
        assert.ok(fs.existsSync(path.join(ctx.repoRoot, 'build', 'windows-amd64', 'DMplan.exe')));
        assert.ok(findDebDeliverable(path.join(ctx.repoRoot, 'build', 'linux-amd64')));
      },
    },
  ];
}

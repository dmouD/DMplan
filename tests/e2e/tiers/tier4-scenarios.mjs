import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import {
  EXPECTED_KEYFRAMES,
  assertVitestClean,
  extractMarkdownLinks,
  findDebDeliverable,
  findLinuxTarGz,
  goEnv,
  isApkPath,
  parseCommitMessage,
  parseCssKeyframes,
  parseHtmlMetaCsp,
  parseTarGz,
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

const MAIN_SHA = '4d8e4812ecd407cb64b801e3f4b954d10c72e151';
const DOCS_BRANCH_SHA = 'd88747ede803170b2fa8817d7a76b43f7a05bc79';

export function getTests() {
  return [
    {
      id: 'T4-01',
      tier: 4,
      feature: 'F2+F3+F4+F6',
      title: 'Clean first-launch desktop lifecycle & isolated smoke verification',
      async run(ctx) {
        const exePath = path.join(ctx.repoRoot, 'build', 'windows-amd64', 'DMplan.exe');
        assert.ok(fs.existsSync(exePath), `Missing ${exePath}`);

        const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
        const realStoreDir = path.join(appData, 'DMplan');
        const before = snapshotDirState(realStoreDir);

        await withTempDir('dmplan-t4-01-', async (tmpDir) => {
          const res = runCmd(exePath, ['--smoke-test', `--smoke-out=${tmpDir}`], {
            cwd: ctx.repoRoot,
            timeout: 30_000,
          });
          assert.equal(res.status, 0, `DMplan.exe --smoke-test failed: ${res.stderr}`);
          validateSmokeReport(tmpDir, ctx.repoRoot);
        });

        const after = snapshotDirState(realStoreDir);
        assert.equal(after.exists, before.exists);
        assert.equal(after.files.size, before.files.size);
        for (const [k, v] of before.files.entries()) {
          assert.equal(after.files.get(k)?.hash, v.hash);
        }
      },
    },
    {
      id: 'T4-02',
      tier: 4,
      feature: 'F2+F3+F6+F7+F8',
      title: 'Full release build & cross-platform artifact verification pipeline',
      async run(ctx) {
        const buildWeb = runCmd('pnpm', ['run', 'build:web'], { cwd: ctx.repoRoot });
        assert.equal(buildWeb.status, 0, buildWeb.stderr || buildWeb.stdout);

        const distDir = path.join(ctx.repoRoot, 'dist');
        const distHtml = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
        const csp = parseHtmlMetaCsp(distHtml);
        assert.ok(csp && (csp.directives.get('script-src') || []).includes("'self'"));
        const katexFonts = fs
          .readdirSync(path.join(distDir, 'assets'))
          .filter((f) => /^KaTeX_.*\.(woff2|woff|ttf)$/i.test(f));
        assert.ok(katexFonts.length >= 50);

        const exePath = path.join(ctx.repoRoot, 'build', 'windows-amd64', 'DMplan.exe');
        assert.ok(fs.existsSync(exePath), `Missing ${exePath}`);
        const exeStat = fs.statSync(exePath);
        assert.ok(exeStat.size > 2 * 1024 * 1024 && exeStat.size < 40 * 1024 * 1024);
        validatePE64Deliverable(fs.readFileSync(exePath));

        const elfPath = path.join(ctx.repoRoot, 'build', 'linux-amd64', 'dmplan');
        assert.ok(fs.existsSync(elfPath), `Missing ${elfPath}`);
        const elfStat = fs.statSync(elfPath);
        assert.ok(elfStat.size > 2 * 1024 * 1024 && elfStat.size < 40 * 1024 * 1024);
        validateELF64Deliverable(fs.readFileSync(elfPath), { requireDynamic: true });

        const debPath = findDebDeliverable(path.join(ctx.repoRoot, 'build', 'linux-amd64'));
        assert.ok(debPath, 'Missing build/linux-amd64/dmplan_*_amd64.deb');
        validateDebDeliverable(fs.readFileSync(debPath), '1.0.2');

        const tgzPath = findLinuxTarGz(path.join(ctx.repoRoot, 'build', 'linux-amd64'));
        assert.ok(tgzPath, 'Missing build/linux-amd64/dmplan-*-linux-amd64.tar.gz');
        const tgzEntries = parseTarGz(fs.readFileSync(tgzPath));
        assert.ok([...tgzEntries.values()].some((e) => e.name.endsWith('dmplan')));
      },
    },
    {
      id: 'T4-03',
      tier: 4,
      feature: 'F4+F5',
      title: 'Cross-OS store migration, crash recovery & daily backup integrity',
      async run(ctx) {
        const goBin = resolveGoBin();
        const res = runCmd(goBin, ['test', '-v', '-count=1', './internal/store/...', './internal/app/...'], {
          cwd: ctx.repoRoot,
          env: goEnv(),
        });
        assert.equal(res.status, 0, `${res.stdout}\n${res.stderr}`);
        assert.ok(res.stdout.includes('PASS'));

        await withTempDir('dmplan-t4-03-probe-', async (probeDir) => {
          const storeDir = path.join(probeDir, 'DMplan');
          const repoSlash = ctx.repoRoot.replace(/\\/g, '/');
          fs.writeFileSync(
            path.join(probeDir, 'go.mod'),
            `module dmplan_t4_03_probe\n\ngo 1.27.4\n\nrequire dmplan v0.0.0\n\nreplace dmplan => "${repoSlash}"\n`,
            'utf8'
          );
          const probeMainGo = [
            'package main',
            '',
            'import (',
            '\t"fmt"',
            '\t"os"',
            '\t"path/filepath"',
            '\t"time"',
            '\t"dmplan/internal/store"',
            ')',
            '',
            'func must(cond bool, msg string) {',
            '\tif !cond {',
            '\t\tfmt.Fprintln(os.Stderr, msg)',
            '\t\tos.Exit(1)',
            '\t}',
            '}',
            '',
            'func main() {',
            `\tbase := ${JSON.stringify(storeDir)}`,
            '\tmust(os.MkdirAll(base, 0o755) == nil, "mkdir base")',
            '\tlegacy := `{"schemaVersion":1,"decks":[{"id":"d1","name":"MDP"}],"cards":[{"id":"c1","deckId":"d1","cardType":"basic","front":"Q","back":"A"}]}`',
            '\tmust(os.WriteFile(filepath.Join(base, "dmplan-store.json"), []byte(legacy), 0o644) == nil, "seed legacy")',
            '\tfixed := time.Date(2026, 12, 1, 18, 0, 0, 0, time.UTC)',
            '\tst, err := store.New(store.Config{BaseDir: base, Now: func() time.Time { return fixed }})',
            '\tmust(err == nil, "store.New")',
            '\tgot, err := st.Load()',
            '\tmust(err == nil && got != nil && *got == legacy, "load legacy fixture")',
            '\tv2 := `{"schemaVersion":1,"decks":[{"id":"d1","name":"MDP-v2"}],"cards":[]}`',
            '\t_, err = st.Save(v2)',
            '\tmust(err == nil, "save v2")',
            '\tbak, err := os.ReadFile(st.BackupFilePath())',
            '\tmust(err == nil && string(bak) == legacy, ".bak holds legacy")',
            '\tdaily := filepath.Join(st.BackupsDir(), "dmplan-2026-12-01.json")',
            '\tdailyBytes, err := os.ReadFile(daily)',
            '\tmust(err == nil && string(dailyBytes) == v2, "daily UTC snapshot")',
            '\t// Corrupt primary + scalar primary must fall back to .bak (which holds legacy)',
            '\tmust(os.WriteFile(st.FilePath(), []byte("null"), 0o644) == nil, "write scalar null")',
            '\trec, err := st.Load()',
            '\tmust(err == nil && rec != nil && *rec == legacy, "scalar falls back to .bak")',
            '\t// Truncated daily snapshot must heal on next Save without clobbering .bak with corrupt primary',
            '\tmust(os.WriteFile(st.FilePath(), []byte("{corrupt"), 0o644) == nil, "corrupt primary")',
            '\tmust(os.WriteFile(daily, []byte("{truncated"), 0o644) == nil, "truncate daily")',
            '\tv3 := `{"schemaVersion":1,"decks":[{"id":"d1","name":"MDP-v3"}],"cards":[]}`',
            '\t_, err = st.Save(v3)',
            '\tmust(err == nil, "save v3")',
            '\tbakAfter, err := os.ReadFile(st.BackupFilePath())',
            '\tmust(err == nil && string(bakAfter) == legacy, "corrupt primary did not overwrite valid .bak")',
            '\thealedDaily, err := os.ReadFile(daily)',
            '\tmust(err == nil && string(healedDaily) == v3, "truncated daily snapshot healed")',
            '}',
            '',
          ].join('\n');
          fs.writeFileSync(path.join(probeDir, 'main.go'), probeMainGo, 'utf8');

          const probeRes = runCmd(goBin, ['run', '.'], {
            cwd: probeDir,
            env: goEnv(),
          });
          assert.equal(
            probeRes.status,
            0,
            `Go store legacy/recovery probe failed:\n${probeRes.stdout}\n${probeRes.stderr}`
          );
        });
      },
    },
    {
      id: 'T4-04',
      tier: 4,
      feature: 'F5+F6+F7',
      title: 'End-to-end Frontend <-> MyGo IPC <-> Persistence contract consistency',
      async run(ctx) {
        validateGeneratedMygoTs(fs.readFileSync(path.join(ctx.repoRoot, 'src', 'mygo.ts'), 'utf8'));

        const storageTs = fs.readFileSync(path.join(ctx.repoRoot, 'src', 'core', 'storage.ts'), 'utf8');
        assert.ok(storageTs.includes("WEB_STORAGE_KEY = 'dmplan_database_v1'"));
        assert.ok(storageTs.includes('window.localStorage'));

        const css = fs.readFileSync(path.join(ctx.repoRoot, 'src', 'styles', 'app.css'), 'utf8');
        const { keyframes } = parseCssKeyframes(css);
        const set = new Set(keyframes);
        for (const k of EXPECTED_KEYFRAMES) {
          assert.ok(set.has(k), `Missing @keyframes ${k}`);
        }
        const animTsx = fs.readFileSync(path.join(ctx.repoRoot, 'src', 'components', 'AnimatedNumber.tsx'), 'utf8');
        assert.ok(animTsx.includes('requestAnimationFrame'));

        const vitestRes = runCmd('pnpm', ['test', '--', '--run'], { cwd: ctx.repoRoot });
        assert.equal(vitestRes.status, 0, vitestRes.stderr || vitestRes.stdout);
        assertVitestClean(vitestRes.stdout, 2);
      },
    },
    {
      id: 'T4-05',
      tier: 4,
      feature: 'F1+F7+F9',
      title: 'Clean git branch & repository compliance audit',
      async run(ctx) {
        const branch = runCmd('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: ctx.repoRoot });
        assert.equal(branch.stdout.trim(), 'refactor/mygo-desktop');

        const mainSha = runCmd('git', ['rev-parse', 'refs/heads/main'], { cwd: ctx.repoRoot });
        assert.equal(mainSha.stdout.trim(), MAIN_SHA);

        const docsSha = runCmd('git', ['rev-parse', 'refs/heads/docs/packaging-guide'], { cwd: ctx.repoRoot });
        assert.equal(docsSha.stdout.trim(), DOCS_BRANCH_SHA);

        const log = runCmd('git', ['log', 'main..HEAD', '--format=%H%x00%s%x00%b%x1e'], { cwd: ctx.repoRoot });
        assert.equal(log.status, 0);
        const commits = log.stdout.split('\x1e').map((s) => s.trim()).filter(Boolean);
        assert.ok(commits.length >= 1);
        for (const rec of commits) {
          const [sha, s, ...b] = rec.split('\x00');
          const parsed = parseCommitMessage(s, b.join('\x00'));
          assert.ok(parsed.valid, `Commit ${sha.slice(0, 7)} invalid: ${parsed.errors.join('; ')}`);
        }

        const trackedApk = runCmd('git', ['ls-files', '*.apk'], { cwd: ctx.repoRoot });
        assert.equal(trackedApk.stdout.trim(), '');

        assert.equal(fs.existsSync(path.join(ctx.repoRoot, 'electron')), false);
        assert.equal(fs.existsSync(path.join(ctx.repoRoot, 'electron-builder.yml')), false);

        for (const rel of ['README.md', 'docs/README.md', 'docs/build-and-packaging.md']) {
          const full = path.join(ctx.repoRoot, rel);
          const text = fs.readFileSync(full, 'utf8');
          assert.equal(scanBannedTokens(text).length, 0, `Banned token in ${rel}`);
          for (const target of extractMarkdownLinks(text)) {
            assert.ok(fs.existsSync(path.resolve(path.dirname(full), target)), `Broken link ${target} in ${rel}`);
          }
        }
      },
    },
    {
      id: 'T4-06',
      tier: 4,
      feature: 'F2+F7+F9',
      title: 'Fresh developer onboarding & documentation executability walkthrough',
      async run(ctx) {
        const goBin = resolveGoBin();
        const goVer = runCmd(goBin, ['version'], { cwd: ctx.repoRoot, env: goEnv() });
        assert.equal(goVer.status, 0);
        assert.match(goVer.stdout, /go1\.27\.4/);

        const goEnvRes = runCmd(goBin, ['env', 'CGO_ENABLED', 'GOPROXY'], {
          cwd: ctx.repoRoot,
          env: goEnv(),
        });
        assert.equal(goEnvRes.status, 0);
        const [cgo, goproxy] = goEnvRes.stdout.trim().split(/\r?\n/);
        assert.equal(cgo.trim(), '0');
        assert.ok(goproxy.includes('mirrors.aliyun.com/goproxy'));

        const npmReg = runCmd('npm', ['config', 'get', 'registry'], { cwd: ctx.repoRoot });
        assert.equal(npmReg.status, 0);
        assert.equal(npmReg.stdout.trim(), 'https://registry.npmmirror.com/');

        const typecheck = runCmd('pnpm', ['run', 'typecheck'], { cwd: ctx.repoRoot });
        assert.equal(typecheck.status, 0, typecheck.stderr || typecheck.stdout);

        const vitest = runCmd('pnpm', ['test', '--', '--run'], { cwd: ctx.repoRoot });
        assert.equal(vitest.status, 0, vitest.stderr || vitest.stdout);

        for (const rel of ['docs/README.md', 'docs/build-and-packaging.md']) {
          const text = fs.readFileSync(path.join(ctx.repoRoot, rel), 'utf8');
          assert.equal(/electron-builder|electron\/main\.cjs|app\.asar|win-unpacked/i.test(text), false);
          assert.ok(text.includes('mygo') || text.includes('MyGo'));
        }
      },
    },
  ];
}

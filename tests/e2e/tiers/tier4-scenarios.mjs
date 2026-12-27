import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import {
  EXPECTED_KEYFRAMES,
  assertVitestClean,
  extractMarkdownLinks,
  findDebDeliverable,
  releaseVersion,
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
        validateDebDeliverable(fs.readFileSync(debPath), releaseVersion(ctx.repoRoot));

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
          const probeTestSrc = path.join(probeDir, 't4_03_probe_test.go');
          const overlayPath = path.join(probeDir, 'overlay.json');
          const virtualTestDst = path.join(ctx.repoRoot, 'internal', 'store', 't4_03_e2e_probe_test.go');

          const probeGo = [
            'package store',
            '',
            'import (',
            '\t"os"',
            '\t"path/filepath"',
            '\t"testing"',
            '\t"time"',
            ')',
            '',
            'func TestE2E_T4_03_LegacyAndRecovery(t *testing.T) {',
            `\tbase := ${JSON.stringify(storeDir)}`,
            '\tif err := os.MkdirAll(base, 0o755); err != nil {',
            '\t\tt.Fatalf("mkdir base: %v", err)',
            '\t}',
            '\tlegacy := `{"schemaVersion":1,"decks":[{"id":"d1","name":"MDP"}],"cards":[{"id":"c1","deckId":"d1","cardType":"basic","front":"Q","back":"A"}]}`',
            '\tif err := os.WriteFile(filepath.Join(base, "dmplan-store.json"), []byte(legacy), 0o644); err != nil {',
            '\t\tt.Fatalf("seed legacy: %v", err)',
            '\t}',
            '\tfixed := time.Date(2026, 12, 1, 18, 0, 0, 0, time.UTC)',
            '\tst, err := New(Config{BaseDir: base, Now: func() time.Time { return fixed }})',
            '\tif err != nil {',
            '\t\tt.Fatalf("store.New: %v", err)',
            '\t}',
            '\tgot, err := st.Load()',
            '\tif err != nil || got == nil || *got != legacy {',
            '\t\tt.Fatalf("load legacy mismatch: got=%v err=%v", got, err)',
            '\t}',
            '\tv2 := `{"schemaVersion":1,"decks":[{"id":"d1","name":"MDP-v2"}],"cards":[]}`',
            '\tif _, err := st.Save(v2); err != nil {',
            '\t\tt.Fatalf("save v2: %v", err)',
            '\t}',
            '\tbak, err := os.ReadFile(st.BackupFilePath())',
            '\tif err != nil || string(bak) != legacy {',
            '\t\tt.Fatalf(".bak mismatch: %q err=%v", string(bak), err)',
            '\t}',
            '\tdaily := filepath.Join(st.BackupsDir(), "dmplan-2026-12-01.json")',
            '\tdailyBytes, err := os.ReadFile(daily)',
            '\tif err != nil || string(dailyBytes) != v2 {',
            '\t\tt.Fatalf("daily UTC snapshot mismatch: %q err=%v", string(dailyBytes), err)',
            '\t}',
            '\tif err := os.WriteFile(st.FilePath(), []byte("null"), 0o644); err != nil {',
            '\t\tt.Fatalf("write scalar null: %v", err)',
            '\t}',
            '\trec, err := st.Load()',
            '\tif err != nil || rec == nil || *rec != legacy {',
            '\t\tt.Fatalf("scalar primary recovery mismatch: rec=%v err=%v", rec, err)',
            '\t}',
            '\tif err := os.WriteFile(st.FilePath(), []byte("{corrupt"), 0o644); err != nil {',
            '\t\tt.Fatalf("corrupt primary: %v", err)',
            '\t}',
            '\tif err := os.WriteFile(daily, []byte("{truncated"), 0o644); err != nil {',
            '\t\tt.Fatalf("truncate daily: %v", err)',
            '\t}',
            '\tv3 := `{"schemaVersion":1,"decks":[{"id":"d1","name":"MDP-v3"}],"cards":[]}`',
            '\tif _, err := st.Save(v3); err != nil {',
            '\t\tt.Fatalf("save v3: %v", err)',
            '\t}',
            '\tbakAfter, err := os.ReadFile(st.BackupFilePath())',
            '\tif err != nil || string(bakAfter) != legacy {',
            '\t\tt.Fatalf("corrupt primary overwrote valid .bak: %q err=%v", string(bakAfter), err)',
            '\t}',
            '\thealedDaily, err := os.ReadFile(daily)',
            '\tif err != nil || string(healedDaily) != v3 {',
            '\t\tt.Fatalf("truncated daily snapshot not healed: %q err=%v", string(healedDaily), err)',
            '\t}',
            '}',
            '',
          ].join('\n');

          fs.writeFileSync(probeTestSrc, probeGo, 'utf8');
          fs.writeFileSync(
            overlayPath,
            JSON.stringify({ Replace: { [virtualTestDst]: probeTestSrc } }),
            'utf8'
          );

          const probeRes = runCmd(
            goBin,
            ['test', '-overlay', overlayPath, '-v', '-count=1', './internal/store', '-run', '^TestE2E_T4_03_LegacyAndRecovery$'],
            { cwd: ctx.repoRoot, env: goEnv() }
          );
          assert.equal(
            probeRes.status,
            0,
            `Go store legacy/recovery probe failed:\n${probeRes.stdout}\n${probeRes.stderr}`
          );
          assert.ok(
            probeRes.stdout.includes('PASS') && !/no tests to run/i.test(probeRes.stdout),
            `Expected PASS from Go store probe:\n${probeRes.stdout}`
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

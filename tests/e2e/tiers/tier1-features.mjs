import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {
  EXPECTED_API_METHODS_GO,
  EXPECTED_KEYFRAMES,
  assertVitestClean,
  extractMarkdownLinks,
  findDebDeliverable,
  releaseVersion,
  findElectronPackagesInLockfile,
  goEnv,
  isApkPath,
  parseCommitMessage,
  parseCssKeyframes,
  parseHtmlMetaCsp,
  resolveGoBin,
  runCmd,
  scanBannedTokens,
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

const BINARY_EXTENSIONS = new Set([
  '.png',
  '.ico',
  '.jpg',
  '.jpeg',
  '.webp',
  '.woff',
  '.woff2',
  '.ttf',
  '.eot',
  '.exe',
  '.deb',
  '.gz',
  '.zip',
  '.syso',
  '.asar',
]);

function getCommitLogMainToHead(repoRoot) {
  const res = runCmd('git', ['log', 'main..HEAD', '--format=%H%x00%s%x00%b%x1e'], {
    cwd: repoRoot,
  });
  assert.equal(res.status, 0, `git log main..HEAD failed: ${res.stderr}`);
  const records = res.stdout
    .split('\x1e')
    .map((r) => r.trim())
    .filter(Boolean);
  assert.ok(records.length >= 1, 'Expected at least 1 commit in main..HEAD');
  return records.map((rec) => {
    const [sha, subject, ...rest] = rec.split('\x00');
    return { sha, subject: subject || '', body: rest.join('\x00') };
  });
}

function runGoTestCached(ctx, pkgPattern) {
  ctx._goTestCache = ctx._goTestCache || new Map();
  if (ctx._goTestCache.has(pkgPattern)) {
    return ctx._goTestCache.get(pkgPattern);
  }
  const goBin = resolveGoBin();
  const res = runCmd(goBin, ['test', '-v', '-count=1', pkgPattern], {
    cwd: ctx.repoRoot,
    env: goEnv(),
  });
  ctx._goTestCache.set(pkgPattern, res);
  return res;
}

function runVitestCached(ctx) {
  if (ctx._vitestCache) return ctx._vitestCache;
  const res = runCmd('pnpm', ['test', '--', '--run'], { cwd: ctx.repoRoot });
  ctx._vitestCache = res;
  return res;
}

function runBuildWebCached(ctx) {
  if (ctx._buildWebCache) return ctx._buildWebCache;
  const res = runCmd('pnpm', ['run', 'build:web'], { cwd: ctx.repoRoot });
  ctx._buildWebCache = res;
  return res;
}

export function getTests() {
  return [
    // ==================== F1: Git Branch & Naming Compliance (6) ====================
    {
      id: 'T1-F1-01',
      tier: 1,
      feature: 'F1',
      title: 'Active branch is refactor/mygo-desktop branched from main',
      async run(ctx) {
        const branch = runCmd('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: ctx.repoRoot });
        assert.equal(branch.status, 0, branch.stderr);
        assert.equal(branch.stdout.trim(), 'refactor/mygo-desktop');

        const mainSha = runCmd('git', ['rev-parse', 'main'], { cwd: ctx.repoRoot });
        assert.equal(mainSha.status, 0, mainSha.stderr);
        const mergeBase = runCmd('git', ['merge-base', 'main', 'HEAD'], { cwd: ctx.repoRoot });
        assert.equal(mergeBase.status, 0, mergeBase.stderr);
        assert.equal(mergeBase.stdout.trim(), mainSha.stdout.trim());
      },
    },
    {
      id: 'T1-F1-02',
      tier: 1,
      feature: 'F1',
      title: 'main and docs/packaging-guide branches remain untouched',
      async run(ctx) {
        const mainRef = runCmd('git', ['rev-parse', 'refs/heads/main'], { cwd: ctx.repoRoot });
        assert.equal(mainRef.status, 0, mainRef.stderr);
        assert.equal(mainRef.stdout.trim(), MAIN_SHA);

        const docsRef = runCmd('git', ['rev-parse', 'refs/heads/docs/packaging-guide'], {
          cwd: ctx.repoRoot,
        });
        assert.equal(docsRef.status, 0, docsRef.stderr);
        assert.equal(docsRef.stdout.trim(), DOCS_BRANCH_SHA);

        const ahead = runCmd('git', ['rev-list', '--count', 'main..HEAD'], { cwd: ctx.repoRoot });
        assert.equal(ahead.status, 0, ahead.stderr);
        assert.ok(Number.parseInt(ahead.stdout.trim(), 10) >= 1, 'Expected commits ahead of main');
      },
    },
    {
      id: 'T1-F1-03',
      tier: 1,
      feature: 'F1',
      title: 'All new commits on refactor/mygo-desktop follow AGENT.md header format',
      async run(ctx) {
        const commits = getCommitLogMainToHead(ctx.repoRoot);
        for (const c of commits) {
          const parsed = parseCommitMessage(c.subject, c.body);
          assert.ok(
            parsed.valid,
            `Commit ${c.sha.slice(0, 7)} violates AGENT.md: ${parsed.errors.join('; ')}`
          );
        }
      },
    },
    {
      id: 'T1-F1-04',
      tier: 1,
      feature: 'F1',
      title: 'All new commits use valid multi--m bullet bodies with no literal \\n',
      async run(ctx) {
        const commits = getCommitLogMainToHead(ctx.repoRoot);
        for (const c of commits) {
          const parsed = parseCommitMessage(c.subject, c.body);
          assert.ok(parsed.valid, parsed.errors.join('; '));
        }
      },
    },
    {
      id: 'T1-F1-05',
      tier: 1,
      feature: 'F1',
      title: 'Zero banned legacy/competitor names in repo files',
      async run(ctx) {
        const tracked = runCmd('git', ['ls-files'], { cwd: ctx.repoRoot });
        assert.equal(tracked.status, 0, tracked.stderr);
        const diff = runCmd('git', ['diff', '--name-only', 'main..HEAD'], { cwd: ctx.repoRoot });
        const candidates = new Set(
          [...tracked.stdout.split(/\r?\n/), ...(diff.status === 0 ? diff.stdout.split(/\r?\n/) : [])]
            .map((s) => s.trim())
            .filter(Boolean)
        );

        for (const rel of candidates) {
          if (isApkPath(rel)) continue;
          const ext = path.extname(rel).toLowerCase();
          if (BINARY_EXTENSIONS.has(ext)) continue;
          const full = path.join(ctx.repoRoot, rel);
          if (!fs.existsSync(full)) continue;
          const text = fs.readFileSync(full, 'utf8');
          const hits = scanBannedTokens(text);
          assert.equal(
            hits.length,
            0,
            `Banned token(s) in ${rel}: ${hits.map((h) => h.token).join(', ')}`
          );
        }
      },
    },
    {
      id: 'T1-F1-06',
      tier: 1,
      feature: 'F1',
      title: '*.apk files ignored by Git and excluded from tracking/packaging',
      async run(ctx) {
        const gitignore = fs.readFileSync(path.join(ctx.repoRoot, '.gitignore'), 'utf8');
        assert.ok(gitignore.includes('*.apk'), '.gitignore must ignore *.apk');

        const trackedApk = runCmd('git', ['ls-files', '*.apk'], { cwd: ctx.repoRoot });
        assert.equal(trackedApk.status, 0, trackedApk.stderr);
        assert.equal(trackedApk.stdout.trim(), '', 'No *.apk files may be tracked by git');

        const diffRes = runCmd('git', ['diff', '--name-only', 'main..HEAD'], { cwd: ctx.repoRoot });
        assert.equal(diffRes.status, 0, diffRes.stderr);
        const diffApks = diffRes.stdout
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter((s) => isApkPath(s));
        assert.equal(diffApks.length, 0, 'No *.apk files may appear in main..HEAD diff');

        for (const outDir of ['build', 'dist']) {
          const fullDir = path.join(ctx.repoRoot, outDir);
          if (fs.existsSync(fullDir)) {
            const entries = fs.readdirSync(fullDir, { recursive: true });
            const apks = entries.filter((e) => isApkPath(e));
            assert.equal(apks.length, 0, `No *.apk files allowed in ${outDir}/`);
          }
        }
      },
    },

    // ==================== F2: Go Toolchain & Mirror Config (5) ====================
    {
      id: 'T1-F2-01',
      tier: 1,
      feature: 'F2',
      title: 'Go 1.27.4 binary present and reports go1.27.4 windows/amd64',
      async run(ctx) {
        const goBin = resolveGoBin();
        const res = runCmd(goBin, ['version'], { cwd: ctx.repoRoot, env: goEnv() });
        assert.equal(res.status, 0, `go version failed: ${res.stderr}`);
        assert.match(res.stdout, /go1\.27\.4\s+windows\/amd64/);
      },
    },
    {
      id: 'T1-F2-02',
      tier: 1,
      feature: 'F2',
      title: 'Go env configures CGO_ENABLED=0 and Aliyun GOPROXY',
      async run(ctx) {
        const goBin = resolveGoBin();
        const res = runCmd(goBin, ['env', 'CGO_ENABLED', 'GOPROXY', 'GOPATH'], {
          cwd: ctx.repoRoot,
          env: goEnv(),
        });
        assert.equal(res.status, 0, res.stderr);
        const lines = res.stdout.trim().split(/\r?\n/);
        assert.equal(lines[0].trim(), '0', 'CGO_ENABLED must be 0');
        assert.ok(lines[1].includes('https://mirrors.aliyun.com/goproxy/'), `Unexpected GOPROXY: ${lines[1]}`);
        assert.ok((lines[2] || '').trim().length > 0, 'GOPATH must be configured');
      },
    },
    {
      id: 'T1-F2-03',
      tier: 1,
      feature: 'F2',
      title: 'npm registry mirror configured to npmmirror.com',
      async run(ctx) {
        const npmrc = fs.readFileSync(path.join(ctx.repoRoot, '.npmrc'), 'utf8');
        assert.ok(
          npmrc.includes('registry=https://registry.npmmirror.com/'),
          '.npmrc missing registry=https://registry.npmmirror.com/'
        );
        const res = runCmd('npm', ['config', 'get', 'registry'], { cwd: ctx.repoRoot });
        assert.equal(res.status, 0, res.stderr);
        assert.equal(res.stdout.trim(), 'https://registry.npmmirror.com/');
      },
    },
    {
      id: 'T1-F2-04',
      tier: 1,
      feature: 'F2',
      title: 'go.mod & go.sum pin Go 1.27+ and github.com/egoist/mygo v0.10.0',
      async run(ctx) {
        const goModPath = path.join(ctx.repoRoot, 'go.mod');
        const goSumPath = path.join(ctx.repoRoot, 'go.sum');
        assert.ok(fs.existsSync(goModPath), 'go.mod missing');
        assert.ok(fs.existsSync(goSumPath), 'go.sum missing');
        const goMod = fs.readFileSync(goModPath, 'utf8');
        const goSum = fs.readFileSync(goSumPath, 'utf8');
        assert.match(goMod, /^go 1\.27(\.\d+)?/m);
        assert.ok(goMod.includes('github.com/egoist/mygo v0.10.0'), 'go.mod must require mygo v0.10.0');
        assert.ok(goSum.includes('github.com/egoist/mygo v0.10.0'), 'go.sum must include mygo v0.10.0');
        assert.ok(!/wails|webview\/webview_go/i.test(goMod), 'CGO webview dependencies forbidden');
      },
    },
    {
      id: 'T1-F2-05',
      tier: 1,
      feature: 'F2',
      title: 'mygo-cli 0.10.0 and mygo-runtime 0.10.0 configured & callable',
      async run(ctx) {
        const pkg = JSON.parse(fs.readFileSync(path.join(ctx.repoRoot, 'package.json'), 'utf8'));
        const allDeps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
        assert.ok(String(allDeps['mygo-cli'] || '').includes('0.10.0'), 'package.json missing mygo-cli 0.10.0');
        assert.ok(
          String(allDeps['mygo-runtime'] || '').includes('0.10.0'),
          'package.json missing mygo-runtime 0.10.0'
        );

        const lock = fs.readFileSync(path.join(ctx.repoRoot, 'pnpm-lock.yaml'), 'utf8');
        assert.match(lock, /mygo-cli@0\.10\.0\b/, 'pnpm-lock.yaml missing mygo-cli@0.10.0');
        assert.match(lock, /mygo-runtime@0\.10\.0\b/, 'pnpm-lock.yaml missing mygo-runtime@0.10.0');

        const cliRes = runCmd('pnpm', ['exec', 'mygo', 'version'], { cwd: ctx.repoRoot });
        assert.equal(cliRes.status, 0, `pnpm exec mygo version failed: ${cliRes.stderr}`);
        assert.ok(cliRes.stdout.includes('0.10.0'), `Expected 0.10.0 in mygo version: ${cliRes.stdout}`);
      },
    },

    // ==================== F3: Pure-Go MyGo WebView Host (6) ====================
    {
      id: 'T1-F3-01',
      tier: 1,
      feature: 'F3',
      title: 'Windows DMplan.exe exists & PE64 AMD64 GUI header valid',
      async run(ctx) {
        const exePath = path.join(ctx.repoRoot, 'build', 'windows-amd64', 'DMplan.exe');
        assert.ok(fs.existsSync(exePath), `Missing ${exePath}`);
        const buf = fs.readFileSync(exePath);
        validatePE64Deliverable(buf);
      },
    },
    {
      id: 'T1-F3-02',
      tier: 1,
      feature: 'F3',
      title: 'Windows .exe is pure Go (CGO_ENABLED=0) without MinGW/CGO DLLs',
      async run(ctx) {
        const exePath = path.join(ctx.repoRoot, 'build', 'windows-amd64', 'DMplan.exe');
        assert.ok(fs.existsSync(exePath), `Missing ${exePath}`);
        const pe = validatePE64Deliverable(fs.readFileSync(exePath));
        assert.ok(pe.rsrcHasDMplan, '.rsrc must include DMplan / MyGoIdentifier metadata');
        assert.ok(pe.rsrcHasPerMonitorV2, '.rsrc must include PerMonitorV2 manifest');
      },
    },
    {
      id: 'T1-F3-03',
      tier: 1,
      feature: 'F3',
      title: 'Windows .exe achieves WebView footprint reduction (~10-25MB vs ~110MB)',
      async run(ctx) {
        const winDir = path.join(ctx.repoRoot, 'build', 'windows-amd64');
        const exePath = path.join(winDir, 'DMplan.exe');
        assert.ok(fs.existsSync(exePath), `Missing ${exePath}`);
        const size = fs.statSync(exePath).size;
        assert.ok(size > 2 * 1024 * 1024, `DMplan.exe unexpectedly small (${size} bytes)`);
        assert.ok(size < 40 * 1024 * 1024, `DMplan.exe exceeds 40MB footprint budget (${size} bytes)`);
        assert.ok(!fs.existsSync(path.join(winDir, 'electron.exe')), 'electron.exe must not exist');
        assert.ok(!fs.existsSync(path.join(winDir, 'resources', 'app.asar')), 'app.asar must not exist');
      },
    },
    {
      id: 'T1-F3-04',
      tier: 1,
      feature: 'F3',
      title: '--smoke-test --smoke-out=<tmp> launches and exits cleanly',
      async run(ctx) {
        const exePath = path.join(ctx.repoRoot, 'build', 'windows-amd64', 'DMplan.exe');
        assert.ok(fs.existsSync(exePath), `Missing ${exePath}`);
        await withTempDir('dmplan-smoke-', async (tmpDir) => {
          const res = runCmd(exePath, ['--smoke-test', `--smoke-out=${tmpDir}`], {
            cwd: ctx.repoRoot,
            timeout: 30_000,
          });
          assert.equal(res.status, 0, `DMplan.exe --smoke-test failed (${res.status}): ${res.stderr}`);
          assert.ok(!/panic:/i.test(res.stderr), `Go panic in stderr: ${res.stderr}`);
        });
      },
    },
    {
      id: 'T1-F3-05',
      tier: 1,
      feature: 'F3',
      title: '--smoke-test serves embedded frontend into isolated smoke-userdata',
      async run(ctx) {
        const exePath = path.join(ctx.repoRoot, 'build', 'windows-amd64', 'DMplan.exe');
        assert.ok(fs.existsSync(exePath), `Missing ${exePath}`);
        await withTempDir('dmplan-smoke-', async (tmpDir) => {
          const res = runCmd(exePath, ['--smoke-test', `--smoke-out=${tmpDir}`], {
            cwd: ctx.repoRoot,
            timeout: 30_000,
          });
          assert.equal(res.status, 0, `DMplan.exe --smoke-test failed: ${res.stderr}`);
          validateSmokeReport(tmpDir, ctx.repoRoot);
        });
      },
    },
    {
      id: 'T1-F3-06',
      tier: 1,
      feature: 'F3',
      title: 'Host window & single-instance configuration compliance',
      async run(ctx) {
        const mainGoPath = path.join(ctx.repoRoot, 'main.go');
        assert.ok(fs.existsSync(mainGoPath), 'main.go missing');
        const mainGo = fs.readFileSync(mainGoPath, 'utf8');
        assert.ok(mainGo.includes('"DMplan"'), 'main.go must configure app/window name "DMplan"');
        assert.ok(mainGo.includes(`"${releaseVersion(ctx.repoRoot)}"`), 'main.go must configure the current package version');
        assert.ok(mainGo.includes('1380') && mainGo.includes('880'), 'Window default size 1380x880 missing');
        assert.ok(mainGo.includes('980') && mainGo.includes('660'), 'Window min size 980x660 missing');
        assert.ok(mainGo.toUpperCase().includes('#F6F8FA'), 'Window background #F6F8FA missing');
        assert.ok(mainGo.includes('RequestSingleInstanceLock'), 'Single-instance lock missing');
        assert.ok(mainGo.includes('mygo.Bind'), 'mygo.Bind registration missing');
      },
    },

    // ==================== F4: Store Compatibility & Integrity (7) ====================
    {
      id: 'T1-F4-01',
      tier: 1,
      feature: 'F4',
      title: 'go test -v -count=1 ./internal/store/... passes with CGO_ENABLED=0',
      async run(ctx) {
        const res = runGoTestCached(ctx, './internal/store/...');
        assert.equal(res.status, 0, `go test ./internal/store/... failed:\n${res.stdout}\n${res.stderr}`);
        assert.ok(res.stdout.includes('PASS'), 'Expected PASS in go test output');
      },
    },
    {
      id: 'T1-F4-02',
      tier: 1,
      feature: 'F4',
      title: 'Store path resolution matches Windows %APPDATA% and Linux ~/.config',
      async run(ctx) {
        const storeGo = fs.readFileSync(path.join(ctx.repoRoot, 'internal', 'store', 'store.go'), 'utf8');
        assert.ok(storeGo.includes('UserConfigDir'), 'store.go must resolve OS config dir via os.UserConfigDir');
        assert.ok(storeGo.includes('DMplan'), 'store.go must scope dir to DMplan');
        assert.ok(storeGo.includes('dmplan-store.json'), 'store.go must use dmplan-store.json');
        const res = runGoTestCached(ctx, './internal/store/...');
        assert.equal(res.status, 0, res.stderr || res.stdout);
      },
    },
    {
      id: 'T1-F4-03',
      tier: 1,
      feature: 'F4',
      title: 'Primary read & .bak fallback on missing/corrupt dmplan-store.json',
      async run(ctx) {
        const storeGo = fs.readFileSync(path.join(ctx.repoRoot, 'internal', 'store', 'store.go'), 'utf8');
        assert.ok(storeGo.includes('.bak'), 'store.go must support .bak fallback');
        const testGo = fs.readFileSync(path.join(ctx.repoRoot, 'internal', 'store', 'store_test.go'), 'utf8');
        assert.ok(/bak|fallback/i.test(testGo), 'store_test.go must test .bak fallback');
        const res = runGoTestCached(ctx, './internal/store/...');
        assert.equal(res.status, 0, res.stderr || res.stdout);
      },
    },
    {
      id: 'T1-F4-04',
      tier: 1,
      feature: 'F4',
      title: 'Atomic .tmp write, .bak rotation & Windows lock fallback',
      async run(ctx) {
        const storeGo = fs.readFileSync(path.join(ctx.repoRoot, 'internal', 'store', 'store.go'), 'utf8');
        assert.ok(storeGo.includes('.tmp'), 'store.go must write atomic .tmp staging file');
        assert.ok(storeGo.includes('Rename') && storeGo.includes('Remove'), 'store.go must implement rename + lock copy fallback');
        const res = runGoTestCached(ctx, './internal/store/...');
        assert.equal(res.status, 0, res.stderr || res.stdout);
      },
    },
    {
      id: 'T1-F4-05',
      tier: 1,
      feature: 'F4',
      title: 'Daily UTC backups/dmplan-YYYY-MM-DD.json snapshot creation',
      async run(ctx) {
        const storeGo = fs.readFileSync(path.join(ctx.repoRoot, 'internal', 'store', 'store.go'), 'utf8');
        assert.ok(storeGo.includes('backups'), 'store.go must create backups directory');
        assert.ok(storeGo.includes('UTC()') && storeGo.includes('2006-01-02'), 'store.go must format UTC YYYY-MM-DD daily backup');
        const res = runGoTestCached(ctx, './internal/store/...');
        assert.equal(res.status, 0, res.stderr || res.stdout);
      },
    },
    {
      id: 'T1-F4-06',
      tier: 1,
      feature: 'F4',
      title: 'Pure empty workspace schema on first launch',
      async run(ctx) {
        const res = runGoTestCached(ctx, './internal/store/...');
        assert.equal(res.status, 0, res.stderr || res.stdout);
        const seedTs = fs.readFileSync(path.join(ctx.repoRoot, 'src', 'core', 'seedData.ts'), 'utf8');
        assert.ok(seedTs.includes('export function createEmptyDatabase'), 'createEmptyDatabase missing');
        for (const key of ['schemaVersion: 1', 'decks: []', 'cards: []', 'documents: []', 'reviewLogs: []', 'tasks: []', 'focusSessions: []']) {
          assert.ok(seedTs.includes(key), `createEmptyDatabase missing ${key}`);
        }
      },
    },
    {
      id: 'T1-F4-07',
      tier: 1,
      feature: 'F4',
      title: 'Legacy Electron DMplanDatabase fixture compatibility',
      async run(ctx) {
        const storageTs = fs.readFileSync(path.join(ctx.repoRoot, 'src', 'core', 'storage.ts'), 'utf8');
        assert.ok(
          storageTs.includes('Array.isArray(parsed.decks)') &&
            storageTs.includes('Array.isArray(parsed.cards)') &&
            storageTs.includes('migrateDatabaseIfNeeded'),
          'storage.ts must preserve migrateDatabaseIfNeeded compatibility'
        );
        const res = runGoTestCached(ctx, './internal/store/...');
        assert.equal(res.status, 0, res.stderr || res.stdout);
      },
    },

    // ==================== F5: Typed IPC Bindings (mygo.Bind) (6) ====================
    {
      id: 'T1-F5-01',
      tier: 1,
      feature: 'F5',
      title: 'go test -v -count=1 ./internal/app/... passes with CGO_ENABLED=0',
      async run(ctx) {
        const res = runGoTestCached(ctx, './internal/app/...');
        assert.equal(res.status, 0, `go test ./internal/app/... failed:\n${res.stdout}\n${res.stderr}`);
        assert.ok(res.stdout.includes('PASS'), 'Expected PASS in go test output');
      },
    },
    {
      id: 'T1-F5-02',
      tier: 1,
      feature: 'F5',
      title: 'DMplanAPI exposes all 6 required IPC methods in Go',
      async run(ctx) {
        const serviceGo = fs.readFileSync(path.join(ctx.repoRoot, 'internal', 'app', 'service.go'), 'utf8');
        for (const method of EXPECTED_API_METHODS_GO) {
          assert.match(
            serviceGo,
            new RegExp(`func\\s*\\([^)]*DMplanAPI[^)]*\\)\\s*${method}\\s*\\(`),
            `DMplanAPI missing Go method ${method}`
          );
        }
      },
    },
    {
      id: 'T1-F5-03',
      tier: 1,
      feature: 'F5',
      title: 'Generated src/mygo.ts matches mygo generate v0.10.0 contract',
      async run(ctx) {
        const mygoTsPath = path.join(ctx.repoRoot, 'src', 'mygo.ts');
        assert.ok(fs.existsSync(mygoTsPath), 'Missing generated src/mygo.ts');
        validateGeneratedMygoTs(fs.readFileSync(mygoTsPath, 'utf8'));
      },
    },
    {
      id: 'T1-F5-04',
      tier: 1,
      feature: 'F5',
      title: 'GetPlatformInfo contract returns isElectron: false and valid MyGo metadata',
      async run(ctx) {
        const serviceGo = fs.readFileSync(path.join(ctx.repoRoot, 'internal', 'app', 'service.go'), 'utf8');
        assert.ok(serviceGo.includes('IsElectron') && serviceGo.includes('false'), 'GetPlatformInfo must set IsElectron: false');
        const res = runGoTestCached(ctx, './internal/app/...');
        assert.equal(res.status, 0, res.stderr || res.stdout);
      },
    },
    {
      id: 'T1-F5-05',
      tier: 1,
      feature: 'F5',
      title: 'LoadDatabase, SaveDatabase, and OpenDataFolder IPC round-trip',
      async run(ctx) {
        const testGo = fs.readFileSync(path.join(ctx.repoRoot, 'internal', 'app', 'service_test.go'), 'utf8');
        assert.ok(testGo.includes('LoadDatabase') && testGo.includes('SaveDatabase'), 'service_test.go must verify LoadDatabase & SaveDatabase');
        const res = runGoTestCached(ctx, './internal/app/...');
        assert.equal(res.status, 0, res.stderr || res.stdout);
      },
    },
    {
      id: 'T1-F5-06',
      tier: 1,
      feature: 'F5',
      title: 'ExportFile & ImportFile typed options/result contract alignment',
      async run(ctx) {
        const mygoTs = fs.readFileSync(path.join(ctx.repoRoot, 'src', 'mygo.ts'), 'utf8');
        const modelsTs = fs.readFileSync(path.join(ctx.repoRoot, 'src', 'types', 'models.ts'), 'utf8');
        for (const field of ['canceled', 'filePath', 'files']) {
          assert.ok(mygoTs.includes(field) && modelsTs.includes(field), `Type mismatch on field "${field}"`);
        }
        assert.ok(mygoTs.includes('exportFile') && mygoTs.includes('importFile'));
      },
    },

    // ==================== F6: Frontend Preservation & Bridge (6) ====================
    {
      id: 'T1-F6-01',
      tier: 1,
      feature: 'F6',
      title: 'Vitest & tsc completely isolate tests/e2e/*.mjs',
      async run(ctx) {
        const viteCfg = fs.readFileSync(path.join(ctx.repoRoot, 'vite.config.ts'), 'utf8');
        assert.ok(viteCfg.includes("'tests/**/*.test.ts'") && viteCfg.includes("'tests/**/*.test.tsx'"));

        const e2eFiles = walkSafeFiles(path.join(ctx.repoRoot, 'tests', 'e2e'), { skipDirs: [] });
        const badFiles = e2eFiles.filter((f) => /\.(ts|tsx|test\..*)$/i.test(f));
        assert.equal(badFiles.length, 0, `Forbidden TS/test files in tests/e2e/: ${badFiles.join(', ')}`);

        const vitestRes = runVitestCached(ctx);
        assert.equal(vitestRes.status, 0, `pnpm test -- --run failed:\n${vitestRes.stdout}\n${vitestRes.stderr}`);
        assertVitestClean(vitestRes.stdout, 2);
      },
    },
    {
      id: 'T1-F6-02',
      tier: 1,
      feature: 'F6',
      title: 'pnpm run build:web succeeds and emits offline dist/ with KaTeX fonts',
      async run(ctx) {
        const res = runBuildWebCached(ctx);
        assert.equal(res.status, 0, `pnpm run build:web failed:\n${res.stdout}\n${res.stderr}`);
        const distDir = path.join(ctx.repoRoot, 'dist');
        const distHtml = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
        assert.ok(fs.existsSync(path.join(distDir, 'dmplan-icon.svg')), 'dist/dmplan-icon.svg missing');
        assert.ok(!/https?:\/\/[^\s"'<>]+\.(js|css)/i.test(distHtml), 'dist/index.html must have zero external CDN scripts/styles');
        assert.ok(distHtml.includes('./assets/'), 'dist/index.html must emit ./assets/ relative paths');

        const assets = fs.readdirSync(path.join(distDir, 'assets'));
        const katexFonts = assets.filter((f) => /^KaTeX_.*\.(woff2|woff|ttf)$/i.test(f));
        assert.ok(katexFonts.length >= 50, `Expected >= 50 KaTeX fonts in dist/assets/, got ${katexFonts.length}`);
      },
    },
    {
      id: 'T1-F6-03',
      tier: 1,
      feature: 'F6',
      title: 'index.html preserves strict CSP and metadata',
      async run(ctx) {
        const srcHtml = fs.readFileSync(path.join(ctx.repoRoot, 'index.html'), 'utf8');
        const csp = parseHtmlMetaCsp(srcHtml);
        assert.ok(csp, 'index.html missing CSP meta tag');
        const scriptSrc = csp.directives.get('script-src') || [];
        assert.ok(scriptSrc.includes("'self'"), "script-src must include 'self'");
        assert.ok(!scriptSrc.includes("'unsafe-eval'") && !scriptSrc.includes("'unsafe-inline'") && !scriptSrc.includes('*'));
        const fontSrc = csp.directives.get('font-src') || [];
        assert.ok(fontSrc.includes("'self'"), "font-src must include 'self'");
        assert.ok(srcHtml.includes('<title>DMplan — 智能学习与间隔重复复习工作台</title>'));
        assert.ok(srcHtml.includes('href="./dmplan-icon.svg"'));
      },
    },
    {
      id: 'T1-F6-04',
      tier: 1,
      feature: 'F6',
      title: 'src/styles/app.css preserves all 22 @keyframes & AnimatedNumber preserves rAF',
      async run(ctx) {
        const css = fs.readFileSync(path.join(ctx.repoRoot, 'src', 'styles', 'app.css'), 'utf8');
        const { keyframes } = parseCssKeyframes(css);
        const keyframeSet = new Set(keyframes);
        for (const name of EXPECTED_KEYFRAMES) {
          assert.ok(keyframeSet.has(name), `app.css missing @keyframes ${name}`);
        }
        const animTsx = fs.readFileSync(path.join(ctx.repoRoot, 'src', 'components', 'AnimatedNumber.tsx'), 'utf8');
        assert.ok(animTsx.includes('requestAnimationFrame'));
        assert.ok(animTsx.includes('cancelAnimationFrame'));
        assert.ok(animTsx.includes('prefers-reduced-motion: reduce'));
      },
    },
    {
      id: 'T1-F6-05',
      tier: 1,
      feature: 'F6',
      title: 'Storage & UI bridge supports MyGo bindings while preserving localStorage/Web fallbacks',
      async run(ctx) {
        const storageTs = fs.readFileSync(path.join(ctx.repoRoot, 'src', 'core', 'storage.ts'), 'utf8');
        assert.ok(storageTs.includes("WEB_STORAGE_KEY = 'dmplan_database_v1'"));
        assert.ok(storageTs.includes('window.localStorage'));
        assert.ok(storageTs.includes('DMplanAPI') || storageTs.includes('dmplanAPI'));

        const appTsx = fs.readFileSync(path.join(ctx.repoRoot, 'src', 'App.tsx'), 'utf8');
        assert.ok(appTsx.includes('downloadTextFallback'));

        const editorTsx = fs.readFileSync(path.join(ctx.repoRoot, 'src', 'components', 'CardEditorStudio.tsx'), 'utf8');
        assert.ok(editorTsx.includes('type="file"'));
        const settingsTsx = fs.readFileSync(path.join(ctx.repoRoot, 'src', 'components', 'SettingsDataView.tsx'), 'utf8');
        assert.ok(settingsTsx.includes('type="file"'));
      },
    },
    {
      id: 'T1-F6-06',
      tier: 1,
      feature: 'F6',
      title: 'mygo.config.ts avoids dist/ collision (out: "build", frontendDist: "dist")',
      async run(ctx) {
        const cfgPath = path.join(ctx.repoRoot, 'mygo.config.ts');
        assert.ok(fs.existsSync(cfgPath), 'Missing mygo.config.ts');
        const cfg = fs.readFileSync(cfgPath, 'utf8');
        assert.match(cfg, /out\s*:\s*['"]build['"]/);
        assert.match(cfg, /frontendDist\s*:\s*['"]dist['"]/);
        assert.ok(cfg.includes('src/mygo.ts'), 'mygo.config.ts should configure bindings output src/mygo.ts');
      },
    },

    // ==================== F7: Complete Electron Removal (6) ====================
    {
      id: 'T1-F7-01',
      tier: 1,
      feature: 'F7',
      title: 'Electron source directory and builder config deleted',
      async run(ctx) {
        assert.equal(fs.existsSync(path.join(ctx.repoRoot, 'electron')), false, 'electron/ directory must be deleted');
        assert.equal(
          fs.existsSync(path.join(ctx.repoRoot, 'electron-builder.yml')),
          false,
          'electron-builder.yml must be deleted'
        );
      },
    },
    {
      id: 'T1-F7-02',
      tier: 1,
      feature: 'F7',
      title: 'package.json purged of Electron deps, main, and Electron scripts',
      async run(ctx) {
        const pkg = JSON.parse(fs.readFileSync(path.join(ctx.repoRoot, 'package.json'), 'utf8'));
        assert.ok(!String(pkg.main || '').includes('electron'), 'package.json main must not reference electron');
        const allDeps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
        assert.equal(allDeps.electron, undefined, 'electron must be removed from package.json');
        assert.equal(allDeps['electron-builder'], undefined, 'electron-builder must be removed from package.json');
        for (const [name, cmd] of Object.entries(pkg.scripts || {})) {
          assert.ok(
            !/\belectron\b|\belectron-builder\b/i.test(cmd),
            `Script "${name}" still references Electron: ${cmd}`
          );
        }
      },
    },
    {
      id: 'T1-F7-03',
      tier: 1,
      feature: 'F7',
      title: 'pnpm-lock.yaml contains zero Electron packages',
      async run(ctx) {
        const lock = fs.readFileSync(path.join(ctx.repoRoot, 'pnpm-lock.yaml'), 'utf8');
        const electronPkgs = findElectronPackagesInLockfile(lock);
        assert.deepEqual(
          electronPkgs,
          [],
          `pnpm-lock.yaml still contains Electron packages: ${electronPkgs.join(', ')}`
        );
      },
    },
    {
      id: 'T1-F7-04',
      tier: 1,
      feature: 'F7',
      title: 'pnpm-workspace.yaml and .npmrc purged of Electron config',
      async run(ctx) {
        const ws = fs.readFileSync(path.join(ctx.repoRoot, 'pnpm-workspace.yaml'), 'utf8');
        assert.ok(!/\belectron\b/i.test(ws), 'pnpm-workspace.yaml still contains electron');
        const npmrc = fs.readFileSync(path.join(ctx.repoRoot, '.npmrc'), 'utf8');
        assert.ok(!/electron_mirror|electron_builder_binaries_mirror/i.test(npmrc), '.npmrc still has Electron mirrors');
        assert.ok(npmrc.includes('registry=https://registry.npmmirror.com/'));
      },
    },
    {
      id: 'T1-F7-05',
      tier: 1,
      feature: 'F7',
      title: 'scripts/ contains zero Electron packaging/launch references',
      async run(ctx) {
        const scriptsDir = path.join(ctx.repoRoot, 'scripts');
        assert.ok(fs.existsSync(scriptsDir), 'Missing scripts/ directory');
        for (const rel of walkSafeFiles(scriptsDir, { skipDirs: ['__pycache__'] })) {
          if (/\.py[cod]$/i.test(rel)) continue;
          const text = fs.readFileSync(path.join(scriptsDir, rel), 'utf8');
          assert.equal(
            /electron-builder|ELECTRON_MIRROR|ELECTRON_BUILDER_BINARIES_MIRROR|app\.asar|win-unpacked|chrome-sandbox|\belectron\b/i.test(
              text
            ),
            false,
            `scripts/${rel} still contains Electron references`
          );
        }
      },
    },
    {
      id: 'T1-F7-06',
      tier: 1,
      feature: 'F7',
      title: 'src/ and Vitest tests/ contain zero Electron APIs',
      async run(ctx) {
        const srcFiles = walkSafeFiles(path.join(ctx.repoRoot, 'src'), { skipDirs: [] });
        const testFiles = fs
          .readdirSync(path.join(ctx.repoRoot, 'tests'))
          .filter((f) => /\.test\.(ts|tsx)$/i.test(f))
          .map((f) => path.join('tests', f));

        for (const rel of [...srcFiles.map((f) => path.join('src', f)), ...testFiles]) {
          const text = fs.readFileSync(path.join(ctx.repoRoot, rel), 'utf8');
          assert.equal(
            /window\.electron|ipcRenderer|require\(['"]electron['"]\)|process\.versions\.electron|isElectron:\s*true/.test(
              text
            ),
            false,
            `${rel} contains Electron API references`
          );
        }
      },
    },

    // ==================== F8: Windows & Linux Deliverables (7) ====================
    {
      id: 'T1-F8-01',
      tier: 1,
      feature: 'F8',
      title: 'Linux amd64 ELF64 header & architecture valid',
      async run(ctx) {
        const binPath = path.join(ctx.repoRoot, 'build', 'linux-amd64', 'dmplan');
        assert.ok(fs.existsSync(binPath), `Missing ${binPath}`);
        const elf = validateELF64Deliverable(fs.readFileSync(binPath), { requireDynamic: true });
        assert.equal(elf.eMachine, 0x3e);
      },
    },
    {
      id: 'T1-F8-02',
      tier: 1,
      feature: 'F8',
      title: 'Linux amd64 ELF64 is pure-Go CGO_ENABLED=0 binary (static or purego glibc dlopen)',
      async run(ctx) {
        const binPath = path.join(ctx.repoRoot, 'build', 'linux-amd64', 'dmplan');
        assert.ok(fs.existsSync(binPath), `Missing ${binPath}`);
        const stat = fs.statSync(binPath);
        assert.ok(stat.size > 2 * 1024 * 1024 && stat.size < 40 * 1024 * 1024, `Unexpected Linux binary size ${stat.size}`);
        validateELF64Deliverable(fs.readFileSync(binPath), { requireDynamic: true });
      },
    },
    {
      id: 'T1-F8-03',
      tier: 1,
      feature: 'F8',
      title: '.deb ar archive structure & debian-binary valid',
      async run(ctx) {
        const debPath = findDebDeliverable(path.join(ctx.repoRoot, 'build', 'linux-amd64'));
        assert.ok(debPath, 'Missing build/linux-amd64/dmplan_*_amd64.deb');
        validateDebDeliverable(fs.readFileSync(debPath));
      },
    },
    {
      id: 'T1-F8-04',
      tier: 1,
      feature: 'F8',
      title: '.deb control.tar.gz metadata & WebKitGTK Depends valid',
      async run(ctx) {
        const debPath = findDebDeliverable(path.join(ctx.repoRoot, 'build', 'linux-amd64'));
        assert.ok(debPath, 'Missing build/linux-amd64/dmplan_*_amd64.deb');
        const { control } = validateDebDeliverable(fs.readFileSync(debPath), releaseVersion(ctx.repoRoot));
        assert.equal(control.Package, 'dmplan');
      },
    },
    {
      id: 'T1-F8-05',
      tier: 1,
      feature: 'F8',
      title: '.deb md5sums matches every regular file in data.tar.gz',
      async run(ctx) {
        const debPath = findDebDeliverable(path.join(ctx.repoRoot, 'build', 'linux-amd64'));
        assert.ok(debPath, 'Missing build/linux-amd64/dmplan_*_amd64.deb');
        const { md5Map } = validateDebDeliverable(fs.readFileSync(debPath));
        assert.ok(md5Map.size >= 4, 'Expected at least 4 checksummed files in md5sums');
      },
    },
    {
      id: 'T1-F8-06',
      tier: 1,
      feature: 'F8',
      title: '.deb data.tar.gz contains executable 0755 ELF64 binary & .desktop',
      async run(ctx) {
        const debPath = findDebDeliverable(path.join(ctx.repoRoot, 'build', 'linux-amd64'));
        assert.ok(debPath, 'Missing build/linux-amd64/dmplan_*_amd64.deb');
        const { dataMap, desktop } = validateDebDeliverable(fs.readFileSync(debPath));
        assert.ok(dataMap.has('opt/dmplan/dmplan'));
        assert.equal(desktop.Name, 'DMplan');
      },
    },
    {
      id: 'T1-F8-07',
      tier: 1,
      feature: 'F8',
      title: '.deb data.tar.gz contains valid 256x256 & 512x512 PNG icons',
      async run(ctx) {
        const debPath = findDebDeliverable(path.join(ctx.repoRoot, 'build', 'linux-amd64'));
        assert.ok(debPath, 'Missing build/linux-amd64/dmplan_*_amd64.deb');
        const { dataMap } = validateDebDeliverable(fs.readFileSync(debPath));
        assert.ok(dataMap.has('usr/share/icons/hicolor/256x256/apps/dmplan.png'));
        assert.ok(dataMap.has('usr/share/icons/hicolor/512x512/apps/dmplan.png'));
      },
    },

    // ==================== F9: Documentation Updates (5) ====================
    {
      id: 'T1-F9-01',
      tier: 1,
      feature: 'F9',
      title: 'README.md updated for MyGo desktop architecture and directory tree',
      async run(ctx) {
        const readme = fs.readFileSync(path.join(ctx.repoRoot, 'README.md'), 'utf8');
        assert.match(readme, /mygo/i);
        assert.ok(readme.includes('1.27') || readme.includes('mygo.config.ts') || readme.includes('main.go'));
        assert.ok(!readme.includes('electron/main.cjs'));
        assert.ok(readme.includes('dmplan-store.json'));
      },
    },
    {
      id: 'T1-F9-02',
      tier: 1,
      feature: 'F9',
      title: 'docs/README.md updated with MyGo build quick commands',
      async run(ctx) {
        const docReadme = fs.readFileSync(path.join(ctx.repoRoot, 'docs', 'README.md'), 'utf8');
        assert.ok(docReadme.includes('build-and-packaging.md'));
        assert.ok(docReadme.includes('build/') || docReadme.includes('mygo'));
        assert.ok(!/electron-builder/i.test(docReadme));
      },
    },
    {
      id: 'T1-F9-03',
      tier: 1,
      feature: 'F9',
      title: 'docs/build-and-packaging.md documents complete MyGo v0.10.0 toolchain & packaging',
      async run(ctx) {
        const doc = fs.readFileSync(path.join(ctx.repoRoot, 'docs', 'build-and-packaging.md'), 'utf8');
        for (const reqToken of ['1.27.4', 'CGO_ENABLED=0', 'mirrors.aliyun.com/goproxy', 'npmmirror.com', '0.10.0', '--smoke-test', 'build/']) {
          assert.ok(doc.includes(reqToken), `docs/build-and-packaging.md missing "${reqToken}"`);
        }
      },
    },
    {
      id: 'T1-F9-04',
      tier: 1,
      feature: 'F9',
      title: 'Zero stale Electron-only instructions across all three docs',
      async run(ctx) {
        for (const rel of ['README.md', 'docs/README.md', 'docs/build-and-packaging.md']) {
          const text = fs.readFileSync(path.join(ctx.repoRoot, rel), 'utf8');
          assert.equal(
            /electron-builder|electron\/main\.cjs|electron\/preload\.cjs|app\.asar|electron_mirror|electron-v34\.5\.8|win-unpacked|pnpm exec electron/i.test(
              text
            ),
            false,
            `${rel} contains stale Electron instructions`
          );
        }
      },
    },
    {
      id: 'T1-F9-05',
      tier: 1,
      feature: 'F9',
      title: 'Documentation Markdown links and banned-name hygiene pass',
      async run(ctx) {
        for (const rel of ['README.md', 'docs/README.md', 'docs/build-and-packaging.md']) {
          const fullPath = path.join(ctx.repoRoot, rel);
          const text = fs.readFileSync(fullPath, 'utf8');
          assert.equal(scanBannedTokens(text).length, 0, `${rel} contains banned token`);
          for (const target of extractMarkdownLinks(text)) {
            const resolved = path.resolve(path.dirname(fullPath), target);
            assert.ok(fs.existsSync(resolved), `${rel} has broken relative link: ${target}`);
          }
        }
      },
    },
  ];
}

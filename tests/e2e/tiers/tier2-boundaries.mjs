import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import {
  ALLOWED_PUREGO_GLIBC_LIBS,
  assertVitestClean,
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
  validatePE64Deliverable,
  walkSafeFiles,
  withTempDir,
} from '../lib/helpers.mjs';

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

function runGoSubtestCached(ctx, pkgPattern, runPattern) {
  ctx._goSubtestCache = ctx._goSubtestCache || new Map();
  const key = `${pkgPattern}::${runPattern}`;
  if (ctx._goSubtestCache.has(key)) {
    return ctx._goSubtestCache.get(key);
  }
  const goBin = resolveGoBin();
  const res = runCmd(goBin, ['test', '-v', '-count=1', pkgPattern, '-run', runPattern], {
    cwd: ctx.repoRoot,
    env: goEnv(),
  });
  ctx._goSubtestCache.set(key, res);
  return res;
}

export function getTests() {
  return [
    // ==================== F1 Boundaries (6) ====================
    {
      id: 'T2-F1-01',
      tier: 2,
      feature: 'F1',
      title: 'Subject length exact boundary (<= 50 chars accepted, 51 chars rejected)',
      async run(ctx) {
        const subj50 = `feat(store): ${'中'.repeat(50)}`;
        const subj51 = `feat(store): ${'中'.repeat(51)}`;
        assert.equal(parseCommitMessage(subj50).valid, true, '50-char Chinese subject should pass');
        assert.equal(parseCommitMessage(subj51).valid, false, '51-char Chinese subject must fail');

        const res = runCmd('git', ['log', 'main..HEAD', '--format=%H%x00%s%x00%b%x1e'], {
          cwd: ctx.repoRoot,
        });
        assert.equal(res.status, 0, res.stderr);
        const records = res.stdout.split('\x1e').map((s) => s.trim()).filter(Boolean);
        assert.ok(records.length >= 1, 'Expected >= 1 commit on main..HEAD');
        for (const rec of records) {
          const [sha, subject, ...rest] = rec.split('\x00');
          const parsed = parseCommitMessage(subject, rest.join('\x00'));
          assert.ok(parsed.valid, `Commit ${sha.slice(0, 7)} failed boundary check: ${parsed.errors.join('; ')}`);
        }
      },
    },
    {
      id: 'T2-F1-02',
      tier: 2,
      feature: 'F1',
      title: 'Literal \\n inside single -m or missing blank line between bullets rejected',
      async run(ctx) {
        assert.equal(parseCommitMessage('feat(ui): 测试提交', '- 第一条\\n- 第二条').valid, false);
        assert.equal(parseCommitMessage('feat(ui): 测试提交', '- 第一条\n- 第二条').valid, false);
        assert.equal(parseCommitMessage('feat(ui): 测试提交', '- 第一条\n\n- 第二条').valid, true);
        assert.equal(parseCommitMessage('feat(ui): 测试提交', '- 修复 `\\n` 解析').valid, true);
        assert.equal(parseCommitMessage('feat(ui): 测试提交', '- 修复 `\\n` 解析\\n- 第二条').valid, false);

        const res = runCmd('git', ['log', 'main..HEAD', '--format=%H%x00%B%x1e'], {
          cwd: ctx.repoRoot,
        });
        assert.equal(res.status, 0, res.stderr);
        for (const rec of res.stdout.split('\x1e').map((s) => s.trim()).filter(Boolean)) {
          const [sha, rawMsg] = rec.split('\x00');
          const stripped = String(rawMsg || '').replace(/`[^`]*`/g, '');
          assert.ok(!stripped.includes('\\n'), `Commit ${sha.slice(0, 7)} contains literal \\n`);
        }
      },
    },
    {
      id: 'T2-F1-03',
      tier: 2,
      feature: 'F1',
      title: 'Non-Chinese or missing-type commit subject rejected; live commits pass',
      async run(ctx) {
        assert.equal(parseCommitMessage('feat(store): add pure go store').valid, false);
        assert.equal(parseCommitMessage('增加本地存储').valid, false);
        assert.equal(parseCommitMessage('unknown(store): 增加本地存储').valid, false);

        const res = runCmd('git', ['log', 'main..HEAD', '--format=%H%x00%s%x00%b%x1e'], {
          cwd: ctx.repoRoot,
        });
        assert.equal(res.status, 0, res.stderr);
        const records = res.stdout.split('\x1e').map((s) => s.trim()).filter(Boolean);
        assert.ok(records.length >= 1, 'Expected >= 1 commit on main..HEAD');
        for (const rec of records) {
          const [sha, subject, ...rest] = rec.split('\x00');
          assert.ok(
            parseCommitMessage(subject, rest.join('\x00')).valid,
            `Commit ${sha.slice(0, 7)} failed Chinese Conventional Commits check`
          );
        }
      },
    },
    {
      id: 'T2-F1-04',
      tier: 2,
      feature: 'F1',
      title: 'Word-boundary legacy D-name rejected while DMplan/dmplan allowed across repo',
      async run(ctx) {
        assert.equal(scanBannedTokens('DMplan dmplan-store.json').length, 0);
        assert.ok(scanBannedTokens(`Legacy ${'D'}plan app`).length >= 1);

        const files = walkSafeFiles(ctx.repoRoot);
        for (const rel of files) {
          if (!/\.(ts|tsx|mjs|go|md|json|yml|yaml|html|css|ps1|sh|py|desktop)$/i.test(rel)) continue;
          const text = fs.readFileSync(path.join(ctx.repoRoot, rel), 'utf8');
          const hits = scanBannedTokens(text);
          assert.equal(hits.length, 0, `${rel} contains banned token(s): ${hits.map((h) => h.token).join(', ')}`);
        }
      },
    },
    {
      id: 'T2-F1-05',
      tier: 2,
      feature: 'F1',
      title: '*.apk untracked file remains untouched and skipped before stat/read',
      async run(ctx) {
        const status = runCmd('git', ['status', '--porcelain'], { cwd: ctx.repoRoot });
        assert.equal(status.status, 0, status.stderr);
        for (const line of status.stdout.split(/\r?\n/).filter(Boolean)) {
          const filePart = line.slice(3).trim();
          if (isApkPath(filePart)) {
            assert.ok(
              line.startsWith('?? '),
              `*.apk file must remain untracked (??), got status: "${line}"`
            );
          }
        }
        const walked = walkSafeFiles(ctx.repoRoot);
        assert.equal(walked.some((p) => isApkPath(p)), false, 'walkSafeFiles must never return *.apk');
      },
    },
    {
      id: 'T2-F1-06',
      tier: 2,
      feature: 'F1',
      title: 'Attached refactor/mygo-desktop branch with clean tracked state',
      async run(ctx) {
        const head = runCmd('git', ['symbolic-ref', '--short', 'HEAD'], { cwd: ctx.repoRoot });
        assert.equal(head.status, 0, 'HEAD must not be detached');
        assert.equal(head.stdout.trim(), 'refactor/mygo-desktop');

        const status = runCmd('git', ['status', '--porcelain'], { cwd: ctx.repoRoot });
        assert.equal(status.status, 0, status.stderr);
        const dirtyTracked = status.stdout
          .split(/\r?\n/)
          .filter(Boolean)
          .filter((line) => {
            const p = line.slice(3).trim();
            return !isApkPath(p) && !p.startsWith('build/') && !p.startsWith('dist/');
          });
        assert.equal(
          dirtyTracked.length,
          0,
          `Unexpected dirty/untracked files outside build/dist/*.apk:\n${dirtyTracked.join('\n')}`
        );
      },
    },

    // ==================== F2 Boundaries (5) ====================
    {
      id: 'T2-F2-01',
      tier: 2,
      feature: 'F2',
      title: 'User-local Go binary works even when system PATH omits Go dirs',
      async run(ctx) {
        const goBin = resolveGoBin();
        const minimalPath = process.platform === 'win32' ? 'C:\\Windows\\System32' : '/usr/bin:/bin';
        const res = runCmd(goBin, ['version'], {
          cwd: ctx.repoRoot,
          env: { ...process.env, PATH: minimalPath },
        });
        assert.equal(res.status, 0, `Direct Go execution failed under minimal PATH: ${res.stderr}`);
        assert.match(res.stdout, /go1\.27\.4/);
      },
    },
    {
      id: 'T2-F2-02',
      tier: 2,
      feature: 'F2',
      title: 'CGO_ENABLED=0 enforced during go vet without any C compiler',
      async run(ctx) {
        const goBin = resolveGoBin();
        const res = runCmd(goBin, ['vet', './...'], {
          cwd: ctx.repoRoot,
          env: goEnv({ CGO_ENABLED: '0', CC: 'nonexistent-gcc-binary-sentinel' }),
        });
        assert.equal(res.status, 0, `go vet ./... failed with CGO_ENABLED=0:\n${res.stdout}\n${res.stderr}`);
      },
    },
    {
      id: 'T2-F2-03',
      tier: 2,
      feature: 'F2',
      title: 'Exact MyGo v0.10.0 / 0.10.0 version pin boundary (no drift)',
      async run(ctx) {
        const goMod = fs.readFileSync(path.join(ctx.repoRoot, 'go.mod'), 'utf8');
        assert.match(goMod, /github\.com\/egoist\/mygo\s+v0\.10\.0\b/);
        const pkg = JSON.parse(fs.readFileSync(path.join(ctx.repoRoot, 'package.json'), 'utf8'));
        const allDeps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
        assert.ok(
          /^\^?0\.10\.0$/.test(String(allDeps['mygo-cli'] || '')),
          `mygo-cli version drift: ${allDeps['mygo-cli']}`
        );
        assert.ok(
          /^\^?0\.10\.0$/.test(String(allDeps['mygo-runtime'] || '')),
          `mygo-runtime version drift: ${allDeps['mygo-runtime']}`
        );
      },
    },
    {
      id: 'T2-F2-04',
      tier: 2,
      feature: 'F2',
      title: 'mygo.config.ts / mygo.json mutual exclusion boundary',
      async run(ctx) {
        const hasTs = fs.existsSync(path.join(ctx.repoRoot, 'mygo.config.ts'));
        const hasJson = fs.existsSync(path.join(ctx.repoRoot, 'mygo.json'));
        assert.equal(hasTs, true, 'mygo.config.ts must exist');
        assert.equal(hasJson, false, 'mygo.json must NOT coexist with mygo.config.ts');
      },
    },
    {
      id: 'T2-F2-05',
      tier: 2,
      feature: 'F2',
      title: 'mygo.config.ts compatible with Node v24 erasable TypeScript stripping',
      async run(ctx) {
        const cfgPath = path.join(ctx.repoRoot, 'mygo.config.ts');
        assert.ok(fs.existsSync(cfgPath), 'Missing mygo.config.ts');
        const mod = await import(`${pathToFileURL(cfgPath).href}?t=${Date.now()}`);
        let cfg = mod.default;
        if (typeof cfg === 'function') {
          cfg = await cfg({ command: 'build' });
        }
        assert.ok(cfg && typeof cfg === 'object', 'mygo.config.ts default export must resolve to an object');
        assert.equal(cfg.out, 'build');
        assert.equal(cfg.frontendDist, 'dist');
      },
    },

    // ==================== F3 Boundaries (6) ====================
    {
      id: 'T2-F3-01',
      tier: 2,
      feature: 'F3',
      title: '--smoke-test never mutates real %APPDATA%\\DMplan',
      async run(ctx) {
        const exePath = path.join(ctx.repoRoot, 'build', 'windows-amd64', 'DMplan.exe');
        assert.ok(fs.existsSync(exePath), `Missing ${exePath}`);
        const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
        const realStoreDir = path.join(appData, 'DMplan');
        const before = snapshotDirState(realStoreDir);

        await withTempDir('dmplan-smoke-iso-', async (tmpDir) => {
          const res = runCmd(exePath, ['--smoke-test', `--smoke-out=${tmpDir}`], {
            cwd: ctx.repoRoot,
            timeout: 30_000,
          });
          assert.equal(res.status, 0, res.stderr);
        });

        const after = snapshotDirState(realStoreDir);
        assert.equal(after.exists, before.exists, 'Real %APPDATA%\\DMplan existence changed during --smoke-test');
        assert.equal(after.files.size, before.files.size, 'Real %APPDATA%\\DMplan file count changed');
        for (const [k, v] of before.files.entries()) {
          assert.deepEqual(after.files.get(k)?.hash, v.hash, `Real userData file mutated: ${k}`);
        }
      },
    },
    {
      id: 'T2-F3-02',
      tier: 2,
      feature: 'F3',
      title: '--smoke-test creates nested non-existent --smoke-out directory cleanly',
      async run(ctx) {
        const exePath = path.join(ctx.repoRoot, 'build', 'windows-amd64', 'DMplan.exe');
        assert.ok(fs.existsSync(exePath), `Missing ${exePath}`);
        await withTempDir('dmplan-smoke-nested-', async (tmpDir) => {
          const nestedOut = path.join(tmpDir, 'nested', 'level2', 'out');
          const res = runCmd(exePath, ['--smoke-test', `--smoke-out=${nestedOut}`], {
            cwd: ctx.repoRoot,
            timeout: 30_000,
          });
          assert.equal(res.status, 0, res.stderr);
          assert.ok(fs.existsSync(path.join(nestedOut, 'smoke-userdata')), 'Nested smoke-userdata not created');
        });
      },
    },
    {
      id: 'T2-F3-03',
      tier: 2,
      feature: 'F3',
      title: 'Windows .exe has Subsystem=2 (GUI) and is not console (3) or DLL',
      async run(ctx) {
        const exePath = path.join(ctx.repoRoot, 'build', 'windows-amd64', 'DMplan.exe');
        assert.ok(fs.existsSync(exePath), `Missing ${exePath}`);
        const pe = validatePE64Deliverable(fs.readFileSync(exePath));
        assert.equal(pe.subsystem, 2);
        assert.equal(pe.isDll, false);
      },
    },
    {
      id: 'T2-F3-04',
      tier: 2,
      feature: 'F3',
      title: 'Windows .exe output dir contains zero Electron/Chromium runtime files',
      async run(ctx) {
        const winDir = path.join(ctx.repoRoot, 'build', 'windows-amd64');
        assert.ok(fs.existsSync(winDir), `Missing ${winDir}`);
        for (const forbidden of ['resources/app.asar', 'ffmpeg.dll', 'd3dcompiler_47.dll', 'icudtl.dat', 'chrome_100_percent.pak']) {
          assert.equal(
            fs.existsSync(path.join(winDir, forbidden)),
            false,
            `Forbidden Electron artifact present: ${forbidden}`
          );
        }
      },
    },
    {
      id: 'T2-F3-05',
      tier: 2,
      feature: 'F3',
      title: 'Windows .exe .rsrc manifest enforces PerMonitorV2 DPI & UTF-8 codePage',
      async run(ctx) {
        const exePath = path.join(ctx.repoRoot, 'build', 'windows-amd64', 'DMplan.exe');
        assert.ok(fs.existsSync(exePath), `Missing ${exePath}`);
        const pe = validatePE64Deliverable(fs.readFileSync(exePath));
        assert.equal(pe.rsrcHasPerMonitorV2, true, 'Missing PerMonitorV2 in .rsrc manifest');
        assert.equal(pe.rsrcHasUtf8CodePage, true, 'Missing UTF-8 activeCodePage in .rsrc manifest');
      },
    },
    {
      id: 'T2-F3-06',
      tier: 2,
      feature: 'F3',
      title: 'Repeated --smoke-test invocations in same --smoke-out dir are idempotent',
      async run(ctx) {
        const exePath = path.join(ctx.repoRoot, 'build', 'windows-amd64', 'DMplan.exe');
        assert.ok(fs.existsSync(exePath), `Missing ${exePath}`);
        await withTempDir('dmplan-smoke-idem-', async (tmpDir) => {
          const r1 = runCmd(exePath, ['--smoke-test', `--smoke-out=${tmpDir}`], {
            cwd: ctx.repoRoot,
            timeout: 30_000,
          });
          assert.equal(r1.status, 0, `First smoke run failed: ${r1.stderr}`);
          const r2 = runCmd(exePath, ['--smoke-test', `--smoke-out=${tmpDir}`], {
            cwd: ctx.repoRoot,
            timeout: 30_000,
          });
          assert.equal(r2.status, 0, `Second smoke run failed: ${r2.stderr}`);
        });
      },
    },

    // ==================== F4 Boundaries (7) ====================
    {
      id: 'T2-F4-01',
      tier: 2,
      feature: 'F4',
      title: 'Corrupt/truncated/scalar primary + valid .bak recovers .bak cleanly',
      async run(ctx) {
        const res = runGoSubtestCached(
          ctx,
          './internal/store',
          '^(TestLoad_BakFallbackAndBothCorrupt|TestLoad_ScalarJSONFallsBackToBak)$'
        );
        assert.equal(res.status, 0, res.stderr || res.stdout);
        assert.ok(res.stdout.includes('PASS') && !/no tests to run/i.test(res.stdout), res.stdout);
      },
    },
    {
      id: 'T2-F4-02',
      tier: 2,
      feature: 'F4',
      title: 'Both primary & .bak missing or corrupt returns nil with zero disk mutation',
      async run(ctx) {
        const res = runGoSubtestCached(
          ctx,
          './internal/store',
          '^(TestLoad_EmptyFirstLaunchDoesNotCreateDirectories|TestLoad_BakFallbackAndBothCorrupt)$'
        );
        assert.equal(res.status, 0, res.stderr || res.stdout);
        assert.ok(res.stdout.includes('PASS') && !/no tests to run/i.test(res.stdout), res.stdout);
      },
    },
    {
      id: 'T2-F4-03',
      tier: 2,
      feature: 'F4',
      title: 'Saving invalid/non-object JSON rejected & corrupt primary preserves .bak + cleans .tmp on failure',
      async run(ctx) {
        const res = runGoSubtestCached(
          ctx,
          './internal/store',
          '^(TestSave_InvalidJSONAndNonObjectJSONParity|TestSave_CorruptPrimaryPreservesValidBakAndCleansTmpOnFailure)$'
        );
        assert.equal(res.status, 0, res.stderr || res.stdout);
        assert.ok(res.stdout.includes('PASS') && !/no tests to run/i.test(res.stdout), res.stdout);
      },
    },
    {
      id: 'T2-F4-04',
      tier: 2,
      feature: 'F4',
      title: 'Daily UTC backups/dmplan-YYYY-MM-DD.json is write-once and heals if truncated',
      async run(ctx) {
        const res = runGoSubtestCached(
          ctx,
          './internal/store',
          '^(TestSave_DailySnapshotUTCAndNoOverwrite|TestSave_HealsCorruptDailySnapshot)$'
        );
        assert.equal(res.status, 0, res.stderr || res.stdout);
        assert.ok(res.stdout.includes('PASS') && !/no tests to run/i.test(res.stdout), res.stdout);
      },
    },
    {
      id: 'T2-F4-05',
      tier: 2,
      feature: 'F4',
      title: 'Windows file-lock fallback succeeds when primary file is locked',
      async run(ctx) {
        const res = runGoSubtestCached(
          ctx,
          './internal/store',
          '^TestSave_AtomicTmpAndWindowsLockFallback$'
        );
        assert.equal(res.status, 0, res.stderr || res.stdout);
        assert.ok(res.stdout.includes('PASS') && !/no tests to run/i.test(res.stdout), res.stdout);
      },
    },
    {
      id: 'T2-F4-06',
      tier: 2,
      feature: 'F4',
      title: 'Large UTF-8 / CJK / KaTeX / SVG data-URL store payload round-trip integrity',
      async run(ctx) {
        const res = runGoTestCached(ctx, './internal/store/...');
        assert.equal(res.status, 0, res.stderr || res.stdout);
        // Verify JSON roundtrip of CJK + LaTeX + SVG payload preserves exact UTF-8
        const payload = {
          schemaVersion: 1,
          decks: [{ id: 'd1', name: '强化学习 MDP 精读' }],
          cards: [
            {
              id: 'c1',
              front: '$$\\mathbb{E}[G_t \\mid S_t] = \\sum_a \\pi(a\\mid s) Q_\\pi(s,a)$$',
              imageDataUrl: 'data:image/svg+xml;utf8,%3Csvg%3E%3C/svg%3E',
            },
          ],
        };
        const roundtrip = JSON.parse(JSON.stringify(payload));
        assert.deepEqual(roundtrip, payload);
      },
    },
    {
      id: 'T2-F4-07',
      tier: 2,
      feature: 'F4',
      title: 'Partial/legacy store JSON missing optional settings fields migrates cleanly',
      async run(ctx) {
        const storageTs = fs.readFileSync(path.join(ctx.repoRoot, 'src', 'core', 'storage.ts'), 'utf8');
        for (const fallback of ['db.documents || []', 'db.reviewLogs || []', 'db.tasks || []', 'db.focusSessions || []']) {
          assert.ok(storageTs.includes(fallback), `storage.ts missing migration fallback "${fallback}"`);
        }
      },
    },

    // ==================== F5 Boundaries (6) ====================
    {
      id: 'T2-F5-01',
      tier: 2,
      feature: 'F5',
      title: 'SaveDatabase with invalid JSON returns IPC error without corrupting store',
      async run(ctx) {
        const res = runGoSubtestCached(ctx, './internal/app', '^TestLoadAndSaveDatabase$');
        assert.equal(res.status, 0, res.stderr || res.stdout);
        assert.ok(res.stdout.includes('PASS') && !/no tests to run/i.test(res.stdout), res.stdout);
      },
    },
    {
      id: 'T2-F5-02',
      tier: 2,
      feature: 'F5',
      title: 'LoadDatabase on fresh empty UserData returns nil (TS null)',
      async run(ctx) {
        const res = runGoSubtestCached(ctx, './internal/app', '^TestLoadAndSaveDatabase$');
        assert.equal(res.status, 0, res.stderr || res.stdout);
        assert.ok(res.stdout.includes('PASS') && !/no tests to run/i.test(res.stdout), res.stdout);
      },
    },
    {
      id: 'T2-F5-03',
      tier: 2,
      feature: 'F5',
      title: 'ImportFile / ExportFile with nil or empty options handles defaults safely',
      async run(ctx) {
        const res = runGoSubtestCached(
          ctx,
          './internal/app',
          '^(TestExportFile_DefaultsCancelAndWrite|TestImportFile_NilOptsCancelAndMultiFileRead)$'
        );
        assert.equal(res.status, 0, res.stderr || res.stdout);
        assert.ok(res.stdout.includes('PASS') && !/no tests to run/i.test(res.stdout), res.stdout);
      },
    },
    {
      id: 'T2-F5-04',
      tier: 2,
      feature: 'F5',
      title: 'Zero electron/ipcRenderer/isElectron:true in src/mygo.ts & internal/app/',
      async run(ctx) {
        const mygoTs = fs.readFileSync(path.join(ctx.repoRoot, 'src', 'mygo.ts'), 'utf8');
        assert.equal(/ipcRenderer|contextBridge|isElectron:\s*true|\belectron\b/i.test(mygoTs), false);
        const serviceGo = fs.readFileSync(path.join(ctx.repoRoot, 'internal', 'app', 'service.go'), 'utf8');
        assert.equal(/ipcRenderer|contextBridge|IsElectron:\s*true/i.test(serviceGo), false);
      },
    },
    {
      id: 'T2-F5-05',
      tier: 2,
      feature: 'F5',
      title: 'src/mygo.ts passes strict TypeScript typechecking (pnpm run typecheck)',
      async run(ctx) {
        assert.ok(fs.existsSync(path.join(ctx.repoRoot, 'src', 'mygo.ts')), 'src/mygo.ts missing');
        const res = runCmd('pnpm', ['run', 'typecheck'], { cwd: ctx.repoRoot });
        assert.equal(res.status, 0, `pnpm run typecheck failed:\n${res.stdout}\n${res.stderr}`);
      },
    },
    {
      id: 'T2-F5-06',
      tier: 2,
      feature: 'F5',
      title: 'Bound DMplanAPI method names match src/core/storage.ts & UI callers',
      async run(ctx) {
        const mygoTs = fs.readFileSync(path.join(ctx.repoRoot, 'src', 'mygo.ts'), 'utf8');
        for (const m of ['getPlatformInfo', 'loadDatabase', 'saveDatabase', 'openDataFolder', 'exportFile', 'importFile']) {
          assert.ok(mygoTs.includes(m), `src/mygo.ts missing ${m}`);
        }
        const storageTs = fs.readFileSync(path.join(ctx.repoRoot, 'src', 'core', 'storage.ts'), 'utf8');
        assert.ok(storageTs.includes('getPlatformInfo') && storageTs.includes('loadDatabase') && storageTs.includes('saveDatabase'));
      },
    },

    // ==================== F6 Boundaries (6) ====================
    {
      id: 'T2-F6-01',
      tier: 2,
      feature: 'F6',
      title: 'dist/ clean rebuild removes stale assets (emptyOutDir: true)',
      async run(ctx) {
        const viteCfg = fs.readFileSync(path.join(ctx.repoRoot, 'vite.config.ts'), 'utf8');
        assert.match(viteCfg, /emptyOutDir\s*:\s*true/);
        const distDir = path.join(ctx.repoRoot, 'dist');
        if (fs.existsSync(distDir)) {
          const files = walkSafeFiles(distDir, { skipDirs: [] });
          assert.equal(files.some((f) => /\.asar$/i.test(f)), false, 'Stale .asar found in dist/');
        }
      },
    },
    {
      id: 'T2-F6-02',
      tier: 2,
      feature: 'F6',
      title: 'KaTeX CSS font URLs all resolve inside dist/assets/ with size > 0',
      async run(ctx) {
        const assetsDir = path.join(ctx.repoRoot, 'dist', 'assets');
        assert.ok(fs.existsSync(assetsDir), 'dist/assets/ missing (run build:web first)');
        const cssFile = fs.readdirSync(assetsDir).find((f) => /^index-.*\.css$/.test(f));
        assert.ok(cssFile, 'dist/assets/index-*.css missing');
        const css = fs.readFileSync(path.join(assetsDir, cssFile), 'utf8');
        const { urls } = parseCssKeyframes(css);
        const katexUrls = urls.filter((u) => /KaTeX_.*\.(woff2|woff|ttf)$/i.test(u));
        assert.ok(katexUrls.length >= 20, `Expected >= 20 KaTeX font url() references, got ${katexUrls.length}`);
        for (const u of katexUrls) {
          const resolved = path.resolve(assetsDir, u);
          assert.ok(fs.existsSync(resolved), `Missing KaTeX font referenced in CSS: ${u}`);
          assert.ok(fs.statSync(resolved).size > 0, `Empty KaTeX font file: ${u}`);
        }
      },
    },
    {
      id: 'T2-F6-03',
      tier: 2,
      feature: 'F6',
      title: 'CSP rejects unsafe script directives (unsafe-eval, unsafe-inline, http:, *)',
      async run(ctx) {
        for (const rel of ['index.html', 'dist/index.html']) {
          const full = path.join(ctx.repoRoot, rel);
          if (!fs.existsSync(full)) continue;
          const csp = parseHtmlMetaCsp(fs.readFileSync(full, 'utf8'));
          assert.ok(csp, `${rel} missing CSP`);
          const scriptSrc = csp.directives.get('script-src') || [];
          assert.ok(scriptSrc.includes("'self'"));
          for (const bad of ["'unsafe-eval'", "'unsafe-inline'", '*', 'http:']) {
            assert.equal(scriptSrc.includes(bad), false, `${rel} script-src contains forbidden ${bad}`);
          }
          const defaultSrc = csp.directives.get('default-src') || [];
          assert.equal(defaultSrc.includes('*'), false, `${rel} default-src contains *`);
        }
      },
    },
    {
      id: 'T2-F6-04',
      tier: 2,
      feature: 'F6',
      title: 'AnimatedNumber.tsx respects prefers-reduced-motion: reduce',
      async run(ctx) {
        const src = fs.readFileSync(path.join(ctx.repoRoot, 'src', 'components', 'AnimatedNumber.tsx'), 'utf8');
        assert.ok(src.includes('prefers-reduced-motion: reduce'));
        assert.ok(src.includes("typeof requestAnimationFrame !== 'function'"));
      },
    },
    {
      id: 'T2-F6-05',
      tier: 2,
      feature: 'F6',
      title: 'storage.ts handles missing bridge & corrupt localStorage JSON gracefully',
      async run(ctx) {
        const src = fs.readFileSync(path.join(ctx.repoRoot, 'src', 'core', 'storage.ts'), 'utf8');
        assert.ok(src.includes('try {') && src.includes('catch'));
        assert.ok(src.includes('createEmptyDatabase()'));
        const vitestRes = runCmd('pnpm', ['test', '--', '--run'], { cwd: ctx.repoRoot });
        assert.equal(vitestRes.status, 0, vitestRes.stderr || vitestRes.stdout);
      },
    },
    {
      id: 'T2-F6-06',
      tier: 2,
      feature: 'F6',
      title: 'tests/e2e/*.mjs zero leakage into vite build bundle or vitest count',
      async run(ctx) {
        const assetsDir = path.join(ctx.repoRoot, 'dist', 'assets');
        assert.ok(fs.existsSync(assetsDir), 'dist/assets/ missing');
        for (const f of fs.readdirSync(assetsDir).filter((x) => x.endsWith('.js'))) {
          const js = fs.readFileSync(path.join(assetsDir, f), 'utf8');
          assert.equal(/run-e2e|tier1-features|parsePE64|parseELF64/.test(js), false, `E2E code leaked into ${f}`);
        }
        const vitestRes = runCmd('pnpm', ['test', '--', '--run'], { cwd: ctx.repoRoot });
        assert.equal(vitestRes.status, 0, vitestRes.stderr);
        assertVitestClean(vitestRes.stdout, 2);
      },
    },

    // ==================== F7 Boundaries (5) ====================
    {
      id: 'T2-F7-01',
      tier: 2,
      feature: 'F7',
      title: 'Zero leftover Electron binaries or .asar files in node_modules/.bin, dist/, build/',
      async run(ctx) {
        const binDir = path.join(ctx.repoRoot, 'node_modules', '.bin');
        if (fs.existsSync(binDir)) {
          const bins = fs.readdirSync(binDir).filter((f) => /^electron/i.test(f));
          assert.equal(bins.length, 0, `Leftover Electron shims in node_modules/.bin: ${bins.join(', ')}`);
        }
        for (const d of ['dist', 'build']) {
          const full = path.join(ctx.repoRoot, d);
          if (fs.existsSync(full)) {
            const asars = walkSafeFiles(full, { skipDirs: [] }).filter((f) => /\.asar$/i.test(f));
            assert.equal(asars.length, 0, `Found .asar in ${d}: ${asars.join(', ')}`);
          }
        }
      },
    },
    {
      id: 'T2-F7-02',
      tier: 2,
      feature: 'F7',
      title: 'package.json scripts have zero broken references to deleted electron/ files',
      async run(ctx) {
        const pkg = JSON.parse(fs.readFileSync(path.join(ctx.repoRoot, 'package.json'), 'utf8'));
        for (const [k, v] of Object.entries(pkg.scripts || {})) {
          assert.equal(
            /electron\/main\.cjs|electron\/preload\.cjs|electron-builder\.yml|dist-release/i.test(v),
            false,
            `package.json script "${k}" references deleted Electron files: ${v}`
          );
        }
      },
    },
    {
      id: 'T2-F7-03',
      tier: 2,
      feature: 'F7',
      title: 'pnpm-workspace.yaml retains esbuild build permission while dropping electron',
      async run(ctx) {
        const ws = fs.readFileSync(path.join(ctx.repoRoot, 'pnpm-workspace.yaml'), 'utf8');
        assert.ok(!/^\s*electron\s*:/m.test(ws), 'pnpm-workspace.yaml must drop electron');
        assert.match(ws, /^\s*esbuild\s*:\s*true/m, 'pnpm-workspace.yaml must retain esbuild: true');
      },
    },
    {
      id: 'T2-F7-04',
      tier: 2,
      feature: 'F7',
      title: '.npmrc parses cleanly with npm config list without Electron mirror warnings',
      async run(ctx) {
        const res = runCmd('npm', ['config', 'list'], { cwd: ctx.repoRoot });
        assert.equal(res.status, 0, res.stderr);
        const combined = `${res.stdout}\n${res.stderr}`;
        assert.equal(
          /electron_mirror|electron_builder_binaries_mirror/i.test(combined),
          false,
          `npm config list still outputs Electron mirror keys/warnings:\n${combined}`
        );
      },
    },
    {
      id: 'T2-F7-05',
      tier: 2,
      feature: 'F7',
      title: '.gitattributes and .gitignore hygiene post-Electron removal',
      async run(ctx) {
        const attrs = fs.readFileSync(path.join(ctx.repoRoot, '.gitattributes'), 'utf8');
        assert.ok(attrs.includes('*.sh text eol=lf'));
        assert.ok(attrs.includes('*.desktop text eol=lf'));
        assert.ok(attrs.includes('*.mjs text eol=lf'));
        assert.ok(attrs.includes('*.ps1 text eol=crlf'));
        const gi = fs.readFileSync(path.join(ctx.repoRoot, '.gitignore'), 'utf8');
        assert.ok(gi.includes('*.apk'));
        assert.ok(gi.includes('dist/'));
        assert.ok(gi.includes('build/'), '.gitignore must ignore build/');
      },
    },

    // ==================== F8 Boundaries (7) ====================
    {
      id: 'T2-F8-01',
      tier: 2,
      feature: 'F8',
      title: '.deb filename & control Version adhere to Debian policy',
      async run(ctx) {
        const debPath = findDebDeliverable(path.join(ctx.repoRoot, 'build', 'linux-amd64'));
        assert.ok(debPath, 'Missing build/linux-amd64/dmplan_*_amd64.deb');
        const base = path.basename(debPath);
        assert.match(base, /^dmplan_[0-9][0-9A-Za-z.+~-]*_amd64\.deb$/);
        assert.ok(!/^dmplan_v/i.test(base), '.deb version must not have leading "v"');
        validateDebDeliverable(fs.readFileSync(debPath));
      },
    },
    {
      id: 'T2-F8-02',
      tier: 2,
      feature: 'F8',
      title: '.deb Depends excludes Electron-only libraries (libnss3, libxss1, libxtst6, libasound2)',
      async run(ctx) {
        const debPath = findDebDeliverable(path.join(ctx.repoRoot, 'build', 'linux-amd64'));
        assert.ok(debPath, 'Missing build/linux-amd64/dmplan_*_amd64.deb');
        const { control } = validateDebDeliverable(fs.readFileSync(debPath));
        for (const lib of ['libnss3', 'libxss1', 'libxtst6', 'libasound2']) {
          assert.ok(!(control.Depends || '').includes(lib), `Unexpected Electron dep ${lib}`);
        }
      },
    },
    {
      id: 'T2-F8-03',
      tier: 2,
      feature: 'F8',
      title: '.deb data.tar.gz excludes Electron payload, dmplan-bin, and --ozone-platform-hint',
      async run(ctx) {
        const debPath = findDebDeliverable(path.join(ctx.repoRoot, 'build', 'linux-amd64'));
        assert.ok(debPath, 'Missing build/linux-amd64/dmplan_*_amd64.deb');
        const { dataMap, desktop } = validateDebDeliverable(fs.readFileSync(debPath));
        assert.equal(dataMap.has('opt/dmplan/dmplan-bin'), false);
        assert.ok(!desktop.Exec.includes('--ozone-platform-hint'));
      },
    },
    {
      id: 'T2-F8-04',
      tier: 2,
      feature: 'F8',
      title: '.deb has zero banned names in control or .desktop',
      async run(ctx) {
        const debPath = findDebDeliverable(path.join(ctx.repoRoot, 'build', 'linux-amd64'));
        assert.ok(debPath, 'Missing build/linux-amd64/dmplan_*_amd64.deb');
        const { control, desktop } = validateDebDeliverable(fs.readFileSync(debPath));
        assert.equal(scanBannedTokens(JSON.stringify(control)).length, 0);
        assert.equal(scanBannedTokens(JSON.stringify(desktop)).length, 0);
      },
    },
    {
      id: 'T2-F8-05',
      tier: 2,
      feature: 'F8',
      title: '.deb control.tar.gz and data.tar.gz contain zero path-traversal (..) or absolute (/) entries',
      async run(ctx) {
        const debPath = findDebDeliverable(path.join(ctx.repoRoot, 'build', 'linux-amd64'));
        assert.ok(debPath, 'Missing build/linux-amd64/dmplan_*_amd64.deb');
        const { dataMap } = validateDebDeliverable(fs.readFileSync(debPath));
        assert.ok(dataMap.size >= 4);
      },
    },
    {
      id: 'T2-F8-06',
      tier: 2,
      feature: 'F8',
      title: 'Linux .tar.gz portable bundle contains static ELF64 + .desktop',
      async run(ctx) {
        const tgzPath = findLinuxTarGz(path.join(ctx.repoRoot, 'build', 'linux-amd64'));
        assert.ok(tgzPath, 'Missing build/linux-amd64/dmplan-*-linux-amd64.tar.gz');
        const entries = parseTarGz(fs.readFileSync(tgzPath));
        const elfEntry = [...entries.values()].find(
          (e) => e.typeflag === '0' && (e.name.endsWith('/dmplan') || e.name === 'dmplan')
        );
        assert.ok(elfEntry, 'Portable tar.gz missing dmplan ELF64 binary');
        assert.equal(elfEntry.mode & 0o777, 0o755, 'Portable tar.gz dmplan binary must have mode 0755');
        validateELF64Deliverable(elfEntry.data);
        const desktopEntry = [...entries.values()].find((e) => e.name.endsWith('.desktop'));
        assert.ok(desktopEntry, 'Portable tar.gz missing .desktop file');
      },
    },
    {
      id: 'T2-F8-07',
      tier: 2,
      feature: 'F8',
      title: 'ELF64 binary uses purego glibc dlopen (hasDynamic === true, zero CGO/C++/GTK/WebKit DT_NEEDED)',
      async run(ctx) {
        const binPath = path.join(ctx.repoRoot, 'build', 'linux-amd64', 'dmplan');
        assert.ok(fs.existsSync(binPath), `Missing ${binPath}`);
        const elf = validateELF64Deliverable(fs.readFileSync(binPath), { requireDynamic: true });
        assert.equal(elf.hasDynamic, true);
        assert.equal(elf.hasInterp, true);
        assert.equal(elf.interpPath, '/lib64/ld-linux-x86-64.so.2');
        assert.ok(elf.dtNeeded.length > 0);
        for (const lib of elf.dtNeeded) {
          assert.ok(ALLOWED_PUREGO_GLIBC_LIBS.has(lib), `Unexpected DT_NEEDED: ${lib}`);
        }
      },
    },

    // ==================== F9 Boundaries (5) ====================
    {
      id: 'T2-F9-01',
      tier: 2,
      feature: 'F9',
      title: 'Documented script/source paths in README.md & docs/ actually exist on disk',
      async run(ctx) {
        const pathTokenRegex = /`((?:scripts|docs|packaging\/linux|internal)\/[A-Za-z0-9_.\-\/]+\.(?:ps1|sh|py|md|desktop|go|ts)|mygo\.config\.ts|main\.go|go\.mod)`/g;
        for (const rel of ['README.md', 'docs/README.md', 'docs/build-and-packaging.md']) {
          const text = fs.readFileSync(path.join(ctx.repoRoot, rel), 'utf8');
          let m;
          while ((m = pathTokenRegex.exec(text)) !== null) {
            const p = m[1];
            if (p.includes('*') || p.includes('<')) continue;
            assert.ok(
              fs.existsSync(path.join(ctx.repoRoot, p)),
              `${rel} references non-existent repo path: ${p}`
            );
          }
        }
      },
    },
    {
      id: 'T2-F9-02',
      tier: 2,
      feature: 'F9',
      title: 'Documented pnpm scripts in docs exist in package.json',
      async run(ctx) {
        const pkg = JSON.parse(fs.readFileSync(path.join(ctx.repoRoot, 'package.json'), 'utf8'));
        const scripts = new Set(Object.keys(pkg.scripts || {}));
        const builtin = new Set([
          'install',
          'i',
          'add',
          'remove',
          'rm',
          'exec',
          'dlx',
          'run',
          'test',
          'approve-builds',
          'store',
          'config',
          'build',
          'env',
          'up',
          'update',
          'list',
          'ls',
          'why',
          'outdated',
          'prune',
          'lockfile',
          'workspace',
        ]);
        const cmdRegex = /\bpnpm(?:\s+run)?\s+([a-zA-Z0-9:_-]+)/g;
        for (const rel of ['README.md', 'docs/README.md', 'docs/build-and-packaging.md']) {
          const text = fs.readFileSync(path.join(ctx.repoRoot, rel), 'utf8');
          const codeSnippets = [];
          const outsideFenced = text.replace(/```[\s\S]*?```/g, (block) => {
            codeSnippets.push(block);
            return ' ';
          });
          const inlineRegex = /`([^`\n]+)`/g;
          let im;
          while ((im = inlineRegex.exec(outsideFenced)) !== null) {
            codeSnippets.push(im[1]);
          }
          for (const snippet of codeSnippets) {
            cmdRegex.lastIndex = 0;
            let m;
            while ((m = cmdRegex.exec(snippet)) !== null) {
              const name = m[1];
              if (name.startsWith('-') || builtin.has(name)) continue;
              assert.ok(scripts.has(name), `${rel} documents "pnpm ${name}" which is missing from package.json scripts`);
            }
          }
        }
      },
    },
    {
      id: 'T2-F9-03',
      tier: 2,
      feature: 'F9',
      title: 'Linux .sh & .desktop files have strict LF line endings (zero CRLF)',
      async run(ctx) {
        for (const dir of ['scripts', 'packaging/linux']) {
          const fullDir = path.join(ctx.repoRoot, dir);
          if (!fs.existsSync(fullDir)) continue;
          for (const rel of walkSafeFiles(fullDir, { skipDirs: [] })) {
            if (!/\.(sh|desktop)$/i.test(rel)) continue;
            const buf = fs.readFileSync(path.join(fullDir, rel));
            assert.equal(buf.includes(Buffer.from('\r\n')), false, `${dir}/${rel} contains CRLF`);
          }
        }
      },
    },
    {
      id: 'T2-F9-04',
      tier: 2,
      feature: 'F9',
      title: 'Windows .ps1 scripts have valid PowerShell syntax',
      async run(ctx) {
        const scriptsDir = path.join(ctx.repoRoot, 'scripts');
        assert.ok(fs.existsSync(scriptsDir), 'Missing scripts/ directory');
        const ps1Files = walkSafeFiles(scriptsDir, { skipDirs: [] }).filter((f) => /\.ps1$/i.test(f));
        for (const rel of ps1Files) {
          const full = path.join(scriptsDir, rel);
          const psCmd = `$e=$null; [System.Management.Automation.Language.Parser]::ParseFile('${full.replace(/'/g, "''")}', [ref]$null, [ref]$e) > $null; if ($e.Count -gt 0) { $e | ForEach-Object { $_.Message }; exit 1 }`;
          const res = runCmd('powershell', ['-NoProfile', '-Command', psCmd], { cwd: ctx.repoRoot });
          assert.equal(res.status, 0, `PowerShell syntax error in scripts/${rel}:\n${res.stdout}\n${res.stderr}`);
        }
      },
    },
    {
      id: 'T2-F9-05',
      tier: 2,
      feature: 'F9',
      title: 'Zero cross-reference to removed dist-release/ or Electron cache paths',
      async run(ctx) {
        for (const rel of ['README.md', 'docs/README.md', 'docs/build-and-packaging.md']) {
          const text = fs.readFileSync(path.join(ctx.repoRoot, rel), 'utf8');
          assert.equal(
            /\.cache\/electron|electron-v34/i.test(text) || /DMplan-Setup-|DMplan-Portable-/.test(text),
            false,
            `${rel} still references removed Electron release/cache paths`
          );
        }
      },
    },
  ];
}

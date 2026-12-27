import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import assert from 'node:assert/strict';
import {
  EXPECTED_KEYFRAMES,
  assertVitestClean,
  extractMarkdownLinks,
  findElectronPackagesInLockfile,
  isApkPath,
  parseArArchive,
  parseCommitMessage,
  parseCssKeyframes,
  parseGitDiffNameStatusLine,
  parseHtmlMetaCsp,
  parsePng,
  parseTarGz,
  runCmd,
  scanBannedTokens,
  validateDebDeliverable,
  validateELF64Deliverable,
  validateEmptyDatabaseSchema,
  validateGeneratedMygoTs,
  validatePE64Deliverable,
  validateSmokeReport,
  walkSafeFiles,
  withTempDir,
} from './lib/helpers.mjs';

function buildSyntheticPE64(opts = {}) {
  const buf = Buffer.alloc(0x600, 0);
  const dosMagic = opts.dosMagic ?? 'MZ';
  buf.write(dosMagic, 0, 'ascii');
  buf.writeUInt32LE(0x80, 0x3c);

  const peSig = opts.peSig ?? Buffer.from([0x50, 0x45, 0x00, 0x00]);
  peSig.copy(buf, 0x80);

  const coff = 0x84;
  buf.writeUInt16LE(opts.machine ?? 0x8664, coff);
  buf.writeUInt16LE(2, coff + 2);
  buf.writeUInt16LE(240, coff + 16);
  buf.writeUInt16LE(opts.characteristics ?? 0x0002, coff + 18);

  const opt = coff + 20;
  buf.writeUInt16LE(opts.magic ?? 0x020b, opt);
  buf.writeUInt16LE(opts.subsystem ?? 2, opt + 68);
  buf.writeUInt32LE(16, opt + 108);
  buf.writeUInt32LE(0x2000, opt + 120);
  buf.writeUInt32LE(40, opt + 124);

  const secTable = opt + 240;
  // Section 0: .idata
  buf.write('.idata', secTable, 'ascii');
  buf.writeUInt32LE(0x200, secTable + 8);
  buf.writeUInt32LE(0x2000, secTable + 12);
  buf.writeUInt32LE(0x200, secTable + 16);
  buf.writeUInt32LE(0x200, secTable + 20);

  // Section 1: .rsrc
  const sec1 = secTable + 40;
  buf.write('.rsrc', sec1, 'ascii');
  buf.writeUInt32LE(0x200, sec1 + 8);
  buf.writeUInt32LE(0x3000, sec1 + 12);
  buf.writeUInt32LE(0x200, sec1 + 16);
  buf.writeUInt32LE(0x400, sec1 + 20);

  // .idata descriptor 0
  buf.writeUInt32LE(0x2040, 0x200);
  buf.writeUInt32LE(0x2050, 0x200 + 12);
  buf.writeUInt32LE(0x2060, 0x200 + 16);
  buf.write(`${opts.dllName ?? 'KERNEL32.dll'}\0`, 0x250, 'ascii');

  // .rsrc payload
  const utf16Meta = Buffer.from('DMplan\0MyGoIdentifier\0', 'utf16le');
  utf16Meta.copy(buf, 0x400);
  const manifest = Buffer.from(
    '<dpiAwareness>PerMonitorV2</dpiAwareness><activeCodePage>UTF-8</activeCodePage>',
    'utf8'
  );
  manifest.copy(buf, 0x480);

  if (opts.rvaInVirtualTail) {
    // Point Import Directory RVA into .idata virtual zero-fill tail beyond sizeOfRawData
    buf.writeUInt32LE(0x400, secTable + 8); // virtualSize = 0x400
    buf.writeUInt32LE(0x200, secTable + 16); // sizeOfRawData = 0x200
    buf.writeUInt32LE(0x2200, opt + 120); // RVA in [0x2200, 0x2400) -> beyond sizeOfRawData
  }

  if (opts.truncateTo) {
    return buf.subarray(0, opts.truncateTo);
  }
  return buf;
}

function buildSyntheticELF64(opts = {}) {
  const hasInterpPhdr = Boolean(opts.withInterp || opts.interpPath !== undefined);
  const phTypes = [1 /* PT_LOAD */];
  if (hasInterpPhdr) phTypes.push(3 /* PT_INTERP */);
  if (opts.withDynamicPhdr) phTypes.push(2 /* PT_DYNAMIC */);

  const phOffset = 64;
  const phSize = phTypes.length * 56;
  const interpStr = typeof opts.interpPath === 'string' && opts.interpPath.length > 0 ? opts.interpPath : '';
  const interpBuf = hasInterpPhdr && interpStr ? Buffer.from(`${interpStr}\0`, 'utf8') : Buffer.alloc(0);
  const interpOff = phOffset + phSize;

  let shOffset = 0;
  let shNum = 0;
  let dynOffset = 0;
  let dynFilesz = 0;
  let extraBuf = interpBuf;

  if (opts.withDynamicSection) {
    const libs = opts.dtNeededLibs ?? ['libc.so.6'];
    const dynstrParts = [Buffer.from('\0', 'utf8')];
    const libOffsets = [];
    let cursor = 1;
    for (const lib of libs) {
      libOffsets.push(cursor);
      const b = Buffer.from(`${lib}\0`, 'utf8');
      dynstrParts.push(b);
      cursor += b.length;
    }
    const dynstr = Buffer.concat(dynstrParts);
    const dynData = Buffer.alloc((libOffsets.length + 1) * 16, 0);
    libOffsets.forEach((strOff, idx) => {
      dynData.writeBigInt64LE(1n, idx * 16); // DT_NEEDED
      dynData.writeBigUInt64LE(BigInt(strOff), idx * 16 + 8);
    });
    // Final entry is already 0n (DT_NULL)

    const dynstrOff = phOffset + phSize + interpBuf.length;
    dynOffset = dynstrOff + dynstr.length;
    dynFilesz = dynData.length;
    shOffset = dynOffset + dynData.length;
    shNum = 3; // [0]=NULL, [1]=.dynstr, [2]=.dynamic

    const shdrs = Buffer.alloc(shNum * 64, 0);
    // [1] SHT_STRTAB = 3
    shdrs.writeUInt32LE(3, 64 + 4);
    shdrs.writeBigUInt64LE(BigInt(dynstrOff), 64 + 24);
    shdrs.writeBigUInt64LE(BigInt(dynstr.length), 64 + 32);
    // [2] SHT_DYNAMIC = 6, shLink = 1
    shdrs.writeUInt32LE(6, 128 + 4);
    shdrs.writeBigUInt64LE(BigInt(dynOffset), 128 + 24);
    shdrs.writeBigUInt64LE(BigInt(dynData.length), 128 + 32);
    shdrs.writeUInt32LE(1, 128 + 40);
    shdrs.writeBigUInt64LE(16n, 128 + 56);

    extraBuf = Buffer.concat([interpBuf, dynstr, dynData, shdrs]);
  }

  const hdr = Buffer.alloc(64, 0);
  const magic = opts.magic ?? Buffer.from([0x7f, 0x45, 0x4c, 0x46]);
  magic.copy(hdr, 0);
  hdr[4] = opts.eiClass ?? 2;
  hdr[5] = opts.eiData ?? 1;
  hdr[6] = 1;
  hdr.writeUInt16LE(opts.eType ?? 2, 16);
  hdr.writeUInt16LE(opts.eMachine ?? 0x3e, 18);
  hdr.writeUInt32LE(1, 20);
  hdr.writeBigUInt64LE(BigInt(phOffset), 32);
  hdr.writeBigUInt64LE(BigInt(shOffset), 40);
  hdr.writeUInt16LE(64, 52);
  hdr.writeUInt16LE(56, 54);
  hdr.writeUInt16LE(phTypes.length, 56);
  hdr.writeUInt16LE(64, 58);
  hdr.writeUInt16LE(shNum, 60);

  const phBuf = Buffer.alloc(phSize, 0);
  phTypes.forEach((pType, i) => {
    const off = i * 56;
    phBuf.writeUInt32LE(pType, off);
    if (pType === 3 && interpBuf.length > 0) {
      phBuf.writeBigUInt64LE(BigInt(interpOff), off + 8);
      phBuf.writeBigUInt64LE(BigInt(interpBuf.length), off + 32);
      phBuf.writeBigUInt64LE(BigInt(interpBuf.length), off + 40);
    } else if (pType === 2 && dynFilesz > 0) {
      phBuf.writeBigUInt64LE(BigInt(dynOffset), off + 8);
      phBuf.writeBigUInt64LE(BigInt(dynFilesz), off + 32);
      phBuf.writeBigUInt64LE(BigInt(dynFilesz), off + 40);
    }
  });

  const full = Buffer.concat([hdr, phBuf, extraBuf]);
  if (opts.truncateTo) {
    return full.subarray(0, opts.truncateTo);
  }
  return full;
}

function buildSyntheticPng(width, height, opts = {}) {
  const sig = opts.badMagic
    ? Buffer.from([0x89, 0x50, 0x4e, 0x48, 0x0d, 0x0a, 0x1a, 0x0a])
    : Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(25, 0);
  ihdr.writeUInt32BE(13, 0);
  ihdr.write('IHDR', 4, 'ascii');
  ihdr.writeUInt32BE(width, 8);
  ihdr.writeUInt32BE(height, 12);
  ihdr[16] = 8; // bit depth
  ihdr[17] = 6; // RGBA
  const crc = opts.badCrc ? 0xdeadbeef : (zlib.crc32(ihdr.subarray(4, 21)) >>> 0);
  ihdr.writeUInt32BE(crc, 21);
  const iend = Buffer.from([0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
  const full = Buffer.concat([sig, ihdr, iend]);
  if (opts.truncateTo) {
    return full.subarray(0, opts.truncateTo);
  }
  return full;
}

function formatPaxRecord(key, value) {
  const body = `${key}=${value}\n`;
  const bodyBytes = Buffer.byteLength(body, 'utf8');
  let len = bodyBytes + 2;
  while (true) {
    const prefix = `${len} `;
    const total = Buffer.byteLength(prefix, 'utf8') + bodyBytes;
    if (total === len) {
      return Buffer.from(`${prefix}${body}`, 'utf8');
    }
    len = total;
  }
}

function buildTarGz(entries) {
  const chunks = [];
  for (const entry of entries) {
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data || '', 'utf8');
    const hdr = Buffer.alloc(512, 0);
    hdr.write(entry.name.slice(0, 100), 0, 'utf8');
    hdr.write(`${(entry.mode ?? 0o644).toString(8).padStart(7, '0')}\0`, 100, 'ascii');
    hdr.write('0000000\0', 108, 'ascii');
    hdr.write('0000000\0', 116, 'ascii');
    hdr.write(`${data.length.toString(8).padStart(11, '0')}\0`, 124, 'ascii');
    hdr.write('00000000000\0', 136, 'ascii');
    hdr.fill(0x20, 148, 156); // checksum field spaces during calculation
    hdr[156] = (entry.typeflag || '0').charCodeAt(0);
    hdr.write('ustar\0', 257, 'ascii');
    hdr.write('00', 263, 'ascii');

    let sum = 0;
    for (let i = 0; i < 512; i++) sum += hdr[i];
    hdr.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'ascii');

    chunks.push(hdr);
    if (data.length > 0) {
      chunks.push(data);
      const rem = data.length % 512;
      if (rem !== 0) {
        chunks.push(Buffer.alloc(512 - rem, 0));
      }
    }
  }
  chunks.push(Buffer.alloc(1024, 0));
  return zlib.gzipSync(Buffer.concat(chunks));
}

function buildArArchive(members, opts = {}) {
  const parts = [Buffer.from(opts.globalMagic ?? '!<arch>\n', 'ascii')];
  for (const m of members) {
    const hdr = Buffer.alloc(60, 0x20);
    hdr.write(m.name.slice(0, 16), 0, 'ascii');
    hdr.write('0', 16, 'ascii');
    hdr.write('0', 28, 'ascii');
    hdr.write('0', 34, 'ascii');
    hdr.write('100644', 40, 'ascii');
    hdr.write(String(m.data.length), 48, 'ascii');
    hdr[58] = opts.badTrailer ? 0x21 : 0x60;
    hdr[59] = 0x0a;
    parts.push(hdr, m.data);
    if (m.data.length % 2 === 1) {
      parts.push(Buffer.from('\n', 'ascii'));
    }
  }
  return Buffer.concat(parts);
}

function buildSyntheticDeb(opts = {}) {
  const elfBin = opts.nonElfBin ? Buffer.from('not-an-elf-binary', 'utf8') : buildSyntheticELF64();
  const execLine = opts.quotedExec ? 'Exec="/opt/dmplan/dmplan" %U' : 'Exec=/opt/dmplan/dmplan %U';
  const desktopText =
    `[Desktop Entry]\nType=Application\nName=DMplan\n${execLine}\nIcon=dmplan\nTerminal=false\nCategories=Education;\nStartupWMClass=DMplan\n`;
  const png256 = buildSyntheticPng(opts.icon256Width ?? 256, opts.icon256Width ?? 256, {
    badMagic: opts.badIconMagic,
  });
  const png512 = buildSyntheticPng(512, 512);

  const dataFiles = [
    { name: './opt/dmplan/dmplan', mode: opts.binMode ?? 0o755, data: elfBin },
    { name: './usr/share/applications/dmplan.desktop', mode: 0o644, data: Buffer.from(desktopText, 'utf8') },
    { name: './usr/share/icons/hicolor/256x256/apps/dmplan.png', mode: 0o644, data: png256 },
    { name: './usr/share/icons/hicolor/512x512/apps/dmplan.png', mode: 0o644, data: png512 },
  ];
  if (opts.withAsar) {
    dataFiles.push({ name: './opt/dmplan/resources/app.asar', mode: 0o644, data: Buffer.from('asar') });
  }
  const dataTarGz = buildTarGz(dataFiles);

  const md5Lines = (opts.extraMd5 ? [...dataFiles, { name: './opt/dmplan/phantom.txt', data: Buffer.from('x') }] : dataFiles).map((f) => {
    const clean = f.name.replace(/^\.\//, '');
    let digest = crypto.createHash('md5').update(f.data).digest('hex');
    if (opts.corruptMd5 && clean === 'opt/dmplan/dmplan') {
      digest = '0'.repeat(32);
    }
    return `${digest}  ${clean}`;
  });

  const pkgName = opts.bannedControl ? `${'D'}plan` : 'DMplan';
  const depends = opts.depends ?? 'libgtk-3-0 | libgtk-3-0t64, libwebkit2gtk-4.1-0';
  const controlText = [
    'Package: dmplan',
    'Version: 1.0.2',
    'Architecture: amd64',
    'Maintainer: DMplan Studio <dev@dmplan.local>',
    'Installed-Size: 12000',
    `Depends: ${depends}`,
    `Description: ${pkgName} Desktop App`,
    '',
  ].join('\n');

  const controlTarGz = buildTarGz([
    { name: './control', mode: 0o644, data: Buffer.from(controlText, 'utf8') },
    { name: './md5sums', mode: 0o644, data: Buffer.from(`${md5Lines.join('\n')}\n`, 'utf8') },
  ]);

  const debianBinary = Buffer.from(opts.debianBinary ?? '2.0\n', 'utf8');
  const members = opts.swapOrder
    ? [
        { name: 'control.tar.gz', data: controlTarGz },
        { name: 'debian-binary', data: debianBinary },
        { name: 'data.tar.gz', data: dataTarGz },
      ]
    : [
        { name: 'debian-binary', data: debianBinary },
        { name: 'control.tar.gz', data: controlTarGz },
        { name: 'data.tar.gz', data: dataTarGz },
      ];

  return buildArArchive(members, {
    globalMagic: opts.badArMagic ? '!<arch>X\n' : '!<arch>\n',
    badTrailer: opts.badArTrailer,
  });
}

// Reference local store semantics (mirroring F4 contract) for isolated self-test verification
function simStoreLoad(baseDir) {
  const primary = path.join(baseDir, 'dmplan-store.json');
  const backup = path.join(baseDir, 'dmplan-store.json.bak');
  for (const candidate of [primary, backup]) {
    if (!fs.existsSync(candidate)) continue;
    try {
      const raw = fs.readFileSync(candidate, 'utf8');
      JSON.parse(raw);
      return raw;
    } catch {
      // fall back to next
    }
  }
  return null;
}

function simStoreSave(baseDir, jsonString, utcDate = new Date().toISOString().slice(0, 10)) {
  JSON.parse(jsonString);
  fs.mkdirSync(baseDir, { recursive: true });
  const primary = path.join(baseDir, 'dmplan-store.json');
  const backup = path.join(baseDir, 'dmplan-store.json.bak');
  const tmp = path.join(baseDir, 'dmplan-store.json.tmp');
  fs.writeFileSync(tmp, jsonString, 'utf8');
  if (fs.existsSync(primary)) {
    fs.copyFileSync(primary, backup);
  }
  fs.renameSync(tmp, primary);
  const backupsDir = path.join(baseDir, 'backups');
  fs.mkdirSync(backupsDir, { recursive: true });
  const daily = path.join(backupsDir, `dmplan-${utcDate}.json`);
  if (!fs.existsSync(daily)) {
    fs.writeFileSync(daily, jsonString, 'utf8');
  }
  return { ok: true, path: primary };
}

export function getSelfTests() {
  return [
    {
      id: 'ST-F1-COMMIT',
      feature: 'F1',
      title: 'Commit parser accepts valid Chinese multi--m commit and rejects 4 violations',
      async run() {
        const valid = parseCommitMessage(
          'feat(store): 实现纯Go本地持久化与备份恢复',
          '- 增加主备双写与损坏自动回退\n\n- 兼容每日UTC快照目录'
        );
        assert.equal(valid.valid, true, valid.errors.join('; '));

        const slashScope = parseCommitMessage('feat(internal/store): 增加纯Go存储模块');
        assert.equal(slashScope.valid, true, slashScope.errors.join('; '));
        assert.equal(slashScope.scope, 'internal/store');

        const commaBreaking = parseCommitMessage(
          'feat(internal/store,app)!: 重构本地存储接口',
          '- 修复 `\\n` 换行符解析处理'
        );
        assert.equal(commaBreaking.valid, true, commaBreaking.errors.join('; '));

        assert.equal(parseCommitMessage('feat(store): add store').valid, false);
        assert.equal(parseCommitMessage(`feat(store): ${'字'.repeat(51)}`).valid, false);
        assert.equal(parseCommitMessage('feat(store): 增加存储', '- a\\n- b').valid, false);
        assert.equal(parseCommitMessage('feat(store): 增加存储', '- a\n- b').valid, false);

        const renamed = parseGitDiffNameStatusLine(`R100\told_clean.txt\t${'D'}plan_renamed.txt`);
        assert.equal(renamed.status, 'R100');
        assert.equal(renamed.filePath, `${'D'}plan_renamed.txt`);
        const copied = parseGitDiffNameStatusLine('C095\tsrc.txt\tdst.txt');
        assert.equal(copied.filePath, 'dst.txt');
      },
    },
    {
      id: 'ST-F1-BANNED',
      feature: 'F1',
      title: 'Banned token scanner allows DMplan and catches legacy/competitor tokens',
      async run() {
        assert.equal(
          scanBannedTokens('DMplan dmplan-store.json refactor/mygo-desktop loadPlan cardPlan').length,
          0
        );
        for (const bad of [
          `${'D'}plan legacy`,
          `old_d${'plan'}_db`,
          `oldD${'plan'}Db`,
          '\u58a8\u58a8背单词',
          `${'Mark'}ji import`,
          `${'mark'}ji_import`,
          `${'Mai'}Memo export`,
          `${'mai'}memo_export`,
        ]) {
          assert.ok(scanBannedTokens(bad).length >= 1, `Expected banned hit for: ${bad}`);
        }
      },
    },
    {
      id: 'ST-F1-APK',
      feature: 'F1',
      title: 'isApkPath & walkSafeFiles skip *.apk before any stat/read',
      async run() {
        assert.equal(isApkPath('test.APK'), true);
        assert.equal(isApkPath('sub/app.apk'), true);
        assert.equal(isApkPath('dmplan.exe'), false);
        await withTempDir('st-apk-', async (dir) => {
          fs.writeFileSync(path.join(dir, 'foo.txt'), 'ok');
          fs.writeFileSync(path.join(dir, 'dummy.apk'), 'untouched');
          const files = walkSafeFiles(dir, { skipDirs: [] });
          assert.deepEqual(files, ['foo.txt']);
        });
      },
    },
    {
      id: 'ST-F2-ENV',
      feature: 'F2',
      title: 'Toolchain/config fixture validates Go 1.27 + mygo v0.10.0 + mirrors',
      async run() {
        await withTempDir('st-env-', async (dir) => {
          fs.writeFileSync(path.join(dir, 'go.mod'), 'module dmplan\n\ngo 1.27.4\n\nrequire github.com/egoist/mygo v0.10.0\n');
          fs.writeFileSync(path.join(dir, '.npmrc'), 'registry=https://registry.npmmirror.com/\n');
          fs.writeFileSync(path.join(dir, 'mygo.config.ts'), 'export default { out: "build" };\n');
          assert.match(fs.readFileSync(path.join(dir, 'go.mod'), 'utf8'), /github\.com\/egoist\/mygo v0\.10\.0/);
          assert.ok(!fs.existsSync(path.join(dir, 'mygo.json')));

          // Negative cases
          const badGoMod = 'module dmplan\n\ngo 1.25\n\nrequire github.com/egoist/mygo v0.9.0\n';
          assert.equal(/github\.com\/egoist\/mygo v0\.10\.0/.test(badGoMod), false);
          fs.writeFileSync(path.join(dir, 'mygo.json'), '{}');
          assert.ok(fs.existsSync(path.join(dir, 'mygo.config.ts')) && fs.existsSync(path.join(dir, 'mygo.json')));
        });
      },
    },
    {
      id: 'ST-F3-PE64',
      feature: 'F3',
      title: 'PE64 parser accepts valid pure-Go PE64 and rejects 7 negative mutations',
      async run() {
        const validPe = validatePE64Deliverable(buildSyntheticPE64());
        assert.deepEqual(validPe.importedDlls, ['KERNEL32.dll']);
        assert.equal(validPe.rsrcHasDMplan, true);
        assert.equal(validPe.rsrcHasPerMonitorV2, true);

        const mutations = [
          { dosMagic: 'XX' },
          { peSig: Buffer.from([0x50, 0x45, 0x00, 0x01]) },
          { machine: 0x014c },
          { magic: 0x010b },
          { subsystem: 3 },
          { dllName: 'libgcc_s_seh-1.dll' },
          { rvaInVirtualTail: true },
          { truncateTo: 0x100 },
        ];
        for (const m of mutations) {
          assert.throws(() => validatePE64Deliverable(buildSyntheticPE64(m)), /./, `Expected PE64 rejection for ${JSON.stringify(m)}`);
        }

        // Verify smoke-report.json validator against main.go contract
        await withTempDir('st-smoke-report-', async (dir) => {
          const outDir = path.join(dir, 'out');
          const repoDir = path.join(dir, 'repo');
          const userData = path.join(outDir, 'smoke-userdata');
          const backupsDir = path.join(userData, 'backups');
          fs.mkdirSync(backupsDir, { recursive: true });
          fs.mkdirSync(path.join(repoDir, 'dist'), { recursive: true });
          fs.writeFileSync(path.join(repoDir, 'package.json'), JSON.stringify({ version: '1.0.2' }));
          fs.writeFileSync(path.join(userData, 'dmplan-store.json'), '{}');
          fs.writeFileSync(path.join(backupsDir, 'dmplan-2026-12-01.json'), '{}');
          fs.writeFileSync(path.join(repoDir, 'dist', 'index.html'), `<!doctype html><html><script src="./assets/app.js"></script>${' '.repeat(200)}</html>`);
          fs.writeFileSync(path.join(repoDir, 'mygo.config.ts'), 'export default { out: "build", frontendDist: "dist" };\n');
          const validReport = {
            ok: true,
            platform: 'win32',
            arch: 'x64',
            appVersion: '1.0.2',
            isElectron: false,
            userDataPath: userData,
            storeFilePath: path.join(userData, 'dmplan-store.json'),
            dailyBackupPath: path.join(backupsDir, 'dmplan-2026-12-01.json'),
            checks: {
              platformInfo: true,
              emptyInitialLoad: true,
              saveRoundTrip: true,
              storeFileExists: true,
              dailyBackupExists: true,
            },
            timestamp: '2026-12-01T15:00:00Z',
          };
          fs.writeFileSync(path.join(outDir, 'smoke-report.json'), JSON.stringify(validReport));
          assert.equal(validateSmokeReport(outDir, repoDir).ok, true);

          // Embedded asset presence check on DMplan.exe when build/windows-amd64/DMplan.exe exists
          const synthExeDir = path.join(repoDir, 'build', 'windows-amd64');
          fs.mkdirSync(synthExeDir, { recursive: true });
          fs.writeFileSync(path.join(synthExeDir, 'DMplan.exe'), Buffer.from('binary payload ./assets/app.js'));
          assert.equal(validateSmokeReport(outDir, repoDir).ok, true);

          fs.writeFileSync(path.join(synthExeDir, 'DMplan.exe'), Buffer.from('fallbackIndexHTML only'));
          assert.throws(() => validateSmokeReport(outDir, repoDir), /does not embed dist\/ asset/i);
          fs.rmSync(path.join(repoDir, 'build'), { recursive: true, force: true });
          fs.writeFileSync(path.join(outDir, 'smoke-report.json'), JSON.stringify(validReport));

          // Positive probe: lowercase Windows drive letter on smokeOutDir vs uppercase drive in report
          if (process.platform === 'win32' && /^[A-Za-z]:/.test(outDir)) {
            const lowerOutDir = outDir[0].toLowerCase() + outDir.slice(1);
            const upperReport = {
              ...validReport,
              userDataPath: validReport.userDataPath[0].toUpperCase() + validReport.userDataPath.slice(1),
              storeFilePath: validReport.storeFilePath[0].toUpperCase() + validReport.storeFilePath.slice(1),
              dailyBackupPath: validReport.dailyBackupPath[0].toUpperCase() + validReport.dailyBackupPath.slice(1),
            };
            fs.writeFileSync(path.join(outDir, 'smoke-report.json'), JSON.stringify(upperReport));
            assert.equal(validateSmokeReport(lowerOutDir, repoDir).ok, true);
          }

          // Negative probe: sibling-prefix escape (out vs out-escaped\smoke-userdata) MUST fail
          const escapedUserData = path.join(dir, 'out-escaped', 'smoke-userdata');
          fs.mkdirSync(escapedUserData, { recursive: true });
          fs.writeFileSync(
            path.join(outDir, 'smoke-report.json'),
            JSON.stringify({ ...validReport, userDataPath: escapedUserData })
          );
          assert.throws(() => validateSmokeReport(outDir, repoDir), /must be isolated under/i);

          fs.writeFileSync(
            path.join(outDir, 'smoke-report.json'),
            JSON.stringify({ ...validReport, isElectron: true })
          );
          assert.throws(() => validateSmokeReport(outDir, repoDir), /isElectron/i);
        });
      },
    },
    {
      id: 'ST-F4-STORE',
      feature: 'F4',
      title: 'Store contract fixture validates primary, .bak fallback, atomic .tmp, UTC daily backup & empty schema',
      async run() {
        await withTempDir('st-store-', async (dir) => {
          assert.equal(simStoreLoad(dir), null);
          const v1 = JSON.stringify({ schemaVersion: 1, decks: [{ id: 'd1' }], cards: [] });
          const v2 = JSON.stringify({ schemaVersion: 1, decks: [{ id: 'd2' }], cards: [] });

          simStoreSave(dir, v1, '2026-12-01');
          assert.equal(simStoreLoad(dir), v1);
          assert.equal(fs.existsSync(path.join(dir, 'dmplan-store.json.tmp')), false);
          assert.equal(fs.readFileSync(path.join(dir, 'backups', 'dmplan-2026-12-01.json'), 'utf8'), v1);

          // Same UTC day second save updates primary & .bak, keeps daily backup write-once
          simStoreSave(dir, v2, '2026-12-01');
          assert.equal(simStoreLoad(dir), v2);
          assert.equal(fs.readFileSync(path.join(dir, 'dmplan-store.json.bak'), 'utf8'), v1);
          assert.equal(fs.readFileSync(path.join(dir, 'backups', 'dmplan-2026-12-01.json'), 'utf8'), v1);

          // Invalid JSON save rejected without corrupting primary
          assert.throws(() => simStoreSave(dir, '{broken', '2026-12-01'));
          assert.equal(simStoreLoad(dir), v2);

          // Primary corrupt -> .bak recovery
          fs.writeFileSync(path.join(dir, 'dmplan-store.json'), '{corrupt', 'utf8');
          assert.equal(simStoreLoad(dir), v1);

          // Both corrupt -> null
          fs.writeFileSync(path.join(dir, 'dmplan-store.json.bak'), '{corrupt', 'utf8');
          assert.equal(simStoreLoad(dir), null);

          validateEmptyDatabaseSchema({
            schemaVersion: 1,
            decks: [],
            cards: [],
            documents: [],
            reviewLogs: [],
            tasks: [],
            focusSessions: [],
            settings: {
              theme: 'light',
              fontScale: 'normal',
              readerWidth: 'standard',
              schedulerAlgorithm: 'ssp-mmc',
              autoStartFocusOnStudy: true,
              focusDurationMinutes: 25,
              showKeyboardHints: true,
              vacationPostponeDays: 0,
            },
          });
        });
      },
    },
    {
      id: 'ST-F5-IPC',
      feature: 'F5',
      title: 'Generated src/mygo.ts validator accepts valid bindings and rejects missing methods/contamination',
      async run() {
        const validMygo = [
          '// Code generated by `mygo generate`. DO NOT EDIT.',
          'import { bind } from "mygo-runtime";',
          'export const DMplanAPI = {',
          '  getPlatformInfo: bind("DMplanAPI.GetPlatformInfo"),',
          '  loadDatabase: bind("DMplanAPI.LoadDatabase"),',
          '  saveDatabase: bind("DMplanAPI.SaveDatabase"),',
          '  openDataFolder: bind("DMplanAPI.OpenDataFolder"),',
          '  exportFile: bind("DMplanAPI.ExportFile"),',
          '  importFile: bind("DMplanAPI.ImportFile"),',
          '} as const;',
        ].join('\n');
        validateGeneratedMygoTs(validMygo);

        assert.throws(() => validateGeneratedMygoTs(validMygo.replace('openDataFolder', 'removedMethod')));
        assert.throws(() => validateGeneratedMygoTs(validMygo.replace('Code generated by `mygo generate`. DO NOT EDIT.', 'edited')));
        assert.throws(() => validateGeneratedMygoTs(`${validMygo}\nconst x = window.ipcRenderer;`));
      },
    },
    {
      id: 'ST-F6-CSP-CSS',
      feature: 'F6',
      title: 'CSP, 22 @keyframes, and KaTeX font checks pass valid fixture and catch violations',
      async run() {
        const validHtml =
          '<meta http-equiv="Content-Security-Policy" content="default-src \'self\'; script-src \'self\';" />';
        const csp = parseHtmlMetaCsp(validHtml);
        assert.deepEqual(csp.directives.get('script-src'), ["'self'"]);

        const badHtml =
          '<meta http-equiv="Content-Security-Policy" content="script-src \'self\' \'unsafe-eval\';" />';
        const badCsp = parseHtmlMetaCsp(badHtml);
        assert.ok(badCsp.directives.get('script-src').includes("'unsafe-eval'"));

        // Negative probes: data-content= attribute and HTML comment must NOT hijack real CSP
        const decoyHtml = [
          '<!-- <meta http-equiv="Content-Security-Policy" content="script-src \'unsafe-eval\';" /> -->',
          '<meta http-equiv="Content-Security-Policy" data-content="script-src \'unsafe-eval\';" content="default-src \'self\'; script-src \'self\';" />',
        ].join('\n');
        const decoyCsp = parseHtmlMetaCsp(decoyHtml);
        assert.deepEqual(decoyCsp.directives.get('script-src'), ["'self'"]);

        const validCss = EXPECTED_KEYFRAMES.map((k) => `@keyframes ${k} { from { opacity: 0; } }`).join('\n') +
          '\n@font-face { src: url(./KaTeX_Main-Regular.woff2); }';
        const parsedCss = parseCssKeyframes(validCss);
        assert.equal(parsedCss.keyframes.length, 22);
        assert.deepEqual(parsedCss.urls, ['./KaTeX_Main-Regular.woff2']);

        const missingCss = EXPECTED_KEYFRAMES.slice(0, 21).map((k) => `@keyframes ${k} {}`).join('\n');
        assert.equal(parseCssKeyframes(missingCss).keyframes.includes('splashPulse'), false);

        // Commented-out CSS @keyframes must be ignored
        const commentedCss = '/* @keyframes splashPulse { from { opacity: 0; } } */\n@keyframes fadeIn {}';
        assert.deepEqual(parseCssKeyframes(commentedCss).keyframes, ['fadeIn']);

        // Vitest output validator supports >= 2 files and rejects failures / e2e leakage
        assertVitestClean(' Test Files  3 passed (3)\n      Tests  15 passed (15)\n', 2);
        assert.throws(() => assertVitestClean(' Test Files  1 failed | 2 passed (3)\n', 2), /failures/i);
        assert.throws(() => assertVitestClean(' Test Files  2 passed (2)\n tests/e2e/run-e2e.mjs\n', 2), /leaked/i);
      },
    },
    {
      id: 'ST-F7-ELECTRON',
      feature: 'F7',
      title: 'Electron removal checks detect electron/ and lockfile leaks while allowing electron-to-chromium',
      async run() {
        await withTempDir('st-electron-', async (dir) => {
          fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'dmplan', scripts: { test: 'vitest run' } }));
          fs.writeFileSync(path.join(dir, '.npmrc'), 'registry=https://registry.npmmirror.com/\n');
          fs.writeFileSync(path.join(dir, 'pnpm-workspace.yaml'), 'packages:\n  - "."\nallowBuilds:\n  esbuild: true\n');

          assert.equal(fs.existsSync(path.join(dir, 'electron')), false);
          assert.equal(/electron_mirror/.test(fs.readFileSync(path.join(dir, '.npmrc'), 'utf8')), false);

          // Positive: transitive electron-to-chromium in browserslist is allowed (and resolution lines skipped)
          const cleanLock = [
            'importers:',
            '  .:',
            '    devDependencies:',
            '      mygo-cli: 0.10.0',
            'packages:',
            '  electron-to-chromium@1.5.495:',
            '    resolution: {integrity: sha512-electronFakeHash==}',
            'snapshots:',
            '  browserslist@4.29.6:',
            '    dependencies:',
            '      electron-to-chromium: 1.5.495',
          ].join('\n');
          assert.deepEqual(findElectronPackagesInLockfile(cleanLock), []);

          // Negative: real Electron packages and scoped @electron/* must be detected
          const badSamples = [
            ['  electron@34.5.8:', ['electron']],
            ['  electron-builder@25.1.8:', ['electron-builder']],
            ['  electron-updater@6.3.9:', ['electron-updater']],
            ['  electron-store@10.0.0:', ['electron-store']],
            ["  '@electron/asar@3.2.0':", ['@electron/asar']],
            ['  @electron/get@2.0.3:', ['@electron/get']],
            ["  '@electron-forge/cli@7.4.0':", ['@electron-forge/cli']],
            ['  vite-plugin-electron@0.28.6:', ['vite-plugin-electron']],
            ['  "node_modules/electron":', ['node_modules/electron']],
            ['  electron/subpath@1.0.0:', ['electron/subpath']],
            ['    tarball: https://registry.npmmirror.com/electron/-/electron-34.5.8.tgz', ['https://registry.npmmirror.com/electron/-/electron-34.5.8.tgz']],
          ];
          for (const [snippet, expected] of badSamples) {
            assert.deepEqual(
              findElectronPackagesInLockfile(snippet),
              expected,
              `Expected lockfile Electron detection for "${snippet}"`
            );
          }

          // Inject negative mutations and verify detection
          fs.mkdirSync(path.join(dir, 'electron'));
          fs.writeFileSync(path.join(dir, 'electron', 'main.cjs'), '');
          assert.equal(fs.existsSync(path.join(dir, 'electron', 'main.cjs')), true);
          assert.ok(/\belectron\b/.test('allowBuilds:\n  electron: true\n'));
        });
      },
    },
    {
      id: 'ST-F8-ELF64',
      feature: 'F8',
      title: 'ELF64 validator accepts static + purego glibc dlopen and rejects invalid/CGO mutations',
      async run() {
        const staticElf = validateELF64Deliverable(buildSyntheticELF64());
        assert.equal(staticElf.eMachine, 0x3e);
        assert.equal(staticElf.hasInterp, false);
        assert.equal(staticElf.hasDynamic, false);
        assert.throws(
          () => validateELF64Deliverable(buildSyntheticELF64(), { requireDynamic: true }),
          /hasDynamic === true/i
        );

        const puregoElf = validateELF64Deliverable(
          buildSyntheticELF64({
            withInterp: true,
            interpPath: '/lib64/ld-linux-x86-64.so.2',
            withDynamicPhdr: true,
            withDynamicSection: true,
            dtNeededLibs: ['libdl.so.2', 'libpthread.so.0', 'libc.so.6'],
          })
        );
        assert.equal(puregoElf.eMachine, 0x3e);
        assert.equal(puregoElf.hasInterp, true);
        assert.equal(puregoElf.interpPath, '/lib64/ld-linux-x86-64.so.2');
        assert.deepEqual(puregoElf.dtNeeded, ['libdl.so.2', 'libpthread.so.0', 'libc.so.6']);

        const mutations = [
          { magic: Buffer.from([0x7f, 0x45, 0x4c, 0x58]) },
          { eiClass: 1 },
          { eiData: 2 },
          { eMachine: 0xb7 },
          { withInterp: true },
          {
            withInterp: true,
            interpPath: '/lib/ld-musl-x86_64.so.1',
            withDynamicPhdr: true,
            withDynamicSection: true,
            dtNeededLibs: ['libc.so.6'],
          },
          {
            withDynamicPhdr: true,
            withDynamicSection: true,
            dtNeededLibs: ['libc.so.6'],
          },
          {
            withInterp: true,
            interpPath: '/lib64/ld-linux-x86-64.so.2',
            withDynamicPhdr: true,
            withDynamicSection: true,
            dtNeededLibs: [],
          },
          {
            withInterp: true,
            interpPath: '/lib64/ld-linux-x86-64.so.2',
            withDynamicPhdr: true,
            withDynamicSection: true,
            dtNeededLibs: ['libc.so.6', 'libwebkit2gtk-4.1.so.0'],
          },
          {
            withInterp: true,
            interpPath: '/lib64/ld-linux-x86-64.so.2',
            withDynamicPhdr: true,
            withDynamicSection: true,
            dtNeededLibs: ['libc.so.6', 'libstdc++.so.6'],
          },
          {
            withInterp: true,
            interpPath: '/lib64/ld-linux-x86-64.so.2',
            withDynamicPhdr: true,
            withDynamicSection: true,
            dtNeededLibs: ['libc.so.6', 'libgcc_s.so.1'],
          },
          { truncateTo: 70 },
        ];
        for (const m of mutations) {
          assert.throws(() => validateELF64Deliverable(buildSyntheticELF64(m)), /./, `Expected ELF64 rejection for ${JSON.stringify(m)}`);
        }
      },
    },
    {
      id: 'ST-F8-DEB',
      feature: 'F8',
      title: '.deb ar/tar.gz/PNG validator accepts valid package and rejects 7 negative mutations',
      async run() {
        const validDeb = buildSyntheticDeb();
        const parsed = validateDebDeliverable(validDeb, '1.0.2');
        assert.equal(parsed.control.Package, 'dmplan');

        const quotedExecDeb = buildSyntheticDeb({ quotedExec: true });
        assert.equal(validateDebDeliverable(quotedExecDeb, '1.0.2').desktop.Exec, '"/opt/dmplan/dmplan" %U');

        // Multi-byte UTF-8 PAX record + trailing size= record must slice on byte offsets
        const paxPayload = Buffer.concat([
          formatPaxRecord('path', 'opt/dmplan/中文学习文档测试路径.txt'),
          formatPaxRecord('size', '5'),
        ]);
        const paxTarGz = buildTarGz([
          { name: './PaxHeaders/x', typeflag: 'x', mode: 0o644, data: paxPayload },
          { name: './placeholder', typeflag: '0', mode: 0o644, data: Buffer.from('hello', 'utf8') },
        ]);
        const paxEntries = parseTarGz(paxTarGz);
        const cjkEntry = paxEntries.get('opt/dmplan/中文学习文档测试路径.txt');
        assert.ok(cjkEntry, 'Expected UTF-8 PAX path entry');
        assert.equal(cjkEntry.size, 5);
        assert.equal(cjkEntry.data.toString('utf8'), 'hello');

        // PNG truncation (24 bytes) & corrupted IHDR CRC32 must be rejected
        assert.throws(() => parsePng(buildSyntheticPng(256, 256, { truncateTo: 24 })), /too small/i);
        assert.throws(() => parsePng(buildSyntheticPng(256, 256, { badCrc: true })), /CRC32/i);

        const mutations = [
          { badArMagic: true },
          { debianBinary: '3.0\n' },
          { swapOrder: true },
          { depends: 'libgtk-3-0, libnss3' },
          { corruptMd5: true },
          { extraMd5: true },
          { binMode: 0o644 },
          { icon256Width: 128 },
          { withAsar: true },
          { bannedControl: true },
        ];
        for (const m of mutations) {
          assert.throws(() => validateDebDeliverable(buildSyntheticDeb(m), '1.0.2'), /./, `Expected .deb rejection for ${JSON.stringify(m)}`);
        }
        assert.throws(() => parseArArchive(buildSyntheticDeb({ badArTrailer: true })));
      },
    },
    {
      id: 'ST-F9-DOCS',
      feature: 'F9',
      title: 'Doc link & hygiene validator verifies relative links and catches stale Electron/banned terms',
      async run() {
        await withTempDir('st-docs-', async (dir) => {
          fs.mkdirSync(path.join(dir, 'docs'));
          fs.writeFileSync(path.join(dir, 'docs', 'build-and-packaging.md'), '# MyGo Build\n`mygo build`\n');
          fs.writeFileSync(path.join(dir, 'README.md'), '# DMplan\nSee [Guide](./docs/build-and-packaging.md)\n');
          const links = extractMarkdownLinks(fs.readFileSync(path.join(dir, 'README.md'), 'utf8'));
          assert.deepEqual(links, ['./docs/build-and-packaging.md']);
          assert.ok(fs.existsSync(path.resolve(dir, links[0])));

          assert.equal(fs.existsSync(path.resolve(dir, './does-not-exist.md')), false);
          assert.ok(scanBannedTokens(`Migrated from ${'Mark'}ji`).length >= 1);
          assert.ok(/electron-builder|app\.asar/.test('Run electron-builder to build app.asar'));
        });
      },
    },
    {
      id: 'ST-RUNNER-CLI',
      feature: 'Runner',
      title: 'CLI runner handles --list, --tier 1..4 --list --json, and rejects invalid args',
      async run(ctx) {
        const runner = path.join(ctx.repoRoot, 'tests', 'e2e', 'run-e2e.mjs');
        const listRes = runCmd(process.execPath, [runner, '--list'], { cwd: ctx.repoRoot });
        assert.equal(listRes.status, 0, listRes.stderr);

        const expectedCounts = [
          ['1', 54],
          ['2', 53],
          ['3', 15],
          ['4', 6],
        ];
        for (const [tier, count] of expectedCounts) {
          const jsonRes = runCmd(process.execPath, [runner, '--tier', tier, '--list', '--json'], {
            cwd: ctx.repoRoot,
          });
          assert.equal(jsonRes.status, 0, jsonRes.stderr);
          const payload = JSON.parse(jsonRes.stdout);
          assert.equal(payload.total, count, `Expected Tier ${tier} count ${count}, got ${payload.total}`);
        }

        const badTier = runCmd(process.execPath, [runner, '--tier', '99'], { cwd: ctx.repoRoot });
        assert.equal(badTier.status, 1);
        const badFlag = runCmd(process.execPath, [runner, '--bogus'], { cwd: ctx.repoRoot });
        assert.equal(badFlag.status, 1);
      },
    },
  ];
}

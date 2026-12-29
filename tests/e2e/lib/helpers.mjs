import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';

export const BANNED_TOKENS = [
  { name: 'D-name', regex: /(?<![A-Za-z])[dD][pP][lL][aA][nN]|(?<=[a-z])D[pP][lL][aA][nN]/ },
  { name: 'CJK-M', regex: /\u58a8\u58a8/u },
  { name: 'M-j', regex: new RegExp('mark' + 'ji', 'i') },
  { name: 'M-m', regex: new RegExp('mai' + 'memo', 'i') },
];

export const ALLOWED_COMMIT_TYPES = new Set([
  'feat',
  'fix',
  'docs',
  'style',
  'refactor',
  'perf',
  'test',
  'build',
  'ci',
  'chore',
  'revert',
]);

export const EXPECTED_KEYFRAMES = [
  'titleIn',
  'fadeIn',
  'riseIn',
  'popIn',
  'floatGlow',
  'overlayIn',
  'overlayOut',
  'cardInForward',
  'cardInBack',
  'dockIn',
  'ratingIn',
  'clozeReveal',
  'correctPulse',
  'wrongShake',
  'modalIn',
  'toastIn',
  'toastOut',
  'drawLine',
  'dotPop',
  'barGrowY',
  'barGrowX',
  'splashPulse',
];

export const EXPECTED_API_METHODS_GO = [
  'GetPlatformInfo',
  'LoadDatabase',
  'SaveDatabase',
  'OpenDataFolder',
  'ExportFile',
  'ImportFile',
];

export const EXPECTED_API_METHODS_TS = [
  'getPlatformInfo',
  'loadDatabase',
  'saveDatabase',
  'openDataFolder',
  'exportFile',
  'importFile',
];

export const ALLOWED_PUREGO_GLIBC_LIBS = new Set([
  'libdl.so.2',
  'libpthread.so.0',
  'libc.so.6',
]);

const ALLOWED_LOCKFILE_ELECTRON_TRANSITIVE = new Set(['electron-to-chromium']);

export function findElectronPackagesInLockfile(lockText) {
  const hits = new Set();
  const lines = String(lockText || '').split(/\r?\n/);
  const pkgRegex =
    /(?:^|[\s'"(])((?:node_modules\/)*(?:@[A-Za-z0-9_.-]+\/)?[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*)(?=[:@\s'")]|$)/gi;
  for (const line of lines) {
    const tarballMatch = line.match(/tarball:\s*([^\s,'"}]+)/i);
    if (tarballMatch) {
      const url = tarballMatch[1];
      if (/electron/i.test(url) && !/electron-to-chromium/i.test(url)) {
        hits.add(url);
      }
    }
    if (/^\s*resolution:\s*\{/.test(line)) continue;
    let match;
    pkgRegex.lastIndex = 0;
    while ((match = pkgRegex.exec(line)) !== null) {
      const raw = match[1];
      const stripped = raw.replace(/^(?:node_modules\/)+/i, '');
      const pkg = stripped.toLowerCase();
      if (pkg.includes('electron') && !ALLOWED_LOCKFILE_ELECTRON_TRANSITIVE.has(pkg)) {
        hits.add(raw);
      }
    }
  }
  return [...hits];
}

export function parseGitDiffNameStatusLine(line) {
  const parts = String(line || '').split(/\t+/);
  const status = (parts[0] || '').trim();
  const oldPath = (parts[1] || '').trim();
  const filePath =
    (status.startsWith('R') || status.startsWith('C')) && parts.length >= 3
      ? parts[2].trim()
      : oldPath;
  return { status, oldPath, filePath };
}

export function isApkPath(filePath) {
  return /\.apk$/i.test(String(filePath || '').trim());
}

export function resolveGoBin() {
  const candidates = [];
  if (process.env.GO_BIN) {
    candidates.push(process.env.GO_BIN);
  }
  const home = os.homedir();
  if (process.platform === 'win32') {
    candidates.push(path.join(home, '.local', 'go', 'bin', 'go.exe'));
    candidates.push('C:\\Users\\Administrator\\.local\\go\\bin\\go.exe');
  } else {
    candidates.push(path.join(home, '.local', 'go', 'bin', 'go'));
    candidates.push('/usr/local/go/bin/go');
  }
  for (const c of candidates) {
    if (c && fs.existsSync(c)) {
      return c;
    }
  }
  const pathDirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const exeName = process.platform === 'win32' ? 'go.exe' : 'go';
  for (const dir of pathDirs) {
    const full = path.join(dir, exeName);
    if (fs.existsSync(full)) {
      return full;
    }
  }
  return exeName;
}

export function goEnv(overrides = {}) {
  const goBin = resolveGoBin();
  const goBinDir = path.isAbsolute(goBin) ? path.dirname(goBin) : '';
  const home = os.homedir();
  const gopath = process.env.GOPATH || path.join(home, 'go');
  const goUserBin = path.join(gopath, 'bin');
  const pathParts = [goBinDir, goUserBin, process.env.PATH || ''].filter(Boolean);
  return {
    ...process.env,
    PATH: pathParts.join(path.delimiter),
    GOPATH: gopath,
    CGO_ENABLED: '0',
    GOPROXY: process.env.GOPROXY || 'https://mirrors.aliyun.com/goproxy/,direct',
    ...overrides,
  };
}

export function runCmd(cmd, args = [], opts = {}) {
  const isWinCmdShim =
    process.platform === 'win32' &&
    typeof cmd === 'string' &&
    /^(pnpm|npm|npx|corepack)$/i.test(path.basename(cmd));

  const useShell = opts.shell !== undefined ? opts.shell : isWinCmdShim;
  const result = spawnSync(cmd, args, {
    cwd: opts.cwd || process.cwd(),
    env: opts.env || process.env,
    encoding: opts.encoding || 'utf8',
    timeout: opts.timeout ?? 120_000,
    maxBuffer: opts.maxBuffer ?? 32 * 1024 * 1024,
    windowsHide: true,
    shell: useShell,
    input: opts.input,
  });

  return {
    status: result.status ?? (result.error ? 1 : 0),
    signal: result.signal || null,
    stdout: result.stdout || '',
    stderr: result.stderr || '',
    error: result.error || null,
  };
}

export async function withTempDir(prefix, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  try {
    return await fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

export function walkSafeFiles(rootDir, opts = {}) {
  const skipDirs = new Set(
    opts.skipDirs || ['.git', 'node_modules', 'dist', 'build', 'dist-release', '.vite', 'coverage']
  );
  const results = [];
  if (!fs.existsSync(rootDir)) {
    return results;
  }

  function walk(currentDir, relPrefix) {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      if (isApkPath(entry.name)) {
        continue;
      }
      const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (skipDirs.has(entry.name)) {
          continue;
        }
        walk(path.join(currentDir, entry.name), relPath);
      } else if (entry.isFile()) {
        results.push(relPath);
      }
    }
  }

  walk(rootDir, '');
  return results;
}

export function scanBannedTokens(text) {
  const hits = [];
  const source = String(text || '');
  for (const { name, regex } of BANNED_TOKENS) {
    const globalRegex = new RegExp(regex.source, regex.flags.includes('g') ? regex.flags : `${regex.flags}g`);
    let match;
    while ((match = globalRegex.exec(source)) !== null) {
      const start = Math.max(0, match.index - 24);
      const end = Math.min(source.length, match.index + match[0].length + 24);
      hits.push({
        token: name,
        matched: match[0],
        index: match.index,
        excerpt: source.slice(start, end),
      });
    }
  }
  return hits;
}

export function parseCommitMessage(subject, body = '') {
  const errors = [];
  const subj = String(subject || '').trimEnd();
  const rawBody = String(body || '').replace(/\r\n/g, '\n');
  const stripBackticks = (s) => s.replace(/`[^`]*`/g, '');

  if (stripBackticks(subj).includes('\\n') || stripBackticks(rawBody).includes('\\n')) {
    errors.push('Commit message contains literal \\n escape sequence');
  }

  const headerMatch = subj.match(/^([a-z]+)(?:\(([^)]+)\))?!?: (.+)$/);
  let type = null;
  let scope = null;
  let description = '';

  if (!headerMatch) {
    errors.push(`Header does not match "<type>(<scope>): <subject>": ${subj}`);
  } else {
    type = headerMatch[1];
    scope = headerMatch[2] || null;
    description = headerMatch[3];

    if (!ALLOWED_COMMIT_TYPES.has(type)) {
      errors.push(`Unsupported commit type "${type}"`);
    }
    if (scope !== null && !/^[a-z0-9._/,-]+$/i.test(scope)) {
      errors.push(`Invalid commit scope "${scope}"`);
    }
    if ([...description].length > 50) {
      errors.push(`Subject description exceeds 50 characters (${[...description].length}): ${description}`);
    }
    if (!/[\u4e00-\u9fff]/.test(description)) {
      errors.push(`Subject description must be in Chinese (contain CJK): ${description}`);
    }
  }

  const trimmedBody = rawBody.trim();
  const paragraphs = trimmedBody ? trimmedBody.split(/\n{2,}/) : [];
  const footerPrefixes = ['BREAKING CHANGE:', 'Constraint:', 'Rejected:', 'Directive:', 'Tested:'];

  for (const para of paragraphs) {
    const p = para.trim();
    if (!p) continue;
    const isFooter = footerPrefixes.some((prefix) => p.startsWith(prefix));
    if (isFooter) {
      continue;
    }
    const lines = p.split('\n');
    if (lines.length > 1 && lines.slice(1).some((l) => /^\s*-\s+/.test(l))) {
      errors.push(`Multiple bullet items in single paragraph without blank line separator: ${p}`);
    }
    if (!p.startsWith('- ')) {
      errors.push(`Body paragraph must start with "- " (or be a valid footer): ${p}`);
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    type,
    scope,
    description,
    bodyParagraphs: paragraphs,
  };
}

export function parsePE64(buffer) {
  if (!Buffer.isBuffer(buffer)) {
    throw new Error('PE64 input must be a Buffer');
  }
  if (buffer.length < 0x40) {
    throw new Error(`PE64 buffer too small (${buffer.length} bytes)`);
  }
  if (buffer.toString('ascii', 0, 2) !== 'MZ') {
    throw new Error('Missing DOS MZ signature');
  }

  const peOff = buffer.readUInt32LE(0x3c);
  if (peOff < 0x40 || peOff + 24 > buffer.length) {
    throw new Error(`Invalid e_lfanew offset: 0x${peOff.toString(16)}`);
  }
  if (
    buffer[peOff] !== 0x50 ||
    buffer[peOff + 1] !== 0x45 ||
    buffer[peOff + 2] !== 0x00 ||
    buffer[peOff + 3] !== 0x00
  ) {
    throw new Error('Missing PE\\0\\0 signature');
  }

  const coffOff = peOff + 4;
  const machine = buffer.readUInt16LE(coffOff);
  const numberOfSections = buffer.readUInt16LE(coffOff + 2);
  const sizeOfOptionalHeader = buffer.readUInt16LE(coffOff + 16);
  const characteristics = buffer.readUInt16LE(coffOff + 18);

  const optOff = coffOff + 20;
  if (sizeOfOptionalHeader < 112 || optOff + sizeOfOptionalHeader > buffer.length) {
    throw new Error(`Invalid Optional Header size ${sizeOfOptionalHeader} at 0x${optOff.toString(16)}`);
  }

  const magic = buffer.readUInt16LE(optOff);
  const subsystem = buffer.readUInt16LE(optOff + 68);
  const numberOfRvaAndSizes = buffer.readUInt32LE(optOff + 108);

  const secTableOff = optOff + sizeOfOptionalHeader;
  if (secTableOff + numberOfSections * 40 > buffer.length) {
    throw new Error('Truncated PE section header table');
  }

  const sections = [];
  for (let i = 0; i < numberOfSections; i++) {
    const sOff = secTableOff + i * 40;
    const rawName = buffer.subarray(sOff, sOff + 8);
    const nulIdx = rawName.indexOf(0);
    const name = rawName.subarray(0, nulIdx === -1 ? 8 : nulIdx).toString('ascii');
    sections.push({
      name,
      virtualSize: buffer.readUInt32LE(sOff + 8),
      virtualAddress: buffer.readUInt32LE(sOff + 12),
      sizeOfRawData: buffer.readUInt32LE(sOff + 16),
      pointerToRawData: buffer.readUInt32LE(sOff + 20),
      characteristics: buffer.readUInt32LE(sOff + 36),
    });
  }

  function rvaToOffset(rva) {
    for (const sec of sections) {
      if (sec.sizeOfRawData > 0 && rva >= sec.virtualAddress && rva < sec.virtualAddress + sec.sizeOfRawData) {
        const off = sec.pointerToRawData + (rva - sec.virtualAddress);
        if (off >= 0 && off < buffer.length) {
          return off;
        }
      }
    }
    return -1;
  }

  const importedDlls = [];
  if (numberOfRvaAndSizes >= 2 && sizeOfOptionalHeader >= 128) {
    const importRva = buffer.readUInt32LE(optOff + 120);
    const importSize = buffer.readUInt32LE(optOff + 124);
    if (importRva > 0 && importSize > 0) {
      let descOff = rvaToOffset(importRva);
      if (descOff < 0) {
        throw new Error(`Unable to map Import Directory RVA 0x${importRva.toString(16)}`);
      }
      while (descOff + 20 <= buffer.length) {
        const originalFirstThunk = buffer.readUInt32LE(descOff);
        const nameRva = buffer.readUInt32LE(descOff + 12);
        const firstThunk = buffer.readUInt32LE(descOff + 16);
        if (originalFirstThunk === 0 && nameRva === 0 && firstThunk === 0) {
          break;
        }
        if (nameRva !== 0) {
          const nameOff = rvaToOffset(nameRva);
          if (nameOff >= 0) {
            const endOff = buffer.indexOf(0, nameOff);
            const sliceEnd = endOff === -1 ? Math.min(buffer.length, nameOff + 256) : endOff;
            const dllName = buffer.subarray(nameOff, sliceEnd).toString('ascii');
            if (dllName) {
              importedDlls.push(dllName);
            }
          }
        }
        descOff += 20;
      }
    }
  }

  const rsrcSection = sections.find((s) => s.name === '.rsrc');
  let hasRsrc = false;
  let rsrcHasDMplan = false;
  let rsrcHasPerMonitorV2 = false;
  let rsrcHasUtf8CodePage = false;

  if (rsrcSection && rsrcSection.sizeOfRawData > 0) {
    const start = rsrcSection.pointerToRawData;
    const end = Math.min(buffer.length, start + rsrcSection.sizeOfRawData);
    if (start < end) {
      hasRsrc = true;
      const rsrcBuf = buffer.subarray(start, end);
      const utf8Text = rsrcBuf.toString('utf8');
      const utf16Text = rsrcBuf.toString('utf16le');
      rsrcHasDMplan =
        utf16Text.includes('DMplan') ||
        utf8Text.includes('DMplan') ||
        utf16Text.includes('MyGoIdentifier');
      rsrcHasPerMonitorV2 = utf8Text.includes('PerMonitorV2');
      rsrcHasUtf8CodePage =
        utf8Text.includes('UTF-8') && utf8Text.includes('activeCodePage');
    }
  }

  return {
    machine,
    magic,
    subsystem,
    characteristics,
    isExecutable: (characteristics & 0x0002) !== 0,
    isDll: (characteristics & 0x2000) !== 0,
    numberOfSections,
    sections,
    importedDlls,
    hasRsrc,
    rsrcHasDMplan,
    rsrcHasPerMonitorV2,
    rsrcHasUtf8CodePage,
  };
}

export function parseELF64(buffer) {
  if (!Buffer.isBuffer(buffer)) {
    throw new Error('ELF64 input must be a Buffer');
  }
  if (buffer.length < 64) {
    throw new Error(`ELF64 buffer too small (${buffer.length} bytes)`);
  }
  if (
    buffer[0] !== 0x7f ||
    buffer[1] !== 0x45 ||
    buffer[2] !== 0x4c ||
    buffer[3] !== 0x46
  ) {
    throw new Error('Missing \\x7fELF magic');
  }

  const eiClass = buffer[4];
  const eiData = buffer[5];
  const eiVersion = buffer[6];
  if (eiClass !== 2) {
    throw new Error(`Expected ELF64 (EI_CLASS=2), got ${eiClass}`);
  }
  if (eiData !== 1) {
    throw new Error(`Expected little-endian ELF (EI_DATA=1), got ${eiData}`);
  }

  const eType = buffer.readUInt16LE(16);
  const eMachine = buffer.readUInt16LE(18);
  const eVersion = buffer.readUInt32LE(20);
  const ePhoff = Number(buffer.readBigUInt64LE(32));
  const eShoff = Number(buffer.readBigUInt64LE(40));
  const ePhentsize = buffer.readUInt16LE(54);
  const ePhnum = buffer.readUInt16LE(56);
  const eShentsize = buffer.readUInt16LE(58);
  const eShnum = buffer.readUInt16LE(60);
  const eShstrndx = buffer.readUInt16LE(62);

  if (ePhnum > 0) {
    if (ePhentsize !== 56) {
      throw new Error(`Unexpected ELF64 phentsize ${ePhentsize}`);
    }
    if (ePhoff + ePhnum * ePhentsize > buffer.length) {
      throw new Error('Truncated ELF64 program header table');
    }
  }

  const programHeaders = [];
  for (let i = 0; i < ePhnum; i++) {
    const off = ePhoff + i * ePhentsize;
    programHeaders.push({
      pType: buffer.readUInt32LE(off),
      pFlags: buffer.readUInt32LE(off + 4),
      pOffset: Number(buffer.readBigUInt64LE(off + 8)),
      pVaddr: Number(buffer.readBigUInt64LE(off + 16)),
      pFilesz: Number(buffer.readBigUInt64LE(off + 32)),
      pMemsz: Number(buffer.readBigUInt64LE(off + 40)),
    });
  }

  const sectionHeaders = [];
  if (eShoff > 0 && eShnum > 0) {
    if (eShentsize !== 64 || eShoff + eShnum * eShentsize > buffer.length) {
      throw new Error('Truncated ELF64 section header table');
    }
    for (let i = 0; i < eShnum; i++) {
      const off = eShoff + i * eShentsize;
      sectionHeaders.push({
        shName: buffer.readUInt32LE(off),
        shType: buffer.readUInt32LE(off + 4),
        shFlags: Number(buffer.readBigUInt64LE(off + 8)),
        shOffset: Number(buffer.readBigUInt64LE(off + 24)),
        shSize: Number(buffer.readBigUInt64LE(off + 32)),
        shLink: buffer.readUInt32LE(off + 40),
        shEntsize: Number(buffer.readBigUInt64LE(off + 56)),
      });
    }
  }

  const dtNeeded = [];
  for (const sec of sectionHeaders) {
    if (sec.shType === 6 /* SHT_DYNAMIC */ && sec.shOffset + sec.shSize <= buffer.length) {
      const strSec =
        sec.shLink > 0 && sec.shLink < sectionHeaders.length
          ? sectionHeaders[sec.shLink]
          : null;
      const strBuf =
        strSec && strSec.shOffset + strSec.shSize <= buffer.length
          ? buffer.subarray(strSec.shOffset, strSec.shOffset + strSec.shSize)
          : null;
      for (let off = sec.shOffset; off + 16 <= sec.shOffset + sec.shSize; off += 16) {
        const dTag = buffer.readBigInt64LE(off);
        const dVal = Number(buffer.readBigUInt64LE(off + 8));
        if (dTag === 0n) break;
        if (dTag === 1n /* DT_NEEDED */) {
          let libName = `<offset:${dVal}>`;
          if (strBuf && dVal < strBuf.length) {
            const nul = strBuf.indexOf(0, dVal);
            libName = strBuf.subarray(dVal, nul === -1 ? strBuf.length : nul).toString('utf8');
          }
          dtNeeded.push(libName);
        }
      }
    }
  }

  let interpPath = null;
  const interpPhdr = programHeaders.find((p) => p.pType === 3 /* PT_INTERP */);
  if (interpPhdr && interpPhdr.pFilesz > 0 && interpPhdr.pOffset + interpPhdr.pFilesz <= buffer.length) {
    interpPath = buffer
      .subarray(interpPhdr.pOffset, interpPhdr.pOffset + interpPhdr.pFilesz)
      .toString('utf8')
      .replace(/\0+$/, '');
  }

  return {
    eiClass,
    eiData,
    eiVersion,
    eType,
    eMachine,
    eVersion,
    eShstrndx,
    programHeaders,
    sectionHeaders,
    hasLoad: programHeaders.some((p) => p.pType === 1),
    hasInterp: programHeaders.some((p) => p.pType === 3),
    interpPath,
    hasDynamic:
      programHeaders.some((p) => p.pType === 2) ||
      sectionHeaders.some((s) => s.shType === 6),
    dtNeeded,
  };
}

export function parseArArchive(buffer) {
  if (!Buffer.isBuffer(buffer)) {
    throw new Error('ar input must be a Buffer');
  }
  if (buffer.length < 8 || buffer.subarray(0, 8).toString('ascii') !== '!<arch>\n') {
    throw new Error('Invalid ar global header (expected "!<arch>\\n")');
  }
  const members = [];
  let offset = 8;
  while (offset < buffer.length) {
    if (offset + 60 > buffer.length) {
      throw new Error(`Truncated ar member header at offset ${offset}`);
    }
    if (buffer[offset + 58] !== 0x60 || buffer[offset + 59] !== 0x0a) {
      throw new Error(`Invalid ar member header trailer at offset ${offset}`);
    }
    let name = buffer.subarray(offset, offset + 16).toString('ascii').trim();
    if (name.endsWith('/') && name !== '/' && name !== '//') {
      name = name.slice(0, -1);
    }
    const sizeStr = buffer.subarray(offset + 48, offset + 58).toString('ascii').trim();
    const size = Number.parseInt(sizeStr, 10);
    if (!Number.isInteger(size) || size < 0 || offset + 60 + size > buffer.length) {
      throw new Error(`Invalid ar member size "${sizeStr}" for "${name}" at offset ${offset}`);
    }
    const data = buffer.subarray(offset + 60, offset + 60 + size);
    members.push({ name, size, data });
    offset += 60 + size + (size % 2);
  }
  return members;
}

function readTarString(buf, start, end) {
  const slice = buf.subarray(start, end);
  const nul = slice.indexOf(0);
  return slice.subarray(0, nul === -1 ? slice.length : nul).toString('utf8');
}

function readTarNumber(buf, start, end) {
  if ((buf[start] & 0x80) !== 0) {
    let val = BigInt(buf[start] & 0x7f);
    for (let i = start + 1; i < end; i++) {
      val = (val << 8n) | BigInt(buf[i]);
    }
    return Number(val);
  }
  const str = readTarString(buf, start, end).trim();
  if (!str) return 0;
  return Number.parseInt(str, 8);
}

function parsePaxRecords(buf) {
  const records = {};
  let idx = 0;
  while (idx < buf.length) {
    const spaceIdx = buf.indexOf(0x20, idx);
    if (spaceIdx === -1) break;
    const len = Number.parseInt(buf.subarray(idx, spaceIdx).toString('ascii'), 10);
    if (!Number.isInteger(len) || len <= 0 || idx + len > buf.length) break;
    const end = buf[idx + len - 1] === 0x0a ? idx + len - 1 : idx + len;
    if (end <= spaceIdx + 1) break;
    const line = buf.subarray(spaceIdx + 1, end).toString('utf8');
    const eqIdx = line.indexOf('=');
    if (eqIdx !== -1) {
      records[line.slice(0, eqIdx)] = line.slice(eqIdx + 1);
    }
    idx += len;
  }
  return records;
}

export function parseTarGz(gzBuffer) {
  if (!Buffer.isBuffer(gzBuffer)) {
    throw new Error('tar.gz input must be a Buffer');
  }
  const tarBuf = zlib.gunzipSync(gzBuffer);
  const entries = new Map();
  let offset = 0;
  let nextLongName = null;
  let nextLongLink = null;
  let nextPax = null;

  while (offset + 512 <= tarBuf.length) {
    const header = tarBuf.subarray(offset, offset + 512);
    if (header.every((b) => b === 0)) {
      break;
    }

    const namePart = readTarString(header, 0, 100);
    const mode = readTarNumber(header, 100, 108);
    let size = readTarNumber(header, 124, 136);
    const typeflag = String.fromCharCode(header[156] || 0x30);
    let linkname = readTarString(header, 157, 257);
    const ustarMagic = readTarString(header, 257, 263);
    const prefix = readTarString(header, 345, 500);

    offset += 512;
    if (offset + size > tarBuf.length) {
      throw new Error(`Truncated tar entry payload for "${namePart}"`);
    }
    const payload = tarBuf.subarray(offset, offset + size);
    const paddedBlocks = Math.ceil(size / 512) * 512;
    offset += paddedBlocks;

    if (typeflag === 'L') {
      nextLongName = payload.toString('utf8').replace(/\0+$/, '');
      continue;
    }
    if (typeflag === 'K') {
      nextLongLink = payload.toString('utf8').replace(/\0+$/, '');
      continue;
    }
    if (typeflag === 'x' || typeflag === 'g') {
      const pax = parsePaxRecords(payload);
      if (typeflag === 'x') {
        nextPax = { ...(nextPax || {}), ...pax };
      }
      continue;
    }

    let rawName =
      prefix && ustarMagic.startsWith('ustar') ? `${prefix}/${namePart}` : namePart;
    if (nextLongName !== null) {
      rawName = nextLongName;
      nextLongName = null;
    }
    if (nextLongLink !== null) {
      linkname = nextLongLink;
      nextLongLink = null;
    }
    if (nextPax) {
      if (nextPax.path) rawName = nextPax.path;
      if (nextPax.linkpath) linkname = nextPax.linkpath;
      if (nextPax.size !== undefined) size = Number.parseInt(nextPax.size, 10);
      nextPax = null;
    }

    const normName = rawName.replace(/^\.\//, '');
    entries.set(normName, {
      name: normName,
      rawName,
      typeflag: typeflag === '\0' ? '0' : typeflag,
      mode,
      size,
      linkname,
      data: payload,
    });
  }

  return entries;
}

export function parseControl(text) {
  const fields = {};
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  let currentKey = null;
  for (const line of lines) {
    if (!line.trim()) continue;
    if (/^[ \t]/.test(line) && currentKey) {
      fields[currentKey] += `\n${line.trim()}`;
      continue;
    }
    const colonIdx = line.indexOf(':');
    if (colonIdx !== -1) {
      currentKey = line.slice(0, colonIdx).trim();
      fields[currentKey] = line.slice(colonIdx + 1).trim();
    }
  }
  return fields;
}

export function parseMd5sums(text) {
  const map = new Map();
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  for (const line of lines) {
    if (!line.trim()) continue;
    const match = line.match(/^([0-9a-f]{32})\s{2}(.+)$/i);
    if (!match) {
      throw new Error(`Malformed md5sums line: "${line}"`);
    }
    const normPath = match[2].replace(/^\.\//, '');
    map.set(normPath, match[1].toLowerCase());
  }
  return map;
}

export function parsePng(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 33) {
    throw new Error('PNG buffer too small');
  }
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (!buffer.subarray(0, 8).equals(sig)) {
    throw new Error('Invalid PNG signature');
  }
  const ihdrLen = buffer.readUInt32BE(8);
  const ihdrType = buffer.subarray(12, 16).toString('ascii');
  if (ihdrType !== 'IHDR' || ihdrLen !== 13) {
    throw new Error(`Invalid PNG IHDR chunk (type=${ihdrType}, len=${ihdrLen})`);
  }
  const expectedCrc = zlib.crc32(buffer.subarray(12, 29)) >>> 0;
  const actualCrc = buffer.readUInt32BE(29);
  if (actualCrc !== expectedCrc) {
    throw new Error(
      `Invalid PNG IHDR CRC32 (expected 0x${expectedCrc.toString(16).padStart(8, '0')}, got 0x${actualCrc.toString(16).padStart(8, '0')})`
    );
  }
  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
  };
}

export function parseHtmlMetaCsp(html) {
  const source = String(html || '').replace(/<!--[\s\S]*?-->/g, '');
  const metaMatches = source.matchAll(/<meta\b([^>]*?)>/gi);
  for (const m of metaMatches) {
    const attrs = m[1];
    if (!/(?:^|\s)http-equiv\s*=\s*(?:"Content-Security-Policy"|'Content-Security-Policy')/i.test(attrs)) {
      continue;
    }
    const contentMatch = attrs.match(/(?:^|\s)content\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    if (!contentMatch) continue;
    const rawContent = contentMatch[1] ?? contentMatch[2] ?? '';
    const directives = new Map();
    for (const part of rawContent.split(';')) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const tokens = trimmed.split(/\s+/);
      directives.set(tokens[0].toLowerCase(), tokens.slice(1));
    }
    return { raw: rawContent, directives };
  }
  return null;
}

export function parseCssKeyframes(css) {
  const source = String(css || '').replace(/\/\*[\s\S]*?\*\//g, '');
  const names = [];
  const regex = /@keyframes\s+([A-Za-z0-9_-]+)/g;
  let match;
  while ((match = regex.exec(source)) !== null) {
    names.push(match[1]);
  }
  const urls = [];
  const urlRegex = /url\(\s*['"]?([^'")]+)['"]?\s*\)/g;
  while ((match = urlRegex.exec(source)) !== null) {
    urls.push(match[1]);
  }
  return { keyframes: names, urls };
}

export function extractMarkdownLinks(md) {
  const source = String(md || '');
  const links = [];
  const regex = /(?<!!)\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  let match;
  while ((match = regex.exec(source)) !== null) {
    const target = match[1];
    if (
      target.startsWith('http://') ||
      target.startsWith('https://') ||
      target.startsWith('mailto:') ||
      target.startsWith('#')
    ) {
      continue;
    }
    const cleanTarget = target.split('#')[0].split('?')[0];
    if (cleanTarget) {
      links.push(cleanTarget);
    }
  }
  return links;
}

export function parseDesktopEntry(text) {
  const entries = {};
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  let inDesktopEntry = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    if (trimmed.startsWith('[')) {
      inDesktopEntry = trimmed === '[Desktop Entry]';
      continue;
    }
    if (inDesktopEntry) {
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx !== -1) {
        entries[trimmed.slice(0, eqIdx).trim()] = trimmed.slice(eqIdx + 1).trim();
      }
    }
  }
  return entries;
}

export function validatePE64Deliverable(buffer) {
  const pe = parsePE64(buffer);
  assert.equal(pe.machine, 0x8664, `Expected AMD64 machine 0x8664, got 0x${pe.machine.toString(16)}`);
  assert.equal(pe.magic, 0x020b, `Expected PE32+ magic 0x020b, got 0x${pe.magic.toString(16)}`);
  assert.equal(pe.isExecutable, true, 'PE image must have IMAGE_FILE_EXECUTABLE_IMAGE');
  assert.equal(pe.isDll, false, 'PE image must NOT have IMAGE_FILE_DLL');
  assert.equal(pe.subsystem, 2, `Expected WINDOWS_GUI subsystem (2), got ${pe.subsystem}`);

  const cgoDllRegex = /^(libgcc|libstdc\+\+|libwinpthread|msvcrt\.dll|cygwin)/i;
  const badDlls = pe.importedDlls.filter((d) => cgoDllRegex.test(d));
  assert.equal(badDlls.length, 0, `Unexpected CGO/MinGW DLL imports: ${badDlls.join(', ')}`);
  assert.ok(pe.hasRsrc, 'PE64 binary must contain .rsrc section');
  return pe;
}

export function validateELF64Deliverable(buffer, opts = {}) {
  const elf = parseELF64(buffer);
  assert.equal(elf.eiClass, 2, 'Expected ELF64');
  assert.equal(elf.eiData, 1, 'Expected little-endian ELF');
  assert.equal(elf.eMachine, 0x3e, `Expected EM_X86_64 (0x3e), got 0x${elf.eMachine.toString(16)}`);
  assert.ok(elf.eType === 2 || elf.eType === 3, `Expected ET_EXEC(2) or ET_DYN(3), got ${elf.eType}`);
  assert.equal(elf.hasLoad, true, 'ELF64 must contain PT_LOAD segment');

  if (opts.requireDynamic) {
    assert.equal(
      elf.hasDynamic,
      true,
      'ELF64 purego deliverable must contain dynamic section (hasDynamic === true)'
    );
  }

  const isPureStatic = !elf.hasInterp && !elf.hasDynamic && elf.dtNeeded.length === 0;
  if (!isPureStatic) {
    assert.equal(
      elf.hasInterp,
      true,
      'Dynamic/purego ELF64 must contain valid PT_INTERP'
    );
    assert.equal(
      elf.interpPath,
      '/lib64/ld-linux-x86-64.so.2',
      `Expected purego glibc PT_INTERP "/lib64/ld-linux-x86-64.so.2", got "${elf.interpPath}"`
    );
    if (elf.hasDynamic) {
      assert.ok(
        elf.dtNeeded.length > 0,
        'ELF64 with PT_DYNAMIC/SHT_DYNAMIC must declare purego glibc DT_NEEDED entries'
      );
      for (const lib of elf.dtNeeded) {
        assert.ok(
          lib && !lib.startsWith('<offset:'),
          `Unresolved or empty DT_NEEDED entry: "${lib}"`
        );
        assert.ok(
          ALLOWED_PUREGO_GLIBC_LIBS.has(lib),
          `Forbidden non-purego/CGO DT_NEEDED entry: "${lib}"`
        );
      }
    }
  }
  return elf;
}

export function validateDebDeliverable(buffer, expectedVersion = null) {
  const members = parseArArchive(buffer);
  const names = members.map((m) => m.name);
  assert.deepEqual(
    names,
    ['debian-binary', 'control.tar.gz', 'data.tar.gz'],
    `Unexpected .deb ar member order: ${names.join(', ')}`
  );
  assert.equal(members[0].data.toString('utf8'), '2.0\n', 'debian-binary must be "2.0\\n"');

  const controlMap = parseTarGz(members[1].data);
  const dataMap = parseTarGz(members[2].data);

  for (const map of [controlMap, dataMap]) {
    for (const entry of map.values()) {
      assert.ok(
        !entry.rawName.startsWith('/') && !entry.rawName.split('/').includes('..'),
        `Unsafe tar path detected: ${entry.rawName}`
      );
    }
  }

  const controlEntry = controlMap.get('control');
  assert.ok(controlEntry, 'control.tar.gz missing "control"');
  const controlText = controlEntry.data.toString('utf8');
  assert.equal(scanBannedTokens(controlText).length, 0, 'control contains banned token');
  const control = parseControl(controlText);
  assert.equal(control.Package, 'dmplan', `Expected Package: dmplan, got ${control.Package}`);
  assert.equal(control.Architecture, 'amd64', `Expected Architecture: amd64, got ${control.Architecture}`);
  assert.ok(
    /^[0-9][0-9A-Za-z.+~-]*$/.test(control.Version || ''),
    `Invalid Debian control Version: "${control.Version}"`
  );
  if (expectedVersion) {
    assert.equal(control.Version, expectedVersion, `Expected Version ${expectedVersion}, got ${control.Version}`);
  }
  assert.ok((control.Maintainer || '').length > 0, 'control Maintainer must be non-empty');
  assert.ok(Number(control['Installed-Size'] || 0) > 0, 'control Installed-Size must be > 0');
  assert.ok((control.Description || '').length > 0, 'control Description must be non-empty');

  const deps = control.Depends || '';
  assert.ok(deps.includes('libgtk-3-0'), `control Depends must include libgtk-3-0: ${deps}`);
  assert.ok(
    deps.includes('libwebkit2gtk-4.1-0') || deps.includes('libwebkit2gtk-4.0-37'),
    `control Depends must include WebKitGTK: ${deps}`
  );
  for (const electronDep of ['libnss3', 'libxss1', 'libxtst6', 'libasound2']) {
    assert.ok(!deps.includes(electronDep), `Electron dependency "${electronDep}" leaked into control Depends`);
  }

  const md5Entry = controlMap.get('md5sums');
  assert.ok(md5Entry, 'control.tar.gz missing "md5sums"');
  const md5Map = parseMd5sums(md5Entry.data.toString('utf8'));

  let regularFileCount = 0;
  for (const [entryPath, entry] of dataMap.entries()) {
    if (entry.typeflag === '0') {
      regularFileCount++;
      const expectedHash = md5Map.get(entryPath);
      assert.ok(expectedHash, `md5sums missing entry for regular file "${entryPath}"`);
      const actualHash = crypto.createHash('md5').update(entry.data).digest('hex');
      assert.equal(actualHash, expectedHash, `MD5 mismatch for "${entryPath}"`);
    }
    const lower = entryPath.toLowerCase();
    assert.ok(
      !lower.includes('app.asar') &&
        !lower.includes('chrome-sandbox') &&
        !lower.includes('chrome_crashpad_handler') &&
        !lower.includes('libffmpeg.so') &&
        !lower.endsWith('/dmplan-bin'),
      `Electron artifact leaked into data.tar.gz: ${entryPath}`
    );
  }
  assert.equal(
    md5Map.size,
    regularFileCount,
    `md5sums entry count (${md5Map.size}) must equal regular file count (${regularFileCount})`
  );

  const binEntry = dataMap.get('opt/dmplan/dmplan');
  assert.ok(binEntry && binEntry.typeflag === '0', 'data.tar.gz missing opt/dmplan/dmplan');
  assert.equal(binEntry.mode & 0o777, 0o755, `Expected opt/dmplan/dmplan mode 0755, got ${(binEntry.mode & 0o777).toString(8)}`);
  validateELF64Deliverable(binEntry.data);

  const desktopEntry = dataMap.get('usr/share/applications/dmplan.desktop');
  assert.ok(desktopEntry && desktopEntry.typeflag === '0', 'data.tar.gz missing usr/share/applications/dmplan.desktop');
  assert.equal(desktopEntry.mode & 0o777, 0o644, `Expected .desktop mode 0644`);
  const desktopText = desktopEntry.data.toString('utf8');
  assert.equal(scanBannedTokens(desktopText).length, 0, '.desktop contains banned token');
  const desktop = parseDesktopEntry(desktopText);
  assert.equal(desktop.Type, 'Application');
  assert.equal(desktop.Name, 'DMplan');
  assert.match(
    desktop.Exec || '',
    /^"?\/opt\/dmplan\/dmplan"?(?:\s|$)/,
    `Unexpected Exec: ${desktop.Exec}`
  );
  assert.ok(!desktop.Exec.includes('--ozone-platform-hint') && !desktop.Exec.includes('--no-sandbox'));
  assert.equal(desktop.Icon, 'dmplan');
  assert.equal(desktop.Terminal, 'false');

  for (const size of [256, 512]) {
    const iconPath = `usr/share/icons/hicolor/${size}x${size}/apps/dmplan.png`;
    const iconEntry = dataMap.get(iconPath);
    assert.ok(iconEntry && iconEntry.typeflag === '0', `data.tar.gz missing ${iconPath}`);
    assert.equal(iconEntry.mode & 0o777, 0o644, `Expected ${iconPath} mode 0644`);
    const png = parsePng(iconEntry.data);
    assert.equal(png.width, size, `Expected ${iconPath} width ${size}, got ${png.width}`);
    assert.equal(png.height, size, `Expected ${iconPath} height ${size}, got ${png.height}`);
  }

  return { members, control, md5Map, dataMap, desktop };
}

export function validateGeneratedMygoTs(text) {
  const source = String(text || '');
  assert.ok(
    source.includes('Code generated by `mygo generate`. DO NOT EDIT.'),
    'Missing mygo generate header comment'
  );
  assert.ok(
    /from\s+["']mygo-runtime["']/.test(source),
    'Missing import from "mygo-runtime"'
  );
  assert.ok(
    /export\s+const\s+DMplanAPI\b/.test(source),
    'Missing exported DMplanAPI binding object'
  );
  for (const method of EXPECTED_API_METHODS_TS) {
    assert.ok(
      new RegExp(`\\b${method}\\b`).test(source),
      `DMplanAPI missing method "${method}"`
    );
  }
  for (const goMethod of EXPECTED_API_METHODS_GO) {
    assert.ok(
      source.includes(`"DMplanAPI.${goMethod}"`) || source.includes(`'DMplanAPI.${goMethod}'`),
      `Missing bind target "DMplanAPI.${goMethod}"`
    );
  }
  assert.ok(!/\bipcRenderer\b/.test(source), 'Found forbidden ipcRenderer in src/mygo.ts');
  assert.ok(!/\bcontextBridge\b/.test(source), 'Found forbidden contextBridge in src/mygo.ts');
}

export function validateEmptyDatabaseSchema(db) {
  assert.ok(db && typeof db === 'object', 'Database must be a non-null object');
  assert.equal(db.schemaVersion, 1, 'Expected schemaVersion === 1');
  for (const arrKey of ['decks', 'cards', 'documents', 'reviewLogs', 'tasks', 'focusSessions']) {
    assert.ok(Array.isArray(db[arrKey]) && db[arrKey].length === 0, `Expected empty array ${arrKey}`);
  }
  assert.deepEqual(db.settings, {
    theme: 'light',
    fontScale: 'normal',
    readerWidth: 'standard',
    schedulerAlgorithm: 'ssp-mmc',
    autoStartFocusOnStudy: true,
    focusDurationMinutes: 25,
    showKeyboardHints: true,
    vacationPostponeDays: 0,
  });
}

export function findDebDeliverable(buildLinuxDir) {
  if (!fs.existsSync(buildLinuxDir)) return null;
  const files = fs.readdirSync(buildLinuxDir);
  const deb = files.find((f) => !isApkPath(f) && /^dmplan_.*_amd64\.deb$/i.test(f));
  return deb ? path.join(buildLinuxDir, deb) : null;
}

export function findLinuxTarGz(buildLinuxDir) {
  if (!fs.existsSync(buildLinuxDir)) return null;
  const files = fs.readdirSync(buildLinuxDir);
  const tgz = files.find((f) => !isApkPath(f) && /^dmplan-.*-linux-amd64\.tar\.gz$/i.test(f));
  return tgz ? path.join(buildLinuxDir, tgz) : null;
}

export function releaseVersion(repoRoot) {
  const { version } = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  assert.ok(typeof version === 'string' && version.length, 'package.json missing version');
  return version;
}

export function validateSmokeReport(smokeOutDir, repoRoot) {
  const smokeUserData = path.join(smokeOutDir, 'smoke-userdata');
  assert.ok(fs.existsSync(smokeUserData), 'smoke-userdata directory was not created');

  const smokeReportPath = path.join(smokeOutDir, 'smoke-report.json');
  assert.ok(fs.existsSync(smokeReportPath), 'smoke-report.json was not written');

  const report = JSON.parse(fs.readFileSync(smokeReportPath, 'utf8'));
  assert.equal(report.ok, true, 'smoke-report.json ok must be true');
  assert.equal(report.isElectron, false, 'smoke-report.json isElectron must be false');
  assert.equal(report.appVersion, releaseVersion(repoRoot), 'Runtime appVersion differs from package.json');
  assert.ok(typeof report.platform === 'string' && report.platform.length > 0, 'smoke-report.json platform missing');
  assert.ok(typeof report.arch === 'string' && report.arch.length > 0, 'smoke-report.json arch missing');
  assert.ok(
    typeof report.timestamp === 'string' && !Number.isNaN(Date.parse(report.timestamp)),
    `Invalid smoke-report.json timestamp: ${report.timestamp}`
  );

  const normTmp = path.resolve(smokeOutDir);
  for (const field of ['userDataPath', 'storeFilePath', 'dailyBackupPath']) {
    const val = String(report[field] || '');
    assert.ok(val.length > 0, `smoke-report.json missing ${field}`);
    const rel = path.relative(normTmp, path.resolve(val));
    assert.ok(
      rel !== '' && rel !== '..' && !rel.startsWith('..') && !path.isAbsolute(rel),
      `${field} must be isolated under ${normTmp}, got ${val}`
    );
    assert.ok(fs.existsSync(val), `${field} does not exist on disk: ${val}`);
  }

  assert.ok(report.checks && typeof report.checks === 'object', 'smoke-report.json missing checks object');
  for (const checkKey of [
    'platformInfo',
    'emptyInitialLoad',
    'saveRoundTrip',
    'storeFileExists',
    'dailyBackupExists',
  ]) {
    assert.equal(report.checks[checkKey], true, `smoke-report.json check "${checkKey}" did not pass`);
  }
  for (const [k, v] of Object.entries(report.checks)) {
    assert.equal(v, true, `smoke-report.json check "${k}" returned ${v}`);
  }

  if (repoRoot) {
    const distHtmlPath = path.join(repoRoot, 'dist', 'index.html');
    assert.ok(fs.existsSync(distHtmlPath), 'dist/index.html missing');
    const distHtml = fs.readFileSync(distHtmlPath, 'utf8');
    assert.ok(distHtml.length > 200, `dist/index.html unexpectedly short (${distHtml.length} chars)`);
    assert.ok(distHtml.includes('./assets/'), 'dist/index.html missing ./assets/ references');

    const mygoCfgPath = path.join(repoRoot, 'mygo.config.ts');
    assert.ok(fs.existsSync(mygoCfgPath), 'mygo.config.ts missing');
    const mygoCfg = fs.readFileSync(mygoCfgPath, 'utf8');
    assert.match(mygoCfg, /frontendDist\s*:\s*['"]dist['"]/, 'mygo.config.ts must configure frontendDist: "dist"');

    const assetRefs = [...distHtml.matchAll(/\.\/assets\/([A-Za-z0-9_.-]+\.(?:js|css))/g)].map((m) => m[1]);
    assert.ok(assetRefs.length >= 1, 'dist/index.html must reference at least one ./assets/ JS/CSS bundle');

    const exePath = path.join(repoRoot, 'build', 'windows-amd64', 'DMplan.exe');
    if (fs.existsSync(exePath)) {
      const exeBuf = fs.readFileSync(exePath);
      for (const assetName of assetRefs) {
        assert.ok(
          exeBuf.includes(assetName),
          `DMplan.exe does not embed dist/ asset "${assetName}"`
        );
      }
      const distAssetsDir = path.join(repoRoot, 'dist', 'assets');
      if (fs.existsSync(distAssetsDir)) {
        const katexSample = fs
          .readdirSync(distAssetsDir)
          .find((f) => /^KaTeX_Main-Regular.*\.woff2$/i.test(f));
        if (katexSample) {
          assert.ok(
            exeBuf.includes(katexSample),
            `DMplan.exe does not embed KaTeX font "${katexSample}"`
          );
        }
      }
    }

    const linuxBinPath = path.join(repoRoot, 'build', 'linux-amd64', 'dmplan');
    if (fs.existsSync(linuxBinPath)) {
      const linuxBuf = fs.readFileSync(linuxBinPath);
      for (const assetName of assetRefs) {
        assert.ok(
          linuxBuf.includes(assetName),
          `build/linux-amd64/dmplan does not embed dist/ asset "${assetName}"`
        );
      }
    }
  }

  return report;
}

export function assertVitestClean(stdout, minFiles = 2) {
  const clean = String(stdout || '').replace(/\x1b\[[0-9;]*m/g, '');
  assert.equal(/\b\d+\s+failed\b/i.test(clean), false, `Vitest reported failures:\n${clean}`);
  const tfMatch = clean.match(/Test Files\s+(\d+)\s+passed/);
  assert.ok(
    tfMatch && Number(tfMatch[1]) >= minFiles,
    `Expected >= ${minFiles} passed test files in Vitest output:\n${clean}`
  );
  assert.equal(/tests[\\/]e2e/i.test(clean), false, `tests/e2e leaked into Vitest output:\n${clean}`);
}

export function snapshotDirState(dirPath) {
  if (!fs.existsSync(dirPath)) {
    return { exists: false, files: new Map() };
  }
  const files = new Map();
  for (const rel of walkSafeFiles(dirPath, { skipDirs: [] })) {
    const full = path.join(dirPath, rel);
    const stat = fs.statSync(full);
    const hash = crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex');
    files.set(rel, { size: stat.size, mtimeMs: stat.mtimeMs, hash });
  }
  return { exists: true, files };
}


#!/usr/bin/env python3
"""
Post-process and verify MyGo Linux amd64 deliverables for DMplan:
  - build/linux-amd64/dmplan (CGO_ENABLED=0 ELF64 x86_64 binary using purego)
  - build/linux-amd64/dmplan_<version>_amd64.deb (fixes 0755 on ./opt/dmplan/dmplan)
  - build/linux-amd64/dmplan-<version>-linux-amd64.tar.gz (fixes 0755 on dmplan)

Supports `--build` to invoke `pnpm exec mygo build -platform linux/amd64` first,
or default mode to post-process and verify existing `build/linux-amd64/` outputs.
"""
import argparse
import gzip
import hashlib
import io
import json
import os
import re
import shutil
import struct
import subprocess
import sys
sys.dont_write_bytecode = True
import tarfile
import time
import zlib


def normalize_tar_name(name: str) -> str:
    n = name
    while n.startswith("./"):
        n = n[2:]
    return n.lstrip("/")


def build_go_env() -> dict[str, str]:
    env = os.environ.copy()
    home = os.path.expanduser("~")
    candidates = [
        os.path.join(home, ".local", "go", "bin"),
        os.path.join(home, "go", "bin"),
    ]
    existing_parts = [p for p in env.get("PATH", "").split(os.pathsep) if p]
    prepend = [p for p in candidates if os.path.isdir(p) and p not in existing_parts]
    if prepend:
        env["PATH"] = os.pathsep.join(prepend + existing_parts)
    env["CGO_ENABLED"] = "0"
    env.setdefault("GOPROXY", "https://mirrors.aliyun.com/goproxy/,direct")
    return env


def run_mygo_linux_build(root_dir: str) -> None:
    env = build_go_env()
    cmd = ["pnpm", "exec", "mygo", "build", "-platform", "linux/amd64"]
    print("[deb] Running:", " ".join(cmd))
    if os.name == "nt":
        subprocess.run("pnpm exec mygo build -platform linux/amd64", cwd=root_dir, env=env, shell=True, check=True)
    else:
        subprocess.run(cmd, cwd=root_dir, env=env, check=True)


def parse_ar_archive(data: bytes) -> list[tuple[str, bytes]]:
    assert data[:8] == b"!<arch>\n", f"Invalid ar magic: {data[:8]!r}"
    members: list[tuple[str, bytes]] = []
    offset = 8
    while offset < len(data):
        assert offset + 60 <= len(data), f"Truncated ar member header at {offset}"
        hdr = data[offset : offset + 60]
        assert hdr[58:60] == b"`\n", f"Invalid ar header trailer: {hdr[58:60]!r}"
        name = hdr[0:16].decode("ascii").strip().rstrip("/")
        size = int(hdr[48:58].decode("ascii").strip())
        offset += 60
        assert offset + size <= len(data), f"Truncated payload for {name}"
        payload = data[offset : offset + size]
        offset += size + (size % 2)
        members.append((name, payload))
    return members


def make_ar_member(name: str, data: bytes, mtime: int) -> bytes:
    assert len(name) <= 16, f"ar member name too long: {name}"
    header = (
        f"{name:<16s}"
        f"{mtime:<12d}"
        f"{0:<6d}"
        f"{0:<6d}"
        f"{'100644':<8s}"
        f"{len(data):<10d}"
        "`\n"
    ).encode("ascii")
    assert len(header) == 60
    pad = b"\n" if (len(data) % 2 == 1) else b""
    return header + data + pad


def repack_deb_permissions(deb_path: str) -> None:
    with open(deb_path, "rb") as f:
        raw = f.read()

    members = parse_ar_archive(raw)
    assert [m[0] for m in members] == [
        "debian-binary",
        "control.tar.gz",
        "data.tar.gz",
    ], f"Unexpected deb member order: {[m[0] for m in members]}"

    debian_binary = members[0][1]
    control_tar_gz = members[1][1]
    old_data_tar_gz = members[2][1]

    mtime = int(time.time())
    data_buf = io.BytesIO()
    with tarfile.open(fileobj=io.BytesIO(old_data_tar_gz), mode="r:gz") as src_tar:
        with gzip.GzipFile(filename="", mode="wb", fileobj=data_buf, compresslevel=6, mtime=mtime) as gz:
            with tarfile.open(mode="w", fileobj=gz, format=tarfile.GNU_FORMAT) as dst_tar:
                for member in src_tar.getmembers():
                    ti = tarfile.TarInfo(name=member.name)
                    ti.type = member.type
                    ti.mtime = member.mtime or mtime
                    ti.uid = 0
                    ti.gid = 0
                    ti.uname = "root"
                    ti.gname = "root"

                    norm = normalize_tar_name(member.name)
                    if member.isdir():
                        ti.mode = 0o755
                        dst_tar.addfile(ti)
                    elif member.issym():
                        ti.mode = 0o777
                        ti.linkname = member.linkname
                        dst_tar.addfile(ti)
                    elif member.isreg():
                        payload = src_tar.extractfile(member).read()
                        ti.size = len(payload)
                        ti.mode = 0o755 if norm == "opt/dmplan/dmplan" else 0o644
                        dst_tar.addfile(ti, io.BytesIO(payload))
                    else:
                        raise ValueError(f"Unsupported tar entry type in data.tar.gz: {member.name} ({member.type!r})")

    new_data_tar_gz = data_buf.getvalue()
    tmp_path = deb_path + ".tmp"
    with open(tmp_path, "wb") as df:
        df.write(b"!<arch>\n")
        df.write(make_ar_member("debian-binary", debian_binary, mtime))
        df.write(make_ar_member("control.tar.gz", control_tar_gz, mtime))
        df.write(make_ar_member("data.tar.gz", new_data_tar_gz, mtime))
    os.replace(tmp_path, deb_path)


def repack_targz_permissions(tgz_path: str) -> None:
    mtime = int(time.time())
    out_buf = io.BytesIO()
    with open(tgz_path, "rb") as f:
        old_bytes = f.read()

    with tarfile.open(fileobj=io.BytesIO(old_bytes), mode="r:gz") as src_tar:
        with gzip.GzipFile(filename="", mode="wb", fileobj=out_buf, compresslevel=6, mtime=mtime) as gz:
            with tarfile.open(mode="w", fileobj=gz, format=tarfile.GNU_FORMAT) as dst_tar:
                for member in src_tar.getmembers():
                    ti = tarfile.TarInfo(name=member.name)
                    ti.type = member.type
                    ti.mtime = member.mtime or mtime
                    ti.uid = 0
                    ti.gid = 0
                    ti.uname = "root"
                    ti.gname = "root"

                    norm = normalize_tar_name(member.name)
                    if member.isdir():
                        ti.mode = 0o755
                        dst_tar.addfile(ti)
                    elif member.issym():
                        ti.mode = 0o777
                        ti.linkname = member.linkname
                        dst_tar.addfile(ti)
                    elif member.isreg():
                        payload = src_tar.extractfile(member).read()
                        ti.size = len(payload)
                        is_exec = (
                            norm == "dmplan"
                            or norm.endswith("/dmplan")
                            or norm == "install.sh"
                            or norm.endswith("/install.sh")
                        )
                        ti.mode = 0o755 if is_exec else 0o644
                        dst_tar.addfile(ti, io.BytesIO(payload))
                    else:
                        raise ValueError(f"Unsupported tar entry type in {tgz_path}: {member.name}")

    tmp_path = tgz_path + ".tmp"
    with open(tmp_path, "wb") as tf:
        tf.write(out_buf.getvalue())
    os.replace(tmp_path, tgz_path)


def validate_elf64_purego(elf_bytes: bytes, label: str = "ELF64") -> None:
    assert len(elf_bytes) >= 64, f"{label}: binary too small ({len(elf_bytes)} bytes)"
    assert elf_bytes[0:4] == b"\x7fELF", f"{label}: invalid ELF magic {elf_bytes[0:4]!r}"
    ei_class = elf_bytes[4]
    ei_data = elf_bytes[5]
    assert ei_class == 2, f"{label}: expected EI_CLASS=2 (ELF64), got {ei_class}"
    assert ei_data == 1, f"{label}: expected EI_DATA=1 (little-endian), got {ei_data}"

    e_type, e_machine = struct.unpack_from("<HH", elf_bytes, 16)
    assert e_type in (2, 3), f"{label}: expected ET_EXEC(2) or ET_DYN(3), got {e_type}"
    assert e_machine == 0x3E, f"{label}: expected e_machine=0x3e (x86_64), got 0x{e_machine:x}"

    e_phoff, e_shoff = struct.unpack_from("<QQ", elf_bytes, 32)
    e_phentsize, e_phnum, e_shentsize, e_shnum, e_shstrndx = struct.unpack_from("<HHHHH", elf_bytes, 54)

    has_load = False
    for idx in range(e_phnum):
        off = e_phoff + idx * e_phentsize
        assert off + 56 <= len(elf_bytes), f"{label}: truncated program header {idx}"
        p_type, _, p_offset, _, _, p_filesz = struct.unpack_from("<IIQQQQ", elf_bytes, off)
        if p_type == 1:  # PT_LOAD
            has_load = True
        elif p_type == 3:  # PT_INTERP (emitted by Go linker for purego //go:cgo_import_dynamic dlopen)
            interp = elf_bytes[p_offset : p_offset + p_filesz].rstrip(b"\x00").decode("utf-8", errors="replace")
            assert interp == "/lib64/ld-linux-x86-64.so.2", f"{label}: unexpected PT_INTERP {interp!r}"

    assert has_load, f"{label}: missing PT_LOAD program header"

    allowed_glibc = {"libdl.so.2", "libpthread.so.0", "libc.so.6"}
    dt_needed: list[str] = []
    if e_shoff > 0 and e_shnum > 0:
        sections: list[tuple[int, int, int, int, int]] = []
        for idx in range(e_shnum):
            off = e_shoff + idx * e_shentsize
            assert off + 64 <= len(elf_bytes), f"{label}: truncated section header {idx}"
            _, sh_type, _, _, sh_offset, sh_size, sh_link = struct.unpack_from("<IIQQQQI", elf_bytes, off)
            sections.append((sh_type, sh_offset, sh_size, sh_link, idx))
        for sh_type, sh_offset, sh_size, sh_link, _ in sections:
            if sh_type == 6:  # SHT_DYNAMIC
                assert 0 <= sh_link < len(sections), f"{label}: invalid SHT_DYNAMIC sh_link {sh_link}"
                _, str_off, str_sz, _, _ = sections[sh_link]
                str_tbl = elf_bytes[str_off : str_off + str_sz]
                for dyn_off in range(sh_offset, sh_offset + sh_size, 16):
                    d_tag, d_val = struct.unpack_from("<qQ", elf_bytes, dyn_off)
                    if d_tag == 0:
                        break
                    if d_tag == 1:  # DT_NEEDED
                        end = str_tbl.find(b"\x00", d_val)
                        lib = str_tbl[d_val : (len(str_tbl) if end == -1 else end)].decode("utf-8", errors="replace")
                        dt_needed.append(lib)

    unexpected = [lib for lib in dt_needed if lib not in allowed_glibc]
    assert not unexpected, f"{label}: unexpected DT_NEEDED libraries: {unexpected}"


def validate_png(png_bytes: bytes, expected_size: int, label: str) -> None:
    sig = b"\x89PNG\r\n\x1a\n"
    assert len(png_bytes) >= 33 and png_bytes[:8] == sig, f"{label}: invalid PNG signature"
    ihdr_len = struct.unpack_from(">I", png_bytes, 8)[0]
    ihdr_type = png_bytes[12:16]
    assert ihdr_type == b"IHDR" and ihdr_len == 13, f"{label}: invalid PNG IHDR"
    expected_crc = zlib.crc32(png_bytes[12:29]) & 0xFFFFFFFF
    actual_crc = struct.unpack_from(">I", png_bytes, 29)[0]
    assert actual_crc == expected_crc, f"{label}: invalid PNG IHDR CRC32"
    width, height = struct.unpack_from(">II", png_bytes, 16)
    assert width == expected_size and height == expected_size, (
        f"{label}: expected {expected_size}x{expected_size}, got {width}x{height}"
    )


def has_banned_tokens(text: str) -> list[str]:
    checks = [
        ("D-name", re.compile(r"(?<![A-Za-z])[dD][pP][lL][aA][nN]|(?<=[a-z])D[pP][lL][aA][nN]")),
        ("CJK-M", re.compile("\u58a8\u58a8")),
        ("M-j", re.compile("mark" + "ji", re.IGNORECASE)),
        ("M-m", re.compile("mai" + "memo", re.IGNORECASE)),
    ]
    return [name for name, pat in checks if pat.search(text)]


def parse_deb_control(text: str) -> dict[str, str]:
    fields: dict[str, str] = {}
    current_key = None
    for line in text.replace("\r\n", "\n").split("\n"):
        if not line.strip():
            continue
        if line[0] in (" ", "\t") and current_key is not None:
            fields[current_key] = fields[current_key] + "\n" + line.strip()
            continue
        if ":" in line:
            k, v = line.split(":", 1)
            current_key = k.strip()
            fields[current_key] = v.strip()
    return fields


def parse_desktop_entry(text: str) -> dict[str, str]:
    entries: dict[str, str] = {}
    in_section = False
    for line in text.replace("\r\n", "\n").split("\n"):
        trimmed = line.strip()
        if not trimmed or trimmed.startswith("#"):
            continue
        if trimmed.startswith("["):
            in_section = trimmed == "[Desktop Entry]"
            continue
        if in_section and "=" in trimmed:
            k, v = trimmed.split("=", 1)
            entries[k.strip()] = v.strip()
    return entries


def verify_linux_deliverables(root_dir: str, version: str) -> tuple[str, str, str]:
    linux_dir = os.path.join(root_dir, "build", "linux-amd64")
    bin_path = os.path.join(linux_dir, "dmplan")
    deb_path = os.path.join(linux_dir, f"dmplan_{version}_amd64.deb")
    tgz_path = os.path.join(linux_dir, f"dmplan-{version}-linux-amd64.tar.gz")

    # 1. Verify standalone ELF64 binary
    assert os.path.isfile(bin_path), f"Missing {bin_path}"
    bin_size = os.path.getsize(bin_path)
    assert 2 * 1024 * 1024 < bin_size < 40 * 1024 * 1024, f"Unexpected dmplan binary size: {bin_size}"
    with open(bin_path, "rb") as bf:
        validate_elf64_purego(bf.read(), "build/linux-amd64/dmplan")

    # 2. Verify .deb package
    assert os.path.isfile(deb_path), f"Missing {deb_path}"
    with open(deb_path, "rb") as df:
        deb_raw = df.read()
    members = parse_ar_archive(deb_raw)
    assert [m[0] for m in members] == ["debian-binary", "control.tar.gz", "data.tar.gz"]
    assert members[0][1] == b"2.0\n", f"Unexpected debian-binary: {members[0][1]!r}"

    ctrl_entries: dict[str, tuple[tarfile.TarInfo, bytes]] = {}
    with tarfile.open(fileobj=io.BytesIO(members[1][1]), mode="r:gz") as ctar:
        for m in ctar.getmembers():
            assert not m.name.startswith("/") and ".." not in m.name.split("/"), f"Unsafe path: {m.name}"
            payload = ctar.extractfile(m).read() if m.isreg() else b""
            ctrl_entries[normalize_tar_name(m.name)] = (m, payload)

    assert "control" in ctrl_entries and "md5sums" in ctrl_entries, "control.tar.gz missing control or md5sums"
    control_text = ctrl_entries["control"][1].decode("utf-8")
    assert not has_banned_tokens(control_text), "Banned token found in deb control"
    control = parse_deb_control(control_text)
    assert control.get("Package") == "dmplan", f"Unexpected Package: {control.get('Package')}"
    assert control.get("Architecture") == "amd64", f"Unexpected Architecture: {control.get('Architecture')}"
    assert control.get("Version") == version, f"Expected Version {version}, got {control.get('Version')}"
    assert control.get("Maintainer"), "control Maintainer must be non-empty"
    assert int(control.get("Installed-Size", "0")) > 0, "control Installed-Size must be > 0"
    assert control.get("Description"), "control Description must be non-empty"

    deps = control.get("Depends", "")
    assert "libgtk-3-0" in deps, f"Depends missing libgtk-3-0: {deps}"
    assert "libwebkit2gtk-4.1-0" in deps or "libwebkit2gtk-4.0-37" in deps, f"Depends missing WebKitGTK: {deps}"
    legacy_deps = ["libnss" + "3", "libxss" + "1", "libxtst" + "6", "libasound" + "2"]
    for ld in legacy_deps:
        assert ld not in deps, f"Unexpected legacy dependency {ld} in Depends: {deps}"

    md5_map: dict[str, str] = {}
    for line in ctrl_entries["md5sums"][1].decode("utf-8").replace("\r\n", "\n").split("\n"):
        if not line.strip():
            continue
        m = re.match(r"^([0-9a-f]{32})\s{2}(.+)$", line, re.IGNORECASE)
        assert m, f"Malformed md5sums line: {line!r}"
        md5_map[normalize_tar_name(m.group(2))] = m.group(1).lower()

    data_entries: dict[str, tuple[tarfile.TarInfo, bytes]] = {}
    with tarfile.open(fileobj=io.BytesIO(members[2][1]), mode="r:gz") as dtar:
        for m in dtar.getmembers():
            assert not m.name.startswith("/") and ".." not in m.name.split("/"), f"Unsafe path: {m.name}"
            payload = dtar.extractfile(m).read() if m.isreg() else b""
            norm = normalize_tar_name(m.name)
            data_entries[norm] = (m, payload)

            lower = norm.lower()
            disallowed_names = (
                "app." + "asar",
                "chrome-" + "sandbox",
                "chrome_crashpad_" + "handler",
                "libffmpeg." + "so",
            )
            for bad in disallowed_names:
                assert bad not in lower, f"Disallowed artifact in data.tar.gz: {norm}"
            assert not lower.endswith("/dmplan-" + "bin"), f"Disallowed wrapper target in data.tar.gz: {norm}"

            if m.isreg():
                expected_md5 = md5_map.get(norm)
                assert expected_md5, f"md5sums missing entry for {norm}"
                actual_md5 = hashlib.md5(payload).hexdigest()
                assert actual_md5 == expected_md5, f"MD5 mismatch for {norm}: {actual_md5} != {expected_md5}"

    assert len(md5_map) >= 4, f"Expected >=4 checksummed files in md5sums, got {len(md5_map)}"

    assert "opt/dmplan/dmplan" in data_entries, "data.tar.gz missing opt/dmplan/dmplan"
    deb_bin_ti, deb_bin_bytes = data_entries["opt/dmplan/dmplan"]
    assert deb_bin_ti.isreg() and (deb_bin_ti.mode & 0o777) == 0o755, (
        f"Expected opt/dmplan/dmplan mode 0755, got {oct(deb_bin_ti.mode & 0o777)}"
    )
    validate_elf64_purego(deb_bin_bytes, "deb:opt/dmplan/dmplan")

    assert "usr/bin/dmplan" in data_entries and data_entries["usr/bin/dmplan"][0].issym(), (
        "data.tar.gz missing symlink usr/bin/dmplan"
    )

    assert "usr/share/applications/dmplan.desktop" in data_entries
    desk_ti, desk_bytes = data_entries["usr/share/applications/dmplan.desktop"]
    assert desk_ti.isreg() and (desk_ti.mode & 0o777) == 0o644
    desk_text = desk_bytes.decode("utf-8")
    assert not has_banned_tokens(desk_text), "Banned token found in .desktop"
    desktop = parse_desktop_entry(desk_text)
    assert desktop.get("Type") == "Application"
    assert desktop.get("Name") == "DMplan"
    exec_val = desktop.get("Exec", "")
    assert re.match(r'^"?/opt/dmplan/dmplan"?(?:\s|$)', exec_val), f"Unexpected Exec: {exec_val}"
    assert ("--ozone-" + "platform-hint") not in exec_val and ("--no-" + "sandbox") not in exec_val
    assert desktop.get("Icon") == "dmplan"
    assert desktop.get("Terminal") == "false"

    for sz in (256, 512):
        icon_rel = f"usr/share/icons/hicolor/{sz}x{sz}/apps/dmplan.png"
        assert icon_rel in data_entries, f"data.tar.gz missing {icon_rel}"
        ic_ti, ic_bytes = data_entries[icon_rel]
        assert ic_ti.isreg() and (ic_ti.mode & 0o777) == 0o644
        validate_png(ic_bytes, sz, icon_rel)

    # 3. Verify portable .tar.gz
    assert os.path.isfile(tgz_path), f"Missing {tgz_path}"
    with tarfile.open(tgz_path, mode="r:gz") as tgz:
        tgz_members = tgz.getmembers()
        dmplan_entry = next(
            (m for m in tgz_members if m.isreg() and (normalize_tar_name(m.name) == "dmplan" or normalize_tar_name(m.name).endswith("/dmplan"))),
            None,
        )
        assert dmplan_entry is not None, f"Missing dmplan binary in {tgz_path}"
        assert (dmplan_entry.mode & 0o777) == 0o755, (
            f"Expected dmplan mode 0755 in {tgz_path}, got {oct(dmplan_entry.mode & 0o777)}"
        )
        validate_elf64_purego(tgz.extractfile(dmplan_entry).read(), f"{tgz_path}:dmplan")
        desktop_entry = next((m for m in tgz_members if m.isreg() and m.name.endswith(".desktop")), None)
        assert desktop_entry is not None, f"Missing .desktop file in {tgz_path}"

    print(
        f"[deb] Verified Linux amd64 deliverables:\n"
        f"  - {bin_path} ({bin_size / (1024 * 1024):.2f} MB, pure-Go ELF64 x86_64)\n"
        f"  - {deb_path} ({os.path.getsize(deb_path) / (1024 * 1024):.2f} MB, 0755 ELF64, md5sums, WebKitGTK Depends)\n"
        f"  - {tgz_path} ({os.path.getsize(tgz_path) / (1024 * 1024):.2f} MB, 0755 ELF64, .desktop)"
    )
    return bin_path, deb_path, tgz_path


def read_update_public_key(root_dir: str) -> str:
    cfg_path = os.path.join(root_dir, "mygo.config.ts")
    if not os.path.isfile(cfg_path):
        return ""
    with open(cfg_path, "r", encoding="utf-8") as f:
        text = f.read()
    m = re.search(r'publicKey\s*:\s*["\']([^"\']+)["\']', text)
    return m.group(1).strip() if m else ""


def resign_linux_update_manifest(root_dir: str, manifest_path: str, tgz_path: str) -> None:
    if not os.path.isfile(manifest_path):
        return
    env = build_go_env()
    pubkey = read_update_public_key(root_dir)
    args = [
        "go",
        "run",
        "./cmd/resign-update",
        "-manifest",
        manifest_path,
        "-archive",
        tgz_path,
    ]
    if pubkey:
        args.extend(["-pubkey", pubkey])
    if os.name == "nt":
        # Drop Windows-host-built Linux deltas whose embedded file mode may lack +x (0755);
        # Linux clients safely update directly from the 0755-verified signed tar.gz.
        args.append("-drop-deltas")
    print("[deb] Re-signing Linux update manifest after 0755 permission repair...")
    subprocess.run(args, cwd=root_dir, env=env, check=True)


def verify_linux_update_manifest(root_dir: str, manifest_path: str, tgz_path: str) -> None:
    if not os.path.isfile(manifest_path):
        return
    pubkey = read_update_public_key(root_dir)
    if not pubkey:
        raise RuntimeError("Found update-linux-amd64.json but could not read updates.publicKey from mygo.config.ts")
    env = build_go_env()
    subprocess.run(
        [
            "go",
            "run",
            "./cmd/resign-update",
            "-verify",
            "-manifest",
            manifest_path,
            "-archive",
            tgz_path,
            "-pubkey",
            pubkey,
        ],
        cwd=root_dir,
        env=env,
        check=True,
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Post-process and verify DMplan MyGo Linux amd64 deliverables.")
    parser.add_argument("--build", action="store_true", help="Run `pnpm exec mygo build -platform linux/amd64` before post-processing.")
    args = parser.parse_args()

    root_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    with open(os.path.join(root_dir, "package.json"), "r", encoding="utf-8") as f:
        version = json.load(f).get("version", "1.1.0")

    if args.build:
        run_mygo_linux_build(root_dir)

    linux_dir = os.path.join(root_dir, "build", "linux-amd64")
    deb_path = os.path.join(linux_dir, f"dmplan_{version}_amd64.deb")
    tgz_path = os.path.join(linux_dir, f"dmplan-{version}-linux-amd64.tar.gz")
    manifest_path = os.path.join(linux_dir, "update-linux-amd64.json")

    if not os.path.isfile(deb_path):
        raise FileNotFoundError(f"Missing {deb_path}; run with --build or `pnpm run build:linux` first.")

    repack_deb_permissions(deb_path)
    if os.path.isfile(tgz_path):
        repack_targz_permissions(tgz_path)
        resign_linux_update_manifest(root_dir, manifest_path, tgz_path)

    verify_linux_deliverables(root_dir, version)
    verify_linux_update_manifest(root_dir, manifest_path, tgz_path)


if __name__ == "__main__":
    main()

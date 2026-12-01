#!/usr/bin/env python3
"""
Cross-platform Debian/Ubuntu (.deb) package builder for DMplan.
Downloads official Electron Linux x64 runtime, injects DMplan's platform-independent
app.asar bundle, desktop entry, icons, and postinst/postrm scripts, and constructs a
strictly Debian-policy-compliant `dmplan_1.0.0_amd64.deb` (`ar` + `control.tar.gz` + `data.tar.gz`).
"""
import gzip
import hashlib
import io
import json
import os
import shutil
import stat
import struct
import subprocess
import tarfile
import time
import urllib.request
import zipfile

ELECTRON_VERSION = "34.5.8"
ELECTRON_LINUX_URL = (
    f"https://registry.npmmirror.com/-/binary/electron/v{ELECTRON_VERSION}/"
    f"electron-v{ELECTRON_VERSION}-linux-x64.zip"
)


def download_electron_linux_zip(cache_dir: str) -> str:
    os.makedirs(cache_dir, exist_ok=True)
    zip_path = os.path.join(cache_dir, f"electron-v{ELECTRON_VERSION}-linux-x64.zip")
    if os.path.exists(zip_path) and os.path.getsize(zip_path) > 50_000_000:
        print(f"[deb] Reusing cached Linux Electron runtime: {zip_path}")
        return zip_path

    print(f"[deb] Downloading Linux x64 Electron runtime from {ELECTRON_LINUX_URL} ...")
    tmp_path = zip_path + ".part"
    pwsh_bin = shutil.which("pwsh") or shutil.which("powershell")
    if os.name == "nt" and pwsh_bin:
        subprocess.run(
            [
                pwsh_bin,
                "-NoProfile",
                "-Command",
                f"Invoke-WebRequest -Uri '{ELECTRON_LINUX_URL}' -OutFile '{tmp_path}' -TimeoutSec 240",
            ],
            check=True,
        )
    else:
        curl_bin = shutil.which("curl")
        if curl_bin:
            subprocess.run(
                [curl_bin, "-fL", "--retry", "3", "-o", tmp_path, ELECTRON_LINUX_URL],
                check=True,
            )
        else:
            req = urllib.request.Request(
                ELECTRON_LINUX_URL, headers={"User-Agent": "DMplan-Builder/1.0"}
            )
            with urllib.request.urlopen(req, timeout=120) as resp, open(tmp_path, "wb") as out:
                shutil.copyfileobj(resp, out)
    os.replace(tmp_path, zip_path)
    print(f"[deb] Downloaded {os.path.getsize(zip_path) / (1024 * 1024):.1f} MB")
    return zip_path


def make_ar_member(name: str, data: bytes, mtime: int) -> bytes:
    assert len(name) <= 16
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


def add_dir(tar: tarfile.TarFile, rel_dir: str, mtime: int, seen_dirs: set[str]) -> None:
    norm = rel_dir.strip("/")
    parts = norm.split("/") if norm else []
    cur = "."
    if cur not in seen_dirs:
        ti = tarfile.TarInfo(name="./")
        ti.type = tarfile.DIRTYPE
        ti.mode = 0o755
        ti.uid = 0
        ti.gid = 0
        ti.uname = "root"
        ti.gname = "root"
        ti.mtime = mtime
        tar.addfile(ti)
        seen_dirs.add(cur)

    for p in parts:
        cur = f"{cur}/{p}"
        if cur not in seen_dirs:
            ti = tarfile.TarInfo(name=f"{cur}/")
            ti.type = tarfile.DIRTYPE
            ti.mode = 0o755
            ti.uid = 0
            ti.gid = 0
            ti.uname = "root"
            ti.gname = "root"
            ti.mtime = mtime
            tar.addfile(ti)
            seen_dirs.add(cur)


def add_regular_file(
    tar: tarfile.TarFile,
    rel_path: str,
    content: bytes,
    mode: int,
    mtime: int,
    seen_dirs: set[str],
    md5_records: list[tuple[str, str]],
) -> None:
    clean_rel = rel_path.lstrip("./")
    parent = os.path.dirname(clean_rel).replace("\\", "/")
    add_dir(tar, parent, mtime, seen_dirs)

    ti = tarfile.TarInfo(name=f"./{clean_rel}")
    ti.type = tarfile.REGTYPE
    ti.size = len(content)
    ti.mode = mode
    ti.uid = 0
    ti.gid = 0
    ti.uname = "root"
    ti.gname = "root"
    ti.mtime = mtime
    tar.addfile(ti, io.BytesIO(content))

    digest = hashlib.md5(content).hexdigest()
    md5_records.append((digest, clean_rel))


def add_symlink(
    tar: tarfile.TarFile,
    rel_path: str,
    target: str,
    mtime: int,
    seen_dirs: set[str],
) -> None:
    clean_rel = rel_path.lstrip("./")
    parent = os.path.dirname(clean_rel).replace("\\", "/")
    add_dir(tar, parent, mtime, seen_dirs)

    ti = tarfile.TarInfo(name=f"./{clean_rel}")
    ti.type = tarfile.SYMTYPE
    ti.linkname = target
    ti.mode = 0o777
    ti.uid = 0
    ti.gid = 0
    ti.uname = "root"
    ti.gname = "root"
    ti.mtime = mtime
    tar.addfile(ti)


def build_deb(root_dir: str) -> str:
    pkg_json_path = os.path.join(root_dir, "package.json")
    with open(pkg_json_path, "r", encoding="utf-8") as f:
        pkg = json.load(f)
    version = pkg.get("version", "1.0.0")

    asar_path = os.path.join(
        root_dir, "dist-release", "win-unpacked", "resources", "app.asar"
    )
    if not os.path.exists(asar_path):
        raise FileNotFoundError(
            f"Missing {asar_path}; build Windows unpacked app first to generate app.asar."
        )

    cache_dir = os.path.join(root_dir, ".cache", "electron")
    linux_zip_path = download_electron_linux_zip(cache_dir)

    mtime = int(time.time())
    seen_data_dirs: set[str] = set()
    md5_records: list[tuple[str, str]] = []
    installed_bytes = 0

    data_buf = io.BytesIO()
    with gzip.GzipFile(filename="", mode="wb", fileobj=data_buf, compresslevel=6, mtime=mtime) as gz:
        with tarfile.open(mode="w", fileobj=gz, format=tarfile.GNU_FORMAT) as data_tar:
            # 1. Stream Electron Linux x64 runtime into /opt/DMplan/
            with zipfile.ZipFile(linux_zip_path, "r") as zf:
                for zinfo in zf.infolist():
                    if zinfo.is_dir():
                        continue
                    rel_name = zinfo.filename.replace("\\", "/").lstrip("/")
                    # Replace default_app.asar with our DMplan app.asar below
                    if rel_name == "resources/default_app.asar":
                        continue

                    unix_attr = zinfo.external_attr >> 16
                    is_symlink = stat.S_ISLNK(unix_attr)
                    raw_bytes = zf.read(zinfo)

                    # Rename main binary `electron` -> `dmplan-bin`
                    if rel_name == "electron":
                        dest_rel = "opt/DMplan/dmplan-bin"
                    else:
                        dest_rel = f"opt/DMplan/{rel_name}"

                    if is_symlink:
                        link_target = raw_bytes.decode("utf-8")
                        add_symlink(data_tar, dest_rel, link_target, mtime, seen_data_dirs)
                    else:
                        perm = unix_attr & 0o777
                        if perm == 0:
                            perm = (
                                0o755
                                if rel_name in ("electron", "chrome-sandbox", "chrome_crashpad_handler")
                                or rel_name.endswith(".so")
                                else 0o644
                            )
                        if rel_name in ("electron", "chrome-sandbox", "chrome_crashpad_handler"):
                            perm = 0o755
                        add_regular_file(
                            data_tar,
                            dest_rel,
                            raw_bytes,
                            perm,
                            mtime,
                            seen_data_dirs,
                            md5_records,
                        )
                        installed_bytes += len(raw_bytes)

            # 2. Add Ubuntu wrapper `/opt/DMplan/dmplan` (handles Wayland/X11 & Ubuntu 24.04 sandbox gracefully)
            launcher_sh = (
                "#!/bin/sh\n"
                "set -e\n"
                'APP_DIR="/opt/DMplan"\n'
                'SANDBOX_FLAG=""\n'
                'if [ ! -u "${APP_DIR}/chrome-sandbox" ]; then\n'
                '  SANDBOX_FLAG="--no-sandbox"\n'
                "fi\n"
                'exec "${APP_DIR}/dmplan-bin" ${SANDBOX_FLAG} --ozone-platform-hint=auto "$@"\n'
            ).encode("utf-8")
            add_regular_file(
                data_tar,
                "opt/DMplan/dmplan",
                launcher_sh,
                0o755,
                mtime,
                seen_data_dirs,
                md5_records,
            )
            installed_bytes += len(launcher_sh)

            # 3. Add our packaged DMplan `app.asar`
            with open(asar_path, "rb") as af:
                asar_bytes = af.read()
            add_regular_file(
                data_tar,
                "opt/DMplan/resources/app.asar",
                asar_bytes,
                0o644,
                mtime,
                seen_data_dirs,
                md5_records,
            )
            installed_bytes += len(asar_bytes)

            # 4. Add `/usr/share/applications/dmplan.desktop`
            desktop_entry = (
                "[Desktop Entry]\n"
                "Name=DMplan\n"
                "GenericName=Study & Spaced Repetition App\n"
                "Comment=Cross-platform Spaced Repetition (SSP-MMC / FSRS), README Incremental Reading & Study Planner\n"
                "Exec=/opt/DMplan/dmplan %U\n"
                "Icon=dmplan\n"
                "Terminal=false\n"
                "Type=Application\n"
                "Categories=Education;Office;Utility;\n"
                "StartupWMClass=DMplan\n"
                "Keywords=study;review;flashcards;fsrs;ssp-mmc;markdown;dmplan;\n"
            ).encode("utf-8")
            add_regular_file(
                data_tar,
                "usr/share/applications/dmplan.desktop",
                desktop_entry,
                0o644,
                mtime,
                seen_data_dirs,
                md5_records,
            )
            installed_bytes += len(desktop_entry)

            # 5. Add Hicolor icons (32, 64, 128, 256, 512)
            for sz in (32, 64, 128, 256, 512):
                icon_file = os.path.join(root_dir, "build", "icons", f"{sz}x{sz}.png")
                if os.path.exists(icon_file):
                    with open(icon_file, "rb") as icf:
                        ic_bytes = icf.read()
                    add_regular_file(
                        data_tar,
                        f"usr/share/icons/hicolor/{sz}x{sz}/apps/dmplan.png",
                        ic_bytes,
                        0o644,
                        mtime,
                        seen_data_dirs,
                        md5_records,
                    )
                    installed_bytes += len(ic_bytes)

    data_tar_gz = data_buf.getvalue()

    # Build control.tar.gz
    installed_kb = max(1, installed_bytes // 1024)
    control_text = (
        f"Package: dmplan\n"
        f"Version: {version}\n"
        f"Section: education\n"
        f"Priority: optional\n"
        f"Architecture: amd64\n"
        f"Installed-Size: {installed_kb}\n"
        f"Depends: libgtk-3-0, libnotify4, libnss3, libxss1, libxtst6, xdg-utils, libatspi2.0-0, libuuid1, libasound2 | libasound2t64\n"
        f"Maintainer: DMplan Studio <support@dmplan.local>\n"
        f"Homepage: https://dmplan.local\n"
        f"Description: Cross-platform Spaced Repetition & Incremental Reading Study App\n"
        f" DMplan combines SSP-MMC / DHP & FSRS anti-forgetting scheduling,\n"
        f" clean modern study UI, offline KaTeX math rendering, long-form\n"
        f" README incremental reading, and daily study planning.\n"
    ).encode("utf-8")

    postinst_sh = (
        "#!/bin/sh\n"
        "set -e\n"
        "if [ -f /opt/DMplan/chrome-sandbox ]; then\n"
        "  chown root:root /opt/DMplan/chrome-sandbox || true\n"
        "  chmod 4755 /opt/DMplan/chrome-sandbox || true\n"
        "fi\n"
        "ln -sf /opt/DMplan/dmplan /usr/bin/dmplan || true\n"
        "if command -v update-desktop-database >/dev/null 2>&1; then\n"
        "  update-desktop-database -q /usr/share/applications || true\n"
        "fi\n"
        "if command -v gtk-update-icon-cache >/dev/null 2>&1; then\n"
        "  gtk-update-icon-cache -q -t -f /usr/share/icons/hicolor || true\n"
        "fi\n"
        "exit 0\n"
    ).encode("utf-8")

    postrm_sh = (
        "#!/bin/sh\n"
        "set -e\n"
        'if [ "$1" = "remove" ] || [ "$1" = "purge" ]; then\n'
        "  rm -f /usr/bin/dmplan || true\n"
        "fi\n"
        "exit 0\n"
    ).encode("utf-8")

    md5sums_text = (
        "\n".join(f"{dg}  {path}" for dg, path in md5_records) + "\n"
    ).encode("utf-8")

    ctrl_buf = io.BytesIO()
    seen_ctrl_dirs: set[str] = set()
    dummy_md5: list[tuple[str, str]] = []
    with gzip.GzipFile(filename="", mode="wb", fileobj=ctrl_buf, compresslevel=9, mtime=mtime) as gz:
        with tarfile.open(mode="w", fileobj=gz, format=tarfile.GNU_FORMAT) as ctrl_tar:
            add_regular_file(ctrl_tar, "control", control_text, 0o644, mtime, seen_ctrl_dirs, dummy_md5)
            add_regular_file(ctrl_tar, "md5sums", md5sums_text, 0o644, mtime, seen_ctrl_dirs, dummy_md5)
            add_regular_file(ctrl_tar, "postinst", postinst_sh, 0o755, mtime, seen_ctrl_dirs, dummy_md5)
            add_regular_file(ctrl_tar, "postrm", postrm_sh, 0o755, mtime, seen_ctrl_dirs, dummy_md5)

    control_tar_gz = ctrl_buf.getvalue()

    # Assemble final `.deb` (`!<arch>\n` archive)
    out_dir = os.path.join(root_dir, "dist-release")
    os.makedirs(out_dir, exist_ok=True)
    deb_path = os.path.join(out_dir, f"dmplan_{version}_amd64.deb")

    with open(deb_path, "wb") as df:
        df.write(b"!<arch>\n")
        df.write(make_ar_member("debian-binary", b"2.0\n", mtime))
        df.write(make_ar_member("control.tar.gz", control_tar_gz, mtime))
        df.write(make_ar_member("data.tar.gz", data_tar_gz, mtime))

    verify_deb_archive(deb_path)
    return deb_path


def verify_deb_archive(deb_path: str) -> None:
    """Parse back the generated .deb and assert strict Debian format & ELF binary integrity."""
    with open(deb_path, "rb") as f:
        magic = f.read(8)
        assert magic == b"!<arch>\n", f"Invalid ar magic: {magic!r}"

        members: list[tuple[str, bytes]] = []
        while True:
            hdr = f.read(60)
            if not hdr:
                break
            assert len(hdr) == 60, "Truncated ar member header"
            assert hdr[58:60] == b"`\n", f"Invalid ar header trailer: {hdr[58:60]!r}"
            name = hdr[0:16].decode("ascii").strip()
            size = int(hdr[48:58].decode("ascii").strip())
            payload = f.read(size)
            assert len(payload) == size, f"Truncated payload for {name}"
            if size % 2 == 1:
                f.read(1)  # alignment newline
            members.append((name, payload))

    assert [m[0] for m in members] == [
        "debian-binary",
        "control.tar.gz",
        "data.tar.gz",
    ], f"Unexpected deb member order: {[m[0] for m in members]}"
    assert members[0][1] == b"2.0\n", "Invalid debian-binary version"

    with tarfile.open(fileobj=io.BytesIO(members[1][1]), mode="r:gz") as ctar:
        cnames = set(ctar.getnames())
        for req in ("./control", "./md5sums", "./postinst", "./postrm"):
            assert req in cnames, f"Missing {req} in control.tar.gz"
        ctrl_body = ctar.extractfile("./control").read().decode("utf-8")
        assert "Package: dmplan" in ctrl_body and "Architecture: amd64" in ctrl_body

    with tarfile.open(fileobj=io.BytesIO(members[2][1]), mode="r:gz") as dtar:
        dnames = set(dtar.getnames())
        for req in (
            "./opt/DMplan/dmplan-bin",
            "./opt/DMplan/dmplan",
            "./opt/DMplan/resources/app.asar",
            "./usr/share/applications/dmplan.desktop",
            "./usr/share/icons/hicolor/512x512/apps/dmplan.png",
        ):
            assert req in dnames, f"Missing {req} in data.tar.gz"

        elf_magic = dtar.extractfile("./opt/DMplan/dmplan-bin").read(4)
        assert elf_magic == b"\x7fELF", f"dmplan-bin is not a valid Linux ELF executable: {elf_magic!r}"
        launcher_info = dtar.getmember("./opt/DMplan/dmplan")
        assert (launcher_info.mode & 0o111) == 0o111, "Launcher script lacks +x executable bits"

    print(
        f"[deb] Verified {deb_path} ({os.path.getsize(deb_path) / (1024 * 1024):.1f} MB) — "
        "ar headers, control scripts, app.asar, and Linux x64 ELF binary all valid!"
    )


if __name__ == "__main__":
    project_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    out = build_deb(project_root)
    print(f"SUCCESS: {out}")

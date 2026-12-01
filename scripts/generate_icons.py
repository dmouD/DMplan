#!/usr/bin/env python3
"""Generate crisp multi-size PNG and Windows ICO app icons for DMplan without external dependencies."""
import math
import os
import struct
import zlib


def make_png(width: int, height: int, rgba_bytes: bytes) -> bytes:
    def chunk(tag: bytes, data: bytes) -> bytes:
        return (
            struct.pack(">I", len(data))
            + tag
            + data
            + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    raw_rows = bytearray()
    stride = width * 4
    for y in range(height):
        raw_rows.append(0)
        raw_rows.extend(rgba_bytes[y * stride : (y + 1) * stride])

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    compressed = zlib.compress(bytes(raw_rows), 9)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", compressed) + chunk(b"IEND", b"")


def rounded_rect_sdf(px: float, py: float, cx: float, cy: float, hw: float, hh: float, r: float) -> float:
    dx = abs(px - cx) - (hw - r)
    dy = abs(py - cy) - (hh - r)
    outside = math.hypot(max(dx, 0.0), max(dy, 0.0))
    inside = min(max(dx, dy), 0.0)
    return outside + inside - r


def seg_sdf(px: float, py: float, ax: float, ay: float, bx: float, by: float, radius: float) -> float:
    vx, vy = bx - ax, by - ay
    wx, wy = px - ax, py - ay
    denom = vx * vx + vy * vy
    t = 0.0 if denom <= 1e-9 else max(0.0, min(1.0, (wx * vx + wy * vy) / denom))
    dx = px - (ax + t * vx)
    dy = py - (ay + t * vy)
    return math.hypot(dx, dy) - radius


def blend(dst: tuple[float, float, float, float], src: tuple[float, float, float, float]) -> tuple[float, float, float, float]:
    sa = src[3]
    da = dst[3]
    out_a = sa + da * (1.0 - sa)
    if out_a <= 1e-6:
        return (0.0, 0.0, 0.0, 0.0)
    out_r = (src[0] * sa + dst[0] * da * (1.0 - sa)) / out_a
    out_g = (src[1] * sa + dst[1] * da * (1.0 - sa)) / out_a
    out_b = (src[2] * sa + dst[2] * da * (1.0 - sa)) / out_a
    return (out_r, out_g, out_b, out_a)


def render_dmplan_icon(size: int) -> bytes:
    buf = bytearray(size * size * 4)
    scale = 512.0 / size
    aa = max(1.2 * scale, 1.0)

    for iy in range(size):
        py = (iy + 0.5) * scale
        for ix in range(size):
            px = (ix + 0.5) * scale
            col = (0.0, 0.0, 0.0, 0.0)

            # Outer rounded squircle background (#14B886 -> #0D9488)
            d_bg = rounded_rect_sdf(px, py, 256.0, 256.0, 224.0, 224.0, 108.0)
            if d_bg < aa:
                alpha = max(0.0, min(1.0, 0.5 - d_bg / (2.0 * aa)))
                t = (px + py) / 1024.0
                r = 20.0 * (1.0 - t) + 13.0 * t
                g = 184.0 * (1.0 - t) + 148.0 * t
                b = 134.0 * (1.0 - t) + 136.0 * t
                col = blend(col, (r, g, b, alpha))

            # Tilted back flashcard layer
            ang = -0.11
            rx = 276.0 + (px - 276.0) * math.cos(ang) - (py - 252.0) * math.sin(ang)
            ry = 252.0 + (px - 276.0) * math.sin(ang) + (py - 252.0) * math.cos(ang)
            d_back = rounded_rect_sdf(rx, ry, 276.0, 252.0, 130.0, 142.0, 32.0)
            if d_back < aa:
                alpha = max(0.0, min(1.0, 0.5 - d_back / (2.0 * aa))) * 0.26
                col = blend(col, (255.0, 255.0, 255.0, alpha))

            # Front crisp white flashcard
            d_card = rounded_rect_sdf(px, py, 250.0, 258.0, 142.0, 144.0, 32.0)
            if d_card < aa:
                alpha = max(0.0, min(1.0, 0.5 - d_card / (2.0 * aa)))
                col = blend(col, (250.0, 254.0, 252.0, alpha))

            # Letter 'D' on left half of card (seamless CSG union of rounded stem + semicircle)
            d_stem = rounded_rect_sdf(px, py, 166.0, 264.0, 28.0, 58.0, 8.0)
            d_lobe = math.hypot(max(px, 182.0) - 182.0, py - 264.0) - 58.0 if px >= 170.0 else 999.0
            d_d_outer = min(d_stem, d_lobe)
            if d_d_outer < aa:
                oa = max(0.0, min(1.0, 0.5 - d_d_outer / (2.0 * aa)))
                d_in_rect = rounded_rect_sdf(px, py, 175.0, 264.0, 12.0, 33.0, 3.0)
                d_in_lobe = math.hypot(max(px, 182.0) - 182.0, py - 264.0) - 33.0 if px >= 172.0 else 999.0
                d_d_inner = min(d_in_rect, d_in_lobe)
                ia = max(0.0, min(1.0, 0.5 - d_d_inner / (2.0 * aa)))
                fa = oa * (1.0 - ia)
                if fa > 0:
                    col = blend(col, (15.0, 118.0, 110.0, fa))

            # Letter 'M' on right half of card (x in 256..356, y in 206..322)
            stroke_r = 11.5
            d_m = min(
                seg_sdf(px, py, 264.0, 311.0, 264.0, 217.0, stroke_r),
                seg_sdf(px, py, 264.0, 217.0, 306.0, 286.0, stroke_r),
                seg_sdf(px, py, 306.0, 286.0, 348.0, 217.0, stroke_r),
                seg_sdf(px, py, 348.0, 217.0, 348.0, 311.0, stroke_r),
            )
            if d_m < aa:
                ma = max(0.0, min(1.0, 0.5 - d_m / (2.0 * aa)))
                col = blend(col, (15.0, 118.0, 110.0, ma))

            # Accent dot (top right of card)
            d_dot = math.hypot(px - 352.0, py - 160.0) - 13.5
            if d_dot < aa:
                alpha = max(0.0, min(1.0, 0.5 - d_dot / (2.0 * aa)))
                col = blend(col, (20.0, 184.0, 134.0, alpha))

            idx = (iy * size + ix) * 4
            buf[idx] = int(round(col[0]))
            buf[idx + 1] = int(round(col[1]))
            buf[idx + 2] = int(round(col[2]))
            buf[idx + 3] = int(round(col[3] * 255.0))

    return make_png(size, size, bytes(buf))


def make_ico(png_256: bytes, png_64: bytes, png_32: bytes) -> bytes:
    entries = [(0, png_256), (64, png_64), (32, png_32)]
    header = struct.pack("<HHH", 0, 1, len(entries))
    offset = 6 + 16 * len(entries)
    dir_bytes = bytearray()
    payload = bytearray()
    for dim, data in entries:
        dir_bytes.extend(struct.pack("<BBBBHHII", dim, dim, 0, 0, 1, 32, len(data), offset))
        payload.extend(data)
        offset += len(data)
    return header + bytes(dir_bytes) + bytes(payload)


def main() -> None:
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    icons_dir = os.path.join(root, "build", "icons")
    os.makedirs(icons_dir, exist_ok=True)

    png_by_size: dict[int, bytes] = {}
    for sz in (512, 256, 128, 64, 32):
        png_data = render_dmplan_icon(sz)
        png_by_size[sz] = png_data
        with open(os.path.join(icons_dir, f"{sz}x{sz}.png"), "wb") as f:
            f.write(png_data)

    with open(os.path.join(root, "build", "icon.png"), "wb") as f:
        f.write(png_by_size[512])

    ico_data = make_ico(png_by_size[256], png_by_size[64], png_by_size[32])
    with open(os.path.join(root, "build", "icon.ico"), "wb") as f:
        f.write(ico_data)

    print("Generated DMplan icons in build/icon.ico and build/icons/*.png")


if __name__ == "__main__":
    main()

"""Column-guided segmentation for ink-on-paper / ink-on-silk calligraphy scrolls.

Features:
- Suppresses red collector seals (high R-G & R-B) so seals never corrupt ink masks.
- Detects vertical columns right-to-left (or uses explicit column x-bounds).
- Splits a wide handscroll into readable multi-column pages (p001.jpg, p002.jpg, ...).
- Uses dynamic programming guided by the exact character count per column from
  anchored_text.txt to partition each column into N character boxes at ink valleys.
- Generates debug overlay images (debug_p001.jpg, ...) for rapid visual verification.
"""

import argparse
import json
import re
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

from align_anchored import parse_anchored_text


def compute_ink_mask(img_rgb: np.ndarray, ink_thresh: int = 38, seal_diff: int = 24, seal_dilate: int = 0) -> np.ndarray:
    """Return float32 ink intensity map [0..1], with red seals suppressed."""
    r = img_rgb[:, :, 0].astype(np.float32)
    g = img_rgb[:, :, 1].astype(np.float32)
    b = img_rgb[:, :, 2].astype(np.float32)

    # Local paper background via large median/blur
    gray = 0.299 * r + 0.587 * g + 0.114 * b
    bg = cv2.GaussianBlur(gray, (0, 0), sigmaX=45, sigmaY=45)
    darkness = np.clip(bg - gray, 0, 255)

    # Suppress red seals: red channel significantly higher than green & blue
    is_red = ((r - g) > seal_diff) & ((r - b) > seal_diff)
    if seal_dilate > 0:
        k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (seal_dilate, seal_dilate))
        is_red = cv2.dilate(is_red.astype(np.uint8), k).astype(bool)
    darkness[is_red] = 0.0

    # Threshold weak paper texture
    mask = np.where(darkness >= ink_thresh, darkness / 255.0, 0.0).astype(np.float32)
    return mask


def detect_columns_rtl(
    ink: np.ndarray,
    expected_cols: int,
    x_min: int,
    x_max: int,
    y_min: int,
    y_max: int,
    smooth_k: int = 21,
) -> list[tuple[int, int]]:
    """Find `expected_cols` column x-intervals [(x0, x1), ...] ordered right-to-left."""
    sub = ink[y_min:y_max, x_min:x_max]
    col_prof = sub.sum(axis=0)
    if smooth_k > 1:
        col_prof = cv2.GaussianBlur(col_prof.reshape(1, -1), (smooth_k | 1, 1), 0).ravel()

    W = x_max - x_min
    avg_w = W / expected_cols

    # DP to choose (expected_cols + 1) split points from 0 to W minimizing ink cut + width variance
    # Split points are on a coarse step grid (step=4 px) for speed
    step = max(2, W // 1200)
    xs = list(range(0, W + 1, step))
    if xs[-1] != W:
        xs.append(W)
    M = len(xs)

    # Precompute ink cost at each candidate split x
    max_prof = float(col_prof.max()) + 1e-6
    cut_cost = np.array([float(col_prof[min(x, W - 1)]) / max_prof for x in xs], dtype=np.float64)

    INF = 1e18
    dp = np.full((expected_cols + 1, M), INF, dtype=np.float64)
    prev = np.full((expected_cols + 1, M), -1, dtype=np.int32)
    dp[0, 0] = 0.0

    min_w = avg_w * 0.55
    max_w = avg_w * 1.45

    for k in range(1, expected_cols + 1):
        for j in range(k, M):
            xj = xs[j]
            best_v = INF
            best_i = -1
            for i in range(j - 1, -1, -1):
                w = xj - xs[i]
                if w < min_w:
                    continue
                if w > max_w:
                    break
                if dp[k - 1, i] >= INF:
                    continue
                w_pen = ((w - avg_w) / avg_w) ** 2 * 1.5
                c = dp[k - 1, i] + w_pen + (cut_cost[j] * 4.0 if k < expected_cols else 0.0)
                if c < best_v:
                    best_v = c
                    best_i = i
            dp[k, j] = best_v
            prev[k, j] = best_i

    # Backtrack
    splits = [W]
    cur = M - 1
    for k in range(expected_cols, 0, -1):
        cur = int(prev[k, cur])
        splits.append(xs[cur])
    splits.reverse()

    # Convert to right-to-left list of (x0, x1) in full-image coordinates
    cols_ltr = [(x_min + splits[i], x_min + splits[i + 1]) for i in range(expected_cols)]
    cols_rtl = list(reversed(cols_ltr))
    return cols_rtl


def segment_column_dp(
    col_ink: np.ndarray,
    n_chars: int,
    x_offset: int,
    y_offset: int,
    pad: int = 4,
    cut_w: float = 5.0,
    h_w: float = 1.1,
    exp_rel: list[float] | None = None,
) -> list[dict]:
    """Partition a single column ink map (H x W) into exactly `n_chars` boxes top-to-bottom."""
    H, W = col_ink.shape
    row_prof = col_ink.sum(axis=1)

    # Find active vertical span of ink in this column
    nz = np.where(row_prof > 0.45)[0]
    if len(nz) == 0:
        nz = np.where(row_prof > 0.05)[0]
    if len(nz) == 0:
        # Fallback uniform split
        boxes = []
        step_h = H / max(1, n_chars)
        for idx in range(n_chars):
            y0 = int(round(idx * step_h))
            y1 = int(round((idx + 1) * step_h))
            boxes.append({"bbox": [x_offset, y_offset + y0, W, max(1, y1 - y0)], "ink_ratio": 0.0})
        return boxes

    top_y = max(0, int(nz[0]) - pad)
    bot_y = min(H, int(nz[-1]) + pad + 1)
    span = bot_y - top_y
    if n_chars == 1:
        sub = col_ink[top_y:bot_y, :]
        xs = np.where(sub.sum(axis=0) > 0.05)[0]
        bx0 = max(0, int(xs[0]) - pad) if len(xs) else 0
        bx1 = min(W, int(xs[-1]) + pad + 1) if len(xs) else W
        return [
            {
                "bbox": [x_offset + bx0, y_offset + top_y, max(1, bx1 - bx0), max(1, bot_y - top_y)],
                "ink_ratio": float((sub > 0).mean()),
            }
        ]

    if exp_rel is None:
        exp_rel = [1.0] * n_chars
    unit_h = span / sum(exp_rel)
    avg_h = span / n_chars
    step = max(2, span // 450)
    ys = list(range(top_y, bot_y + 1, step))
    if ys[-1] != bot_y:
        ys.append(bot_y)
    M = len(ys)

    # Smoothed horizontal projection for cut cost
    sm = cv2.GaussianBlur(row_prof.reshape(-1, 1), (1, 7), 0).ravel()
    max_p = float(sm.max()) + 1e-6
    cut_cost = np.array([float(sm[min(y, H - 1)]) / max_p for y in ys], dtype=np.float64)

    # Precompute cumulative ink to strictly forbid empty/near-empty intervals
    cum_ink = np.zeros(H + 1, dtype=np.float64)
    cum_ink[1:] = np.cumsum(row_prof)
    total_ink = float(cum_ink[bot_y] - cum_ink[top_y])
    min_seg_ink = max(2.0, (total_ink / n_chars) * 0.12)

    INF = 1e18
    dp = np.full((n_chars + 1, M), INF, dtype=np.float64)
    prev = np.full((n_chars + 1, M), -1, dtype=np.int32)
    dp[0, 0] = 0.0


    for k in range(1, n_chars + 1):
        eh = unit_h * exp_rel[k - 1]
        min_h = max(10.0, eh * 0.22) if exp_rel[k - 1] < 1.0 else max(14.0, avg_h * 0.22)
        max_h = eh * 2.0
        for j in range(k, M):
            yj = ys[j]
            best_v = INF
            best_i = -1
            for i in range(j - 1, -1, -1):
                h = yj - ys[i]
                if h < min_h:
                    continue
                if h > max_h:
                    break
                if dp[k - 1, i] >= INF:
                    continue
                seg_ink = cum_ink[yj] - cum_ink[ys[i]]
                empty_pen = 1000.0 if seg_ink < min_seg_ink * min(1.0, exp_rel[k - 1]) else 0.0
                h_pen = ((h - eh) / eh) ** 2 * h_w
                c = dp[k - 1, i] + h_pen + empty_pen + (cut_cost[j] * cut_w if k < n_chars else 0.0)
                if c < best_v:
                    best_v = c
                    best_i = i
            dp[k, j] = best_v
            prev[k, j] = best_i

    splits = [bot_y]
    cur = M - 1
    if prev[n_chars, cur] == -1:
        # Fallback uniform
        splits = [int(round(top_y + i * avg_h)) for i in range(n_chars + 1)]
    else:
        for k in range(n_chars, 0, -1):
            cur = int(prev[k, cur])
            splits.append(ys[cur])
        splits.reverse()

    boxes = []
    for idx in range(n_chars):
        y0, y1 = splits[idx], splits[idx + 1]
        sub = col_ink[y0:y1, :]
        # Tighten vertically & horizontally to actual ink
        rys = np.where(sub.sum(axis=1) > 0.05)[0]
        rxs = np.where(sub.sum(axis=0) > 0.05)[0]
        if len(rys) > 0 and len(rxs) > 0:
            ty0 = max(y0, y0 + int(rys[0]) - pad)
            ty1 = min(y1, y0 + int(rys[-1]) + pad + 1)
            tx0 = max(0, int(rxs[0]) - pad)
            tx1 = min(W, int(rxs[-1]) + pad + 1)
        else:
            ty0, ty1, tx0, tx1 = y0, y1, 0, W
        # Ensure reasonable square-ish min size
        bw = max(16, tx1 - tx0)
        bh = max(16, ty1 - ty0)
        ink_ratio = float((col_ink[ty0:ty1, tx0:tx1] > 0).mean()) if (ty1 > ty0 and tx1 > tx0) else 0.0
        boxes.append(
            {
                "bbox": [x_offset + tx0, y_offset + ty0, bw, bh],
                "ink_ratio": round(ink_ratio, 4),
            }
        )
    return boxes


def load_font(size: int = 24):
    for p in ["/System/Library/Fonts/PingFang.ttc", "/System/Library/Fonts/STHeiti Medium.ttc"]:
        if Path(p).exists():
            try:
                return ImageFont.truetype(p, size=size)
            except OSError:
                pass
    return ImageFont.load_default()


def main() -> None:
    parser = argparse.ArgumentParser(description="Column-guided scroll segmentation")
    parser.add_argument("scroll_image", type=Path)
    parser.add_argument("anchored_txt", type=Path)
    parser.add_argument("pages_out_dir", type=Path)
    parser.add_argument("boxes_out_json", type=Path)
    parser.add_argument("--x-min", type=int, default=0)
    parser.add_argument("--x-max", type=int, default=0, help="0 means full width")
    parser.add_argument("--y-min", type=int, default=0)
    parser.add_argument("--y-max", type=int, default=0, help="0 means full height")
    parser.add_argument("--ink-thresh", type=int, default=38)
    parser.add_argument("--seal-diff", type=int, default=24)
    parser.add_argument("--placeholder-rel", type=float, default=1.0, help="Expected height of a placeholder slot relative to a normal glyph (e.g. 0.35 for ditto marks)")
    parser.add_argument("--cut-weight", type=float, default=5.0)
    parser.add_argument("--h-weight", type=float, default=1.1)
    parser.add_argument("--seal-dilate", type=int, default=0, help="Dilate red-seal mask by N px so seal fringes never count as ink")
    parser.add_argument("--debug-dir", type=Path, default=None)
    parser.add_argument("--col-splits-json", type=Path, default=None, help="Optional manual column x-bounds JSON")
    parser.add_argument("--col-margin", type=int, default=0, help="Trim pixels on left/right of each column when computing ink projection (ignores ruled lines)")
    args = parser.parse_args()

    Image.MAX_IMAGE_PIXELS = None
    pil_img = Image.open(args.scroll_image).convert("RGB")
    W, H = pil_img.size
    x_min = args.x_min
    x_max = args.x_max if args.x_max > 0 else W
    y_min = args.y_min
    y_max = args.y_max if args.y_max > 0 else H

    img_rgb = np.array(pil_img)
    ink = compute_ink_mask(img_rgb, ink_thresh=args.ink_thresh, seal_diff=args.seal_diff, seal_dilate=args.seal_dilate)

    pages_spec = parse_anchored_text(args.anchored_txt.read_text(encoding="utf-8"), "xing", False)
    # Count total columns across all pages
    ordered_cols = []  # list of (page_no, col_no, chars_list)
    for pno in sorted(pages_spec.keys()):
        pinfo = pages_spec[pno]
        assert pinfo["mode"] == "col", f"Page {pno} must use @col anchors for segment_scroll.py"
        for cno in sorted(pinfo["cols"].keys()):
            ordered_cols.append((pno, cno, pinfo["cols"][cno]))

    total_cols = len(ordered_cols)
    if args.col_splits_json and args.col_splits_json.exists():
        cols_rtl = [tuple(x) for x in json.loads(args.col_splits_json.read_text(encoding="utf-8"))]
        assert len(cols_rtl) == total_cols, f"Manual col splits {len(cols_rtl)} != {total_cols}"
    else:
        cols_rtl = detect_columns_rtl(ink, total_cols, x_min, x_max, y_min, y_max)

    # Group columns by page
    page_col_map: dict[int, list[tuple[int, tuple[int, int], list]]] = {}
    for (pno, cno, chars), xbounds in zip(ordered_cols, cols_rtl):
        page_col_map.setdefault(pno, []).append((cno, xbounds, chars))

    args.pages_out_dir.mkdir(parents=True, exist_ok=True)
    if args.debug_dir:
        args.debug_dir.mkdir(parents=True, exist_ok=True)

    font = load_font(22)
    page_sizes = {}
    all_slots = []

    for pno in sorted(page_col_map.keys()):
        col_items = page_col_map[pno]
        # Page horizontal bounds = union of its columns + small margin
        px0 = max(0, min(b[0] for _, b, _ in col_items) - 16)
        px1 = min(W, max(b[1] for _, b, _ in col_items) + 16)
        py0 = max(0, y_min - 10)
        py1 = min(H, y_max + 10)

        page_crop = pil_img.crop((px0, py0, px1, py1))
        page_crop.save(args.pages_out_dir / f"p{pno:03d}.jpg", quality=92)
        page_sizes[str(pno)] = [page_crop.width, page_crop.height]

        dbg = page_crop.copy() if args.debug_dir else None
        draw = ImageDraw.Draw(dbg) if dbg else None

        for cno, (cx0, cx1), chars in col_items:
            m = args.col_margin
            ix0 = min(cx1 - 4, cx0 + m)
            ix1 = max(ix0 + 4, cx1 - m)
            col_ink = ink[py0:py1, ix0:ix1]
            # Segment into len(chars) boxes
            boxes = segment_column_dp(col_ink, len(chars), ix0 - px0, 0, cut_w=args.cut_weight, h_w=args.h_weight,
                exp_rel=[args.placeholder_rel if not ch else 1.0 for ch, _ in chars])
            if draw:
                draw.line([(cx0 - px0, 0), (cx0 - px0, page_crop.height)], fill=(255, 80, 80), width=1)
                draw.line([(cx1 - px0, 0), (cx1 - px0, page_crop.height)], fill=(255, 80, 80), width=1)
            for row_idx, (b, (ch, _)) in enumerate(zip(boxes, chars), 1):
                all_slots.append(
                    {
                        "page": pno,
                        "col": cno,
                        "row": row_idx,
                        "bbox": b["bbox"],
                        "ink_ratio": b["ink_ratio"],
                        "empty": False,
                    }
                )
                if draw:
                    bx, by, bw, bh = b["bbox"]
                    draw.rectangle([bx, by, bx + bw, by + bh], outline=(0, 180, 0), width=2)
                    draw.text((bx + 2, by + 2), ch or "_", fill=(220, 0, 0), font=font)

        if dbg and args.debug_dir:
            dbg.save(args.debug_dir / f"debug_p{pno:03d}.jpg", quality=85)

    payload = {
        "page_count": len(page_col_map),
        "page_sizes": page_sizes,
        "slot_count": len(all_slots),
        "slots": all_slots,
    }
    args.boxes_out_json.parent.mkdir(parents=True, exist_ok=True)
    args.boxes_out_json.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Segmented {len(all_slots)} slots across {len(page_col_map)} pages -> {args.boxes_out_json}")


if __name__ == "__main__":
    main()

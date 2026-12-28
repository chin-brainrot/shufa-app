"""DP column & glyph segmenter for white-on-black dark rubbing half-pages.

Each page image is expected to contain `len(cols)` vertical columns arranged
right-to-left, and `anchored_txt` specifies the exact character sequence for
each column. Red collector seals and beige/white paper margins are suppressed
automatically so they do not corrupt the column/character projections.
"""

import argparse
import json
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

from align_anchored import parse_anchored_text


def compute_rubbing_ink_mask(img_rgb: np.ndarray, thresh: float = 35.0, seal_diff: int = 16) -> np.ndarray:
    """Return float32 mask [0..1] for white strokes on dark rubbing background."""
    r = img_rgb[:, :, 0].astype(np.float32)
    g = img_rgb[:, :, 1].astype(np.float32)
    b = img_rgb[:, :, 2].astype(np.float32)
    gray = 0.299 * r + 0.587 * g + 0.114 * b

    # Estimate local dark rubbing background via large Gaussian blur / median percentile
    bg = cv2.GaussianBlur(gray, (0, 0), sigmaX=45, sigmaY=45)
    base = np.minimum(bg, float(np.percentile(gray, 55)) + 15.0)
    bright = np.clip(gray - base, 0, 255)

    # Suppress red collector seals (red is brighter in R than G/B)
    is_red = ((r - g) > seal_diff) & ((r - b) > seal_diff)
    if is_red.any():
        k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (11, 11))
        is_red = cv2.dilate(is_red.astype(np.uint8), k).astype(bool)
    bright[is_red] = 0.0

    # Zero out outer 8px border
    bright[:8, :] = 0.0
    bright[-8:, :] = 0.0
    bright[:, :8] = 0.0
    bright[:, -8:] = 0.0

    mask = np.where(bright >= thresh, bright / 255.0, 0.0).astype(np.float32)
    return mask


def detect_dark_rubbing_xbounds(img_rgb: np.ndarray) -> tuple[int, int]:
    """Trim bright beige/white paper margins on the left/right edges of a dark rubbing."""
    gray = 0.299 * img_rgb[:, :, 0] + 0.587 * img_rgb[:, :, 1] + 0.114 * img_rgb[:, :, 2]
    W = gray.shape[1]
    col_med = np.median(gray, axis=0)
    dark = col_med < 135.0
    if not dark.any():
        return 0, W
    # Find longest contiguous dark span
    best_s, best_e = 0, W
    best_len = 0
    s = -1
    for x in range(W):
        if dark[x]:
            if s == -1:
                s = x
        else:
            if s != -1:
                if x - s > best_len:
                    best_len = x - s
                    best_s, best_e = s, x
                s = -1
    if s != -1 and W - s > best_len:
        best_s, best_e = s, W
    # Only trim if the dark span is at least 55% of image width
    if best_e - best_s >= W * 0.55:
        return best_s, best_e
    return 0, W


def find_robust_vertical_span(
    row_prof: np.ndarray,
    n_chars: int,
    has_placeholder: bool,
    col_w: int,
    H: int,
    pad: int = 4,
) -> tuple[int, int]:
    """Find [top_y, bot_y] cleanly for both full columns (white-patch safe) and short columns."""
    # Full columns (>= 8 slots) almost always span the full rubbing height; never let a bright
    # white stone patch inflate a peak threshold and chop off normal characters at top/bottom.
    if n_chars >= 8:
        nz = np.where(row_prof > 0.35)[0]
        if len(nz) == 0:
            return 0, H
        top_y = max(0, int(nz[0]) - pad)
        bot_y = min(H, int(nz[-1]) + pad + 1)
        # If top or bottom looks clipped (faint char like 心 / ヽ), relax threshold gently
        if top_y > H * 0.06 or bot_y < H * 0.94:
            nz_soft = np.where(row_prof > 0.12)[0]
            if len(nz_soft) > 0:
                if top_y > H * 0.06 and int(nz_soft[0]) < top_y:
                    top_y = max(0, int(nz_soft[0]) - pad)
                if bot_y < H * 0.94 and int(nz_soft[-1]) > bot_y:
                    bot_y = min(H, int(nz_soft[-1]) + pad + 1)
        return top_y, bot_y

    # Short columns (1..7 chars): cap per-row ink so white patches can't distort thresholds,
    # filter out tiny dust specks / scratches, and stop before large trailing empty gaps.
    cap = max(8.0, col_w * 0.15)
    capped = np.minimum(row_prof, cap)
    sm = cv2.GaussianBlur(capped.reshape(-1, 1), (1, 13), 0).ravel()
    nz_sm = sm[sm > 0.25]
    if len(nz_sm) == 0:
        return 0, H
    ref_peak = float(np.percentile(nz_sm, 90))
    thr = max(1.0, ref_peak * 0.14)
    active = sm > thr

    bands: list[tuple[int, int, float]] = []
    s = -1
    for y in range(H):
        if active[y]:
            if s == -1:
                s = y
        else:
            if s != -1:
                bands.append((s, y, float(capped[s:y].sum())))
                s = -1
    if s != -1:
        bands.append((s, H, float(capped[s:H].sum())))

    if not bands:
        nz = np.where(row_prof > 0.35)[0]
        if len(nz) == 0:
            return 0, H
        return max(0, int(nz[0]) - pad), min(H, int(nz[-1]) + pad + 1)

    max_band_ink = max(b[2] for b in bands)
    min_h = 14
    min_ink = max(12.0, max_band_ink * 0.06)
    real_bands = [b for b in bands if (b[1] - b[0]) >= min_h and b[2] >= min_ink]
    if not real_bands:
        real_bands = [max(bands, key=lambda b: b[2])]

    # Walk top-down and stop at any large empty gap or once span exceeds expected short-column height
    kept = [real_bands[0]]
    min_expected_span = n_chars * (H * 0.068)
    max_expected_span = n_chars * (H * 0.145) if not has_placeholder else H
    max_gap = H * (0.16 if has_placeholder else 0.085)
    for b in real_bands[1:]:
        gap = b[0] - kept[-1][1]
        cur_span = kept[-1][1] - kept[0][0]
        next_span = b[1] - kept[0][0]
        if (gap > max_gap and cur_span >= min_expected_span) or next_span > max_expected_span:
            break
        kept.append(b)

    top_y = max(0, kept[0][0] - pad)
    bot_y = min(H, kept[-1][1] + pad)

    # Tighten to exact non-zero ink within [top_y, bot_y]
    sub_nz = np.where(row_prof[top_y:bot_y] > 0.35)[0]
    if len(sub_nz) > 0:
        t0 = max(0, top_y + int(sub_nz[0]) - pad)
        t1 = min(H, top_y + int(sub_nz[-1]) + pad + 1)
        return t0, t1
    return top_y, bot_y


def segment_rubbing_column_dp(
    col_ink: np.ndarray,
    chars: list[tuple[str | None, str]],
    x_offset: int,
    pad: int = 4,
    cut_w: float = 5.0,
    h_w: float = 1.2,
) -> list[dict]:
    """Partition a column into len(chars) boxes, allowing empty_pen=0 on None ('_') slots."""
    H, W = col_ink.shape
    n_chars = len(chars)
    has_placeholder = any(ch is None for ch, _ in chars)
    row_prof = col_ink.sum(axis=1)

    top_y, bot_y = find_robust_vertical_span(row_prof, n_chars, has_placeholder, W, H, pad=pad)
    span = max(1, bot_y - top_y)

    if n_chars == 1:
        sub = col_ink[top_y:bot_y, :]
        xs = np.where(sub.sum(axis=0) > 0.1)[0]
        bx0 = max(0, int(xs[0]) - pad) if len(xs) else 0
        bx1 = min(W, int(xs[-1]) + pad + 1) if len(xs) else W
        return [
            {
                "bbox": [x_offset + bx0, top_y, max(16, bx1 - bx0), max(16, bot_y - top_y)],
                "ink_ratio": round(float((sub > 0).mean()), 4),
            }
        ]

    avg_h = span / n_chars
    step = max(2, span // 450)
    ys = list(range(top_y, bot_y + 1, step))
    if ys[-1] != bot_y:
        ys.append(bot_y)
    M = len(ys)

    # Cap row_prof when computing cut_cost & min_seg_ink so white patches don't swamp normal ink
    cap = max(8.0, W * 0.18)
    capped_prof = np.minimum(row_prof, cap)
    sm = cv2.GaussianBlur(capped_prof.reshape(-1, 1), (1, 7), 0).ravel()
    max_p = float(sm.max()) + 1e-6
    cut_cost = np.array([float(sm[min(y, H - 1)]) / max_p for y in ys], dtype=np.float64)

    cum_ink = np.zeros(H + 1, dtype=np.float64)
    cum_ink[1:] = np.cumsum(capped_prof)
    total_ink = float(cum_ink[bot_y] - cum_ink[top_y])
    non_empty_cnt = max(1, sum(1 for ch, _ in chars if ch is not None))
    min_seg_ink = max(1.5, (total_ink / non_empty_cnt) * 0.08)

    INF = 1e18
    dp = np.full((n_chars + 1, M), INF, dtype=np.float64)
    prev = np.full((n_chars + 1, M), -1, dtype=np.int32)
    dp[0, 0] = 0.0

    for k in range(1, n_chars + 1):
        is_placeholder = chars[k - 1][0] is None
        min_h = max(14.0, avg_h * 0.25)
        max_h = avg_h * (1.65 if is_placeholder else 1.85)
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
                empty_pen = 0.0 if is_placeholder else (1000.0 if seg_ink < min_seg_ink else 0.0)
                h_pen = ((h - avg_h) / avg_h) ** 2 * h_w
                c = dp[k - 1, i] + h_pen + empty_pen + (cut_cost[j] * cut_w if k < n_chars else 0.0)
                if c < best_v:
                    best_v = c
                    best_i = i
            dp[k, j] = best_v
            prev[k, j] = best_i

    splits = [bot_y]
    cur = M - 1
    if prev[n_chars, cur] == -1:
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
        rys = np.where(sub.sum(axis=1) > 0.08)[0]
        rxs = np.where(sub.sum(axis=0) > 0.08)[0]
        if len(rys) > 0 and len(rxs) > 0:
            ty0 = max(y0, y0 + int(rys[0]) - pad)
            ty1 = min(y1, y0 + int(rys[-1]) + pad + 1)
            tx0 = max(0, int(rxs[0]) - pad)
            tx1 = min(W, int(rxs[-1]) + pad + 1)
        else:
            ty0, ty1, tx0, tx1 = y0, y1, 0, W
        bw = max(16, tx1 - tx0)
        bh = max(16, ty1 - ty0)
        ink_ratio = float((col_ink[ty0:ty1, tx0:tx1] > 0).mean()) if (ty1 > ty0 and tx1 > tx0) else 0.0
        boxes.append(
            {
                "bbox": [x_offset + tx0, ty0, bw, bh],
                "ink_ratio": round(ink_ratio, 4),
            }
        )
    return boxes


def load_font(size: int = 22):
    for p in ["/System/Library/Fonts/PingFang.ttc", "/System/Library/Fonts/STHeiti Medium.ttc"]:
        if Path(p).exists():
            try:
                return ImageFont.truetype(p, size=size)
            except OSError:
                pass
    return ImageFont.load_default()


def main() -> None:
    parser = argparse.ArgumentParser(description="DP segmentation for dark rubbing half-pages")
    parser.add_argument("pages_dir", type=Path)
    parser.add_argument("anchored_txt", type=Path)
    parser.add_argument("boxes_out_json", type=Path)
    parser.add_argument("--thresh", type=float, default=35.0)
    parser.add_argument("--cut-weight", type=float, default=5.0)
    parser.add_argument("--h-weight", type=float, default=1.2)
    parser.add_argument("--debug-dir", type=Path, default=None)
    args = parser.parse_args()

    pages_spec = parse_anchored_text(args.anchored_txt.read_text(encoding="utf-8"), "xing", False)
    if args.debug_dir:
        args.debug_dir.mkdir(parents=True, exist_ok=True)
    font = load_font(22)

    all_slots = []
    page_sizes = {}
    for pno in sorted(pages_spec.keys()):
        pinfo = pages_spec[pno]
        assert pinfo["mode"] == "col", f"Page {pno} must use @col anchors"
        img_path = args.pages_dir / f"p{pno:03d}.jpg"
        if not img_path.exists():
            raise FileNotFoundError(f"Missing page image: {img_path}")
        pil_img = Image.open(img_path).convert("RGB")
        img_rgb = np.array(pil_img)
        W, H = pil_img.size
        page_sizes[str(pno)] = [W, H]

        # Trim bright paper margins on left/right before dividing columns
        rx0, rx1 = detect_dark_rubbing_xbounds(img_rgb)
        rW = rx1 - rx0

        ink = compute_rubbing_ink_mask(img_rgb, thresh=args.thresh)
        col_nums = sorted(pinfo["cols"].keys())
        n_cols = len(col_nums)
        col_prof = ink.sum(axis=0)
        col_prof = cv2.GaussianBlur(col_prof.reshape(1, -1), (21, 1), 0).ravel()
        cuts = [rx0]
        for ci in range(1, n_cols):
            center = rx0 + int(round(rW * ci / n_cols))
            rad = max(8, int(round(rW / n_cols * 0.08)))
            lo = max(cuts[-1] + 20, center - rad)
            hi = min(rx1 - 20, center + rad)
            cuts.append(lo + int(np.argmin(col_prof[lo:hi])) if lo < hi else center)
        cuts.append(rx1)
        cols_rtl = list(reversed([(cuts[i], cuts[i + 1]) for i in range(n_cols)]))

        dbg = pil_img.copy() if args.debug_dir else None
        draw = ImageDraw.Draw(dbg) if dbg else None

        for cno, (cx0, cx1) in zip(col_nums, cols_rtl):
            chars = pinfo["cols"][cno]
            col_ink = ink[:, cx0:cx1]
            boxes = segment_rubbing_column_dp(
                col_ink,
                chars,
                cx0,
                pad=4,
                cut_w=args.cut_weight,
                h_w=args.h_weight,
            )
            if draw:
                draw.line([(cx0, 0), (cx0, H)], fill=(255, 80, 80), width=1)
                draw.line([(cx1, 0), (cx1, H)], fill=(255, 80, 80), width=1)
            for row_idx, (b, (ch, _)) in enumerate(zip(boxes, chars), 1):
                all_slots.append(
                    {
                        "page": pno,
                        "col": cno,
                        "row": row_idx,
                        "bbox": b["bbox"],
                        "ink_ratio": b["ink_ratio"],
                        "empty": ch is None,
                    }
                )
                if draw:
                    bx, by, bw, bh = b["bbox"]
                    color = (0, 220, 0) if ch else (255, 160, 0)
                    draw.rectangle([bx, by, bx + bw, by + bh], outline=color, width=2)
                    draw.text((bx + 2, by + 2), ch or "_", fill=(255, 60, 60), font=font)
        if dbg and args.debug_dir:
            dbg.save(args.debug_dir / f"debug_p{pno:03d}.jpg", quality=80)

    payload = {
        "page_count": len(pages_spec),
        "page_sizes": page_sizes,
        "slot_count": len(all_slots),
        "slots": all_slots,
    }
    args.boxes_out_json.parent.mkdir(parents=True, exist_ok=True)
    args.boxes_out_json.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Segmented {len(all_slots)} slots across {len(pages_spec)} pages -> {args.boxes_out_json}")


if __name__ == "__main__":
    main()

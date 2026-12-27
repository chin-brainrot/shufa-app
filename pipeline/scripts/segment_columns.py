"""Segment rubbing pages by columns, then find tight character boxes per column.

Much cleaner than fixed global rows for cut-and-mounted albums (剪裱本) like
Xuanmita, where characters within each column have variable vertical spacing
or blank elevation gaps (平抬 / 空格) that don't line up across columns.
"""

import argparse
import json
from pathlib import Path

import cv2
import numpy as np


def compute_ink_mask(gray: np.ndarray, mode: str = "rubbing") -> np.ndarray:
    src = (255 - gray) if mode == "ink" else gray
    otsu_val, _ = cv2.threshold(src, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    thresh = max(85.0, float(otsu_val) * 0.90)
    mask = (src > thresh).astype(np.uint8) * 255
    # Remove tiny dust specks
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, kernel)
    # Remove thin white scan-border artifacts along outer rim
    mask[:, :24] = 0
    mask[:, -24:] = 0
    mask[:20, :] = 0
    mask[-20:, :] = 0
    return mask


def find_valley_cuts(proj: np.ndarray, n_parts: int, search_frac: float = 0.16) -> list[int]:
    length = len(proj)
    k = max(5, (length // (n_parts * 8)) | 1)
    smooth = np.convolve(proj.astype(np.float64), np.ones(k) / k, mode="same")
    cuts = [0]
    for i in range(1, n_parts):
        center = int(round(length * i / n_parts))
        radius = max(4, int(round((length / n_parts) * search_frac)))
        lo = max(cuts[-1] + 10, center - radius)
        hi = min(length - 10, center + radius)
        if lo >= hi:
            cuts.append(center)
        else:
            cuts.append(lo + int(np.argmin(smooth[lo:hi])))
    cuts.append(length)
    return cuts


def merge_column_runs(
    col_mask: np.ndarray,
    expected_rows: int,
    max_chars_hint: int | None = None,
) -> list[tuple[int, int]]:
    """Find vertical (y0, y1) character spans within one column mask.

    1. Build horizontal ink projection inside the column (ignoring thin edge dust).
    2. Extract contiguous inked runs.
    3. Merge tiny/close fragments (e.g. grass radical, detached dots) into their
       nearest character span when their merged height stays <= ~1.25 * char_h.
    4. Split any abnormally tall merged span (> ~1.65 * char_h) at its deepest valley.
    """
    h, w = col_mask.shape
    char_h = h / expected_rows
    # Trim tiny scan-border noise only
    edge_trim = 2
    core = col_mask[:, edge_trim : w - edge_trim] if w > edge_trim * 3 else col_mask
    cw = core.shape[1]
    row_proj = (core > 0).sum(axis=1)
    # Keep even thin horizontal strokes like 一 / 二 / 三
    min_px = max(2, int(cw * 0.015))
    inked = row_proj >= min_px

    # Initial contiguous runs
    runs: list[list[int]] = []
    i = 0
    while i < h:
        if inked[i]:
            j = i
            while j < h and inked[j]:
                j += 1
            # Ignore tiny 1-3px horizontal specks
            if (j - i) >= 4 and row_proj[i:j].sum() >= max(12, int(w * 0.25)):
                runs.append([i, j])
            i = j
        else:
            i += 1

    if not runs:
        return []

    # Iteratively merge adjacent runs separated by a small gap if merged height is reasonable
    merged = True
    while merged and len(runs) > 1:
        merged = False
        best_idx = -1
        best_score = 1e9
        for k in range(len(runs) - 1):
            a0, a1 = runs[k]
            b0, b1 = runs[k + 1]
            gap = b0 - a1
            combined_h = b1 - a0
            ha = a1 - a0
            hb = b1 - b0
            # Must merge if gap is tiny and combined height fits in one char
            # Or if one fragment is very short (like top of 宀 / 艹 / bottom dots of 灬)
            small_frag = (ha < char_h * 0.30) or (hb < char_h * 0.30)
            if (gap <= char_h * 0.20 and combined_h <= char_h * 1.12) or (
                small_frag and gap <= char_h * 0.30 and combined_h <= char_h * 1.18
            ):
                score = gap - (0 if small_frag else -char_h * 0.05)
                if score < best_score:
                    best_score = score
                    best_idx = k
        if best_idx >= 0:
            runs[best_idx] = [runs[best_idx][0], runs[best_idx + 1][1]]
            runs.pop(best_idx + 1)
            merged = True

    # Filter remaining tiny noise runs (too small & low ink to be a character)
    cleaned: list[tuple[int, int]] = []
    for y0, y1 in runs:
        rh = y1 - y0
        ink = row_proj[y0:y1].sum()
        # Keep short wide characters like 一/二/三 only if they have solid ink
        if rh < char_h * 0.10 and ink < w * 1.5:
            continue
        cleaned.append((y0, y1))

    # Split abnormally tall runs (two touching characters) at deepest internal valley
    final_runs: list[tuple[int, int]] = []
    for y0, y1 in cleaned:
        rh = y1 - y0
        if rh > char_h * 1.58:
            # Number of chars estimated inside this tall run
            n_sub = max(2, int(round(rh / char_h)))
            sub_proj = row_proj[y0:y1].astype(np.float64)
            k = max(5, (len(sub_proj) // (n_sub * 10)) | 1)
            smooth = np.convolve(sub_proj, np.ones(k) / k, mode="same")
            prev = 0
            for s in range(1, n_sub):
                c = int(round(rh * s / n_sub))
                rad = max(8, int(round(char_h * 0.28)))
                lo = max(prev + int(char_h * 0.35), c - rad)
                hi = min(rh - int(char_h * 0.35), c + rad)
                cut = (lo + int(np.argmin(smooth[lo:hi]))) if lo < hi else c
                final_runs.append((y0 + prev, y0 + cut))
                prev = cut
            final_runs.append((y0 + prev, y1))
        else:
            final_runs.append((y0, y1))

    return final_runs


def segment_page_columns(
    img_path: Path,
    page_num: int,
    cols: int,
    rows: int,
    mode: str = "rubbing",
    pad_frac: float = 0.08,
) -> tuple[list[dict], tuple[int, int]]:
    gray = cv2.imread(str(img_path), cv2.IMREAD_GRAYSCALE)
    if gray is None:
        raise FileNotFoundError(f"Cannot read {img_path}")
    h, w = gray.shape

    mask = compute_ink_mask(gray, mode=mode)
    col_proj = (mask > 0).sum(axis=0)
    col_cuts = find_valley_cuts(col_proj, cols, search_frac=0.14)

    slots: list[dict] = []
    # Right-to-left column reading order
    for c_order, c_idx in enumerate(range(cols - 1, -1, -1)):
        cx0 = col_cuts[c_idx]
        cx1 = col_cuts[c_idx + 1]
        col_mask = mask[:, cx0:cx1]
        cw = cx1 - cx0

        y_runs = merge_column_runs(col_mask, expected_rows=rows)
        for r_idx, (ry0, ry1) in enumerate(y_runs, start=1):
            # Tighten horizontally within column (trimming extreme edge dust)
            sub = col_mask[ry0:ry1, :]
            sub_col = (sub > 0).sum(axis=0)
            xs = np.where(sub_col >= 4)[0]
            if len(xs):
                lx0 = cx0 + int(xs[0])
                lx1 = cx0 + int(xs[-1]) + 1
            else:
                lx0, lx1 = cx0, cx1

            # Ignore tiny stray scan-dust specks or empty border strips
            if (ry1 - ry0) < (h / rows) * 0.14 and (lx1 - lx0) < cw * 0.18:
                continue
            ink_ratio = float((sub > 0).mean()) if sub.size else 0.0
            if ink_ratio < 0.025 and (lx1 - lx0) < cw * 0.40:
                continue

            # Make box slightly square-ish & nicely padded
            bh = ry1 - ry0
            bw = lx1 - lx0
            side = max(bw, bh)
            cx = (lx0 + lx1) / 2.0
            cy = (ry0 + ry1) / 2.0
            pad = int(round(side * pad_frac))
            half = side / 2.0 + pad

            bx0 = max(0, int(round(cx - half)))
            bx1 = min(w, int(round(cx + half)))
            by0 = max(0, int(round(cy - half)))
            by1 = min(h, int(round(cy + half)))

            slots.append(
                {
                    "page": page_num,
                    "col": c_order + 1,
                    "row": r_idx,
                    "bbox": [bx0, by0, bx1 - bx0, by1 - by0],
                    "ink_ratio": round(ink_ratio, 4),
                    "empty": False,
                }
            )
    return slots, (w, h)


def draw_debug(img_path: Path, slots: list[dict], out_path: Path) -> None:
    img = cv2.imread(str(img_path), cv2.IMREAD_COLOR)
    for i, s in enumerate(slots, start=1):
        x, y, w, h = s["bbox"]
        cv2.rectangle(img, (x, y), (x + w, y + h), (0, 220, 0), 2)
        cv2.putText(
            img,
            f"c{s['col']}r{s['row']}",
            (x + 6, y + 26),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.7,
            (0, 220, 0),
            2,
        )
    out_path.parent.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(out_path), img)


def main() -> None:
    parser = argparse.ArgumentParser(description="Per-column character segmentation")
    parser.add_argument("pages_dir", type=Path)
    parser.add_argument("out_json", type=Path)
    parser.add_argument("--cols", type=int, default=6)
    parser.add_argument("--rows", type=int, default=6)
    parser.add_argument("--mode", choices=["rubbing", "ink"], default="rubbing")
    parser.add_argument("--pad-frac", type=float, default=0.08)
    parser.add_argument("--debug-dir", type=Path, default=None)
    args = parser.parse_args()

    images = sorted(args.pages_dir.glob("p*.jpg")) + sorted(args.pages_dir.glob("p*.png"))
    all_slots: list[dict] = []
    page_sizes: dict[str, list[int]] = {}
    for p_idx, img_path in enumerate(images, start=1):
        slots, (w, h) = segment_page_columns(
            img_path,
            page_num=p_idx,
            cols=args.cols,
            rows=args.rows,
            mode=args.mode,
            pad_frac=args.pad_frac,
        )
        page_sizes[str(p_idx)] = [w, h]
        all_slots.extend(slots)
        if args.debug_dir and p_idx in (1, 2, 17, 37):
            draw_debug(img_path, slots, args.debug_dir / f"coldebug_p{p_idx:03d}.png")

    payload = {
        "cols": args.cols,
        "rows": args.rows,
        "page_count": len(images),
        "page_sizes": page_sizes,
        "slots": all_slots,
    }
    args.out_json.parent.mkdir(parents=True, exist_ok=True)
    args.out_json.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Column-segmented {len(images)} pages: {len(all_slots)} characters")


if __name__ == "__main__":
    main()

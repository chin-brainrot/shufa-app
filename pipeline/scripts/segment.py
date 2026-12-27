"""Segment rubbing album pages into character bounding boxes.

Designed for black-ground, white-character rubbing pages arranged in a regular
grid (e.g., Jiuchenggong: 3 columns x 8 rows per half-page, reading right-to-left,
top-to-bottom). Outputs pipeline/work/{workId}/boxes.json.
"""

import argparse
import json
from pathlib import Path

import cv2
import numpy as np


def compute_ink_mask(gray: np.ndarray, mode: str = "rubbing") -> np.ndarray:
    """Return a binary mask (0 or 255) where foreground strokes are 255."""
    h, w = gray.shape
    if mode == "ink":
        # White paper, black ink -> invert
        src = 255 - gray
    else:
        src = gray

    # Trim any tiny white-paper border artifact from the crop edges by ignoring
    # pixels near the border during threshold estimation.
    pad_x, pad_y = max(1, int(w * 0.04)), max(1, int(h * 0.03))
    inner = src[pad_y : h - pad_y, pad_x : w - pad_x]

    # Combine global Otsu threshold with a safe floor to handle faint noise
    otsu_val, _ = cv2.threshold(inner, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    thresh = max(85.0, float(otsu_val) * 0.92)
    mask = (src > thresh).astype(np.uint8) * 255

    # Remove tiny specks (1-2 px)
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, kernel)
    return mask


def trim_outer_paper_border(gray: np.ndarray, mode: str = "rubbing") -> tuple[int, int, int, int]:
    """Find the inner rubbing rectangle excluding thin white album-paper edges."""
    h, w = gray.shape
    if mode == "ink":
        return (0, 0, w, h)

    # Row/col medians: rubbing background is dark (< 110), paper edge is bright (> 150)
    col_med = np.median(gray, axis=0)
    row_med = np.median(gray, axis=1)

    dark_cols = np.where(col_med < 130)[0]
    dark_rows = np.where(row_med < 130)[0]

    x0 = int(dark_cols[0]) if len(dark_cols) else 0
    x1 = int(dark_cols[-1]) + 1 if len(dark_cols) else w
    y0 = int(dark_rows[0]) if len(dark_rows) else 0
    y1 = int(dark_rows[-1]) + 1 if len(dark_rows) else h
    return (x0, y0, x1, y1)


def find_valley_cuts(
    proj: np.ndarray, n_parts: int, search_frac: float = 0.16
) -> list[int]:
    """Split a 1D projection profile into n_parts at local minima near equal steps."""
    length = len(proj)
    # Smooth lightly to avoid splitting inside a single stroke gap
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
            best = lo + int(np.argmin(smooth[lo:hi]))
            cuts.append(best)
    cuts.append(length)
    return cuts


def segment_page(
    img_path: Path,
    page_num: int,
    cols: int,
    rows: int,
    mode: str = "rubbing",
    empty_thresh: float = 0.015,
    pad_frac: float = 0.04,
) -> tuple[list[dict], tuple[int, int]]:
    """Segment one rubbing page into grid slots (right-to-left, top-to-bottom)."""
    gray = cv2.imread(str(img_path), cv2.IMREAD_GRAYSCALE)
    if gray is None:
        raise FileNotFoundError(f"Cannot read {img_path}")
    h, w = gray.shape

    x0, y0, x1, y1 = trim_outer_paper_border(gray, mode=mode)
    inner_gray = gray[y0:y1, x0:x1]
    ih, iw = inner_gray.shape

    mask = compute_ink_mask(inner_gray, mode=mode)

    # Cap large bright stone-damage patches when computing projection profiles
    col_proj = (mask > 0).sum(axis=0)
    col_cuts = find_valley_cuts(col_proj, cols, search_frac=0.14)

    # Horizontal projection across the whole rubbing block keeps rows aligned
    # across all columns (important when a column has blank cells).
    row_proj = (mask > 0).sum(axis=1)
    row_cuts = find_valley_cuts(row_proj, rows, search_frac=0.14)

    slots: list[dict] = []
    # Traditional vertical reading order: right column to left column
    for c_order, c_idx in enumerate(range(cols - 1, -1, -1)):
        cx0 = col_cuts[c_idx]
        cx1 = col_cuts[c_idx + 1]
        for r_idx in range(rows):
            ry0 = row_cuts[r_idx]
            ry1 = row_cuts[r_idx + 1]

            cell_mask = mask[ry0:ry1, cx0:cx1]
            ch, cw = cell_mask.shape

            # Measure ink density in the central 80% to ignore edge spillover
            mx, my = max(1, int(cw * 0.10)), max(1, int(ch * 0.10))
            core = cell_mask[my : ch - my, mx : cw - mx]
            ink_ratio = float((core > 0).mean()) if core.size else 0.0

            # Square-ish slightly padded box around the full grid cell
            px = int(round(cw * pad_frac))
            py = int(round(ch * pad_frac))
            bx0 = max(0, x0 + cx0 - px)
            by0 = max(0, y0 + ry0 - py)
            bx1 = min(w, x0 + cx1 + px)
            by1 = min(h, y0 + ry1 + py)

            slots.append(
                {
                    "page": page_num,
                    "col": c_order + 1,
                    "row": r_idx + 1,
                    "bbox": [int(bx0), int(by0), int(bx1 - bx0), int(by1 - by0)],
                    "ink_ratio": round(ink_ratio, 4),
                    "empty": bool(ink_ratio < empty_thresh),
                }
            )

    return slots, (w, h)


def draw_debug(img_path: Path, slots: list[dict], out_path: Path) -> None:
    """Save a debug image showing detected grid boxes."""
    img = cv2.imread(str(img_path), cv2.IMREAD_COLOR)
    for i, s in enumerate(slots, start=1):
        x, y, w, h = s["bbox"]
        color = (0, 0, 255) if s["empty"] else (0, 220, 0)
        cv2.rectangle(img, (x, y), (x + w, y + h), color, 2)
        cv2.putText(
            img,
            f"c{s['col']}r{s['row']}",
            (x + 6, y + 26),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.7,
            color,
            2,
        )
    out_path.parent.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(out_path), img)


def main() -> None:
    parser = argparse.ArgumentParser(description="Segment rubbing pages into boxes.json")
    parser.add_argument("pages_dir", type=Path, help="Directory with p001.jpg ...")
    parser.add_argument("out_json", type=Path, help="Output boxes.json path")
    parser.add_argument("--cols", type=int, default=3)
    parser.add_argument("--rows", type=int, default=8)
    parser.add_argument("--mode", choices=["rubbing", "ink"], default="rubbing")
    parser.add_argument("--empty-thresh", type=float, default=0.015)
    parser.add_argument("--debug-dir", type=Path, default=None)
    args = parser.parse_args()

    images = sorted(args.pages_dir.glob("p*.jpg")) + sorted(args.pages_dir.glob("p*.png"))
    if not images:
        raise SystemExit(f"No page images found in {args.pages_dir}")

    all_slots: list[dict] = []
    page_sizes: dict[str, list[int]] = {}
    for p_idx, img_path in enumerate(images, start=1):
        slots, (w, h) = segment_page(
            img_path,
            page_num=p_idx,
            cols=args.cols,
            rows=args.rows,
            mode=args.mode,
            empty_thresh=args.empty_thresh,
        )
        page_sizes[str(p_idx)] = [w, h]
        all_slots.extend(slots)
        if args.debug_dir and p_idx in (1, 2, 8, 22, 47, 48):
            draw_debug(img_path, slots, args.debug_dir / f"debug_p{p_idx:03d}.png")

    non_empty = sum(1 for s in all_slots if not s["empty"])
    empty = len(all_slots) - non_empty

    payload = {
        "cols": args.cols,
        "rows": args.rows,
        "page_count": len(images),
        "page_sizes": page_sizes,
        "slots": all_slots,
    }
    args.out_json.parent.mkdir(parents=True, exist_ok=True)
    args.out_json.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Segmented {len(images)} pages: {len(all_slots)} total slots ({non_empty} non-empty, {empty} empty)")


if __name__ == "__main__":
    main()

"""DP column & glyph segmenter for white-on-black dark rubbing half-pages.

Each page image is expected to contain `len(cols)` vertical columns arranged
right-to-left, and `anchored_txt` specifies the exact character sequence for
each column. Red collector seals are suppressed automatically so they do not
corrupt the column/character projections.
"""

import argparse
import json
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

from align_anchored import parse_anchored_text
from segment_scroll import detect_columns_rtl, segment_column_dp


def compute_rubbing_ink_mask(img_rgb: np.ndarray, thresh: float = 35.0, seal_diff: int = 24) -> np.ndarray:
    """Return float32 mask [0..1] for white strokes on dark rubbing background."""
    r = img_rgb[:, :, 0].astype(np.float32)
    g = img_rgb[:, :, 1].astype(np.float32)
    b = img_rgb[:, :, 2].astype(np.float32)
    gray = 0.299 * r + 0.587 * g + 0.114 * b

    # Estimate local dark rubbing background via large Gaussian blur / median percentile
    bg = cv2.GaussianBlur(gray, (0, 0), sigmaX=45, sigmaY=45)
    # Subtract slightly lower baseline so large white patches don't erase themselves
    base = np.minimum(bg, float(np.percentile(gray, 55)) + 15.0)
    bright = np.clip(gray - base, 0, 255)

    # Suppress red collector seals
    is_red = ((r - g) > seal_diff) & ((r - b) > seal_diff)
    if is_red.any():
        k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7))
        is_red = cv2.dilate(is_red.astype(np.uint8), k).astype(bool)
    bright[is_red] = 0.0

    # Zero out outer 8px border
    bright[:8, :] = 0.0
    bright[-8:, :] = 0.0
    bright[:, :8] = 0.0
    bright[:, -8:] = 0.0

    # Keep clear white strokes
    mask = np.where(bright >= thresh, bright / 255.0, 0.0).astype(np.float32)
    return mask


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
        W, H = pil_img.size
        page_sizes[str(pno)] = [W, H]

        ink = compute_rubbing_ink_mask(np.array(pil_img), thresh=args.thresh)
        col_nums = sorted(pinfo["cols"].keys())
        n_cols = len(col_nums)
        col_prof = ink.sum(axis=0)
        col_prof = cv2.GaussianBlur(col_prof.reshape(1, -1), (21, 1), 0).ravel()
        cuts = [0]
        for ci in range(1, n_cols):
            center = int(round(W * ci / n_cols))
            rad = max(8, int(round(W / n_cols * 0.08)))
            lo = max(cuts[-1] + 20, center - rad)
            hi = min(W - 20, center + rad)
            cuts.append(lo + int(np.argmin(col_prof[lo:hi])) if lo < hi else center)
        cuts.append(W)
        cols_rtl = list(reversed([(cuts[i], cuts[i + 1]) for i in range(n_cols)]))

        dbg = pil_img.copy() if args.debug_dir and pno in (1, 2, 10, 23, 36, 40, 48, 50) else None
        draw = ImageDraw.Draw(dbg) if dbg else None

        for cno, (cx0, cx1) in zip(col_nums, cols_rtl):
            chars = pinfo["cols"][cno]
            col_ink = ink[:, cx0:cx1]
            boxes = segment_column_dp(
                col_ink,
                len(chars),
                cx0,
                0,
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
            dbg.save(args.debug_dir / f"debug_p{pno:03d}.jpg", quality=85)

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

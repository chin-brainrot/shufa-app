"""Extract cropped rubbing half-pages from a double-page-spread PDF.

Reads a PDF (like NDL / WUL calligraphy albums where each spread has a right
and left page containing a black rubbing rectangle on a white margin) and saves
each half-page in traditional right-to-left reading order as p001.jpg, p002.jpg, ...
"""

import argparse
import json
from pathlib import Path

import cv2
import numpy as np
import pymupdf


def find_rubbing_bbox(gray: np.ndarray, pad: int = 12) -> tuple[int, int, int, int]:
    """Find the bounding box of the dark rubbing block on a white album page."""
    h, w = gray.shape
    # Avoid the very outer 2% edges where binding shadows or scan edges live
    mx, my = int(w * 0.03), int(h * 0.02)
    inner = gray[my : h - my, mx : w - mx]

    # Rubbing background is dark (< 110); album paper is bright (> 200)
    dark = (inner < 110).astype(np.uint8)

    # Morphological open to remove thin binding lines or stray speckles
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (25, 25))
    opened = cv2.morphologyEx(dark, cv2.MORPH_OPEN, kernel)

    # Find largest connected component (the rubbing rectangle)
    num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(opened, connectivity=8)
    if num_labels <= 1:
        return (0, 0, w, h)

    largest = 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
    x, y, bw, bh, _ = stats[largest]

    x0 = max(0, mx + x - pad)
    y0 = max(0, my + y - pad)
    x1 = min(w, mx + x + bw + pad)
    y1 = min(h, my + y + bh + pad)
    return (int(x0), int(y0), int(x1 - x0), int(y1 - y0))


def extract_spread_image(doc: pymupdf.Document, page_num_1idx: int) -> np.ndarray:
    """Extract the embedded full-res image from a PDF page as grayscale numpy array."""
    page = doc[page_num_1idx - 1]
    imgs = page.get_images(full=True)
    if imgs:
        # Pick the largest embedded image
        best = max(imgs, key=lambda x: x[2] * x[3])
        base = doc.extract_image(best[0])
        arr = np.frombuffer(base["image"], dtype=np.uint8)
        img = cv2.imdecode(arr, cv2.IMREAD_GRAYSCALE)
        if img is not None:
            return img
    # Fallback: render at 2x
    pix = page.get_pixmap(matrix=pymupdf.Matrix(2, 2), colorspace=pymupdf.csGRAY)
    return np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width)


def parse_range_spec(spec: str) -> list[tuple[int, str]]:
    """Parse specs like '6L,7-29,30R' into ordered list of (page_1idx, 'R'|'L')."""
    result: list[tuple[int, str]] = []
    for part in spec.split(","):
        part = part.strip()
        if not part:
            continue
        if "-" in part:
            a_str, b_str = part.split("-", 1)
            for p in range(int(a_str), int(b_str) + 1):
                result.append((p, "R"))
                result.append((p, "L"))
        elif part.endswith(("R", "L")):
            result.append((int(part[:-1]), part[-1]))
        else:
            p = int(part)
            result.append((p, "R"))
            result.append((p, "L"))
    return result


def main() -> None:
    parser = argparse.ArgumentParser(description="Extract rubbing half-pages from PDF")
    parser.add_argument("pdf", type=Path, help="Input PDF file")
    parser.add_argument("out_dir", type=Path, help="Output directory for p001.jpg ...")
    parser.add_argument(
        "--pages",
        required=True,
        help="Reading-order spec, e.g. '6L,7-29,30R'",
    )
    parser.add_argument("--pad", type=int, default=16, help="Padding around rubbing bbox")
    parser.add_argument("--split-x", type=float, default=0.5, help="Horizontal split ratio")
    parser.add_argument("--quality", type=int, default=93, help="JPEG quality")
    args = parser.parse_args()

    args.out_dir.mkdir(parents=True, exist_ok=True)
    doc = pymupdf.open(args.pdf)
    plan = parse_range_spec(args.pages)

    cache_pno = None
    cache_img = None
    meta = []

    for out_idx, (pno, side) in enumerate(plan, start=1):
        if cache_pno != pno:
            cache_img = extract_spread_image(doc, pno)
            cache_pno = pno
        assert cache_img is not None
        h, w = cache_img.shape
        mid = int(w * args.split_x)
        half = cache_img[:, mid:] if side == "R" else cache_img[:, :mid]

        bx, by, bw, bh = find_rubbing_bbox(half, pad=args.pad)
        crop = half[by : by + bh, bx : bx + bw]

        out_path = args.out_dir / f"p{out_idx:03d}.jpg"
        cv2.imwrite(str(out_path), crop, [cv2.IMWRITE_JPEG_QUALITY, args.quality])
        meta.append(
            {
                "n": out_idx,
                "pdf_page": pno,
                "side": side,
                "w": int(crop.shape[1]),
                "h": int(crop.shape[0]),
            }
        )

    meta_path = args.out_dir / "pages_meta.json"
    meta_path.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Extracted {len(meta)} half-pages to {args.out_dir}")
    ws = [m["w"] for m in meta]
    hs = [m["h"] for m in meta]
    print(f"Width range: {min(ws)}-{max(ws)}, Height range: {min(hs)}-{max(hs)}")


if __name__ == "__main__":
    main()

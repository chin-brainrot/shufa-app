"""Re-extract all 124 half-pages of yanta-shengjiaoxu from NDL1139205.pdf by detecting
the actual printed 3x4 outer rectangular grid frame on every half-page, and update
boxes.json + aligned.json bboxes cleanly (no text/alignment changes)."""

import json
from pathlib import Path

import cv2
import numpy as np
import pymupdf
from PIL import Image

ROOT = Path("/Users/fai/Desktop/antigravity/01_程式專案/shufa-app/pipeline")
PDF_PATH = ROOT / "raw/yanta-shengjiaoxu/NDL1139205.pdf"
PAGES_DIR = ROOT / "raw/yanta-shengjiaoxu/pages"
WORK_DIR = ROOT / "work/yanta-shengjiaoxu"


def detect_grid_frame(half_rgb: np.ndarray, half: str) -> tuple[int, int, int, int]:
    """Detect the outer 3x4 printed rectangular frame (x0, y0, x1, y1) on a half-page.

    Uses all 4 vertical grid lines (0, 1/3, 2/3, 1) and all 5 horizontal grid lines
    (0, 1/4, 2/4, 3/4, 1) within tight physical bounds so it never snaps to the paper edge.
    """
    gray = cv2.cvtColor(half_rgb, cv2.COLOR_RGB2GRAY)
    H, W = gray.shape

    # Thin printed grid lines are darker than local paper background (ignore dark outer paper margin!)
    bg = cv2.GaussianBlur(gray, (21, 21), 0)
    diff = np.clip(bg.astype(np.int16) - gray.astype(np.int16), 0, 255).astype(np.uint8)
    # Exclude pure white outer scanner background (> 245) and very dark book edge shadow (< 90)
    paper_ok = (gray > 95) & (gray < 245)
    line_mask = ((diff > 14) & paper_ok).astype(np.uint8)

    # Vertical line score: tall vertical opening
    vk = cv2.getStructuringElement(cv2.MORPH_RECT, (1, max(50, H // 12)))
    vlines = cv2.morphologyEx(line_mask, cv2.MORPH_OPEN, vk)
    v_prof = vlines[int(H * 0.16) : int(H * 0.84), :].mean(axis=0)

    # Horizontal line score: wide horizontal opening
    hk = cv2.getStructuringElement(cv2.MORPH_RECT, (max(50, W // 8), 1))
    hlines = cv2.morphologyEx(line_mask, cv2.MORPH_OPEN, hk)
    h_prof = hlines[:, int(W * 0.14) : int(W * 0.86)].mean(axis=1)

    # Physical bounds of the 3x4 printed frame inside a half-page (~1030 x 1644 at 60 DPI)
    # Frame width is consistently ~740-775 px (~71%-76% of half-page width)
    # Left half: frame sits near the right (spine), x0 in [0.16*W, 0.28*W]
    # Right half: frame sits near the left (spine), x0 in [0.02*W, 0.14*W]
    if half == "left":
        x0_lo, x0_hi = int(W * 0.14), int(W * 0.28)
    else:
        x0_lo, x0_hi = int(W * 0.02), int(W * 0.16)

    fw_lo, fw_hi = int(W * 0.70), int(W * 0.78)
    exp_fw = int(W * 0.74)

    best_x = ((x0_lo + x0_hi) // 2, (x0_lo + x0_hi) // 2 + exp_fw)
    best_x_score = -1.0
    for x0 in range(x0_lo, x0_hi + 1, 2):
        s0 = float(v_prof[max(0, x0 - 3) : min(W, x0 + 4)].max())
        for fw in range(fw_lo, fw_hi + 1, 2):
            x1 = x0 + fw
            if x1 >= W - 8:
                break
            s1 = float(v_prof[max(0, x1 - 3) : min(W, x1 + 4)].max())
            xi1 = x0 + fw // 3
            xi2 = x0 + (2 * fw) // 3
            si1 = float(v_prof[max(0, xi1 - 5) : min(W, xi1 + 6)].max())
            si2 = float(v_prof[max(0, xi2 - 5) : min(W, xi2 + 6)].max())
            # Require strong response across all 4 vertical grid lines
            sc = s0 + s1 + si1 + si2 - abs(fw - exp_fw) / exp_fw * 0.15
            if sc > best_x_score:
                best_x_score = sc
                best_x = (x0, x1)

    y0_lo, y0_hi = int(H * 0.12), int(H * 0.20)
    fh_lo, fh_hi = int(H * 0.70), int(H * 0.78)
    exp_fh = int(H * 0.74)
    best_y = (int(H * 0.15), int(H * 0.15) + exp_fh)
    best_y_score = -1.0
    for y0 in range(y0_lo, y0_hi + 1, 2):
        s0 = float(h_prof[max(0, y0 - 3) : min(H, y0 + 4)].max())
        for fh in range(fh_lo, fh_hi + 1, 2):
            y1 = y0 + fh
            if y1 >= H - 8:
                break
            s1 = float(h_prof[max(0, y1 - 3) : min(H, y1 + 4)].max())
            yi1 = y0 + fh // 4
            yi2 = y0 + fh // 2
            yi3 = y0 + (3 * fh) // 4
            si = (
                float(h_prof[max(0, yi1 - 5) : min(H, yi1 + 6)].max())
                + float(h_prof[max(0, yi2 - 5) : min(H, yi2 + 6)].max())
                + float(h_prof[max(0, yi3 - 5) : min(H, yi3 + 6)].max())
            )
            sc = s0 + s1 + si * 0.8 - abs(fh - exp_fh) / exp_fh * 0.15
            if sc > best_y_score:
                best_y_score = sc
                best_y = (y0, y1)

    return best_x[0], best_y[0], best_x[1], best_y[1]


def main() -> None:
    doc = pymupdf.open(PDF_PATH)
    # Build mapping: page_no (1..124) -> (pdf_idx_0based, half 'left'|'right')
    mapping = [(1, 2, "left")]
    pno = 2
    for pdf_idx in range(3, 64):  # PDF pages 4..64
        mapping.append((pno, pdf_idx, "right"))
        pno += 1
        mapping.append((pno, pdf_idx, "left"))
        pno += 1
    mapping.append((124, 64, "right"))
    assert len(mapping) == 124

    page_sizes: dict[str, list[int]] = {}
    cell_bboxes: dict[tuple[int, int, int], list[int]] = {}

    spread_cache: dict[int, Image.Image] = {}

    def get_spread(pdf_idx: int) -> Image.Image:
        if pdf_idx not in spread_cache:
            spread_cache.clear()
            pix = doc[pdf_idx].get_pixmap(dpi=60)
            spread_cache[pdf_idx] = Image.frombytes("RGB", [pix.width, pix.height], pix.samples)
        return spread_cache[pdf_idx]

    for pno, pdf_idx, half in mapping:
        spread = get_spread(pdf_idx)
        SW, SH = spread.size
        # Find dark book spine near center
        sp_gray = np.array(spread.convert("L"))
        c_lo, c_hi = int(SW * 0.45), int(SW * 0.55)
        spine_x = c_lo + int(np.argmin(sp_gray[int(SH * 0.1) : int(SH * 0.9), c_lo:c_hi].mean(axis=0)))

        if half == "left":
            half_img = spread.crop((0, 0, spine_x, SH))
        else:
            half_img = spread.crop((spine_x, 0, SW, SH))

        x0, y0, x1, y1 = detect_grid_frame(np.array(half_img), half)
        # Crop with small 6px outer margin around the printed frame
        pad = 6
        cx0 = max(0, x0 - pad)
        cy0 = max(0, y0 - pad)
        cx1 = min(half_img.width, x1 + pad)
        cy1 = min(half_img.height, y1 + pad)
        crop = half_img.crop((cx0, cy0, cx1, cy1))
        crop.save(PAGES_DIR / f"p{pno:03d}.jpg", quality=90)
        page_sizes[str(pno)] = [crop.width, crop.height]

        # Frame coordinates inside the cropped page image
        fx0, fy0 = x0 - cx0, y0 - cy0
        fx1, fy1 = x1 - cx0, y1 - cy0
        fw, fh = fx1 - fx0, fy1 - fy0

        # 3 columns right-to-left (col 1 = rightmost, col 3 = leftmost), 4 rows top-to-bottom
        inset = 5  # inset slightly inside the thin printed grid lines
        for col in range(1, 4):
            c_idx_ltr = 3 - col  # col 1 -> 2, col 2 -> 1, col 3 -> 0
            bx0 = int(round(fx0 + c_idx_ltr * fw / 3.0)) + inset
            bx1 = int(round(fx0 + (c_idx_ltr + 1) * fw / 3.0)) - inset
            for row in range(1, 5):
                by0 = int(round(fy0 + (row - 1) * fh / 4.0)) + inset
                by1 = int(round(fy0 + row * fh / 4.0)) - inset
                cell_bboxes[(pno, col, row)] = [bx0, by0, max(10, bx1 - bx0), max(10, by1 - by0)]

    # Update boxes.json
    boxes_path = WORK_DIR / "boxes.json"
    boxes = json.loads(boxes_path.read_text(encoding="utf-8"))
    boxes["page_sizes"] = page_sizes
    for s in boxes["slots"]:
        key = (s["page"], s["col"], s["row"])
        if key in cell_bboxes:
            s["bbox"] = cell_bboxes[key]
    boxes_path.write_text(json.dumps(boxes, ensure_ascii=False, indent=2), encoding="utf-8")

    # Update aligned.json (preserving exact seq, char, script, page, col, row!)
    aligned_path = WORK_DIR / "aligned.json"
    aligned = json.loads(aligned_path.read_text(encoding="utf-8"))
    aligned["page_sizes"] = page_sizes
    for g in aligned["glyphs"]:
        key = (g["page"], g["col"], g["row"])
        if key in cell_bboxes:
            g["bbox"] = cell_bboxes[key]
    aligned_path.write_text(json.dumps(aligned, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Re-extracted 124 grid-aligned half-pages and updated boxes.json & aligned.json ({len(aligned['glyphs'])} glyphs)")


if __name__ == "__main__":
    main()

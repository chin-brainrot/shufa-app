"""Generate contact sheets for visual inspection by the agent.

Each sheet holds up to 80 glyphs (10 columns x 8 rows). Below every glyph crop,
we render its 4-digit sequence number and expected character using a system CJK font.
"""

import argparse
import json
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


CANDIDATE_FONTS = [
    "/System/Library/Fonts/PingFang.ttc",
    "/System/Library/Fonts/STHeiti Medium.ttc",
    "/System/Library/Fonts/STHeiti Light.ttc",
    "/System/Library/Fonts/Hiragino Sans GB.ttc",
    "/Library/Fonts/Arial Unicode.ttf",
]


def load_cjk_font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for path in CANDIDATE_FONTS:
        if Path(path).exists():
            try:
                return ImageFont.truetype(path, size=size)
            except OSError:
                continue
    return ImageFont.load_default()


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate review contact sheets")
    parser.add_argument("aligned_json", type=Path)
    parser.add_argument("pages_dir", type=Path)
    parser.add_argument("out_dir", type=Path)
    parser.add_argument("--per-sheet", type=int, default=80)
    parser.add_argument("--cols", type=int, default=10)
    parser.add_argument("--cell-size", type=int, default=128)
    args = parser.parse_args()

    data = json.loads(args.aligned_json.read_text(encoding="utf-8"))
    glyphs = data["glyphs"]

    args.out_dir.mkdir(parents=True, exist_ok=True)
    for old in args.out_dir.glob("sheet-*.png"):
        old.unlink()

    font_char = load_cjk_font(28)
    font_seq = load_cjk_font(16)

    cs = args.cell_size
    label_h = 44
    cell_w = cs + 10
    cell_h = cs + label_h + 6
    cols = args.cols
    rows = (args.per_sheet + cols - 1) // cols

    page_cache: dict[int, Image.Image] = {}

    def get_page(pno: int) -> Image.Image:
        if pno not in page_cache:
            p = args.pages_dir / f"p{pno:03d}.jpg"
            if not p.exists():
                p = args.pages_dir / f"p{pno:03d}.png"
            page_cache[pno] = Image.open(p).convert("RGB")
        return page_cache[pno]

    sheet_count = 0
    for start in range(0, len(glyphs), args.per_sheet):
        batch = glyphs[start : start + args.per_sheet]
        sheet_count += 1
        actual_rows = (len(batch) + cols - 1) // cols
        canvas = Image.new("RGB", (cols * cell_w + 10, actual_rows * cell_h + 10), (245, 245, 245))
        draw = ImageDraw.Draw(canvas)

        for idx, g in enumerate(batch):
            c = idx % cols
            r = idx // cols
            ox = 5 + c * cell_w
            oy = 5 + r * cell_h

            page_img = get_page(g["page"])
            x, y, w, h = g["bbox"]
            crop = page_img.crop((x, y, x + w, y + h))
            crop.thumbnail((cs, cs))
            paste_x = ox + 5 + (cs - crop.width) // 2
            paste_y = oy + (cs - crop.height) // 2
            canvas.paste(crop, (paste_x, paste_y))

            # Border around crop
            draw.rectangle([ox + 4, oy, ox + cs + 6, oy + cs], outline=(200, 200, 200), width=1)

            # Sequence number + expected character
            seq_txt = f"{g['seq']:04d}"
            draw.text((ox + 6, oy + cs + 6), seq_txt, fill=(100, 100, 100), font=font_seq)
            draw.text((ox + 62, oy + cs + 2), g["char"], fill=(15, 15, 15), font=font_char)

        out_path = args.out_dir / f"sheet-{sheet_count:03d}.png"
        canvas.save(out_path)

    print(f"Generated {sheet_count} contact sheets in {args.out_dir}")


if __name__ == "__main__":
    main()

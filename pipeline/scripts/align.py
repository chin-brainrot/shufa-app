"""Align segmented character slots with cleaned transcription text.txt.

Supports either:
- Plain text (one long string of characters) mapped sequentially onto non-empty slots
- Optionally structured text with `_` / fullwidth-space placeholders for known
  damaged or blank grid slots when `--use-slots` is passed (maps slot-for-slot).

Outputs pipeline/work/{workId}/aligned.json.
"""

import argparse
import json
from pathlib import Path


def parse_text_chars(text: str, keep_placeholders: bool = False) -> list[tuple[str, str]]:
    """Parse text.txt into list of (char, script).

    Lines starting with [kai] / [xing] / [cao] switch the active script tag.
    """
    script = "kai"
    result: list[tuple[str, str]] = []
    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("[") and "]" in line:
            tag, rest = line[1:].split("]", 1)
            script = tag.strip()
            line = rest.strip()
        for ch in line:
            if ch in (" ", "\t", "，", "。", "；", "：", "、", "？", "！", "「", "」", "《", "》"):
                continue
            if ch in ("_", "　", "□"):
                if keep_placeholders:
                    result.append(("", script))
                continue
            result.append((ch, script))
    return result


def main() -> None:
    parser = argparse.ArgumentParser(description="Align boxes.json with text.txt")
    parser.add_argument("boxes_json", type=Path)
    parser.add_argument("text_txt", type=Path)
    parser.add_argument("out_json", type=Path)
    parser.add_argument("--default-script", default="kai")
    parser.add_argument(
        "--use-slots",
        action="store_true",
        help="Map text (including _ placeholders) 1-to-1 with every grid slot",
    )
    args = parser.parse_args()

    boxes = json.loads(args.boxes_json.read_text(encoding="utf-8"))
    slots = boxes["slots"]
    text = args.text_txt.read_text(encoding="utf-8")

    # Determine initial script tag
    chars = parse_text_chars(text, keep_placeholders=args.use_slots)
    if args.default_script != "kai":
        chars = [(c, args.default_script if s == "kai" else s) for c, s in chars]

    aligned: list[dict] = []
    if args.use_slots:
        if len(chars) != len(slots):
            print(f"WARNING: slot count mismatch! slots={len(slots)}, text_entries={len(chars)}")
        n = min(len(chars), len(slots))
        seq = 0
        for i in range(n):
            ch, script = chars[i]
            if not ch:
                continue
            seq += 1
            s = slots[i]
            aligned.append(
                {
                    "seq": seq,
                    "char": ch,
                    "script": script,
                    "page": s["page"],
                    "col": s["col"],
                    "row": s["row"],
                    "bbox": s["bbox"],
                    "ink_ratio": s["ink_ratio"],
                }
            )
    else:
        active = [s for s in slots if not s["empty"]]
        if len(chars) != len(active):
            print(
                f"WARNING: count mismatch! non_empty_slots={len(active)}, text_chars={len(chars)}"
            )
        n = min(len(chars), len(active))
        for seq in range(1, n + 1):
            ch, script = chars[seq - 1]
            s = active[seq - 1]
            aligned.append(
                {
                    "seq": seq,
                    "char": ch,
                    "script": script,
                    "page": s["page"],
                    "col": s["col"],
                    "row": s["row"],
                    "bbox": s["bbox"],
                    "ink_ratio": s["ink_ratio"],
                }
            )

    payload = {
        "page_count": boxes["page_count"],
        "page_sizes": boxes["page_sizes"],
        "glyph_count": len(aligned),
        "glyphs": aligned,
    }
    args.out_json.parent.mkdir(parents=True, exist_ok=True)
    args.out_json.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Aligned {len(aligned)} glyphs -> {args.out_json}")


if __name__ == "__main__":
    main()

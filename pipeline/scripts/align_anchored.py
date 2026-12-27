"""Per-page and per-column anchored alignment for calligraphy copybooks.

Prevents global sequence drift ("one missed glyph shifts the entire book") by
requiring explicit `@page N` (and optionally `@col C`) anchors in the text file.

Supported anchored text format:
    # Comments start with #
    @page 1
    @col 1 [xing]: 永和九年歲在癸丑暮春之
    @col 2 [xing]: 初會于會稽山陰之蘭亭脩

Or page-level anchoring (when columns are not split in text):
    @page 1 [kai]
    天地玄黃宇宙洪荒

Placeholders (`_`, `□`, `　`) skip a slot (e.g., blank/damaged/elevated grid cell).
If any page or column has a slot count mismatch, this script prints an explicit
per-page/per-column diagnostic and exits with code 1 (unless --allow-mismatch).
"""

import argparse
import json
import re
import sys
from pathlib import Path

PUNCT = set(" \t，。；：、？！「」『』《》〈〉（）()·•—…")
PLACEHOLDERS = set("_　□")

PAGE_RE = re.compile(r"^@page\s+(\d+)(?:\s+\[(\w+)\])?\s*$")
COL_RE = re.compile(r"^@col\s+(\d+)(?:\s+\[(\w+)\])?\s*:\s*(.*)$")
SCRIPT_RE = re.compile(r"^\[(\w+)\]\s*(.*)$")


def parse_chars(s: str, keep_placeholders: bool) -> list[str]:
    out: list[str] = []
    for ch in s:
        if ch in PUNCT:
            continue
        if ch in PLACEHOLDERS:
            if keep_placeholders:
                out.append("")
            continue
        out.append(ch)
    return out


def parse_anchored_text(text: str, default_script: str, use_slots: bool) -> dict:
    """Parse anchored text into page -> {mode: 'col'|'page', ...}."""
    pages: dict[int, dict] = {}
    cur_page: int | None = None
    cur_script = default_script

    for lineno, raw in enumerate(text.splitlines(), 1):
        line = raw.strip()
        if not line or line.startswith("#"):
            continue

        m = PAGE_RE.match(line)
        if m:
            cur_page = int(m.group(1))
            if m.group(2):
                cur_script = m.group(2)
            pages.setdefault(cur_page, {"mode": None, "cols": {}, "chars": []})
            continue

        if cur_page is None:
            raise ValueError(f"Line {lineno}: text appeared before any '@page N' header: {line}")

        m = COL_RE.match(line)
        if m:
            col_no = int(m.group(1))
            script = m.group(2) or cur_script
            rest = m.group(3)
            pinfo = pages[cur_page]
            if pinfo["mode"] == "page":
                raise ValueError(f"Line {lineno}: cannot mix @col and page-level text on page {cur_page}")
            pinfo["mode"] = "col"
            has_ph = any(ch in PLACEHOLDERS for ch in rest)
            chars = parse_chars(rest, keep_placeholders=(use_slots or has_ph))
            pinfo["cols"].setdefault(col_no, []).extend((ch, script) for ch in chars)
            continue

        m = SCRIPT_RE.match(line)
        if m:
            cur_script = m.group(1)
            line = m.group(2).strip()
            if not line:
                continue

        pinfo = pages[cur_page]
        if pinfo["mode"] == "col":
            raise ValueError(f"Line {lineno}: unexpected text without @col on page {cur_page}: {line}")
        pinfo["mode"] = "page"
        has_ph = any(ch in PLACEHOLDERS for ch in line)
        chars = parse_chars(line, keep_placeholders=(use_slots or has_ph))
        pinfo["chars"].extend((ch, cur_script) for ch in chars)

    return pages


def main() -> None:
    parser = argparse.ArgumentParser(description="Per-page/per-column anchored alignment")
    parser.add_argument("boxes_json", type=Path)
    parser.add_argument("anchored_txt", type=Path)
    parser.add_argument("out_json", type=Path)
    parser.add_argument("--default-script", default="xing")
    parser.add_argument("--use-slots", action="store_true", help="Include empty slots in 1:1 matching")
    parser.add_argument("--allow-mismatch", action="store_true", help="Do not fail on count mismatch")
    args = parser.parse_args()

    boxes = json.loads(args.boxes_json.read_text(encoding="utf-8"))
    slots = boxes["slots"]
    text = args.anchored_txt.read_text(encoding="utf-8")
    pages = parse_anchored_text(text, args.default_script, args.use_slots)

    # Group slots by page and (page, col)
    slots_by_page: dict[int, list[dict]] = {}
    slots_by_page_col: dict[tuple[int, int], list[dict]] = {}
    for s in slots:
        if not args.use_slots and s.get("empty", False):
            continue
        slots_by_page.setdefault(s["page"], []).append(s)
        slots_by_page_col.setdefault((s["page"], s["col"]), []).append(s)

    aligned: list[dict] = []
    mismatches: list[str] = []
    seq = 0

    for pno in sorted(pages.keys()):
        pinfo = pages[pno]
        if pinfo["mode"] == "col":
            for cno in sorted(pinfo["cols"].keys()):
                expected = pinfo["cols"][cno]
                actual = slots_by_page_col.get((pno, cno), [])
                if len(expected) != len(actual):
                    mismatches.append(
                        f"Page {pno} Col {cno}: expected {len(expected)} slots, got {len(actual)} boxes"
                    )
                n = min(len(expected), len(actual))
                for i in range(n):
                    ch, script = expected[i]
                    if not ch:
                        continue
                    seq += 1
                    s = actual[i]
                    aligned.append(
                        {
                            "seq": seq,
                            "char": ch,
                            "script": script,
                            "page": s["page"],
                            "col": s["col"],
                            "row": s["row"],
                            "bbox": s["bbox"],
                            "ink_ratio": s.get("ink_ratio", 0.0),
                        }
                    )
        else:
            expected = pinfo["chars"]
            actual = slots_by_page.get(pno, [])
            if len(expected) != len(actual):
                mismatches.append(
                    f"Page {pno}: expected {len(expected)} slots, got {len(actual)} boxes"
                )
            n = min(len(expected), len(actual))
            for i in range(n):
                ch, script = expected[i]
                if not ch:
                    continue
                seq += 1
                s = actual[i]
                aligned.append(
                    {
                        "seq": seq,
                        "char": ch,
                        "script": script,
                        "page": s["page"],
                        "col": s["col"],
                        "row": s["row"],
                        "bbox": s["bbox"],
                        "ink_ratio": s.get("ink_ratio", 0.0),
                    }
                )

    if mismatches:
        print("ALIGNMENT MISMATCHES DETECTED:", file=sys.stderr)
        for m in mismatches:
            print(f"  - {m}", file=sys.stderr)
        if not args.allow_mismatch:
            sys.exit(1)

    payload = {
        "page_count": boxes["page_count"],
        "page_sizes": boxes["page_sizes"],
        "glyph_count": len(aligned),
        "glyphs": aligned,
    }
    args.out_json.parent.mkdir(parents=True, exist_ok=True)
    args.out_json.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Anchored-aligned {len(aligned)} glyphs across {len(pages)} page(s) -> {args.out_json}")


if __name__ == "__main__":
    main()

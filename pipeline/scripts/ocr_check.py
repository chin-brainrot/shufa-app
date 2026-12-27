"""Automatic alignment drift detector using macOS Vision OCR.

Crops every glyph in aligned.json (with padding and optional inversion for
white-on-black rubbings), runs native macOS Vision OCR (zh-Hant / zh-Hans),
and checks whether OCR candidates match the expected character (allowing
Traditional/Simplified and stele variant equivalence).

Flags consecutive mismatch runs and low-match pages/columns so alignment drift
is caught automatically BEFORE visual review and export.
"""

import argparse
import json
import subprocess
import tempfile
from pathlib import Path

import opencc
from PIL import Image, ImageOps

from export import EXTRA_VARIANT_GROUPS


def ensure_vision_binary() -> Path:
    script_dir = Path(__file__).resolve().parent
    objc_src = script_dir / "vision_ocr.m"
    bin_path = script_dir.parent / ".venv" / "bin" / "vision_ocr"
    if not bin_path.exists() or objc_src.stat().st_mtime > bin_path.stat().st_mtime:
        print(f"Compiling {objc_src.name} -> {bin_path} ...")
        subprocess.run(
            [
                "clang",
                "-O2",
                "-fobjc-arc",
                "-fmodules-cache-path=/tmp/clang_modcache",
                "-framework", "Foundation",
                "-framework", "Vision",
                "-framework", "AppKit",
                str(objc_src),
                "-o", str(bin_path),
            ],
            check=True,
        )
    return bin_path


def build_equiv_map() -> dict[str, set[str]]:
    t2s = opencc.OpenCC("t2s")
    s2t = opencc.OpenCC("s2t")
    equiv: dict[str, set[str]] = {}
    for group in EXTRA_VARIANT_GROUPS:
        s = set(group)
        for ch in list(s):
            s.add(t2s.convert(ch))
            s.add(s2t.convert(ch))
        for ch in s:
            equiv.setdefault(ch, set()).update(s)
    return equiv


def chars_match(expected: str, candidates: list[str], t2s, s2t, equiv: dict[str, set[str]]) -> bool:
    targets = {expected, t2s.convert(expected), s2t.convert(expected)}
    if expected in equiv:
        targets.update(equiv[expected])
    for cand in candidates:
        for ch in cand:
            if ch in targets:
                return True
            if t2s.convert(ch) in targets or s2t.convert(ch) in targets:
                return True
    return False


def main() -> None:
    parser = argparse.ArgumentParser(description="Detect alignment drift via macOS Vision OCR")
    parser.add_argument("aligned_json", type=Path)
    parser.add_argument("pages_dir", type=Path)
    parser.add_argument("--out-report", type=Path, default=None)
    parser.add_argument("--invert", action="store_true", help="Invert crops (for white-on-black rubbings)")
    parser.add_argument("--max-run", type=int, default=4, help="Alert on >= N consecutive mismatches")
    parser.add_argument("--script-filter", default=None, help="Only check glyphs with this script (e.g. kai)")
    args = parser.parse_args()

    bin_path = ensure_vision_binary()
    data = json.loads(args.aligned_json.read_text(encoding="utf-8"))
    glyphs = data["glyphs"]
    if args.script_filter:
        glyphs = [g for g in glyphs if g["script"] == args.script_filter]

    t2s = opencc.OpenCC("t2s")
    s2t = opencc.OpenCC("s2t")
    equiv = build_equiv_map()

    page_cache: dict[int, Image.Image] = {}

    def get_page(pno: int) -> Image.Image:
        if pno not in page_cache:
            p = args.pages_dir / f"p{pno:03d}.jpg"
            if not p.exists():
                p = args.pages_dir / f"p{pno:03d}.png"
            page_cache[pno] = Image.open(p).convert("RGB")
        return page_cache[pno]

    with tempfile.TemporaryDirectory() as tmpdir:
        tmp = Path(tmpdir)
        manifest = []
        for g in glyphs:
            im = get_page(g["page"])
            x, y, w, h = g["bbox"]
            crop = im.crop((x, y, x + w, y + h))
            if args.invert:
                crop = ImageOps.invert(crop)
            # Normalize yellowed paper / low-contrast rubbing to crisp black-on-white
            crop = ImageOps.autocontrast(crop.convert("L"), cutoff=3).convert("RGB")
            # Pad with white background so Vision OCR recognizes single characters better
            pad = max(32, int(max(w, h) * 0.4))
            bg = (255, 255, 255)
            padded = Image.new("RGB", (w + 2 * pad, h + 2 * pad), bg)
            padded.paste(crop, (pad, pad))
            out_p = tmp / f"{g['seq']:04d}.png"
            padded.save(out_p)
            manifest.append({"seq": g["seq"], "path": str(out_p)})

        manifest_path = tmp / "manifest.json"
        manifest_path.write_text(json.dumps(manifest), encoding="utf-8")

        proc = subprocess.run(
            [str(bin_path), str(manifest_path)],
            capture_output=True,
            text=True,
            check=True,
        )
        ocr_results = {r["seq"]: r["candidates"] for r in json.loads(proc.stdout)}

    total = len(glyphs)
    matched = 0
    per_page: dict[int, list[bool]] = {}
    per_col: dict[tuple[int, int], list[bool]] = {}
    alerts = []
    run: list[dict] = []

    details = []
    for g in glyphs:
        cands = ocr_results.get(g["seq"], [])
        ok = chars_match(g["char"], cands, t2s, s2t, equiv)
        if ok:
            matched += 1
        per_page.setdefault(g["page"], []).append(ok)
        per_col.setdefault((g["page"], g["col"]), []).append(ok)
        details.append(
            {
                "seq": g["seq"],
                "page": g["page"],
                "col": g["col"],
                "char": g["char"],
                "script": g["script"],
                "ocr": cands[:3],
                "match": ok,
            }
        )
        if not ok:
            run.append({"seq": g["seq"], "page": g["page"], "col": g["col"], "char": g["char"], "ocr": cands[:2]})
        else:
            if len(run) >= args.max_run:
                alerts.append(run)
            run = []
    if len(run) >= args.max_run:
        alerts.append(run)

    rate = (matched / total * 100) if total else 0.0
    print(f"OCR Check Summary: {matched}/{total} matched ({rate:.1f}%)")
    for pno in sorted(per_page.keys()):
        arr = per_page[pno]
        prate = sum(arr) / len(arr) * 100
        flag = "  <-- LOW MATCH!" if prate < 40.0 and len(arr) >= 5 else ""
        print(f"  Page {pno:2d}: {sum(arr):3d}/{len(arr):3d} ({prate:5.1f}%){flag}")

    if alerts:
        print(f"\nDRIFT ALERTS ({len(alerts)} consecutive mismatch runs >= {args.max_run}):")
        for r in alerts[:20]:
            s0, s1 = r[0], r[-1]
            exp_str = "".join(x["char"] for x in r)
            ocr_str = "".join((x["ocr"][0][:1] if x["ocr"] else "·") for x in r)
            print(
                f"  seq {s0['seq']:04d}-{s1['seq']:04d} (p{s0['page']}c{s0['col']}..p{s1['page']}c{s1['col']}): "
                f"len={len(r)} exp=[{exp_str}] ocr=[{ocr_str}]"
            )
    else:
        print("\nNo consecutive mismatch drift alerts!")

    if args.out_report:
        report = {
            "total": total,
            "matched": matched,
            "rate": round(rate, 2),
            "alerts": alerts,
            "details": details,
        }
        args.out_report.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"Saved report -> {args.out_report}")


if __name__ == "__main__":
    main()

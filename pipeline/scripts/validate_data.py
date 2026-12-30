"""Validate integrity of web/public/data/ before committing or deploying."""

import argparse
import json
import sys
from pathlib import Path


def main() -> None:
    parser = argparse.ArgumentParser(description="Validate web/public/data/ integrity")
    parser.add_argument(
        "--data-dir",
        type=Path,
        default=Path(__file__).resolve().parent.parent.parent / "web" / "public" / "data",
    )
    args = parser.parse_args()
    data_dir: Path = args.data_dir

    errors: list[str] = []
    warnings: list[str] = []

    def load_json(rel: str):
        p = data_dir / rel
        if not p.exists():
            errors.append(f"Missing required file: {rel}")
            return None
        try:
            return json.loads(p.read_text(encoding="utf-8"))
        except Exception as exc:
            errors.append(f"Invalid JSON in {rel}: {exc}")
            return None

    meta = load_json("meta.json")
    authors = load_json("authors.json")
    works = load_json("works.json")
    sources = load_json("sources.json")
    variants = load_json("variants.json")

    if not all(x is not None for x in (meta, authors, works, sources, variants)):
        for e in errors:
            print(f"ERROR: {e}", file=sys.stderr)
        sys.exit(1)

    author_ids = {a["id"] for a in authors}
    work_ids = set()
    total_visible = 0

    for w in works:
        wid = w["id"]
        work_ids.add(wid)
        if w["author"] not in author_ids:
            errors.append(f"Work '{wid}' references unknown author '{w['author']}'")
        cover_path = data_dir / w["cover"]
        if not cover_path.exists():
            errors.append(f"Work '{wid}' missing cover image: {w['cover']}")

        # Check pages
        for p in w.get("pages", []):
            page_path = data_dir / "works" / wid / "pages" / f"p{p['n']:03d}.webp"
            if not page_path.exists():
                errors.append(f"Work '{wid}' missing page image: {page_path.relative_to(data_dir)}")

        # Check glyphs.json
        gfile = load_json(f"works/{wid}/glyphs.json")
        if gfile is not None:
            glyphs = gfile.get("glyphs", [])
            visible = sum(1 for g in glyphs if not g.get("hidden"))
            total_visible += visible
            if visible != w.get("glyphCount"):
                errors.append(
                    f"Work '{wid}' glyphCount mismatch: works.json={w.get('glyphCount')} vs glyphs.json visible={visible}"
                )
            for g in glyphs:
                gp = data_dir / "glyphs" / wid / f"{g['seq']:04d}.webp"
                if not gp.exists():
                    errors.append(f"Work '{wid}' missing glyph image: {gp.relative_to(data_dir)}")
                    break

    # Check sources.json schema & coverage
    source_works = set()
    required_source_keys = {"work", "url", "license"}
    for idx, s in enumerate(sources):
        missing_keys = required_source_keys - set(s.keys())
        if missing_keys:
            errors.append(f"sources.json[{idx}] missing required keys: {sorted(missing_keys)}")
        if "work" in s:
            source_works.add(s["work"])
    missing_sources = work_ids - source_works
    if missing_sources:
        warnings.append(f"Works missing from sources.json: {sorted(missing_sources)}")

    # Check chars/*.json
    chars_dir = data_dir / "chars"
    char_files = list(chars_dir.glob("*.json")) if chars_dir.exists() else []
    if meta.get("works") != len(works):
        errors.append(f"meta.json works={meta.get('works')} != len(works.json)={len(works)}")
    if meta.get("glyphs") != total_visible:
        errors.append(f"meta.json glyphs={meta.get('glyphs')} != total visible={total_visible}")
    if meta.get("chars") != len(char_files):
        errors.append(f"meta.json chars={meta.get('chars')} != chars/*.json count={len(char_files)}")

    # Check variants.json sanity
    for idx, group in enumerate(variants.get("groups", [])):
        if len(group) < 2 or len(set(group)) != len(group):
            errors.append(f"variants.json group[{idx}] has duplicates or <2 items: {group}")
    s2t_map = variants.get("s2t", {})
    if not isinstance(s2t_map, dict):
        errors.append("variants.json 's2t' must be an object when present")
    else:
        for k, vals in s2t_map.items():
            if not k or not isinstance(vals, list) or len(vals) == 0 or k in vals:
                errors.append(f"variants.json s2t[{k!r}] invalid targets: {vals}")

    for w in warnings:
        print(f"WARN: {w}")
    for e in errors:
        print(f"ERROR: {e}", file=sys.stderr)

    if errors:
        print(f"\nValidation FAILED with {len(errors)} error(s).", file=sys.stderr)
        sys.exit(1)

    print(
        f"Validation PASSED: {len(works)} works, {total_visible} visible glyphs, "
        f"{len(char_files)} char files, {len(sources)} sources, "
        f"{len(variants.get('groups', []))} variant groups, {len(s2t_map)} s2t rules."
    )


if __name__ == "__main__":
    main()

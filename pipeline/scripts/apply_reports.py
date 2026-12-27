"""Merge user-exported shufa-reports-*.json back into pipeline/work/{workId}/review.json."""

import argparse
import json
import sys
from pathlib import Path


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Merge exported App error reports into pipeline/work/*/review.json"
    )
    parser.add_argument("reports_json", type=Path, help="Path to exported shufa-reports-*.json")
    parser.add_argument(
        "--pipeline-dir",
        type=Path,
        default=Path(__file__).resolve().parent.parent,
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Show what would be updated without writing files",
    )
    args = parser.parse_args()

    if not args.reports_json.exists():
        print(f"Error: file not found: {args.reports_json}", file=sys.stderr)
        sys.exit(1)

    payload = json.loads(args.reports_json.read_text(encoding="utf-8"))
    by_work = payload.get("byWork", {})
    if not isinstance(by_work, dict) or not by_work:
        print("No work reports found in payload.")
        return

    updated_works: list[str] = []
    total_added = 0

    for work_id, incoming in sorted(by_work.items()):
        review_path = args.pipeline_dir / "work" / work_id / "review.json"
        if not review_path.exists():
            print(f"[SKIP] {work_id}: {review_path} does not exist")
            continue

        current = json.loads(review_path.read_text(encoding="utf-8"))
        cur_hidden = set(current.get("hidden", []))
        cur_notes = dict(current.get("notes", {}))

        inc_hidden = [int(x) for x in incoming.get("hidden", [])]
        inc_notes = incoming.get("notes", {})

        newly_hidden = [seq for seq in inc_hidden if seq not in cur_hidden]
        cur_hidden.update(inc_hidden)

        notes_changed = 0
        for k, v in inc_notes.items():
            if cur_notes.get(str(k)) != v:
                cur_notes[str(k)] = v
                notes_changed += 1

        if not newly_hidden and notes_changed == 0:
            print(f"[NOOP] {work_id}: already up to date")
            continue

        merged = {
            **current,
            "hidden": sorted(cur_hidden),
            "notes": dict(sorted(cur_notes.items(), key=lambda kv: int(kv[0]) if kv[0].isdigit() else kv[0])),
        }

        if args.dry_run:
            print(
                f"[DRY-RUN] {work_id}: +{len(newly_hidden)} hidden ({newly_hidden}), "
                f"{notes_changed} note(s) updated"
            )
        else:
            review_path.write_text(
                json.dumps(merged, ensure_ascii=False, indent=2) + "\n",
                encoding="utf-8",
            )
            print(
                f"[UPDATED] {work_id}: +{len(newly_hidden)} hidden ({newly_hidden}), "
                f"{notes_changed} note(s) updated -> {review_path}"
            )
        updated_works.append(work_id)
        total_added += len(newly_hidden)

    print(
        f"\nDone: {len(updated_works)} work(s) affected, {total_added} new hidden glyph(s)."
    )
    if updated_works and not args.dry_run:
        work_flags = " ".join(f"--work {w}" for w in updated_works)
        print(f"Next step: run `python3 pipeline/scripts/export.py {work_flags}` to re-export.")


if __name__ == "__main__":
    main()

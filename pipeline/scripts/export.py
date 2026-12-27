"""Export processed work(s) to web/public/data/ per docs/DATA_FORMAT.md."""

import argparse
import json
import shutil
from datetime import date
from pathlib import Path

import opencc
from PIL import Image


# Extra stele / calligraphic variant equivalence groups not always merged by T<->S
EXTRA_VARIANT_GROUPS = [
    ["為", "爲", "为"],
    ["群", "羣"],
    ["禮", "礼"],
    ["明", "眀"],
    ["於", "扵", "于", "於"],
    ["因", "囙"],
    ["本", "夲"],
    ["恩", "㤙"],
    ["寶", "寳", "宝"],
    ["職", "軄"],
    ["策", "筞"],
    ["功", "㓛"],
    ["景", "㬌"],
    ["筆", "茟", "笔"],
    ["悅", "恱", "悦"],
    ["吉", "𠮷"],
    ["高", "髙"],
    ["壽", "夀", "寿"],
    ["隨", "随"],
    ["能", "䏻"],
    ["勅", "勑", "敕"],
    ["檢", "撿", "检"],
    ["校", "挍"],
    ["參", "㕘", "参"],
    ["來", "来"],
    ["京", "亰"],
    ["土", "圡"],
    ["遊", "逰", "游"],
    ["記", "紀", "记", "纪"],
    ["陰", "隂", "阴"],
    ["陽", "阳"],
    ["懷", "懐", "怀"],
    ["國", "国"],
    ["無", "无"],
    ["與", "与"],
    ["觀", "观"],
    ["關", "关"],
    ["閣", "阁"],
    ["宮", "宫"],
    ["臺", "台"],
    ["應", "应"],
    ["萬", "万"],
    ["靈", "灵"],
    ["響", "响"],
    ["體", "体"],
    ["學", "学"],
    ["書", "书"],
    ["寫", "写"],
    ["廣", "广"],
    ["歲", "岁"],
    ["歷", "厯", "历"],
    ["實", "实"],
    ["邊", "边"],
    ["雙", "双"],
    ["澤", "沢", "泽"],
    ["顯", "显"],
    ["歸", "归"],
    ["獻", "献"],
    ["舉", "举"],
    ["處", "处"],
    ["華", "华"],
    ["樂", "乐"],
    ["氣", "气"],
    ["畫", "画"],
    ["聲", "声"],
    ["禮", "礼"],
    ["節", "节"],
    ["義", "义"],
    ["舊", "旧"],
    ["經", "经"],
    ["絕", "絶", "绝"],
    ["綠", "绿"],
    ["網", "网"],
    ["線", "线"],
    ["總", "总"],
    ["織", "织"],
    ["纖", "纤"],
    ["衛", "卫"],
    ["覽", "览"],
    ["視", "视"],
    ["規", "规"],
    ["親", "亲"],
    ["覺", "觉"],
    ["說", "说"],
    ["請", "请"],
    ["諸", "诸"],
    ["讀", "读"],
    ["讓", "让"],
    ["變", "变"],
    ["豐", "丰"],
    ["賞", "赏"],
    ["貴", "贵"],
    ["賦", "赋"],
    ["遠", "远"],
    ["連", "连"],
    ["達", "达"],
    ["運", "运"],
    ["選", "选"],
    ["過", "过"],
    ["邇", "迩"],
    ["還", "还"],
    ["鄉", "乡"],
    ["醫", "医"],
    ["鑑", "鍳", "鉴"],
    ["銘", "铭"],
    ["鐵", "铁"],
    ["長", "长"],
    ["門", "门"],
    ["開", "开"],
    ["閒", "閑", "闲"],
    ["難", "难"],
    ["雲", "云"],
    ["靜", "静"],
    ["非", "非"],
    ["風", "风"],
    ["飛", "飞"],
    ["養", "养"],
    ["馬", "马"],
    ["驗", "验"],
    ["髮", "发"],
    ["龍", "龙"],
    ["龜", "龟"],
    ["黨", "党"],
    ["齊", "齐"],
    ["齒", "齿"],
    ["齡", "龄"],
    ["鬱", "欝", "郁"],
    ["蓋", "盖"],
    ["錄", "録", "录"],
    ["映", "暎"],
    ["淵", "㳤", "渊"],
    ["澗", "㵎", "涧"],
    ["迴", "廽", "回"],
    ["徽", "儌"],
    ["頹", "頺", "颓"],
    ["壞", "壊", "坏"],
    ["宜", "冝"],
    ["遷", "迁"],
    ["潛", "潜"],
    ["湧", "涌"],
    ["窮", "穷"],
    ["窮", "穷"],
    ["飾", "饰"],
    ["飲", "饮"],
    ["餘", "余"],
]


def build_variant_groups(used_chars: set[str]) -> list[list[str]]:
    """Build merged variant groups containing at least one char in used_chars."""
    t2s = opencc.OpenCC("t2s")
    s2t = opencc.OpenCC("s2t")

    parent: dict[str, str] = {}

    def find(x: str) -> str:
        while parent.get(x, x) != x:
            parent[x] = parent.get(parent[x], parent[x])
            x = parent[x]
        return x

    def union(a: str, b: str) -> None:
        if not a or not b or a == b:
            return
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[rb] = ra

    # Seed from used characters via OpenCC T<->S
    for ch in used_chars:
        parent.setdefault(ch, ch)
        for conv in (t2s.convert(ch), s2t.convert(ch)):
            if len(conv) == 1 and conv != ch:
                union(ch, conv)

    # Merge explicit stele/variant groups
    for group in EXTRA_VARIANT_GROUPS:
        uniq = list(dict.fromkeys(group))
        if len(uniq) < 2:
            continue
        for c in uniq:
            parent.setdefault(c, c)
        base = uniq[0]
        for c in uniq[1:]:
            union(base, c)

    # Collect groups that intersect used_chars and have >= 2 distinct chars
    buckets: dict[str, list[str]] = {}
    for ch in parent:
        root = find(ch)
        buckets.setdefault(root, []).append(ch)

    result = []
    for members in buckets.values():
        uniq = sorted(set(members))
        if len(uniq) >= 2 and any(m in used_chars for m in uniq):
            result.append(uniq)
    result.sort(key=lambda g: g[0])
    return result


def export_work(
    work_entry: dict,
    pipeline_dir: Path,
    out_dir: Path,
    page_max_edge: int = 2000,
    glyph_max_edge: int = 320,
) -> tuple[dict, dict[str, list[dict]], dict | None]:
    work_id = work_entry["id"]
    raw_pages_dir = pipeline_dir / "raw" / work_id / "pages"
    work_dir = pipeline_dir / "work" / work_id
    aligned = json.loads((work_dir / "aligned.json").read_text(encoding="utf-8"))
    review = json.loads((work_dir / "review.json").read_text(encoding="utf-8"))
    hidden_set = set(review.get("hidden", []))

    pages_out_dir = out_dir / "works" / work_id / "pages"
    glyphs_out_dir = out_dir / "glyphs" / work_id
    pages_out_dir.mkdir(parents=True, exist_ok=True)
    glyphs_out_dir.mkdir(parents=True, exist_ok=True)

    # Clean old exported images for this work
    for old in pages_out_dir.glob("*.webp"):
        old.unlink()
    for old in glyphs_out_dir.glob("*.webp"):
        old.unlink()

    page_meta = []
    page_scales: dict[int, float] = {}
    page_cache: dict[int, Image.Image] = {}

    for pno in range(1, aligned["page_count"] + 1):
        src = raw_pages_dir / f"p{pno:03d}.jpg"
        if not src.exists():
            src = raw_pages_dir / f"p{pno:03d}.png"
        im = Image.open(src).convert("RGB")
        page_cache[pno] = im

        ow, oh = im.size
        long_edge = max(ow, oh)
        scale = min(1.0, page_max_edge / long_edge)
        page_scales[pno] = scale
        if scale < 1.0:
            nw, nh = int(round(ow * scale)), int(round(oh * scale))
            pim = im.resize((nw, nh), Image.Resampling.LANCZOS)
        else:
            nw, nh = ow, oh
            pim = im
        pim.save(pages_out_dir / f"p{pno:03d}.webp", format="WEBP", quality=82, method=4)
        page_meta.append({"n": pno, "w": nw, "h": nh})

    work_glyphs = []
    char_index: dict[str, list[dict]] = {}
    cover_seq = None

    for g in aligned["glyphs"]:
        seq = g["seq"]
        pno = g["page"]
        x, y, w, h = g["bbox"]
        scale = page_scales[pno]
        is_hidden = seq in hidden_set

        # Export single-glyph crop WebP (max 320px long edge)
        crop = page_cache[pno].crop((x, y, x + w, y + h))
        cw, ch = crop.size
        if max(cw, ch) > glyph_max_edge:
            gscale = glyph_max_edge / max(cw, ch)
            crop = crop.resize(
                (int(round(cw * gscale)), int(round(ch * gscale))),
                Image.Resampling.LANCZOS,
            )
        crop.save(glyphs_out_dir / f"{seq:04d}.webp", format="WEBP", quality=82, method=4)

        entry: dict = {
            "seq": seq,
            "char": g["char"],
            "script": g["script"],
            "page": pno,
            "bbox": [
                int(round(x * scale)),
                int(round(y * scale)),
                int(round(w * scale)),
                int(round(h * scale)),
            ],
        }
        if is_hidden:
            entry["hidden"] = True
        else:
            if cover_seq is None:
                cover_seq = seq
            char_index.setdefault(g["char"], []).append(
                {
                    "id": f"{work_id}-{seq:04d}",
                    "work": work_id,
                    "script": g["script"],
                    "page": pno,
                    "seq": seq,
                }
            )
        work_glyphs.append(entry)

    # Write works/{workId}/glyphs.json
    (out_dir / "works" / work_id / "glyphs.json").write_text(
        json.dumps({"work": work_id, "glyphs": work_glyphs}, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )

    visible_count = sum(1 for g in work_glyphs if not g.get("hidden"))

    # Source metadata
    src_file = pipeline_dir / "raw" / work_id / "source.json"
    source_obj = json.loads(src_file.read_text(encoding="utf-8")) if src_file.exists() else None
    edition = work_entry.get("edition") or (source_obj.get("edition") if source_obj else "")

    work_summary = {
        "id": work_id,
        "title": work_entry["title"],
        "aliases": work_entry.get("aliases", []),
        "author": work_entry["author"],
        "compiler": work_entry.get("compiler"),
        "year": work_entry.get("year"),
        "form": work_entry["form"],
        "scripts": work_entry["scripts"],
        "edition": edition,
        "pages": page_meta,
        "glyphCount": visible_count,
        "cover": f"glyphs/{work_id}/{(cover_seq or 1):04d}.webp",
    }

    return work_summary, char_index, source_obj


def main() -> None:
    parser = argparse.ArgumentParser(description="Export pipeline output to web/public/data/")
    parser.add_argument(
        "--pipeline-dir",
        type=Path,
        default=Path(__file__).resolve().parent.parent,
    )
    parser.add_argument(
        "--out-dir",
        type=Path,
        default=Path(__file__).resolve().parent.parent.parent / "web" / "public" / "data",
    )
    parser.add_argument(
        "--work",
        action="append",
        help="Work ID(s) to export; defaults to all works that have review.json",
    )
    args = parser.parse_args()

    catalog = json.loads((args.pipeline_dir / "catalog.json").read_text(encoding="utf-8"))
    out_dir = args.out_dir
    out_dir.mkdir(parents=True, exist_ok=True)

    # Copy authors.json
    shutil.copy2(args.pipeline_dir / "authors.json", out_dir / "authors.json")

    selected = set(args.work) if args.work else None
    works_summary = []
    merged_chars: dict[str, list[dict]] = {}
    sources = []

    for entry in catalog:
        wid = entry["id"]
        if selected is not None and wid not in selected:
            continue
        review_path = args.pipeline_dir / "work" / wid / "review.json"
        if not review_path.exists():
            continue
        ws, ci, src_obj = export_work(entry, args.pipeline_dir, out_dir)
        works_summary.append(ws)
        for ch, items in ci.items():
            merged_chars.setdefault(ch, []).extend(items)
        if src_obj:
            sources.append(src_obj)

    # Write works.json
    (out_dir / "works.json").write_text(
        json.dumps(works_summary, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    # Write chars/{CODE}.json
    chars_dir = out_dir / "chars"
    if chars_dir.exists():
        for old in chars_dir.glob("*.json"):
            old.unlink()
    chars_dir.mkdir(parents=True, exist_ok=True)
    for ch, items in merged_chars.items():
        code = f"{ord(ch):X}"
        (chars_dir / f"{code}.json").write_text(
            json.dumps({"char": ch, "glyphs": items}, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )

    # Write variants.json
    groups = build_variant_groups(set(merged_chars.keys()))
    (out_dir / "variants.json").write_text(
        json.dumps({"groups": groups}, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    # Write sources.json
    (out_dir / "sources.json").write_text(
        json.dumps(sources, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    # Write meta.json (bump version if exists)
    meta_path = out_dir / "meta.json"
    version = 1
    if meta_path.exists():
        try:
            version = int(json.loads(meta_path.read_text(encoding="utf-8")).get("version", 0)) + 1
        except Exception:
            version = 1
    total_glyphs = sum(w["glyphCount"] for w in works_summary)
    meta = {
        "version": version,
        "updated": date.today().isoformat(),
        "works": len(works_summary),
        "glyphs": total_glyphs,
        "chars": len(merged_chars),
    }
    meta_path.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")

    print(
        f"Exported {len(works_summary)} work(s): "
        f"{total_glyphs} visible glyphs, {len(merged_chars)} unique chars, "
        f"{len(groups)} variant groups -> {out_dir}"
    )


if __name__ == "__main__":
    main()

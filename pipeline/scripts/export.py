"""Export processed work(s) to web/public/data/ per docs/DATA_FORMAT.md."""

import argparse
import json
import shutil
from datetime import date
from pathlib import Path

import cv2
import numpy as np
import opencc
from PIL import Image


def tighten_glyph_bbox(
    page_im: Image.Image,
    bbox: list[int],
    form: str = "",
    pad_ratio: float = 0.10,
    is_rubbing: bool | None = None,
) -> list[int]:
    """Recenter and tighten a glyph bbox around its actual strokes with symmetric padding.

    Eliminates lopsided empty margins, white paper border strips on rubbings,
    and stray edge fragments from neighboring characters without clipping strokes.
    """
    del form  # Polarity is passed from page-level detection (or auto-detected as fallback)
    pw, ph = page_im.size
    x, y, w, h = bbox
    x = max(0, min(x, pw - 1))
    y = max(0, min(y, ph - 1))
    w = max(1, min(w, pw - x))
    h = max(1, min(h, ph - y))
    if w < 16 or h < 16:
        return [x, y, w, h]

    crop_rgb = np.array(page_im.crop((x, y, x + w, y + h)))
    gray = cv2.cvtColor(crop_rgb, cv2.COLOR_RGB2GRAY)

    # Use page-level polarity when provided (avoids dense ink crops flipping to rubbing mode)
    if is_rubbing is None:
        is_rubbing = float(np.median(gray)) < 128.0
    if is_rubbing:
        # Mask out bright paper-margin strips touching outer edges (e.g., white border on rubbing mount)
        mask_valid = np.ones((h, w), dtype=np.uint8)
        row_mean = gray.mean(axis=1)
        col_mean = gray.mean(axis=0)
        max_trim_y = int(h * 0.22)
        max_trim_x = int(w * 0.22)
        top_t = 0
        while top_t < max_trim_y and row_mean[top_t] > 145:
            top_t += 1
        bot_t = h - 1
        while bot_t > h - 1 - max_trim_y and row_mean[bot_t] > 145:
            bot_t -= 1
        left_t = 0
        while left_t < max_trim_x and col_mean[left_t] > 145:
            left_t += 1
        right_t = w - 1
        while right_t > w - 1 - max_trim_x and col_mean[right_t] > 145:
            right_t -= 1
        if top_t > 0:
            mask_valid[:top_t, :] = 0
        if bot_t < h - 1:
            mask_valid[bot_t + 1 :, :] = 0
        if left_t > 0:
            mask_valid[:, :left_t] = 0
        if right_t < w - 1:
            mask_valid[:, right_t + 1 :] = 0

        valid_pixels = gray[mask_valid > 0]
        if valid_pixels.size < 64:
            return [x, y, w, h]
        otsu_thr, _ = cv2.threshold(valid_pixels, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
        bg_med = float(np.median(valid_pixels))
        thr = max(min(otsu_thr, bg_med + 55), bg_med + 25, 95.0)
        fg = ((gray >= thr) & (mask_valid > 0)).astype(np.uint8)
    else:
        # Ink scroll (dark ink on light paper/silk); exclude red seals
        r = crop_rgb[:, :, 0].astype(np.int16)
        g = crop_rgb[:, :, 1].astype(np.int16)
        b = crop_rgb[:, :, 2].astype(np.int16)
        is_red_seal = (r - g > 32) & (r - b > 32) & (r > 105)
        bg_med = float(np.percentile(gray[~is_red_seal], 85)) if np.any(~is_red_seal) else float(np.percentile(gray, 85))
        thr = min(bg_med - 25.0, 175.0)
        fg = ((gray <= thr) & (~is_red_seal)).astype(np.uint8)

    # Remove tiny 1-2px noise specks
    fg_clean = cv2.morphologyEx(fg, cv2.MORPH_OPEN, np.ones((2, 2), np.uint8))
    num_labels, labels, stats, centroids = cv2.connectedComponentsWithStats(fg_clean, connectivity=8)
    if num_labels <= 1:
        return [x, y, w, h]

    areas = stats[1:, cv2.CC_STAT_AREA]
    max_area = int(areas.max())
    min_speck = max(10, int(w * h * 0.0012))

    kept = []
    for idx in range(1, num_labels):
        area = int(stats[idx, cv2.CC_STAT_AREA])
        if area < min_speck:
            continue
        cx, cy = centroids[idx]
        lx = int(stats[idx, cv2.CC_STAT_LEFT])
        ly = int(stats[idx, cv2.CC_STAT_TOP])
        lw = int(stats[idx, cv2.CC_STAT_WIDTH])
        lh = int(stats[idx, cv2.CC_STAT_HEIGHT])

        # Drop thin border-hugging neighbor fragments or frame lines
        touches_top = ly <= 2 and (ly + lh) < h * 0.18
        touches_bot = (ly + lh) >= h - 2 and ly > h * 0.82
        touches_left = lx <= 2 and (lx + lw) < w * 0.14
        touches_right = (lx + lw) >= w - 2 and lx > w * 0.86
        if (touches_top or touches_bot or touches_left or touches_right) and area < max_area * 0.25:
            continue
        # Drop very thin vertical grid lines (e.g. 烏絲欄) on outer left/right 12%
        if not is_rubbing and lw <= max(4, int(w * 0.04)) and lh > h * 0.55 and (cx < w * 0.12 or cx > w * 0.88):
            continue
        kept.append((lx, ly, lx + lw, ly + lh, area))

    if not kept:
        return [x, y, w, h]

    fx0 = min(k[0] for k in kept)
    fy0 = min(k[1] for k in kept)
    fx1 = max(k[2] for k in kept)
    fy1 = max(k[3] for k in kept)
    fw = fx1 - fx0
    fh = fy1 - fy0

    # Sanity check: don't collapse to a tiny speck
    if fw < w * 0.12 and fh < h * 0.12:
        return [x, y, w, h]

    # Symmetric padding proportional to the character's larger dimension
    pad = max(int(round(max(fw, fh) * pad_ratio)), 6)
    nx0 = max(0, x + fx0 - pad)
    ny0 = max(0, y + fy0 - pad)
    nx1 = min(pw, x + fx1 + pad)
    ny1 = min(ph, y + fy1 + pad)

    # Stay within original box (excluding stripped bright paper borders) + tiny 2% allowance
    inner_x0 = x + (left_t if is_rubbing else 0)
    inner_y0 = y + (top_t if is_rubbing else 0)
    inner_x1 = x + (right_t + 1 if is_rubbing else w)
    inner_y1 = y + (bot_t + 1 if is_rubbing else h)

    allow_x = max(2, int(w * 0.02))
    allow_y = max(2, int(h * 0.02))
    nx0 = max(max(0, inner_x0 - (0 if is_rubbing and left_t > 0 else allow_x)), nx0)
    ny0 = max(max(0, inner_y0 - (0 if is_rubbing and top_t > 0 else allow_y)), ny0)
    nx1 = min(min(pw, inner_x1 + (0 if is_rubbing and right_t < w - 1 else allow_x)), nx1)
    ny1 = min(min(ph, inner_y1 + (0 if is_rubbing and bot_t < h - 1 else allow_y)), ny1)

    nw, nh = nx1 - nx0, ny1 - ny0
    if nw < 16 or nh < 16:
        return [x, y, w, h]
    return [int(nx0), int(ny0), int(nw), int(nh)]


# Explicit stele / calligraphic orthographic variant equivalence groups
# (Semantic 1-to-many simplified collisions such as 发->發/髮, 后->後/后, 丑->醜/丑
#  are NOT placed here; they are emitted in variants.json's directional `s2t` map.)
EXTRA_VARIANT_GROUPS = [
    ["為", "爲", "为"],
    ["群", "羣"],
    ["禮", "礼"],
    ["明", "眀"],
    ["於", "扵"],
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
    ["遊", "逰"],
    ["記", "记"],
    ["紀", "纪"],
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
    ["應", "应"],
    ["萬", "万"],
    ["靈", "灵"],
    ["響", "响"],
    ["體", "体"],
    ["學", "学"],
    ["書", "书"],
    ["寫", "写"],
    ["歲", "嵗", "岁"],
    ["歷", "厯"],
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
    ["鑑", "鍳", "鑒", "鉴"],
    ["銘", "铭"],
    ["鐵", "铁"],
    ["長", "长"],
    ["門", "门"],
    ["開", "开"],
    ["閒", "閑", "闲"],
    ["難", "难"],
    ["靜", "静"],
    ["風", "风"],
    ["飛", "飞"],
    ["養", "养"],
    ["馬", "马"],
    ["驗", "验"],
    ["龍", "龙"],
    ["龜", "龟"],
    ["黨", "党"],
    ["齊", "齐"],
    ["齒", "齿"],
    ["齡", "龄"],
    ["鬱", "欝"],
    ["蓋", "盖"],
    ["錄", "録", "录"],
    ["映", "暎"],
    ["淵", "㳤", "渊"],
    ["澗", "㵎", "涧"],
    ["迴", "廽"],
    ["徽", "儌"],
    ["頹", "頺", "颓"],
    ["壞", "壊"],
    ["宜", "冝"],
    ["遷", "迁"],
    ["潛", "潜"],
    ["窮", "穷"],
    ["飾", "饰"],
    ["飲", "饮"],
    ["裏", "裡"],
    ["嘆", "歎"],
    ["勳", "勛"],
    ["巖", "岩"],
    ["嶽", "岳"],
    ["煙", "烟"],
    ["豔", "艷"],
    ["諡", "謚"],
    ["跡", "蹟", "迹"],
    ["彌", "弥"],
    ["脣", "唇"],
    ["淩", "凌"],
    ["淒", "凄"],
]


def _load_opencc_st_map() -> dict[str, list[str]]:
    """Load OpenCC STCharacters.txt mapping simplified char -> list of traditional targets."""
    st_path = Path(opencc.__file__).resolve().parent / "dictionary" / "STCharacters.txt"
    st_map: dict[str, list[str]] = {}
    if not st_path.exists():
        return st_map
    for line in st_path.read_text(encoding="utf-8").splitlines():
        if "\t" not in line:
            continue
        k, vs = line.split("\t", 1)
        targets = [t for t in vs.split() if t]
        if k and targets:
            st_map[k] = targets
    return st_map


def build_variant_data(used_chars: set[str]) -> tuple[list[list[str]], dict[str, list[str]]]:
    """Build (groups, s2t) where:
    - `groups`: bidirectional true orthographic/stele variants and 1-to-1 T<->S pairs.
    - `s2t`: directional 1-to-many Simplified -> Traditional expansions (e.g. 发 -> [發, 髮],
      丑 -> [醜], 后 -> [後]) so searching a traditional char never pulls unrelated homographs.
    """
    t2s = opencc.OpenCC("t2s")
    st_map = _load_opencc_st_map()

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

    for ch in used_chars:
        parent.setdefault(ch, ch)

    # 1. Merge explicit stele / orthographic variant groups first
    for group in EXTRA_VARIANT_GROUPS:
        uniq = list(dict.fromkeys(group))
        if len(uniq) < 2:
            continue
        for c in uniq:
            parent.setdefault(c, c)
        base = uniq[0]
        for c in uniq[1:]:
            union(base, c)

    # 2. Union 1-to-1 T<->S pairs (where STCharacters has only 1 semantic traditional cluster)
    by_simp_used: dict[str, set[str]] = {}
    for ch in used_chars:
        sc = t2s.convert(ch)
        if len(sc) == 1:
            by_simp_used.setdefault(sc, set()).add(ch)

    for ch in used_chars:
        sc = t2s.convert(ch)
        if len(sc) == 1 and sc != ch:
            st_targets = st_map.get(sc, [sc])
            roots = {find(t) for t in st_targets}
            if len(roots) == 1:
                parent.setdefault(sc, sc)
                union(ch, sc)

    # 3. Collect bidirectional groups that intersect used_chars
    buckets: dict[str, list[str]] = {}
    for ch in parent:
        root = find(ch)
        buckets.setdefault(root, []).append(ch)

    groups: list[list[str]] = []
    root_to_used: dict[str, list[str]] = {}
    for root, members in buckets.items():
        uniq = sorted(set(members))
        used_members = [m for m in uniq if m in used_chars]
        root_to_used[root] = used_members
        if len(uniq) >= 2 and used_members:
            groups.append(uniq)
    groups.sort(key=lambda g: g[0])

    # 4. Build directional s2t map for 1-to-many simplified characters
    s2t_out: dict[str, list[str]] = {}
    all_simp_keys = set(st_map.keys()) | set(by_simp_used.keys())
    for sc in sorted(all_simp_keys):
        if len(sc) != 1:
            continue
        cands: list[str] = []
        for t in st_map.get(sc, []):
            cands.extend(root_to_used.get(find(t), [t] if t in used_chars else []))
        for u in sorted(by_simp_used.get(sc, set())):
            cands.extend(root_to_used.get(find(u), [u]))
        own_group = set(buckets.get(find(sc), [sc]))
        extra: list[str] = []
        for c in cands:
            if c != sc and c not in own_group and c in used_chars and c not in extra:
                extra.append(c)
        if extra:
            s2t_out[sc] = extra

    return groups, s2t_out


def load_source_metadata(work_entry: dict, pipeline_dir: Path) -> dict | None:
    work_id = work_entry["id"]
    src_file = pipeline_dir / "raw" / work_id / "source.json"
    if not src_file.exists():
        return None
    obj = json.loads(src_file.read_text(encoding="utf-8"))
    if isinstance(obj, dict) and "work" not in obj:
        obj = {"work": work_id, **obj}
    return obj


def compute_relative_sizes(work_glyphs: list[dict]) -> dict[int, tuple[float, float]]:
    """Compute each glyph's width/height relative to the work's median max-edge."""
    refs = [
        max(g["bbox"][2], g["bbox"][3])
        for g in work_glyphs
        if not g.get("hidden") and g.get("bbox") and g["bbox"][2] > 0 and g["bbox"][3] > 0
    ]
    if not refs:
        return {}
    ref = float(np.median(refs))
    if ref <= 0:
        return {}
    out: dict[int, tuple[float, float]] = {}
    for g in work_glyphs:
        bbox = g.get("bbox")
        if not bbox or bbox[2] <= 0 or bbox[3] <= 0:
            continue
        rw = round(float(np.clip(bbox[2] / ref, 0.25, 1.65)), 2)
        rh = round(float(np.clip(bbox[3] / ref, 0.25, 1.65)), 2)
        out[g["seq"]] = (rw, rh)
    return out


def load_existing_work_index(
    work_entry: dict,
    pipeline_dir: Path,
    out_dir: Path,
    existing_works_map: dict[str, dict],
) -> tuple[dict, dict[str, list[dict]], dict | None] | None:
    """Reuse already-exported WebP images and rebuild work summary & char index from disk."""
    work_id = work_entry["id"]
    glyphs_path = out_dir / "works" / work_id / "glyphs.json"
    prev_summary = existing_works_map.get(work_id)
    if not glyphs_path.exists() or not prev_summary:
        return None

    review_path = pipeline_dir / "work" / work_id / "review.json"
    hidden_set = set(json.loads(review_path.read_text(encoding="utf-8")).get("hidden", []))

    glyphs_data = json.loads(glyphs_path.read_text(encoding="utf-8"))
    work_glyphs = glyphs_data.get("glyphs", [])
    char_index: dict[str, list[dict]] = {}
    cover_seq = None
    changed = False

    for entry in work_glyphs:
        seq = entry["seq"]
        is_hidden = seq in hidden_set
        if is_hidden and not entry.get("hidden"):
            entry["hidden"] = True
            changed = True
        elif not is_hidden and entry.get("hidden"):
            entry.pop("hidden", None)
            changed = True

    rel_sizes = compute_relative_sizes(work_glyphs)
    for entry in work_glyphs:
        if entry.get("hidden"):
            continue
        seq = entry["seq"]
        if cover_seq is None:
            cover_seq = seq
        item: dict = {
            "id": f"{work_id}-{seq:04d}",
            "work": work_id,
            "script": entry["script"],
            "page": entry["page"],
            "seq": seq,
        }
        if seq in rel_sizes:
            item["rw"], item["rh"] = rel_sizes[seq]
        char_index.setdefault(entry["char"], []).append(item)

    if changed:
        glyphs_path.write_text(
            json.dumps({"work": work_id, "glyphs": work_glyphs}, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )

    visible_count = sum(1 for g in work_glyphs if not g.get("hidden"))
    source_obj = load_source_metadata(work_entry, pipeline_dir)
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
        "pages": prev_summary["pages"],
        "glyphCount": visible_count,
        "cover": f"glyphs/{work_id}/{(cover_seq or 1):04d}.webp",
    }
    return work_summary, char_index, source_obj


def export_work(
    work_entry: dict,
    pipeline_dir: Path,
    out_dir: Path,
    page_max_edge: int | None = None,
    glyph_max_edge: int | None = None,
    tighten: bool = True,
) -> tuple[dict, dict[str, list[dict]], dict | None]:
    work_id = work_entry["id"]
    form = work_entry.get("form", "碑")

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

    # Detect whether this work is a dark-background rubbing from page 1 pixels
    first_src = raw_pages_dir / "p001.jpg"
    if not first_src.exists():
        first_src = raw_pages_dir / "p001.png"
    first_im = Image.open(first_src).convert("RGB")
    is_dark_rubbing = (form != "墨跡") and (float(np.median(np.array(first_im.convert("L")))) < 128.0)
    use_grayscale = is_dark_rubbing or form in ("碑", "帖")

    if page_max_edge is None:
        page_max_edge = 1600 if is_dark_rubbing else 1800
    if glyph_max_edge is None:
        glyph_max_edge = 240 if is_dark_rubbing else 256
    webp_quality = 74 if is_dark_rubbing else 78

    for pno in range(1, aligned["page_count"] + 1):
        if pno == 1:
            im = first_im
        else:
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
        if use_grayscale:
            pim = pim.convert("L")
        pim.save(pages_out_dir / f"p{pno:03d}.webp", format="WEBP", quality=webp_quality, method=6)
        page_meta.append({"n": pno, "w": nw, "h": nh})

    work_glyphs = []
    char_index: dict[str, list[dict]] = {}
    cover_seq = None

    for g in aligned["glyphs"]:
        seq = g["seq"]
        pno = g["page"]
        raw_bbox = g["bbox"]
        if tighten:
            x, y, w, h = tighten_glyph_bbox(page_cache[pno], raw_bbox, is_rubbing=is_dark_rubbing)
        else:
            x, y, w, h = raw_bbox
        scale = page_scales[pno]
        is_hidden = seq in hidden_set

        # Export single-glyph crop WebP (never upscale)
        crop = page_cache[pno].crop((x, y, x + w, y + h))
        cw, ch = crop.size
        if max(cw, ch) > glyph_max_edge:
            gscale = glyph_max_edge / max(cw, ch)
            crop = crop.resize(
                (int(round(cw * gscale)), int(round(ch * gscale))),
                Image.Resampling.LANCZOS,
            )
        if use_grayscale:
            crop = crop.convert("L")
        crop.save(glyphs_out_dir / f"{seq:04d}.webp", format="WEBP", quality=webp_quality, method=6)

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
        elif cover_seq is None:
            cover_seq = seq
        work_glyphs.append(entry)

    rel_sizes = compute_relative_sizes(work_glyphs)
    for entry in work_glyphs:
        if entry.get("hidden"):
            continue
        seq = entry["seq"]
        item: dict = {
            "id": f"{work_id}-{seq:04d}",
            "work": work_id,
            "script": entry["script"],
            "page": entry["page"],
            "seq": seq,
        }
        if seq in rel_sizes:
            item["rw"], item["rh"] = rel_sizes[seq]
        char_index.setdefault(entry["char"], []).append(item)

    # Write works/{workId}/glyphs.json
    (out_dir / "works" / work_id / "glyphs.json").write_text(
        json.dumps({"work": work_id, "glyphs": work_glyphs}, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )

    visible_count = sum(1 for g in work_glyphs if not g.get("hidden"))
    source_obj = load_source_metadata(work_entry, pipeline_dir)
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
        help="Re-render WebP images only for these work ID(s) while preserving all other works in global indexes",
    )
    parser.add_argument(
        "--index-only",
        action="store_true",
        help="Rebuild global JSON indexes (works/chars/variants/sources/meta) without re-encoding existing WebP images",
    )
    parser.add_argument(
        "--no-tighten",
        action="store_true",
        help="Disable automatic stroke-centered bbox tightening",
    )
    args = parser.parse_args()

    catalog = json.loads((args.pipeline_dir / "catalog.json").read_text(encoding="utf-8"))
    out_dir = args.out_dir
    out_dir.mkdir(parents=True, exist_ok=True)

    # Copy authors.json
    shutil.copy2(args.pipeline_dir / "authors.json", out_dir / "authors.json")

    # Load previous works.json so incremental --work / --index-only runs preserve untouched works
    existing_works_map: dict[str, dict] = {}
    prev_works_path = out_dir / "works.json"
    if prev_works_path.exists():
        try:
            for item in json.loads(prev_works_path.read_text(encoding="utf-8")):
                if isinstance(item, dict) and "id" in item:
                    existing_works_map[item["id"]] = item
        except Exception:
            existing_works_map = {}

    selected = set(args.work) if args.work else None
    works_summary = []
    merged_chars: dict[str, list[dict]] = {}
    sources = []
    rendered_count = 0
    reused_count = 0

    for entry in catalog:
        wid = entry["id"]
        review_path = args.pipeline_dir / "work" / wid / "review.json"
        if not review_path.exists():
            continue

        should_render = (not args.index_only) and (selected is None or wid in selected)
        result = None
        if not should_render:
            result = load_existing_work_index(entry, args.pipeline_dir, out_dir, existing_works_map)
            if result is not None:
                reused_count += 1

        if result is None:
            result = export_work(
                entry,
                args.pipeline_dir,
                out_dir,
                tighten=not args.no_tighten,
            )
            rendered_count += 1

        ws, ci, src_obj = result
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
    groups, s2t_map = build_variant_data(set(merged_chars.keys()))
    (out_dir / "variants.json").write_text(
        json.dumps({"groups": groups, "s2t": s2t_map}, ensure_ascii=False, indent=2),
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
        f"Exported {len(works_summary)} work(s) (rendered={rendered_count}, reused={reused_count}): "
        f"{total_glyphs} visible glyphs, {len(merged_chars)} unique chars, "
        f"{len(groups)} variant groups, {len(s2t_map)} s2t rules -> {out_dir}"
    )


if __name__ == "__main__":
    main()

"""Extract 51 half-page rubbing panels from NPM 真草千字文 PDF, generate anchored_text.txt,
and segment all 2,000 glyphs (1,000 kai + 1,000 cao) with per-column DP."""

import json
import re
from pathlib import Path

import cv2
import numpy as np
import pymupdf
from PIL import Image, ImageDraw, ImageFont

from segment_scroll import segment_column_dp

ROOT = Path("/Users/fai/Desktop/antigravity/01_程式專案/shufa-app/pipeline")
PDF_PATH = ROOT / "raw/zhiyong-qianziwen/npm_zhiyong.pdf"
PAGES_DIR = ROOT / "raw/zhiyong-qianziwen/pages"
WORK_DIR = ROOT / "work/zhiyong-qianziwen"

# Official NPM transcription of the 1,000 characters (exact character forms from PDF p31-32)
TEXT_1000 = (
    "天地玄黃宇宙洪荒日月盈昃辰宿列張寒來暑往秋收冬藏閏餘成歲律呂調陽"
    "雲騰致雨露結為霜金生麗水玉出崐崗劔號巨闕珠稱夜光菓珍李柰菜重芥薑"
    "海醎河淡鱗潛羽翔龍師火帝鳥官人皇始制文字乃服衣裳推位讓國有虞陶唐"
    "弔民伐罪周發殷湯坐朝問道垂拱平章愛育黎首臣伏戎羌遐邇壹體率賓歸王"
    "鳴鳳在樹白駒食場化被草木賴及萬方蓋此身髮四大五常恭惟鞠養豈敢毀傷"
    "女慕貞絜男效才良知過必改得能莫忘罔談彼短靡恃己長信使可覆器欲難量"
    "墨悲絲染詩讚羔羊景行維賢剋念作聖德建名立形端表正空谷傳聲虛堂習聽"
    "禍因惡積福緣善慶尺璧非寶寸陰是競資父事君曰嚴與敬孝當竭力忠則盡命"
    "臨深履薄夙興溫清似蘭斯馨如松之盛川流不息淵澄取暎容止若思言辭安定"
    "篤初誠美慎終宜令榮業所基藉甚無竟學優登仕攝職從政存以甘棠去而益詠"
    "樂殊貴賤禮別尊卑上和下睦夫唱婦隨外受傅訓入奉母儀諸姑伯叔猶子比兒"
    "孔懷兄弟同氣連枝交友投分切磨箴規仁慈隱惻造次弗離節義廉退顛沛匪虧"
    "性靜情逸心動神疲守真志滿逐物意移堅持雅操好爵自縻都邑華夏東西二京"
    "背芒面洛浮渭據涇宮殿磐鬱樓觀飛驚啚寫禽獸畫綵仙靈丙舍傍啟甲帳對楹"
    "肆莚設席鼓瑟吹笙升階納陛弁轉疑星右通廣內左達承明既集墳典亦聚羣英"
    "杜槀鍾隸漆書壁經府羅將相路俠槐卿戶封八縣家給千兵高冠陪輦驅轂振纓"
    "世祿侈富車駕肥輕策功茂實勒碑刻銘磻溪伊尹佐時阿衡奄宅曲阜微旦孰營"
    "桓公匡合濟弱扶傾綺迴漢惠說感武丁俊乂密勿多士寔寧晉楚更霸趙魏困橫"
    "假途滅虢踐土會盟何遵約法韓弊煩刑起翦頗牧用軍最精宣威沙漠馳譽丹青"
    "九州禹跡百郡秦幷嶽宗恆岱禪主云亭鴈門紫塞雞田赤城昆池碣石鉅野洞庭"
    "曠遠緜邈巖岫杳冥治本於農務茲稼穡俶載南畝我藝黍稷稅熟貢新勸賞黜陟"
    "孟軻敦素史魚秉直庶幾中庸勞謙謹勑聆音察理鑑貌辯色貽厥嘉猷勉其祗植"
    "省躬譏誡寵增抗極殆辱近耻林睪幸即兩疏見機解組誰逼索居閑處沉默寂寥"
    "求古尋論散慮逍遙欣奏累遣慼謝歡招渠荷的歷園莽抽條枇杷晚翠梧桐早彫"
    "陳根委翳落葉飄颻遊鵾獨運凌摩絳霄耽讀翫市寓目囊箱易輶攸畏屬耳垣墻"
    "具膳飡飯適口充腸飽飫享宰饑厭糟糠親戚故舊老少異粮妾御績紡侍巾帷房"
    "紈扇員潔銀燭煒煌晝眠夕寐藍笋象床絃歌酒讌接杯舉觴矯手頓足悅豫且康"
    "嫡後嗣續祭祀烝甞稽顙再拜悚懼恐惶牋牒簡要顧答審詳骸垢想浴執熱願涼"
    "驢騾犢特駭躍超驤誅斬賊盜捕獲叛亡布射遼丸嵇琴阮嘯恬筆倫紙鈞巧任釣"
    "釋紛利俗並皆佳妙毛施淑姿工嚬妍咲年矢每催羲暉朗曜旋璣懸斡晦魄環照"
    "指薪脩祜永綏吉劭矩步引領俯仰廊廟束帶矜莊俳佪瞻眺孤陋寡聞愚蒙等誚"
    "謂語助者焉哉乎也"
)

assert len(TEXT_1000) == 1000, f"Expected 1000 chars, got {len(TEXT_1000)}"


def find_panel_bbox(img_rgb: np.ndarray, half: str) -> tuple[int, int, int, int]:
    """Find the exact black rubbing panel rectangle via dark-pixel row/col projections."""
    H, W, _ = img_rgb.shape
    mid = W // 2
    if half == "right":
        x_start, x_end = mid, int(W * 0.88)
    else:
        x_start, x_end = int(W * 0.12), mid

    sub = img_rgb[int(H * 0.10) : int(H * 0.90), x_start:x_end]
    gray = cv2.cvtColor(sub, cv2.COLOR_RGB2GRAY)
    dark = (gray < 85)
    # Panel columns have >45% dark pixels vertically; panel rows have >25% dark pixels horizontally
    col_frac = dark.mean(axis=0)
    xs = np.where(col_frac > 0.45)[0]
    px0, px1 = int(xs[0]), int(xs[-1])

    row_frac = dark[:, px0:px1].mean(axis=1)
    ys = np.where(row_frac > 0.55)[0]
    py0, py1 = int(ys[0]), int(ys[-1])

    # Shrink inward by 10px to guarantee zero cream-paper border
    pad = 10
    return (
        x_start + px0 + pad,
        int(H * 0.10) + py0 + pad,
        x_start + px1 - pad,
        int(H * 0.10) + py1 - pad,
    )


def compute_rubbing_ink(img_rgb: np.ndarray) -> np.ndarray:
    """White-on-black rubbing stroke mask [0..1], suppressing red seals and dust specks."""
    r = img_rgb[:, :, 0].astype(np.float32)
    g = img_rgb[:, :, 1].astype(np.float32)
    b = img_rgb[:, :, 2].astype(np.float32)
    gray = 0.299 * r + 0.587 * g + 0.114 * b
    is_red = ((r - g) > 25) & ((r - b) > 25)
    # Local dark background
    bg = cv2.GaussianBlur(gray, (0, 0), sigmaX=40, sigmaY=40)
    bright = np.clip(gray - bg, 0, 255)
    bright[is_red] = 0.0
    # Ignore outermost border noise
    bright[:18, :] = 0
    bright[-18:, :] = 0
    bright[:, :8] = 0
    bright[:, -8:] = 0
    mask = (bright >= 36).astype(np.uint8)
    # Remove tiny dust specks (< 18 px area) so they never pull top_y/bot_y
    num, labels, stats, _ = cv2.connectedComponentsWithStats(mask)
    for i in range(1, num):
        if stats[i, cv2.CC_STAT_AREA] < 18:
            bright[labels == i] = 0.0
    return np.where(bright >= 36, bright / 255.0, 0.0).astype(np.float32)


def main() -> None:
    PAGES_DIR.mkdir(parents=True, exist_ok=True)
    WORK_DIR.mkdir(parents=True, exist_ok=True)

    # 1. Build anchored_text.txt (51 pages)
    lines = [
        "# 智永《真草千字文》（台北故宮博物院藏墨拓智永書真草千文冊 NPM-故帖000004）",
        "# 共 51 半頁、200 欄、2,000 字（1,000 楷書 + 1,000 草書），逐頁逐欄錨點對位",
        "",
    ]
    page_specs = []  # (pno, [(col_no, script, chars_10), ...], total_panel_cols, col_indices_rtl)
    # Page 1: PDF p1 right half (4 visual cols: cols 1-2 are title, cols 3-4 are 天地玄黃宇宙洪荒日月)
    c0 = TEXT_1000[0:10]
    lines.append("@page 1")
    lines.append(f"@col 1 [kai]: {c0}")
    lines.append(f"@col 2 [cao]: {c0}")
    lines.append("")
    page_specs.append((1, [(1, "kai", c0), (2, "cao", c0)], "p1_left2"))

    idx = 10
    for pno in range(2, 51):
        a = TEXT_1000[idx : idx + 10]
        b = TEXT_1000[idx + 10 : idx + 20]
        idx += 20
        lines.append(f"@page {pno}")
        lines.append(f"@col 1 [kai]: {a}")
        lines.append(f"@col 2 [cao]: {a}")
        lines.append(f"@col 3 [kai]: {b}")
        lines.append(f"@col 4 [cao]: {b}")
        lines.append("")
        page_specs.append((pno, [(1, "kai", a), (2, "cao", a), (3, "kai", b), (4, "cao", b)], "full4"))

    # Page 51: PDF p26 right half (rightmost 2 cols are 等誚謂語助者焉哉乎也)
    c_last = TEXT_1000[idx : idx + 10]
    assert idx + 10 == 1000
    lines.append("@page 51")
    lines.append(f"@col 1 [kai]: {c_last}")
    lines.append(f"@col 2 [cao]: {c_last}")
    lines.append("")
    page_specs.append((51, [(1, "kai", c_last), (2, "cao", c_last)], "p51_right2"))

    (WORK_DIR / "anchored_text.txt").write_text("\n".join(lines), encoding="utf-8")
    print(f"Wrote anchored_text.txt (51 pages, 2000 chars)")

    # 2. Extract 51 half-page panels from PDF at 260 DPI and segment each column into 10 boxes
    doc = pymupdf.open(PDF_PATH)
    page_sizes = {}
    all_slots = []

    for pno, col_defs, mode in page_specs:
        pdf_idx = (pno - 1) // 2  # 0-based PDF page
        half = "right" if (pno % 2 == 1) else "left"
        pix = doc[pdf_idx].get_pixmap(dpi=260)
        spread = Image.frombytes("RGB", [pix.width, pix.height], pix.samples)
        spread_np = np.array(spread)

        x0, y0, x1, y1 = find_panel_bbox(spread_np, half)
        panel = spread.crop((x0, y0, x1, y1))
        pw, ph = panel.size
        panel.save(PAGES_DIR / f"p{pno:03d}.jpg", quality=90)
        page_sizes[str(pno)] = [pw, ph]

        ink = compute_rubbing_ink(np.array(panel))

        # Determine 4 equal column bands (with slight refinement via vertical projection)
        # In NPM 真草千字文, every panel has 4 super-uniform columns!
        margin_x = int(pw * 0.035)
        usable_w = pw - 2 * margin_x
        cw = usable_w / 4.0
        # 4 bands ordered right-to-left: band 0 (rightmost) .. band 3 (leftmost)
        bands_rtl = []
        for b in range(4):
            bx1 = int(round(pw - margin_x - b * cw))
            bx0 = int(round(pw - margin_x - (b + 1) * cw))
            bands_rtl.append((bx0, bx1))

        if mode == "p1_left2":
            active_bands = bands_rtl[2:4]  # leftmost 2 cols
        elif mode == "p51_right2":
            active_bands = bands_rtl[0:2]  # rightmost 2 cols
        else:
            active_bands = bands_rtl

        for (cno, script, chars_str), (bx0, bx1) in zip(col_defs, active_bands):
            col_ink = ink[:, bx0:bx1]
            boxes = segment_column_dp(col_ink, len(chars_str), bx0, 0, pad=5)
            for row_idx, box in enumerate(boxes, 1):
                all_slots.append(
                    {
                        "page": pno,
                        "col": cno,
                        "row": row_idx,
                        "bbox": box["bbox"],
                        "ink_ratio": box["ink_ratio"],
                        "empty": False,
                    }
                )

    payload = {
        "page_count": len(page_specs),
        "page_sizes": page_sizes,
        "slot_count": len(all_slots),
        "slots": all_slots,
    }
    (WORK_DIR / "boxes.json").write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Extracted 51 half-pages & segmented {len(all_slots)} slots -> {WORK_DIR / 'boxes.json'}")


if __name__ == "__main__":
    main()

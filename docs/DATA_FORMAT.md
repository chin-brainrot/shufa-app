# 資料格式

pipeline 輸出到 `web/public/data/`，App 只讀這個資料夾。全部是靜態檔案，沒有後端。

## 書體代碼

| 代碼 | 書體 |
|---|---|
| `kai` | 楷書 |
| `xing` | 行書 |
| `cao` | 草書 |
| `li` | 隸書 |
| `zhuan` | 篆書 |
| `wei` | 魏碑（日後擴充） |

## 輸出目錄結構

```
web/public/data/
├── meta.json                 版本號、更新時間、統計
├── authors.json              書法家（從 pipeline/authors.json 複製）
├── works.json                已完成的字帖清單（只列 status=done）
├── variants.json             異體字 / 繁簡對照
├── chars/
│   └── {CODE}.json           某字在所有字帖的單字清單；CODE = 大寫十六進位碼位，例如「永」= 6C38
├── works/{workId}/
│   ├── glyphs.json           整本字帖的單字序列（閱讀器用）
│   └── pages/p001.webp       整頁圖，長邊最大 2000px
├── glyphs/{workId}/
│   └── 0001.webp             單字圖，長邊最大 320px，檔名 = 4 位序號
└── sources.json              每張原圖的來源和授權
```

檔名一律用 ASCII（碼位、pinyin 代號、序號），避免中文路徑在不同系統出問題。

## meta.json

```json
{ "version": 3, "updated": "2027-01-05", "works": 1, "glyphs": 1087, "chars": 512 }
```

`version` 每次更新資料就加 1，App 用它判斷離線快取是否需要更新。

## works.json

```json
[
  {
    "id": "jiuchenggong",
    "title": "九成宮醴泉銘",
    "aliases": ["九成宮"],
    "author": "ouyang-xun",
    "compiler": null,
    "year": 632,
    "form": "碑",
    "scripts": ["kai"],
    "edition": "宋拓本",
    "pages": [ { "n": 1, "w": 1400, "h": 2000 } ],
    "glyphCount": 1087,
    "cover": "glyphs/jiuchenggong/0001.webp"
  }
]
```

`form`：`碑`（拓本，黑底白字）或 `墨跡`（白底黑字）或 `帖`（刻帖拓本）。

## chars/{CODE}.json

key 是 **釋文裡實際出現的字形**（例如字帖寫「爲」就存在 `7232.json`）。異體字合併由 App 用 `variants.json` 處理。

```json
{
  "char": "永",
  "glyphs": [
    { "id": "jiuchenggong-0123", "work": "jiuchenggong", "script": "kai", "page": 3, "seq": 123 }
  ]
}
```

圖片路徑由 id 推出：`glyphs/{work}/{seq 補足 4 位}.webp`。作者、字帖名從 `works.json` 查，不重複存。

## works/{workId}/glyphs.json

整本字帖的單字序列，閱讀器點字用。`bbox` 是在整頁圖（已縮放後的 webp）上的像素座標 `[x, y, w, h]`。

```json
{
  "work": "jiuchenggong",
  "glyphs": [
    { "seq": 1, "char": "九", "script": "kai", "page": 1, "bbox": [1210, 40, 150, 160] },
    { "seq": 2, "char": "成", "script": "kai", "page": 1, "bbox": [1210, 210, 150, 160], "hidden": true }
  ]
}
```

`hidden: true` 代表自動檢查判定為錯、殘缺或模糊。閱讀器仍會顯示釋文，但這個字不會出現在單字搜尋結果，`chars/` 也不收錄。

## variants.json

分兩層處理異體字與簡繁通查，避免「一簡對多繁」造成正體查字污染或集字誤代換：
- `groups`：雙向等價之碑刻／正字異體字與一對一簡繁組（例如 `["為", "爲", "为"]`、`["群", "羣"]`、`["明", "眀"]`）
- `s2t`：單向「一簡對多繁」擴展表（僅當輸入簡體字如 `"发"`、`"历"`、`"钟"` 或簡繁兼字如 `"后"`、`"丑"` 時單向展開至正體目標，查正體「發」「醜」「後」絕不混入「髮」「丑」「后」）

```json
{
  "groups": [
    ["為", "爲", "为"],
    ["群", "羣"],
    ["禮", "礼"]
  ],
  "s2t": {
    "发": ["發", "髮"],
    "历": ["厯", "歷", "曆"],
    "丑": ["醜"]
  }
}
```

只收錄與目前已收錄字帖字集有交集的項目，控制檔案大小。

## 外部 CDN / Cloudflare R2 圖庫分離（突破 GitHub Pages 1 GB 上限）

前端支援建置環境變數 `VITE_DATA_BASE_URL`（預設為站內 `./data/`）：
1. 以 `python pipeline/scripts/sync_r2.py --print-cors` 取得 R2 CORS 設定，並以 `sync_r2.py --tool rclone --dest r2:<bucket>` 同步 `web/public/data/`（圖片與索引長效快取，`meta.json` 最後上傳並設 `no-cache`）。
2. 於 GitHub Actions Repository Variables 設定 `VITE_DATA_BASE_URL=https://<你的-r2-網域>`，部署工作流程即會自動指向外部 CDN 並略過打包 `dist/data/`。

## sources.json

```json
[
  {
    "work": "jiuchenggong",
    "page": 1,
    "url": "https://commons.wikimedia.org/wiki/File:...",
    "license": "Public domain",
    "holder": "",
    "retrieved": "2027-01-03"
  }
]
```

## pipeline 中間產物（不進 git）

```
pipeline/raw/{workId}/          原始下載圖
pipeline/work/{workId}/
├── text.txt                    釋文（只含要收錄的字，按書寫順序；千字文每行前加 [kai] / [cao]）
├── boxes.json                  切字框（原圖座標）
├── sheets/sheet-001.png        給 agent 看的對照表，每張 50–100 字，每格下方標預期字和序號
└── review.json                 檢查結果：{ "hidden": [12, 87], "notes": {...} }
```

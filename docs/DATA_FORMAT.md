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

把繁體、簡體、異體歸成同一組。App 搜尋時先把輸入字展開成整組，再逐一讀 `chars/{CODE}.json`。

```json
{
  "groups": [
    ["為", "爲", "为"],
    ["群", "羣"],
    ["禮", "礼"]
  ]
}
```

只收錄「至少一個成員在字帖中出現」的組，控制檔案大小。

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

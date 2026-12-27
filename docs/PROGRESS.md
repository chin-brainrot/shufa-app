# 進度

## 目前狀態

- **已完成階段**：0（建立專案）、1（跑通資料流程：《九成宮醴泉銘》）、2（App 第一版並部署到 GitHub Pages）
- **下一步**：階段 3，處理其餘楷書字帖（《顏勤禮碑》、《多寶塔碑》、《玄祕塔碑》、《雁塔聖教序》）

## 階段紀錄

### 階段 0：建立專案（2026-12-27）

- 建立 repo 結構：`docs/`、`pipeline/`、`web/`
- `pipeline/catalog.json`：11 本字帖的基本資料
- `pipeline/authors.json`：9 位書法家和別名
- `docs/DATA_FORMAT.md`：pipeline 輸出格式
- Python 虛擬環境：`pipeline/.venv`（套件見 `requirements.txt`）
- GitHub repo：https://github.com/chin-brainrot/shufa-app（公開，branch `main`）
- 注意：`gh` 和 `git push` 需要在 sandbox 外執行（讀取 keyring 和網絡）
- GitHub Pages 未啟用，在階段 2 部署時才設定（預計網址 https://chin-brainrot.github.io/shufa-app/）

### 階段 1：跑通資料流程 — 《九成宮醴泉銘》（2026-12-27）

- **來源**：Wikimedia Commons `File:NDL1145008 九成宮醴泉銘 - 海内第一唐拓本.pdf`（Public domain，日本國立國會圖書館藏）
- **釋文**：維基文庫《九成宮醴泉碑銘》並對照原拓本修正 1 處異文（「東觀漢記」非「紀」）與 1 處脫字（「出京師」無「於」字，並補回「眀聖」前闕格），共 1,108 字（含 44 個闕格 / 換行空格，合共 48 頁 × 3 欄 × 8 行 = 1,152 格）
- **Pipeline 腳本**（均在 `pipeline/scripts/`）：
  - `extract_pdf_halves.py`：從雙頁 PDF 裁切拓本半頁（共 48 頁，692–757 × 1930–2003 px）
  - `segment.py`：拓本白字投影切欄（由右至左 3 欄 × 8 行），產出 `boxes.json`
  - `align.py`：支援 `--use-slots` 逐格對齊 `text_slots.txt`，產出 `aligned.json`
  - `sheets.py`：每張 80 字產生 14 張對照表（`sheet-001.png`–`sheet-014.png`）
  - `export.py`：輸出 `web/public/data/`，並以 OpenCC + 碑刻異體表產生 `variants.json`
- **新增套件**：`pymupdf>=1.24`（已加入 `pipeline/requirements.txt`）
- **檢查結果**：逐張檢查全部 14 張對照表，隱藏 51 個白斑剝蝕 / 印章遮蔽的字，寫入 `pipeline/work/jiuchenggong/review.json`
- **輸出統計**（`web/public/data/`，總大小 9.5 MB）：
  - `works`: 1 本（`jiuchenggong`）
  - `glyphs`: 1,057 個可搜尋單字（另有 51 個標記 `hidden: true` 保留於閱讀器序列）
  - `chars`: 614 個不重複字元（`chars/{CODE}.json`）
  - `variants.json`: 225 組繁簡／異體對照
  - `pages`: 48 張 WebP（2.7 MB），`glyphs/`: 1,108 張 WebP（4.4 MB）

### 階段 2：App 第一版（2026-12-27）

- **前端架構**：`web/` 初始化 Vite 6 + Preact + TypeScript + `vite-plugin-pwa`
  - Hash routing（`#/`、`#/char/{字}`、`#/works`、`#/work/{workId}?page=&seq=`），相容 GitHub Pages 子路徑 `/shufa-app/`
  - PWA Service Worker 僅 precache App Shell（49.79 KiB），`data/*.json` 用 `StaleWhileRevalidate`、WebP 圖片用 `CacheFirst` 執行期快取
- **已實作功能**：
  - 單字搜尋（`CharSearchView`）：支援繁簡／異體字通查（`variants.json`）、按書體分組、多字輸入選取、單字放大彈窗（附米字格／九宮格／無格切換）並可跳轉至字帖閱讀器
  - 字帖搜尋（`WorksView`）：按書法家、別名、字帖名、版本搜尋及書體篩選
  - 字帖閱讀器（`ReaderView`）：整頁圖縮放（60%–250%）、頁碼切換與下拉跳頁、字框顯示開關、點字框顯示釋文與單字放大、底部本頁釋文列（可點選定位）、標記 `hidden: true` 之殘缺／模糊字提示
- **部署**：新增 `.github/workflows/deploy.yml` 並啟用 GitHub Pages（workflow 模式）
  - 網址：https://chin-brainrot.github.io/shufa-app/

## 階段 3 待辦（給下一個對話）

1. 依階段 1 流程處理其餘 4 本楷書字帖：
   - 顏真卿《顏勤禮碑》
   - 顏真卿《多寶塔碑》
   - 柳公權《玄祕塔碑》
   - 褚遂良《雁塔聖教序》
2. 輸出更新 `web/public/data/`（`meta.json` `version` 遞增）並推送觸發 GitHub Pages 自動重新部署

## 已知問題 / 待決定

- （暫無）

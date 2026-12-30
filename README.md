# 書法字帖 App（shufa-app）

自用的中文書法字帖查詢 PWA：按作者 / 字帖搜尋完整字帖，按字搜尋各書體單字。

## 給 AI agent 的說明

每次新對話開始，先讀：

1. `docs/PLAN.md`：整體計劃和分階段任務
2. `docs/PROGRESS.md`：目前進度，下一步要做什麼
3. `docs/DATA_FORMAT.md`：資料格式（pipeline 輸出和 web 讀取的約定）

完成工作後，**必須更新 `docs/PROGRESS.md`**。

## 目錄

```
shufa-app/
├── docs/                  計劃、進度、資料格式
├── pipeline/              Python 資料處理（下載、切字、配對、檢查）
│   ├── catalog.json       字帖清單（全部字帖的基本資料和處理狀態）
│   ├── authors.json       書法家資料（含別名，供搜尋）
│   ├── scripts/           處理腳本
│   ├── raw/               原始下載圖片（不進 git）
│   └── work/              中間產物，例如切字框、對照表（不進 git）
└── web/                   PWA 前端（Vite + Preact + TypeScript）
    └── public/data/       pipeline 的最終輸出，App 直接讀取（進 git）
```

## 開發環境

- Node 22、Python 3.11
- Python 套件：`cd pipeline && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt`
- 外部 CDN／Cloudflare R2 分離寄存（選用，突破 GitHub Pages 1 GB 上限）：執行 `pipeline/.venv/bin/python pipeline/scripts/sync_r2.py --help` 同步 `web/public/data/`，並設定環境變數 `VITE_DATA_BASE_URL=https://<r2-domain>` 建置前端。

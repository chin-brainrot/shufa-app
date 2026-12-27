# 進度

## 目前狀態

- **已完成階段**：0（建立專案）
- **下一步**：階段 1，用《九成宮醴泉銘》把資料流程跑通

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

## 階段 1 待辦（給下一個對話）

1. 在 Wikimedia Commons 找《九成宮醴泉銘》清晰完整的拓本，下載到 `pipeline/raw/jiuchenggong/`，記錄來源
2. 在維基文庫取得釋文，整理成 `pipeline/work/jiuchenggong/text.txt`（只保留碑文本身的字，順序與拓本一致）
3. 寫 `pipeline/scripts/segment.py`：拓本反白 → 二值化 → 直行投影切欄（由右至左）→ 欄內按字切
4. 寫 `pipeline/scripts/align.py`：把切字框按順序對應釋文，字數不符時報告
5. 寫 `pipeline/scripts/sheets.py`：輸出對照表
6. Agent 逐張看對照表，把錯的序號寫進 `review.json`
7. 寫 `pipeline/scripts/export.py`：輸出 `web/public/data/`（格式見 `DATA_FORMAT.md`），並產生 `variants.json`
8. 更新 `catalog.json` 狀態和本檔案

## 已知問題 / 待決定

- （暫無）

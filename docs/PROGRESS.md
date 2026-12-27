# 進度

## 目前狀態

- **已完成階段**：0（建立專案）、1（跑通資料流程：《九成宮醴泉銘》）、2（App 第一版並部署到 GitHub Pages）、3（其餘 4 本楷書字帖，含全部偏移修復與 OCR 覆檢）、4（行書 3 本＋《真草千字文》）、6（練字功能）、7（進階功能）
- **下一步**：進入階段 5，處理難度最高的 2 本行書字帖：懷仁《集王聖教序》與顏真卿《祭姪文稿》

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

### 階段 3：其餘楷書（2026-12-27）

- **新增 pipeline 腳本**：`pipeline/scripts/segment_columns.py`（逐欄切字，適用於行距不齊或含平抬空格的剪裱本拓本如《多寶塔碑》、《玄祕塔碑》）
- **已完成 4 本楷書字帖**（全部來自 Wikimedia Commons Public domain 拓本）：
  1. 顏真卿《顏勤禮碑》（`yanqinli`）：`初拓顏勤禮碑 上下冊`（`SSID-12999612 / 12999613`），110 頁 3×5 格 `--use-slots` 對位（含 1 處碑刻異文「具官」與 4 處平抬／空位），**1,617 個可視單字**（隱藏 9 個剝蝕／低墨量字）
  2. 顏真卿《多寶塔碑》（`duobaota`）：故宮博物院藏明拓本（`多宝塔碑.唐.颜真卿.书.明拓本.故宫博物院藏.pdf`），64 半頁逐欄 4×8 切字，**2,011 個可視單字**（隱藏 14 個低墨量／合刻「其一」至「其七」字）
  3. 柳公權《玄祕塔碑》（`xuanmita`）：日本國立國會圖書館藏 `NDL852279`，37 頁逐欄 6×6 切字，**1,216 個可視單字**（隱藏 22 個細碎／低墨量字）
  4. 褚遂良《雁塔聖教序》（`yanta-shengjiaoxu`）：日本國立國會圖書館藏 `NDL1139205`（含序與述聖記），124 半頁實測印刷格框 3×4 裁切，**1,412 個可視單字**（隱藏 10 個空白格）
- **輸出統計**（`web/public/data/`，總大小 **129 MB**）：
  - `works`: **5 本楷書全部完成**
  - `glyphs`: **7,313 個可搜尋單字**（階段 1 的 1,057 → 7,313）
  - `chars`: **1,812 個不重複字元**（`chars/{CODE}.json`）
  - `variants.json`: **632 組繁簡／異體對照**
  - `meta.json`: `version` 遞增至 `2`

### 階段 6：練字功能（2026-12-27，隨 `255bc13` 推送）

- **臨帖模式**（`PracticeView.tsx`、`GridOverlay.tsx`）：全螢幕單字顯示、米字格／九宮格／無格切換、深淺底色與字體大小調整（偏好寫入 `localStorage`）、螢幕常亮（Wake Lock）
- **收藏夾與練字清單**（`MineView.tsx`、`storage.ts`）：單字收藏與練字清單管理
- **集字**（`CollectView.tsx`）：輸入句子或對聯，支援書體篩選、指定書法家優先（缺字補同書體其他名家）、直排／橫排切換與匯出圖片

### 階段 7：進階功能（2026-12-27，隨 `255bc13` 推送）

- **拍照對比**（`CompareOverlay.tsx`）：拍照或選取圖片疊加在範字上，支援拖曳、雙指／滾輪縮放、旋轉、透明度與混色模式（正常／反相／濾色）
- **離線使用**（`offline.ts`）：單本字帖打包快取至 Cache Storage（圖片與 JSON），並顯示已快取容量統計
- **報錯與匯出**（`reports.ts`、`ReportSheet.tsx`）：標記 `wrong_char`／`bad_crop`／`blurry`／`other`，在本機隱藏錯字並可匯出 JSON 報錯清單

### 階段 4：行書與《真草千字文》＋顏柳 OCR 覆檢修復（2026-12-27）

- **新增防偏移工具鏈**（`pipeline/scripts/`）：
  - `align_anchored.py`：強制逐頁／逐欄錨點對位（`@page N`、`@col C [script]: ...`），防止單格錯誤跨頁連鎖偏移
  - `segment_scroll.py`：墨跡手卷逐欄切字（自動過濾朱印、支援忽略烏絲欄 `--col-margin`、動態規劃尋谷底切字）
  - `vision_ocr.m` ＋ `ocr_check.py`：呼叫 macOS 內建 `Vision` OCR 自動偵測連續不符區段與低匹配頁，匯出前自動報警
  - `process_zhiyong.py`：《真草千字文》51 半頁黑底拓片自動裁切與楷／草交替標記
- **已完成階段 4 共 4 本字帖**（全部逐張看過對照表）：
  1. 王羲之《蘭亭序》（`lantingxu`，唐馮承素神龍本）：4 頁 28 行逐行錨點對位，**322 個可視單字**（4 張對照表零錯誤，略過第 25 行塗改墨塊）
  2. 蘇軾《黃州寒食帖》（`hanshitie`，台北故宮墨跡本，僅蘇軾本文）：3 頁 17 行逐行錨點對位，**123 個可視單字**（2 張對照表零錯誤）
  3. 米芾《蜀素帖》（`shusutie`，台北故宮絹本烏絲欄）：7 頁 71 行逐行錨點對位，**593 個可視單字**（8 張對照表全檢，隱藏 42 個連筆／烏絲欄干擾字）
  4. 智永《真草千字文》（`zhiyong-qianziwen`，台北故宮 `NPM-故帖000004` CC BY 4.0）：51 半頁逐頁逐欄對位，**1,976 個可視單字**（985 楷書＋991 草書，20 張對照表全檢其中 17 張零錯誤，隱藏 24 個欄頂白斑字）
- **顏真卿與柳公權 Vision OCR＋對照表覆檢修復**：
  - ✅ **《顏勤禮碑》**（`yanqinli`）：Vision OCR 再抓出 4 處殘餘碑文增脫偏移（`p12`「齊書黃門傳云…踰岷將」、`p37–39`「以君與監…蕭鈞讚」、`p47–74`「殷臮」／「敦雅有蘊藉」、`p104–106`「元淵溫之」／「有裕則」），全數修正並隱藏 13 個剝蝕字，**1,614 個可視單字**
  - ✅ **《多寶塔碑》**（`duobaota`）：Vision OCR 覆檢全 64 頁零偏移，抽查確認 **2,008 個可視單字**（隱藏 10 個合刻／末行字）
  - ✅ **《玄祕塔碑》**（`xuanmita`）：針對 `NDL852279` 多頁半高裁切缺行問題，以 Vision OCR 單調動態規劃建立 37 頁逐頁逐欄 `anchored_text.txt` 並逐格檢完 16 張對照表，**1,108 個可視單字**（隱藏 112 個半頁裁切／局部缺字框），跨頁偏移歸零
- **最新輸出統計**（`web/public/data/`，總大小 **154 MB**，`meta.json` `version: 5`）：
  - `works`: **9 本字帖**（楷書 5 本＋楷草 1 本＋行書 3 本）
  - `glyphs`: **10,259 個可搜尋單字**
  - `chars`: **2,248 個不重複字元**
  - `variants.json`: **780 組繁簡／異體對照**

## 階段 5 待辦（給下一個對話）

1. 處理難度最高的 2 本行書字帖（沿用逐頁／逐欄錨點對位＋OCR 覆檢＋對照表全檢流程）：
   - 懷仁《集王聖教序》（`jiwang-shengjiaoxu`，約 1,900 字）
   - 顏真卿《祭姪文稿》（`jizhiwengao`，約 230 字，塗改字以 `_` 略過或隱藏）
2. 輸出更新 `web/public/data/` 並推送觸發 GitHub Pages 自動重新部署

## 已知問題 / 待決定

- 階段 3 全部 5 本楷書（含顏真卿、柳公權、褚遂良）與階段 4 全部 4 本字帖皆已通過對照表／OCR 覆檢且無跨頁偏移
- 《雁塔聖教序》（`yanta-shengjiaoxu`）已新增 `fix_yanta_grid.py`，改為逐頁偵測 4 條直線＋5 條橫線印刷格框重切全部 124 半頁，修正後半冊（p59–p124）切框偏左裁到筆畫之問題
- 《玄祕塔碑》`NDL852279` 原本有數頁掃描半高裁切（缺字處已隱藏）；日後若找到更完整高解析拓本可替換重切

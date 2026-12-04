# 五結大腸麵線點餐 v3

[直接開啟點餐](https://taiwanape.github.io/Pos-v3/)

獨立的新版，與 [Pos](https://github.com/taiwanape/Pos)、[Pos-v2](https://github.com/taiwanape/Pos-v2) 分開部署，不更動它們。

## 為什麼用原生網頁而不是 Godot

| | Godot 版 | v3 |
|---|---|---|
| 首次下載 | 約 53 MB（未壓縮的 wasm＋pck） | 約 1.2 MB，其中語音 0.86 MB 在背景載入 |
| 需求 | WebGL 2、WebAssembly | 一般 Safari，ES5 語法、flexbox |
| 觸控捲動、字型、列印 | 自行實作 | 瀏覽器原生 |
| 語音 | 需跨過引擎輸入佇列解鎖 | 在點擊事件內直接播放 |

沒有框架，也不需要建置：改完檔案推上 `main` 就是新版。

## 收銀操作

- 煎類卡片右側「＋蛋」直接點加蛋的一份。
- 「收 $100／$500／$1000」：收整張鈔票直接結帳並顯示找零；其他金額用「輸入現金」。
- 點錯或客人取消：在結帳畫面或購買紀錄打開該筆，按「作廢」。作廢的單不算營收與銷售統計、取餐號不重用，可再按「恢復訂單」。CSV 的「作廢」欄有時間的就是作廢單，加總時請排除。
- 紀錄只存在這台裝置。前一天之後還沒存備份時，上方會出現黃色「該備份了」，按一下就下載備份檔（iPad 在「檔案」App 的「下載項目」）。

## 舊紀錄

所有紀錄存在「當時使用的裝置＋瀏覽器」。

- **同一裝置、同一瀏覽器**：右上角「購買紀錄」→「備份／舊紀錄」→「匯入找到的舊紀錄」。三個舊版同在 `taiwanape.github.io`，新版能直接讀取。舊版資料只讀不改，重複匯入會自動略過。
- 當天已匯入舊訂單時，取餐號接著當天最大號編；隔天從 001 開始。
- **換裝置／換瀏覽器**：先在舊裝置用新版匯入，再「存備份檔」，到新裝置選檔匯入。也接受第二版 CSV、Godot 版 CSV、Windows Godot 版的 `wujie-pos-orders.json`。
- 原版的 CSV 匯出有缺陷：內容中的 `#` 會讓檔案在第一筆就被截斷，請改用上面的同瀏覽器匯入。
- iPad 的「加入主畫面」可能使用與 Safari 不同的儲存空間。請固定用同一種方式開啟。
- 清除 `taiwanape.github.io` 的網站資料會同時清掉所有版本的紀錄；請定期存備份檔。
- 切換到新版後請停用舊版點餐，兩邊的取餐號不會互相同步。

## 檔案

- `menu.json`：品項、價格、順序、加蛋規則，與 Godot 版相同的檔案。
- `app.js` 介面與結帳；`store.js` IndexedDB；`voice.js` 語音；`legacy.js` 舊紀錄與 CSV；`sw.js` 離線快取。
- 改版後請把 `sw.js` 的 `VERSION` 加一。店裡的平板重新開啟頁面一到兩次後會換成新版。
- `assets/voice/` 沿用 Godot 版的 Door Chow 女聲（ElevenLabs）原檔；餐點圖由 Godot 版的圖縮小。

## 測試

`node tests/e2e.mjs chrome`（需要 Playwright）。GitHub Actions 另在 macOS 上用 Playwright WebKit 跑同一套測試，並用真正的 Safari 操作線上版：點餐、首次出聲、結帳、重整後查回、修改。iPad 模擬器只檢查版面與自動播放限制，因為 safaridriver 無法在模擬器產生點擊（空白頁對照組也一樣）。

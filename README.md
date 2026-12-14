# エルマ (Elma)

沿著譜，慢慢走一段路。給自己用的琴譜本，PWA，手機、平板、電腦共用。

名字取自ヨルシカ《エルマ》：順著日記和信，把旅程重新走一遍。練琴也是沿著譜再走一次。

## 第一階段包含

- **譜庫**：分類（自訂封面、一首可放多個分類）、智慧分類（最愛、練習中、想練、已會、很久沒練）、難度 1–5、練習狀態。
- **匯入**：PDF、圖片（多張合成一份，可調順序）、拍照掃描（自動調成掃描的樣子）。電腦和 iPad 可直接把檔案拖進視窗，一次匯入很多份。
- **搜尋與篩選**：曲名、讀音（輸入 `haru` 找得到 はるどろぼう）、作曲者、編曲者、出處、標籤；難度、調性（大調／小調、升降記號數）、拍號、練習狀態、速度範圍、最後練習時間、頁數。
- **看譜**：點左右兩側或滑動翻頁，支援藍牙翻頁踏板（方向鍵、PageUp／PageDown）；平板橫放雙頁；手機橫放改成往下捲；記住每首停在哪一頁。
- **首頁**：繼續練習、最近開啟、今日的日記。
- **日記**：每天練了哪些曲子、多久（打開琴譜超過 30 秒才算）。
- **深色／淺色**：米白紙與夜空兩種主題，只在「設定」切換；深色模式琴譜紙也會變成夜空色（可關）。
- **離線**：全部資料存在裝置的 IndexedDB，沒網路也能用。
- **雲端同步**：Supabase（登入、資料表、檔案儲存）。手機存的譜，平板登入同一帳號就看得到。

之後的階段：標註、匯出、節拍器（第二階段）；辨識成 MusicXML、播放、移調、編輯音符（第三階段）；跟彈翻頁、練習模式、MIDI（第四階段）。資料模型已經預留這些欄位。

## 安裝到 iPhone／iPad

1. 用 Safari 打開網址。
2. 分享 › 加入主畫面。
3. 從主畫面的エルマ圖示打開。加到主畫面後，iOS 不會自動清掉它的資料。

## Supabase 設定（只做一次）

1. Supabase 後台 › **SQL Editor** › New query，貼上 [`supabase/migrations/0001_elma_sync.sql`](supabase/migrations/0001_elma_sync.sql) 全部內容 › **Run**。
2. **Authentication › URL Configuration**：Site URL 填 App 的網址（GitHub Pages 開好之後的網址）。
3. 在 App 的「設定 › 雲端同步」建立帳號，點確認信裡的連結，再回 App 登入。
4. 建好自己的帳號後，到 **Authentication › Sign In / Providers** 關掉 **Allow new users to sign up**，這樣別人就不能在你的 Supabase 註冊。

App 用的是 publishable key（設計上就是公開的，會出現在網頁裡）。每一筆資料和檔案都有 Row Level Security，只有登入的本人讀得到。**不要**把 `service_role`／secret key 放進這個 repo。

免費方案 7 天沒有流量會暫停，`.github/workflows/supabase-keepalive.yml` 每 3 天會呼叫一次 `keepalive()` 讓它保持醒著。

## 部署

推到 `main` 後，`.github/workflows/deploy.yml` 會測試、建置並發布到 GitHub Pages。第一次要到 repo 的 **Settings › Pages › Source** 選 **GitHub Actions**。

## 開發

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # 單元測試
npm run build      # 型別檢查 + 建置到 dist/
npm run icons      # 從 public/favicon.svg 重新產生 App 圖示（需要 Playwright）
```

### 結構

```
src/
  lib/          資料模型、IndexedDB、搜尋、PDF、圖片處理、匯入
  lib/sync/     Supabase 同步
  components/   共用元件、匯入、分類、看譜的頁面元件
  pages/        首頁、譜庫、搜尋、琴譜、日記、節拍器、設定
supabase/       資料庫 SQL
```

同步的做法：每台裝置都有完整的資料，離線也能用。登入後，資料以 `records` 一張表存（`kind` + `id` + `data` jsonb），新的資料種類不用改資料表。每筆有 `updated_at`，最新的修改會留下來；伺服器上的觸發器會拒絕比較舊的上傳。PDF、頁面圖片、縮圖、封面放在私有的 Storage bucket `elma`。

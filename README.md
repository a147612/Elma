# エルマ (Elma)

沿著譜，慢慢走一段路。給自己用的琴譜本，PWA，手機、平板、電腦共用。

名字取自ヨルシカ《エルマ》：順著日記和信，把旅程重新走一遍。練琴也是沿著譜再走一次。

## 第一階段包含

- **譜庫**：分類（自訂封面、一首可放多個分類）、智慧分類（最愛、練習中、想練、已會、很久沒練）、難度 1–5、練習狀態。
- **匯入**：PDF、圖片（多張合成一份，可調順序）、拍照掃描（自動調成掃描的樣子）。電腦和 iPad 可直接把檔案拖進視窗，一次匯入很多份。
- **搜尋與篩選**：曲名、讀音（輸入 `haru` 找得到 はるどろぼう）、作曲者、編曲者、出處、標籤；難度、調性（大調／小調、升降記號數）、拍號、練習狀態、速度範圍、最後練習時間、頁數。
- **看譜**：點左右兩側或滑動翻頁，支援藍牙翻頁踏板（方向鍵、PageUp／PageDown）；平板橫放雙頁；手機橫放改成往下捲；每次打開都從第 1 頁（第 1 小節）開始，播完整首自動翻回開頭；同一次打開時切換樂譜｜原譜會留在原位。
- **首頁**：上次練習（這首最近 7 天練了幾天、多久）、最近開啟、今日的日記。
- **日記**：每天練了哪些曲子、多久（打開琴譜超過 30 秒才算）。
- **深色／淺色**：米白紙與夜空兩種主題，只在「設定」切換；深色模式琴譜紙也會變成夜空色（可關）。
- **離線**：全部資料存在裝置的 IndexedDB，沒網路也能用。
- **雲端同步**：Supabase（登入、資料表、檔案儲存）。手機存的譜，平板登入同一帳號就看得到。

## 第二階段包含

- **標註**：在 PDF／圖片琴譜上直接標，原檔不會被改動。工具有手寫筆（Apple Pencil 有壓力感應）、螢光筆、重點框（可加一行標籤）、指法 1–5、音名、文字、修正帶、橡皮擦、圈選（移動或刪除），可以復原／重做。
  - 每一層（指法、重點、手寫、修正帶）都能在譜上方單獨開關；音名可切換 ドレミ／Do Re Mi／C D E／關閉，預設日文。
  - 用過 Apple Pencil 之後會自動變成「只用筆畫」：筆寫字，手指照常翻頁；可在工具列關掉。
  - 標註跟著雲端同步。兩台裝置離線時改了同一頁，上線後兩邊的筆畫都會留下（逐筆合併）。
- **簡單版**：另存一份副本，原譜不會被改掉。在副本上用修正帶遮掉不彈的音，再用手寫筆寫上簡單的彈法。原譜和簡單版在「資訊 › 版本」互相切換。
- **匯出**：PDF 或 PNG，全部頁或目前這頁，可選要包含哪些標註。PDF 琴譜會保留原本的向量品質，標註疊在上面；手機和平板用分享選單存到「檔案」或「照片」。
- **節拍器**：
  - 獨立節拍器：拍號（含 6/8、7/8 等）、細分拍、重音（點圓點切換）、5 種音色、音量、點擊測速、漸進加速。iPhone 靜音開關打開時也會響。
  - 跟著琴譜：照曲子的速度和拍號打拍子，用百分比調快慢（±5%），可加預備小節；在看譜時從下方「節拍」打開，不用離開琴譜。

## 第三階段包含

- **樂譜辨識（OMR）**：PDF 或照片琴譜可以轉成「可播放的樂譜」。辨識用 [Audiveris](https://github.com/Audiveris/audiveris)（開源，AGPL-3.0，原封不動地當成獨立程式執行），跑在這個 repo 的 GitHub Actions（[`.github/workflows/omr.yml`](.github/workflows/omr.yml)），免費、不用另外開帳號。一頁譜大約 20 秒，加上排隊和準備，通常 2–4 分鐘。拍照的譜會先經過 [`scripts/omr/photo.py`](scripts/omr/photo.py) 整理成像掃描檔：拉平陰影和光線、找出每一行五線譜把彎掉或歪掉的譜行拉直、修正拍照斜角（離鏡頭遠的譜比較小），再放大到 Audiveris 最準的線距（約 22 像素）；向量 PDF 和本來就清楚的掃描檔不動。Audiveris 辨識完，[`scripts/omr/fixup.py`](scripts/omr/fixup.py) 會對照原譜圖片再修一輪：用 Tesseract 重讀和弦名稱（英文）、日文歌詞（每段一音一字）和速度，補回漏掉的附點，拿掉被誤認成記號的歌詞筆畫，找出 𝄋 Segno、To Coda、D.S.／D.C.、𝄌 Coda、Fine 這些跳記號，並把跨行斷開的第 1 結尾接回去。最後 [`scripts/omr/merge.py`](scripts/omr/merge.py) 把辨識被拆開的部分接回一份鋼琴譜：某一行左右手沒被認成同一組時，會變成兩個單行聲部，這裡合回上下兩行；整份譜被切成好幾段時也接起來；拍照的譜小節號照順序重新編（Audiveris 遇到節奏認錯的小節會把它當成弱起或半小節，後面的號碼就跟著跑掉）。辨識不出來的譜維持圖片模式，看譜、標註、節拍器照常用。已經轉好的譜可以在「琴譜資訊」重新辨識。
- **直接匯入 MusicXML**（`.musicxml`、`.mxl`、`.xml`）：MuseScore 等軟體匯出的檔案最準，不用辨識。
- **可播放的樂譜**：用 [Verovio](https://www.verovio.org)（LGPL-3.0）在手機、平板、電腦上各自重新排版。
  - 播放（平台鋼琴音色）：照反覆記號、1.、2. 結尾與跳記號（D.S.、D.C.、To Coda、Fine）的順序、力度（pp–ff、漸強漸弱）、rit.／a tempo、延長記號、踏板、跳音、重音；正在響的音會亮起來，翻頁跟著走；長按小節從那裡開始播。
  - 速度 40–150%、移調 ±6 個半音（譜、音名、播放一起換）、只播右手或左手。
  - 自動音名：ドレミ／Do Re Mi／C D E／關閉，跟著移調。歌詞可以開關。
  - 手機橫放：一行 4 小節、兩行一起看，或「放大一行」；播放時自動捲動。
  - 點譜上的記號（力度、rit.、反覆、踏板…）會說明播放怎麼處理它。
  - 標註（手寫、指法、文字…）跟著小節走，換手機、平板或移調重新排版也不會跑掉。
- **編輯音符**：修正辨識錯誤（音高、升降記號、時值、刪除、新增和音）、隱藏／顯示和弦裡的音、只留最高音或最低音、力度與漸強漸弱、rit.、a tempo、延長記號、踏板、反覆記號、跳記號（𝄋、D.S.、𝄌 Coda…，改了播放順序就跟著變）、連結線、歌詞（可以貼上一整段，自動一音一字填進去）。可以復原，也能一鍵還原成辨識時的樣子。
- **匯出可播放的樂譜**：「琴譜資訊 › 匯出 PDF／圖片」照 A4 紙重新排版（第一頁有標題、作曲者，每頁有頁碼），可選音名、歌詞、標註，目前的移調也一起套用；PDF 300 dpi，PNG 長邊 2400 像素。
- **MusicXML 譜的縮圖**：直接匯入 MusicXML 的譜沒有原譜圖片，譜庫會用排版好的第一頁當縮圖（背景自動產生，會跟著同步）。
- **簡單版（自動）**：可播放的樂譜一鍵隱藏全部和音，只留旋律與低音，另存成簡單版。

### 樂譜辨識的一次性設定

1. App 的「設定 › 雲端同步」登入（辨識時樂譜會暫存在自己的 Supabase 空間，完成後刪掉）。
2. 「設定 › 樂譜辨識 › GitHub 權杖」：照畫面上的步驟建立一個 fine-grained token，只給這個 repo 的 **Actions: Read and write**，貼上後按「檢查並儲存」。權杖會跟著雲端同步到其他裝置。
3. 之後匯入 PDF 或照片就會自動辨識（可在設定關掉），也可以在琴譜上方點「♪ 轉成可播放」。

### 授權與來源

- 鋼琴音色：[Salamander Grand Piano](https://archive.org/details/SalamanderGrandPianoV3) V3，Alexander Holm 錄製，[CC BY 3.0](https://creativecommons.org/licenses/by/3.0/)（取 30 個音，經 [Tone.js audio](https://github.com/Tonejs/audio) 轉成 mp3），放在 `public/samples/piano/`。
- 樂譜排版與播放時間：Verovio（LGPL-3.0），以 npm 套件 `verovio` 載入、在 Web Worker 執行。
- 樂譜辨識：Audiveris 5.11.0（AGPL-3.0）、Tesseract（Apache-2.0）與 Tesseract 語言資料（Apache-2.0），只在 GitHub Actions 上下載執行，不包含在 App 裡。

## 看懂這首與樂理本

エルマ（Claude）透過連線分析一首可播放的樂譜，App 把結果拆成看得懂、練得到的小塊。

- **看懂這首**：手機在看譜上方的「樂譜｜原譜｜看懂」切換，電腦和平板是側邊欄的「看懂」分頁。最上面是一句話說這首其實由幾種段落組成，接著是段落地圖（同一種段落同一個顏色）、這首用到的積木（和弦進行、旋律動機、節奏），最後是固定 5 步的練習順序。
- **積木**：每一塊有鍵盤圖或節奏格、▶ 試聽、是什麼、怎麼記、出現在哪幾小節、別首也有。和弦用級數 1–7 加和弦名稱，羅馬數字只放在「正式名稱」那一行。
- **譜上的「樂理」圖層**：在圖層列打開，和弦（級數＋名稱）標在譜上方，積木括線標在下方，右手動機用虛線框；點一下打開那塊積木。手機橫放只顯示和弦與括線。
- **練這一步／練這一塊**：自動帶入 A–B 小節、左右手、降速（照步驟慢慢加快），上方出現提示條；按「練好了」記到當天的日記，練完會還原原本的設定。
- **練過了沒，只有你自己按**：每塊積木的狀態「還沒練／練過／熟了」只在積木說明、樂理本或「全部標成練過」由你按，匯入、分析、練完一步都不會自動改。跟彈時某塊積木的小節連續兩天彈對 9 成以上，エルマ 會提醒你可以標成熟了（可以按「先不要」）。
- **樂理本**：日記分頁上方切換。依和弦進行／旋律／節奏列出所有學過的積木、每首分析了幾塊、還沒分析的譜；點進去看同一塊積木在每首歌的調上長什麼樣子。
- **首頁卡片**：エルマ 分析完一首新歌，首頁會出現一張卡片，看過就收起來。
- 分析、樂理本、狀態都跟著雲端同步和雲端硬碟備份。分析之後樂譜重新辨識、小節數變了或又修了 10 處以上，「看懂」會提醒可以請 Claude 再看一次。

## Claude 連線（エルマ MCP）

讓 Claude 直接使用エルマ：在 Claude 的對話裡傳 PDF 或照片請它匯入（自動辨識、填好曲名、作曲者、調號、難度、分類），請它對照原譜修正辨識錯誤，或建議指法和練習重點。

- **建議不會動到你自己的標註**：Claude 的指法和重點放在獨立的「エルマ 建議」圖層（綠色虛線），點一下可以逐項接受或刪除，琴譜資訊裡也能一次全部接受／刪除。
- **修正直接寫進樂譜**：和自己在 App 裡改一樣算進「已修」，可以復原成辨識時的樣子。App 下次同步就會看到。
- **安全**：連結是「伺服器網址＋一長串隨機權杖」。Supabase 只存權杖的 SHA-256，連結只在建立時顯示一次；在 App 刪掉連結，Claude 就立刻不能用。伺服器在 Supabase 上用專案自己的 service key（Supabase 自動提供，不會出現在任何地方），每個查詢都鎖在權杖主人的資料。

伺服器程式在 [`src/mcp/`](src/mcp/)（跟 App 共用樂譜程式，一起測試），用 `npm run mcp:build` 打包到 `supabase/functions/elma-mcp/`，由 [`.github/workflows/deploy-mcp.yml`](.github/workflows/deploy-mcp.yml) 部署成 Supabase Edge Function，並建立資料表 [`mcp_tokens`](supabase/migrations/0002_mcp.sql)。Claude 開始的辨識用同一個 OMR workflow，多帶 `extra: mei`，辨識機器會用 App 的程式直接轉好可播放的譜。

### 一次性設定

1. **Supabase 存取權杖**：Supabase 後台右上頭像 › **Account preferences › Access Tokens › Generate new token**，只選エルマ這個專案，權限給 **Edge Functions：Read and write**、**Database：Read and write**、**Project settings：Read only**。複製權杖（`sbp_` 開頭）。
2. **存進 GitHub（只有 main 能用）**：repo 的 **Settings › Environments › New environment**，名稱 `supabase` › **Deployment branches and tags** 選 **Selected branches and tags** › 加 `main` › **Add environment secret**：名稱 `SUPABASE_ACCESS_TOKEN`，值貼上權杖。
3. **部署**：**Actions › Deploy エルマ MCP › Run workflow**（之後改到伺服器程式會自動部署）。綠勾就完成了。
4. **建立連結**：App 的「設定 › Claude 連線 › 建立連結」，複製網址（只顯示這一次）。
5. **加到 Claude**：在電腦上打開 claude.ai（或 Claude 桌面版）› **設定 › 連接器 › 新增自訂連接器**，名稱 `エルマ`，網址貼上剛剛的連結。加好之後，手機上的 Claude 也能用。
6. 辨識還需要「設定 › 樂譜辨識 › GitHub 權杖」（上面那一節），Claude 匯入或重新辨識都用它。

### Claude 能用的工具

| 工具 | 做什麼 |
| --- | --- |
| `list_scores`、`get_score` | 找譜、看資訊和結構（小節數、反覆、跳記號、播放順序） |
| `update_score` | 改曲名、作曲者、調號、難度、分類、標籤… |
| `read_music`、`edit_music` | 逐小節讀音符、歌詞、記號，修正音高、時值、連結線、歌詞、反覆、跳記號…；亂掉的小節可以整行重寫，也能改拍號、譜號、調號、補回漏掉的小節。一次多項，全部成功才存 |
| `make_version` | 把譜的一部分另存成新譜（剪輯版），例如 TV 版、只有副歌；照列出的小節順序一路彈下去，原譜不動 |
| `prepare_upload`、`import_score` | 上傳 PDF／照片（或給網址）建立新譜，順便辨識 |
| `recognize_score`、`check_recognition` | 重新辨識、等結果 |
| `suggest`、`list_suggestions`、`remove_suggestions` | 指法與重點建議（エルマ 建議圖層） |
| `get_score_file` | 拿原譜的暫時下載連結，對照用 |
| `get_theory_book` | 讀樂理本：所有積木（固定的 id，同一個概念不會有兩個名字）和你標的狀態 |
| `get_analysis`、`save_analysis` | 讀寫一首譜的「看懂這首」分析：段落、積木、和弦、5 步練習；不會改到你標的狀態 |

之後的階段：跟彈翻頁、練習模式、MIDI（第四階段）。

## Google 雲端硬碟備份

雲端同步之外，另外在你自己的 Google 雲端硬碟留一份備份。連接一次之後就在雲端自動跑，手機不用開著。

- **備份什麼**：原譜（PDF／圖片）、可播放樂譜、標記、分類和封面、每首的設定、練習日記、看懂這首的分析和樂理本。不包含「設定」裡的權杖（例如 GitHub 權杖）。
- **放在哪裡**：雲端硬碟的「エルマ 備份」資料夾。每次備份是一個 `エルマ 備份 2026-12-17 05.30.json`（全部資料），琴譜檔放在「琴譜檔案」子資料夾，用曲名命名（`Butter-Fly · 原譜.pdf`），每個檔案只存一次，所有備份共用。
- **多久一次**：Supabase 每 10 分鐘檢查一次，琴譜庫有變動、而且距離上次備份超過 20 小時就備份；「立即備份」隨時可以按。第一次備份檔案多時會分幾段完成。
- **留多久**：最近 3 天的每一份、30 天內每天一份、更早的每月一份（兩年）。沒有任何備份用到的琴譜檔會一起清掉。
- **還原**：「設定 › 資料與備份 › Google 雲端硬碟備份」選一份 ›「找回刪掉的」（只把之後刪掉的琴譜、分類、標記找回來）或「整個回到這一天」（改過的內容換回那天的樣子，之後新增的留著）。還原前會先備份現在的狀態；還原寫進雲端，每台裝置同步一次就看到。
- **權限與安全**：只要求 `drive.file`，エルマ只看得到自己建立的檔案。Google 給的長期權杖用 `GOOGLE_CLIENT_SECRET` 加密後存在資料表 `drive_backup`（沒有任何 App 能讀的權限，只有伺服器能讀）。隱私權政策：[`public/privacy.html`](public/privacy.html)。
- **Supabase 不見了也能救**：新的 Supabase 專案照這份 README 設定好、用同一個 Google 用戶端重新連接，伺服器會找回原本的「エルマ 備份」資料夾和所有備份，再從那裡還原。

伺服器程式在 [`src/backup/`](src/backup/)，用 `npm run mcp:build` 打包到 `supabase/functions/elma-backup/`，和 Claude 連線一起由 `deploy-mcp.yml` 部署，並建立資料表與排程（[`0003_drive_backup.sql`](supabase/migrations/0003_drive_backup.sql)，用 pg_cron + pg_net）。

### 一次性設定（Google Cloud）

用要放備份的那個 Google 帳號：

1. [建立專案](https://console.cloud.google.com/projectcreate)（例如 `Elma`），到 [Google Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com) 按「啟用」。
2. [Google 驗證平台](https://console.cloud.google.com/auth/overview) ›「開始使用」：應用程式名稱 `エルマ`、支援與聯絡信箱、目標對象「外部」。
3. **品牌**：首頁 `https://a147612.github.io/Elma/`、隱私權政策 `https://a147612.github.io/Elma/privacy.html`，授權網域加 `a147612.github.io` 和 `fbevojexwmqkoxurnlpw.supabase.co`。
4. **資料存取**：新增範圍 `https://www.googleapis.com/auth/drive.file`。
5. **目標對象 › 發布應用程式**。按不下去的話，在「測試使用者」加自己：也能用，但 Google 會每 7 天讓連線失效，App 會提醒重新連接。
6. **用戶端 › 建立用戶端**：「網頁應用程式」，已授權的重新導向 URI：`https://fbevojexwmqkoxurnlpw.supabase.co/functions/v1/elma-backup/oauth`。
7. 把用戶端 ID 和密鑰存到 Supabase › **Edge Functions › Secrets**：`GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET`（不用重新部署）。
8. App 的「設定 › 資料與備份 › Google 雲端硬碟備份 › 連接」。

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

### 新版本怎麼換上

已經打開的エルマ會在背景下載新版本，挑不打擾的時機自己換上（重新載入一次），換好後底下會出現「已更新到 vX」。規則在 [`src/lib/appUpdate.ts`](src/lib/appUpdate.ts)：打開或切回來 10 秒內還沒碰畫面、換頁、或 1 分鐘沒動時才換；琴譜開著、節拍器在響、有面板開著、正在打字、匯入／上傳／備份／同步進行中時不換。各功能用 [`src/lib/busy.ts`](src/lib/busy.ts) 登記自己正在忙。

**每次發布都要寫更新紀錄**：把 `package.json` 的版本號加一，並在 [`src/changelog.ts`](src/changelog.ts) 最上面加一筆同樣版本號的紀錄，用一兩句白話寫 Luke 在 App 裡感覺得到的改動（只改 Claude 連線、辨識伺服器這類幕後的部分時，`notes: []`，不會列出來）。測試會檢查這件事。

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
  lib/          資料模型、IndexedDB、搜尋、PDF、圖片處理、匯入、匯出
  lib/annot/    標註：資料、合併、幾何、繪製、工具狀態
  lib/metronome/節拍器：拍號、音色合成、排程引擎
  lib/sync/     Supabase 同步
  mcp/          エルマ MCP 伺服器（Claude 連線；打包成 Supabase Edge Function）
  backup/       Google 雲端硬碟備份伺服器（打包成 Supabase Edge Function）
  components/   共用元件、匯入、分類、看譜的頁面元件、標註、節拍器
  pages/        首頁、譜庫、搜尋、琴譜、日記、節拍器、設定
supabase/       資料庫 SQL
```

標註存成 `annotation` 記錄，一頁一筆（id 是 `琴譜id:頁碼`），座標以頁寬 1000 為單位，所以在任何螢幕上位置都一樣。每一筆筆畫有自己的時間戳和刪除標記，同步時兩邊合併而不是整頁覆蓋。

同步的做法：每台裝置都有完整的資料，離線也能用。登入後，資料以 `records` 一張表存（`kind` + `id` + `data` jsonb），新的資料種類不用改資料表。每筆有 `updated_at`，最新的修改會留下來；伺服器上的觸發器會拒絕比較舊的上傳。PDF、頁面圖片、縮圖、封面放在私有的 Storage bucket `elma`。

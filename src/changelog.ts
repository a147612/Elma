// 更新紀錄 (設定 › 關於 › 更新紀錄, and 「改了什麼」 on the 已更新 note).
//
// Every release of the app adds an entry at the top, with the same version as
// package.json (a test checks this). Write one or two plain zh-TW lines about
// what Luke can notice in the app. A release that only changes the Claude
// connection (MCP), the recognition server or other behind-the-scenes parts
// still gets an entry, with `notes: []`: it is not listed then.
// `date`: when it went live, in Taiwan time.

export type Release = { version: string; date: string; notes: string[] };

export const CHANGELOG: Release[] = [
  {
    version: '0.9.7',
    date: '2026-12-30T11:05+08:00',
    notes: ['指法不再蓋住音名、和弦和括號：譜會先替指法留好位置，右手在上、左手在下', 'エルマ 建議的指法改成綠色圓底；和弦上疊著的指法點一下會一起打開，一起接受或刪除'],
  },
  {
    version: '0.9.6',
    date: '2026-12-22T02:30+08:00',
    notes: ['跟彈不再提早翻頁：手機直放時譜一行一行往上流，自己滑過的譜不會被搶回去', '平板、電腦雙頁跟彈時一次只換一頁；遇到反覆會先在下方給你看要接的那一行'],
  },
  { version: '0.9.5', date: '2026-12-22T00:45+08:00', notes: ['手機上「跳到」的小節輸入框可以正常打字了，鍵盤不會一打開就收回去'] },
  { version: '0.9.4', date: '2026-12-21T12:00+08:00', notes: [] },
  {
    version: '0.9.3',
    date: '2026-12-21T12:00+08:00',
    notes: ['積木說明多了「為什麼」：這首歌為什麼在這裡用它，還可以按「比一比」聽差別', '樂理本的積木頁多了原理，和「每首歌怎麼用它」'],
  },
  { version: '0.9.2', date: '2026-12-21T10:55+08:00', notes: ['「看懂這首」不會再誤說樂譜的小節數變了（すずめ）'] },
  {
    version: '0.9.1',
    date: '2026-12-21T10:30+08:00',
    notes: ['エルマ會自己換上新版本，不用再整個關掉重開', '設定 › 關於 可以手動檢查更新，也可以看這份更新紀錄'],
  },
  {
    version: '0.9.0',
    date: '2026-12-21T09:27+08:00',
    notes: ['新增「看懂這首」：每首歌的段落、積木、和弦和練法', '新增「樂理本」（在日記分頁）：學過的樂理整理在一起，學會了沒由你自己按'],
  },
  { version: '0.8.10', date: '2026-12-20T21:23+08:00', notes: ['手機橫放：每行放幾個小節跟著音符多寡走，不再擠在一起'] },
  { version: '0.8.9', date: '2026-12-20T21:04+08:00', notes: [] },
  { version: '0.8.8', date: '2026-12-20T20:50+08:00', notes: [] },
  { version: '0.8.7', date: '2026-12-20T20:34+08:00', notes: ['分類封面可以選要顯示圖片的哪一塊（調整封面）'] },
  { version: '0.8.6', date: '2026-12-20T20:20+08:00', notes: [] },
  { version: '0.8.5', date: '2026-12-20T19:41+08:00', notes: [] },
  { version: '0.8.4', date: '2026-12-20T19:19+08:00', notes: ['拍照辨識：譜架上、靠書脊彎起來的頁面也讀得準一點'] },
  { version: '0.8.3', date: '2026-12-20T18:55+08:00', notes: ['首頁主卡改成「上次練習」', '有設 A–B 時，練習按鈕上看得到；切換樂譜｜原譜時停在同一個地方'] },
  { version: '0.8.2', date: '2026-12-20T18:37+08:00', notes: ['每次打開琴譜都從第 1 小節開始，播完整首也回到第 1 小節'] },
  { version: '0.8.1', date: '2026-12-20T18:16+08:00', notes: ['跟彈、播放、節拍器進行中，螢幕不會自己關掉'] },
  { version: '0.8.0', date: '2026-12-20T16:34+08:00', notes: ['翻頁跟著手指走，換成並排滑過去', '打開琴譜、面板和選單都有進出的動畫'] },
  { version: '0.7.5', date: '2026-12-20T15:37+08:00', notes: ['辨識出的樂譜不再有空白的小節，行中間也不會多畫一次調號和拍號'] },
  { version: '0.7.4', date: '2026-12-20T15:17+08:00', notes: [] },
  { version: '0.7.3', date: '2026-12-20T14:56+08:00', notes: ['拍照辨識的樂譜，小節號照順序排'] },
  { version: '0.7.2', date: '2026-12-20T14:38+08:00', notes: ['用手機拍的琴譜照片也能辨識成可以播放的樂譜'] },
  { version: '0.7.1', date: '2026-12-18T12:16+08:00', notes: ['長按任一小節，可以從那裡開始播或跟彈', '▶ 從畫面上看得到的地方開始播'] },
  { version: '0.7.0', date: '2026-12-18T10:30+08:00', notes: ['播放和跟彈時，正在彈的小節會淡淡地標出來', '長按一首歌，可以加最愛、編輯資訊、分類或刪除'] },
  { version: '0.6.0', date: '2026-12-17T00:43+08:00', notes: ['Google 雲端硬碟備份：每天自動備份，也可以還原'] },
];

/** The releases to list: ones with notes. */
export function shownReleases(list: Release[] = CHANGELOG): Release[] {
  return list.filter((r) => r.notes.length > 0);
}

/** Notes for `version`, or [] when it has none (or no entry). */
export function notesFor(version: string, list: Release[] = CHANGELOG): string[] {
  return list.find((r) => r.version === version)?.notes ?? [];
}

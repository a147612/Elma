const JA_WEEKDAY = ['日曜日', '月曜日', '火曜日', '水曜日', '木曜日', '金曜日', '土曜日'];
const ZH_WEEKDAY = ['日', '一', '二', '三', '四', '五', '六'];

function sameDay(a: Date, b: Date) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function hm(d: Date) {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function monthDay(d: Date) {
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

/** 12月14日 · 月曜日 */
export function homeDate(d = new Date()) {
  return `${monthDay(d)} · ${JA_WEEKDAY[d.getDay()]}`;
}

export function zhWeekday(d: Date) {
  return ZH_WEEKDAY[d.getDay()];
}

/** 2 小時前 / 昨天 / 12月10日 */
export function relative(t: number, now = Date.now()): string {
  const diff = now - t;
  const d = new Date(t);
  const n = new Date(now);
  if (diff < 60_000) return '剛剛';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分鐘前`;
  if (sameDay(d, n)) return `${Math.floor(diff / 3_600_000)} 小時前`;
  const y = new Date(n);
  y.setDate(n.getDate() - 1);
  if (sameDay(d, y)) return '昨天';
  if (diff < 7 * 86_400_000) return `${Math.ceil(diff / 86_400_000)} 天前`;
  return monthDay(d);
}

/** 今天 21:05 / 昨天 22:40 / 12月10日 20:15 */
export function dayAndTime(t: number, now = Date.now()): string {
  const d = new Date(t);
  const n = new Date(now);
  if (sameDay(d, n)) return `今天 ${hm(d)}`;
  const y = new Date(n);
  y.setDate(n.getDate() - 1);
  if (sameDay(d, y)) return `昨天 ${hm(d)}`;
  return `${monthDay(d)} ${hm(d)}`;
}

export function minutes(sec: number): string {
  const m = Math.round(sec / 60);
  if (m < 60) return `${m} 分鐘`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} 小時 ${r} 分` : `${h} 小時`;
}

export function bytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export function dayKey(t: number): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Title from a file name: drop extension, underscores to spaces. */
export function titleFromFile(name: string): string {
  return name
    .replace(/\.[^.]+$/, '')
    .replace(/[_]+/g, ' ')
    .trim();
}

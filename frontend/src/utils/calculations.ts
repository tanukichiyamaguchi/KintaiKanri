/** 金額を '¥1,234' に整える。マイナスは '-¥1,234'。 */
export function formatCurrency(amount: number): string {
  return `${amount < 0 ? '-' : ''}¥${Math.abs(amount).toLocaleString('ja-JP')}`;
}

/**
 * 入力欄の文字を 0 以上の整数にする（全角・カンマ・円記号が混ざっていてもよい）。
 * 空や、数字でない文字が入っているときは null（0 とは区別する）。
 */
export function parseYen(text: string): number | null {
  const digits = text.normalize('NFKC').replace(/[,¥円\s]/g, '');
  return /^\d+$/.test(digits) ? Number(digits) : null;
}

/**
 * Format minutes as hours and minutes
 */
export function formatMinutesAsTime(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return `${hours}時間${mins}分`;
}

/** 暦の計算に使う Date（年月日を指定して作ったもの）を 'YYYY-MM-DD' にする。 */
export function formatLocalDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * 日時を、日本時間の 'YYYY-MM-DDTHH:mm:ss' にする（省略時は今）。
 * 端末の時間帯が日本以外でも、お店の日付・時刻で表示し、記録するため。
 */
export function toJapanTime(at: Date = new Date()): string {
  return new Date(at.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 19);
}

/** サーバーから届いた日時を、日本時間の 'YYYY-MM-DDTHH:mm:ss' にする。読めなければ ''。 */
function parseJapanTime(value: string): string {
  // 時差の付いていない日時は、日本時間として書かれている
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(value)) return value;
  const at = new Date(value);
  return isNaN(at.getTime()) ? '' : toJapanTime(at);
}

/**
 * 画面に出す日時を 'YYYY/MM/DD HH:mm'（日本時間）に整える。
 *   - ISO の日時（例 "2026-05-07T06:45:04.941Z"）→ "2026/05/07 15:45"
 *   - 日付だけ（例 "2026-05-07"）→ "2026/05/07"
 *   - 読めない値はそのまま返す
 */
export function formatLocalDateTime(value: string | null | undefined): string {
  const s = String(value ?? '').trim();
  const text = /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : parseJapanTime(s);
  return text ? text.slice(0, 16).replace('T', ' ').replace(/-/g, '/') : s;
}

/**
 * 出勤・退勤の値から 'HH:mm'（日本時間）を取り出す。ISO の日時でも '9:00' のような時刻でもよい。
 * 読めなければ ''。
 */
export function extractLocalTimeHHMM(value: string | null | undefined): string {
  const s = String(value ?? '').trim();
  const plain = /^(\d{1,2}):(\d{2})(:\d{2})?$/.exec(s);
  if (plain) return `${plain[1].padStart(2, '0')}:${plain[2]}`;
  return s.includes('T') ? parseJapanTime(s).slice(11, 16) : '';
}

/** 申請の予定・実績などの時刻を 'HH:mm'（日本時間）で表示する。読めない値はそのまま返す。 */
export function formatTimeOfDay(value: string | null | undefined): string {
  return extractLocalTimeHHMM(value) || String(value ?? '').trim();
}

/** 健康保険の標準報酬月額（1〜50 等級）。サーバー（gas/Payroll.gs）と同じ表。 */
export const STANDARD_MONTHLY_GRADES = [
  58000, 68000, 78000, 88000, 98000, 104000, 110000, 118000, 126000, 134000,
  142000, 150000, 160000, 170000, 180000, 190000, 200000, 220000, 240000, 260000,
  280000, 300000, 320000, 340000, 360000, 380000, 410000, 440000, 470000, 500000,
  530000, 560000, 590000, 620000, 650000, 680000, 710000, 750000, 790000, 830000,
  880000, 930000, 980000, 1030000, 1090000, 1150000, 1210000, 1270000, 1330000, 1390000,
];

import { formatLocalDate, toJapanTime } from './calculations';

const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];

/** 'YYYY-MM' を n か月ずらす。 */
export function shiftYearMonth(ym: string, n: number): string {
  const [y, m] = ym.split('-').map(Number);
  return formatLocalDate(new Date(y, m - 1 + n, 1)).slice(0, 7);
}

/** 今月（日本時間）の 'YYYY-MM'（n を渡すと n か月ずらした月）。 */
export function currentYearMonth(n = 0): string {
  return shiftYearMonth(toJapanTime().slice(0, 7), n);
}

/** URL から受け取った値が 'YYYY-MM' ならそのまま、違えば fallback（省略時は今月）。 */
export function yearMonthParam(value: string | null, fallback = currentYearMonth()): string {
  return value && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) ? value : fallback;
}

/** '2026-11' → '2026年11月' */
export function formatYearMonth(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  return `${y}年${m}月`;
}

/** '2026-11-04' → '2026年11月4日' */
export function formatDateJp(ymd: string): string {
  return `${formatYearMonth(ymd)}${Number(ymd.slice(8))}日`;
}

/** 給与の支払日 → 使う源泉徴収税額表の年（「2026年（令和8年）分」）。何月分の給与かではなく、支払日の年で決まる。 */
export function taxYearLabel(payDate: string): string {
  const year = Number(payDate.slice(0, 4));
  return `${year}年（令和${year - 2018}年）分`;
}

/** '2026-11-04' → 曜日（0 = 日曜） */
export function dayOfWeek(ymd: string): number {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, m - 1, d).getDay();
}

/** '2026-11-04' → '4（水）' */
export function formatDayLabel(ymd: string): string {
  return `${Number(ymd.slice(8))}（${WEEKDAYS[dayOfWeek(ymd)]}）`;
}

/** '2026-11-04' → '11月4日（水）' */
export function formatMonthDay(ymd: string): string {
  return `${Number(ymd.slice(5, 7))}月${Number(ymd.slice(8))}日（${WEEKDAYS[dayOfWeek(ymd)]}）`;
}

/** 日付の文字の色（日曜 = 赤、土曜 = 青）。 */
export function dayColor(ymd: string): string {
  return { 0: 'text-danger', 6: 'text-info' }[dayOfWeek(ymd)] ?? 'text-label';
}

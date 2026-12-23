import type { PaidLeaveRequest } from '../types';

/** 対象月（YYYY-MM）の有給の状況（希望休の画面で使う）。日数が足りるかは、送信したときにサーバーが確かめる。 */
export interface PaidLeaveMonthState {
  /** この月の承認待ちの日（選択を外せば取り下げ） */
  pendingDates: string[];
  /** この月の承認済みの日（この画面からは変更できない） */
  approvedDates: string[];
  /** この月の却下された日（承認待ち・承認済みが無い日のみ。選び直せば再申請） */
  rejected: Map<string, PaidLeaveRequest>;
}

export function paidLeaveMonthState(history: PaidLeaveRequest[], yearMonth: string): PaidLeaveMonthState {
  const inMonth = history.filter(r => String(r.leaveDate || '').startsWith(`${yearMonth}-`));
  // 状態が空の行は、サーバーと同じく承認待ちとみなす（見落とすと、送信したときに取り下げになってしまう）
  const datesOf = (status: PaidLeaveRequest['status']) =>
    [...new Set(inMonth.filter(r => (r.status || 'pending') === status).map(r => r.leaveDate.slice(0, 10)))].sort();
  const pendingDates = datesOf('pending');
  const approvedDates = datesOf('approved');
  const active = new Set([...pendingDates, ...approvedDates]);
  const rejected = new Map<string, PaidLeaveRequest>();
  for (const r of inMonth) {
    const date = r.leaveDate.slice(0, 10);
    if (r.status === 'rejected' && !active.has(date)) rejected.set(date, r);
  }
  return { pendingDates, approvedDates, rejected };
}

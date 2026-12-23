import type { Shift, ShiftDiff, ShiftDiffKind } from '../types';
import { calcElapsedMinutes, computeWorkMinutes, getLegalBreakMinutes, toMinutes } from './breakCalculator';

/** 遅刻・早退は、この分数までは申請なしで許容する（サーバーの給与計算でも引かない）。 */
const GRACE_MINUTES = 10;

/**
 * シフト表と実績の違いから、申請が必要な種別を出す（1 日に複数あり得る）。
 *   - 働いた長さが同じで時間帯だけがずれた日は「時刻変更」だけ
 *   - 残業は 1 分でも対象（残業代が発生するため）。遅れて来た分を延ばしただけの時間は残業に数えない
 *   - 予定より早い出勤は「時刻変更」
 * 比べられない日（シフト表が未登録・仮・読み取れない日、有給の日、出退勤の片方しかない日）は何も出さない。
 */
export function detectShiftDiff(
  date: string,
  shift: Shift | undefined,
  clockIn: string,
  clockOut: string,
  breakMinutes: number,
  breakIsManual = false
): ShiftDiff {
  const kinds: ShiftDiffKind[] = [];
  const details: ShiftDiff['details'] = {
    actualStart: clockIn || undefined,
    actualEnd: clockOut || undefined,
    actualBreak: breakMinutes,
  };
  const result: ShiftDiff = { date, kinds, details, hasIssue: false };

  const plannedStart = toMinutes(shift?.startTime);
  let plannedWork = Infinity; // 予定のない日は、すべてシフト外勤務
  const readable = shift?.isOff || (plannedStart !== null && toMinutes(shift?.endTime) !== null);
  if (!shift || shift.isTentative || shift.isPaidLeave || !readable || !clockIn !== !clockOut) return result;

  if (shift.isOff) {
    if (clockIn) kinds.push('extra_work');
  } else {
    const plannedElapsed = calcElapsedMinutes(shift.startTime || '', shift.endTime || '');
    details.plannedStart = shift.startTime;
    details.plannedEnd = shift.endTime;
    details.plannedBreak = getLegalBreakMinutes(plannedElapsed);
    plannedWork = plannedElapsed - details.plannedBreak;
    if (!clockIn) {
      kinds.push('absence');
    } else {
      const late = toMinutes(clockIn)! - plannedStart!;
      const longer = calcElapsedMinutes(clockIn, clockOut) - plannedElapsed;
      const endLater = late + longer;
      if (longer === 0) {
        if (Math.abs(late) > GRACE_MINUTES) kinds.push('shift_change');
      } else {
        if (late > GRACE_MINUTES) kinds.push('late_arrival');
        else if (late < 0) kinds.push('shift_change');
        if (longer > 0 && endLater > 0) {
          kinds.push('overtime');
          // 給与と同じく実働の差で数えるため、予定より増えた休憩は引く
          details.overtimeMinutes = Math.max(0, Math.min(longer, endLater) - (breakMinutes - details.plannedBreak!));
        } else if (endLater < -GRACE_MINUTES) {
          kinds.push('early_leave');
        }
      }
    }
  }

  // 手で入れた休憩が、法律の時間（実働 6 時間超で 45 分、8 時間超で 60 分）より短いか、
  // 休憩を短くしたために予定より長く働いた（残業か時刻変更の申請があれば、そちらに含まれる）
  if (clockIn && breakIsManual) {
    const work = computeWorkMinutes(clockIn, clockOut, breakMinutes);
    const isLonger = work > plannedWork && !kinds.includes('overtime') && !kinds.includes('shift_change');
    if (isLonger || breakMinutes < (work > 8 * 60 ? 60 : work > 6 * 60 ? 45 : 0)) kinds.push('break_deviation');
  }

  result.hasIssue = kinds.length > 0;
  return result;
}

/** 申請種別の日本語ラベル。 */
export const APPLICATION_TYPE_LABEL: Record<ShiftDiffKind, string> = {
  late_arrival: '遅刻',
  early_leave: '早退',
  overtime: '残業',
  absence: '欠勤',
  extra_work: 'シフト外勤務',
  shift_change: '時刻変更',
  break_deviation: '休憩相違',
};

/** 遅刻・早退の理由区分のラベル。給与から引くのは「個人都合」だけ。 */
export const REASON_TYPE_LABEL = { company: '会社都合', personal: '個人都合' } as const;

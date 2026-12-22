import { useState, useEffect, useMemo } from 'react';
import { flushSync } from 'react-dom';
import { useSearchParams } from 'react-router-dom';
import {
  Save,
  AlertCircle,
  CheckCircle,
  AlertTriangle,
  Send,
  Lock,
  Info,
  RotateCw,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useFetch } from '../../hooks/useFetch';
import { confirmDiscard, useLeaveGuard } from '../../hooks/useLeaveGuard';
import {
  bulkAttendanceApi,
  staffApi,
  shiftApi,
  applicationApi,
  submissionApi,
  localDateKey,
  readCache,
  writeCache,
} from '../../api';
import type {
  ApiResponse,
  AttendanceRecord,
  Shift,
  BulkAttendanceRow,
  Application,
  ApplicationType,
  MonthlySubmission,
  ShiftDiff,
  ShiftDiffKind,
} from '../../types';
import {
  Header,
  Loading,
  Modal,
  MonthStepper,
  Notice,
  StaffSelect,
  ApplicationModal,
  SubmissionStatusBadge,
  ShiftDiffKindBadge,
  ApplicationStatusBadge,
  Spinner,
} from '../../components/common';
import { extractLocalTimeHHMM, formatTimeOfDay } from '../../utils/calculations';
import { calcElapsedMinutes, computeWorkMinutes, DAILY_STANDARD_MINUTES, getLegalBreakMinutes } from '../../utils/breakCalculator';
import { detectShiftDiff, APPLICATION_TYPE_LABEL } from '../../utils/shiftDiff';
import { daysInTargetMonth } from '../../utils/shiftRequest';
import { currentYearMonth, dayColor, formatDayLabel, formatYearMonth, yearMonthParam } from '../../utils/yearMonth';

// ---- 日別の行の見た目 ----
// iPhone: 「日付・シフト」/「出勤・退勤・休憩・実働」/「差異・申請」/「備考」の縦並び。
// 幅の広い画面（md 以上）: 日付・出勤・退勤・休憩・実働・備考を 1 行に並べ、差異・申請は 2 行目。
// 時刻欄は 12 時間表記（「07:03 PM」）+ 時計アイコンでも欠けない幅にしておく。
const DAY_COLS_MD = 'md:grid-cols-[7.75rem_7.75rem_7.75rem_4rem_3.75rem_minmax(0,1fr)]';
const DAY_GRID = `grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_3.75rem_3.5rem] ${DAY_COLS_MD}`;
// 入力欄の見出し（幅の広い画面では列の見出しを出すので、読み上げ用にだけ残す）
const DAY_CAPTION = 'mb-1 block px-0.5 t-caption2 font-medium text-label-2 md:sr-only';
// 入力欄（編集できないときは枠を消して、値だけを読みやすく表示する）
const DAY_INPUT = 'input h-11 text-base disabled:bg-transparent disabled:text-label-2 disabled:opacity-100';
const DAY_INPUT_CENTER = `${DAY_INPUT} px-1 text-center tabular`;
// 時刻欄: iPhone の Safari でも値を中央に寄せる。幅の狭い画面では Chrome の時計アイコンを出さず、
// 時刻の表示幅を確保する（タップすれば時刻の選択は開く）。
const DAY_INPUT_TIME = `${DAY_INPUT_CENTER} [&::-webkit-date-and-time-value]:text-center max-md:[&::-webkit-calendar-picker-indicator]:hidden`;
// 小さいボタン（高さ 32px）でも指で押しやすいよう、押せる範囲を上下に 6px ずつ広げる
const SMALL_BTN_HIT = "relative after:absolute after:inset-x-0 after:-inset-y-1.5 after:content-['']";

// 出勤簿の画面を組み立てるために取得する 4 種類のデータ（前回の表示内容として保存もする）
interface AttendanceLoadData {
  existing: AttendanceRecord[];
  shiftList: Shift[];
  outsideDates?: string[]; // 在籍していない日（前の版の画面が保存した内容には無い）
  apps: Application[];
  sub: MonthlySubmission | null;
}

/** 1 か月分をまとめて取得する。1 つでも取得できなければ、足りない内容で判断しないようエラーにする。 */
async function fetchMonth(staffId: string, ym: string): Promise<ApiResponse<AttendanceLoadData>> {
  const [year, month] = ym.split('-').map(Number);
  const responses = await Promise.all([
    bulkAttendanceApi.get(staffId, year, month),
    shiftApi.getStaffMonth(staffId, year, month),
    applicationApi.list({ staffId, yearMonth: ym }),
    submissionApi.getStatus(staffId, ym),
  ]);
  const failed = (responses as ApiResponse<unknown>[]).find(r => !r.success);
  if (failed) return { success: false, error: failed.error || '勤怠を取得できませんでした' };
  const [attendance, shifts, apps, sub] = responses;
  const data: AttendanceLoadData = {
    existing: attendance.data ?? [],
    shiftList: shifts.data?.shifts ?? [],
    outsideDates: shifts.data?.outsideDates ?? [],
    apps: apps.data ?? [],
    sub: sub.data ?? null,
  };
  writeCache(cacheKeyOf(staffId, ym), data);
  return { success: true, data };
}

const cacheKeyOf = (staffId: string, ym: string) => `attendance:${staffId}:${ym}`;
const NO_EDITS: Record<string, BulkAttendanceRow> = {};

/** 保存してある 1 日分を、入力欄の形にする。 */
function toRow(date: string, record: AttendanceRecord | undefined): BulkAttendanceRow {
  const clockIn = extractLocalTimeHHMM(record?.clockIn);
  const clockOut = extractLocalTimeHHMM(record?.clockOut);
  const manual = !!record?.breakMinutesIsManual;
  return {
    date,
    clockIn,
    clockOut,
    breakMinutes: manual ? record!.breakMinutes : getLegalBreakMinutes(calcElapsedMinutes(clockIn, clockOut)),
    breakMinutesIsManual: manual,
    remarks: record?.remarks || '',
  };
}

/** 時刻を変えたとき、手で直していない休憩を法定の時間に入れ直す。 */
function withLegalBreak(row: BulkAttendanceRow): BulkAttendanceRow {
  return row.breakMinutesIsManual
    ? row
    : { ...row, breakMinutes: getLegalBreakMinutes(calcElapsedMinutes(row.clockIn, row.clockOut)) };
}

const hasBothTimes = (row: BulkAttendanceRow) => !!row.clockIn && !!row.clockOut;
const workMinutesOf = (row: BulkAttendanceRow) =>
  hasBothTimes(row) ? computeWorkMinutes(row.clockIn, row.clockOut, row.breakMinutes) : 0;

function isSameRow(a: BulkAttendanceRow, b: BulkAttendanceRow): boolean {
  return a.clockIn === b.clockIn
    && a.clockOut === b.clockOut
    && a.remarks.trim() === b.remarks.trim()
    && !!a.breakMinutesIsManual === !!b.breakMinutesIsManual
    && a.breakMinutes === b.breakMinutes;
}

/**
 * その日・その種別の申請のうち、今の状態を表すもの。
 * 承認済み > 承認待ち > 却下 の順に選び、同じ状態なら新しいほうを使う。
 */
function currentApplication(apps: Application[], kind: ApplicationType): Application | undefined {
  const priority = { approved: 0, pending: 1, rejected: 2, cancelled: 3 };
  return apps
    .filter(a => a.type === kind)
    .sort((a, b) => priority[a.status] - priority[b.status] || (a.submittedAt < b.submittedAt ? 1 : -1))[0];
}

/** 承認済みの申請に書かれた時刻のうち、今の勤怠と違うもの。 */
function changedAfterApproval(apps: Application[], row: BulkAttendanceRow): Application | undefined {
  return apps.find(a => {
    const start = formatTimeOfDay(a.details.actualStart);
    const end = formatTimeOfDay(a.details.actualEnd);
    return a.status === 'approved' && ((start && start !== row.clockIn) || (end && end !== row.clockOut));
  });
}

function formatMinutes(minutes: number): string {
  if (minutes <= 0) return '-';
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
}

/** 勤務の予定がある日か（有給の申請が承認待ちの日は、まだ決まっていないので含めない）。 */
function isWorkDay(shift: Shift | undefined): shift is Shift {
  return !!shift && !shift.isOff && !shift.paidLeavePending;
}

function shiftText(shift: Shift): string {
  if (shift.paidLeavePending) return '有給（承認待ち）';
  // 「欠勤」や、時刻として読めない書き方は、シフト表に書いてあるとおりに出す
  if (!shift.isOff && !(shift.startTime && shift.endTime)) return shift.rawCell || '-';
  const text = shift.isPaidLeave ? '有給' : shift.isOff ? '休' : `${shift.startTime} - ${shift.endTime}`;
  return `${text}${shift.isTentative ? '(仮)' : ''}`;
}

/**
 * 出勤簿。スタッフは自分の 1 か月分を入力・申請・提出し、
 * 管理者（/admin/attendance/edit）は選んだスタッフの勤怠を直す（理由とともに履歴に残る）。
 * 月（?ym=YYYY-MM）と、管理者が選んだスタッフ（?staffId=）は URL に持つ。?day=YYYY-MM-DD があれば、その日を最初に見せる。
 */
export function AttendancePage() {
  const { staff, isAdmin } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  // 月の変わり目に開いたままでも、入力の途中で別の月に変わらないよう、開いたときの月を使い続ける
  const [openedYm] = useState(() => currentYearMonth());
  const ym = yearMonthParam(searchParams.get('ym'), openedYm);
  const staffId = (isAdmin ? searchParams.get('staffId') : staff?.staffId) || '';
  const [year, month] = ym.split('-').map(Number);
  const today = localDateKey();

  const staffList = useFetch(isAdmin ? staffApi.getList : null);
  const { data: latest, error: monthError, isFresh, reload } = useFetch(
    useMemo(() => (staffId ? () => fetchMonth(staffId, ym) : null), [staffId, ym])
  );
  // 取得できるまでは、前回の表示内容（保存分）を出しておく。最新と確認できるまで編集はさせない
  const previous = useMemo(() => readCache<AttendanceLoadData>(cacheKeyOf(staffId, ym)), [staffId, ym]);
  const data = latest ?? previous;
  const loadError = monthError || staffList.error;

  // 保存していない入力（日付 → 行）。base（もとにした内容）が今の内容と違えば、使わない
  const [draft, setDraft] = useState<{ base?: AttendanceLoadData; rows: Record<string, BulkAttendanceRow> }>({ rows: {} });
  const edits = data && draft.base === data ? draft.rows : NO_EDITS;
  const [isSaving, setIsSaving] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [editReason, setEditReason] = useState('');
  const [showSubmitModal, setShowSubmitModal] = useState(false);
  const [submissionRemarks, setSubmissionRemarks] = useState('');
  const [appModal, setAppModal] = useState<{ date: string; diff: ShiftDiff; kind: ShiftDiffKind } | null>(null);

  const staffName = (isAdmin ? staffList.data?.find(s => s.staffId === staffId)?.name : staff?.name) || '';
  const targetDay = searchParams.get('day');
  const isReady = !!data;
  useEffect(() => {
    if (isReady && targetDay) document.getElementById(`day-${targetDay}`)?.scrollIntoView({ block: 'center' });
  }, [isReady, targetDay]);

  const submission = data?.sub ?? null;
  const submissionStatus = submission?.status || 'draft';
  // 提出した後は、スタッフは直せない（管理者は、給与を確定するまで直せる）
  const isLocked = !isAdmin && (submissionStatus === 'submitted' || submissionStatus === 'approved');
  const canEdit = isFresh && !isLocked && !isSaving;

  // 日ごとの内容（保存済み・編集中・シフト・差異・申請）
  const days = useMemo(() => {
    if (!data) return [];
    const { existing, shiftList, outsideDates = [], apps } = data;
    return daysInTargetMonth(ym).map(date => {
      const saved = toRow(date, existing.find(r => r.date === date));
      const row = edits[date] ?? saved;
      const shift = shiftList.find(s => s.date === date);
      const diff = detectShiftDiff(date, shift, row.clockIn, row.clockOut, row.breakMinutes, row.breakMinutesIsManual);
      return {
        date,
        saved,
        row,
        shift,
        isChanged: !isSameRow(row, saved),
        // これから来る日と、有給の申請が承認待ちの日は、まだ欠勤とはいえない
        diff: diff.kinds.includes('absence') && (date >= today || shift?.paidLeavePending) ? { ...diff, kinds: [], hasIssue: false } : diff,
        apps: apps.filter(a => a.date === date && a.status !== 'cancelled'),
        isOutside: outsideDates.includes(date),
        isMissingTime: !row.clockIn !== !row.clockOut && date < today,
        isUnfinished: date >= today && isWorkDay(shift) && !hasBothTimes(row),
      };
    });
  }, [data, edits, ym, today]);

  const changedDays = days.filter(d => d.isChanged);
  const hasUnsavedChanges = isFresh && changedDays.length > 0;
  useLeaveGuard(hasUnsavedChanges);

  const changeSelection = (next: { ym?: string; staffId?: string }) => {
    if (hasUnsavedChanges && !confirmDiscard()) return;
    setMessage(null);
    // 書きかけの理由と備考が、ほかの人・ほかの月の記録に残らないようにする
    setEditReason('');
    setSubmissionRemarks('');
    setSearchParams({ ym, ...(isAdmin && staffId ? { staffId } : {}), ...next }, { replace: true });
  };

  const updateRow = (row: BulkAttendanceRow) => {
    setDraft({ base: data ?? undefined, rows: { ...edits, [row.date]: row } });
  };

  // 提出する前に済ませること（同じ確認はサーバーでも行う）
  const blockingReasons = useMemo(() => {
    const reasons: string[] = [];
    days.forEach(d => {
      const day = `${month}/${formatDayLabel(d.date)}`;
      if (d.isOutside) {
        if (d.row.clockIn || d.row.clockOut) reasons.push(`${day}: 在籍していない日に出勤の記録があります（入社日・退職日が合っているか、管理者に確認してください）`);
        return;
      }
      const kinds = new Set<ApplicationType>(d.diff.kinds);
      d.apps.filter(a => a.status === 'pending').forEach(a => kinds.add(a.type));
      if (d.isMissingTime) reasons.push(`${day}: ${d.row.clockIn ? '退勤' : '出勤'}の時刻を入れてください`);
      if (d.shift?.isPaidLeave && (d.row.clockIn || d.row.clockOut)) reasons.push(`${day}: 有給の日に出勤の記録があります`);
      if (d.shift?.paidLeavePending) reasons.push(`${day}: 有給の申請が承認待ちです`);
      kinds.forEach(kind => {
        const status = currentApplication(d.apps, kind)?.status;
        const label = APPLICATION_TYPE_LABEL[kind];
        if (!status) reasons.push(`${day}: ${label}の申請が必要です`);
        if (status === 'pending') reasons.push(`${day}: ${label}の申請が承認待ちです`);
        if (status === 'rejected') reasons.push(`${day}: ${label}の申請が却下されています（再申請が必要）`);
      });
    });
    const unfinished = days.find(d => d.isUnfinished);
    if (unfinished) reasons.push(`${month}/${formatDayLabel(unfinished.date)} 以降の勤務が、まだ終わっていません`);
    return reasons;
  }, [days, month]);

  /** 変えた日だけを保存する。失敗したら理由を返す（成功したら空文字）。 */
  const saveChanges = async (): Promise<string> => {
    if (!hasUnsavedChanges) return '';
    const res = await bulkAttendanceApi.save({
      staffId,
      year,
      month,
      rows: changedDays.map(d => ({ ...d.row, before: d.saved })),
      ...(isAdmin ? { editorRole: 'admin' as const, reason: editReason.trim() } : {}),
    });
    return res.success ? '' : res.error || '保存に失敗しました';
  };

  const handleSave = async (button: HTMLElement) => {
    setIsSaving(true);
    setMessage(null);
    const count = changedDays.length;
    const error = await saveChanges();
    flushSync(() => {
      setMessage(error ? { type: 'error', text: error } : { type: 'success', text: `保存しました（${count}日分）` });
      if (!error) {
        setEditReason('');
        reload();
      }
      setIsSaving(false);
    });
    // お知らせの分だけ下へずれて、末尾のお知らせとボタンがタブに隠れることがあるので、見える位置に戻す
    button.scrollIntoView({ block: 'center' });
  };

  const handleSubmitMonthly = async () => {
    setIsSaving(true);
    setMessage(null);
    const saveError = await saveChanges();
    const res = saveError
      ? { success: false, error: `保存できなかったため、提出していません。${saveError}` }
      : await submissionApi.submit(staffId, ym, submissionRemarks);
    if (res.success) {
      setMessage({ type: 'success', text: `${formatYearMonth(ym)}を提出しました` });
      setSubmissionRemarks('');
      setShowSubmitModal(false);
    } else {
      // 窓を閉じると提出できたように見えるので、開いたまま、窓の中に理由を出す
      setMessage({ type: 'error', text: res.error || '提出に失敗しました' });
    }
    if (!saveError) reload();
    setIsSaving(false);
  };

  const handleSubmitApplication = async (params: { type: ApplicationType; reason: string; details: ShiftDiff['details'] }) => {
    if (!appModal) return;
    const hadChanges = hasUnsavedChanges;
    // 申請は保存してある勤怠をもとに審査されるので、先に保存する
    const saveError = await saveChanges();
    if (saveError) throw new Error(`保存できなかったため、申請していません。${saveError}`);
    const res = await applicationApi.create({ staffId, date: appModal.date, ...params });
    reload(); // 失敗したときも取り直す（申請はできていて、返事だけが届かなかったのかもしれないため）
    if (!res.success) throw new Error(res.error || '申請に失敗しました');
    setMessage({ type: 'success', text: `申請を送信しました${hadChanges ? '（入力した内容も保存しました）' : ''}` });
  };

  const totalWorkMinutes = days.reduce((sum, d) => sum + workMinutesOf(d.row), 0);
  const totalOvertimeMinutes = days.reduce((sum, d) => sum + Math.max(0, workMinutesOf(d.row) - DAILY_STANDARD_MINUTES), 0);
  const filledCount = days.filter(d => hasBothTimes(d.row)).length;
  // 勤務の予定がある日と、予定がなくても出勤した日
  const expectedCount = days.filter(d => isWorkDay(d.shift) || hasBothTimes(d.row)).length;
  const countApps = (status: Application['status']) => days.reduce((n, d) => n + d.apps.filter(a => a.status === status).length, 0);
  const applicationTotal = days.reduce((n, d) => n + d.apps.length, 0);
  const applicationText = `(${countApps('approved')}承認/${countApps('pending')}待)`;

  // 保存・提出の結果（ページ上部と末尾の両方に出す）
  const resultCallout = message && (
    <div className={`callout ${message.type === 'success' ? 'callout-success' : 'callout-danger'}`}>
      {message.type === 'success' ? <CheckCircle aria-hidden="true" /> : <AlertCircle aria-hidden="true" />}
      <p className="font-medium break-words">{message.text}</p>
    </div>
  );

  // 「下書き保存」「申請する」（ページ上部と末尾の両方に置く）
  const actionButtons = (
    <div className={`grid gap-3 ${isAdmin ? 'grid-cols-1' : 'grid-cols-2'}`}>
      <button
        type="button"
        onClick={e => handleSave(e.currentTarget)}
        disabled={!canEdit || !hasUnsavedChanges}
        className={`btn ${isAdmin ? 'btn-filled' : 'btn-gray'}`}
      >
        {isSaving ? <Spinner size={18} className="!text-current" /> : <Save aria-hidden="true" />}
        {isAdmin ? '保存' : '下書き保存'}
      </button>
      {!isAdmin && (
        <button
          type="button"
          onClick={() => { setMessage(null); setShowSubmitModal(true); }}
          disabled={!canEdit || blockingReasons.length > 0}
          className="btn btn-filled"
          title={blockingReasons[0]}
        >
          <Send aria-hidden="true" />
          申請する
        </button>
      )}
    </div>
  );

  return (
    <div className="page">
      <Header
        title={isAdmin ? '出勤簿の編集' : '出勤簿'}
        subtitle={staffName ? `${staffName}さん` : undefined}
        {...(isAdmin ? { backTo: `/admin/attendance?${searchParams}`, backLabel: '勤怠' } : {})}
      />

      <main className="page-content">
        {/* スタッフと月の選択・提出状況・今月の集計 */}
        <section className="card" aria-label="表示する月と今月の集計">
          {isAdmin && (
            <div className="mb-3">
              <StaffSelect
                id="attendance-edit-staff"
                staffList={staffList.data ?? []}
                value={staffId}
                onChange={next => changeSelection({ staffId: next })}
                disabled={isSaving}
              />
            </div>
          )}
          <MonthStepper value={ym} onChange={next => changeSelection({ ym: next })} disabled={isSaving} />
          <div className="mt-1 flex flex-wrap items-center justify-center gap-1.5">
            {data && <SubmissionStatusBadge status={submissionStatus} />}
            {data && !isFresh && !loadError && (
              <span className="pill pill-neutral" role="status">
                <Spinner size={12} />
                最新の内容を確認しています…
              </span>
            )}
            {hasUnsavedChanges && (
              <span className="pill pill-warning">
                <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                未保存 {changedDays.length}日
              </span>
            )}
            {isLocked && (
              <span className="pill pill-neutral">
                <Lock className="h-3 w-3" aria-hidden="true" />
                編集ロック中
              </span>
            )}
          </div>

          {data && (
            <dl className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div className="tile">
                <dt className="t-footnote text-label-2">入力済み</dt>
                <dd className="mt-0.5 t-title3 tabular">
                  {filledCount}
                  <span className="ml-1 t-footnote font-normal text-label-2">/ {expectedCount}日</span>
                </dd>
              </div>
              <div className="tile">
                <dt className="t-footnote text-label-2">総労働時間</dt>
                <dd className="mt-0.5 t-title3 tabular">{formatMinutes(totalWorkMinutes)}</dd>
              </div>
              <div className="tile">
                <dt className="t-footnote text-label-2">1日8時間超</dt>
                <dd className={`mt-0.5 t-title3 tabular ${totalOvertimeMinutes > 0 ? 'text-warning' : ''}`}>
                  {formatMinutes(totalOvertimeMinutes)}
                </dd>
              </div>
              <div className="tile">
                <dt className="t-footnote text-label-2">申請</dt>
                <dd className="mt-0.5 t-title3 tabular">
                  {applicationTotal}
                  <span className="ml-1 t-footnote font-normal text-label-2">{applicationText}</span>
                </dd>
              </div>
            </dl>
          )}
        </section>

        {/* 取得できなかったとき（足りない内容のまま編集・提出させない） */}
        {loadError && (
          <div className="callout callout-danger mt-3" role="alert">
            <AlertCircle aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="font-medium break-words">{loadError}</p>
              <p className="t-footnote mt-0.5 text-label-2">最新の内容を確認できるまで、入力と提出はできません。</p>
              <button
                type="button"
                onClick={reload}
                className="btn btn-sm btn-tinted mt-2"
              >
                <RotateCw aria-hidden="true" />
                もう一度読み込む
              </button>
            </div>
          </div>
        )}

        {/* 差戻しの理由 */}
        {submission?.rejectionReason && submissionStatus === 'rejected' && (
          <div className="callout callout-danger mt-3">
            <AlertCircle aria-hidden="true" />
            <p className="min-w-0 break-words">
              <span className="font-semibold">差戻理由:</span> {submission.rejectionReason}
            </p>
          </div>
        )}

        {/* 操作（上部） */}
        {data && !isLocked && <div className="mt-4">{actionButtons}</div>}

        {/* 結果のお知らせ（提出の確認の窓が開いている間は、窓の中に出す） */}
        {message && !showSubmitModal && <div className="mt-3" role={message.type === 'error' ? 'alert' : 'status'}>{resultCallout}</div>}

        {/* 提出できない理由 */}
        {!isLocked && blockingReasons.length > 0 && (
          <div className="callout callout-warning mt-3">
            <AlertTriangle aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="font-semibold">
                {isAdmin ? 'スタッフが提出する前に、次の対応が必要です' : '提出する前に以下に対応してください'}
              </p>
              <ul className="mt-1 space-y-0.5 t-footnote tabular break-words">
                {blockingReasons.slice(0, 8).map(r => (
                  <li key={r} className="pl-[1em] -indent-[1em]">・{r}</li>
                ))}
                {blockingReasons.length > 8 && (
                  <li className="pl-[1em] -indent-[1em]">・ほか {blockingReasons.length - 8} 件</li>
                )}
              </ul>
            </div>
          </div>
        )}

        {/* 入力のしかた */}
        <div className="callout callout-tint mt-3">
          <Info aria-hidden="true" />
          {isAdmin ? (
            <p className="min-w-0">実際に働いた時刻に直してください。直した内容と理由は、勤怠編集履歴に残ります。</p>
          ) : (
            <div className="min-w-0 space-y-1">
              <p>シフトと差異がある日は<strong className="font-semibold text-warning">申請が必要</strong>です。理由を添えて申請してください。</p>
              <p className="t-footnote text-label-2">
                休憩は<strong className="font-semibold text-label">法定通り自動付与</strong>されます。実態と異なる場合は休憩欄で修正できます（空にすると自動に戻ります）。
              </p>
            </div>
          )}
        </div>

        {!data ? (
          !loadError && (
            <div className="card mt-6 py-10">
              {staffId ? (
                <Loading message="読み込み中..." />
              ) : (
                <p className="text-center text-label-2">上の欄からスタッフを選んでください</p>
              )}
            </div>
          )
        ) : (
          <>
            {/* 日別の勤怠 */}
            <section className="section" aria-labelledby="attendance-days-heading">
              <h2 id="attendance-days-heading" className="section-header md:sr-only">日別の勤怠</h2>
              {/* 幅の広い画面だけ、列の見出しを出す（各入力欄には個別のラベルがある） */}
              <div aria-hidden="true" className={`hidden gap-x-2 whitespace-nowrap px-4 pb-1.5 t-footnote font-medium text-label-2 md:grid ${DAY_COLS_MD}`}>
                <span>日付</span>
                <span className="text-center">出勤</span>
                <span className="text-center">退勤</span>
                <span className="text-center">休憩（分）</span>
                <span className="text-center">実働</span>
                <span className="pl-3">備考</span>
              </div>
              <div className="list-group">
                {days.map(({ date, row, shift, diff, apps, isChanged, isMissingTime, isOutside }) => {
                  const workMinutes = workMinutesOf(row);
                  const overtimeMinutes = Math.max(0, workMinutes - DAILY_STANDARD_MINUTES);
                  const changedApp = changedAfterApproval(apps, row);
                  const notes = [
                    isMissingTime && `${row.clockIn ? '退勤' : '出勤'}の時刻が入っていません`,
                    row.clockIn && row.clockOut && row.clockOut < row.clockIn && row.clockOut <= '05:00' && '翌日の退勤として計算します',
                    shift?.isPaidLeave && row.clockIn && '有給の日に出勤の記録があります',
                    changedApp && `承認された${APPLICATION_TYPE_LABEL[changedApp.type]}の申請の時刻（${formatTimeOfDay(changedApp.details.actualStart) || '?'} - ${formatTimeOfDay(changedApp.details.actualEnd) || '?'}）と違います`,
                  ].filter(Boolean);
                  // シフトの時刻で埋めるのは、まだ入っていない欄だけ（打刻した時刻は変えない）
                  const canFillShift = canEdit && date <= today && !hasBothTimes(row)
                    && isWorkDay(shift) && !shift.isTentative && !!shift.startTime && !!shift.endTime;
                  return (
                    <div
                      key={date}
                      id={`day-${date}`}
                      role="group"
                      aria-label={`${month}/${formatDayLabel(date)}`}
                      className={`list-row ${DAY_GRID} scroll-mt-14 items-center gap-x-2 gap-y-2.5 py-3 ${
                        isChanged ? 'bg-tint-fill-weak' : diff.kinds.some(kind => !currentApplication(apps, kind)) ? 'bg-warning-fill/50' : ''
                      }`}
                    >
                      {/* 日付・シフト・定時で入力 */}
                      <div className="col-span-4 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 md:col-span-1">
                        <span className={`text-[17px] font-semibold leading-snug tabular md:text-[15px] ${dayColor(date)}`}>
                          <span className="md:hidden">{month}/</span>
                          {formatDayLabel(date)}
                        </span>
                        <span className="md:order-last md:basis-full">
                          {shift ? (
                            <span
                              className={`pill tabular ${
                                shift.paidLeavePending
                                  ? 'pill-warning'
                                  : shift.isTentative
                                    ? 'text-label-2 ring-1 ring-inset ring-separator'
                                    : shift.isPaidLeave
                                      ? 'pill-success'
                                      : shift.isOff
                                        ? 'pill-neutral'
                                        : 'pill-tint'
                              }`}
                            >
                              {shiftText(shift)}
                            </span>
                          ) : (
                            <span className="t-caption text-label-3">{isOutside ? '在籍していない日' : 'シフト未登録'}</span>
                          )}
                        </span>
                        {canFillShift && (
                          <button
                            type="button"
                            onClick={() => updateRow(withLegalBreak({
                              ...row,
                              clockIn: row.clockIn || shift!.startTime!,
                              clockOut: row.clockOut || shift!.endTime!,
                            }))}
                            className={`btn btn-sm btn-tinted ml-auto md:px-2.5 ${SMALL_BTN_HIT}`}
                            title="まだ入っていない出勤・退勤を、シフトの時刻で埋める"
                          >
                            <span>定時<span className="md:hidden">で入力</span></span>
                          </button>
                        )}
                      </div>

                      <label className="min-w-0">
                        <span className={DAY_CAPTION}>出勤</span>
                        <input
                          type="time"
                          value={row.clockIn}
                          onChange={e => updateRow(withLegalBreak({ ...row, clockIn: e.target.value }))}
                          disabled={!canEdit}
                          className={DAY_INPUT_TIME}
                        />
                      </label>
                      <label className="min-w-0">
                        <span className={DAY_CAPTION}>退勤</span>
                        <input
                          type="time"
                          value={row.clockOut}
                          onChange={e => updateRow(withLegalBreak({ ...row, clockOut: e.target.value }))}
                          disabled={!canEdit}
                          className={DAY_INPUT_TIME}
                        />
                      </label>
                      <label className="min-w-0">
                        <span className={DAY_CAPTION}>休憩（分）</span>
                        <input
                          type="number"
                          min={0}
                          max={480}
                          inputMode="numeric"
                          value={hasBothTimes(row) ? row.breakMinutes : ''}
                          onChange={e => updateRow(e.target.value === ''
                            ? withLegalBreak({ ...row, breakMinutesIsManual: false })
                            : { ...row, breakMinutes: Number(e.target.value), breakMinutesIsManual: true })}
                          onFocus={e => e.target.select()}
                          disabled={!canEdit || !hasBothTimes(row)}
                          className={`${DAY_INPUT_CENTER} ${
                            row.breakMinutesIsManual ? '!bg-warning-fill font-semibold !text-warning' : ''
                          }`}
                          placeholder="-"
                          title={row.breakMinutesIsManual ? '手動修正済み（空にすると自動に戻ります）' : '法定休憩を自動付与'}
                        />
                      </label>
                      <div className="min-w-0">
                        <span className={DAY_CAPTION}>実働{overtimeMinutes > 0 ? '/残業' : ''}</span>
                        <div className="flex h-11 flex-col items-center justify-center leading-tight tabular">
                          <span className={`text-[15px] ${workMinutes > 0 ? 'font-semibold text-label' : 'text-label-3'}`}>
                            {formatMinutes(workMinutes)}
                          </span>
                          {overtimeMinutes > 0 && (
                            <span className="t-caption2 font-semibold text-warning">残{formatMinutes(overtimeMinutes)}</span>
                          )}
                        </div>
                      </div>

                      {/* 差異 / 申請・注意 */}
                      {(diff.hasIssue || notes.length > 0) && (
                        <div className="col-span-4 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 md:col-span-5 md:col-start-2 md:row-start-2">
                          {diff.hasIssue && <span className="t-caption font-medium text-label-2">差異 / 申請</span>}
                          {diff.kinds.map(kind => {
                            const application = currentApplication(apps, kind);
                            // 申請がまだ無いか、却下されたときは、申請のボタンを出す
                            const canApply = !isAdmin && (!application || application.status === 'rejected');
                            return (
                              <div key={kind} className="flex flex-wrap items-center gap-1.5">
                                <ShiftDiffKindBadge kind={kind} />
                                {application && <ApplicationStatusBadge status={application.status} />}
                                {canApply && (
                                  <button
                                    type="button"
                                    onClick={() => setAppModal({ date, diff, kind })}
                                    disabled={!canEdit}
                                    className={`btn btn-sm btn-tinted ${SMALL_BTN_HIT}`}
                                  >
                                    <Send aria-hidden="true" />
                                    {application ? '再申請' : '申請'}
                                  </button>
                                )}
                              </div>
                            );
                          })}
                          {notes.map(note => (
                            <span key={String(note)} className="basis-full t-footnote text-danger">{note}</span>
                          ))}
                        </div>
                      )}

                      {/* 備考 */}
                      <label className="col-span-4 flex min-w-0 items-center gap-3 md:col-span-1 md:col-start-6 md:row-start-1">
                        <span className="flex-shrink-0 t-footnote text-label-2 md:sr-only">備考</span>
                        <input
                          type="text"
                          value={row.remarks}
                          onChange={e => updateRow({ ...row, remarks: e.target.value })}
                          disabled={!canEdit}
                          className={`${DAY_INPUT} min-w-0 flex-1 px-3`}
                          placeholder="-"
                        />
                      </label>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* ページ末尾: 今月の合計 + 操作（スクロールした先でも確認・操作できるように） */}
            <section className="section">
              <h2 className="section-header">今月の合計</h2>
              <dl className="list-group">
                <div className="list-row">
                  <dt className="list-row-title t-body">入力済み</dt>
                  <dd className="list-row-detail tabular">{filledCount} / {expectedCount}日</dd>
                </div>
                <div className="list-row">
                  <dt className="list-row-title t-body">総労働時間</dt>
                  <dd className="list-row-detail tabular">{formatMinutes(totalWorkMinutes)}</dd>
                </div>
                <div className="list-row">
                  <dt className="list-row-title t-body">1日8時間を超えた時間</dt>
                  <dd className={`list-row-detail tabular ${totalOvertimeMinutes > 0 ? 'text-warning' : ''}`}>
                    {formatMinutes(totalOvertimeMinutes)}
                  </dd>
                </div>
                <div className="list-row">
                  <dt className="list-row-title t-body">申請</dt>
                  <dd className="list-row-detail tabular">
                    {applicationTotal}
                    <span className="ml-1 t-subhead">{applicationText}</span>
                  </dd>
                </div>
              </dl>
              <p className="section-footer">給与の残業時間には、週44時間を超えた分も加わります。</p>
            </section>

            <div className="mt-6 space-y-4 empty:hidden">
              {!isLocked && isAdmin && hasUnsavedChanges && (
                <label className="block">
                  <span className="label">直した理由（任意・勤怠編集履歴に残ります）</span>
                  <input
                    type="text"
                    value={editReason}
                    onChange={e => setEditReason(e.target.value)}
                    className="input"
                    placeholder="例: 退勤の打刻忘れ。本人に確認"
                  />
                </label>
              )}
              {/* 末尾のボタンを押した人にも結果が見えるように、ここにも出す（読み上げは上のお知らせだけ） */}
              {!showSubmitModal && resultCallout}
              {!isLocked && actionButtons}
            </div>
          </>
        )}
      </main>

      <ApplicationModal
        isOpen={!!appModal}
        onClose={() => setAppModal(null)}
        date={appModal?.date || ''}
        diff={appModal?.diff ?? null}
        preselectedType={appModal?.kind}
        onSubmit={handleSubmitApplication}
      />

      {/* Submission Modal */}
      <Modal
        isOpen={showSubmitModal}
        onClose={() => setShowSubmitModal(false)}
        busy={isSaving}
        title="月次勤怠を提出する"
        size="md"
      >
        <div className="pt-1">
          <p className="t-body text-label-2">
            <strong className="font-semibold text-label">{formatYearMonth(ym)}</strong>の勤怠を管理者に提出します。
            提出後は編集できなくなります（差戻時のみ再編集可）。
          </p>
          <label className="mt-5 block">
            <span className="label">備考（任意）</span>
            <textarea
              value={submissionRemarks}
              onChange={e => setSubmissionRemarks(e.target.value)}
              className="input"
              rows={3}
              placeholder="管理者への申し送り事項があれば記入"
            />
          </label>
          {message?.type === 'error' && <Notice type="error" className="mt-4">{message.text}</Notice>}
          <div className="mt-6 grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setShowSubmitModal(false)}
              disabled={isSaving}
              className="btn btn-gray"
            >
              キャンセル
            </button>
            <button
              type="button"
              onClick={handleSubmitMonthly}
              disabled={isSaving}
              className="btn btn-filled"
            >
              {isSaving ? <Spinner size={18} className="!text-current" /> : <Send aria-hidden="true" />}
              提出する
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

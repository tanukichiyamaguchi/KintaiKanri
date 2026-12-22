import { useState, useEffect, useMemo, useCallback } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  Check,
  X,
  Undo2,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  FileText,
} from 'lucide-react';
import { applicationApi, submissionApi, staffApi, localDateKey } from '../../api';
import type {
  ApiResponse,
  Application,
  ApplicationStatus,
  MonthlySubmission,
} from '../../types';
import { useAutoReload, useFetch } from '../../hooks/useFetch';
import {
  Header,
  Loading,
  Modal,
  Notice,
  MonthStepper,
  Spinner,
  ApplicationStatusBadge,
  SubmissionStatusBadge,
  ShiftDiffKindBadge,
} from '../../components/common';
import { refreshDashboard } from '../../api/dashboardStore';
import { formatLocalDateTime, formatTimeOfDay } from '../../utils/calculations';
import { REASON_TYPE_LABEL } from '../../utils/shiftDiff';
import { currentYearMonth, formatDayLabel, formatYearMonth } from '../../utils/yearMonth';

// 小さいボタン（高さ 32px）の見た目はそのままに、押せる範囲だけを上下に広げて 44px にする
const SMALL_BUTTON_HIT = 'relative before:absolute before:inset-x-0 before:-inset-y-1.5';

type Tab = 'applications' | 'submissions';
type AppStatusFilter = 'all' | ApplicationStatus;
type RangeMode = 'all' | 'month' | 'range';

interface PendingAction {
  kind: 'approve' | 'reject';
  // どちらか一方だけ
  application?: Application;
  submission?: MonthlySubmission;
}

// 差し戻した後、本人がまだ出し直していない月次提出に添える
const NOT_RESUBMITTED = '本人はまだ出し直していません';

/** '2026-11-04' → '2026/11/4（水）' */
function formatDateWithDow(ymd: string): string {
  return `${ymd.slice(0, 4)}/${Number(ymd.slice(5, 7))}/${formatDayLabel(ymd)}`;
}

/** 承認・却下すると給与の計算がどう変わるか。 */
function payEffect(app: Application, kind: PendingAction['kind']): string {
  const { type } = app;
  if (type === 'late_arrival' || type === 'early_leave') {
    if (kind === 'reject') return '却下すると、短くなった時間は給与から引かれません。';
    if (app.details.reasonType === 'company') return '会社都合なので、給与からは引きません。';
    if (app.details.reasonType === 'personal') return '個人都合なので、働かなかった時間分を給与から引きます。';
    return '理由区分（会社都合・個人都合）が入っていないため、給与からは引きません。引く場合は却下して、理由区分を選んで申請し直してもらってください。';
  }
  if (type === 'absence') {
    return kind === 'approve' ? '欠勤した日の分を、給与から引きます。' : '却下すると、この日の扱いが決まらないため、給与を確定できません。';
  }
  if (kind === 'reject' && (type === 'overtime' || type === 'extra_work')) {
    return '却下しても、働いた時間の分の給与（残業の割増を含む）は支払われます。時刻が間違っているときに却下し、出勤簿を直してもらってください。';
  }
  return '';
}

export function AdminApprovalsPage() {
  const [activeTab, setActiveTab] = useState<Tab>('applications');

  // 絞り込み。最初は「全期間」
  const [rangeMode, setRangeMode] = useState<RangeMode>('all');
  const [filterYm, setFilterYm] = useState(currentYearMonth());
  const [rangeFrom, setRangeFrom] = useState(`${currentYearMonth(-6)}-01`);
  const [rangeTo, setRangeTo] = useState(localDateKey);
  const [appStatusFilter, setAppStatusFilter] = useState<AppStatusFilter>('all');
  const [staffIdFilter, setStaffIdFilter] = useState<string>('');

  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Modals
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);

  // スタッフの絞り込みの選択肢（取れなくても、ほかの操作はできる）
  const staffList = useFetch(staffApi.getList);
  const applicationList = useFetch(
    useCallback(
      () => applicationApi.list({
        ...(rangeMode === 'month' ? { yearMonth: filterYm } : {}),
        ...(appStatusFilter !== 'all' ? { status: appStatusFilter } : {}),
        ...(staffIdFilter ? { staffId: staffIdFilter } : {}),
      }),
      [rangeMode, filterYm, appStatusFilter, staffIdFilter]
    )
  );
  // 月次提出はダッシュボードの件数と合うよう、全部の月を取得する（期間の絞り込みは「処理済み」の一覧だけ）
  const submissionList = useFetch(submissionApi.list);
  // スタッフの新しい申請・提出がすぐ出るよう、30 秒ごとと画面に戻ったときに取り直す
  useAutoReload(applicationList.reload, 30_000);
  useAutoReload(submissionList.reload, 30_000);

  const { pendingApps, processedApps } = useMemo(() => {
    const sorted = (applicationList.data ?? [])
      .filter(a => rangeMode !== 'range' || (a.date >= rangeFrom && a.date <= rangeTo))
      .sort((a, b) => (a.date < b.date ? 1 : -1));
    return {
      pendingApps: sorted.filter(a => a.status === 'pending'),
      processedApps: sorted.filter(a => a.status !== 'pending'),
    };
  }, [applicationList.data, rangeMode, rangeFrom, rangeTo]);

  const { submittedSubs, draftSubs, processedSubs } = useMemo(() => {
    // 新しい月から。同じ月はスタッフの名前順
    const sorted = [...(submissionList.data ?? [])].sort((a, b) =>
      a.yearMonth === b.yearMonth ? a.staffName.localeCompare(b.staffName, 'ja') : a.yearMonth < b.yearMonth ? 1 : -1
    );
    const inRange = (sub: MonthlySubmission) =>
      rangeMode === 'all'
      || (rangeMode === 'month' && sub.yearMonth === filterYm)
      || (rangeMode === 'range' && `${sub.yearMonth}-01` >= rangeFrom && `${sub.yearMonth}-01` <= rangeTo);
    return {
      // 確認待ちと未提出は、期間の絞り込みに関係なくすべて出す
      submittedSubs: sorted.filter(s => s.status === 'submitted'),
      draftSubs: sorted.filter(s => s.status === 'draft'),
      processedSubs: sorted.filter(s => (s.status === 'approved' || s.status === 'rejected') && inRange(s)),
    };
  }, [submissionList.data, rangeMode, filterYm, rangeFrom, rangeTo]);

  const openAction = (action: PendingAction) => {
    setPendingAction(action);
    setRejectionReason('');
    setActionError(null);
  };

  const closeModal = () => {
    if (!isProcessing) setPendingAction(null);
  };

  const handleConfirm = async () => {
    if (!pendingAction) return;
    const { kind, application, submission } = pendingAction;
    const reason = rejectionReason.trim();
    setActionError(null);
    setIsProcessing(true);
    let res: ApiResponse<void>;
    let done: string;
    if (application) {
      const { id, status } = application;
      res = kind === 'approve' ? await applicationApi.approve(id, status) : await applicationApi.reject(id, status, reason);
      done = kind === 'approve' ? '申請を承認しました' : '申請を却下しました';
    } else {
      const { staffId, yearMonth, status } = submission!;
      res = kind === 'approve' ? await submissionApi.approve(staffId, yearMonth, status) : await submissionApi.reject(staffId, yearMonth, status, reason);
      done = kind === 'approve' ? '月次提出を確定しました' : '月次提出を差し戻しました';
    }
    // 失敗したときも取り直す（ほかの画面で変わっているかもしれないため）
    (application ? applicationList : submissionList).reload();
    if (res.success) {
      setMessage({ type: 'success', text: done });
      // 下のタブの「承認」の件数（バッジ）もすぐに更新する
      refreshDashboard(true);
      setPendingAction(null);
    } else {
      setActionError(res.error || '処理に失敗しました');
    }
    setIsProcessing(false);
  };

  // Auto-clear flash message
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => setMessage(null), 3500);
    return () => clearTimeout(t);
  }, [message]);

  // ===== UI =====
  const renderApplicationCard = (app: Application) => (
      <div
        key={app.id}
        className="list-row flex-col items-stretch gap-3 py-3.5 sm:flex-row sm:items-start sm:gap-4"
      >
        <div className="min-w-0 flex-1 space-y-2.5">
          <div>
            <p className="t-headline break-words">{app.staffName}</p>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="t-footnote text-label-2 tabular">
                {formatDateWithDow(app.date)}
              </span>
              <ShiftDiffKindBadge kind={app.type} />
              {app.details.reasonType && (
                <span className="pill pill-neutral">{REASON_TYPE_LABEL[app.details.reasonType]}</span>
              )}
              <ApplicationStatusBadge status={app.status} />
            </div>
          </div>

          {app.reason && (
            <p className="t-subhead">
              <span className="text-label-2">理由：</span>
              <span className="whitespace-pre-wrap break-words">{app.reason}</span>
            </p>
          )}

          {(app.details.plannedStart ||
            app.details.actualStart ||
            app.details.actualEnd ||
            app.details.overtimeMinutes !== undefined ||
            app.details.plannedBreak !== undefined ||
            app.details.actualBreak !== undefined) && (
            <dl className="tile grid grid-cols-2 gap-x-4 gap-y-2 !py-2.5 sm:grid-cols-3">
              {app.details.plannedStart && app.details.plannedEnd && (
                <div>
                  <dt className="t-caption text-label-2">予定</dt>
                  <dd className="t-subhead tabular">
                    {formatTimeOfDay(app.details.plannedStart)} - {formatTimeOfDay(app.details.plannedEnd)}
                  </dd>
                </div>
              )}
              {(app.details.actualStart || app.details.actualEnd) && (
                <div>
                  <dt className="t-caption text-label-2">実績</dt>
                  <dd className="t-subhead tabular">
                    {formatTimeOfDay(app.details.actualStart) || '--:--'} - {formatTimeOfDay(app.details.actualEnd) || '--:--'}
                  </dd>
                </div>
              )}
              {app.details.overtimeMinutes !== undefined &&
                app.details.overtimeMinutes > 0 && (
                  <div>
                    <dt className="t-caption text-label-2">残業</dt>
                    <dd className="t-subhead tabular">{app.details.overtimeMinutes}分</dd>
                  </div>
                )}
              {app.details.plannedBreak !== undefined && (
                <div>
                  <dt className="t-caption text-label-2">予定休憩</dt>
                  <dd className="t-subhead tabular">{app.details.plannedBreak}分</dd>
                </div>
              )}
              {app.details.actualBreak !== undefined && (
                <div>
                  <dt className="t-caption text-label-2">実績休憩</dt>
                  <dd className="t-subhead tabular">{app.details.actualBreak}分</dd>
                </div>
              )}
            </dl>
          )}

          {app.status === 'rejected' && app.rejectionReason && (
            <div className="callout callout-danger">
              <XCircle aria-hidden="true" />
              <p className="break-words">
                <span className="font-semibold">却下理由：</span>
                {app.rejectionReason}
              </p>
            </div>
          )}

          {app.reviewedAt && (
            <p className="t-caption text-label-2 tabular">
              処理日時: {formatLocalDateTime(app.reviewedAt)}
            </p>
          )}
        </div>

        {/* 処理した後も、給与を確定するまでは判断を変えられる */}
        <div className="flex justify-end gap-2 sm:shrink-0">
          {app.status !== 'approved' && (
            <button
              type="button"
              onClick={() => openAction({ kind: 'approve', application: app })}
              className={`btn btn-sm ${app.status === 'pending' ? 'btn-filled' : 'btn-gray'} ${SMALL_BUTTON_HIT}`}
            >
              <Check aria-hidden="true" />
              {app.status === 'pending' ? '承認' : '承認に変更'}
            </button>
          )}
          {app.status !== 'rejected' && (
            <button
              type="button"
              onClick={() => openAction({ kind: 'reject', application: app })}
              className={`btn btn-sm ${app.status === 'pending' ? 'btn-danger-tinted' : 'btn-gray'} ${SMALL_BUTTON_HIT}`}
            >
              <X aria-hidden="true" />
              {app.status === 'pending' ? '却下' : '却下に変更'}
            </button>
          )}
        </div>
      </div>
  );

  const renderSubmissionCard = (sub: MonthlySubmission) => (
      <div
        key={`${sub.staffId}-${sub.yearMonth}`}
        className="list-row flex-col items-stretch gap-3 py-3.5 sm:flex-row sm:items-center sm:gap-4"
      >
        <div className="min-w-0 flex-1 space-y-2.5">
          <div>
            <p className="t-headline break-words">{sub.staffName}</p>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="t-footnote text-label-2 tabular">
                {formatYearMonth(sub.yearMonth)}
              </span>
              <SubmissionStatusBadge status={sub.status} />
              {sub.status === 'rejected' && <span className="t-footnote text-label-2">{NOT_RESUBMITTED}</span>}
            </div>
          </div>

          {sub.remarks && (
            <p className="t-subhead">
              <span className="text-label-2">備考：</span>
              <span className="whitespace-pre-wrap break-words">{sub.remarks}</span>
            </p>
          )}

          {sub.status === 'rejected' && sub.rejectionReason && (
            <div className="callout callout-danger">
              <Undo2 aria-hidden="true" />
              <p className="break-words">
                <span className="font-semibold">差戻し理由：</span>
                {sub.rejectionReason}
              </p>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 t-caption text-label-2 tabular">
            {sub.submittedAt && (
              <span>提出: {formatLocalDateTime(sub.submittedAt)}</span>
            )}
            {sub.reviewedAt && (
              <span>処理: {formatLocalDateTime(sub.reviewedAt)}</span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:shrink-0 sm:flex-nowrap">
          <Link
            to={`/admin/attendance/edit?staffId=${sub.staffId}&ym=${sub.yearMonth}`}
            className={`btn btn-sm btn-gray ${SMALL_BUTTON_HIT}`}
          >
            <FileText aria-hidden="true" />
            出勤簿を確認
          </Link>

          <div className="ml-auto flex gap-2 empty:hidden">
            {(sub.status === 'submitted' || sub.status === 'rejected') && (
              <button
                type="button"
                onClick={() => openAction({ kind: 'approve', submission: sub })}
                className={`btn btn-sm ${sub.status === 'submitted' ? 'btn-filled' : 'btn-gray'} ${SMALL_BUTTON_HIT}`}
              >
                <Check aria-hidden="true" />
                確定
              </button>
            )}
            {(sub.status === 'submitted' || sub.status === 'approved') && (
              <button
                type="button"
                onClick={() => openAction({ kind: 'reject', submission: sub })}
                className={`btn btn-sm btn-danger-tinted ${SMALL_BUTTON_HIT}`}
              >
                <Undo2 aria-hidden="true" />
                差戻し
              </button>
            )}
          </div>
        </div>
      </div>
  );

  /** 1 つの区分の件数。取得できていない間と、取得に失敗したときは出さない（0 件と間違えないように）。 */
  const countOf = (list: { data?: unknown; error?: string }, items: unknown[]) => (list.data && !list.error ? `${items.length}件` : '');

  /** 1 つの区分の一覧。取得できていない間は「ありません」と出さない。 */
  const renderList = <T,>(list: { data?: T[]; error?: string }, items: T[], card: (item: T) => React.ReactNode, emptyText: string) => (
    <div className="list-group">
      {items.length > 0 ? (
        items.map(card)
      ) : (
        <div className="list-row justify-center py-6 text-center">
          {list.error ? '-' : list.data ? <p className="t-subhead text-label-2">{emptyText}</p> : <Loading />}
        </div>
      )}
    </div>
  );
  const listError = (activeTab === 'applications' ? applicationList : submissionList).error;

  const modalIsApprove = pendingAction?.kind === 'approve';
  const modalIsApplication = !!pendingAction?.application;
  const modalTarget = pendingAction?.application ?? pendingAction?.submission;
  const modalNote = pendingAction?.application
    ? [
        modalIsApprove ? 'この申請を承認します。' : '却下の理由は、スタッフの画面に表示されます。',
        payEffect(pendingAction.application, pendingAction.kind),
        '給与を確定するまでは、後から変更できます。',
      ].join('')
    : modalIsApprove
      ? 'この月次提出を確定します。確定した後は、スタッフは編集できません。間違いがあれば、給与を確定する前なら差し戻せます。'
      : '差戻しの理由は、スタッフの画面に表示されます。直してほしい内容を書いてください。';

  const modalTitle = modalIsApprove
    ? modalIsApplication
      ? '申請を承認しますか？'
      : '月次提出を確定しますか？'
    : modalIsApplication
      ? '申請を却下'
      : '月次提出を差戻し';

  return (
    <div className="page">
      <Header title="承認" />

      <main className="page-content">
        {/* Flash message */}
        {message && (
          <div
            className={`callout mt-2 mb-3 ${
              message.type === 'success' ? 'callout-success' : 'callout-danger'
            }`}
            role={message.type === 'error' ? 'alert' : 'status'}
          >
            {message.type === 'success' ? (
              <CheckCircle2 aria-hidden="true" />
            ) : (
              <AlertTriangle aria-hidden="true" />
            )}
            <p className="font-medium break-words">{message.text}</p>
          </div>
        )}

        {listError && (
          <div className="callout callout-danger mt-2 mb-3" role="alert">
            <AlertCircle aria-hidden="true" />
            <p className="font-medium break-words">最新の内容を取得できませんでした。{listError}</p>
          </div>
        )}

        {/* Tabs */}
        <div className="segmented mt-2" role="tablist" aria-label="承認する内容">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'applications'}
            onClick={() => setActiveTab('applications')}
            className="segmented-item flex items-center justify-center gap-1.5"
          >
            申請一覧
            {pendingApps.length > 0 && !applicationList.error && activeTab !== 'applications' && (
              <span className="count-badge">{pendingApps.length}</span>
            )}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'submissions'}
            onClick={() => setActiveTab('submissions')}
            className="segmented-item flex items-center justify-center gap-1.5"
          >
            月次提出
            {submittedSubs.length > 0 && !submissionList.error && activeTab !== 'submissions' && (
              <span className="count-badge">{submittedSubs.length}</span>
            )}
          </button>
        </div>

        {/* Filters */}
        <section className="section">
          <h2 className="section-header">絞り込み</h2>
          <div className="card grid gap-4 md:grid-cols-2">
            {/* 期間モード */}
            <div>
              <p className="label">期間</p>
              <div className="segmented" role="tablist" aria-label="期間">
                <button
                  type="button"
                  role="tab"
                  aria-selected={rangeMode === 'all'}
                  onClick={() => setRangeMode('all')}
                  className="segmented-item"
                >
                  全期間
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={rangeMode === 'month'}
                  onClick={() => setRangeMode('month')}
                  className="segmented-item"
                >
                  月で指定
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={rangeMode === 'range'}
                  onClick={() => setRangeMode('range')}
                  className="segmented-item"
                >
                  期間で指定
                </button>
              </div>
            </div>

            {/* 月指定モード: 月ピッカー */}
            {rangeMode === 'month' && (
              <div>
                <p className="label">対象月</p>
                <MonthStepper value={filterYm} onChange={setFilterYm} />
              </div>
            )}

            {/* 期間指定モード: from / to */}
            {rangeMode === 'range' && (
              <div className="grid grid-cols-2 gap-3">
                <label className="block min-w-0">
                  <span className="label">開始日</span>
                  <input
                    type="date"
                    value={rangeFrom}
                    max={rangeTo}
                    onChange={e => setRangeFrom(e.target.value)}
                    className="input"
                  />
                </label>
                <label className="block min-w-0">
                  <span className="label">終了日</span>
                  <input
                    type="date"
                    value={rangeTo}
                    min={rangeFrom}
                    onChange={e => setRangeTo(e.target.value)}
                    className="input"
                  />
                </label>
              </div>
            )}

            {/* ステータス (申請一覧タブのみ) */}
            {activeTab === 'applications' && (
              <div>
                <p className="label">ステータス</p>
                <div className="segmented" role="tablist" aria-label="ステータス">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={appStatusFilter === 'all'}
                    onClick={() => setAppStatusFilter('all')}
                    className="segmented-item"
                  >
                    全て
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={appStatusFilter === 'pending'}
                    onClick={() => setAppStatusFilter('pending')}
                    className="segmented-item"
                  >
                    承認待ち
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={appStatusFilter === 'approved'}
                    onClick={() => setAppStatusFilter('approved')}
                    className="segmented-item"
                  >
                    承認済み
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={appStatusFilter === 'rejected'}
                    onClick={() => setAppStatusFilter('rejected')}
                    className="segmented-item"
                  >
                    却下
                  </button>
                </div>
              </div>
            )}

            {/* スタッフ (申請一覧タブのみ) */}
            {activeTab === 'applications' && (
              <label className="block">
                <span className="label">スタッフ</span>
                <select
                  value={staffIdFilter}
                  onChange={e => setStaffIdFilter(e.target.value)}
                  className="input"
                >
                  <option value="">全員</option>
                  {staffList.data?.map(s => (
                    <option key={s.staffId} value={s.staffId}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        </section>

        {/* Applications tab */}
        {activeTab === 'applications' && (
          <>
            <section className="section">
              <h2 className="section-header">
                承認待ち
                <span className="tabular">{countOf(applicationList, pendingApps)}</span>
              </h2>
              {renderList(applicationList, pendingApps, renderApplicationCard, '承認待ちの申請はありません')}
            </section>

            <section className="section">
              <h2 className="section-header">
                処理済み
                <span className="tabular">{countOf(applicationList, processedApps)}</span>
              </h2>
              {renderList(applicationList, processedApps, renderApplicationCard, '処理済みの申請はありません')}
            </section>
          </>
        )}

        {/* Submissions tab */}
        {activeTab === 'submissions' && (
          <>
            <section className="section">
              <h2 className="section-header">
                <span>確認待ち（全期間）</span>
                <span className="flex-shrink-0 tabular">{countOf(submissionList, submittedSubs)}</span>
              </h2>
              {renderList(submissionList, submittedSubs, renderSubmissionCard, '確認待ちの月次提出はありません')}
            </section>

            <section className="section">
              <h2 className="section-header">
                <span>未提出（直近3か月で勤務した方）</span>
                <span className="flex-shrink-0 tabular">{countOf(submissionList, draftSubs)}</span>
              </h2>
              {renderList(submissionList, draftSubs, renderSubmissionCard, '未提出の方はいません')}
            </section>

            <section className="section">
              <h2 className="section-header">
                <span className="min-w-0 tabular">
                  処理済み（{rangeMode === 'all' ? '全期間' : rangeMode === 'month' ? formatYearMonth(filterYm) : `${rangeFrom} 〜 ${rangeTo}`}）
                </span>
                <span className="flex-shrink-0 tabular">{countOf(submissionList, processedSubs)}</span>
              </h2>
              {renderList(submissionList, processedSubs, renderSubmissionCard, '処理済みの月次提出はありません')}
            </section>
          </>
        )}
      </main>

      {/* Confirmation / Rejection Modal */}
      <Modal isOpen={!!pendingAction} onClose={closeModal} title={modalTitle} size="md">
        {pendingAction && modalTarget && (
          <div className="space-y-4 pt-1">
            <div className="tile">
              <p className="t-headline break-words">{modalTarget.staffName}</p>
              <p className="mt-0.5 t-footnote text-label-2 tabular">
                {pendingAction.application
                  ? `対象日: ${formatDateWithDow(pendingAction.application.date)}`
                  : `対象月: ${formatYearMonth(pendingAction.submission!.yearMonth)}`}
              </p>
            </div>

            {modalIsApprove && pendingAction.submission?.status === 'rejected' && (
              <Notice type="warning">{NOT_RESUBMITTED}。出勤簿の内容を確かめてから確定してください。</Notice>
            )}
            {modalIsApprove ? (
              <div className="callout callout-success">
                <CheckCircle2 aria-hidden="true" />
                <p>{modalNote}</p>
              </div>
            ) : (
              <>
                <div className="callout callout-danger">
                  <AlertTriangle aria-hidden="true" />
                  <p>{modalNote}</p>
                </div>
                <label className="block">
                  <span className="label">
                    {modalIsApplication ? '却下理由' : '差戻し理由'}
                    <span className="ml-1 text-danger">*</span>
                  </span>
                  <textarea
                    value={rejectionReason}
                    onChange={e => setRejectionReason(e.target.value)}
                    placeholder={
                      modalIsApplication
                        ? '例: 該当日のシフトと一致しないため。'
                        : '例: 3/15 の遅刻申請に未承認のものがあります。'
                    }
                    className="input min-h-[100px] resize-y"
                    rows={4}
                  />
                </label>
              </>
            )}

            {actionError && (
              <div className="callout callout-danger" role="alert">
                <XCircle aria-hidden="true" />
                <p className="font-medium break-words">{actionError}</p>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3 pt-2">
              <button
                type="button"
                onClick={closeModal}
                disabled={isProcessing}
                className="btn btn-gray"
              >
                キャンセル
              </button>
              <button
                type="button"
                onClick={handleConfirm}
                disabled={
                  isProcessing ||
                  (!modalIsApprove && !rejectionReason.trim())
                }
                className={`btn ${modalIsApprove ? 'btn-filled' : 'btn-danger'}`}
              >
                {modalIsApprove ? (
                  <>
                    {isProcessing ? <Spinner size={18} className="!text-current" /> : <Check aria-hidden="true" />}
                    {isProcessing
                      ? '処理中...'
                      : modalIsApplication
                        ? '承認する'
                        : '確定する'}
                  </>
                ) : (
                  <>
                    {isProcessing ? (
                      <Spinner size={18} className="!text-current" />
                    ) : modalIsApplication ? (
                      <X aria-hidden="true" />
                    ) : (
                      <Undo2 aria-hidden="true" />
                    )}
                    {isProcessing
                      ? '処理中...'
                      : modalIsApplication
                        ? '却下する'
                        : '差戻す'}
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

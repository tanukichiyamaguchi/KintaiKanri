import { useState, useMemo } from 'react';
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Check,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { shiftRequestApi, staffApi, paidLeaveApi } from '../../api';
import { refreshDashboard } from '../../api/dashboardStore';
import type { ShiftRequest, ShiftRequestOffDay, ShiftRequestDayStatus, PaidLeaveRequest } from '../../types';
import { useFetch } from '../../hooks/useFetch';
import { FetchError, Header, Loading, Modal, Notice, Spinner } from '../../components/common';
import { ResultToast, type ResultMessage } from './ResultToast';
import { formatLocalDateTime } from '../../utils/calculations';
import { availableTargetYearMonths } from '../../utils/shiftRequest';
import { currentYearMonth, dayColor, formatDayLabel } from '../../utils/yearMonth';

function formatTargetMonthLabel(ym: string): string {
  if (!ym) return '';
  const [y, m] = ym.split('-');
  return `${y}年${Number(m)}月`;
}

function formatDayShort(ymd: string): string {
  return `${Number(ymd.slice(5, 7))}/${formatDayLabel(ymd)}`;
}

// 小さいボタン（高さ 32px）の見た目はそのままに、押せる範囲だけを上下に広げて 44px にする
const SMALL_BUTTON_HIT = 'relative before:absolute before:inset-x-0 before:-inset-y-1.5';

// 承認・却下する 1 日を見分ける文字
const offKey = (reqId: string, date: string) => `${reqId}|${date}`;
const paidKey = (requestId: string) => `paid|${requestId}`;

interface PendingReject {
  kind: 'off' | 'paid';
  reqId: string;          // 希望休: 'SR-…' / 有給: 有給申請の ID
  staffId: string;
  targetYearMonth: string;
  date: string;
  staffName: string;
  seenStatus: ShiftRequestDayStatus; // 画面に出ていた状態
}

/** スタッフ × 月 ごとの「希望休」と「有給」のまとまり */
interface RequestGroup {
  key: string;
  staffId: string;
  staffName: string;
  targetYearMonth: string;
  shiftRequest: ShiftRequest | null;
  paid: PaidLeaveRequest[];
}

export function AdminShiftRequestsPage() {
  const { admin } = useAuth();

  const targetCandidates = useMemo(() => {
    const nextMonths = [1, 2, 3].map(n => currentYearMonth(n));
    return [...new Set([...availableTargetYearMonths(), ...nextMonths])].sort();
  }, []);

  // デフォルトは「全期間」。必要に応じて月絞り込みに切り替える。
  const [rangeMode, setRangeMode] = useState<'all' | 'month'>('all');
  const [filterMonth, setFilterMonth] = useState<string>(targetCandidates[0]);
  const [staffFilter, setStaffFilter] = useState<string>('');
  // 月とスタッフの絞り込みは画面側で行うため、全員・全月分を取得する。
  // 有給の申請も同時に取得し、同じ画面で承認できるようにする。
  const staffFetch = useFetch(staffApi.getList);
  const requestsFetch = useFetch(shiftRequestApi.list);
  const paidFetch = useFetch(paidLeaveApi.getAll);
  const error = requestsFetch.error || paidFetch.error;
  const isLoading = !requestsFetch.data || !paidFetch.data;
  const reload = () => {
    requestsFetch.reload();
    paidFetch.reload();
  };
  const [message, setMessage] = useState<ResultMessage | null>(null);
  const [pendingReject, setPendingReject] = useState<PendingReject | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectError, setRejectError] = useState('');
  const [actionInFlight, setActionInFlight] = useState<string | null>(null);
  // 押してから一覧を取り直すまで、どの承認・却下も押させない（続けて押して、次の日まで承認しないように）
  const isBusy = !!actionInFlight || !requestsFetch.isFresh || !paidFetch.isFresh;
  // この画面で承認・却下を押した日。終わった後も同じ行に残す（ReviewRow）
  const [reviewed, setReviewed] = useState<ReadonlySet<string>>(new Set());

  // スタッフ × 月 で希望休と有給をまとめる（有給だけの月もまとまりを作る）。シートで「取消」にした日は出さない
  const groups = useMemo(() => {
    const map = new Map<string, RequestGroup>();
    (requestsFetch.data ?? []).filter(r => !staffFilter || r.staffId === staffFilter).forEach(r => {
      const key = `${r.staffId}|${r.targetYearMonth}`;
      const offDays = r.offDays.filter(d => d.status !== 'cancelled');
      if (r.offDays.length && !offDays.length) return;
      map.set(key, { key, staffId: r.staffId, staffName: r.staffName, targetYearMonth: r.targetYearMonth, shiftRequest: { ...r, offDays }, paid: [] });
    });
    (paidFetch.data ?? []).filter(p => p.status !== 'cancelled' && (!staffFilter || p.staffId === staffFilter)).forEach(p => {
      const ym = String(p.leaveDate || '').slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(ym)) return;
      const key = `${p.staffId}|${ym}`;
      const g = map.get(key) || { key, staffId: p.staffId, staffName: p.name, targetYearMonth: ym, shiftRequest: null, paid: [] };
      g.paid.push(p);
      map.set(key, g);
    });
    map.forEach(g => g.paid.sort((a, b) => (a.leaveDate < b.leaveDate ? -1 : 1)));
    return [...map.values()];
  }, [requestsFetch.data, paidFetch.data, staffFilter]);

  // 表示対象: rangeMode='month' の場合のみ月で絞り込み
  const requests = useMemo(() => {
    if (rangeMode !== 'month' || !filterMonth) return groups;
    return groups.filter(r => r.targetYearMonth === filterMonth);
  }, [groups, rangeMode, filterMonth]);

  const sorted = useMemo(() => {
    return [...requests].sort((a, b) => {
      if (a.targetYearMonth !== b.targetYearMonth)
        return a.targetYearMonth < b.targetYearMonth ? 1 : -1;
      return (a.staffName || '').localeCompare(b.staffName || '', 'ja');
    });
  }, [requests]);

  const goPrevMonth = () => {
    if (!filterMonth) return;
    const [y, m] = filterMonth.split('-').map(Number);
    let nM = m - 1;
    let nY = y;
    if (nM < 1) { nM += 12; nY -= 1; }
    setFilterMonth(`${nY}-${String(nM).padStart(2, '0')}`);
  };
  const goNextMonth = () => {
    if (!filterMonth) return;
    const [y, m] = filterMonth.split('-').map(Number);
    let nM = m + 1;
    let nY = y;
    if (nM > 12) { nM -= 12; nY += 1; }
    setFilterMonth(`${nY}-${String(nM).padStart(2, '0')}`);
  };

  const startReview = (key: string, action: 'approve' | 'reject') => {
    setActionInFlight(`${key}|${action}`);
    setReviewed(prev => new Set(prev).add(key));
    setMessage(null);
  };
  // 失敗したときも一覧を取り直す（ほかの画面で変わっているかもしれないため）
  const finishReview = () => {
    setActionInFlight(null);
    reload();
  };

  const approveDay = async (req: ShiftRequest, day: ShiftRequestOffDay) => {
    startReview(offKey(req.id, day.date), 'approve');
    try {
      const res = await shiftRequestApi.reviewDay({
        id: req.id,
        staffId: req.staffId,
        targetYearMonth: req.targetYearMonth,
        date: day.date,
        status: 'approved',
        seenStatus: day.status,
        reviewedBy: admin?.adminId,
      });
      if (res.success) {
        setMessage({ type: 'success', text: '希望休を承認しました' });
        refreshDashboard(true);
      } else {
        setMessage({ type: 'error', text: res.error || '承認に失敗しました' });
      }
    } catch {
      setMessage({ type: 'error', text: '承認に失敗しました' });
    } finally {
      finishReview();
    }
  };

  // 有給の承認（「有給休暇」画面と同じ申請）
  const approvePaid = async (p: PaidLeaveRequest) => {
    startReview(paidKey(p.id), 'approve');
    try {
      const res = await paidLeaveApi.updateStatus(p.id, 'approved', p.status);
      if (res.success) {
        const left = res.data?.balance === undefined ? '' : `（残り ${res.data.balance} 日）`;
        setMessage({ type: 'success', text: `有給を承認しました${left}` });
        refreshDashboard(true);
      } else {
        setMessage({ type: 'error', text: res.error || '承認に失敗しました' });
      }
    } catch {
      setMessage({ type: 'error', text: '承認に失敗しました' });
    } finally {
      finishReview();
    }
  };

  const openReject = (target: PendingReject) => {
    setPendingReject(target);
    setRejectReason('');
    setRejectError('');
  };

  const submitReject = async () => {
    if (!pendingReject) return;
    if (!rejectReason.trim()) {
      setRejectError('却下理由を入力してください');
      return;
    }
    const isPaid = pendingReject.kind === 'paid';
    startReview(isPaid ? paidKey(pendingReject.reqId) : offKey(pendingReject.reqId, pendingReject.date), 'reject');
    setRejectError('');
    try {
      const res = isPaid
        ? await paidLeaveApi.updateStatus(pendingReject.reqId, 'rejected', pendingReject.seenStatus, rejectReason.trim())
        : await shiftRequestApi.reviewDay({
          id: pendingReject.reqId,
          staffId: pendingReject.staffId,
          targetYearMonth: pendingReject.targetYearMonth,
          date: pendingReject.date,
          status: 'rejected',
          seenStatus: pendingReject.seenStatus,
          rejectionReason: rejectReason.trim(),
          reviewedBy: admin?.adminId,
        });
      if (res.success) {
        setMessage({ type: 'success', text: isPaid ? '有給を却下しました' : '希望休を却下しました' });
        setPendingReject(null);
        refreshDashboard(true);
      } else {
        setRejectError(res.error || '却下に失敗しました');
      }
    } catch {
      setRejectError('却下に失敗しました');
    } finally {
      finishReview();
    }
  };

  const renderDayChip = (req: ShiftRequest, day: ShiftRequestOffDay) => {
    const key = offKey(req.id, day.date);
    if (day.status === 'approved' && !reviewed.has(key)) {
      return (
        <li key={day.date} className="pill pill-success tabular">
          <Check className="h-3 w-3" strokeWidth={3} aria-hidden="true" />
          {formatDayShort(day.date)}
          <span className="font-medium opacity-80">承認済</span>
        </li>
      );
    }
    if (day.status === 'rejected' && !reviewed.has(key)) {
      return (
        <li key={day.date} className="pill pill-danger tabular" title={day.rejectionReason || ''}>
          <X className="h-3 w-3" strokeWidth={3} aria-hidden="true" />
          {formatDayShort(day.date)}
          <span className="font-medium opacity-80">却下</span>
        </li>
      );
    }
    // pending と、この画面で承認・却下した日
    return (
      <ReviewRow
        key={day.date}
        date={day.date}
        label={formatDayShort(day.date)}
        status={day.status}
        isBusy={isBusy}
        isApproving={actionInFlight === `${key}|approve`}
        onApprove={() => approveDay(req, day)}
        onReject={() => openReject({ kind: 'off', reqId: req.id, staffId: req.staffId, targetYearMonth: req.targetYearMonth, date: day.date, staffName: req.staffName, seenStatus: day.status })}
      />
    );
  };

  const renderPaidRow = (g: RequestGroup, p: PaidLeaveRequest) => {
    const date = String(p.leaveDate || '').slice(0, 10);
    const key = paidKey(p.id);
    if (p.status === 'approved' && !reviewed.has(key)) {
      return (
        <li key={p.id} className="pill pill-success tabular">
          <Check className="h-3 w-3" strokeWidth={3} aria-hidden="true" />
          {formatDayShort(date)}
          <span className="font-medium opacity-80">有給・承認済</span>
        </li>
      );
    }
    if (p.status === 'rejected' && !reviewed.has(key)) {
      return (
        <li key={p.id} className="pill pill-danger tabular" title={p.remarks || ''}>
          <X className="h-3 w-3" strokeWidth={3} aria-hidden="true" />
          {formatDayShort(date)}
          <span className="font-medium opacity-80">有給・却下</span>
        </li>
      );
    }
    return (
      <ReviewRow
        key={p.id}
        date={date}
        label={`${formatDayShort(date)}の有給`}
        status={p.status}
        isBusy={isBusy}
        isApproving={actionInFlight === `${key}|approve`}
        onApprove={() => approvePaid(p)}
        onReject={() => openReject({ kind: 'paid', reqId: p.id, staffId: g.staffId, targetYearMonth: g.targetYearMonth, date, staffName: g.staffName, seenStatus: p.status })}
      />
    );
  };

  return (
    <div className="page">
      <Header title="希望シフト" backTo="/admin/more" backLabel="その他" backMobileOnly />

      <main className="page-content">
        {/* Filters */}
        <section className="section">
          <h2 className="section-header">絞り込み</h2>
          <div className="card grid gap-4 md:grid-cols-3">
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
              </div>
            </div>
            <div className={rangeMode === 'month' ? '' : 'opacity-40 pointer-events-none'}>
              <p className="label">対象月</p>
              <div className="flex items-center rounded-[10px] bg-fill">
                <button
                  type="button"
                  onClick={goPrevMonth}
                  className="grid h-11 w-11 flex-shrink-0 place-items-center text-tint active:opacity-60 disabled:text-label-3"
                  aria-label="前月へ"
                  disabled={rangeMode !== 'month'}
                >
                  <ChevronLeft className="h-5 w-5" strokeWidth={2.5} aria-hidden="true" />
                </button>
                <p className="flex-1 text-center t-body font-semibold tabular">
                  {formatTargetMonthLabel(filterMonth) || '—'}
                </p>
                <button
                  type="button"
                  onClick={goNextMonth}
                  className="grid h-11 w-11 flex-shrink-0 place-items-center text-tint active:opacity-60 disabled:text-label-3"
                  aria-label="翌月へ"
                  disabled={rangeMode !== 'month'}
                >
                  <ChevronRight className="h-5 w-5" strokeWidth={2.5} aria-hidden="true" />
                </button>
              </div>
            </div>
            <label className="block">
              <span className="label">スタッフ</span>
              <select
                value={staffFilter}
                onChange={e => setStaffFilter(e.target.value)}
                className="input"
              >
                <option value="">全員</option>
                {(staffFetch.data ?? []).map(s => (
                  <option key={s.staffId} value={s.staffId}>{s.name}</option>
                ))}
              </select>
            </label>
          </div>
        </section>

        {/* List */}
        <section className="section">
          <h2 className="section-header">
            提出された希望休・有給
            {!isLoading && !error && <span className="tabular">{sorted.length}件</span>}
          </h2>

          {isLoading ? (
            error ? <FetchError error={error} onRetry={reload} /> : <div className="card py-10"><Loading /></div>
          ) : sorted.length === 0 ? (
            <div className="card flex flex-col items-center gap-2 py-10 text-center">
              <CalendarDays className="h-9 w-9 text-label-4" aria-hidden="true" />
              <p className="t-subhead text-label-2">この条件で提出された希望休・有給はありません</p>
            </div>
          ) : (
            <div className="space-y-3">
              {sorted.map(group => {
                const req = group.shiftRequest;
                const offDays = req ? req.offDays : [];
                // 未承認の日と、この画面で承認・却下した日
                const offRows = offDays.filter(d => d.status === 'pending' || reviewed.has(offKey(req!.id, d.date)));
                const paidRows = group.paid.filter(p => p.status === 'pending' || reviewed.has(paidKey(p.id)));
                const pending = offDays.filter(d => d.status === 'pending');
                const approved = offDays.filter(d => d.status === 'approved' && !offRows.includes(d));
                const rejected = offDays.filter(d => d.status === 'rejected' && !offRows.includes(d));
                const paidPending = group.paid.filter(p => p.status === 'pending');
                const paidApproved = group.paid.filter(p => p.status === 'approved' && !paidRows.includes(p));
                const paidRejected = group.paid.filter(p => p.status === 'rejected' && !paidRows.includes(p));
                return (
                  <article key={group.key} className="card">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="t-headline break-words">{group.staffName}</h3>
                        <p className="t-footnote text-label-2 tabular">{formatTargetMonthLabel(group.targetYearMonth)}</p>
                      </div>
                      {(pending.length > 0 || paidPending.length > 0) && (
                        <span className="pill pill-warning flex-shrink-0 tabular">
                          未承認 {pending.length + paidPending.length}日
                        </span>
                      )}
                    </div>
                    {req && (
                      <p className="mt-1 t-caption text-label-2 tabular">
                        提出: {formatLocalDateTime(req.submittedAt) || '-'}
                      </p>
                    )}

                    {/* 未承認 */}
                    {offRows.length > 0 && (
                      <div className="mt-4">
                        <h4 className="t-footnote font-semibold text-warning">
                          未承認の希望休（{pending.length}日）
                          <span className="font-normal text-label-2">— 各日で承認/却下できます</span>
                        </h4>
                        <ul className="mt-1 divide-y-[0.5px] divide-separator">
                          {req && offRows.map(d => renderDayChip(req, d))}
                        </ul>
                      </div>
                    )}

                    {/* 承認済 */}
                    {approved.length > 0 && (
                      <div className="mt-4">
                        <h4 className="t-footnote font-semibold text-success">承認済（{approved.length}日）</h4>
                        <ul className="mt-2 flex flex-wrap gap-2">
                          {req && approved.map(d => renderDayChip(req, d))}
                        </ul>
                      </div>
                    )}

                    {/* 却下 */}
                    {rejected.length > 0 && (
                      <div className="mt-4">
                        <h4 className="t-footnote font-semibold text-danger">却下（{rejected.length}日）</h4>
                        <ul className="mt-2 flex flex-wrap gap-2">
                          {req && rejected.map(d => renderDayChip(req, d))}
                        </ul>
                        {rejected.some(d => d.rejectionReason) && (
                          <ul className="mt-2 space-y-0.5 t-footnote text-danger">
                            {rejected.filter(d => d.rejectionReason).map(d => (
                              <li key={d.date} className="break-words">・{formatDayShort(d.date)}: {d.rejectionReason}</li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}

                    {/* 有給 */}
                    {paidRows.length > 0 && (
                      <div className="mt-4">
                        <h4 className="t-footnote font-semibold text-success">
                          未承認の有給（{paidPending.length}日）
                          <span className="font-normal text-label-2">— 承認すると有給を1日使います</span>
                        </h4>
                        <ul className="mt-1 divide-y-[0.5px] divide-separator">
                          {paidRows.map(p => renderPaidRow(group, p))}
                        </ul>
                      </div>
                    )}
                    {(paidApproved.length > 0 || paidRejected.length > 0) && (
                      <div className="mt-4">
                        <h4 className="t-footnote font-semibold text-label-2">有給（承認済 {paidApproved.length}日・却下 {paidRejected.length}日）</h4>
                        <ul className="mt-2 flex flex-wrap gap-2">
                          {[...paidApproved, ...paidRejected].map(p => renderPaidRow(group, p))}
                        </ul>
                        {paidRejected.some(p => p.remarks) && (
                          <ul className="mt-2 space-y-0.5 t-footnote text-danger">
                            {paidRejected.filter(p => p.remarks).map(p => (
                              <li key={p.id} className="break-words">・{formatDayShort(String(p.leaveDate).slice(0, 10))} 有給: {p.remarks}</li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}

                    {/* 備考 */}
                    {req?.remarks && (
                      <div className="mt-4 border-t-[0.5px] border-separator pt-3">
                        <h4 className="t-footnote font-semibold text-label-2">備考</h4>
                        <p className="mt-0.5 t-subhead whitespace-pre-wrap break-words">{req.remarks}</p>
                      </div>
                    )}

                    {offDays.length === 0 && group.paid.length === 0 && !req?.remarks && (
                      <p className="mt-3 t-subhead text-label-2">特に希望はありません</p>
                    )}
                  </article>
                );
              })}
            </div>
          )}

          <p className="section-footer">
            ※ 承認した希望休・有給は、スプレッドシートのシフト_YYYYMM シートへ転記してください。希望休は「休」、有給は「有給」と書いてください（確定シフトはスプレッドシートで管理する仕様です）。有給はマイページから申請されたものも表示しています。
          </p>
        </section>
      </main>

      <ResultToast message={message} setMessage={setMessage} reloadError={isLoading ? undefined : error} onReload={reload} />

      {/* 却下モーダル */}
      <Modal
        isOpen={!!pendingReject}
        onClose={() => setPendingReject(null)}
        busy={!!actionInFlight}
        title={pendingReject?.kind === 'paid' ? '有給を却下' : '希望休を却下'}
        size="sm"
      >
        <div className="space-y-4 pt-1">
          {pendingReject && (
            <p className="t-subhead text-label-2">
              <span className="font-semibold text-label">{pendingReject.staffName}</span>{' '}
              <span className={`font-semibold tabular ${dayColor(pendingReject.date)}`}>{formatDayShort(pendingReject.date)}</span> の{pendingReject.kind === 'paid' ? '有給' : '希望休'}を却下します。
            </p>
          )}
          <label className="block">
            <span className="label">却下理由 <span className="text-danger">*</span></span>
            <textarea
              value={rejectReason}
              onChange={e => setRejectReason(e.target.value)}
              rows={3}
              className="input min-h-24 resize-y"
              placeholder={`理由を入力してください（${pendingReject?.kind === 'paid' ? 'スタッフの希望シフトの画面に表示されます' : 'スタッフに通知されます'}）`}
              autoFocus
            />
          </label>
          {rejectError && <Notice type="error">{rejectError}</Notice>}
          <div className="grid grid-cols-2 gap-3 pt-2">
            <button
              type="button"
              onClick={() => setPendingReject(null)}
              className="btn btn-gray"
              disabled={!!actionInFlight}
            >
              キャンセル
            </button>
            <button
              type="button"
              onClick={submitReject}
              disabled={!!actionInFlight || !rejectReason.trim()}
              className="btn btn-danger"
            >
              {actionInFlight?.endsWith('|reject') ? <Spinner size={18} className="!text-current" /> : <X aria-hidden="true" />}
              却下する
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

/**
 * 承認・却下する 1 日。終わった後も、同じ高さの行のまま結果を出す
 * （行が消えて次の日のボタンが同じ場所に来ると、続けて押したときに次の日まで承認してしまうため）。
 */
function ReviewRow({ date, label, status, isBusy, isApproving, onApprove, onReject }: {
  date: string;
  /** ボタンの読み上げに使う（例: 「2/10（水）の有給」） */
  label: string;
  status: ShiftRequestDayStatus;
  isBusy: boolean;
  isApproving: boolean;
  onApprove: () => void;
  onReject: () => void;
}) {
  return (
    <li className="flex min-h-[53px] items-center gap-2 py-2.5">
      <span className={`flex-1 min-w-0 t-body font-medium tabular ${dayColor(date)}`}>
        {formatDayShort(date)}
      </span>
      {status === 'pending' ? (
        <>
          <button
            type="button"
            disabled={isBusy}
            onClick={onApprove}
            className={`btn btn-sm btn-tinted ${SMALL_BUTTON_HIT}`}
            aria-label={`${label}を承認`}
          >
            {isApproving ? <Spinner size={15} className="!text-current" /> : <Check aria-hidden="true" />}
            承認
          </button>
          <button
            type="button"
            disabled={isBusy}
            onClick={onReject}
            className={`btn btn-sm btn-danger-tinted ${SMALL_BUTTON_HIT}`}
            aria-label={`${label}を却下`}
          >
            <X aria-hidden="true" />
            却下
          </button>
        </>
      ) : (
        <span className={`pill ${status === 'approved' ? 'pill-success' : 'pill-danger'}`}>
          {status === 'approved' ? '承認済' : '却下'}
        </span>
      )}
    </li>
  );
}

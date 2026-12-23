import { useState, useId, useRef } from 'react';
import { Check, X, AlertCircle, AlertTriangle, ChevronDown, Info } from 'lucide-react';
import { paidLeaveApi, localDateKey } from '../../api';
import { refreshDashboard } from '../../api/dashboardStore';
import type { PaidLeaveRequest, PaidLeaveLedgerEntry } from '../../types';
import { useFetch } from '../../hooks/useFetch';
import { FetchError, Header, Loading, Modal, Notice, ResultToast, Spinner, type ResultMessage } from '../../components/common';
import { daysBetweenYmd, formatYmdJp, formatYmdSlash, isYmd } from '../../utils/paidLeaveGrant';
import { formatLocalDateTime } from '../../utils/calculations';
import { formatMonthDay } from '../../utils/yearMonth';

// 年 5 日の取得がまだ足りず、期限まで残りこの日数以下なら注意の色で知らせる
const OBLIGATION_WARN_DAYS = 90;

// 小さいボタン（見た目は高さ 32px）の押せる範囲を、上下に広げて 44px にする
const SMALL_BUTTON_HIT = "relative after:absolute after:inset-x-0 after:-inset-y-1.5 after:content-['']";

/** 'YYYY-MM-DD' → '2026年10月21日（水）' */
function formatYmdWithWeekday(ymd: string): string {
  return isYmd(ymd) ? `${ymd.slice(0, 4)}年${formatMonthDay(ymd)}` : ymd;
}

const LEDGER_LABELS: Record<PaidLeaveLedgerEntry['kind'], { text: string; pill: string }> = {
  grant: { text: '付与', pill: 'pill-success' },
  lapse: { text: '時効', pill: 'pill-neutral' },
  start: { text: '開始', pill: 'pill-info' },
  adjust: { text: '調整', pill: 'pill-tint' },
};

type RegisterDraft = { staffId: string; name: string; leaveDate: string; remarks: string; balance: number | null };

export function PaidLeaveManagement() {
  const formId = useId();

  const overviewFetch = useFetch(paidLeaveApi.overview);
  const requestsFetch = useFetch(paidLeaveApi.getAll);
  const overview = overviewFetch.data;
  const requests = requestsFetch.data;
  const fetchError = overviewFetch.error || requestsFetch.error;
  const reload = () => {
    overviewFetch.reload();
    requestsFetch.reload();
  };
  const [message, setMessage] = useState<ResultMessage | null>(null);

  // 有給の登録
  const [regStaffId, setRegStaffId] = useState('');
  const [regDate, setRegDate] = useState('');
  const [regRemarks, setRegRemarks] = useState('');
  const [confirmDraft, setConfirmDraft] = useState<RegisterDraft | null>(null);
  const [isRegistering, setIsRegistering] = useState(false);
  const [registerError, setRegisterError] = useState('');
  const registerSectionRef = useRef<HTMLElement>(null);

  // シフト表で有給なのに未登録の日 → 登録欄にスタッフと日付を入れる（登録は確認してから）
  const prefillRegister = (staffId: string, date: string) => {
    setRegStaffId(staffId);
    setRegDate(date);
    setRegisterError('');
    registerSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  // 承認・却下。送っている間は '申請のID|approved' のように入る
  const [sending, setSending] = useState('');
  // 押してから一覧を取り直すまで、どの承認・却下も押させない（続けて押して、次の人まで承認しないように）
  const isBusy = !!sending || !overviewFetch.isFresh || !requestsFetch.isFresh;
  // この画面で承認・却下を押した申請。行が消えて次の人のボタンが同じ場所に来ないよう、終わった後も同じ行に残す
  const [reviewed, setReviewed] = useState<ReadonlySet<string>>(new Set());

  // 承認済みの取り消し
  const [cancelTarget, setCancelTarget] = useState<PaidLeaveRequest | null>(null);
  const [cancelError, setCancelError] = useState('');
  const [isCancelling, setIsCancelling] = useState(false);

  // 付与の履歴を開いているスタッフ
  const [openLedger, setOpenLedger] = useState<Set<string>>(new Set());

  const handleReview = async (request: PaidLeaveRequest, status: 'approved' | 'rejected') => {
    const label = status === 'approved' ? '承認' : '却下';
    setSending(`${request.id}|${status}`);
    setReviewed(prev => new Set(prev).add(request.id));
    setMessage(null);
    try {
      const response = await paidLeaveApi.updateStatus(request.id, status, request.status);
      if (response.success) {
        setMessage({ type: 'success', text: `有給休暇を${label}しました` });
        refreshDashboard(true);
      } else {
        setMessage({ type: 'error', text: response.error || `${label}に失敗しました` });
      }
    } catch {
      setMessage({ type: 'error', text: `${label}に失敗しました` });
    } finally {
      setSending('');
      reload(); // 失敗したときも取り直す（ほかの画面で変わっているかもしれないため）
    }
  };

  // 登録ボタン → 確認のシートを開く
  const handleRegisterSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setRegisterError('');
    const staff = overview?.find(s => s.staffId === regStaffId);
    if (!staff) {
      setRegisterError('スタッフを選んでください');
      return;
    }
    if (!isYmd(regDate)) {
      setRegisterError('日付を選んでください');
      return;
    }
    setConfirmDraft({ staffId: staff.staffId, name: staff.name, leaveDate: regDate, remarks: regRemarks.trim(), balance: staff.balance });
  };

  const handleRegisterConfirm = async () => {
    if (!confirmDraft) return;
    setIsRegistering(true);
    try {
      const res = await paidLeaveApi.register(confirmDraft.staffId, confirmDraft.leaveDate, confirmDraft.remarks || undefined);
      if (res.success && res.data) {
        const removed = res.data.removedOffDays > 0 ? '同じ日の希望休を取り消しました。' : '';
        const converted = res.data.convertedPending ? '承認待ちだった申請を承認済みにしました。' : '';
        setMessage({
          type: 'success',
          text: `${confirmDraft.name}さんの${formatYmdJp(confirmDraft.leaveDate)}を有給として登録しました（残り ${res.data.balance} 日）。${converted}${removed}`,
        });
        setConfirmDraft(null);
        setRegDate('');
        setRegRemarks('');
        refreshDashboard(true);
      } else {
        setRegisterError(res.error || '登録に失敗しました');
        setConfirmDraft(null);
      }
    } catch {
      setRegisterError('登録に失敗しました');
      setConfirmDraft(null);
    } finally {
      setIsRegistering(false);
      reload(); // 失敗したときも取り直す（登録はできていて、返事だけが届かなかったのかもしれないため）
    }
  };

  const handleCancelConfirm = async () => {
    if (!cancelTarget) return;
    setIsCancelling(true);
    setCancelError('');
    try {
      const res = await paidLeaveApi.updateStatus(cancelTarget.id, 'rejected', cancelTarget.status, '管理者が取り消し');
      if (res.success) {
        const left = res.data?.balance === undefined ? '' : `（残り ${res.data.balance} 日）`;
        setMessage({ type: 'success', text: `${cancelTarget.name}さんの${formatYmdJp(cancelTarget.leaveDate)}の有給を取り消しました${left}` });
        setCancelTarget(null);
        refreshDashboard(true);
      } else {
        setCancelError(res.error || '取り消しに失敗しました');
      }
    } catch {
      setCancelError('取り消しに失敗しました');
    } finally {
      setIsCancelling(false);
      reload();
    }
  };

  const toggleLedger = (staffId: string) => {
    setOpenLedger(prev => {
      const next = new Set(prev);
      if (next.has(staffId)) next.delete(staffId);
      else next.add(staffId);
      return next;
    });
  };

  const getStatusBadge = (status: PaidLeaveRequest['status']) => {
    switch (status) {
      case 'pending':
        return <span className="pill pill-warning flex-shrink-0">申請中</span>;
      case 'approved':
        return <span className="pill pill-success flex-shrink-0">承認済</span>;
      case 'rejected':
        return <span className="pill pill-danger flex-shrink-0">却下</span>;
      case 'cancelled':
        return <span className="pill pill-neutral flex-shrink-0">取消</span>;
    }
  };

  const pendingCount = (requests ?? []).filter(r => r.status === 'pending').length;
  const pendingRows = (requests ?? [])
    .filter(r => r.status === 'pending' || reviewed.has(r.id))
    .sort((a, b) => (a.leaveDate < b.leaveDate ? -1 : 1));
  const processedRequests = (requests ?? [])
    .filter(r => r.status !== 'pending')
    .sort((a, b) => (a.leaveDate < b.leaveDate ? 1 : -1));

  return (
    <div className="page">
      <Header title="有給休暇" backTo="/admin/more" backLabel="その他" backMobileOnly />

      <main className="page-content">
        {!overview || !requests ? (
          fetchError ? <FetchError error={fetchError} onRetry={reload} className="mt-2" /> : (
            <div className="card mt-2">
              <Loading message="読み込み中..." />
            </div>
          )
        ) : (
          <>
            {/* 承認待ちの申請（このページで主に行う操作なので先頭に置く） */}
            <section className="section">
              <h2 className="section-header">
                承認待ち申請
                {pendingCount > 0 && !fetchError && <span className="tabular">{pendingCount}件</span>}
              </h2>
              <div className="list-group">
                {pendingRows.length === 0 ? (
                  <div className="list-row">
                    <span className="t-body text-label-2">承認待ちの申請はありません</span>
                  </div>
                ) : (
                  pendingRows.map(request => (
                    <div key={request.id} className="list-row">
                      <div className="list-row-title">
                        <p className="t-body truncate">{request.name}</p>
                        <p className="t-footnote text-label-2 tabular">取得希望日: {formatYmdSlash(request.leaveDate)}</p>
                        <p className="t-footnote text-label-2 tabular">申請日: {formatLocalDateTime(request.requestDate).slice(0, 10)}</p>
                      </div>
                      {request.status !== 'pending' ? getStatusBadge(request.status) : (
                        <div className="flex flex-shrink-0 items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleReview(request, 'approved')}
                            disabled={isBusy}
                            className={`btn btn-sm btn-filled ${SMALL_BUTTON_HIT}`}
                          >
                            {sending === `${request.id}|approved` ? <Spinner size={15} className="!text-current" /> : <Check aria-hidden="true" />}
                            承認
                          </button>
                          <button
                            type="button"
                            onClick={() => handleReview(request, 'rejected')}
                            disabled={isBusy}
                            className={`btn btn-sm btn-danger-tinted ${SMALL_BUTTON_HIT}`}
                          >
                            {sending === `${request.id}|rejected` ? <Spinner size={15} className="!text-current" /> : <X aria-hidden="true" />}
                            却下
                          </button>
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </section>

            {/* 管理者による有給の登録 */}
            <section ref={registerSectionRef} className="section scroll-mt-24" aria-labelledby={`${formId}-title`}>
              <h2 id={`${formId}-title`} className="section-header">有給を登録</h2>
              <form className="card space-y-4" onSubmit={handleRegisterSubmit} noValidate>
                <div>
                  <label htmlFor={`${formId}-staff`} className="label">スタッフ</label>
                  <select
                    id={`${formId}-staff`}
                    value={regStaffId}
                    onChange={e => setRegStaffId(e.target.value)}
                    className="input"
                  >
                    <option value="">選択してください</option>
                    {overview.map(s => (
                      <option key={s.staffId} value={s.staffId}>
                        {s.name}（残り {s.balance ?? '-'} 日）
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor={`${formId}-date`} className="label">日付</label>
                  <input
                    id={`${formId}-date`}
                    type="date"
                    value={regDate}
                    onChange={e => setRegDate(e.target.value)}
                    className="input"
                  />
                </div>
                <div>
                  <label htmlFor={`${formId}-remarks`} className="label">メモ（任意）</label>
                  <input
                    id={`${formId}-remarks`}
                    type="text"
                    value={regRemarks}
                    onChange={e => setRegRemarks(e.target.value)}
                    maxLength={200}
                    placeholder="例: 年末の休み"
                    className="input"
                  />
                </div>
                {registerError && (
                  <div className="callout callout-danger" role="alert">
                    <AlertCircle aria-hidden="true" />
                    <p className="font-medium break-words">{registerError}</p>
                  </div>
                )}
                <button type="submit" className="btn btn-filled btn-block" disabled={!regStaffId || !regDate}>
                  承認済みの有給として登録
                </button>
              </form>
              <p className="section-footer">
                過去の日や、希望休の提出期限を過ぎた月の有給も登録できます。登録すると有給を 1 日使い、同じ日の希望休は取り消されます。
              </p>
            </section>

            {/* スタッフ別 */}
            <section className="section">
              <h2 className="section-header">スタッフ別</h2>
              {overview.length === 0 ? (
                <div className="list-group">
                  <div className="list-row">
                    <span className="t-body text-label-2">在籍中のスタッフがいません</span>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  {overview.map(s => {
                    const isOpen = openLedger.has(s.staffId);
                    const ledgerId = `${formId}-ledger-${s.staffId}`;
                    const ob = s.obligation;
                    const obDone = ob ? ob.taken >= ob.required : false;
                    const obShort = ob ? Math.max(0, ob.required - ob.taken) : 0;
                    const obWarn = !!ob && obShort > 0 && daysBetweenYmd(localDateKey(), ob.periodEnd) <= OBLIGATION_WARN_DAYS;
                    return (
                      <div key={s.staffId} className="list-group">
                        <div className="list-row">
                          <div className="list-row-title">
                            <p className="t-headline truncate">{s.name}</p>
                            <p className="t-footnote text-label-2 tabular">
                              {s.hireDate ? `入社 ${formatYmdSlash(s.hireDate)}` : '入社日が未登録です'}
                            </p>
                          </div>
                          <p className="flex-shrink-0 font-rounded tabular leading-none" aria-label={`残り ${s.balance ?? '-'} 日`}>
                            <span className="text-[28px] font-semibold tracking-tight">{s.balance ?? '-'}</span>
                            <span className="t-subhead ml-0.5 text-label-2">日</span>
                          </p>
                        </div>
                        {s.needsRecount && (
                          <div className="list-row items-start">
                            <AlertTriangle className="mt-0.5 h-5 w-5 flex-shrink-0 text-warning" aria-hidden="true" />
                            <div className="list-row-title">
                              <p className="t-body">
                                {s.balance === null ? `有給残日数が数字になっていません。いまの値は${s.balanceText}です。` : '入社日と、有給の付与の記録が合っていません'}
                              </p>
                              <p className="t-footnote text-label-2">
                                自動の付与を止めています。「スタッフ」の画面でこの人を編集して、
                                {s.hireDate ? '保存すると、入社日から有給を数え直します。' : '「有給休暇残日数」に正しい日数を入れて保存してください。'}
                              </p>
                            </div>
                          </div>
                        )}
                        {s.pending > 0 && (
                          <div className="list-row">
                            <span className="list-row-title t-body">承認待ち</span>
                            <span className="list-row-detail tabular">
                              {s.pending}日（あと {Math.max(0, s.available)} 日申請できる）
                            </span>
                          </div>
                        )}
                        <div className="list-row">
                          <span className="list-row-title t-body">次の付与</span>
                          <span className="list-row-detail tabular">
                            {s.nextGrant
                              ? `${formatYmdSlash(s.nextGrant.date)} に ${s.nextGrant.days}日`
                              : s.hireDate ? '退職日までにありません' : '入社日を登録すると表示されます'}
                          </span>
                        </div>
                        {ob && (
                          <div className="list-row">
                            <div className="list-row-title">
                              <p className="t-body">年5日の取得</p>
                              <p className={`t-footnote tabular ${obWarn ? 'text-warning font-medium' : 'text-label-2'}`}>
                                {formatYmdSlash(ob.periodEnd)} までに {ob.required} 日
                                {obWarn && `（あと ${obShort} 日必要）`}
                              </p>
                            </div>
                            <span
                              className={`list-row-detail tabular ${obDone ? '!text-success' : obWarn ? '!text-warning font-semibold' : ''}`}
                            >
                              {ob.taken} / {ob.required} 日
                            </span>
                          </div>
                        )}
                        {(s.shiftPaidLeaveUnregistered?.length ?? 0) > 0 && (
                          <div className="list-row items-start">
                            <AlertTriangle className="mt-0.5 h-5 w-5 flex-shrink-0 text-warning" aria-hidden="true" />
                            <div className="list-row-title">
                              <p className="t-body">シフト表は有給・登録できていない日</p>
                              <p className="t-footnote text-label-2">
                                取り消し・却下した日、残日数が足りない日、出勤の記録がある日などです。日付を押すと「有給を登録」に入ります。
                              </p>
                              <div className="mt-2 flex flex-wrap gap-2">
                                {(s.shiftPaidLeaveUnregistered || []).map(d => (
                                  <button
                                    key={d}
                                    type="button"
                                    onClick={() => prefillRegister(s.staffId, d)}
                                    className={`btn btn-sm btn-tinted tabular ${SMALL_BUTTON_HIT}`}
                                    aria-label={`${s.name}さんの${formatYmdSlash(d)}を「有給を登録」に入れる`}
                                  >
                                    {formatYmdSlash(d)}
                                  </button>
                                ))}
                              </div>
                            </div>
                          </div>
                        )}
                        {!!s.paidLeaveNotInShift?.length && (
                          <div className="list-row items-start">
                            <AlertTriangle className="mt-0.5 h-5 w-5 flex-shrink-0 text-warning" aria-hidden="true" />
                            <div className="list-row-title">
                              <p className="t-body">有給の登録があり、シフト表は有給ではない日</p>
                              <p className="t-subhead tabular">{s.paidLeaveNotInShift.map(formatYmdSlash).join('、')}</p>
                              <p className="t-footnote text-label-2">
                                有給で休んでいなければ、下の「処理済み申請履歴」で取り消してください。休んでいれば、シフト表に「有給」と書いてください。
                              </p>
                            </div>
                          </div>
                        )}
                        <button
                          type="button"
                          className="list-row"
                          onClick={() => toggleLedger(s.staffId)}
                          aria-expanded={isOpen}
                          aria-controls={ledgerId}
                        >
                          <span className="list-row-title t-body text-tint">付与の履歴</span>
                          <ChevronDown
                            className={`h-4 w-4 flex-shrink-0 text-label-3 transition-transform ${isOpen ? 'rotate-180' : ''}`}
                            aria-hidden="true"
                          />
                        </button>
                        {isOpen && (
                          <div id={ledgerId}>
                            {s.ledger.length === 0 ? (
                              <div className="list-row">
                                <span className="t-footnote text-label-2">まだ記録はありません（付与日が来ると記録されます）</span>
                              </div>
                            ) : (
                              s.ledger.map((e, i) => {
                                const label = LEDGER_LABELS[e.kind];
                                return (
                                  <div key={`${e.kind}-${e.date}-${i}`} className="list-row items-start">
                                    <span className={`pill ${label.pill} mt-0.5 flex-shrink-0`}>{label.text}</span>
                                    <div className="list-row-title">
                                      <p className="t-subhead tabular">
                                        {formatYmdSlash(e.date)}
                                        {e.kind !== 'start' && (
                                          <span className="ml-2 font-semibold">
                                            {e.days > 0 ? `+${e.days}` : e.days}日
                                          </span>
                                        )}
                                        {e.serviceLength && (
                                          <span className="ml-2 text-label-2">勤続{e.serviceLength}</span>
                                        )}
                                      </p>
                                      {e.kind === 'grant' && e.expiresOn && (
                                        <p className="t-footnote text-label-2 tabular">有効期限 {formatYmdSlash(e.expiresOn)}</p>
                                      )}
                                      {e.remarks && <p className="t-footnote text-label-2 break-words">{e.remarks}</p>}
                                    </div>
                                    {e.balanceAfter !== null && e.balanceAfter !== undefined && (
                                      <span className="t-footnote tabular text-label-2 flex-shrink-0 mt-0.5">残 {e.balanceAfter}日</span>
                                    )}
                                  </div>
                                );
                              })
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
              <div className="callout callout-info mt-3">
                <Info aria-hidden="true" />
                <p className="t-footnote">
                  入社日から6ヶ月で10日、その後1年ごとに11・12・14・16・18・20日を自動で付与します（出勤率8割以上が前提）。付与から2年たって使わなかった分は、古い付与分から先に使ったものとして自動で消えます。週4日以下のパートの方の少ない日数（比例付与）には対応していないため、その場合はスタッフ管理で残日数を調整してください。シフト表に「有給」と書いた日は、自動で承認済みの有給として登録されます（約10分ごと・この画面を開いたとき）。シフト表で「休」や時刻に書き換えると、自動で取り消されて残日数が戻ります。どちらも、前月から3か月先までのシフト表が対象です。それより前の月は、この画面で登録・取り消しをしてください。
                </p>
              </div>
            </section>

            {/* 処理済みの申請 */}
            <section className="section">
              <h2 className="section-header">処理済み申請履歴</h2>
              <div className="list-group">
                {processedRequests.length === 0 ? (
                  <div className="list-row">
                    <span className="t-body text-label-2">処理済みの申請はありません</span>
                  </div>
                ) : (
                  processedRequests.map(request => (
                    <div key={request.id} className="list-row">
                      <div className="list-row-title">
                        <p className="t-body truncate">{request.name}</p>
                        <p className="t-footnote text-label-2 tabular flex flex-wrap gap-x-3">
                          <span>取得日: {formatYmdSlash(request.leaveDate)}</span>
                          <span>申請日: {formatLocalDateTime(request.requestDate).slice(0, 10)}</span>
                        </p>
                        {request.remarks && <p className="t-footnote text-label-2 break-words">{request.remarks}</p>}
                      </div>
                      <div className="flex flex-shrink-0 flex-col items-end gap-1.5">
                        {getStatusBadge(request.status)}
                        {request.status === 'approved' && (
                          <button
                            type="button"
                            onClick={() => { setCancelTarget(request); setCancelError(''); }}
                            disabled={isBusy}
                            className={`btn btn-sm btn-plain !px-1 !min-h-0 text-danger ${SMALL_BUTTON_HIT}`}
                            aria-label={`${request.name}さんの${formatYmdSlash(request.leaveDate)}の有給を取り消す`}
                          >
                            取り消す
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </section>
          </>
        )}
      </main>

      <ResultToast message={message} setMessage={setMessage} reloadError={overview && requests && fetchError} onReload={reload} />

      {/* 登録の確認 */}
      <Modal isOpen={!!confirmDraft} onClose={() => !isRegistering && setConfirmDraft(null)} title="有給を登録しますか？" size="sm">
        {confirmDraft && (
          <div className="space-y-4">
            <div className="list-group">
              <div className="list-row">
                <span className="list-row-title t-body text-label-2">スタッフ</span>
                <span className="t-body font-medium">{confirmDraft.name}</span>
              </div>
              <div className="list-row">
                <span className="list-row-title t-body text-label-2">日付</span>
                <span className="t-body font-medium tabular">{formatYmdWithWeekday(confirmDraft.leaveDate)}</span>
              </div>
              {confirmDraft.remarks && (
                <div className="list-row">
                  <span className="list-row-title t-body text-label-2">メモ</span>
                  <span className="t-body break-words text-right">{confirmDraft.remarks}</span>
                </div>
              )}
            </div>
            <p className="t-footnote text-label-2">
              承認済みの有給として登録します（いまの残日数 {confirmDraft.balance ?? '-'} 日）。同じ日に希望休がある場合は取り消されます。
            </p>
            <div className="grid grid-cols-2 gap-3">
              <button type="button" className="btn btn-gray" onClick={() => setConfirmDraft(null)} disabled={isRegistering}>
                キャンセル
              </button>
              <button type="button" className="btn btn-filled" onClick={handleRegisterConfirm} disabled={isRegistering}>
                {isRegistering ? <Spinner /> : '登録する'}
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* 取り消しの確認 */}
      <Modal isOpen={!!cancelTarget} onClose={() => !isCancelling && setCancelTarget(null)} title="有給を取り消しますか？" size="sm">
        {cancelTarget && (
          <div className="space-y-4">
            <p className="t-body">
              {cancelTarget.name}さんの{formatYmdWithWeekday(cancelTarget.leaveDate)}の有給を取り消します。
            </p>
            <p className="t-footnote text-label-2">
              いまの残日数から引いてある有給なら、1 日戻ります（入社日より前の有給や、時効になった付与分から使った有給では、残日数は変わりません）。
              登録時に取り消した希望休は元に戻りません。必要な場合は希望シフトの画面などで対応してください。
            </p>
            {cancelError && <Notice type="error">{cancelError}</Notice>}
            <div className="grid grid-cols-2 gap-3">
              <button type="button" className="btn btn-gray" onClick={() => setCancelTarget(null)} disabled={isCancelling}>
                やめる
              </button>
              <button type="button" className="btn btn-danger" onClick={handleCancelConfirm} disabled={isCancelling}>
                {isCancelling ? <Spinner /> : '取り消す'}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

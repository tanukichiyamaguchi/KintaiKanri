import { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { LogIn, LogOut, CheckCircle2, AlertCircle } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { attendanceApi, submissionApi, readCache, writeCache } from '../../api';
import type { ClockType, WorkStatus, ClockRecord, ClockGate, PaidLeaveNotice, TodayAttendance } from '../../types';
import { FetchError, Header, Modal, Notice, SubmissionDeadlineBanner, PaidLeaveNoticeBanner, Spinner } from '../../components/common';
import { WorkRing } from '../../components/common/WorkRing';
import { calcElapsedMinutes, computeWorkMinutes, getLegalBreakMinutes } from '../../utils/breakCalculator';
import { toJapanTime } from '../../utils/calculations';
import { computeWorkedMinutes, formatDuration } from '../../utils/workTime';
import { formatMonthDay } from '../../utils/yearMonth';

interface ClockCache {
  status: WorkStatus;
  records: ClockRecord[];
  // 出勤簿で手で直した休憩（分）。直していなければ null
  manualBreak?: number | null;
  gate: ClockGate | null;
  // 「年5日の有給を取りましょう」のお知らせ（打刻の取得 clock-gate にだけ入るので別に持つ）
  plNotice?: PaidLeaveNotice | null;
}

const LOAD_ERROR = '勤怠情報の取得に失敗しました。通信状況をご確認のうえ、もう一度読み込んでください。';

function hhmm(d: Date): string {
  return toJapanTime(d).slice(11, 16);
}

/** この画面での今日。端末の時計が少し進んでいても、サーバーより先に次の日にならないよう、1 分だけ遅らせる。 */
function clockDay(): string {
  return toJapanTime(new Date(Date.now() - 60 * 1000)).slice(0, 10);
}

export function ClockPage() {
  const navigate = useNavigate();
  const { staff, isAuthenticated } = useAuth();

  // 今日のこのスタッフの保存内容（前回の表示内容）。あればすぐ表示し、裏で最新を取得する。
  const today = clockDay();
  const cacheKey = staff ? `clock:${staff.staffId}:${today}` : '';
  const [initialCache] = useState(() => (cacheKey ? readCache<ClockCache>(cacheKey) : undefined));

  const [status, setStatus] = useState<WorkStatus>(initialCache?.status ?? 'not_started');
  const [records, setRecords] = useState<ClockRecord[]>(initialCache?.records ?? []);
  const [manualBreak, setManualBreak] = useState<number | null>(initialCache?.manualBreak ?? null);
  const [isClocking, setIsClocking] = useState(false);
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [gate, setGate] = useState<ClockGate | null>(initialCache?.gate ?? null);
  const [plNotice, setPlNotice] = useState<PaidLeaveNotice | null>(initialCache?.plNotice ?? null);
  const plNoticeRef = useRef<PaidLeaveNotice | null>(initialCache?.plNotice ?? null);
  // 今日の分の読込が一度でも成功したか / 直近の失敗の理由。成功していない間に失敗したら「状態不明」として
  // ボタンを無効化し、既定値(未出勤)を正しい状態として見せない（サイレント失敗＋誤操作を防ぐ）。
  // 保存内容がある場合は、それを「今日の状態」として表示・操作できる（サーバーが最終確認する）。
  const [loaded, setLoaded] = useState(!!initialCache);
  const [loadError, setLoadError] = useState('');
  const [now, setNow] = useState(() => new Date());
  // 【高速化 1-D】visibilitychange/focus/pageshow が短時間に連発しても
  // 無駄な往復を出さないよう、直近取得から数秒はスキップするデバウンス。
  const lastFetchAtRef = useRef(0);
  const FETCH_DEBOUNCE_MS = 3000;
  // 打刻や日付が変わるより前に始まった取得の結果で、今の状態を上書きしないための通し番号
  const generationRef = useRef(0);

  // 日付が変わったら、前の日の「退勤済み」などを今日の状態として見せないよう、まだ取得していない状態に戻す
  // （cacheKey も変わるので、続けて今日の分を取得する）
  const dayRef = useRef(today);
  const startNewDay = useCallback(() => {
    if (dayRef.current === clockDay()) return;
    dayRef.current = clockDay();
    generationRef.current += 1;
    setStatus('not_started');
    setRecords([]);
    setManualBreak(null);
    setLoaded(false);
    setLoadError('');
    setMessage(null);
  }, []);

  useEffect(() => {
    if (!isAuthenticated || !staff) {
      navigate('/');
    }
  }, [isAuthenticated, staff, navigate]);

  // 時計（1 秒ごと）
  useEffect(() => {
    const id = window.setInterval(() => {
      startNewDay();
      setNow(new Date());
    }, 1000);
    return () => window.clearInterval(id);
  }, [startNewDay]);

  // サーバーから受け取った今日の状態を表示し、次に開いたときのために保存する
  const applyToday = useCallback((data: TodayAttendance, nextGate: ClockGate | null) => {
    const row = data.currentRecord;
    const next = {
      status: data.status || 'not_started',
      records: data.records || [],
      manualBreak: row?.break_minutes_is_manual === true ? Number(row.break_minutes) || 0 : null,
    };
    setStatus(next.status);
    setRecords(next.records);
    setManualBreak(next.manualBreak);
    setLoaded(true);
    setLoadError('');
    if (cacheKey) writeCache<ClockCache>(cacheKey, { ...next, gate: nextGate, plNotice: plNoticeRef.current });
  }, [cacheKey]);

  // 今日の状態を取得して画面に反映する。取得できたら、その内容を返す
  const fetchTodayAttendance = useCallback(async (): Promise<TodayAttendance | undefined> => {
    if (!staff) return;
    startNewDay();
    const generation = generationRef.current;
    try {
      const [todayRes, gateRes] = await Promise.all([
        attendanceApi.getToday(staff.staffId),
        submissionApi.clockGate(staff.staffId),
      ]);
      startNewDay();
      // 取得中に打刻したり日付が変わったりした場合、この結果は古い状態なので捨てる
      if (generation !== generationRef.current) return;
      // apiRequest は失敗時も reject せず {success:false} を返すため、catch ではなく
      // success フラグで判定する（catch は防御的フォールバックとしてのみ残す）。
      const nextGate = gateRes.success && gateRes.data ? gateRes.data : null;
      // 年5日のお知らせは clock-gate の取得にだけ入る（打刻の応答の gate には入らない）
      if (nextGate && 'paidLeaveNotice' in nextGate) {
        plNoticeRef.current = nextGate.paidLeaveNotice ?? null;
        setPlNotice(plNoticeRef.current);
      }
      if (todayRes.success && todayRes.data) {
        applyToday(todayRes.data, nextGate);
      } else {
        setLoadError(todayRes.error || LOAD_ERROR);
      }
      if (nextGate) {
        setGate(nextGate);
      }
      return todayRes.data;
    } catch {
      if (generation === generationRef.current) setLoadError(LOAD_ERROR);
    }
  }, [staff, applyToday, startNewDay]);

  useEffect(() => {
    fetchTodayAttendance();
    lastFetchAtRef.current = Date.now();

    // 【高速化 1-D】visibilitychange/focus/pageshow が短時間に連発しても
    // 直近取得から FETCH_DEBOUNCE_MS 以内ならスキップする（無駄な往復を抑制）。
    const debouncedFetch = () => {
      const t = Date.now();
      if (t - lastFetchAtRef.current < FETCH_DEBOUNCE_MS) return;
      lastFetchAtRef.current = t;
      fetchTodayAttendance();
    };
    // タブに戻ってきた時 / フォーカス時に即時更新（出勤簿提出直後の古いゲート状態を解消）
    const onVisible = () => { if (document.visibilityState === 'visible') debouncedFetch(); };
    // ブラウザの「戻る」等で bfcache から復元された場合は focus/visibilitychange が
    // 発火しないため、pageshow(persisted) でも必ず再取得する。
    // （出勤簿を提出→戻る で古い「未提出」リマインドが残るのを防ぐ）
    const onPageShow = (e: PageTransitionEvent) => { if (e.persisted) debouncedFetch(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', debouncedFetch);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', debouncedFetch);
      window.removeEventListener('pageshow', onPageShow);
    };
  }, [fetchTodayAttendance]);

  const handleClockIn = async () => {
    if (!staff) return;
    await performClock('clock_in');
  };

  const handleClockOutClick = () => {
    setMessage(null);
    setShowConfirmModal(true);
  };

  const performClock = async (type: ClockType) => {
    if (!staff) return;
    const label = type === 'clock_in' ? '出勤' : '退勤';
    // これより前に始まった取得の結果は使わない
    const generation = ++generationRef.current;

    // 【高速化 1-C: 楽観的更新】サーバ応答を待たず、押した瞬間に画面の状態を
    // 先行更新する（体感を「タップ→即反応」にする）。records は表示用の
    // 簡易エントリを積むだけで、確定値は成功時にサーバの today で上書きする。
    const prevStatus = status;
    const prevRecords = records;
    const optimisticTime = new Date().toISOString();
    setStatus(type === 'clock_in' ? 'working' : 'finished');
    setRecords(prev => [...prev, { type, time: optimisticTime }]);

    setIsClocking(true);
    setMessage(null);

    try {
      const response = await attendanceApi.clock(staff.staffId, type);
      startNewDay();
      // 記録している間に日付が変わっていたら、前の日の状態は出さず、今日の状態を取得し直す
      const isSameDay = generation === generationRef.current;
      // 返事を待つ間に始まった取得は、記録する前の状態を読んでいることがあるので使わない
      generationRef.current += 1;
      if (response.success) {
        // 端末の時計がずれているとサーバーの時刻で記録されるので、記録された時刻を出す
        const recordedTime = response.data?.today?.records?.find(r => r.type === type)?.time || optimisticTime;
        setMessage({ type: 'success', text: `${label}を記録しました（${hhmm(new Date(recordedTime))}）` });
        // 【高速化 1-B】打刻レスポンスに同梱された today/gate があればそれを
        // 正として反映し、追加の getToday/clockGate 往復を省略する
        // （デモモード等で同梱が無い場合のみフォールバックで再取得）。
        if (isSameDay && response.data?.today) {
          applyToday(response.data.today, response.data.gate ?? gate);
        }
        if (response.data?.gate) {
          setGate(response.data.gate);
        }
        if (!isSameDay || !response.data?.today || !response.data?.gate) {
          await fetchTodayAttendance();
        }
        setShowConfirmModal(false);
      } else {
        // 楽観的更新を巻き戻し、サーバの拒否理由を表示。
        if (isSameDay) {
          setStatus(prevStatus);
          setRecords(prevRecords);
        }
        setMessage({ type: 'error', text: response.error || '打刻に失敗しました' });
        // クライアント状態がサーバとズレて拒否された場合に備え、最新状態へ再同期。
        // （「既に出勤済み」等の拒否時にボタン可否を正しく再計算しソフトロックを防ぐ）
        const recorded = (await fetchTodayAttendance())?.records?.find(r => r.type === type);
        if (recorded) {
          // 返事が届かなかっただけで、記録はできていた（または、先に記録してあった）
          setMessage({ type: 'success', text: `${label}は記録されています（${hhmm(new Date(recorded.time))}）` });
          setShowConfirmModal(false);
        }
      }
    } catch {
      if (generation === generationRef.current) {
        setStatus(prevStatus);
        setRecords(prevRecords);
      }
      setMessage({ type: 'error', text: '打刻に失敗しました' });
      await fetchTodayAttendance();
    } finally {
      setIsClocking(false);
    }
  };

  const isWorking = status === 'working';
  const isFinished = status === 'finished';
  const hasClockIn = records.some(r => r.type === 'clock_in');
  const hasClockOut = records.some(r => r.type === 'clock_out');
  // 【撤去】前月出勤簿の未提出による打刻ブロックは廃止。打刻の可否はゲートに依存しない。
  // 状態不明（今日の分を一度も読み込めていない）のときは、古い既定値で誤操作させないよう両ボタンを無効化する。
  const stateUnknown = !!loadError && !loaded;
  const clockInDisabled = stateUnknown || isWorking || isFinished || hasClockIn;
  const clockOutDisabled = stateUnknown || !isWorking || isFinished || hasClockOut;
  const waitingFirstLoad = !loaded && !loadError;

  const clockInRecord = records.find(r => r.type === 'clock_in');
  const clockOutRecord = records.find(r => r.type === 'clock_out');
  const clockInAt = clockInRecord ? new Date(clockInRecord.time) : null;
  const clockOutAt = clockOutRecord ? new Date(clockOutRecord.time) : null;
  // 退勤したときの実働。サーバーが記録する実働とそろえる（時刻は分まで。出勤簿で手で直した休憩があれば、それを引く）
  const workedUntil = (clockOut: Date): number => {
    if (!clockInAt) return 0;
    const [start, end] = [hhmm(clockInAt), hhmm(clockOut)];
    return computeWorkMinutes(start, end, manualBreak ?? getLegalBreakMinutes(calcElapsedMinutes(start, end)));
  };
  const workedMinutes = clockOutAt ? workedUntil(clockOutAt) : computeWorkedMinutes(clockInAt, isWorking ? now : null);

  const statusPill = (() => {
    if (waitingFirstLoad) return { text: '確認中', cls: 'pill-neutral' };
    if (stateUnknown) return { text: '状態を確認できません', cls: 'pill-danger' };
    switch (status) {
      case 'working': return { text: '勤務中', cls: 'pill-success' };
      case 'finished': return { text: '退勤済み', cls: 'pill-info' };
      default: return { text: '未出勤', cls: 'pill-neutral' };
    }
  })();

  // 主ボタン: 次に行う打刻だけを大きく出す（出勤前 → 出勤 / 勤務中 → 退勤）
  const primary = (() => {
    if (isClocking) return { label: '記録しています…', icon: <Spinner size={18} className="!text-current" />, onClick: undefined, disabled: true, style: 'btn-filled' };
    if (waitingFirstLoad) return { label: '読み込み中…', icon: <Spinner size={18} className="!text-current" />, onClick: undefined, disabled: true, style: 'btn-gray' };
    if (!clockInDisabled) return { label: '出勤する', icon: <LogIn aria-hidden="true" />, onClick: handleClockIn, disabled: false, style: 'btn-filled' };
    if (!clockOutDisabled) return { label: '退勤する', icon: <LogOut aria-hidden="true" />, onClick: handleClockOutClick, disabled: false, style: 'btn-filled' };
    if (stateUnknown) return { label: '打刻できません', icon: null, onClick: undefined, disabled: true, style: 'btn-gray' };
    return { label: '今日の打刻は完了しています', icon: <CheckCircle2 aria-hidden="true" />, onClick: undefined, disabled: true, style: 'btn-gray' };
  })();

  const dateLabel = formatMonthDay(toJapanTime(now).slice(0, 10));

  return (
    <div className="page">
      <Header title="打刻" subtitle={staff ? `${staff.name}さん` : undefined} />

      <main className="page-content">
        {/* 出勤簿 提出期限アラート / 承認待ちのお知らせ */}
        <SubmissionDeadlineBanner gate={gate} />
        {/* 年5日の有給のお知らせ（期限の6か月前から・5日取れば消える） */}
        <PaidLeaveNoticeBanner notice={plNotice} to="/mypage?tab=paidLeave" />

        {/* 時計と勤務リング */}
        <section className="card !px-4 !pt-6 !pb-5" aria-labelledby="clock-heading">
          <h2 id="clock-heading" className="sr-only">現在時刻と今日の勤務</h2>
          <WorkRing workedMinutes={workedMinutes} active={isWorking}>
            <p className="t-subhead text-label-2">{dateLabel}</p>
            <p className="font-rounded tabular leading-none mt-1.5" aria-live="off">
              <span className="text-[60px] font-semibold tracking-tight">{hhmm(now)}</span>
              <span className="ml-1 text-[22px] font-medium text-label-3">{toJapanTime(now).slice(17)}</span>
            </p>
            <span className={`pill ${statusPill.cls} mt-3`}>{statusPill.text}</span>
          </WorkRing>

          <dl className="mt-5 grid grid-cols-3 text-center">
            <div>
              <dt className="t-footnote text-label-2">出勤</dt>
              <dd className="t-title3 tabular mt-0.5">{clockInAt ? hhmm(clockInAt) : '--:--'}</dd>
            </div>
            <div className="hairline-x">
              <dt className="t-footnote text-label-2">実働</dt>
              <dd className="t-title3 tabular mt-0.5">{clockInAt ? formatDuration(workedMinutes) : '--:--'}</dd>
            </div>
            <div>
              <dt className="t-footnote text-label-2">退勤</dt>
              <dd className="t-title3 tabular mt-0.5">{clockOutAt ? hhmm(clockOutAt) : '--:--'}</dd>
            </div>
          </dl>
        </section>

        {/* 打刻ボタン */}
        <div className="mt-4">
          <button
            type="button"
            onClick={primary.onClick}
            disabled={primary.disabled}
            className={`btn btn-lg btn-block ${primary.style}`}
          >
            {primary.icon}
            {primary.label}
          </button>
        </div>

        {/* 結果のお知らせ（退勤の確認の窓が開いている間は、窓の中に出す） */}
        {message && !showConfirmModal && (
          <div
            className={`callout mt-3 ${message.type === 'success' ? 'callout-success' : 'callout-danger'}`}
            role={message.type === 'error' ? 'alert' : 'status'}
          >
            {message.type === 'success' ? <CheckCircle2 aria-hidden="true" /> : <AlertCircle aria-hidden="true" />}
            <p className="font-medium break-words">{message.text}</p>
          </div>
        )}

        {/* 今日の状態を取得できなかったとき */}
        {stateUnknown && (
          <FetchError
            error={loadError}
            onRetry={() => { setLoadError(''); fetchTodayAttendance(); }}
            className="mt-3"
          />
        )}

        {/* 今日の記録 */}
        <section className="section">
          <h2 className="section-header">今日の記録</h2>
          <div className="list-group">
            {records.length === 0 ? (
              <div className="list-row">
                <span className="t-body text-label-2">{loaded ? 'まだ打刻がありません' : statusPill.text}</span>
              </div>
            ) : (
              records.map((record, index) => (
                <div key={index} className="list-row list-row-with-icon">
                  <span className={`row-icon ${record.type === 'clock_in' ? 'bg-icon-green' : 'bg-icon-indigo'}`}>
                    {record.type === 'clock_in' ? <LogIn aria-hidden="true" /> : <LogOut aria-hidden="true" />}
                  </span>
                  <span className="list-row-title t-body">{record.type === 'clock_in' ? '出勤' : '退勤'}</span>
                  <span className="list-row-detail tabular">{hhmm(new Date(record.time))}</span>
                </div>
              ))
            )}
          </div>
          <p className="section-footer">
            休憩は退勤時に自動で入ります（出勤から退勤までが 6 時間を超えると 45 分、8 時間 45 分を超えると 60 分）。実際と違う場合は出勤簿で修正してください。
          </p>
        </section>
      </main>

      {/* 退勤の確認。続けて押した 2 回目が下のタブに当たらないよう、記録が終わるまで閉じない */}
      <Modal
        isOpen={showConfirmModal}
        onClose={() => setShowConfirmModal(false)}
        busy={isClocking}
        title="退勤を記録しますか？"
        size="sm"
      >
        <div className="pt-2 text-center">
          <p className="t-body text-label-2">
            {hhmm(now)} に退勤として記録します。
            {clockInAt && (
              <>
                <br />
                今日の実働は約 {formatDuration(workedUntil(now))} です。
              </>
            )}
          </p>
          {message?.type === 'error' && <Notice type="error" className="mt-4 text-left">{message.text}</Notice>}
          <div className="mt-6 grid grid-cols-2 gap-3">
            <button type="button" onClick={() => setShowConfirmModal(false)} disabled={isClocking} className="btn btn-gray">
              キャンセル
            </button>
            <button type="button" onClick={() => performClock('clock_out')} disabled={isClocking} className="btn btn-filled">
              {isClocking && <Spinner size={18} className="!text-current" />}
              退勤する
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

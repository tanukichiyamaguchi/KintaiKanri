import { useCallback, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, Inbox } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { applicationApi } from '../../api';
import type { Application, ApplicationStatus } from '../../types';
import { useAutoReload, useFetch } from '../../hooks/useFetch';
import {
  Header,
  Loading,
  MonthStepper,
  Notice,
  ApplicationStatusBadge,
  ShiftDiffKindBadge,
} from '../../components/common';
import { formatLocalDateTime, formatTimeOfDay } from '../../utils/calculations';
import { REASON_TYPE_LABEL } from '../../utils/shiftDiff';
import { currentYearMonth, formatMonthDay } from '../../utils/yearMonth';

type StatusFilter = 'all' | ApplicationStatus;

const STATUS_FILTERS: { key: StatusFilter; label: string }[] = [
  { key: 'all', label: '全て' },
  { key: 'pending', label: '承認待ち' },
  { key: 'approved', label: '承認済み' },
  { key: 'rejected', label: '却下' },
];

function formatMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? `${h}時間${m > 0 ? `${m}分` : ''}` : `${m}分`;
}

/** 申請の内容（予定・実績・休憩・残業）。入っているものだけ。 */
function detailRows({ details: d }: Application): [string, string][] {
  const range = (start?: string, end?: string) => `${formatTimeOfDay(start) || '-'} 〜 ${formatTimeOfDay(end) || '-'}`;
  const minutes = (value?: number) => (typeof value === 'number' ? `${value}分` : '-');
  const rows: [string, string][] = [];
  if (d.plannedStart || d.plannedEnd) rows.push(['予定', range(d.plannedStart, d.plannedEnd)]);
  if (d.actualStart || d.actualEnd) rows.push(['実績', range(d.actualStart, d.actualEnd)]);
  if (typeof d.plannedBreak === 'number' || typeof d.actualBreak === 'number') {
    rows.push(['休憩', `予定 ${minutes(d.plannedBreak)} / 実績 ${minutes(d.actualBreak)}`]);
  }
  if (d.overtimeMinutes) rows.push(['残業', formatMinutes(d.overtimeMinutes)]);
  return rows;
}

export function ApplicationsPage() {
  const { staff } = useAuth();
  const staffId = staff?.staffId;
  const [yearMonth, setYearMonth] = useState(() => currentYearMonth());
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

  const { data: applications, error, reload } = useFetch(
    useMemo(() => (staffId ? () => applicationApi.list({ staffId, yearMonth }) : null), [staffId, yearMonth])
  );
  // 承認・却下の結果が古いまま残らないよう、画面に戻ったときに取り直す
  useAutoReload(reload);

  const filterBy = useCallback(
    (key: StatusFilter) => (applications ?? []).filter(a => key === 'all' || a.status === key),
    [applications]
  );
  const shown = useMemo(
    () => filterBy(statusFilter).sort((a, b) => (a.date === b.date ? (a.submittedAt < b.submittedAt ? 1 : -1) : a.date < b.date ? 1 : -1)),
    [filterBy, statusFilter]
  );

  return (
    <div className="page">
      <Header
        title="申請"
        subtitle={<>{staff?.name} さんの申請履歴</>}
        actions={
          <Link to="/attendance" className="btn btn-plain !font-normal">
            出勤簿へ
          </Link>
        }
      />

      <main className="page-content">
        <section className="section">
          <div className="card !p-1.5">
            <MonthStepper value={yearMonth} onChange={setYearMonth} />
          </div>

          <div className="segmented mt-3" role="tablist" aria-label="ステータスで絞り込み">
            {STATUS_FILTERS.map(f => (
              <button
                key={f.key}
                type="button"
                role="tab"
                aria-selected={statusFilter === f.key}
                onClick={() => setStatusFilter(f.key)}
                className="segmented-item !px-1 whitespace-nowrap"
              >
                {f.label}
                <span className="ml-1 tabular font-normal opacity-70">{filterBy(f.key).length}</span>
              </button>
            ))}
          </div>
        </section>

        {error && <Notice type="error" className="mt-4">{error}</Notice>}

        {!applications ? (
          !error && (
            <div className="card mt-4 py-10">
              <Loading message="読み込み中..." />
            </div>
          )
        ) : shown.length === 0 ? (
          <div className="card mt-4 py-12 text-center">
            <Inbox className="mx-auto h-11 w-11 text-label-3" strokeWidth={1.5} aria-hidden="true" />
            <p className="t-subhead mt-3 text-label-2">申請はありません</p>
          </div>
        ) : (
          <section className="section">
            <div className="list-group">
              {shown.map(app => (
                <article key={app.id} className="list-row !block !py-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="t-headline tabular">{formatMonthDay(app.date)}</span>
                      <ShiftDiffKindBadge kind={app.type} />
                      {app.details.reasonType && (
                        <span className="pill pill-neutral">{REASON_TYPE_LABEL[app.details.reasonType]}</span>
                      )}
                    </div>
                    <span className="flex flex-shrink-0">
                      <ApplicationStatusBadge status={app.status} />
                    </span>
                  </div>

                  {detailRows(app).length > 0 && (
                    <dl className="tile mt-2.5 grid grid-cols-1 gap-x-6 gap-y-1 !py-2.5 sm:grid-cols-2">
                      {detailRows(app).map(([label, value]) => (
                        <div key={label} className="flex items-baseline gap-2">
                          <dt className="t-footnote min-w-[2.5rem] flex-shrink-0 text-label-2">{label}</dt>
                          <dd className="t-subhead tabular">{value}</dd>
                        </div>
                      ))}
                    </dl>
                  )}

                  {app.reason && (
                    <div className="mt-2.5">
                      <p className="t-footnote text-label-2">理由</p>
                      <p className="t-subhead whitespace-pre-wrap break-words">{app.reason}</p>
                    </div>
                  )}

                  {app.status === 'rejected' && app.rejectionReason && (
                    <div className="callout callout-danger mt-2.5 !py-2.5">
                      <AlertCircle aria-hidden="true" />
                      <div className="min-w-0">
                        <p className="t-footnote font-semibold text-danger">却下理由</p>
                        <p className="t-subhead whitespace-pre-wrap break-words">{app.rejectionReason}</p>
                      </div>
                    </div>
                  )}

                  <div className="mt-2.5 flex flex-col gap-0.5 t-footnote tabular text-label-2 sm:flex-row sm:flex-wrap sm:gap-x-4">
                    <span>申請日時: {formatLocalDateTime(app.submittedAt) || '-'}</span>
                    {app.reviewedAt && (
                      <span>
                        確認日時: {formatLocalDateTime(app.reviewedAt)}
                        {app.reviewedBy ? ` (${app.reviewedBy})` : ''}
                      </span>
                    )}
                  </div>
                </article>
              ))}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}

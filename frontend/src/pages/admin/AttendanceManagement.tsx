import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertCircle, AlertTriangle, ChevronRight } from 'lucide-react';
import { staffApi, attendanceApi, submissionApi, localDateKey } from '../../api';
import type { ApiResponse, AttendanceRecord, MonthlySubmission } from '../../types';
import { useFetch } from '../../hooks/useFetch';
import { Header, Loading, MonthStepper, StaffSelect, SubmissionStatusBadge } from '../../components/common';
import { extractLocalTimeHHMM, formatMinutesAsTime } from '../../utils/calculations';
import { DAILY_STANDARD_MINUTES } from '../../utils/breakCalculator';
import { daysInTargetMonth } from '../../utils/shiftRequest';
import { dayColor, formatDayLabel, yearMonthParam } from '../../utils/yearMonth';

async function fetchMonth(
  staffId: string,
  ym: string
): Promise<ApiResponse<{ records: AttendanceRecord[]; submission: MonthlySubmission }>> {
  const [year, month] = ym.split('-').map(Number);
  const [records, submission] = await Promise.all([
    attendanceApi.getMonthly(staffId, year, month),
    submissionApi.getStatus(staffId, ym),
  ]);
  if (!records.data || !submission.data) return { success: false, error: records.error || submission.error };
  return { success: true, data: { records: records.data, submission: submission.data } };
}

/** 1 人・1 か月分の勤怠の一覧。日をタップすると、出勤簿の編集画面でその日を開く。 */
export function AttendanceManagement() {
  const [searchParams, setSearchParams] = useSearchParams();
  const staffList = useFetch(staffApi.getList);
  const ym = yearMonthParam(searchParams.get('ym'));
  const staffId = searchParams.get('staffId') || staffList.data?.find(s => s.status === 'active')?.staffId || '';
  const { data, error: monthError } = useFetch(
    useMemo(() => (staffId ? () => fetchMonth(staffId, ym) : null), [staffId, ym])
  );
  const error = staffList.error || monthError;
  const today = localDateKey();

  const select = (next: { ym?: string; staffId?: string }) => setSearchParams({ staffId, ym, ...next }, { replace: true });
  const editLink = (day?: string) => `/admin/attendance/edit?${new URLSearchParams({ staffId, ym, ...(day ? { day } : {}) })}`;

  const records = data?.records ?? [];
  const isMissingTime = (r: AttendanceRecord) => !r.clockIn !== !r.clockOut && r.date < today;
  const sum = (value: (r: AttendanceRecord) => number) => records.reduce((n, r) => n + value(r), 0);
  const missingCount = records.filter(isMissingTime).length;
  const tiles: [string, string, string?][] = [
    ['出勤日数', `${records.filter(r => r.workMinutes > 0).length}日`],
    ['総労働時間', formatMinutesAsTime(sum(r => r.workMinutes))],
    ['1日8時間超', formatMinutesAsTime(sum(r => Math.max(0, r.workMinutes - DAILY_STANDARD_MINUTES)))],
    ['時刻の入力もれ', `${missingCount}日`, missingCount > 0 ? 'text-danger' : undefined],
  ];

  return (
    <div className="page">
      <Header
        title="勤怠"
        actions={
          <Link to={editLink()} className="btn btn-plain !font-normal">
            出勤簿編集
          </Link>
        }
      />

      <main className="page-content">
        {error && (
          <div className="callout callout-danger mb-4" role="alert">
            <AlertCircle aria-hidden="true" />
            <p className="font-medium break-words">{error}</p>
          </div>
        )}

        {/* スタッフと月の選択・出勤簿の提出状況 */}
        <section className="card" aria-label="表示するスタッフと月">
          <StaffSelect id="attendance-staff" staffList={staffList.data ?? []} value={staffId} onChange={next => select({ staffId: next })} />
          <div className="mt-3">
            <MonthStepper value={ym} onChange={next => select({ ym: next })} />
          </div>
          {data && (
            <p className="mt-1 flex items-center justify-center gap-2">
              <span className="t-footnote text-label-2">出勤簿</span>
              <SubmissionStatusBadge status={data.submission.status} />
            </p>
          )}
        </section>

        {!data ? (
          !error && (
            <div className="card mt-6">
              {staffList.data && !staffId ? (
                <p className="text-center text-label-2">在籍中のスタッフがいません</p>
              ) : (
                <Loading message="読み込み中..." />
              )}
            </div>
          )
        ) : (
          <>
            <section className="section" aria-label="月の集計">
              <h2 className="section-header">月間サマリー</h2>
              <dl className="card grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
                {tiles.map(([label, value, color]) => (
                  <div key={label} className="tile">
                    <dt className="t-footnote text-label-2">{label}</dt>
                    <dd className={`t-title3 tabular mt-0.5 ${color ?? ''}`}>{value}</dd>
                  </div>
                ))}
              </dl>
            </section>

            <section className="section">
              <h2 className="section-header">日別の記録（タップして編集）</h2>
              <div className="list-group">
                {daysInTargetMonth(ym).map(date => {
                  const record = records.find(r => r.date === date);
                  const clockIn = extractLocalTimeHHMM(record?.clockIn);
                  const clockOut = extractLocalTimeHHMM(record?.clockOut);
                  return (
                    <Link key={date} to={editLink(date)} className="list-row">
                      <span className={`w-20 flex-shrink-0 whitespace-nowrap t-headline tabular ${dayColor(date)}`}>{formatDayLabel(date)}</span>
                      <span className="list-row-title">
                        {clockIn || clockOut ? (
                          <span className="flex flex-wrap items-baseline gap-x-3 t-subhead tabular">
                            <span>{clockIn || '--:--'} - {clockOut || '--:--'}</span>
                            {clockIn && clockOut && <span className="t-footnote text-label-2">休憩{record!.breakMinutes}分</span>}
                          </span>
                        ) : (
                          <span className="t-subhead text-label-3">-</span>
                        )}
                        {record && isMissingTime(record) && (
                          <span className="flex items-center gap-1 t-footnote text-danger">
                            <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                            {clockIn ? '退勤' : '出勤'}の時刻が入っていません
                          </span>
                        )}
                        {record?.remarks && <span className="block truncate t-footnote text-label-2">{record.remarks}</span>}
                      </span>
                      <span className="flex-shrink-0 t-subhead tabular font-semibold">
                        {record?.workMinutes ? formatMinutesAsTime(record.workMinutes) : ''}
                      </span>
                      <ChevronRight className="h-4 w-4 flex-shrink-0 text-label-3" aria-hidden="true" />
                    </Link>
                  );
                })}
              </div>
            </section>
          </>
        )}
      </main>
    </div>
  );
}

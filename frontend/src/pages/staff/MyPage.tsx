import { useMemo, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CalendarDays, ChevronRight, FileText, LogOut, Palmtree } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { attendanceApi, localDateKey, paidLeaveApi, payrollApi, submissionApi } from '../../api';
import { useAutoReload, useFetch } from '../../hooks/useFetch';
import { useSave } from '../../hooks/useSave';
import {
  FetchError,
  Field,
  Header,
  Loading,
  Modal,
  ModalButtons,
  MonthStepper,
  Notice,
  PaidLeaveNoticeBanner,
  Payslips,
  SubmissionDeadlineBanner,
  SubmissionStatusBadge,
} from '../../components/common';
import { extractLocalTimeHHMM, formatMinutesAsTime } from '../../utils/calculations';
import { currentYearMonth, dayColor, formatDayLabel, formatYearMonth } from '../../utils/yearMonth';

const TABS = [
  { key: 'attendance', label: '勤怠履歴' },
  { key: 'paidLeave', label: '有給休暇' },
  { key: 'salary', label: '給与明細' },
] as const;

export function MyPage() {
  const { staff, logout } = useAuth();
  const staffId = staff?.staffId ?? '';

  // 打刻画面の「年5日の有給」のお知らせから ?tab=paidLeave で開かれたら、有給休暇のタブを出す
  const [searchParams] = useSearchParams();
  const [activeTab, setActiveTab] = useState(() => TABS.find(tab => tab.key === searchParams.get('tab'))?.key ?? 'attendance');
  const [attendanceMonth, setAttendanceMonth] = useState(() => currentYearMonth());
  const [payslipMonth, setPayslipMonth] = useState(() => currentYearMonth(-1)); // ふつうは先月分がいちばん新しい明細

  // 前月の出勤簿の提出期限のお知らせ。提出した直後に消えるよう、画面に戻ったときにも取り直す
  const gate = useFetch(useMemo(() => () => submissionApi.clockGate(staffId), [staffId]));
  useAutoReload(gate.reload);

  return (
    <div className="page">
      <Header title="マイページ" />

      <main className="page-content">
        <SubmissionDeadlineBanner gate={gate.data ?? null} />

        <div className="segmented mt-2" role="tablist" aria-label="表示する内容">
          {TABS.map(tab => (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.key}
              onClick={() => setActiveTab(tab.key)}
              className="segmented-item"
            >
              {tab.label}
            </button>
          ))}
        </div>

        {activeTab === 'attendance' && <AttendanceHistory staffId={staffId} yearMonth={attendanceMonth} onChangeMonth={setAttendanceMonth} />}
        {activeTab === 'paidLeave' && <PaidLeaveSection staffId={staffId} />}
        {activeTab === 'salary' && <PayslipSection yearMonth={payslipMonth} onChangeMonth={setPayslipMonth} />}

        <section className="section">
          <div className="list-group">
            <Link to="/attendance" className="list-row list-row-with-icon">
              <span className="row-icon bg-icon-blue">
                <CalendarDays aria-hidden="true" />
              </span>
              <span className="list-row-title t-body">出勤簿</span>
              <ChevronRight className="list-chevron !w-4 !h-4" strokeWidth={2.5} aria-hidden="true" />
            </Link>
            <Link to="/applications" className="list-row list-row-with-icon">
              <span className="row-icon bg-icon-orange">
                <FileText aria-hidden="true" />
              </span>
              <span className="list-row-title t-body">申請一覧</span>
              <ChevronRight className="list-chevron !w-4 !h-4" strokeWidth={2.5} aria-hidden="true" />
            </Link>
          </div>
        </section>

        <section className="section">
          <h2 className="section-header">アカウント</h2>
          <div className="list-group">
            <div className="list-row">
              <span className="list-row-title t-body truncate">{staff?.name}</span>
              <span className="t-subhead text-label-2 truncate max-w-[55%]">{staff?.email}</span>
            </div>
            <button type="button" onClick={logout} className="list-row justify-center text-danger">
              <LogOut className="h-5 w-5" aria-hidden="true" />
              <span className="t-body">ログアウト</span>
            </button>
          </div>
        </section>
      </main>
    </div>
  );
}

interface MonthProps {
  /** 表示する月 'YYYY-MM' */
  yearMonth: string;
  onChangeMonth: (yearMonth: string) => void;
}

/** 選んだ月の打刻の記録と、出勤簿の提出状況。 */
function AttendanceHistory({ staffId, yearMonth, onChangeMonth }: MonthProps & { staffId: string }) {
  const { data: records, error, reload } = useFetch(
    useMemo(() => {
      const [year, month] = yearMonth.split('-').map(Number);
      return () => attendanceApi.getMonthly(staffId, year, month);
    }, [staffId, yearMonth])
  );
  const { data: submission } = useFetch(useMemo(() => () => submissionApi.getStatus(staffId, yearMonth), [staffId, yearMonth]));

  const thClass = 't-footnote font-medium text-label-2 py-2.5 px-1.5 text-right first:pl-4 first:text-left last:pr-4';
  const tdClass = 'whitespace-nowrap py-2.5 px-1.5 text-right first:pl-4 first:text-left last:pr-4';

  return (
    <>
      <section className="section">
        <div className="card !p-1.5">
          <MonthStepper value={yearMonth} onChange={onChangeMonth} />
        </div>
      </section>

      {submission && (
        <section className="section">
          <div className="list-group">
            <div className="list-row">
              <span className="list-row-title t-body">{formatYearMonth(yearMonth)}の提出状況</span>
              <SubmissionStatusBadge status={submission.status} />
            </div>
            {submission.status === 'rejected' && submission.rejectionReason && (
              <div className="list-row">
                <p className="list-row-title t-subhead text-danger break-words">差戻理由: {submission.rejectionReason}</p>
              </div>
            )}
          </div>
          {(submission.status === 'submitted' || submission.status === 'approved') && <p className="section-footer">編集ロック中</p>}
        </section>
      )}

      {error && <FetchError error={error} onRetry={reload} className="mt-4" />}
      {!records ? (
        !error && <LoadingCard />
      ) : records.length === 0 ? (
        <p className="card mt-4 py-8 text-center t-subhead text-label-2">この月の勤怠データはありません</p>
      ) : (
        <>
          <section className="section">
            <div className="card grid grid-cols-2 gap-3">
              <div className="tile">
                <p className="t-footnote text-label-2">出勤日数</p>
                <p className="t-title2 tabular mt-1">
                  {records.filter(r => r.workMinutes > 0).length}
                  <span className="t-subhead ml-0.5 font-normal text-label-2">日</span>
                </p>
              </div>
              <div className="tile">
                <p className="t-footnote text-label-2">総労働時間</p>
                <p className="t-title2 tabular mt-1">{formatMinutesAsTime(records.reduce((sum, r) => sum + r.workMinutes, 0))}</p>
              </div>
            </div>
          </section>

          <section className="section">
            <div className="card !p-0 overflow-x-auto">
              <table className="w-full t-subhead tabular">
                <thead>
                  <tr>
                    {['日付', '出勤', '退勤', '休憩', '実働'].map(label => (
                      <th key={label} scope="col" className={thClass}>{label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {records.map(record => (
                    <tr key={record.date} className="border-t-[0.5px] border-separator">
                      <td className={`${tdClass} ${dayColor(record.date)}`}>{formatDayLabel(record.date)}</td>
                      <td className={tdClass}>{extractLocalTimeHHMM(record.clockIn) || '-'}</td>
                      <td className={tdClass}>{extractLocalTimeHHMM(record.clockOut) || '-'}</td>
                      <td className={tdClass}>{record.breakMinutes > 0 ? `${record.breakMinutes}分` : '-'}</td>
                      <td className={`${tdClass} font-medium`}>{record.workMinutes > 0 ? formatMinutesAsTime(record.workMinutes) : '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </>
  );
}

/** 有給の申請。スタッフには有給の日数・取得の一覧は見せない（年 5 日のお知らせだけ出す）。 */
function PaidLeaveSection({ staffId }: { staffId: string }) {
  const { data, error, reload } = useFetch(useMemo(() => () => paidLeaveApi.getBalance(staffId), [staffId]));
  const [isRequesting, setIsRequesting] = useState(false);
  const [done, setDone] = useState('');

  return (
    <>
      {done && <Notice type="success" className="mt-4">{done}</Notice>}
      {error && <FetchError error={error} onRetry={reload} className="mt-4" />}
      {data?.notice && (
        <div className="mt-4">
          <PaidLeaveNoticeBanner notice={data.notice} />
        </div>
      )}

      <section className="section">
        <div className="card !pt-6 text-center">
          <span className="mx-auto grid h-12 w-12 place-items-center rounded-xl bg-icon-green text-white">
            <Palmtree className="h-7 w-7" aria-hidden="true" />
          </span>
          <p className="t-headline mt-3">有給休暇</p>
          <p className="t-footnote mt-1.5 text-label-2">
            有給で休みたい日を申請できます。先の月の分は「希望休」の画面からも申請できます。
          </p>
          <button
            type="button"
            onClick={() => { setDone(''); setIsRequesting(true); }}
            className="btn btn-filled btn-block mt-6"
          >
            有給休暇を申請する
          </button>
        </div>
        <p className="section-footer">有給の日数は管理者が管理しています。わからないことは管理者に相談してください。</p>
      </section>

      {isRequesting && (
        <PaidLeaveModal
          staffId={staffId}
          onClose={() => setIsRequesting(false)}
          onDone={() => {
            setIsRequesting(false);
            setDone('有給休暇を申請しました');
            reload();
          }}
        />
      )}
    </>
  );
}

function PaidLeaveModal({ staffId, onClose, onDone }: { staffId: string; onClose: () => void; onDone: () => void }) {
  const [date, setDate] = useState('');
  const { isSaving, error, setError, save } = useSave();

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!date) return setError('休みたい日を選んでください');
    const res = await save(() => paidLeaveApi.request(staffId, date));
    if (res.success) onDone();
  };

  return (
    <Modal isOpen onClose={onClose} busy={isSaving} title="有給休暇申請" size="sm">
      <form onSubmit={handleSubmit} noValidate className="space-y-4 pt-2">
        <Field label="取得希望日">
          <input type="date" value={date} onChange={e => setDate(e.target.value)} className="input" min={localDateKey()} />
        </Field>
        {error && <Notice type="error">{error}</Notice>}
        <ModalButtons isSaving={isSaving} onClose={onClose} label={isSaving ? '申請中...' : '申請する'} />
      </form>
    </Modal>
  );
}

/** 確定した給与の明細。 */
function PayslipSection({ yearMonth, onChangeMonth }: MonthProps) {
  const { data, error, reload } = useFetch(
    useMemo(() => {
      const [year, month] = yearMonth.split('-').map(Number);
      return () => payrollApi.payslip(year, month);
    }, [yearMonth])
  );
  return (
    <>
      <section className="section">
        <div className="card !p-1.5">
          <MonthStepper value={yearMonth} onChange={onChangeMonth} suffix="分" />
        </div>
      </section>

      {error && <FetchError error={error} onRetry={reload} className="mt-4" />}
      {!data ? (
        !error && <LoadingCard />
      ) : data.slip ? (
        <div className="mt-4">
          <Payslips slips={[data.slip]} yearMonth={yearMonth} />
        </div>
      ) : (
        <p className="card mt-4 py-8 text-center t-subhead text-label-2">
          {formatYearMonth(yearMonth)}分の給与明細はまだありません。
          <br />
          給与が確定すると、ここに表示されます。
        </p>
      )}
    </>
  );
}

function LoadingCard() {
  return (
    <div className="card mt-4 py-8">
      <Loading message="読み込み中..." />
    </div>
  );
}

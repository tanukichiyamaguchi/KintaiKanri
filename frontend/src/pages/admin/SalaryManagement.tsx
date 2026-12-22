import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ChevronDown } from 'lucide-react';
import { payrollApi } from '../../api';
import type { PayrollIssue, PayrollItem } from '../../types';
import { useFetch } from '../../hooks/useFetch';
import { FetchError, Field, Header, Loading, MonthStepper, Notice, Payslips } from '../../components/common';
import { FinalizeModal, IncentiveModal, ReopenModal, TaxModal } from './PayrollModals';
import { formatCurrency } from '../../utils/calculations';
import { currentYearMonth, dayColor, formatDayLabel, yearMonthParam } from '../../utils/yearMonth';

type Dialog =
  | { kind: 'incentive' | 'tax' | 'reopen'; item: PayrollItem }
  | { kind: 'finalize'; items: PayrollItem[] };

const hasError = (issues: PayrollIssue[]) => issues.some(issue => issue.level === 'error');

function statusPill({ finalized, issues }: PayrollItem): [string, string] {
  if (finalized) return issues.length ? ['pill-warning', '確定済み・要確認'] : ['pill-success', '確定済み'];
  if (hasError(issues)) return ['pill-danger', 'まだ確定できません'];
  return issues.length ? ['pill-warning', '未確定・要確認'] : ['pill-neutral', '未確定'];
}

/**
 * 給与計算。勤怠と登録内容からサーバーが計算した結果を確かめ、歩合・税額を入れて確定する。
 * 確定すると、給与明細が本人のマイページに出る。
 */
export function SalaryManagement() {
  const [searchParams, setSearchParams] = useSearchParams();
  const ym = yearMonthParam(searchParams.get('ym'), currentYearMonth(-1)); // ふつうは先月分を計算する
  const { data, error, isFresh, reload } = useFetch(
    useMemo(() => {
      const [year, month] = ym.split('-').map(Number);
      return () => payrollApi.month(year, month);
    }, [ym])
  );

  const [openId, setOpenId] = useState('');
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [done, setDone] = useState('');
  // 支払日の変更は、その月を見ている間だけ
  const [payDateInput, setPayDateInput] = useState({ ym: '', value: '' });
  const payDate = payDateInput.ym === ym ? payDateInput.value : data?.payDate ?? '';

  const canFinalize = (item: PayrollItem) =>
    isFresh && !!payDate && !hasError(data!.issues) && !item.finalized && !hasError(item.issues) && item.slip.netPay !== undefined;
  const ready = data ? data.items.filter(canFinalize) : [];

  const selectMonth = (next: string) => {
    setDone('');
    setOpenId('');
    setSearchParams({ ym: next }, { replace: true });
  };
  const dialogProps = {
    yearMonth: ym,
    onClose: () => setDialog(null),
    onDone: (text: string) => {
      setDialog(null);
      setDone(text);
      reload();
    },
  };

  return (
    <div className="page">
      <Header
        title="給与計算"
        actions={<Link to="/admin/settings" className="btn btn-plain !font-normal">設定</Link>}
      />

      <main className="page-content">
        <section className="card" aria-label="月と支払日">
          <MonthStepper value={ym} onChange={selectMonth} suffix="分" />
          {data && (
            <div className="mt-3">
              <Field label="支払日" hint="所得税は、支払日の年の税額表で決まります。">
                <input
                  type="date"
                  value={payDate}
                  min={`${ym}-01`}
                  onChange={e => setPayDateInput({ ym, value: e.target.value })}
                  className="input tabular"
                />
              </Field>
            </div>
          )}
        </section>

        <div className="mt-4 space-y-3 empty:hidden">
          {done && <Notice type="success">{done}</Notice>}
          {error && <FetchError error={error} onRetry={reload} />}
          {data?.issues.map(issue => (
            <Notice key={issue.message} type={issue.level}>{issue.message}</Notice>
          ))}
        </div>

        {!data ? (
          !error && (
            <div className="card mt-6">
              <Loading message="計算中..." />
            </div>
          )
        ) : (
          <>
            <section className="section">
              <h2 className="section-header">スタッフごとの給与（タップして内訳）</h2>
              {data.items.length === 0 && <p className="card t-subhead text-label-2">この月に在籍していた人はいません。</p>}
              <div className="space-y-3">
                {data.items.map(item => {
                  const { staffId, name, netPay } = item.slip;
                  const isOpen = openId === staffId;
                  const [pillColor, pillText] = statusPill(item);
                  return (
                    <div key={staffId}>
                      <button
                        type="button"
                        onClick={() => setOpenId(isOpen ? '' : staffId)}
                        aria-expanded={isOpen}
                        className="card flex w-full items-center gap-3 text-left active:opacity-70"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate t-headline">{name}</span>
                          <span className={`pill mt-1 ${pillColor}`}>{pillText}</span>
                        </span>
                        <span className="text-right">
                          <span className="block t-caption text-label-2">差引支給額</span>
                          <span className="t-title3 tabular">{netPay === undefined ? '-' : formatCurrency(netPay)}</span>
                        </span>
                        <ChevronDown className={`h-5 w-5 flex-shrink-0 text-label-3 transition-transform ${isOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
                      </button>
                      {isOpen && (
                        <PayrollDetail
                          item={item}
                          yearMonth={ym}
                          payDate={payDate}
                          isFresh={isFresh}
                          canFinalize={canFinalize(item)}
                          onOpen={setDialog}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </section>

            {ready.length > 1 && (
              <button type="button" onClick={() => setDialog({ kind: 'finalize', items: ready })} className="btn btn-filled btn-lg btn-block mt-6">
                確定できる{ready.length}人をまとめて確定
              </button>
            )}
          </>
        )}
      </main>

      {dialog?.kind === 'incentive' && <IncentiveModal item={dialog.item} {...dialogProps} />}
      {dialog?.kind === 'tax' && <TaxModal item={dialog.item} payDate={payDate} {...dialogProps} />}
      {dialog?.kind === 'reopen' && <ReopenModal item={dialog.item} {...dialogProps} />}
      {dialog?.kind === 'finalize' && <FinalizeModal items={dialog.items} payDate={payDate} {...dialogProps} />}
    </div>
  );
}

/** 1 人分の内訳と操作。 */
function PayrollDetail({ item, yearMonth, payDate, isFresh, canFinalize, onOpen }: {
  item: PayrollItem;
  yearMonth: string;
  payDate: string;
  /** 表示している計算結果が最新か（取り直している間は操作させない） */
  isFresh: boolean;
  canFinalize: boolean;
  onOpen: (dialog: Dialog) => void;
}) {
  const { slip, finalized, issues, inputs, days } = item;
  const adjustment = inputs.yearEndAdjustment;
  const taxText = inputs.entered
    ? [
        `所得税 ${formatCurrency(inputs.incomeTax)}`,
        `住民税 ${formatCurrency(inputs.residentTax)}`,
        adjustment !== 0 && `年末調整 ${formatCurrency(Math.abs(adjustment))}（${adjustment < 0 ? '還付' : '追加徴収'}）`,
      ].filter(Boolean).join('・')
    : '未入力';

  return (
    <div className="mt-3 space-y-3">
      {issues.map(issue => (
        <Notice key={issue.message} type={issue.level}>{issue.message}</Notice>
      ))}

      {!finalized && (
        <div className="list-group">
          <InputRow
            step="1. 歩合"
            value={inputs.incentives.length ? inputs.incentives.map(x => `${x.name} ${formatCurrency(x.amount)}`).join('・') : 'なし'}
            onClick={() => onOpen({ kind: 'incentive', item })}
            disabled={!isFresh}
          />
          <InputRow
            step="2. 所得税・住民税・年末調整"
            value={taxText}
            onClick={() => onOpen({ kind: 'tax', item })}
            // 税額は計算結果から調べるので、金額が出てから入力する
            disabled={!isFresh || !payDate || slip.taxableAmount === undefined}
          />
        </div>
      )}

      {days.length > 0 && (
        <section className="card">
          <h3 className="t-footnote font-semibold text-label-2">残業・控除・有給などがあった日</h3>
          <dl className="mt-1 t-subhead">
            {days.map(({ date, note }) => (
              <div key={date} className="flex gap-3 border-t-[0.5px] border-separator py-1.5 first:border-t-0">
                <dt className={`w-[4.5rem] flex-shrink-0 whitespace-nowrap tabular ${dayColor(date)}`}>{formatDayLabel(date)}</dt>
                <dd className="min-w-0 break-words">{note}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      <Payslips slips={[slip]} yearMonth={yearMonth} payDate={payDate} />

      <Link to={`/admin/attendance/edit?${new URLSearchParams({ staffId: slip.staffId, ym: yearMonth })}`} className="btn btn-gray btn-block">
        出勤簿を開く
      </Link>
      {finalized ? (
        <button type="button" onClick={() => onOpen({ kind: 'reopen', item })} disabled={!isFresh} className="btn btn-danger-tinted btn-block">
          確定を取り消す
        </button>
      ) : (
        <button type="button" onClick={() => onOpen({ kind: 'finalize', items: [item] })} disabled={!canFinalize} className="btn btn-filled btn-block">
          {slip.name}さんの給与を確定
        </button>
      )}
    </div>
  );
}

function InputRow({ step, value, onClick, disabled }: { step: string; value: string; onClick: () => void; disabled: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className="list-row w-full text-left disabled:opacity-50">
      <span className="list-row-title">
        <span className="block t-body">{step}</span>
        <span className="block t-footnote tabular text-label-2">{value}</span>
      </span>
      <span className="t-body flex-shrink-0 text-tint">入力</span>
    </button>
  );
}

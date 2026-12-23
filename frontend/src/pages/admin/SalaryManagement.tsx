import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ChevronDown } from 'lucide-react';
import { payrollApi, staffApi } from '../../api';
import type { PayrollIssue, PayrollItem } from '../../types';
import { useFetch } from '../../hooks/useFetch';
import { useSave } from '../../hooks/useSave';
import { FetchError, Field, Header, Loading, MonthStepper, Notice, Payslips, ResultToast, type ResultMessage } from '../../components/common';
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

  // 在籍状況（退職の人に明細を渡す方法を、確定の窓に出す）
  const staffList = useFetch(staffApi.getList);

  const [openId, setOpenId] = useState('');
  const [message, setMessage] = useState<ResultMessage | null>(null);
  // 開いている窓。月が変わったら閉じる（開いたときと別の月に保存しないように）
  const [opened, setOpened] = useState<{ ym: string; dialog: Dialog } | null>(null);
  const dialog = opened?.ym === ym ? opened.dialog : null;
  const saving = useSave();
  // 取り直している間と、保存している間は操作させない
  const canOperate = isFresh && !saving.isSaving;
  // 支払日の変更は、その月を見ている間だけ
  const [payDateInput, setPayDateInput] = useState({ ym: '', value: '' });
  const payDate = payDateInput.ym === ym ? payDateInput.value : data?.payDate ?? '';

  const canFinalize = (item: PayrollItem) =>
    canOperate && !!payDate && !hasError(data!.issues) && !item.finalized && !hasError(item.issues) && item.slip.netPay !== undefined;
  const ready = data ? data.items.filter(canFinalize) : [];

  const selectMonth = (next: string) => {
    setMessage(null);
    setOpenId('');
    setOpened(null);
    setSearchParams({ ym: next }, { replace: true });
  };
  const openDialog = (next: Dialog) => {
    saving.setError('');
    setOpened({ ym, dialog: next });
  };
  const dialogProps = {
    yearMonth: ym,
    saving,
    onClose: () => {
      setOpened(null);
      // 保存できなかったとき（ほかの画面で変わっていたなど）は、今の内容で開き直せるように取り直す
      if (saving.error) reload();
    },
    onDone: (text: string) => {
      setOpened(null);
      setMessage({ type: 'success', text });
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
          <MonthStepper value={ym} onChange={selectMonth} suffix="分" disabled={saving.isSaving} />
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
          {error && !data && <FetchError error={error} onRetry={reload} />}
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
                          canOperate={canOperate}
                          canFinalize={canFinalize(item)}
                          onOpen={openDialog}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </section>

            {ready.length > 1 && (
              <button type="button" onClick={() => openDialog({ kind: 'finalize', items: ready })} className="btn btn-filled btn-lg btn-block mt-6">
                確定できる{ready.length}人をまとめて確定
              </button>
            )}
          </>
        )}
      </main>

      <ResultToast message={message} setMessage={setMessage} reloadError={data && error} onReload={reload} />

      {dialog?.kind === 'incentive' && <IncentiveModal key={dialog.item.slip.staffId} item={dialog.item} {...dialogProps} />}
      {dialog?.kind === 'tax' && <TaxModal key={dialog.item.slip.staffId} item={dialog.item} payDate={payDate} {...dialogProps} />}
      {dialog?.kind === 'reopen' && <ReopenModal item={dialog.item} {...dialogProps} />}
      {dialog?.kind === 'finalize' && <FinalizeModal items={dialog.items} payDate={payDate} staffList={staffList.data} {...dialogProps} />}
    </div>
  );
}

/** 1 人分の内訳と操作。 */
function PayrollDetail({ item, yearMonth, payDate, canOperate, canFinalize, onOpen }: {
  item: PayrollItem;
  yearMonth: string;
  payDate: string;
  canOperate: boolean;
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
            value={inputs.incentives.length ? inputs.incentives.map(x => `${x.name} ${x.amount === null ? '（金額を読み取れません）' : formatCurrency(x.amount)}`).join('・') : 'なし'}
            onClick={() => onOpen({ kind: 'incentive', item })}
            disabled={!canOperate}
          />
          <InputRow
            step="2. 所得税・住民税・年末調整"
            value={taxText}
            onClick={() => onOpen({ kind: 'tax', item })}
            // 税額は計算結果から調べるので、金額が出てから入力する
            disabled={!canOperate || !payDate || slip.taxableAmount === undefined}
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
        <button type="button" onClick={() => onOpen({ kind: 'reopen', item })} disabled={!canOperate} className="btn btn-danger-tinted btn-block">
          確定を取り消す
        </button>
      ) : (
        <button type="button" onClick={() => onOpen({ kind: 'finalize', items: [item] })} disabled={!canFinalize} className="btn btn-filled btn-block whitespace-normal [overflow-wrap:anywhere]">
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

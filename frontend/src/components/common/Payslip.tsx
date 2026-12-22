import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Printer } from 'lucide-react';
import type { PayrollSlip } from '../../types';
import { formatCurrency, formatMinutesAsTime } from '../../utils/calculations';
import { formatDateJp, formatYearMonth } from '../../utils/yearMonth';
import { daysInTargetMonth } from '../../utils/shiftRequest';

// 給与明細に載せる発行元
const ISSUER = 'KATEstageLASH';

interface PayslipsProps {
  slips: PayrollSlip[];
  /** 何月分か 'YYYY-MM' */
  yearMonth: string;
  /** 未確定の明細に出す支払日の予定（確定した明細には、確定したときの支払日が入っている） */
  payDate?: string;
}

/**
 * 給与明細と、印刷のボタン。A4 縦に 1 人 1 枚で印刷する（印刷画面で PDF にも保存できる）。
 * 支払日が入っていない明細は、まだ確定していないので「未確定」と出す。
 */
export function Payslips({ slips, yearMonth, payDate = '' }: PayslipsProps) {
  const sheets = slips.map(slip => (
    <PayslipSheet key={slip.staffId} slip={slip} yearMonth={yearMonth} payDate={slip.payDate || payDate} isDraft={!slip.payDate} />
  ));

  // PDF に保存するときのファイル名は、ページの題名になる
  const print = () => {
    const title = document.title;
    document.title = `給与明細_${slips.length === 1 ? slips[0].name : '全員'}_${formatYearMonth(yearMonth)}分`;
    window.print();
    document.title = title;
  };

  return (
    <>
      <div className="space-y-4">{sheets}</div>
      <button type="button" onClick={print} className="btn btn-gray btn-block mt-4">
        <Printer aria-hidden="true" />
        印刷・PDFに保存
      </button>
      {createPortal(<div className="print-area">{sheets}</div>, document.body)}
    </>
  );
}

interface Row {
  label: string;
  value: string;
  note?: string;
}

/** 金額の行。always でなければ、0 円のときは出さない。 */
function yenRow(label: string, amount: number | undefined, options: { always?: boolean; note?: string } = {}): Row[] {
  return amount || options.always ? [{ label, value: formatCurrency(amount ?? 0), note: options.note }] : [];
}

function PayslipSheet({ slip, yearMonth, payDate, isDraft }: { slip: PayrollSlip; yearMonth: string; payDate: string; isDraft: boolean }) {
  const lastDay = daysInTargetMonth(yearMonth).length;
  const hasAmounts = slip.netPay !== undefined;
  const timeRow = (label: string, minutes: number, note?: string): Row[] =>
    minutes > 0 ? [{ label, value: formatMinutesAsTime(minutes), note }] : [];
  const overtimeNote = [
    slip.overtimeInPlanMinutes > 0 && `うち${formatMinutesAsTime(slip.overtimeInPlanMinutes)}は所定労働時間の中の残業（割増分だけを支給）`,
    slip.overtime60Minutes > 0 && `うち${formatMinutesAsTime(slip.overtime60Minutes)}は月60時間を超えた分`,
  ].filter(Boolean).join('・');
  const adjustment = slip.yearEndAdjustment ?? 0;

  return (
    <article className="card payslip" aria-label={`${slip.name}さんの給与明細`}>
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div>
          <h3 className="t-title3">
            給与明細書
            {isDraft && <span className="pill pill-warning ml-2 align-middle">未確定（確認用）</span>}
          </h3>
          <p className="mt-2 t-headline">{slip.name} 様</p>
        </div>
        <div className="t-footnote tabular text-label-2">
          <p>{ISSUER}</p>
          <p>対象期間: {formatDateJp(`${yearMonth}-01`)}〜{Number(yearMonth.slice(5))}月{lastDay}日</p>
          {payDate && <p>支払日: {formatDateJp(payDate)}</p>}
        </div>
      </header>

      <RowList
        title="勤怠"
        className="mt-4"
        rows={[
          { label: '出勤日数', value: `${slip.workDays}日` },
          { label: '有給休暇', value: `${slip.paidLeaveDays}日` },
          ...(slip.absenceDays > 0 ? [{ label: '欠勤', value: `${slip.absenceDays}日` }] : []),
          { label: '総労働時間', value: formatMinutesAsTime(slip.workMinutes) },
          { label: '残業時間', value: formatMinutesAsTime(slip.overtimeMinutes), note: overtimeNote },
          ...timeRow('所定外労働時間', slip.extraMinutes, '法定労働時間の中なので割増なし'),
          ...timeRow('深夜労働時間', slip.nightMinutes),
          ...timeRow('法定休日労働時間', slip.legalHolidayMinutes),
          ...timeRow('遅刻・早退（控除する分）', slip.lateEarlyMinutes),
        ]}
      />

      {hasAmounts ? (
        <>
          <div className="mt-4 grid gap-x-8 gap-y-4 sm:grid-cols-2 print:grid-cols-2">
            <RowList
              title="支給"
              rows={[
                ...yenRow('基本給', slip.baseSalary, { always: true }),
                ...yenRow('欠勤控除', -(slip.absenceDeduction ?? 0)),
                ...yenRow('遅刻・早退控除', -(slip.lateEarlyDeduction ?? 0)),
                ...yenRow('残業手当', slip.overtimePay, { always: true }),
                ...yenRow('所定外手当', slip.extraPay),
                ...yenRow('深夜手当', slip.nightPay),
                ...yenRow('法定休日手当', slip.holidayPay),
                ...yenRow('歩合', slip.incentive, { note: slip.incentiveDetail }),
                ...yenRow('歩合の割増', slip.incentivePremium, { note: '残業・深夜などの時間に応じた割増' }),
                ...yenRow('交通費', slip.transportation, { always: true }),
              ]}
              total={{ label: '支給合計', value: formatCurrency(slip.grossPay ?? 0) }}
            />
            <RowList
              title="控除"
              rows={[
                ...yenRow('健康保険料', slip.healthInsurance, { always: true }),
                ...yenRow('子ども・子育て支援金', slip.childSupport, { always: true }),
                ...yenRow('介護保険料', slip.nursingInsurance, { always: true }),
                ...yenRow('厚生年金保険料', slip.pension, { always: true }),
                ...yenRow('雇用保険料', slip.employmentInsurance, { always: true }),
                ...yenRow('所得税', slip.incomeTax, { always: true }),
                ...yenRow('住民税', slip.residentTax, { always: true }),
                ...yenRow(`年末調整（${adjustment < 0 ? '還付' : '追加徴収'}）`, adjustment),
              ]}
              total={{ label: '控除合計', value: formatCurrency(slip.totalDeduction ?? 0) }}
            />
          </div>
          <p className="mt-4 flex items-baseline justify-between gap-3 rounded-[10px] bg-tint-fill px-4 py-3">
            <span className="t-headline">差引支給額</span>
            <span className="t-title2 tabular">{formatCurrency(slip.netPay ?? 0)}</span>
          </p>
          <p className="mt-3 t-caption tabular text-label-2">
            {[
              `1時間あたりの賃金 ${formatCurrency(slip.hourlyRate ?? 0)}`,
              `標準報酬月額 ${slip.standardMonthly ? formatCurrency(slip.standardMonthly) : 'なし'}`,
              slip.rateMonth && `保険料率 ${slip.rateMonth}`,
              `社会保険料を引いた後の課税対象額 ${formatCurrency(slip.taxableAmount ?? 0)}`,
            ].filter(Boolean).join('・')}
          </p>
        </>
      ) : (
        <p className="mt-4 t-subhead text-label-2">必要な登録がそろっていないため、金額はまだ計算できません。</p>
      )}
    </article>
  );
}

function RowList({ title, rows, total, className = '' }: { title: string; rows: Row[]; total?: Row; className?: string }): ReactNode {
  return (
    <section className={className}>
      <h4 className="t-footnote font-semibold text-label-2">{title}</h4>
      <dl className="mt-1 border-t-[0.5px] border-separator t-subhead tabular">
        {rows.map(row => (
          <div key={row.label} className="flex items-baseline justify-between gap-3 border-b-[0.5px] border-separator py-1.5">
            <dt className="min-w-0">
              {row.label}
              {row.note && <span className="block t-caption text-label-2">{row.note}</span>}
            </dt>
            <dd className="flex-shrink-0">{row.value}</dd>
          </div>
        ))}
        {total && (
          <div className="flex items-baseline justify-between gap-3 py-1.5 font-semibold">
            <dt>{total.label}</dt>
            <dd>{total.value}</dd>
          </div>
        )}
      </dl>
    </section>
  );
}

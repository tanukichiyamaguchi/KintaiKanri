import { useState, type FormEvent, type ReactNode } from 'react';
import { Plus, X } from 'lucide-react';
import { payrollApi } from '../../api';
import type { ApiResponse, PayrollItem, StaffInfo } from '../../types';
import { Field, Modal, ModalButtons, Notice, Segmented } from '../../components/common';
import type { useSave } from '../../hooks/useSave';
import { formatCurrency, parseYen } from '../../utils/calculations';
import { formatDateJp, formatYearMonth, taxYearLabel } from '../../utils/yearMonth';

interface PayrollModalProps {
  item: PayrollItem;
  /** 何月分か 'YYYY-MM' */
  yearMonth: string;
  /** 保存の状態。保存している間は月を変えさせないので、画面（SalaryManagement）で持つ */
  saving: ReturnType<typeof useSave>;
  onClose: () => void;
  /** 保存できた。text は画面に出すお知らせ */
  onDone: (text: string) => void;
}

/** 歩合の入力（項目名と金額。何件でも）。 */
export function IncentiveModal({ item, yearMonth, saving, onClose, onDone }: PayrollModalProps) {
  const { slip, inputs } = item;
  const [rows, setRows] = useState(() => [...inputs.incentives.map(x => ({ name: x.name, amount: x.amount === null ? '' : String(x.amount) })), { name: '', amount: '' }]);
  const { isSaving, error, setError, save } = saving;

  const update = (index: number, change: Partial<(typeof rows)[number]>) =>
    setRows(prev => prev.map((row, i) => (i === index ? { ...row, ...change } : row)));

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const incentives: { name: string; amount: number }[] = [];
    // 何も入れていない行は無視する
    for (const row of rows.filter(r => r.name.trim() || r.amount.trim())) {
      const amount = parseYen(row.amount);
      if (!row.name.trim() || amount === null) {
        setError('項目名と金額の両方を入力してください（金額は数字だけ）');
        return;
      }
      incentives.push({ name: row.name.trim(), amount });
    }
    const [year, month] = yearMonth.split('-').map(Number);
    const res = await save(() => payrollApi.saveIncentives(year, month, slip.staffId, inputs, incentives));
    if (res.success) onDone(`${slip.name}さんの${formatYearMonth(yearMonth)}分の歩合を保存しました`);
  };

  return (
    <Modal isOpen onClose={onClose} busy={isSaving} title={`${slip.name}さんの歩合`} size="md">
      <form onSubmit={handleSubmit} noValidate>
        <p className="t-footnote text-label-2">
          {formatYearMonth(yearMonth)}分の給与に足す歩合です。残業などの時間に応じた割増は、自動で計算して足します。
        </p>
        <div className="mt-4 space-y-3">
          {rows.map((row, index) => (
            <div key={index} className="flex items-end gap-2">
              <label className="min-w-0 flex-1">
                <span className="label">項目名</span>
                <input value={row.name} onChange={e => update(index, { name: e.target.value })} className="input" placeholder="例: 店販" maxLength={40} />
              </label>
              <label className="w-32 flex-shrink-0">
                <span className="label">金額（円）</span>
                <input value={row.amount} onChange={e => update(index, { amount: e.target.value })} inputMode="numeric" className="input tabular text-right" />
              </label>
              <button
                type="button"
                onClick={() => setRows(prev => prev.filter((_, i) => i !== index))}
                className="grid h-11 w-9 flex-shrink-0 place-items-center text-danger active:opacity-60"
                aria-label={`${row.name || '空'}の行を消す`}
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
        <button type="button" onClick={() => setRows(prev => [...prev, { name: '', amount: '' }])} className="btn btn-plain mt-2">
          <Plus aria-hidden="true" />
          項目を増やす
        </button>
        {error && <Notice type="error" className="mt-3">{error}</Notice>}
        <ModalButtons isSaving={isSaving} onClose={onClose} />
      </form>
    </Modal>
  );
}

const ADJUSTMENTS = [
  { value: 'none', label: 'なし' },
  { value: 'refund', label: '還付（返す）' },
  { value: 'extra', label: '追加徴収' },
] as const;

/** 所得税・住民税・年末調整の入力。 */
export function TaxModal({ item, yearMonth, payDate, saving, onClose, onDone }: PayrollModalProps & { payDate: string }) {
  const { slip, inputs } = item;
  const payMonth = Number(payDate.slice(5, 7));
  const [incomeTax, setIncomeTax] = useState(inputs.entered ? String(inputs.incomeTax) : '');
  const [residentTax, setResidentTax] = useState(inputs.entered ? String(inputs.residentTax) : '');
  const [adjustment, setAdjustment] = useState<(typeof ADJUSTMENTS)[number]['value']>(
    inputs.yearEndAdjustment < 0 ? 'refund' : inputs.yearEndAdjustment > 0 ? 'extra' : 'none'
  );
  const [adjustmentAmount, setAdjustmentAmount] = useState(inputs.yearEndAdjustment ? String(Math.abs(inputs.yearEndAdjustment)) : '');
  const { isSaving, error, setError, save } = saving;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const income = parseYen(incomeTax);
    const resident = parseYen(residentTax);
    const adjusted = adjustment === 'none' ? 0 : parseYen(adjustmentAmount);
    if (income === null || resident === null || adjusted === null) {
      setError('金額を数字で入力してください（引かないものは 0）');
      return;
    }
    const [year, month] = yearMonth.split('-').map(Number);
    const res = await save(() => payrollApi.saveTax(year, month, slip.staffId, inputs, {
      incomeTax: income,
      residentTax: resident,
      yearEndAdjustment: adjustment === 'refund' ? -adjusted : adjusted,
      taxableAmount: slip.taxableAmount,
    }));
    if (res.success) onDone(`${slip.name}さんの${formatYearMonth(yearMonth)}分の税額を保存しました`);
  };

  return (
    <Modal isOpen onClose={onClose} busy={isSaving} title={`${slip.name}さんの税額`} size="md">
      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        <div className="tile">
          <p className="t-footnote text-label-2">社会保険料を引いた後の額（課税対象額）</p>
          <p className="t-title3 tabular">{formatCurrency(slip.taxableAmount ?? 0)}</p>
          <p className="mt-1 t-footnote text-label-2">
            支払日が{formatDateJp(payDate)}なので、{taxYearLabel(payDate)}の「給与所得の源泉徴収税額表（月額表）」で、この額の行を調べてください。
            扶養控除等申告書を出している人は「甲」（扶養親族等の数の列）、出していない人は「乙」の税額です。
          </p>
          <p className="mt-1 t-footnote text-label-2">
            税金がかからない交通費は、公共交通機関で通う人の上限（月 15 万円）で計算しています。車・自転車で通う人は、距離ごとの上限があるため、税額を調べるときに確かめてください。
          </p>
        </div>
        <Field label="所得税（円）">
          <input value={incomeTax} onChange={e => setIncomeTax(e.target.value)} inputMode="numeric" className="input tabular" />
        </Field>
        <Field
          label="住民税（円）"
          hint={`支払日が${payMonth}月なので、市区町村の通知書の「${payMonth}月分」の額。給与から引いていない人は 0。`}
        >
          <input value={residentTax} onChange={e => setResidentTax(e.target.value)} inputMode="numeric" className="input tabular" />
        </Field>
        <Segmented label="年末調整" options={[...ADJUSTMENTS]} value={adjustment} onChange={setAdjustment} />
        {adjustment !== 'none' && (
          <Field label={adjustment === 'refund' ? '返す額（円）' : '追加で引く額（円）'}>
            <input value={adjustmentAmount} onChange={e => setAdjustmentAmount(e.target.value)} inputMode="numeric" className="input tabular" />
          </Field>
        )}
        {error && <Notice type="error">{error}</Notice>}
        <ModalButtons isSaving={isSaving} onClose={onClose} />
      </form>
    </Modal>
  );
}

/** 確認してから送る窓。送って成功したら onDone。 */
function ConfirmModal({ title, submitLabel, danger, request, saving, onClose, onDone, children }: Pick<PayrollModalProps, 'saving' | 'onClose'> & {
  title: string;
  submitLabel: string;
  danger?: boolean;
  request: () => Promise<ApiResponse<unknown>>;
  onDone: () => void;
  children: ReactNode;
}) {
  const { isSaving, error, save } = saving;
  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if ((await save(request)).success) onDone();
  };
  return (
    <Modal isOpen onClose={onClose} busy={isSaving} title={title} size="md">
      <form onSubmit={handleSubmit}>
        {children}
        {error && <Notice type="error" className="mt-4">{error}</Notice>}
        <ModalButtons isSaving={isSaving} onClose={onClose} label={submitLabel} danger={danger} />
      </form>
    </Modal>
  );
}

/** 給与の確定。画面で見た差引支給額を一緒に送り、サーバーの計算と違えば確定されない。 */
export function FinalizeModal({ items, yearMonth, payDate, staffList, saving, onClose, onDone }: Omit<PayrollModalProps, 'item'> & {
  items: PayrollItem[];
  payDate: string;
  /** スタッフの一覧（在籍状況を見る）。取得できていなければ undefined */
  staffList?: StaffInfo[];
}) {
  const [year, month] = yearMonth.split('-').map(Number);
  const warnings = items.flatMap(({ slip, issues }) => issues.map(issue => `${slip.name}さん: ${issue.message}`));
  const retired = items.filter(({ slip }) => staffList?.find(s => s.staffId === slip.staffId)?.status === 'inactive');
  return (
    <ConfirmModal
      title={`${formatYearMonth(yearMonth)}分の給与を確定`}
      submitLabel="確定する"
      request={() => payrollApi.finalize(year, month, payDate, items.map(({ slip }) => ({ staffId: slip.staffId, netPay: slip.netPay! })))}
      saving={saving}
      onClose={onClose}
      onDone={() => onDone(`${formatYearMonth(yearMonth)}分の給与を確定しました（${items.length}人）`)}
    >
      <dl className="list-group !shadow-none bg-surface-2">
        {items.map(({ slip }) => (
          <div key={slip.staffId} className="list-row">
            <dt className="list-row-title t-body">{slip.name}</dt>
            <dd className="t-headline tabular">{formatCurrency(slip.netPay!)}</dd>
          </div>
        ))}
        <div className="list-row">
          <dt className="list-row-title t-body">支払日</dt>
          <dd className="t-headline tabular">{formatDateJp(payDate)}</dd>
        </div>
      </dl>
      {warnings.length > 0 && (
        <Notice type="warning" className="mt-3">
          <p className="font-semibold">次の点を確認しましたか？</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 t-footnote">
            {warnings.map(text => <li key={text}>{text}</li>)}
          </ul>
        </Notice>
      )}
      {(!staffList || retired.length > 0) && (
        <Notice type="info" className="mt-3">
          {staffList ? `${retired.map(({ slip }) => `${slip.name}さん`).join('、')}（退職）: 本人は` : '在籍状況が「退職」の人は、'}
          ログインできないため、明細は印刷するか PDF に保存して渡してください。
        </Notice>
      )}
      <p className="mt-3 t-footnote text-label-2">
        確定すると、{retired.length < items.length && '給与明細が本人のマイページに出ます。'}この月の勤怠と申請は、確定を取り消すまで変更できません。
      </p>
    </ConfirmModal>
  );
}

/** 確定の取り消し。 */
export function ReopenModal({ item, yearMonth, saving, onClose, onDone }: PayrollModalProps) {
  const [year, month] = yearMonth.split('-').map(Number);
  const { slip } = item;
  return (
    <ConfirmModal
      title={`${slip.name}さんの確定を取り消す`}
      submitLabel="取り消す"
      danger
      request={() => payrollApi.reopen(year, month, slip.staffId, slip.netPay)}
      saving={saving}
      onClose={onClose}
      onDone={() => onDone(`${slip.name}さんの${formatYearMonth(yearMonth)}分の確定を取り消しました`)}
    >
      <p className="t-body">
        {formatYearMonth(yearMonth)}分の給与明細が本人のマイページから消え、勤怠・申請・税額を直せるようになります。
      </p>
      <p className="mt-2 t-footnote text-label-2">
        確定していた内容は、スプレッドシートの給与シートに「確定取消」として残ります。すでに支払った後なら、差額をどう精算するかを先に決めてください。
      </p>
    </ConfirmModal>
  );
}

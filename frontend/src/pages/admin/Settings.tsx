import { useState, type FormEvent } from 'react';
import { payrollApi } from '../../api';
import type { PayrollRates, PayrollSettings } from '../../types';
import { useFetch } from '../../hooks/useFetch';
import { useSave } from '../../hooks/useSave';
import { FetchError, Field, Header, Loading, MonthSelect, Notice, Segmented, Spinner } from '../../components/common';
import { formatMinutesAsTime, parseYen } from '../../utils/calculations';
import { formatYearMonth } from '../../utils/yearMonth';

/** 給与計算に使う決まりと保険料率。どちらも「何月分の給与から使うか」を付けて残す。 */
export function SettingsPage() {
  const { data, error, reload } = useFetch(payrollApi.settings);
  const [done, setDone] = useState('');
  const onSaved = (text: string) => {
    setDone(text);
    reload();
  };

  return (
    <div className="page">
      <Header title="システム設定" backTo="/admin/more" backLabel="その他" backMobileOnly />

      <main className="page-content">
        <div className="space-y-3 empty:hidden">
          {done && <Notice type="success">{done}</Notice>}
          {error && <FetchError error={error} onRetry={reload} />}
        </div>
        {/* 今の登録内容が分からないまま保存しないよう、取得できるまで入力欄を出さない */}
        {!data ? (
          !error && (
            <div className="card mt-2">
              <Loading message="読み込み中..." />
            </div>
          )
        ) : (
          <>
            <RulesForm saved={data.settings} onSaved={onSaved} />
            <RatesForm saved={data.rates} onSaved={onSaved} />
          </>
        )}
      </main>
    </div>
  );
}

const PRORATION_LABEL = { calendar: '暦日数で割る', hours: '所定労働時間で割る', '': '決めていない' };

function RulesForm({ saved, onSaved }: { saved: PayrollSettings[]; onSaved: (text: string) => void }) {
  const latest = saved[0];
  const [effectiveMonth, setEffectiveMonth] = useState('');
  const [holidays, setHolidays] = useState(latest ? String(latest.annualHolidays) : '');
  const [hours, setHours] = useState(latest ? String(Math.floor(latest.dailyMinutes / 60)) : '');
  const [minutes, setMinutes] = useState(latest ? String(latest.dailyMinutes % 60) : '0');
  const [variableHours, setVariableHours] = useState<boolean | null>(latest?.variableHours ?? null);
  const [prorationMethod, setProrationMethod] = useState<PayrollSettings['prorationMethod']>(latest?.prorationMethod ?? '');
  const { isSaving, error, setError, save } = useSave();

  const annualHolidays = parseYen(holidays);
  const dailyMinutes = (parseYen(hours) ?? 0) * 60 + (parseYen(minutes) ?? 0);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!effectiveMonth) return setError('何月分の給与から使うかを選んでください');
    if (annualHolidays === null || !dailyMinutes) return setError('年間休日数と 1 日の所定労働時間を、数字で入力してください');
    if (variableHours === null) return setError('変形労働時間制の「あり」「なし」を選んでください');
    const res = await save(() => payrollApi.saveSettings({ effectiveMonth, annualHolidays, dailyMinutes, variableHours, prorationMethod }));
    if (!res.success) return;
    setEffectiveMonth('');
    onSaved(`${formatYearMonth(effectiveMonth)}分からの「給与計算の決まり」を保存しました`);
  };

  return (
    <section className="section">
      <h2 className="section-header">給与計算の決まり</h2>
      <form onSubmit={handleSubmit} noValidate className="card space-y-4">
        <p className="t-footnote text-label-2">就業規則や雇用契約書のとおりに入力してください。残業代や控除の計算に使います。</p>
        <Field label="何月分の給与から使うか" hint="初めて登録するときは、計算したい月のうち、いちばん古い月を選びます。">
          <MonthSelect value={effectiveMonth} onChange={setEffectiveMonth} past={24} future={12} />
        </Field>
        <Field label="年間休日数（日）" hint="1 年間の、会社が決めた休みの日数。有給休暇は含みません。">
          <input value={holidays} onChange={e => setHolidays(e.target.value)} inputMode="numeric" className="input tabular" />
        </Field>
        <div role="group" aria-label="1 日の所定労働時間">
          <p className="label">1 日の所定労働時間（休憩を除く）</p>
          <div className="flex items-center gap-2">
            <input value={hours} onChange={e => setHours(e.target.value)} inputMode="numeric" aria-label="時間" className="input tabular" />
            <span className="t-body flex-shrink-0">時間</span>
            <input value={minutes} onChange={e => setMinutes(e.target.value)} inputMode="numeric" aria-label="分" className="input tabular" />
            <span className="t-body flex-shrink-0">分</span>
          </div>
        </div>
        {annualHolidays !== null && annualHolidays < 365 && dailyMinutes > 0 && (
          <p className="tile t-footnote tabular">
            1 か月平均の所定労働時間: {((365 - annualHolidays) * dailyMinutes / 60 / 12).toFixed(2)} 時間
            <span className="block text-label-2">（365 − 休日数）× 1 日の時間 ÷ 12。月給をこの時間で割った額が、1 時間あたりの賃金です。</span>
          </p>
        )}
        <div>
          <Segmented
            label="1 か月単位の変形労働時間制"
            options={[{ value: false, label: 'なし' }, { value: true, label: 'あり' }]}
            value={variableHours}
            onChange={setVariableHours}
          />
          <p className="mt-1.5 px-1 t-footnote text-label-2">
            「あり」にできるのは、就業規則か労使協定で決めていて、月が始まる前にシフトの時間を決めているときだけです。
            決めていなければ「なし」です（1 日 8 時間を超えた分は、シフトどおりでも残業になります）。
          </p>
          {variableHours && (
            <Notice type="warning" className="mt-2">
              月が始まってからシフト表の時間を書き換えると、残業代が変わってしまいます。急な変更は、シフト表ではなく申請で残してください。
            </Notice>
          )}
        </div>
        <Segmented
          label="月の途中の入社・退職: 基本給の日割り"
          options={(['calendar', 'hours', ''] as const).map(value => ({ value, label: PRORATION_LABEL[value] }))}
          value={prorationMethod}
          onChange={setProrationMethod}
        />
        <SaveArea months={saved} effectiveMonth={effectiveMonth} error={error} isSaving={isSaving} />
      </form>

      <SavedList
        rows={saved.map(s => ({
          month: s.effectiveMonth,
          text: [
            `年間休日 ${s.annualHolidays}日`,
            `1日 ${formatMinutesAsTime(s.dailyMinutes)}`,
            `変形労働時間制 ${s.variableHours ? 'あり' : 'なし'}`,
            `日割り ${PRORATION_LABEL[s.prorationMethod]}`,
          ].join('・'),
        }))}
      />
    </section>
  );
}

const RATE_FIELDS = [
  { key: 'health', label: '健康保険', hint: '料率（都道府県ごと）の半分' },
  { key: 'childSupport', label: '子ども・子育て支援金', hint: '支援金率の半分（2026年4月分から）' },
  { key: 'nursing', label: '介護保険', hint: '40歳以上65歳未満の人だけ。介護保険料率の半分' },
  { key: 'pension', label: '厚生年金', hint: '18.3% の半分' },
  { key: 'employment', label: '雇用保険', hint: '労働者負担分（会社の負担分は入れません）' },
] as const;

/** 協会けんぽなどの表と見比べられるように、会社の分とあわせた率を出す（雇用保険は会社の率が違うので出さない）。 */
function bothSides(key: string, text: string): string {
  const rate = Number(text);
  return key === 'employment' || !(rate > 0) ? '' : `。会社の分とあわせて ${Number((rate * 2).toFixed(3))}%`;
}

function RatesForm({ saved, onSaved }: { saved: PayrollRates[]; onSaved: (text: string) => void }) {
  const [effectiveMonth, setEffectiveMonth] = useState('');
  const [texts, setTexts] = useState<Record<string, string>>(() =>
    Object.fromEntries(RATE_FIELDS.map(({ key }) => [key, saved[0] ? String(saved[0][key]) : '']))
  );
  const { isSaving, error, setError, save } = useSave();

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!effectiveMonth) return setError('何月分の給与から使うかを選んでください');
    const rates: PayrollRates = { effectiveMonth, health: 0, childSupport: 0, nursing: 0, pension: 0, employment: 0 };
    for (const { key, label } of RATE_FIELDS) {
      const text = texts[key].normalize('NFKC').replace(/[%\s]/g, '');
      if (!/^\d+(\.\d+)?$/.test(text)) return setError(`${label}の率を、数字で入力してください`);
      rates[key] = Number(text);
    }
    const res = await save(() => payrollApi.saveRates(rates));
    if (!res.success) return;
    setEffectiveMonth('');
    onSaved(`${formatYearMonth(effectiveMonth)}分からの保険料率を保存しました`);
  };

  return (
    <section className="section">
      <h2 className="section-header">社会保険・雇用保険の料率（本人負担分）</h2>
      <form onSubmit={handleSubmit} noValidate className="card space-y-4">
        <p className="t-footnote text-label-2">
          はじめから入っている率は、協会けんぽ（東京）と一般の事業の雇用保険のものです。
          率は毎年 3 月分（健康保険・介護保険）と 4 月分（支援金・雇用保険）で変わるので、変わる月ごとに登録してください。新しい年度の率が未登録の間は、給与を確定できません。
        </p>
        <Field label="何月分の給与から使うか">
          <MonthSelect value={effectiveMonth} onChange={setEffectiveMonth} past={24} future={12} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          {RATE_FIELDS.map(({ key, label, hint }) => (
            <Field key={key} label={`${label}（%）`} hint={hint + bothSides(key, texts[key])}>
              <input
                value={texts[key]}
                onChange={e => setTexts(prev => ({ ...prev, [key]: e.target.value }))}
                inputMode="decimal"
                className="input tabular"
              />
            </Field>
          ))}
        </div>
        <SaveArea months={saved} effectiveMonth={effectiveMonth} error={error} isSaving={isSaving} />
      </form>

      <SavedList
        rows={saved.map(r => ({
          month: r.effectiveMonth,
          text: RATE_FIELDS.map(({ key, label }) => `${label} ${r[key]}%`).join('・'),
        }))}
      />
    </section>
  );
}

/** エラー・上書きの注意・保存ボタン。 */
function SaveArea({ months, effectiveMonth, error, isSaving }: {
  months: { effectiveMonth: string }[];
  effectiveMonth: string;
  error: string;
  isSaving: boolean;
}) {
  return (
    <div className="space-y-3">
      {months.some(m => m.effectiveMonth === effectiveMonth) && (
        <Notice type="warning">{formatYearMonth(effectiveMonth)}分からの登録がすでにあります。保存すると、その内容を書き換えます。</Notice>
      )}
      {error && <Notice type="error">{error}</Notice>}
      <button type="submit" disabled={isSaving} className="btn btn-filled btn-lg btn-block">
        {isSaving && <Spinner size={20} className="!text-current" />}
        {isSaving ? '保存中...' : '保存'}
      </button>
    </div>
  );
}

function SavedList({ rows }: { rows: { month: string; text: string }[] }) {
  return (
    <>
      <h3 className="section-header mt-4">登録済み（新しい順）</h3>
      <div className="list-group">
        {rows.length === 0 && <p className="list-row t-body text-label-2">まだ登録されていません</p>}
        {rows.map(({ month, text }) => (
          <div key={month} className="list-row !block">
            <p className="t-body tabular">{formatYearMonth(month)}分から</p>
            <p className="t-footnote tabular text-label-2">{text}</p>
          </div>
        ))}
      </div>
    </>
  );
}

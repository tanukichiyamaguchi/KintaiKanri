import { currentYearMonth, formatYearMonth } from '../../utils/yearMonth';

interface MonthSelectProps {
  /** 'YYYY-MM'。まだ選んでいなければ '' */
  value: string;
  onChange: (yearMonth: string) => void;
  /** 今月の何か月前から、何か月先まで選べるか */
  past: number;
  future: number;
}

/** 月を一覧から選ぶ（新しい月が上）。月の入力欄（type="month"）は使えないブラウザがあるため。 */
export function MonthSelect({ value, onChange, past, future }: MonthSelectProps) {
  const months = Array.from({ length: past + future + 1 }, (_, i) => currentYearMonth(future - i));
  return (
    <select value={value} onChange={e => onChange(e.target.value)} className="input tabular">
      <option value="">選んでください</option>
      {months.map(ym => (
        <option key={ym} value={ym}>{formatYearMonth(ym)}分から</option>
      ))}
    </select>
  );
}

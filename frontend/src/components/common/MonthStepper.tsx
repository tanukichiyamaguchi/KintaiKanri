import { ChevronLeft, ChevronRight } from 'lucide-react';
import { formatYearMonth, shiftYearMonth } from '../../utils/yearMonth';

const STEP_BTN =
  'grid h-11 w-11 flex-shrink-0 place-items-center rounded-full text-tint transition-colors hover:bg-fill active:bg-fill-2 disabled:opacity-40';

interface MonthStepperProps {
  /** 'YYYY-MM' */
  value: string;
  onChange: (yearMonth: string) => void;
  /** 月の後ろに付ける文字（例: 「分」） */
  suffix?: string;
  disabled?: boolean;
}

/** 月の切り替え（‹ 2026年11月 ›）。 */
export function MonthStepper({ value, onChange, suffix = '', disabled = false }: MonthStepperProps) {
  return (
    <div className="flex items-center justify-center gap-1">
      <button type="button" onClick={() => onChange(shiftYearMonth(value, -1))} disabled={disabled} className={STEP_BTN} aria-label="前の月">
        <ChevronLeft className="h-6 w-6" strokeWidth={2.4} aria-hidden="true" />
      </button>
      <p className="min-w-[7.5em] text-center t-title3 tabular" aria-live="polite">
        {formatYearMonth(value)}{suffix}
      </p>
      <button type="button" onClick={() => onChange(shiftYearMonth(value, 1))} disabled={disabled} className={STEP_BTN} aria-label="次の月">
        <ChevronRight className="h-6 w-6" strokeWidth={2.4} aria-hidden="true" />
      </button>
    </div>
  );
}

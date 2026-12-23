import type {
  ApiResponse,
  PayrollAmounts,
  PayrollIncentive,
  PayrollItem,
  PayrollRates,
  PayrollSettings,
  PayrollSlip,
} from '../types';
import { getSession } from './session';

/**
 * デモモードの給与。
 * 給与の計算はサーバー（gas/Payroll.gs）だけで行うので、ここには計算を置かず、
 * サーバーで計算した架空の 3 人の結果をそのまま「見本」として返す（どの月を開いても同じ）。
 */

const NO_AMOUNTS: PayrollAmounts = {
  baseSalary: 0, overtimePay: 0, extraPay: 0, nightPay: 0, holidayPay: 0, incentive: 0, incentivePremium: 0,
  transportation: 0, absenceDeduction: 0, lateEarlyDeduction: 0, grossPay: 0, healthInsurance: 0, childSupport: 0,
  nursingInsurance: 0, pension: 0, employmentInsurance: 0, incomeTax: 0, residentTax: 0, yearEndAdjustment: 0,
  totalDeduction: 0, netPay: 0, taxableAmount: 0, standardMonthly: 0, hourlyRate: 0,
};

function sample(
  staffId: string,
  name: string,
  time: Partial<PayrollSlip>,
  amounts: Partial<PayrollAmounts>,
  item: { finalized?: boolean; entered: boolean; incentives?: PayrollIncentive[]; days: Record<string, string> }
): PayrollItem {
  return {
    slip: {
      staffId, name, incentiveDetail: '',
      workDays: 21, paidLeaveDays: 0, absenceDays: 0, workMinutes: 10080, overtimeMinutes: 0, overtimeInPlanMinutes: 0,
      overtime60Minutes: 0, extraMinutes: 0, nightMinutes: 0, legalHolidayMinutes: 0, lateEarlyMinutes: 0,
      ...NO_AMOUNTS, ...time, ...amounts,
    },
    finalized: !!item.finalized,
    issues: item.entered ? [] : [{ level: 'error', message: '所得税・住民税が入力されていません（0 以上の数字で入れてください）' }],
    inputs: {
      entered: item.entered,
      incomeTax: amounts.incomeTax ?? 0,
      residentTax: amounts.residentTax ?? 0,
      yearEndAdjustment: 0,
      incentives: item.incentives ?? [],
    },
    days: Object.entries(item.days).map(([date, note]) => ({ date, note })),
  };
}

const samples: PayrollItem[] = [
  sample('S001', '佐藤 花子', {
    workDays: 20, paidLeaveDays: 1, workMinutes: 9675, overtimeMinutes: 75, incentiveDetail: '店販 12,000円',
  }, {
    baseSalary: 250000, overtimePay: 2254, incentive: 12000, incentivePremium: 23, transportation: 15000, grossPay: 279277,
    healthInsurance: 12805, childSupport: 299, pension: 23790, employmentInsurance: 1396, incomeTax: 4980, residentTax: 11500,
    totalDeduction: 54770, netPay: 224507, taxableAmount: 225987, standardMonthly: 260000, hourlyRate: 1442.31,
  }, {
    entered: true, incentives: [{ name: '店販', amount: 12000 }], days: { '05': '残業45分', '12': '残業30分', '18': '有給' },
  }),
  sample('S002', '田中 太郎', { workMinutes: 10055, lateEarlyMinutes: 25 }, {
    baseSalary: 230000, transportation: 12000, lateEarlyDeduction: 552, grossPay: 241448,
    healthInsurance: 11820, childSupport: 276, pension: 21960, employmentInsurance: 1207, incomeTax: 4120, residentTax: 9800,
    totalDeduction: 49183, netPay: 192265, taxableAmount: 194185, standardMonthly: 240000, hourlyRate: 1326.92,
  }, { finalized: true, entered: true, days: { '10': '遅刻25分（個人都合）・控除25分' } }),
  sample('S003', '山田 次郎', {}, {
    baseSalary: 220000, transportation: 10000, grossPay: 230000,
    healthInsurance: 11820, childSupport: 276, pension: 21960, employmentInsurance: 1150,
    totalDeduction: 35206, netPay: 194794, taxableAmount: 184794, standardMonthly: 240000, hourlyRate: 1269.23,
  }, { entered: false, days: {} }),
];

let settings: PayrollSettings[] = [
  { effectiveMonth: '2026-04', annualHolidays: 105, dailyMinutes: 480, variableHours: false, prorationMethod: 'calendar' },
];
let rates: PayrollRates[] = [
  { effectiveMonth: '2026-04', health: 4.925, childSupport: 0.115, nursing: 0.81, pension: 9.15, employment: 0.5 },
  { effectiveMonth: '2026-03', health: 4.925, childSupport: 0, nursing: 0.81, pension: 9.15, employment: 0.55 },
];

/** 同じ適用開始月のものは入れ替え、新しい月から順に並べる。 */
function replaceMonth<T extends { effectiveMonth: string }>(list: T[], next: T): T[] {
  return [next, ...list.filter(x => x.effectiveMonth !== next.effectiveMonth)]
    .sort((a, b) => (a.effectiveMonth < b.effectiveMonth ? 1 : -1));
}

export function demoPayroll(action: string, body: Record<string, unknown>): ApiResponse<unknown> {
  const year = Number(body.year);
  const month = Number(body.month);
  const yearMonth = `${year}-${String(month).padStart(2, '0')}`;
  const payDate = month === 12 ? `${year + 1}-01-25` : `${year}-${String(month + 1).padStart(2, '0')}-25`;

  switch (action) {
    case 'payroll/month':
      return {
        success: true,
        data: {
          yearMonth,
          payDate,
          issues: [{ level: 'warning', message: 'デモ用の見本です。実際の勤怠からは計算していません' }],
          items: samples.map(item => ({
            ...item,
            slip: item.finalized ? { ...item.slip, payDate } : item.slip,
            days: item.days.map(d => ({ ...d, date: `${yearMonth}-${d.date}` })),
          })),
        },
      };
    case 'payroll/finalize': {
      const ids = (body.staff as { staffId: string }[]).map(s => s.staffId);
      samples.filter(item => ids.includes(item.slip.staffId)).forEach(item => { item.finalized = true; });
      return { success: true, data: { finalized: ids.length } };
    }
    case 'payroll/reopen':
      samples.filter(item => item.slip.staffId === body.staffId).forEach(item => { item.finalized = false; });
      return { success: true };
    case 'payroll/inputs':
      return { success: false, error: 'デモでは保存できません（金額はサーバーで計算するため）' };
    case 'payroll/settings':
      return { success: true, data: { settings, rates } };
    case 'payroll/settings/save':
      settings = replaceMonth(settings, body as unknown as PayrollSettings);
      return { success: true };
    case 'payroll/rates/save':
      rates = replaceMonth(rates, body as unknown as PayrollRates);
      return { success: true };
    case 'payroll/payslip': {
      const item = samples.find(x => x.finalized && x.slip.staffId === getSession()?.staff?.staffId);
      return { success: true, data: { slip: item ? { ...item.slip, payDate } : null } };
    }
    default:
      return { success: false, error: `未対応の操作です（${action}）` };
  }
}

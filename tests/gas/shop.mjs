// テスト用のお店。登場する人・金額はすべて架空のもの。
import assert from 'node:assert/strict';
import { createGas } from './harness.mjs';

export const ICHIRO = 'S100001';
export const HANAKO = 'S100002';

/** shop.addRow に渡す、シートと見出し（11 月分） */
export const TABLES = {
  incentives: ['incentiveSheetName_(2026, 11)', 'INCENTIVE_HEADERS'],
  taxes: ['taxSheetName_(2026, 11)', 'TAX_HEADERS'],
  payHistory: ['SHEETS.PAY_HISTORY', 'PAY_HISTORY_HEADERS'],
  settings: ['SHEETS.PAYROLL_SETTINGS', 'PAYROLL_SETTING_HEADERS'],
  rates: ['SHEETS.INSURANCE_RATES', 'INSURANCE_RATE_HEADERS'],
};

const pad = n => String(n).padStart(2, '0');
const daysIn = ym => new Date(Number(ym.slice(0, 4)), Number(ym.slice(5)), 0).getDate();

/**
 * シートと管理者 1 人・スタッフ 1 人（試験 一郎）を登録した状態を作る。
 * 月給 260,000 円・年間休日 105 日・1 日 8 時間なので、1 時間あたりの賃金はちょうど 1,500 円。
 */
export function createShop({ now = '2026-12-10 12:00', settings = {} } = {}) {
  const gas = createGas({ now });
  gas.evaluate('SPREADSHEET_ID');
  gas.call('setupSystem');
  gas.call('handleCreateAdmin', { name: '管理 花', email: 'admin@example.com', password: 'admin-pass' });

  let token = '';
  const shop = {
    gas,
    now(text) { gas.setNow(text); },
    login(email = 'admin@example.com', password = 'admin-pass') {
      return gas.request('auth', { body: { email, password } }).token;
    },
    /** 管理者として API を呼ぶ（ログインは使い回し、期限が切れたらやり直す）。 */
    admin(action, body = {}, params) {
      const send = () => gas.request(action, { body: { ...body, token }, params });
      const res = send();
      if (!res.loginRequired) return res;
      token = shop.login();
      return send();
    },
    /** スタッフの画面から API を呼ぶ（ログインの印なし）。 */
    staff(action, body, params) {
      return gas.request(action, { body, params });
    },
    /** スタッフマスターに 1 人追加する。 */
    addStaff(values) {
      gas.evaluate(`(function () {
        const t = openTable_(SHEETS.STAFF_MASTER, STAFF_MASTER_HEADERS);
        t.sheet.appendRow(toTableRow_(t, Object.assign({
          monthly_salary: 0, transportation: 0, paid_leave_balance: 0, status: 'active',
          password_salt: 'salt', password_hash: hashPassword('staff-pass', 'salt'),
        }, ${JSON.stringify(values)})));
      })()`);
    },
    setStaff(id, values) {
      gas.evaluate(`(function () {
        const t = openTable_(SHEETS.STAFF_MASTER, STAFF_MASTER_HEADERS);
        saveTableRow_(t, function (r) { return String(r.staff_id) === ${JSON.stringify(id)}; }, ${JSON.stringify(values)});
      })()`);
    },
    /** シートに 1 行、直接書く。table: Payroll.gs の openTable_ に渡す [シート名, 見出し] の式 */
    addRow([sheetName, headers], values) {
      gas.evaluate(`(function () {
        const table = openTable_(${sheetName}, ${headers});
        table.sheet.appendRow(toTableRow_(table, ${JSON.stringify(values)}));
      })()`);
    },
    /** シートの 1 つのセルを、直接書き換える（row は見出しを 0 とする行の番号）。 */
    setCell(name, row, column, value) {
      const table = gas.values(name).map(r => [...r]);
      assert.ok(table[row] && table[0].includes(column), `${name} に、${row} 行目か「${column}」の列がありません`);
      table[row][table[0].indexOf(column)] = value;
      gas.setSheet(name, table);
    },
    /** シフト表を作る。cells: { 氏名: { 日: '10:00-19:00' | '休' | '有給' } }。書いていない日は「休」。 */
    shift(ym, cells) {
      const names = Object.keys(cells);
      const table = [['日付', '曜日', ...names]];
      for (let d = 1; d <= daysIn(ym); d++) {
        table.push([`${Number(ym.slice(5))}/${d}`, '', ...names.map(n => cells[n][d] ?? '休')]);
      }
      gas.setSheet('シフト_' + ym.replace('-', ''), table);
    },
    /** 勤怠を直接書く。days: { 日: ['10:00', '19:00', 休憩分, 備考, 休憩手動] }。手動でなければ、計算には自動の休憩を使う。 */
    work(ym, id, days) {
      Object.entries(days).forEach(([d, [clockIn, clockOut, breakMinutes = 60, remarks = '', manual = false]]) => {
        gas.evaluate(`(function () {
          const sheet = getAttendanceSheet(${Number(ym.slice(0, 4))}, ${Number(ym.slice(5))});
          const date = '${ym}-${pad(d)}';
          sheet.appendRow(toTableRow_({ headers: getHeaderRow_(sheet) }, {
            date: date, staff_id: ${JSON.stringify(id)}, name: '', break_minutes: ${JSON.stringify(breakMinutes)}, break_minutes_is_manual: ${manual},
            clock_in: attendanceTimeCell_(date, ${JSON.stringify(clockIn)}), clock_out: attendanceTimeCell_(date, ${JSON.stringify(clockOut)}),
            work_minutes: 0, is_holiday: false, remarks: ${JSON.stringify(remarks)}, source: 'punch',
          }));
        })()`);
      });
    },
    /** 勤怠申請を書く。 */
    application(id, date, type, status, details = {}) {
      const res = gas.call('createApplicationCore_', { date, type, reason: 'テスト', details }, { staff_id: id, name: '' });
      if (!res.success) throw new Error(res.error);
      if (status !== 'pending') {
        gas.evaluate(`saveTableRow_(openTable_(SHEETS.APPLICATIONS, []), function (r) { return r.id === '${res.data.id}'; }, { status: '${status}' })`);
      }
      return res.data.id;
    },
    /** 有給の記録を書く。 */
    paidLeave(id, date, status = 'approved') {
      gas.evaluate(`appendPaidLeaveRow_(readPaidLeaveRows_(), { staff_id: '${id}', name: '' }, '${date}', '2026-10-01', { status: '${status}' })`);
    },
    /** 出勤簿を承認済みにする。 */
    approveMonth(id, ym) {
      gas.appendRow('月次提出', [id, '', ym, '承認', '2026-12-01T00:00:00.000Z', '2026-12-02T00:00:00.000Z', '管理 花', '', '']);
    },
    /** 画面と同じ順で、歩合 → 税額を保存する。more.before を渡すと、開いたままの古い画面からの保存になる。 */
    tax(ym, id, incomeTax, residentTax, { incentives, ...more } = {}) {
      const save = body => shop.admin('payroll/inputs', {
        year: Number(ym.slice(0, 4)), month: Number(ym.slice(5)), staffId: id, before: shop.payroll(ym, id).inputs, ...body,
      });
      if (incentives) save({ incentives });
      const { taxableAmount } = shop.payroll(ym, id).slip;
      return save({ incomeTax, residentTax, yearEndAdjustment: 0, taxableAmount, ...more });
    },
    /** 給与計算の画面で見る 1 人分。 */
    payroll(ym, id = ICHIRO) {
      const res = shop.admin('payroll/month', { year: Number(ym.slice(0, 4)), month: Number(ym.slice(5)) });
      return { ...res.data.items.find(x => x.slip.staffId === id), monthIssues: res.data.issues, payDate: res.data.payDate };
    },
    finalize(ym, id = ICHIRO, netPay = shop.payroll(ym, id).slip.netPay) {
      return shop.admin('payroll/finalize', {
        year: Number(ym.slice(0, 4)), month: Number(ym.slice(5)), payDate: '2026-12-25', staff: [{ staffId: id, netPay }],
      });
    },
    settings(more = {}) {
      return shop.admin('payroll/settings/save', {
        effectiveMonth: '2026-04', annualHolidays: 105, dailyMinutes: 480, variableHours: false, prorationMethod: 'calendar', ...more,
      });
    },
  };

  shop.addStaff({
    staff_id: ICHIRO, email: 'ichiro@example.com', name: '試験 一郎', monthly_salary: 260000, transportation: 0,
    hire_date: '2026-01-05', birth_date: '1995-04-10', paid_leave_balance: 10, standard_monthly: 260000,
  });
  if (settings) shop.settings(settings);
  return shop;
}

/** 平日（月〜金）を同じ勤務で埋める。except: 休みにする日 */
export function weekdays(ym, value, except = []) {
  const days = {};
  for (let d = 1; d <= daysIn(ym); d++) {
    const w = new Date(Number(ym.slice(0, 4)), Number(ym.slice(5)) - 1, d).getDay();
    if (w >= 1 && w <= 5 && !except.includes(d)) days[d] = value;
  }
  return days;
}

/** 平日 10:00〜19:00（休憩 60 分）で働き、申請・提出・税額まで済んでいる 2026 年 11 月。 */
export function normalNovember(shop) {
  shop.shift('2026-11', { '試験 一郎': weekdays('2026-11', '10:00-19:00') });
  shop.work('2026-11', ICHIRO, weekdays('2026-11', ['10:00', '19:00']));
  shop.approveMonth(ICHIRO, '2026-11');
  shop.tax('2026-11', ICHIRO, 5000, 10000);
}

/**
 * 平日 10:00〜19:00 の 11 月に、日ごとの違いだけを重ねた状態。
 *   shift・work: { 日: 違い }（null は記録なし）  applications: [種別, 状態, 内容, 日（省けば 4 日）]  tax: [所得税, 住民税]（null は未入力）
 */
export function november({ shift = {}, work = {}, applications = [], tax = [5000, 10000], ...options } = {}) {
  const shop = createShop(options);
  shop.shift('2026-11', { '試験 一郎': { ...weekdays('2026-11', '10:00-19:00'), ...shift } });
  const days = { ...weekdays('2026-11', ['10:00', '19:00']), ...work };
  Object.keys(days).forEach(d => { if (!days[d]) delete days[d]; });
  shop.work('2026-11', ICHIRO, days);
  applications.forEach(([type, status, details, day = 4]) => shop.application(ICHIRO, `2026-11-${pad(day)}`, type, status, details));
  shop.approveMonth(ICHIRO, '2026-11');
  if (tax) shop.tax('2026-11', ICHIRO, ...tax);
  return shop;
}

/** 確認事項の文。level で 'error'（確定できない）か 'warning'（注意）だけにする。 */
export const messages = (result, level) => result.issues.filter(x => !level || x.level === level).map(x => x.message);
export const hasMessage = (result, text, level) => assert.ok(messages(result, level).some(m => m.includes(text)),
  `「${text}」がありません: ${result.issues.map(x => `[${x.level}] ${x.message}`).join(' / ')}`);

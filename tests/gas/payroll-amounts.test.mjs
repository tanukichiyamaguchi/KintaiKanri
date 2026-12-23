// 給与計算の金額のテスト（端数・残業の判定・歩合・日割り）。期待値は手計算（1 時間あたりの賃金はちょうど 1,500 円 = 1 分 25 円）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createShop, normalNovember, november, weekdays, messages, hasMessage, ICHIRO, HANAKO } from './shop.mjs';

test('2 人いても、勤怠・シフト・申請・有給・歩合・税額・月給の履歴が混ざらない', () => {
  const shop = createShop();
  // 見本 花子: 月給 208,000 円（1 時間 1,200 円 = 1 分 20 円）・46 歳
  shop.addStaff({
    staff_id: HANAKO, name: '見本 花子', email: 'hanako@example.com', monthly_salary: 208000, transportation: 8000,
    hire_date: '2026-01-05', birth_date: '1980-05-20', standard_monthly: 200000,
  });
  normalNovember(shop); // 試験 一郎（平日 10:00〜19:00）
  // 花子は 10 日（火）が休みで、14 日（土）が出勤
  shop.shift('2026-11', { '試験 一郎': weekdays('2026-11', '10:00-19:00'), '見本 花子': { ...weekdays('2026-11', '11:00-20:00', [10]), 14: '11:00-20:00' } });
  const work = { ...weekdays('2026-11', ['11:00', '20:00'], [5, 10]), 4: ['11:30', '20:00', 60, '', true], 6: ['11:00', '21:00'], 14: ['11:00', '20:00'] };
  shop.work('2026-11', HANAKO, work);
  shop.application(HANAKO, '2026-11-04', 'late_arrival', 'approved', { reasonType: 'personal', actualStart: '11:30', actualEnd: '20:00' });
  shop.application(HANAKO, '2026-11-06', 'overtime', 'approved', { actualStart: '11:00', actualEnd: '21:00' });
  shop.paidLeave(HANAKO, '2026-11-05');
  shop.approveMonth(HANAKO, '2026-11');
  shop.tax('2026-11', HANAKO, 3000, 7000, { incentives: [{ name: '店販', amount: 10000 }] });
  shop.admin('staff/update', { staffId: HANAKO, monthlySalary: 220000, payFromMonth: '2026-12' }); // 11 月分までは 208,000 円

  const ichiro = shop.payroll('2026-11', ICHIRO);
  assert.deepEqual([ichiro.monthIssues, ichiro.issues], [[], []]);
  assert.equal(ichiro.slip.grossPay, 260000);
  assert.equal(ichiro.slip.netPay, 206806);

  const { slip, issues } = shop.payroll('2026-11', HANAKO);
  assert.deepEqual(issues.map(x => x.message.slice(0, 20)), ['歩合がある月に、有給が 1 日あります。']);
  assert.deepEqual([slip.workDays, slip.paidLeaveDays, slip.workMinutes], [20, 1, 9630]); // 20 日 × 480 − 30 ＋ 60
  assert.equal(slip.overtimePay, 1500); // 60 分 × 20 円 × 1.25
  assert.equal(slip.lateEarlyDeduction, 600); // 30 分 × 20 円
  assert.equal(slip.incentivePremium, 16); // 10,000 ÷ 9,630 分 × 60 分 × 0.25 = 15.57
  assert.equal(slip.grossPay, 208000 + 1500 + 10000 + 16 + 8000 - 600);
  // 健康保険 9,850・支援金 230・介護保険 1,620・厚生年金 18,300・雇用保険 1,135（226,916 × 0.5% = 1,134.58）
  assert.equal(slip.netPay, 226916 - (9850 + 230 + 1620 + 18300 + 1135) - 3000 - 7000);
});

test('交通費は総支給額と雇用保険に入れ、税額を調べる額からは 15 万円まで除く', () => {
  const slipOf = transportation => {
    const shop = november();
    shop.setStaff(ICHIRO, { transportation });
    return shop.payroll('2026-11').slip;
  };
  const slip = slipOf(12000);
  assert.equal(slip.grossPay, 272000);
  assert.equal(slip.employmentInsurance, 1360); // 272,000 × 0.5%
  assert.equal(slip.netPay, 272000 - (12805 + 299 + 23790 + 1360) - 15000);
  assert.equal(slip.taxableAmount, 260000 - (12805 + 299 + 23790 + 1360));
  assert.equal(slipOf(160000).taxableAmount, 420000 - 150000 - (12805 + 299 + 23790 + 2100));
});

test('保険料は 50 銭を超えたら切り上げ。厚生年金は下限の 88,000 円から', () => {
  const slipOf = values => {
    const shop = november();
    shop.setStaff(ICHIRO, values);
    return shop.payroll('2026-11').slip;
  };
  const slip = slipOf({ standard_monthly: 134000, birth_date: '1980-05-20' });
  assert.equal(slip.healthInsurance, 6599); // 6,599.5
  assert.equal(slip.childSupport, 6754 - 6599); // 134,000 × 5.04% = 6,753.6
  assert.equal(slip.nursingInsurance, 7839 - 6754); // 134,000 × 5.85% = 7,839
  assert.equal(slip.pension, 12261); // 134,000 × 9.15%
  const low = slipOf({ standard_monthly: 58000 });
  assert.equal(low.pension, 8052); // 88,000 × 9.15%
  assert.equal(low.healthInsurance, 2856); // 58,000 × 4.925% = 2,856.5
});

test('1 円未満: 手当は 50 銭以上を切り上げ、遅刻・欠勤の控除は切り捨て', () => {
  // 月給 250,000 円 → 1 分 24.0384… 円
  const slipOf = options => {
    const shop = november(options);
    shop.setStaff(ICHIRO, { monthly_salary: 250000 });
    return shop.payroll('2026-11').slip;
  };
  const late = slipOf({
    work: { 4: ['10:15', '19:00', 60, '', true] },
    applications: [['late_arrival', 'approved', { reasonType: 'personal', actualStart: '10:15', actualEnd: '19:00' }]],
  });
  assert.equal(late.lateEarlyDeduction, 360); // 15 分 = 360.57
  const absent = slipOf({ shift: { 4: '10:00-13:00' }, work: { 4: null }, applications: [['absence', 'approved']] });
  assert.equal(absent.absenceDeduction, 4326); // 180 分 = 4,326.92
  assert.equal(slipOf({ work: { 7: ['10:00', '11:00', 0] } }).extraPay, 1442); // 60 分 = 1,442.30
  assert.equal(slipOf({ work: { 7: ['10:00', '11:10', 0] } }).extraPay, 1683); // 70 分 = 1,682.69
  assert.equal(late.hourlyRate, 1442.31);
});

test('法定休日の手当・時間での日割りも、1 円未満は 50 銭以上を切り上げる', () => {
  // 月給 250,000 円 → 1 分 24.0384… 円
  const slipOf = (options, staff = {}) => {
    const shop = november(options);
    shop.setStaff(ICHIRO, { monthly_salary: 250000, ...staff });
    return shop.payroll('2026-11').slip;
  };
  const { holidayPay } = slipOf({ work: { 1: ['10:00', '19:00'], 7: ['10:00', '11:10', 0] } }); // 日〜土の 7 日続けて出勤
  assert.equal(holidayPay, 2272); // 70 分 × 1.35 = 2,271.63
  const before = Object.fromEntries([2, 3, 4, 5, 6, 9, 10, 11, 12].map(d => [d, null]));
  const joined = slipOf({ settings: { prorationMethod: 'hours' }, work: before }, { hire_date: '2026-11-13' });
  assert.equal(joined.baseSalary, 138462); // 12 日 × 8 時間 = 138,461.54
  // ちょうど 50 銭は切り上げる。月給 265,200 円 → 1 分 25.5 円
  const even = { monthly_salary: 265200 };
  assert.equal(slipOf({ work: { 4: ['10:00', '19:00', 59] } }, even).extraPay, 0); // 法定の 8 時間を超えた 1 分は、所定外ではなく残業
  assert.equal(slipOf({ shift: { 4: '10:00-18:00' }, work: { 4: ['10:00', '18:01', 45] } }, even).extraPay, 26); // 所定外 1 分 = 25.5
  assert.equal(slipOf({ work: { 1: ['10:00', '19:00'], 7: ['10:00', '10:20', 0] } }, even).holidayPay, 689); // 20 分 × 1.35 = 688.5
  assert.equal(slipOf({ settings: { prorationMethod: 'hours' }, shift: { 13: '10:00-18:59' }, work: { ...before, 13: ['10:00', '18:59'] } },
    { ...even, hire_date: '2026-11-13' }).baseSalary, 146855); // 5,759 分 × 25.5 = 146,854.5
  assert.equal(slipOf({ work: { ...before, 13: null } }, { monthly_salary: 250001, hire_date: '2026-11-16' }).baseSalary, 125001); // 15 / 30 日 = 125,000.5
});

test('日割り: 1 か月すべて在籍した人は、どの方法でも月給のまま。1 円未満は 50 銭以上を切り上げ', () => {
  assert.equal(november({ settings: { prorationMethod: 'hours' } }).payroll('2026-11').slip.baseSalary, 260000);
  const shop = november({ work: Object.fromEntries([2, 3, 4, 5, 6, 9, 10, 11].map(d => [d, null])) });
  shop.setStaff(ICHIRO, { hire_date: '2026-11-12' });
  assert.equal(shop.payroll('2026-11').slip.baseSalary, 164667); // 260,000 × 19 ÷ 30 = 164,666.67
});

test('時間での日割り: シフトがないと計算できないので、確定させない。日割りしたときは知らせる', () => {
  const before = Object.fromEntries([2, 3, 4, 5, 6, 9, 10, 11, 12].map(d => [d, null]));
  const joined = (options, hire_date = '2026-11-13') => {
    const shop = november({ settings: { prorationMethod: 'hours' }, work: before, tax: null, ...options });
    shop.setStaff(ICHIRO, { hire_date });
    shop.tax('2026-11', ICHIRO, 5000, 10000);
    return shop;
  };
  const shop = joined();
  const { slip, issues } = shop.payroll('2026-11');
  assert.deepEqual([slip.baseSalary, issues.map(x => [x.level, x.message])],
    [144000, [['warning', '入社日 11/13 のため、基本給を日割りしています（交通費は日割りしていません）']]]); // 12 日 × 8 時間 × 1,500 円
  const empty = joined({ work: weekdays('2026-11', null), shift: Object.fromEntries([...Array(30).keys()].map(d => [d + 1, '休み'])) });
  hasMessage(empty.payroll('2026-11'), 'シフトがないため、基本給を日割りできません');
  assert.equal(empty.finalize('2026-11').success, false);
});

test('月の途中で退職した人は、その月の社会保険料を引かずに確定できる', () => {
  const shop = november({ work: Object.fromEntries([23, 24, 25, 26, 27, 30].map(d => [d, null])), tax: null });
  shop.setStaff(ICHIRO, { retire_date: '2026-11-20', status: 'inactive' });
  shop.tax('2026-11', ICHIRO, 5000, 10000);
  const { slip, issues } = shop.payroll('2026-11');
  assert.deepEqual(issues, [{ level: 'warning', message: '退職日 11/20 のため、基本給を日割りしています（交通費は日割りしていません）' }]);
  assert.deepEqual([slip.baseSalary, slip.healthInsurance, slip.pension, slip.employmentInsurance], [173333, 0, 0, 867]); // 260,000 × 20 ÷ 30、× 0.5% = 866.67
  assert.equal(shop.finalize('2026-11').success, true);
});

test('7 日連続の判定は日曜に数え直す。法定休日に 8 時間を超えても 135% のまま', () => {
  // 1 週目は平日 5 日、2 週目は 11/8（日）〜14（土）の 7 日すべて
  const { slip } = november({ work: { 8: ['10:00', '19:00'], 14: ['10:00', '21:00'] } }).payroll('2026-11');
  assert.equal(slip.legalHolidayMinutes, 600);
  assert.equal(slip.holidayPay, 20250); // 10 時間 × 1,500 × 1.35
  assert.equal(slip.overtimeMinutes, 240); // 金曜に週 44 時間を超えた分だけ
  assert.equal(slip.grossPay, 260000 + 20250 + 12000 + 1500);
});

test('月をまたぐ週は、何曜日に始まる月でも、前月の日曜から数えて 44 時間を判定する', () => {
  const shop = createShop({ now: '2027-06-10 12:00' });
  const months = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(2026, 5 + i, 1))); // 2026/6〜2027/5
  for (const first of months) {
    // 1 日を含む週の日〜木と土に 8 時間ずつ = 48 時間。44 時間を超えるのは土曜（その月の中）
    for (const n of [0, 1, 2, 3, 4, 6]) {
      const day = new Date(first.getTime() + (n - first.getUTCDay()) * 86400000).toISOString();
      shop.work(day.slice(0, 7), ICHIRO, { [Number(day.slice(8, 10))]: ['10:00', '19:00'] });
    }
  }
  const overtime = months.map(first => [first.toISOString().slice(0, 7), shop.payroll(first.toISOString().slice(0, 7)).slip.overtimeMinutes]);
  assert.deepEqual(overtime, months.map(first => [first.toISOString().slice(0, 7), 240]));
});

test('シフト表がない月・仮のシフトの日は、働いた時間を所定とみなし、8 時間を超えた分だけ残業にする', () => {
  const noShift = createShop();
  noShift.work('2026-11', ICHIRO, { ...weekdays('2026-11', ['10:00', '19:00']), 4: ['10:00', '20:30'] });
  const result = noShift.payroll('2026-11');
  assert.deepEqual([result.slip.extraMinutes, result.slip.overtimeMinutes, result.slip.overtimeInPlanMinutes], [0, 90, 0]);
  assert.equal(result.slip.grossPay, 260000 + 2813); // 90 分 × 25 円 × 1.25 = 2,812.5
  assert.ok(result.monthIssues.some(x => x.message.includes('シフト_202611 がないため')));
  const tentative = november({ shift: { 4: '10:00-19:00(仮)' }, work: { 4: ['10:00', '20:30'] } }).payroll('2026-11');
  assert.equal(tentative.slip.grossPay, 260000 + 2813);
  hasMessage(tentative, 'シフト表の予定を読み取れない日に出勤しています', 'error');
});

test('変形労働時間制: 月の総枠・週の枠を超えた分も残業。月初の週に前の月を含めない', () => {
  const variable = { settings: { variableHours: true } };
  const saturdays = v => Object.fromEntries([7, 14, 21, 28].map(d => [d, v]));
  // 月〜土のシフト 25 日 × 8 時間 = 12,000 分。月の総枠は 44 時間 × 30 ÷ 7 = 11,314 分
  const month = november({ ...variable, shift: saturdays('10:00-19:00'), work: saturdays(['10:00', '19:00']) }).payroll('2026-11').slip;
  assert.deepEqual([month.overtimeMinutes, month.extraMinutes, month.overtimeInPlanMinutes], [686, 0, 0]);
  assert.equal(month.overtimePay, 21438); // 686 分 × 25 円 × 1.25 = 21,437.5
  // 休みの土曜に出勤して 48 時間: 週 44 時間を超えた 4 時間が残業
  const week = november({ ...variable, work: { 7: ['10:00', '19:00'] } }).payroll('2026-11').slip;
  assert.deepEqual([week.extraMinutes, week.overtimeMinutes, week.grossPay], [240, 240, 273500]);
  // 最後の週は 11/29（日）・30（月）の 2 日だけ: 枠は 44 時間 × 2 ÷ 7 = 754 分
  const last = november({ ...variable, work: { 29: ['10:00', '19:00'] } }).payroll('2026-11').slip;
  assert.deepEqual([last.extraMinutes, last.overtimeMinutes, last.overtimeInPlanMinutes], [480, 206, 206]);

  const shop = createShop({ now: '2027-01-10 12:00', ...variable });
  shop.shift('2026-11', { '試験 一郎': { 30: '10:00-19:00' } });
  shop.shift('2026-12', { '試験 一郎': weekdays('2026-12', '10:00-19:00') });
  shop.work('2026-11', ICHIRO, { 29: ['10:00', '19:00'], 30: ['10:00', '19:00'] });
  shop.work('2026-12', ICHIRO, weekdays('2026-12', ['10:00', '19:00']));
  assert.equal(shop.payroll('2026-12').slip.overtimeMinutes, 0); // 12/1〜5 は 4 日 × 8 時間のシフトどおり
});

test('変形労働時間制: 週 44 時間より長く決めた週は、決めた時間を超えた分だけが残業。端数の週の枠は 1 分未満を切り捨てる', () => {
  // 11/9〜13 は 1 日 10 時間・週 50 時間のシフト。休みの 14 日（土）に 2 時間出ると、週 52 時間
  const long = Object.fromEntries([9, 10, 11, 12, 13].map(d => [d, '10:00-21:00']));
  const slipOf = work => november({
    settings: { variableHours: true }, shift: long, work: { ...Object.fromEntries(Object.keys(long).map(d => [d, ['10:00', '21:00']])), ...work },
  }).payroll('2026-11').slip;
  assert.deepEqual([slipOf({}).overtimeMinutes, slipOf({}).grossPay], [0, 260000]);
  const extra = slipOf({ 14: ['10:00', '12:00'] });
  assert.deepEqual([extra.overtimeMinutes, extra.overtimeInPlanMinutes, extra.extraMinutes, extra.overtimePay], [120, 0, 0, 3750]);

  // 2026-12 の最初の週は、1 日（火）〜5 日（土）の 5 日: 枠は 44 時間 × 5 ÷ 7 = 1,885.7 分。1〜3 日の 1,440 分と 4 日の 451 分で 1,891 分
  const shop = createShop({ now: '2027-01-10 12:00', settings: { variableHours: true } });
  shop.shift('2026-12', { '試験 一郎': { 1: '10:00-19:00', 2: '10:00-19:00', 3: '10:00-19:00' } });
  shop.work('2026-12', ICHIRO, { 1: ['10:00', '19:00'], 2: ['10:00', '19:00'], 3: ['10:00', '19:00'], 4: ['10:00', '17:31', 0, '', true] });
  const { overtimeMinutes, extraMinutes } = shop.payroll('2026-12').slip;
  assert.deepEqual([overtimeMinutes, extraMinutes], [6, 445]);
});

test('法定休日労働の日の早退は、基本給から引かない（働いた分だけを 135% で払う）', () => {
  const week = Object.fromEntries([8, 9, 10, 11, 12, 13, 14].map(d => [d, d])); // 日曜〜土曜。1 日 5 時間のシフト
  const { slip } = november({
    shift: Object.fromEntries(Object.keys(week).map(d => [d, '10:00-15:00'])),
    work: { ...Object.fromEntries(Object.keys(week).map(d => [d, ['10:00', '15:00']])), 14: ['10:00', '14:00'] },
    applications: [['early_leave', 'approved', { reasonType: 'personal', actualStart: '10:00', actualEnd: '14:00' }, 14]],
  }).payroll('2026-11');
  assert.deepEqual([slip.legalHolidayMinutes, slip.holidayPay], [240, 8100]); // 4 時間 × 1,500 × 1.35
  assert.deepEqual([slip.lateEarlyMinutes, slip.lateEarlyDeduction, slip.grossPay], [0, 0, 268100]);
});

test('月の合計で残業を判定するのは、変形労働時間制のときだけ', () => {
  // 週 44 時間ちょうど（日〜木 8 時間・金 4 時間）× 4 週 ＋ 29・30 日 = 192 時間。30 日の月の総枠は 188.6 時間
  const shift = {};
  const work = {};
  for (let d = 1; d <= 30; d++) {
    const w = (d - 1) % 7; // 11/1 は日曜
    if (w <= 4) { shift[d] = '10:00-19:00'; work[d] = ['10:00', '19:00']; }
    if (w === 5) { shift[d] = '10:00-14:00'; work[d] = ['10:00', '14:00', 0]; }
  }
  const normal = november({ shift, work }).payroll('2026-11').slip;
  assert.deepEqual([normal.workMinutes, normal.overtimeMinutes, normal.grossPay], [11520, 0, 260000]);
  const variable = november({ shift, work, settings: { variableHours: true } }).payroll('2026-11').slip;
  assert.equal(variable.overtimeMinutes, 11520 - 11314);

  // 31 日の月: 月〜土 27 日 × 8 時間のシフトどおりでも、総枠 44 時間 × 31 ÷ 7 = 11,691 分を超えた分は残業
  const december = createShop({ now: '2027-01-10 12:00', settings: { variableHours: true } });
  const plan = Object.fromEntries(Array.from({ length: 31 }, (_, i) => i + 1).filter(d => (d + 1) % 7 !== 0).map(d => [d, '10:00-19:00'])); // 12/6 が日曜
  december.shift('2026-12', { '試験 一郎': plan });
  december.work('2026-12', ICHIRO, Object.fromEntries(Object.keys(plan).map(d => [d, ['10:00', '19:00']])));
  assert.equal(december.payroll('2026-12').slip.overtimeMinutes, 27 * 480 - 11691);
});

test('深夜は、早朝（5 時まで）の出勤にも付ける。翌 5 時の退勤まで計算できる', () => {
  const slipOf = (shift, work) => november({ shift: { 4: shift }, work: { 4: work } }).payroll('2026-11').slip;
  const early = slipOf('04:00-13:00', ['04:00', '13:00']);
  assert.equal(early.nightMinutes, 60);
  assert.equal(early.nightPay, 375); // 1 時間 × 1,500 × 0.25
  assert.equal(slipOf('00:00-09:00', ['00:00', '09:00']).nightMinutes, 300); // 0 時〜5 時
  const late = slipOf('20:00-05:00', ['20:00', '05:00']);
  assert.equal(late.nightMinutes, 420); // 22 時〜翌 5 時
  assert.equal(late.nightPay, 2625);
  assert.equal(late.grossPay, 262625);
});

test('歩合の割増は、月 60 時間を超えた残業・法定休日・深夜にも付ける', () => {
  const premium = options => {
    const shop = november(options);
    shop.tax('2026-11', ICHIRO, 5000, 10000, { incentives: [{ name: '店販', amount: 100000 }] });
    return shop.payroll('2026-11').slip.incentivePremium;
  };
  // 残業 63 時間（うち 3 時間が 60 時間超）・総労働 231 時間: 100,000 ÷ 231 × (63 × 0.25 ＋ 3 × 0.25) = 7,142.86
  assert.equal(premium({ work: weekdays('2026-11', ['10:00', '22:00']) }), 7143);
  // 残業 4 時間・法定休日 8 時間・総労働 184 時間: 100,000 ÷ 184 × (4 × 0.25 ＋ 8 × 0.35) = 2,065.22
  assert.equal(premium({ work: { 1: ['10:00', '19:00'], 7: ['10:00', '19:00'] } }), 2065);
  // 深夜 5 時間・総労働 168 時間: 100,000 ÷ 168 × 5 × 0.25 = 744.05
  assert.equal(premium({ shift: { 4: '18:00-03:00' }, work: { 4: ['18:00', '03:00'] } }), 744);
});

test('時刻がなく実労働分だけが入った行も、働いた時間に数える', () => {
  const shop = november();
  shop.gas.evaluate(`(function () {
    const sheet = getAttendanceSheet(2026, 11);
    sheet.appendRow(toTableRow_({ headers: getHeaderRow_(sheet) }, { date: '2026-11-07', staff_id: '${ICHIRO}', work_minutes: 240 }));
  })()`);
  const result = shop.payroll('2026-11');
  assert.equal(result.slip.extraMinutes, 240);
  assert.equal(result.slip.grossPay, 266000); // 4 時間 × 1,500
  hasMessage(result, '出勤・退勤の時刻がなく、実労働分だけが入っています（勤怠シートの行を確認してください）: 11/7（240分）', 'warning');
});

test('会社都合の遅刻と個人都合の早退が重なった日は、会社都合の分を除いて控除する', () => {
  const details = reasonType => ({ reasonType, actualStart: '11:00', actualEnd: '18:00' });
  const result = november({
    work: { 4: ['11:00', '18:00', 45] }, // 実働 6 時間 15 分 = 105 分の不足
    applications: [['late_arrival', 'approved', details('company')], ['early_leave', 'approved', details('personal')]],
  }).payroll('2026-11');
  assert.deepEqual(result.issues, []);
  assert.equal(result.slip.lateEarlyMinutes, 45); // 105 − 遅刻 60（会社都合）
  assert.equal(result.slip.lateEarlyDeduction, 1125);
  assert.deepEqual(result.days, [{ date: '2026-11-04', note: '遅刻60分（会社都合）・早退60分（個人都合）・控除45分' }]);
});

test('会社都合の遅刻は、10 分以内でも、同じ日の個人都合の早退の控除に混ぜない', () => {
  // 18:30 に早退した日は、拘束が 8 時間 45 分より短いので休憩が 45 分になる。
  // 働かなかった時間は「遅刻 ＋ 早退 30 分 − 休憩の差 15 分」で、そこから会社都合の遅刻を除いた 15 分だけを引く
  const month = (start, reasonType) => november({
    work: { 4: [start, '18:30'] },
    applications: [
      ['late_arrival', 'approved', { reasonType, actualStart: start }],
      ['early_leave', 'approved', { reasonType: 'personal', actualEnd: '18:30' }],
    ],
  }).payroll('2026-11').slip;
  const amounts = slip => [slip.lateEarlyMinutes, slip.grossPay];
  assert.deepEqual(amounts(month('10:08', 'company')), [15, 259625]);
  assert.deepEqual(amounts(month('10:11', 'company')), [15, 259625]);
  assert.deepEqual(amounts(month('10:11', 'personal')), [26, 259350]);
});

test('早く来た日に残っている遅刻の申請では、引きも足しもしない', () => {
  const details = { reasonType: 'personal', actualStart: '09:30', actualEnd: '18:30' };
  const { slip } = november({ work: { 4: ['09:30', '18:30'] }, applications: [['late_arrival', 'approved', details]] }).payroll('2026-11');
  assert.deepEqual([slip.workMinutes, slip.lateEarlyDeduction, slip.grossPay], [21 * 480, 0, 260000]);
});

test('欠勤の控除は、その日のシフトの時間。シフトが仮なら 1 日の所定労働時間', () => {
  const slipOf = cell => november({ shift: { 4: cell }, work: { 4: null }, applications: [['absence', 'approved']] }).payroll('2026-11').slip;
  assert.equal(slipOf('10:00-16:45').absenceDeduction, 9000); // 6 時間 × 1,500
  assert.equal(slipOf('10:00-19:00(仮)').absenceDeduction, 12000); // 8 時間 × 1,500
});

test('欠勤と遅刻の控除は、合わせても基本給まで。所定が 7 時間なら、シフトが読めない日の欠勤は 7 時間分', () => {
  // 2026 年 12 月は平日が 23 日。22 日欠勤 = 264,000 円
  const shop = createShop({ now: '2027-01-10 12:00' });
  shop.shift('2026-12', { '試験 一郎': weekdays('2026-12', '10:00-19:00') });
  Object.keys(weekdays('2026-12', '')).slice(1).forEach(d => shop.application(ICHIRO, `2026-12-${d.padStart(2, '0')}`, 'absence', 'approved'));
  shop.work('2026-12', ICHIRO, { 1: ['10:30', '19:00'] });
  shop.application(ICHIRO, '2026-12-01', 'late_arrival', 'approved', { reasonType: 'personal', actualStart: '10:30', actualEnd: '19:00' });
  const { slip } = shop.payroll('2026-12');
  assert.deepEqual([slip.absenceDeduction, slip.lateEarlyDeduction, slip.grossPay], [260000, 0, 0]);

  const short = november({ settings: { dailyMinutes: 420 }, shift: { 4: '未定' }, work: { 4: null }, applications: [['absence', 'approved']] });
  assert.equal(short.payroll('2026-11').slip.absenceDeduction, 12000); // 260,000 × 12 ÷ 260 日
});

test('1 か月すべて有給の人も計算できて、確定できる（確定した後に入社日を直しても、一覧から消えない）', () => {
  const off = weekdays('2026-11', null);
  const shop = november({ shift: weekdays('2026-11', '有給'), work: off });
  Object.keys(off).forEach(d => shop.paidLeave(ICHIRO, `2026-11-${d.padStart(2, '0')}`));
  shop.tax('2026-11', ICHIRO, 5000, 10000, { incentives: [{ name: '店販', amount: 10000 }] });
  const { slip, issues } = shop.payroll('2026-11');
  assert.deepEqual(messages({ issues }, 'error'), []);
  assert.deepEqual([slip.workDays, slip.paidLeaveDays, slip.incentivePremium, slip.grossPay], [0, 21, 0, 270000]);
  assert.equal(shop.finalize('2026-11').success, true);
  shop.setStaff(ICHIRO, { hire_date: '2026-12-01' });
  assert.equal(shop.admin('payroll/month', { year: 2026, month: 11 }).data.items.length, 1);
});

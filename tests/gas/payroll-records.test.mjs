// 給与計算の登録・確定のテスト（税額・歩合・給与条件の履歴・決まり・保険料率・確定と取り消し・対象者）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createShop, normalNovember, november, weekdays, messages, hasMessage, ICHIRO, HANAKO, TABLES } from './shop.mjs';
import { failEverywhere } from './faults.mjs';

test('勤怠や登録に誤りがある月は、理由を出して確定できない', () => {
  const none = Object.fromEntries(Object.keys(weekdays('2026-11', 1)).map(d => [d, null]));
  const refused = (expected, options, change = () => {}) => {
    const shop = november(options);
    change(shop);
    const result = shop.payroll('2026-11');
    assert.ok(messages(result, 'error').some(m => m.includes(expected)), `「${expected}」がありません: ${messages(result).join(' / ')}`);
    assert.equal(shop.finalize('2026-11', ICHIRO, result.slip.netPay ?? 0).success, false);
  };
  refused('入社日より前、または退職日より後に出勤の記録があります', {}, shop => shop.setStaff(ICHIRO, { hire_date: '2026-11-04' }));
  refused('入社日より前、または退職日より後に出勤の記録があります: 11/2', { work: { 2: ['', ''], 3: null } }, shop => { // 時刻がなく、実労働分だけの行
    shop.setCell('勤怠_202611', 1, '実労働分', 60);
    shop.setStaff(ICHIRO, { hire_date: '2026-11-04' });
  });
  refused('同じ日の勤怠が 2 行以上あります: 11/4', {}, shop => shop.work('2026-11', ICHIRO, { 4: ['10:00', '19:00'] }));
  refused('退勤が出勤より前の時刻です: 11/4', { work: { 4: ['10:00', '05:01'] } });
  refused('勤務時間を計算できません: 11/4', { work: { 4: ['10:00', '11:00', 60, '', true] } });
  refused('勤務時間を計算できません: 11/4', { work: { 4: ['10:00', '10:00'] } });
  refused('時刻を読み取れません: 11/2', {}, shop => shop.setCell('勤怠_202611', 1, '出勤', '10時'));
  refused('時刻を読み取れません: 11/2', {}, shop => shop.setCell('勤怠_202611', 1, '退勤', '19時'));
  // 手動の休憩のセルに「1:00」と書くと、スプレッドシートは分数ではなく時刻とみなす
  refused('休憩の分数を読み取れません: 11/2', { work: { 2: ['10:00', '19:00', 60, '', true] } }, shop => shop.gas.evaluate(`(function () {
    const sheet = getAttendanceSheet(2026, 11);
    sheet.getRange(2, findHeaderIndex_(getHeaderRow_(sheet), 'break_minutes') + 1).setValue(new Date(1899, 11, 30, 1, 0));
  })()`));
  refused('出勤か退勤の時刻が入っていません: 11/2', {}, shop => shop.setCell('勤怠_202611', 1, '退勤', ''));
  refused('有給の日に出勤の記録があります: 11/4', {}, shop => shop.paidLeave(ICHIRO, '2026-11-04'));
  refused('承認待ちの申請があります: 11/4', { work: { 4: null } }, shop => shop.paidLeave(ICHIRO, '2026-11-04', 'pending'));
  refused('欠勤の日に、出勤の記録があります: 11/4', { applications: [['absence', 'approved']] });
  refused('シフト表は有給ですが、有給が登録されていません: 11/4', { shift: { 4: '有給' }, work: { 4: null } });
  refused('出勤も有給も 1 日もありません', { shift: Object.fromEntries(Object.keys(none).map(d => [d, '休'])), work: none });
  refused('入社日が登録されていません', {}, shop => shop.setStaff(ICHIRO, { hire_date: '' }));
  refused('生年月日が登録されていない', {}, shop => shop.setStaff(ICHIRO, { birth_date: '' }));
  refused('70 歳以上', {}, shop => shop.setStaff(ICHIRO, { birth_date: '1956-12-01' })); // 11/30 に 70 歳
  refused('同じ月に入社・退職した人', { work: { 2: null, 3: null, 30: null } },
    shop => shop.setStaff(ICHIRO, { hire_date: '2026-11-04', retire_date: '2026-11-29', status: 'inactive' }));
  refused('差引支給額がマイナスです', { tax: [230000, 10000] });
});

test('確認が必要なことは、確定を止めないものも画面に出す', () => {
  const warned = (expected, options, change = () => {}) => {
    const shop = november(options);
    change(shop);
    const result = shop.payroll('2026-11');
    const all = [...result.monthIssues, ...result.issues].filter(x => x.level === 'warning').map(x => x.message);
    assert.ok(all.some(m => m.includes(expected)), `「${expected}」がありません: ${all.join(' / ')}`);
  };
  const submissions = (shop, status) => shop.gas.setSheet('月次提出', [shop.gas.values('月次提出')[0], ...(status ? [[ICHIRO, '', '2026-11', status, '', '', '', '', '']] : [])]);
  warned('出勤簿が提出されていません', {}, shop => submissions(shop));
  warned('出勤簿が提出されていません', {}, shop => submissions(shop, '下書き'));
  warned('シフト表の名前が、スタッフの氏名と一致しません: 試験 二郎', {},
    shop => shop.shift('2026-11', { '試験 一郎': weekdays('2026-11', '10:00-19:00'), '試験 二郎': {} }));
  warned('シフト表が空欄か仮のまま、または書き方を読み取れません（欠勤かどうかを確認できません）: 11/4', { shift: { 4: '10:00-19:00(仮)' }, work: { 4: null } });
  warned('シフト表では有給にも出勤の日にもなっていません（もともと休みの日には、有給は使えません）: 11/7（休）', {}, shop => shop.paidLeave(ICHIRO, '2026-11-07'));
  warned('承認した申請の時刻と、勤怠の時刻が違います: 11/4（申請 10:00〜20:00・勤怠 10:00〜21:00）', {
    work: { 4: ['10:00', '21:00'] }, applications: [['overtime', 'approved', { actualStart: '10:00', actualEnd: '20:00' }]],
  });
  warned('休憩が法律の時間（6 時間を超えたら 45 分、8 時間を超えたら 60 分）より短い日があります: 11/4（44分）', { work: { 4: ['10:00', '19:00', 44, '', true] } });
  warned('深夜（22 時〜翌 5 時）の勤務があります', { shift: { 4: '14:00-23:00' }, work: { 4: ['14:00', '23:00'] } });
  warned('欠勤 1 日分を基本給から引いています', { work: { 4: null }, applications: [['absence', 'approved']] });
});

test('注意と誤りが両方ある月は、両方を出して確定できない', () => {
  const shop = november({ work: { 3: ['10:00', '20:00'], 4: ['10:00', '05:01'] } });
  const result = shop.payroll('2026-11');
  assert.deepEqual(result.issues.map(x => [x.level, x.message]), [
    ['warning', '残業・シフト外勤務の申請が承認されていません（働いた時間なので、手当は計算に入れています）: 11/3（60分）'],
    ['error', '退勤が出勤より前の時刻です: 11/4'],
  ]);
  assert.match(shop.finalize('2026-11').error, /退勤が出勤より前/);
});

test('休憩が短いお知らせは、実働 6 時間超・8 時間超で出す。予定より短いお知らせは 10 分を超えたら出す', () => {
  const found = (work, text) => messages(november({ work: { 4: work } }).payroll('2026-11')).filter(m => m.startsWith(text)).map(m => m.split(': ')[1]);
  const rest = work => found(work, '休憩が法律の時間');
  const manual = (start, end, minutes) => rest([start, end, minutes, '', true]);
  assert.deepEqual([manual('10:00', '16:00', 0), manual('10:00', '16:45', 44)], [[], ['11/4（44分）']]);
  assert.deepEqual([manual('10:00', '18:45', 45), manual('10:00', '18:46', 45), manual('10:00', '20:00', 60)], [[], ['11/4（45分）'], []]);
  const short = work => found(work, '予定より短い勤務があります');
  assert.deepEqual([short(['10:10', '19:00', 60, '', true]), short(['10:11', '19:00', 60, '', true])], [[], ['11/4（11分）']]);
});

test('承認した申請と出勤の時刻だけが違うときも知らせる', () => {
  const details = { reasonType: 'personal', actualStart: '10:20', actualEnd: '19:00' };
  hasMessage(november({ work: { 4: ['10:40', '19:00'] }, applications: [['late_arrival', 'approved', details]] }).payroll('2026-11'),
    '承認した申請の時刻と、勤怠の時刻が違います: 11/4（申請 10:20〜19:00・勤怠 10:40〜19:00）');
});

test('月給が 0 円・円未満なら確定できない', () => {
  for (const [monthly_salary, message] of [['', '月給が登録されていません'], [0, '月給が登録されていません'], [260000.5, '月給が、円単位の数字ではありません']]) {
    const shop = november();
    shop.setStaff(ICHIRO, { monthly_salary });
    const result = shop.payroll('2026-11');
    hasMessage(result, message);
    assert.equal(shop.finalize('2026-11', ICHIRO, result.slip.netPay ?? 0).success, false);
  }
});

test('対象者: 月末の日に入社した人・1 日に退職した人も、その月の対象になる', () => {
  const shop = november();
  const ids = () => shop.admin('payroll/month', { year: 2026, month: 11 }).data.items.map(x => x.slip.staffId);
  shop.setStaff(ICHIRO, { hire_date: '2026-11-30' });
  assert.deepEqual(ids(), [ICHIRO]);
  shop.setStaff(ICHIRO, { hire_date: '2026-01-05', retire_date: '2026-11-01', status: 'inactive' });
  assert.deepEqual(ids(), [ICHIRO]);
});

test('対象者: 有給だけで退職した人・退職日のない退職者も、その月の給与計算から消えない。支払日は翌月 25 日', () => {
  const shop = november();
  shop.addStaff({ staff_id: HANAKO, name: '見本 花子', email: 'hanako@example.com', hire_date: '2026-01-05', monthly_salary: 200000 });
  const month = ym => {
    const { items, payDate } = shop.admin('payroll/month', { year: Number(ym.slice(0, 4)), month: Number(ym.slice(5)) }).data;
    return [...items.map(x => x.slip.staffId), payDate];
  };
  shop.setStaff(HANAKO, { status: 'inactive', retire_date: '2026-12-15' }); // 12 月は出勤なし
  assert.deepEqual([month('2026-11'), month('2026-12'), month('2027-01')],
    [[ICHIRO, HANAKO, '2026-12-25'], [ICHIRO, HANAKO, '2027-01-25'], [ICHIRO, '2027-02-25']]);
  assert.ok(!messages(shop.payroll('2026-12', HANAKO)).some(m => m.includes('退職日が登録されていません')));
  shop.work('2026-12', ICHIRO, { 1: ['10:00', '19:00'] });
  shop.setStaff(ICHIRO, { status: 'inactive' }); // 退職日の入れ忘れ: 出勤した月には出す
  hasMessage(shop.payroll('2026-12'), '退職日が登録されていません');
  assert.deepEqual([month('2026-11')[0], month('2026-12')[0], month('2027-01').length], [ICHIRO, ICHIRO, 1]);
  // 確定した後に入社日を直しても、確定した月からは消えない
  shop.setStaff(ICHIRO, { status: 'active' });
  assert.equal(shop.finalize('2026-11').success, true);
  shop.setStaff(ICHIRO, { hire_date: '2026-12-01' });
  assert.equal(month('2026-11')[0], ICHIRO);
});

test('税額・歩合: 空欄・null・小数は 0 円とみなさずに断り、何も書かない。1 円単位でそのまま使う', () => {
  const shop = november({ tax: null });
  const save = more => shop.admin('payroll/inputs', { year: 2026, month: 11, staffId: ICHIRO, before: shop.payroll('2026-11').inputs, ...more });
  const tax = { incomeTax: 5131, residentTax: 10301, yearEndAdjustment: -3001 };
  for (const bad of [{ incomeTax: null }, { incomeTax: '' }, { residentTax: null }, { residentTax: undefined }, { yearEndAdjustment: null }, { incomeTax: 5130.5 }, { incomeTax: -1 }]) {
    assert.match(save({ ...tax, ...bad }).error, /1 円単位の数字/, JSON.stringify(bad));
  }
  for (const amount of [null, '', 100.5, undefined]) assert.match(save({ incentives: [{ name: '店販', amount }] }).error, /1 円単位の数字/);
  hasMessage(shop.payroll('2026-11'), '所得税・住民税が入力されていません');
  assert.equal(save(tax).success, true);
  const { slip } = shop.payroll('2026-11');
  assert.deepEqual([slip.incomeTax, slip.residentTax, slip.yearEndAdjustment], [5131, 10301, -3001]);
});

test('歩合を保存しても、すべて消して保存しても、変わるのはその人の歩合だけ', () => {
  const shop = november();
  shop.addStaff({ staff_id: HANAKO, name: '見本 花子', email: 'hanako@example.com', hire_date: '2026-01-05', monthly_salary: 208000 });
  const save = (id, incentives) => shop.admin('payroll/inputs', {
    year: 2026, month: 11, staffId: id, before: shop.payroll('2026-11', id).inputs, incentives,
  });
  const incentives = () => [ICHIRO, HANAKO].map(id => shop.payroll('2026-11', id).slip.incentive);
  save(ICHIRO, [{ name: '店販', amount: 20000 }, { name: '指名', amount: 5000 }]);
  save(HANAKO, [{ name: '店販', amount: 8000 }]);
  assert.deepEqual(incentives(), [25000, 8000]);
  assert.equal(save(ICHIRO, []).success, true);
  assert.deepEqual(incentives(), [0, 8000]);
  assert.equal(shop.payroll('2026-11').slip.grossPay, 260000);
});

test('ほかの人の勤怠・シフト・申請・有給・歩合・税額・給与条件の履歴は、給与に混ざらない', () => {
  const shop = createShop();
  shop.addStaff({ staff_id: HANAKO, name: '見本 花子', email: 'hanako@example.com', hire_date: '2026-01-05', monthly_salary: 208000 });
  normalNovember(shop);
  const before = shop.payroll('2026-11');
  assert.deepEqual([before.slip.grossPay, before.slip.netPay, before.issues], [260000, 206806, []]);
  shop.shift('2026-11', { '試験 一郎': weekdays('2026-11', '10:00-19:00'), '見本 花子': { ...weekdays('2026-11', '12:00-17:00'), 5: '欠勤' } });
  shop.work('2026-11', HANAKO, { 4: ['12:00', '22:30'], 6: ['13:00', '17:00'], 8: ['10:00', '19:00'] });
  shop.application(HANAKO, '2026-11-06', 'late_arrival', 'approved', { reasonType: 'personal', actualStart: '13:00', actualEnd: '17:00' });
  shop.paidLeave(HANAKO, '2026-11-10');
  shop.tax('2026-11', HANAKO, 3000, 7000, { incentives: [{ name: '店販', amount: 10000 }] });
  shop.addRow(TABLES.payHistory, { staff_id: HANAKO, name: '見本 花子', until_month: '2026-12', monthly_salary: 200000, transportation: 9000, standard_monthly: 200000, employment_enrollment: '' });
  const { slip, issues } = shop.payroll('2026-11');
  assert.deepEqual(issues, []);
  for (const key of Object.keys(before.slip)) assert.deepEqual(slip[key], before.slip[key], key);
});

test('給与条件の履歴を書いた後に保存に失敗して元に戻すとき、ほかの人の同じ月の履歴は消さない', () => {
  const shop = createShop();
  shop.addStaff({ staff_id: HANAKO, name: '見本 花子', email: 'hanako@example.com', hire_date: '2026-01-05', monthly_salary: 208000 });
  const raise = (staffId, monthlySalary) => shop.admin('staff/update', { staffId, monthlySalary, payFromMonth: '2026-12' });
  assert.equal(raise(HANAKO, 210000).success, true);
  shop.gas.evaluate(`var __cells = accountCells_; accountCells_ = function () { throw new Error('書けません'); };`);
  assert.equal(raise(ICHIRO, 270000).success, false);
  const rows = () => shop.gas.rows('給与条件の履歴').map(r => [r['スタッフID'], r['この月分まで'].slice(0, 7), r['月給']]);
  assert.deepEqual(rows(), [[HANAKO, '2026-11', 208000]]);
  shop.gas.evaluate('accountCells_ = __cells');
  assert.equal(raise(ICHIRO, 270000).success, true);
  assert.deepEqual(rows(), [[HANAKO, '2026-11', 208000], [ICHIRO, '2026-11', 260000]]);
});

/** 11 月〜翌年 3 月の各月に使われる [月給, 交通費, 標準報酬月額, 雇用保険]。 */
function termsByMonth(shop) {
  return Object.fromEntries(['2026-10', '2026-11', '2026-12', '2027-01', '2027-02'].map(ym => {
    const t = JSON.parse(shop.gas.evaluate(`JSON.stringify(payTermsFor_(readSheetRows_(SHEETS.PAY_HISTORY),
      readSheetRows_(SHEETS.STAFF_MASTER)[0], '${ym}'))`));
    return [ym, [t.monthlySalary, t.transportation, t.standardMonthly, t.employmentEnrollment]];
  }));
}

test('先の月からの昇給を登録した後に、別の項目をその前の月から変えても、昇給の始まりは早まらない', () => {
  const shop = createShop();
  const update = values => shop.admin('staff/update', { staffId: ICHIRO, ...values });
  assert.equal(update({ monthlySalary: 280000, payFromMonth: '2027-01' }).success, true);
  assert.equal(update({ transportation: 10000, payFromMonth: '2026-12' }).success, true);
  assert.deepEqual(termsByMonth(shop), {
    '2026-10': [260000, 0, 260000, ''], '2026-11': [260000, 0, 260000, ''],
    '2026-12': [260000, 10000, 260000, ''], '2027-01': [280000, 10000, 260000, ''], '2027-02': [280000, 10000, 260000, ''],
  });
  // 同じ項目を前の月から変えたら、その後の月もすべて新しい額になる
  assert.equal(update({ monthlySalary: 300000, payFromMonth: '2026-11' }).success, true);
  assert.deepEqual(termsByMonth(shop), {
    '2026-10': [260000, 0, 260000, ''], '2026-11': [300000, 0, 260000, ''],
    '2026-12': [300000, 10000, 260000, ''], '2027-01': [300000, 10000, 260000, ''], '2027-02': [300000, 10000, 260000, ''],
  });
});

test('同じ月から 2 回変えても（打ち間違いの直しなど）、前の月は、はじめの内容のまま計算する', () => {
  const shop = createShop();
  const update = values => assert.equal(shop.admin('staff/update', { staffId: ICHIRO, ...values, payFromMonth: '2026-12' }).success, true);
  update({ monthlySalary: 720000 }); // 270,000 の打ち間違い
  update({ monthlySalary: 270000 });
  update({ transportation: 5000, standardMonthly: 280000 });
  const before = [260000, 0, 260000, ''];
  const after = [270000, 5000, 280000, ''];
  assert.deepEqual(Object.values(termsByMonth(shop)), [before, before, after, after, after]);
  assert.equal(shop.gas.rows('給与条件の履歴').length, 1);
});

test('雇用保険の加入も、何月分から変えるかを聞いて、前の月は変える前のまま計算する', () => {
  const shop = november();
  const update = values => shop.admin('staff/update', { staffId: ICHIRO, ...values });
  assert.match(update({ employmentEnrollment: '未加入' }).error, /何月分/);
  assert.equal(update({ employmentEnrollment: '未加入', payFromMonth: '2026-12' }).success, true);
  assert.equal(shop.payroll('2026-11').slip.employmentInsurance, 1300);
  assert.equal(termsByMonth(shop)['2026-12'][3], '未加入');
  assert.equal(shop.admin('staff/detail', {}, { staffId: ICHIRO }).data.payHistory[0].employmentEnrollment, '');
});

test('社会保険と雇用保険に途中の月から加入しても、その前の月は未加入のまま計算する', () => {
  const shop = november();
  shop.setStaff(ICHIRO, { standard_monthly: '未加入', employment_enrollment: '未加入' });
  assert.equal(shop.admin('staff/update', { staffId: ICHIRO, standardMonthly: 260000, employmentEnrollment: '', payFromMonth: '2026-12' }).success, true);
  const terms = termsByMonth(shop);
  assert.deepEqual([terms['2026-11'], terms['2026-12']], [[260000, 0, '未加入', '未加入'], [260000, 0, 260000, '']]);
  assert.equal(shop.payroll('2026-11').slip.netPay, 245000); // 引くのは税額の 15,000 円だけ
});

test('読み取れない交通費を直したら、前の月の計算にも直した額を使う（0 円だったことにしない）', () => {
  for (const first of [{ transportation: 8000 }, { monthlySalary: 280000, transportation: 8000 }]) {
    const shop = november({ tax: null });
    shop.setStaff(ICHIRO, { transportation: '8,000円' });
    hasMessage(shop.payroll('2026-11'), '交通費が、円単位の数字ではありません', 'error');
    assert.equal(shop.admin('staff/update', { staffId: ICHIRO, ...first, payFromMonth: '2026-12' }).success, true);
    const { slip } = shop.payroll('2026-11');
    assert.deepEqual([slip.baseSalary, slip.transportation], [260000, 8000]);
    shop.tax('2026-11', ICHIRO, 5000, 10000);
    assert.equal(shop.payroll('2026-11').slip.netPay, 214766); // 268,000 − 健保など 36,894 − 雇用 1,340 − 税 15,000
  }
});

test('給与条件の履歴に、読み取れない月や金額があれば確定できない', () => {
  for (const wrong of [{ until_month: '11月まで', monthly_salary: 250000 }, { until_month: '2026-11', monthly_salary: '25万円' }]) {
    const shop = november();
    shop.addRow(TABLES.payHistory, { staff_id: ICHIRO, transportation: 0, ...wrong });
    hasMessage(shop.payroll('2026-11'), '「給与条件の履歴」シートに、月か金額を読み取れない行があります', 'error');
  }
  // ほかの人の行の誤りや、手で書いた行の空欄では止めない
  const shop = november();
  shop.addRow(TABLES.payHistory, { staff_id: HANAKO, until_month: '11月まで', monthly_salary: '25万円' });
  shop.addRow(TABLES.payHistory, { staff_id: ICHIRO, until_month: '2026-11', monthly_salary: 250000 });
  const { issues, slip } = shop.payroll('2026-11');
  assert.deepEqual(messages({ issues }, 'error'), []);
  assert.deepEqual([slip.baseSalary, slip.transportation], [250000, 0]);
});

test('給与条件の履歴に、スタッフマスターにないスタッフIDの行があれば確定できない（変える前の月給に、今の月給を使わない）', () => {
  for (const staffId of ['s100001', 'S100001 ', '']) {
    const shop = november();
    shop.addRow(TABLES.payHistory, { staff_id: staffId, name: '試験 一郎', until_month: '2026-11', monthly_salary: 250000 });
    const { monthIssues } = shop.payroll('2026-11');
    hasMessage({ issues: monthIssues }, '「給与条件の履歴」に、スタッフマスターにないスタッフIDの行があります', 'error');
    assert.equal(shop.finalize('2026-11').success, false);
  }
});

test('月給・交通費・標準報酬月額を何度変えても、それぞれの月の額で計算する', () => {
  const shop = createShop();
  shop.addStaff({
    staff_id: HANAKO, name: '見本 花子', email: 'hanako@example.com', hire_date: '2026-01-05',
    monthly_salary: 208000, transportation: 3000, standard_monthly: 200000,
  });
  shop.setStaff(ICHIRO, { transportation: 5000 });
  const update = (staffId, values) => assert.equal(shop.admin('staff/update', { staffId, ...values }).success, true);
  const terms = (id, ym) => JSON.parse(shop.gas.evaluate(`JSON.stringify(payTermsFor_(readSheetRows_(SHEETS.PAY_HISTORY),
    readSheetRows_(SHEETS.STAFF_MASTER).find(function (s) { return s.staff_id === '${id}'; }), '${ym}'))`));
  const months = ['2026-10', '2026-11', '2026-12', '2027-01', '2027-02'];
  update(HANAKO, { monthlySalary: 215000, payFromMonth: '2026-12' });
  update(ICHIRO, { monthlySalary: 270000, transportation: 8000, payFromMonth: '2026-12' });
  update(ICHIRO, { monthlySalary: 280000, standardMonthly: 280000, payFromMonth: '2027-02' });
  assert.deepEqual(months.map(ym => terms(ICHIRO, ym).monthlySalary), [260000, 260000, 270000, 270000, 280000]);
  assert.deepEqual(months.map(ym => terms(ICHIRO, ym).transportation), [5000, 5000, 8000, 8000, 8000]);
  assert.deepEqual(months.map(ym => terms(ICHIRO, ym).standardMonthly), [260000, 260000, 260000, 260000, 280000]);
  assert.deepEqual(months.map(ym => terms(HANAKO, ym).monthlySalary), [208000, 208000, 215000, 215000, 215000]);
  // 前にさかのぼって変え直すと、その月から後はすべて新しい額になる
  update(ICHIRO, { monthlySalary: 290000, payFromMonth: '2026-11' });
  assert.deepEqual(months.map(ym => terms(ICHIRO, ym).monthlySalary), [260000, 290000, 290000, 290000, 290000]);
  assert.deepEqual(months.map(ym => terms(HANAKO, ym).monthlySalary), [208000, 208000, 215000, 215000, 215000]);
});

test('交通費だけ・標準報酬月額だけを変えたときも、前の月は変える前の額で計算する', () => {
  const shop = november();
  shop.setStaff(ICHIRO, { transportation: 5000 });
  const update = values => assert.equal(shop.admin('staff/update', { staffId: ICHIRO, ...values }).success, true);
  const slip = ym => { const s = shop.payroll(ym).slip; return [s.transportation, s.standardMonthly]; };
  update({ transportation: 8000, payFromMonth: '2026-12' });
  assert.deepEqual([slip('2026-11'), slip('2026-12')], [[5000, 260000], [8000, 260000]]);
  update({ standardMonthly: 280000, payFromMonth: '2027-01' });
  assert.deepEqual([slip('2026-11'), slip('2026-12'), slip('2027-01')], [[5000, 260000], [8000, 260000], [8000, 280000]]);
});

test('月給か標準報酬月額が未登録のうちに、もう一方を変えても、未登録だったほうは後から登録した額で計算する', () => {
  const novemberOf = (registered, ...updates) => {
    const shop = november();
    shop.setStaff(ICHIRO, registered);
    updates.forEach(body => assert.equal(shop.admin('staff/update', { staffId: ICHIRO, ...body }).success, true));
    const { slip, issues } = shop.payroll('2026-11');
    return [slip.grossPay, slip.pension, slip.netPay, issues];
  };
  // どちらも、12 月分から変える前（11 月分）は 月給 260,000 円・標準報酬月額 260,000 円
  assert.deepEqual(novemberOf({ monthly_salary: 0 }, { standardMonthly: 280000, payFromMonth: '2026-12' }, { monthlySalary: 260000 }), [260000, 23790, 206806, []]);
  assert.deepEqual(novemberOf({ standard_monthly: '' }, { monthlySalary: 280000, payFromMonth: '2026-12' }, { standardMonthly: 260000 }), [260000, 23790, 206806, []]);
});

test('未登録だった月給や標準報酬月額を、登録した後に同じ月から変えても、前の月は変える前の額で計算する', () => {
  const novemberOf = (registered, ...updates) => {
    const shop = november();
    shop.setStaff(ICHIRO, registered);
    updates.forEach(body => assert.equal(shop.admin('staff/update', { staffId: ICHIRO, ...body }).success, true));
    const { slip, issues } = shop.payroll('2026-11');
    assert.deepEqual(issues, []);
    return [slip.baseSalary, slip.standardMonthly, slip.netPay];
  };
  const from = payFromMonth => values => ({ ...values, payFromMonth });
  const [december, january] = [from('2026-12'), from('2027-01')];
  // 11 月分はどれも 月給 260,000 円・標準報酬月額 260,000 円のまま
  for (const [registered, ...updates] of [
    [{ standard_monthly: '' }, december({ monthlySalary: 280000, standardMonthly: 260000 }), december({ standardMonthly: 280000 })],
    [{ standard_monthly: '' }, december({ monthlySalary: 280000 }), { standardMonthly: 260000 }, december({ standardMonthly: 280000 })],
    [{ monthly_salary: 0 }, december({ standardMonthly: 280000 }), { monthlySalary: 260000 }, december({ monthlySalary: 280000 })],
    // 先に登録した月より前の月から、別の項目を変えたとき・さらに後の月から変えたとき
    [{ standard_monthly: '' }, january({ monthlySalary: 280000 }), { standardMonthly: 260000 }, december({ standardMonthly: 280000 })],
    [{ standard_monthly: '' }, december({ monthlySalary: 280000 }), { standardMonthly: 260000 }, january({ standardMonthly: 280000 })],
  ]) assert.deepEqual(novemberOf(registered, ...updates), [260000, 260000, 206806], JSON.stringify(updates));
});

test('給与設定: 適用開始月ごとに別の行で残り、前の月は前の決まりで計算する', () => {
  const shop = november(); // 2026 年 4 月から、年間休日 105 日
  assert.equal(shop.settings({ effectiveMonth: '2026-12', annualHolidays: 110 }).success, true);
  assert.equal(shop.settings({ effectiveMonth: '2027-04', annualHolidays: 120, prorationMethod: 'hours' }).success, true);
  assert.equal(shop.settings({ effectiveMonth: '2026-12', annualHolidays: 125 }).success, true); // 同じ月は書きかえる
  assert.deepEqual(shop.admin('payroll/settings').data.settings.map(s => [s.effectiveMonth, s.annualHolidays, s.prorationMethod]),
    [['2027-04', 120, 'hours'], ['2026-12', 125, 'calendar'], ['2026-04', 105, 'calendar']]);
  assert.equal(shop.payroll('2026-11').slip.hourlyRate, 1500);
  assert.equal(shop.payroll('2026-12').slip.hourlyRate, 1625); // 260,000 × 12 ÷（240 日 × 8 時間）
});

test('給与設定: 1 日の所定労働時間を変えた月の最初の週は、前の月の日を、前の月の決まりで数える', () => {
  // 11/29（日）〜12/5（土）の予定: 11/30 と 12/1 は「有給」とだけ書いた日。ほかは 8 時間 × 3 日と、最後の土曜の 6 時間
  const december = settings => {
    const shop = createShop({ now: '2027-01-10 12:00', settings: null });
    settings.forEach(x => assert.equal(shop.settings(x).success, true));
    shop.shift('2026-11', { '試験 一郎': { 29: '休', 30: '有給' } });
    shop.shift('2026-12', { '試験 一郎': { 1: '有給', 2: '10:00-19:00', 3: '10:00-19:00', 4: '10:00-19:00', 5: '10:00-16:45' } });
    ['2026-11-30', '2026-12-01'].forEach(d => shop.paidLeave(ICHIRO, d));
    shop.work('2026-12', ICHIRO, { 2: ['10:00', '19:00'], 3: ['10:00', '19:00'], 4: ['10:00', '19:00'], 5: ['10:00', '16:45'] });
    return shop;
  };
  const timesOf = settings => {
    const { slip, issues } = december(settings).payroll('2026-12');
    return [slip.plannedMinutes, slip.extraMinutes, messages({ issues }).filter(m => /有給の日を 1 日の所定労働時間で数えた.*: 12\/5$/.test(m)).length];
  };
  const [six, eight] = [{ dailyMinutes: 360 }, { effectiveMonth: '2026-12', dailyMinutes: 480 }];
  assert.deepEqual(timesOf([six, eight]), [2280, 0, 0]); // 6（11 月の有給）+ 8（12 月の有給）+ 24 + 6 = ちょうど 44 時間
  assert.deepEqual(timesOf([eight]), [2160, 120, 1]); // 11 月分の決まりがなければ、12 月分の決まりで数える
  // どちらかの月の決まりに誤りがあれば、どう数えるか分からないので確定できない
  const withBroken = (settings, month) => {
    const shop = december(settings);
    shop.addRow(TABLES.settings, { effective_month: month, annual_holidays: 10, daily_work_minutes: 480, variable_hours: 'なし' });
    return messages({ issues: shop.payroll('2026-12').monthIssues }, 'error').join();
  };
  assert.match(withBroken([eight], '2026-10'), /2026-10 分からの登録.*年間休日数/);
  assert.match(withBroken([six], '2026-12'), /2026-12 分からの登録.*年間休日数/);
});

test('変形労働時間制をやめた月の最初の週: 前の月の「有給」「欠勤」が 1 日 10 時間でも、所定は 8 時間まで', () => {
  // 11/29〜12/5 の所定は、11/30 の 8 時間 ＋ 12/1〜4 の 32 時間 ＋ 12/5 の 4 時間で、ちょうど 44 時間
  for (const cell of ['10:00-21:00', '有給', '欠勤']) {
    const shop = createShop({ now: '2027-01-10 12:00', settings: null });
    shop.settings({ annualHolidays: 140, dailyMinutes: 600, variableHours: true });
    shop.settings({ effectiveMonth: '2026-12' });
    shop.shift('2026-11', { '試験 一郎': { 30: cell } });
    if (cell !== '欠勤') shop.paidLeave(ICHIRO, '2026-11-30');
    shop.shift('2026-12', { '試験 一郎': { ...weekdays('2026-12', '10:00-19:00'), 5: '10:00-14:00' } });
    shop.work('2026-12', ICHIRO, { ...weekdays('2026-12', ['10:00', '19:00']), 5: ['10:00', '14:00', 0] });
    const { slip } = shop.payroll('2026-12');
    assert.deepEqual([slip.extraMinutes, slip.overtimeMinutes, slip.grossPay], [0, 0, 260000], cell);
  }
});

test('給与計算の決まり・保険料率・確定の取り消し: 画面を開いた後に内容が変わっていたら、上書きしないで知らせる', () => {
  const shop = november();
  const opened = () => shop.admin('payroll/settings').data;
  const saveRates = (health, before) => shop.admin('payroll/rates/save', {
    effectiveMonth: '2026-10', health, childSupport: 0.115, nursing: 0.81, pension: 9.15, employment: 0.5, before,
  });
  const forms = [
    ['settings', (value, before) => shop.settings({ annualHolidays: value, before }), s => s.annualHolidays, [110, 100, 112]],
    ['rates', saveRates, s => s.health, [4.955, 4.93, 4.96]],
  ];
  for (const [key, save, valueOf, [other, stale, old]] of forms) {
    const before = opened()[key];
    assert.equal(save(other, before).success, true); // ほかの画面が、先に保存した
    assert.match(save(stale, before).error, /登録の内容が、画面を開いた後に変わっています/);
    assert.equal(valueOf(opened()[key][0]), other);
    assert.equal(save(stale, opened()[key]).success, true); // 開き直せば保存できる
    assert.equal(save(old).success, true); // 前の版の画面（before を送らない）
    assert.equal(valueOf(opened()[key][0]), old);
  }

  shop.settings(); // 年間休日 105 日に戻す
  assert.equal(saveRates(4.925).success, true);
  const reopen = netPay => shop.admin('payroll/reopen', { year: 2026, month: 11, staffId: ICHIRO, netPay });
  assert.equal(shop.finalize('2026-11').success, true);
  assert.equal(reopen(206806).success, true);
  shop.tax('2026-11', ICHIRO, 6000, 10000);
  assert.equal(shop.finalize('2026-11').success, true); // ほかの画面が、直して確定し直した
  assert.match(reopen(206806).error, /確定した内容が、画面を開いた後に変わっています/);
  assert.equal(shop.payroll('2026-11').finalized, true);
  assert.equal(reopen().success, true); // 前の版の画面
});

test('設定の保存は、ほかの保存と重なったら断り、何も変えない', () => {
  const shop = createShop();
  const tables = () => ['給与設定', '保険料率'].map(name => shop.gas.values(name));
  const before = tables();
  shop.gas.host.lockBusy = 'user';
  for (const reply of [
    shop.settings({ annualHolidays: 110 }),
    shop.admin('payroll/rates/save', { effectiveMonth: '2026-10', health: 4.95, childSupport: 0.115, nursing: 0.81, pension: 9.15, employment: 0.5 }),
  ]) assert.deepEqual([reply.success, !!reply.error], [false, true]);
  shop.gas.host.lockBusy = false;
  assert.deepEqual(tables(), before);
});

test('給与設定: 所定労働時間が年の平均で週 44 時間を超える決まりは、受け付けない', () => {
  const shop = createShop({ settings: null });
  // (365 − 78) 日 × 8 時間 = 2,296 時間、(365 − 79) 日 × 8 時間 = 2,288 時間。上限は 44 × 365 ÷ 7 = 2,294.3 時間
  assert.deepEqual([78, 79].map(annualHolidays => shop.settings({ annualHolidays }).success), [false, true]);
});

test('給与計算の決まり・保険料率は、範囲の外の値を受け付けない', () => {
  const shop = createShop({ settings: null });
  const settings = more => shop.settings(more).success;
  assert.deepEqual([settings({ annualHolidays: 200 }), settings({ annualHolidays: 201 }), settings({ annualHolidays: 105.5 })], [true, false, false]);
  assert.deepEqual([settings({ annualHolidays: 52, dailyMinutes: 420 }), settings({ annualHolidays: 51, dailyMinutes: 420 })], [true, false]);
  assert.deepEqual([settings({ dailyMinutes: 60 }), settings({ dailyMinutes: 59 }), settings({ dailyMinutes: 450.5 })], [true, false, false]);
  assert.deepEqual([600, 601].map(dailyMinutes => settings({ dailyMinutes, annualHolidays: 200, variableHours: true })), [true, false]);
  // 労使を合わせた率（本人負担の 2 倍）を入れたら止める
  const rates = { health: 4.95, childSupport: 0.12, nursing: 0.81, pension: 9.15, employment: 0.5 };
  const save = more => shop.admin('payroll/rates/save', { effectiveMonth: '2027-04', ...rates, ...more }).success;
  for (const total of [{ health: 9.9 }, { nursing: 1.62 }, { pension: 18.3 }, { employment: 0.85 }, { childSupport: 0.55 }, { health: 4.9505 }, { health: '4.95' }]) {
    assert.equal(save(total), false, JSON.stringify(total));
  }
  assert.equal(save(), true);
});

test('保存した保険料率は、5 つともそのまま計算に使う', () => {
  const shop = createShop({ now: '2027-05-10 12:00' });
  const rates = { health: 4.95, childSupport: 0.12, nursing: 0.8, pension: 9.15, employment: 0.55 };
  assert.equal(shop.admin('payroll/rates/save', { effectiveMonth: '2027-04', ...rates }).success, true);
  const ratesOf = ym => JSON.parse(shop.gas.evaluate(`JSON.stringify(insuranceRatesFor_(readInsuranceRates_().rows, '${ym}'))`));
  assert.deepEqual(ratesOf('2027-04'), { effectiveMonth: '2027-04', ...rates });
  // コードにある料率（協会けんぽ 東京・本人負担分）
  assert.deepEqual(ratesOf('2026-04'),
    { effectiveMonth: '2026-04', health: 4.925, childSupport: 0.115, nursing: 0.81, pension: 9.15, employment: 0.5 });
  assert.deepEqual(ratesOf('2026-03'),
    { effectiveMonth: '2026-03', health: 4.925, childSupport: 0, nursing: 0.81, pension: 9.15, employment: 0.55 });
});

test('保険料率: 改定の月から登録がなければ、次の年の 1・2 月まで計算しない。同じ月に登録した率は、公式の率より優先する', () => {
  const shop = november();
  const rates = effectiveMonth => ({ effectiveMonth, health: 4.95, childSupport: 0.12, nursing: 0.81, pension: 9.15, employment: 0.6 });
  assert.equal(shop.admin('payroll/rates/save', rates('2026-04')).success, true);
  assert.equal(shop.payroll('2026-11').slip.employmentInsurance, 1560); // 260,000 × 0.6%
  shop.now('2028-03-10 12:00');
  const unknown = months => months.filter(ym => shop.payroll(ym).monthIssues.some(x => /保険料率が登録されていない/.test(x.message)));
  assert.deepEqual(unknown(['2027-02', '2027-03', '2027-12', '2028-01', '2028-02']), ['2027-03', '2027-12', '2028-01', '2028-02']);
  assert.equal(shop.admin('payroll/rates/save', rates('2027-04')).success, true);
  assert.deepEqual(unknown(['2027-03', '2027-12', '2028-01', '2028-02', '2028-03']), ['2027-03', '2028-03']);
});

test('確定した内容は、計算した内容と全部の項目で同じ', () => {
  const shop = november({ shift: { 4: '14:00-23:00' }, work: { 4: ['14:00', '23:30'], 7: ['10:00', '19:00'] } });
  shop.setStaff(ICHIRO, { transportation: 12000, birth_date: '1980-05-20' });
  shop.tax('2026-11', ICHIRO, 5000, 10000, { yearEndAdjustment: -3000, incentives: [{ name: '店販', amount: 20000 }] });
  const { slip, finalized } = shop.payroll('2026-11');
  assert.equal(finalized, false);
  assert.equal(shop.finalize('2026-11').success, true);
  const after = shop.payroll('2026-11');
  assert.equal(after.finalized, true);
  assert.deepEqual(after.issues, []); // 確定した後に変わっていない
  const compared = Object.keys(after.slip).filter(key => key in slip);
  assert.equal(compared.length, 38);
  compared.forEach(key => assert.equal(after.slip[key], slip[key], key));
  assert.equal(after.slip.finalizedBy, '管理 花');
});

test('確定・取り消しは、選んだ人だけ。1 人でも確定できなければ、だれも確定しない', () => {
  const shop = createShop();
  shop.addStaff({
    staff_id: HANAKO, name: '見本 花子', email: 'hanako@example.com', monthly_salary: 208000,
    hire_date: '2026-01-05', birth_date: '1995-05-20', standard_monthly: 200000,
  });
  normalNovember(shop);
  shop.shift('2026-11', { '試験 一郎': weekdays('2026-11', '10:00-19:00'), '見本 花子': weekdays('2026-11', '10:00-19:00') });
  shop.work('2026-11', HANAKO, weekdays('2026-11', ['10:00', '19:00']));
  shop.approveMonth(HANAKO, '2026-11');
  const net = id => shop.payroll('2026-11', id).slip.netPay;
  const both = () => shop.admin('payroll/finalize', {
    year: 2026, month: 11, payDate: '2026-12-25', staff: [ICHIRO, HANAKO].map(id => ({ staffId: id, netPay: net(id) })),
  });
  assert.match(both().error, /見本 花子 さんを確定できません。所得税・住民税が入力されていません/);
  assert.equal(shop.gas.hasSheet('給与_202611'), false);
  shop.tax('2026-11', HANAKO, 3000, 7000);
  // 208,000 − 健康保険 9,850 − 支援金 230 − 厚生年金 18,300 − 雇用保険 1,040 − 税 10,000
  assert.equal(net(HANAKO), 168580);
  assert.equal(both().success, true);
  assert.equal(shop.admin('payroll/reopen', { year: 2026, month: 11, staffId: HANAKO }).success, true);
  assert.deepEqual([ICHIRO, HANAKO].map(id => shop.payroll('2026-11', id).finalized), [true, false]);
  assert.match(shop.admin('payroll/reopen', { year: 2026, month: 11, staffId: HANAKO }).error, /見つかりません/);
  assert.equal(shop.finalize('2026-11', HANAKO).success, true); // 取り消した後に、もう一度確定できる
  assert.deepEqual(shop.gas.rows('給与_202611').map(r => [r['スタッフID'], r['ステータス']]),
    [[ICHIRO, '確定'], [HANAKO, '確定取消'], [HANAKO, '確定']]);
});

test('給与の操作を断るときは、必ず success: false で返す（画面が「保存しました」と出さないように）', () => {
  const shop = november();
  const ym = { year: 2026, month: 11 };
  const before = shop.payroll('2026-11').inputs;
  const denied = (expected, res) => assert.deepEqual([res.success, expected.test(res.error)], [false, true], JSON.stringify(res));
  denied(/確定する人と支払日/, shop.admin('payroll/finalize', { ...ym, payDate: '', staff: [{ staffId: ICHIRO, netPay: 1 }] }));
  denied(/確定する人と支払日/, shop.admin('payroll/finalize', { ...ym, payDate: '2026-12-25', staff: [] }));
  denied(/対象でない人/, shop.admin('payroll/finalize', { ...ym, payDate: '2026-12-25', staff: [{ staffId: 'S999999', netPay: 1 }] }));
  denied(/変わりました/, shop.finalize('2026-11', ICHIRO, 1));
  denied(/見つかりません/, shop.admin('payroll/reopen', { ...ym, staffId: ICHIRO }));
  denied(/スタッフが見つかりません/, shop.admin('payroll/inputs', { ...ym, staffId: 'S999999', before, incomeTax: 1, residentTax: 1 }));
  denied(/変わりました/, shop.admin('payroll/inputs', { ...ym, staffId: ICHIRO, before: { ...before, incomeTax: 1 }, incomeTax: 1, residentTax: 1 }));
  denied(/適用開始月/, shop.settings({ effectiveMonth: '' }));
  denied(/年間休日数/, shop.settings({ annualHolidays: 10 }));
  denied(/適用開始月/, shop.admin('payroll/rates/save', { effectiveMonth: '' }));
  denied(/健康保険/, shop.admin('payroll/rates/save', { effectiveMonth: '2027-04', health: 10 }));
  assert.equal(shop.finalize('2026-11').success, true);
  denied(/すでに確定/, shop.finalize('2026-11'));
  denied(/確定済み/, shop.admin('payroll/inputs', { ...ym, staffId: ICHIRO, before, incomeTax: 1, residentTax: 1 }));
});

test('歩合・税額の保存の途中で書き込みに失敗しても、前の内容が消えたり、ほかの人の分が変わったりしない', () => {
  const shop = november();
  shop.addStaff({ staff_id: HANAKO, name: '見本 花子', email: 'hanako@example.com', hire_date: '2026-06-01', monthly_salary: 200000, standard_monthly: 200000 });
  // 同じ項目・同じ額の歩合が 2 行ある人
  const saved = [{ name: '店販', amount: 1000 }, { name: '店販', amount: 1000 }, { name: '1/2', amount: 500 }];
  shop.tax('2026-11', HANAKO, 3000, 4000, { incentives: [{ name: '店販', amount: 7000 }] });
  shop.tax('2026-11', ICHIRO, 5000, 10000, { incentives: saved });
  const { inputs } = shop.payroll('2026-11');
  assert.deepEqual(inputs.incentives, saved);
  const rows = (sheet, id) => shop.gas.rows(sheet).filter(r => r['スタッフID'] === id).map(r => JSON.stringify(r)).sort();
  const others = () => JSON.stringify([rows('歩合_202611', HANAKO), rows('税額_202611', HANAKO)]);
  const before = others();
  const check = (values, label) => {
    const save = (from = inputs) => shop.admin('payroll/inputs', { year: 2026, month: 11, staffId: ICHIRO, before: from, ...values });
    const { errors, runWithFault } = failEverywhere(shop, () => save(), () => {
      assert.equal(others(), before);
      return [JSON.stringify([rows('歩合_202611', ICHIRO), rows('税額_202611', ICHIRO)])];
    });
    assert.ok(errors.includes(`${label}を保存できなかったため、元に戻しました。少し待ってから、もう一度お試しください`), errors.join('\n'));
    // 失敗が続いて元に戻せなくても、前の内容か新しい内容のどちらかで計算するか、確定できない誤りになる。保存し直せば直る
    const amounts = () => { const { slip } = shop.payroll('2026-11'); return [slip.grossPay, slip.incomeTax, slip.netPay].join(); };
    const old = (runWithFault(1, 1), amounts());
    const saved = (runWithFault(1, 0), amounts());
    let stopped = 0;
    for (const times of [5, 6, Infinity]) errors.forEach((_, i) => {
      const at = `${i + 1} 回目の読み書きから ${times} 回失敗したとき`;
      runWithFault(i + 1, times);
      assert.equal(others(), before, at);
      const now = shop.payroll('2026-11');
      const isStopped = now.issues.some(x => x.level === 'error' && /保存が途中で止まりました。歩合を入力し直してください|税・住民税が入力されていません/.test(x.message));
      assert.ok(isStopped || [old, saved].includes(amounts()), at);
      if (!isStopped) return;
      stopped++;
      assert.equal(shop.finalize('2026-11').success, false, at);
      // 途中で止まった印の行は、金額を入れただけでは保存できない（前の歩合が消えたまま確定できてしまわないように）
      const mark = now.inputs.incentives.find(x => x.amount === null);
      if (mark) {
        const kept = shop.admin('payroll/inputs', { year: 2026, month: 11, staffId: ICHIRO, before: now.inputs, incentives: [{ ...mark, amount: 0 }] });
        assert.match(kept.error, /^「保存が途中で止まりました.*」の行を、正しい歩合に書き換えるか、消してから保存してください$/, at);
      }
      assert.equal(save(now.inputs).success, true, at);
      assert.equal(amounts(), saved, at);
    });
    assert.ok(stopped > 0);
    shop.gas.evaluate('__restore()');
  };
  check({ incentives: [{ name: '店販', amount: 1000 }, { name: '指名', amount: 2000 }] }, '歩合');
  check({ incentives: [] }, '歩合');
  check({ incomeTax: 5100, residentTax: 10000, yearEndAdjustment: 0, taxableAmount: 1 }, '税額');
});

test('翌月の給与を先に確定した後に、月末の退勤を直して翌月 1 日の出勤と重なったら、この月の画面で知らせる', () => {
  const shop = createShop({ now: '2027-01-12 12:00' });
  shop.shift('2026-11', { '試験 一郎': { ...weekdays('2026-11', '10:00-19:00'), 30: '15:00-00:00' } });
  shop.shift('2026-12', { '試験 一郎': { ...weekdays('2026-12', '10:00-19:00'), 1: '01:00-10:00' } });
  shop.work('2026-11', ICHIRO, { ...weekdays('2026-11', ['10:00', '19:00']), 30: ['15:00', '01:00'] });
  shop.work('2026-12', ICHIRO, { ...weekdays('2026-12', ['10:00', '19:00']), 1: ['01:00', '10:00'] });
  // 翌月をまだ確定していない人は、翌月の画面で確定が止まるので、ここには出さない
  shop.addStaff({ staff_id: HANAKO, name: '見本 花子', email: 'hanako@example.com', hire_date: '2026-10-01', monthly_salary: 260000 });
  shop.work('2026-11', HANAKO, { 30: ['15:00', '02:00'] });
  shop.work('2026-12', HANAKO, { 1: ['01:00', '10:00'] });
  for (const ym of ['2026-11', '2026-12']) { shop.approveMonth(ICHIRO, ym); shop.tax(ym, ICHIRO, 5000, 10000); }
  assert.equal(shop.finalize('2026-12').success, true);
  const notices = times => {
    const rows = Object.entries(times).map(([date, [clockIn, clockOut]]) => ({ date, clockIn, clockOut, breakMinutes: 60, breakMinutesIsManual: false, remarks: '' }));
    assert.equal(shop.admin('attendance/bulk-save', { staffId: ICHIRO, year: 2026, month: 11, editorRole: 'admin', reason: '打刻の直し', rows }).success, true);
    return shop.payroll('2026-11').monthIssues.filter(x => x.message.includes('月末の退勤')).map(x => `[${x.level}] ${x.message}`);
  };
  assert.deepEqual(notices({ '2026-11-30': ['15:00', '01:01'] }), ['[warning] 翌月（2026-12）の給与は確定済みですが、月末の退勤（翌日の時刻）より前に、'
    + '翌月 1 日の出勤がある人がいます: 試験 一郎。重なった時間を両方の月で払わないよう、どちらかの時刻を直してください']);
  assert.deepEqual(notices({ '2026-11-30': ['15:00', '01:00'] }), []);
  // 翌月の途中の重なり（シートを直接書き換えたとき）は、月末の知らせにしない
  shop.work('2026-12', ICHIRO, { 12: ['15:00', '01:30'], 13: ['01:00', '10:00'] });
  assert.deepEqual(notices({ '2026-11-30': ['15:00', '01:00'] }), []);
  // この月の中の重なりは、この月の誤りとして知らせる
  assert.deepEqual(notices({ '2026-11-29': ['15:00', '01:30'], '2026-11-30': ['01:00', '10:00'] }), []);
  assert.match(shop.finalize('2026-11').error, /前の日の退勤（翌日の時刻）より前に、出勤しています/);
});

test('翌月の給与を先に確定した後に、月末の週の勤怠を直したら、この月の画面でも知らせる', () => {
  const shop = createShop({ now: '2027-01-12 12:00' });
  // 12/5（土）にも働いて、12 月の最初の週は、11/30 からの 48 時間（残業 4 時間）
  shop.shift('2026-11', { '試験 一郎': weekdays('2026-11', '10:00-19:00') });
  shop.shift('2026-12', { '試験 一郎': { ...weekdays('2026-12', '10:00-19:00'), 5: '10:00-19:00' } });
  shop.work('2026-11', ICHIRO, weekdays('2026-11', ['10:00', '19:00']));
  shop.work('2026-12', ICHIRO, { ...weekdays('2026-12', ['10:00', '19:00']), 5: ['10:00', '19:00'] });
  for (const ym of ['2026-11', '2026-12']) { shop.approveMonth(ICHIRO, ym); shop.tax(ym, ICHIRO, 5000, 10000); }
  const finalize = (month, payDate) => shop.admin('payroll/finalize', {
    year: 2026, month, payDate, staff: [{ staffId: ICHIRO, netPay: shop.payroll(`2026-${month}`).slip.netPay }],
  });
  assert.equal(finalize(12, '2027-01-25').success, true);
  const notices = () => shop.payroll('2026-11').monthIssues.map(x => `[${x.level}] ${x.message}`);
  assert.deepEqual(notices(), []);
  // 11/29（日）に 8 時間働いていたので、12 月の最初の週は 56 時間になる
  const row = { date: '2026-11-29', clockIn: '10:00', clockOut: '19:00', breakMinutes: 60, breakMinutesIsManual: false, remarks: '' };
  assert.equal(shop.admin('attendance/bulk-save', { staffId: ICHIRO, year: 2026, month: 11, editorRole: 'admin', reason: '打刻もれ', rows: [row] }).success, true);
  assert.deepEqual(notices(), ['[warning] 翌月（2026-12）の給与は確定済みですが、今計算すると金額が変わる人がいます: 試験 一郎'
    + '。翌月の画面で確かめてください（月末の週の勤怠は、翌月の残業の計算にも使います）']);
  assert.equal(shop.payroll('2026-12').issues.length, 1); // 翌月の画面でも知らせている
  // この月は確定できる。翌月を確定し直すと、知らせは消える
  shop.tax('2026-11', ICHIRO, 5000, 10000);
  assert.equal(finalize(11, '2026-12-25').success, true);
  assert.equal(shop.admin('payroll/reopen', { year: 2026, month: 12, staffId: ICHIRO }).success, true);
  shop.tax('2026-12', ICHIRO, 5000, 10000);
  assert.deepEqual(notices(), []);
  assert.equal(finalize(12, '2027-01-25').success, true);
  assert.deepEqual(notices(), []);
  // 翌月のシートの見出しが変えられていても、この月の画面は開ける
  for (const sheet of ['税額_202612', '給与_202612']) {
    const table = shop.gas.values(sheet);
    shop.gas.setSheet(sheet, [['番号', ...table[0].slice(1)], ...table.slice(1)]);
    assert.deepEqual(notices(), ['[warning] 翌月（2026-12）の確定した給与が、今の内容と合っているか確かめられませんでした: '
      + `シート「${sheet}」の 1 行目に、見出し「スタッフID」が見つかりません。見出しを元に戻してください`]);
    shop.gas.setSheet(sheet, table);
  }
  assert.deepEqual(notices(), []);
});

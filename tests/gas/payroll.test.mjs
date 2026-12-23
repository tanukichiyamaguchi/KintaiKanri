// 給与計算のテスト。期待値は手計算（1 時間あたりの賃金はちょうど 1,500 円 = 1 分 25 円）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createShop, normalNovember, november, weekdays, messages, hasMessage, ICHIRO, HANAKO, TABLES } from './shop.mjs';


test('残業も遅刻もない月: 支給・保険料・差引が 1 円まで合う', () => {
  const { slip, issues } = november().payroll('2026-11');
  assert.deepEqual(issues, []);
  assert.equal(slip.hourlyRate, 1500);
  assert.equal(slip.workDays, 21);
  assert.equal(slip.workMinutes, 21 * 480);
  assert.equal(slip.grossPay, 260000);
  assert.equal(slip.healthInsurance, 12805); // 260,000 × 4.925%
  assert.equal(slip.childSupport, 299); // 260,000 × 5.04% = 13,104 との差
  assert.equal(slip.nursingInsurance, 0);
  assert.equal(slip.pension, 23790); // 260,000 × 9.15%
  assert.equal(slip.employmentInsurance, 1300); // 260,000 × 0.5%
  assert.equal(slip.totalDeduction, 12805 + 299 + 23790 + 1300 + 5000 + 10000);
  assert.equal(slip.netPay, 206806);
  assert.equal(slip.taxableAmount, 260000 - 12805 - 299 - 23790 - 1300);
});

test('土日の出勤でも、それだけでは休日手当（135%）を付けない', () => {
  // 日曜に出勤し、金曜を休みにした週（週 5 日のシフト）
  const { slip } = november({
    shift: { 1: '10:00-19:00', 6: '休' }, work: { 1: ['10:00', '19:00'], 6: null },
  }).payroll('2026-11');
  assert.equal(slip.legalHolidayMinutes, 0);
  assert.equal(slip.holidayPay, 0);
  assert.equal(slip.grossPay, 260000);
});

test('1 日 8 時間を超えた分は 125%', () => {
  const result = november({ work: { 4: ['10:00', '20:30'] } }).payroll('2026-11');
  assert.equal(result.slip.overtimeMinutes, 90);
  assert.equal(result.slip.overtimePay, 2813); // 90 分 × 25 円 × 1.25 = 2,812.5（50 銭以上は切り上げ）
  assert.equal(result.slip.grossPay, 262813);
  assert.equal(result.slip.employmentInsurance, 1314); // 1,314.065
  hasMessage(result, '残業・シフト外勤務の申請が承認されていません');
  assert.deepEqual(messages(result, 'error'), []);
});

test('休みの土曜に出勤して週 44 時間を超えた: 44 時間までは 100%、超えた分は 125%', () => {
  const { slip } = november({ work: { 7: ['10:00', '19:00'] } }).payroll('2026-11');
  assert.equal(slip.extraMinutes, 240);
  assert.equal(slip.extraPay, 6000);
  assert.equal(slip.overtimeMinutes, 240);
  assert.equal(slip.overtimePay, 7500);
  assert.equal(slip.grossPay, 260000 + 13500);
});

test('休みの日曜に出勤して金曜に週 44 時間を超えた: 払う額は土曜に出勤したときと同じ', () => {
  const { slip } = november({ work: { 1: ['10:00', '19:00'] } }).payroll('2026-11');
  assert.equal(slip.extraMinutes, 480);
  assert.equal(slip.extraPay, 12000);
  assert.equal(slip.overtimeMinutes, 240);
  assert.equal(slip.overtimeInPlanMinutes, 240);
  assert.equal(slip.overtimePay, 1500); // 金曜の通常の賃金は基本給に含まれるので、割増の 25% だけ
  assert.equal(slip.grossPay, 260000 + 13500);
});

test('日曜から土曜まで 7 日働いた週は、土曜を法定休日労働（135%）にする', () => {
  const { slip } = november({ work: { 1: ['10:00', '19:00'], 7: ['10:00', '19:00'] } }).payroll('2026-11');
  assert.equal(slip.legalHolidayMinutes, 480);
  assert.equal(slip.holidayPay, 16200); // 8 時間 × 1,500 × 1.35
  assert.equal(slip.overtimeMinutes, 240); // 法定休日労働は週 44 時間に数えない
  assert.equal(slip.grossPay, 260000 + 16200 + 12000 + 1500);
});

test('シフトが週 6 日・48 時間なら、44 時間を超えた 4 時間は 125%', () => {
  const { slip } = november({ shift: { 7: '10:00-19:00' }, work: { 7: ['10:00', '19:00'] } }).payroll('2026-11');
  assert.equal(slip.extraMinutes, 0);
  assert.equal(slip.overtimeMinutes, 240);
  assert.equal(slip.overtimeInPlanMinutes, 0);
  assert.equal(slip.overtimePay, 7500);
});

test('月をまたぐ週は、前月の勤務も足して週 44 時間を判定する', () => {
  const shop = createShop({ now: '2027-01-10 12:00' });
  const plan = weekdays('2026-12', '10:00-19:00');
  shop.shift('2026-11', { '試験 一郎': { 30: '10:00-19:00' } });
  shop.shift('2026-12', { '試験 一郎': plan });
  shop.work('2026-11', ICHIRO, { 29: ['10:00', '19:00'], 30: ['10:00', '19:00'] }); // 11/29 は日曜
  shop.work('2026-12', ICHIRO, weekdays('2026-12', ['10:00', '19:00']));
  const { slip } = shop.payroll('2026-12');
  assert.equal(slip.overtimeMinutes, 240); // 12/4（金）に 44 時間を超える
  assert.equal(slip.overtimePay, 1500); // 11/29 の 100% は 11 月分で払っている
  assert.equal(slip.extraMinutes, 0);
  assert.equal(shop.payroll('2026-11').slip.extraPay, 12000);
});

test('月 60 時間を超えた残業は 150%', () => {
  const { slip } = november({ work: weekdays('2026-11', ['10:00', '22:00']) }).payroll('2026-11'); // 毎日 3 時間 × 21 日
  assert.equal(slip.overtimeMinutes, 63 * 60);
  assert.equal(slip.overtime60Minutes, 180);
  assert.equal(slip.overtimePay, 60 * 1875 + 3 * 2250);
  assert.equal(slip.nightPay, 0);
});

test('22 時から翌 5 時は深夜手当 25% を足す（日をまたぐ退勤も）', () => {
  const late = november({ shift: { 4: '14:00-23:00' }, work: { 4: ['14:00', '23:30'] } }).payroll('2026-11');
  assert.equal(late.slip.nightMinutes, 90);
  assert.equal(late.slip.nightPay, 563); // 90 分 × 25 円 × 0.25 = 562.5
  assert.equal(late.slip.overtimePay, 938); // 30 分 × 25 円 × 1.25 = 937.5
  const over = november({ shift: { 4: '18:00-03:00' }, work: { 4: ['18:00', '03:00'] } }).payroll('2026-11').slip;
  assert.equal(over.workMinutes, 21 * 480);
  assert.equal(over.nightMinutes, 300);
  assert.equal(over.nightPay, 1875); // 5 時間 × 1,500 × 0.25
});

test('遅刻の控除は、承認された個人都合だけ。働かなかった時間を超えて引かない', () => {
  const work = { 4: ['10:40', '19:00', 45] }; // 実働 7 時間 35 分 = 25 分の不足
  const late = (status, reasonType) => november({
    work, applications: status ? [['late_arrival', status, { reasonType, actualStart: '10:40', actualEnd: '19:00' }]] : [],
  }).payroll('2026-11');
  const personal = late('approved', 'personal');
  assert.equal(personal.slip.lateEarlyMinutes, 25);
  assert.equal(personal.slip.lateEarlyDeduction, 625);
  assert.equal(personal.slip.grossPay, 259375);
  assert.deepEqual(personal.issues, []);
  const company = late('approved', 'company');
  assert.equal(company.slip.lateEarlyDeduction, 0);
  assert.deepEqual(company.issues, []);
  for (const result of [late('rejected', 'personal'), late()]) {
    assert.equal(result.slip.lateEarlyDeduction, 0);
    hasMessage(result, '予定より短い勤務があります');
  }
});

test('遅れた分だけ遅くまで働いた日は控除しない。10 分以内の遅刻は申請も控除もなし', () => {
  const { slip, issues } = november({
    work: { 4: ['10:30', '19:30'], 5: ['10:08', '19:00'] },
    applications: [['late_arrival', 'approved', { reasonType: 'personal', actualStart: '10:30', actualEnd: '19:30' }]],
  }).payroll('2026-11');
  assert.equal(slip.lateEarlyDeduction, 0);
  assert.deepEqual(issues, []);
});

test('欠勤は承認されると 1 日分を引く。申請も記録もない日は確定できない', () => {
  const missing = november({ work: { 4: null } });
  assert.match(messages(missing.payroll('2026-11'), 'error').join(), /出勤の記録も申請もありません.*: 11\/4/);
  assert.equal(missing.finalize('2026-11').success, false);
  const shop = november({ work: { 4: null }, applications: [['absence', 'approved']] });
  const { slip } = shop.payroll('2026-11');
  assert.equal(slip.absenceDays, 1);
  assert.equal(slip.absenceDeduction, 12000);
  assert.equal(slip.grossPay, 248000);
  assert.equal(shop.finalize('2026-11').success, true);
});

test('有給の日は基本給を引かず、日数だけ数える', () => {
  const shop = november({ shift: { 4: '有給' }, work: { 4: null } });
  hasMessage(shop.payroll('2026-11'), '有給が登録されていません: 11/4');
  shop.paidLeave(ICHIRO, '2026-11-04');
  const { slip, issues } = shop.payroll('2026-11');
  assert.deepEqual(issues, []);
  assert.equal(slip.paidLeaveDays, 1);
  assert.equal(slip.workDays, 20);
  assert.equal(slip.grossPay, 260000);
});

test('1 日 10 時間のシフトは、変形労働時間制でなければ 8 時間を超えた分が残業になる', () => {
  const shift = {}, work = {};
  [2, 3, 4, 5, 9, 10, 11, 12, 16, 17, 18, 19].forEach(d => { shift[d] = '10:00-21:00'; work[d] = ['10:00', '21:00']; }); // 12 日 × 10 時間
  Object.keys(weekdays('2026-11', 1)).forEach(d => { if (!work[d]) { shift[d] = '休'; work[d] = null; } });
  const { slip: normal, issues } = november({ shift, work }).payroll('2026-11');
  assert.equal(issues.length, 1); // 予定どおりの勤務なので、残業の申請は求めない
  assert.match(issues[0].message, /1 日 8 時間を超えるシフトがあります.*: 11\/2、11\/3、/);
  assert.equal(normal.overtimeMinutes, 12 * 120);
  assert.equal(normal.overtimePay, 45000); // 24 時間 × 1,875
  assert.equal(normal.plannedMinutes, 12 * 480);
  const { slip: variable, issues: none } = november({ shift, work, settings: { variableHours: true } }).payroll('2026-11');
  assert.deepEqual(none, []);
  assert.equal(variable.overtimeMinutes, 0);
  assert.equal(variable.plannedMinutes, 12 * 600);
  assert.equal(variable.grossPay, 260000);
});

test('変形労働時間制: 長く決めた日はその時間まで、短く決めた日は 8 時間までが残業にならない', () => {
  const { slip } = november({
    settings: { variableHours: true },
    shift: { 4: '10:00-21:00', 5: '10:00-17:00' }, // 10 時間・6 時間 15 分（休憩 45 分）
    work: { 4: ['10:00', '21:30'], 5: ['10:00', '19:30'] }, // 10 時間 30 分・8 時間 30 分
  }).payroll('2026-11');
  assert.equal(slip.overtimeMinutes, 30 + 30);
  assert.equal(slip.extraMinutes, 105); // 11/5: 6 時間 15 分 〜 8 時間
});

test('月の途中の入社は、決めた方法で日割りする。決めていなければ確定できない', () => {
  const values = { work: Object.fromEntries([2, 3, 4, 5, 6, 9, 10].map(d => [d, null])) };
  const join = (method) => {
    const shop = november({ ...values, settings: { prorationMethod: method } });
    shop.setStaff(ICHIRO, { hire_date: '2026-11-11' });
    return shop.payroll('2026-11');
  };
  assert.equal(join('calendar').slip.baseSalary, 173333); // 260,000 × 20 ÷ 30
  assert.equal(join('hours').slip.baseSalary, 168000); // 14 日 × 8 時間 × 1,500
  hasMessage(join(''), '日割りの方法が決まっていません');
});

test('社会保険料: 月末に在籍していれば 1 か月分、月の途中の退職ならかからない', () => {
  const shop = november();
  shop.setStaff(ICHIRO, { status: 'inactive', retire_date: '2026-11-30' });
  assert.equal(shop.payroll('2026-11').slip.pension, 23790);
  shop.setStaff(ICHIRO, { retire_date: '2026-11-29' });
  const { slip } = shop.payroll('2026-11');
  assert.equal(slip.healthInsurance + slip.childSupport + slip.pension, 0);
  assert.equal(slip.employmentInsurance > 0, true);
  shop.setStaff(ICHIRO, { retire_date: '' });
  hasMessage(shop.payroll('2026-11'), '退職日が登録されていません');
});

test('介護保険は、40 歳の誕生日の前日の月から 65 歳の誕生日の前日の月の前まで', () => {
  const nursing = birth => {
    const shop = november();
    shop.setStaff(ICHIRO, { birth_date: birth });
    return shop.payroll('2026-11').slip.nursingInsurance;
  };
  assert.equal(nursing('1986-12-01'), 2106); // 11/30 に 40 歳。260,000 × 0.81%
  assert.equal(nursing('1986-12-02'), 0);
  assert.equal(nursing('1961-12-01'), 0); // 11/30 に 65 歳
  assert.equal(nursing('1961-12-02'), 2106);
});

test('保険料の 1 円未満は 50 銭以下を切り捨て。厚生年金は上限の 65 万円まで', () => {
  const slipOf = standard => {
    const shop = november();
    shop.setStaff(ICHIRO, { standard_monthly: standard });
    return shop.payroll('2026-11').slip;
  };
  const low = slipOf(110000);
  assert.equal(low.healthInsurance, 5417); // 5,417.5
  assert.equal(low.healthInsurance + low.childSupport, 5544); // 110,000 × 5.04%
  const high = slipOf(710000);
  assert.equal(high.pension, 59475);
  assert.equal(high.healthInsurance + high.childSupport, 35784);
});

test('標準報酬月額が未登録なら仮の額で計算し、確定できない。未加入なら 0 円', () => {
  const shop = november();
  shop.setStaff(ICHIRO, { standard_monthly: '' });
  hasMessage(shop.payroll('2026-11'), '仮に 260,000 円として');
  assert.match(shop.finalize('2026-11').error, /標準報酬月額が登録されていません/);
  shop.setStaff(ICHIRO, { standard_monthly: '未加入', employment_enrollment: '未加入' });
  shop.tax('2026-11', ICHIRO, 5000, 10000);
  const { slip, issues } = shop.payroll('2026-11');
  assert.deepEqual(issues, []);
  assert.equal(slip.totalDeduction, 15000);
});

test('決まり・料率・税額が未登録なら、金額を推測しないで止める', () => {
  const none = november({ settings: null }).payroll('2026-11');
  assert.equal(none.slip.netPay, undefined);
  assert.ok(none.monthIssues.some(x => x.message.includes('給与計算の決まり')));
  const noTax = november({ tax: null });
  hasMessage(noTax.payroll('2026-11'), '所得税・住民税が入力されていません');
  assert.equal(noTax.finalize('2026-11').success, false);
  assert.deepEqual(november({ tax: [0, 0] }).payroll('2026-11').issues, []); // 0 円と未入力は別
});

test('保険料率: 月ごとに変わり、登録した月の率を優先し、年度が変わって未登録なら止める', () => {
  const shop = createShop({ now: '2027-05-10 12:00' });
  const rate = ym => JSON.parse(shop.gas.evaluate(`JSON.stringify(insuranceRatesFor_(readInsuranceRates_().rows, '${ym}'))`));
  assert.equal(rate('2026-02'), null);
  assert.deepEqual([rate('2026-03').childSupport, rate('2026-03').employment], [0, 0.55]);
  assert.deepEqual([rate('2026-04').childSupport, rate('2026-04').employment], [0.115, 0.5]);
  assert.equal(rate('2027-02').effectiveMonth, '2026-04');
  assert.equal(rate('2027-03'), null);
  const save = (effectiveMonth, health) => shop.admin('payroll/rates/save', {
    effectiveMonth, health, childSupport: 0.115, nursing: 0.81, pension: 9.15, employment: 0.5,
  });
  assert.equal(save('2027-03', 4.95).success, true);
  assert.equal(save('2027-03', 4.96).success, true); // 同じ月は上書き
  assert.equal(shop.gas.rows('保険料率').filter(r => String(r['適用開始日']).startsWith('2027-03')).length, 1);
  assert.equal(rate('2027-03').health, 4.96);
  assert.equal(rate('2027-02').health, 4.925);
  assert.equal(rate('2027-04'), null);
  assert.match(save('2027-04', 9.85).error, /本人負担分の率/);
});

test('シートに直接入力された誤りがあれば、0 円や古い率で計算しないで止める', () => {
  const problems = edit => {
    const shop = createShop();
    normalNovember(shop);
    edit(shop);
    const { issues, monthIssues, slip } = shop.payroll('2026-11');
    assert.equal(shop.finalize('2026-11', ICHIRO, slip.netPay ?? 0).success, false);
    return [...monthIssues, ...issues].filter(i => i.level === 'error').map(i => i.message).join();
  };
  assert.match(problems(shop => shop.addRow(TABLES.incentives, {
    staff_id: 's100001', name: '試験 一郎', item_name: '店販', amount: 30000,
  })), /歩合_202611 に、この月の給与計算の対象でない人の行があります.*: 試験 一郎/);
  assert.match(problems(shop => shop.addRow(TABLES.incentives, {
    staff_id: ICHIRO, item_name: '店販', amount: '30,000円',
  })), /歩合の金額が、円単位の数字ではありません/);
  assert.match(problems(shop => shop.addRow(TABLES.incentives, {
    staff_id: ICHIRO, item_name: '店販', amount: 1234.5,
  })), /歩合の金額が、円単位の数字ではありません/);
  // 税額のシートに同じ人の行が 2 つある・金額が文字
  const tax = values => problems(shop => shop.addRow(TABLES.taxes, { staff_id: ICHIRO, ...values }));
  assert.match(tax({ income_tax: 6000, resident_tax: 10000 }), /税額_202611 に、同じ人の行が 2 行以上あります/);
  // 画面で入力し直すと、1 行にまとまって計算できる
  const shop = createShop();
  normalNovember(shop);
  shop.addRow(TABLES.taxes, { staff_id: ICHIRO, income_tax: 6000, resident_tax: 10000 });
  shop.tax('2026-11', ICHIRO, 5500, 10000);
  assert.deepEqual(shop.payroll('2026-11').issues.filter(i => i.level === 'error'), []);
  assert.equal(shop.payroll('2026-11').slip.incomeTax, 5500);
  const taxCell = (column, value) => problems(shop => {
    const sheet = shop.gas.values('税額_202611').map(row => [...row]);
    sheet[1][sheet[0].indexOf(column)] = value;
    shop.gas.setSheet('税額_202611', sheet);
  });
  for (const column of ['所得税', '住民税']) assert.match(taxCell(column, '5,000円'), /^所得税・住民税が入力されていません/);
  assert.match(taxCell('住民税', ''), /^所得税・住民税が入力されていません/);
  assert.match(taxCell('年末調整', '5,000円'), /^年末調整の過不足が、円単位の数字ではありません。税額の画面で、年末調整も入力し直してください$/);
  // 「4.925%」と入れると、セルの値は 0.04925 になる
  assert.match(problems(shop => shop.addRow(TABLES.rates, {
    effective_date: '2026-11', health_insurance_rate: 0.04925, child_support_rate: 0.115, nursing_insurance_rate: 0.81,
    pension_rate: 9.15, employment_insurance_rate: 0.5,
  })), /保険料率: 2026-11 分からの登録に誤りがあります。健康保険は、本人負担分の率を/);
  assert.match(problems(shop => shop.addRow(TABLES.rates, {
    effective_date: '2026-11', health_insurance_rate: 4.925, child_support_rate: 0.115, nursing_insurance_rate: 0.81,
    pension_rate: '', employment_insurance_rate: 0.5,
  })), /保険料率: .*厚生年金は、本人負担分の率を/);
  assert.match(problems(shop => shop.addRow(TABLES.settings, {
    effective_month: '2026-10', annual_holidays: '105日', daily_work_minutes: 480, variable_hours: 'なし',
  })), /年間休日数は/);
  assert.match(problems(shop => shop.setStaff(ICHIRO, { transportation: '15,000円' })), /交通費が、円単位の数字ではありません/);
});

test('歩合・年末調整の金額を読み取れないときは、画面に 0 円と返さない（そのまま保存して、0 円で確定しないように）', () => {
  const shop = createShop();
  normalNovember(shop);
  for (const amount of ['7,000円', '']) shop.addRow(TABLES.incentives, { staff_id: ICHIRO, item_name: '店販', amount });
  const table = shop.gas.values('税額_202611').map(row => [...row]);
  table[1][table[0].indexOf('年末調整')] = '5,000円';
  shop.gas.setSheet('税額_202611', table);
  const { inputs, slip } = shop.payroll('2026-11');
  assert.deepEqual([inputs.incentives, inputs.entered], [[{ name: '店販', amount: null }, { name: '店販', amount: null }], false]);
  assert.equal(slip.incentiveDetail, '店販 読み取れない金額、店販 読み取れない金額');
  const save = values => shop.admin('payroll/inputs', { year: 2026, month: 11, staffId: ICHIRO, before: shop.payroll('2026-11').inputs, ...values });
  assert.equal(save({ incentives: inputs.incentives }).error, '店販は、1 円単位の数字で入力してください');
  assert.equal(save({ incentives: [{ name: '店販', amount: 7000 }] }).success, true);
  assert.equal(save({ incomeTax: 5000, residentTax: 10000, yearEndAdjustment: 5000 }).success, true);
  const fixed = shop.payroll('2026-11');
  assert.deepEqual(fixed.issues.filter(i => i.level === 'error'), []);
  assert.deepEqual([fixed.slip.incentiveDetail, fixed.slip.incentive, fixed.slip.yearEndAdjustment], ['店販 7,000円', 7000, 5000]);
});

test('歩合: 名前つきで足し、残業があれば割増も付ける。入れ直しても二重にならない', () => {
  const shop = november({ work: { 4: ['10:00', '20:30'] } });
  const incentives = [{ name: '店販', amount: 20000 }, { name: '指名', amount: 10000 }];
  shop.tax('2026-11', ICHIRO, 5000, 10000, { incentives });
  shop.tax('2026-11', ICHIRO, 5000, 10000, { incentives });
  const { slip } = shop.payroll('2026-11');
  assert.equal(slip.incentive, 30000);
  assert.equal(slip.incentivePremium, 66); // 30,000 ÷ 169.5 時間 × 1.5 時間 × 0.25 = 66.37
  assert.equal(slip.incentiveDetail, '店販 20,000円、指名 10,000円');
  assert.equal(slip.grossPay, 260000 + 2813 + 30000 + 66);
});

test('歩合と税額は別々に保存でき、税額を入れた後に課税の対象になる額が変われば知らせる', () => {
  const shop = november({ tax: false });
  const save = body => shop.admin('payroll/inputs', { year: 2026, month: 11, staffId: ICHIRO, before: shop.payroll('2026-11').inputs, ...body });
  assert.equal(save({ incentives: [{ name: '店販', amount: 20000 }] }).success, true);
  const before = shop.payroll('2026-11');
  assert.equal(before.inputs.entered, false);
  assert.equal(before.slip.incentive, 20000);
  hasMessage(before, '所得税・住民税が入力されていません');

  const { taxableAmount } = before.slip;
  assert.equal(save({ incomeTax: 5000, residentTax: 10000, yearEndAdjustment: 0, taxableAmount }).success, true);
  const entered = shop.payroll('2026-11');
  assert.equal(entered.slip.incentive, 20000);
  assert.deepEqual(entered.issues, []);

  save({ incentives: [{ name: '店販', amount: 50000 }] });
  const changed = shop.payroll('2026-11');
  assert.equal(changed.slip.incomeTax, 5000);
  hasMessage(changed, '所得税の額を確認してください');
});

test('税額・歩合は、画面を開いた後にほかの画面で変わっていたら、上書きしない', () => {
  const shop = november();
  const { inputs } = shop.payroll('2026-11'); // 所得税 5,000 円の画面を開いたまま
  shop.tax('2026-11', ICHIRO, 6500, 10000);
  assert.match(shop.tax('2026-11', ICHIRO, 5000, 12000, { before: inputs }).error, /画面を開いた後に変わりました/);
  assert.match(shop.tax('2026-11', ICHIRO, 5000, 12000, { before: undefined }).error, /画面を開いた後に変わりました/);
  assert.equal(shop.payroll('2026-11').slip.incomeTax, 6500);
  assert.equal(shop.payroll('2026-11').slip.residentTax, 10000);
});

test('年末調整の還付は、税額とは別の欄でマイナスとして引く', () => {
  const shop = november();
  shop.tax('2026-11', ICHIRO, 5000, 10000, { yearEndAdjustment: -23456 });
  assert.equal(shop.payroll('2026-11').slip.netPay, 206806 + 23456);
  assert.match(shop.tax('2026-11', ICHIRO, -1, 0).error, /所得税/);
  assert.match(shop.tax('2026-11', ICHIRO, '', 0).error, /所得税/);
});

test('確定: 画面で見た額と違えば確定しない。確定後は勤怠・申請・税額を変えられない', () => {
  const shop = november();
  assert.match(shop.finalize('2026-11', ICHIRO, 206805).error, /計算結果が、画面を開いた後に変わりました/);
  assert.equal(shop.gas.hasSheet('給与_202611'), false);
  assert.equal(shop.finalize('2026-11').success, true);
  assert.match(shop.finalize('2026-11').error, /すでに確定/);
  assert.match(shop.tax('2026-11', ICHIRO, 1, 1).error, /確定済み/);
  const save = shop.admin('attendance/bulk-save', {
    staffId: ICHIRO, year: 2026, month: 11, editorRole: 'admin', rows: [{ date: '2026-11-04', clockIn: '10:00', clockOut: '18:00' }],
  });
  assert.match(save.error, /確定/);

  // 確定した内容は、あとで月給を変えても動かない
  shop.setStaff(ICHIRO, { monthly_salary: 300000 });
  const after = shop.payroll('2026-11');
  assert.equal(after.finalized, true);
  assert.equal(after.slip.netPay, 206806);
  hasMessage(after, '確定した後に');

  const reopened = shop.admin('payroll/reopen', { year: 2026, month: 11, staffId: ICHIRO });
  assert.equal(reopened.success, true);
  assert.equal(shop.payroll('2026-11').finalized, false);
  const [row] = shop.gas.rows('給与_202611');
  assert.equal(row['ステータス'], '確定取消');
  assert.equal(row['差引支給額'], 206806);
  assert.match(row['備考'], /管理 花 が確定を取り消し/);
});

test('給与明細は、確定した分だけ。スタッフは自分の分しか見られない', () => {
  const shop = november();
  const token = shop.staff('auth', { email: 'ichiro@example.com', password: 'staff-pass' }).token;
  const payslip = body => shop.staff('payroll/payslip', { year: 2026, month: 11, ...body });
  assert.equal(payslip({ token }).data.slip, null);
  shop.finalize('2026-11');
  const { slip } = payslip({ token, staffId: HANAKO }).data; // 他人の ID を送っても自分の分
  assert.equal(slip.staffId, ICHIRO);
  assert.equal(slip.netPay, 206806);
  assert.equal(slip.payDate, '2026-12-25');
  assert.equal(slip.rateMonth, '2026年04月分から');
  assert.equal(payslip({}).loginRequired, true);
  assert.equal(shop.staff('payroll/month', { year: 2026, month: 11, token }).loginRequired, true);
});

test('月給・標準報酬月額を変えても、前の月は変える前の額で計算する', () => {
  const shop = november();
  const update = values => shop.admin('staff/update', { staffId: ICHIRO, ...values });
  assert.match(update({ monthlySalary: 280000 }).error, /何月分/);
  assert.equal(update({ monthlySalary: 280000, standardMonthly: 280000, payFromMonth: '2026-12' }).success, true);
  const { slip } = shop.payroll('2026-11');
  assert.equal(slip.baseSalary, 260000);
  assert.equal(slip.standardMonthly, 260000);
  const terms = ym => shop.gas.evaluate(`JSON.stringify(payTermsFor_(readSheetRows_(SHEETS.PAY_HISTORY), readSheetRows_(SHEETS.STAFF_MASTER)[0], '${ym}'))`);
  assert.equal(JSON.parse(terms('2026-12')).monthlySalary, 280000);
});

test('対象者: 入社前の人は出ない。退職した人は最後の月まで出る', () => {
  const shop = november();
  shop.addStaff({ staff_id: HANAKO, name: '見本 花子', email: 'hanako@example.com', hire_date: '2026-12-01', monthly_salary: 200000 });
  const ids = ym => shop.admin('payroll/month', { year: Number(ym.slice(0, 4)), month: Number(ym.slice(5)) }).data.items.map(x => x.slip.staffId);
  assert.deepEqual(ids('2026-11'), [ICHIRO]);
  assert.deepEqual(ids('2026-12'), [ICHIRO, HANAKO]);
  shop.setStaff(ICHIRO, { status: 'inactive', retire_date: '2026-11-30' });
  assert.deepEqual(ids('2026-11'), [ICHIRO]);
  assert.deepEqual(ids('2026-12'), [HANAKO]);
});

test('終わっていない月・未承認の出勤簿・承認待ちの申請があれば確定できない', () => {
  const shop = november({ applications: [['overtime', 'pending', { actualStart: '10:00', actualEnd: '19:00' }]] });
  assert.match(shop.finalize('2026-11').error, /承認待ちの申請/);
  shop.now('2026-11-30 21:00');
  assert.match(shop.finalize('2026-11').error, /まだ終わっていません/);
  const draft = createShop();
  normalNovember(draft);
  draft.gas.setSheet('月次提出', [draft.gas.values('月次提出')[0], [ICHIRO, '', '2026-11', '承認待ち', '2026-12-01T00:00:00.000Z', '', '', '', '']]);
  assert.match(draft.finalize('2026-11').error, /まだ承認されていません/);
});

test('決まりの入力: 法律の上限を超える組み合わせは登録できない', () => {
  const shop = createShop({ settings: null });
  assert.match(shop.settings({ annualHolidays: 52 }).error, /週 44 時間/); // 313 日 × 8 時間 > 2,294 時間
  assert.match(shop.settings({ dailyMinutes: 600 }).error, /変形労働時間制/);
  assert.match(shop.settings({ variableHours: undefined }).error, /変形労働時間制/);
  assert.equal(shop.settings({ annualHolidays: 79 }).success, true); // 286 日 × 8 時間 = 2,288 時間
});

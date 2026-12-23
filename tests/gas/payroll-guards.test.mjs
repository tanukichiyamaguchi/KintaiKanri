// 給与計算の守りのテスト: 書き方の間違い・登録もれ・食い違いを、0 円や推測で計算しないで知らせる。
// 期待値は手計算（1 時間あたりの賃金はちょうど 1,500 円 = 1 分 25 円）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createShop, november, weekdays, messages, ICHIRO, HANAKO, TABLES } from './shop.mjs';

const NAME = '試験 一郎';
const FULL = '10:00-19:00';
const WORKED = ['10:00', '19:00'];
const off = list => Object.fromEntries(list.map(d => [d, null]));
const texts = (issues, level) => messages({ issues }, level);
const has = (issues, level, pattern) => assert.ok(texts(issues, level).some(m => pattern.test(m)),
  `${level} に ${pattern} がありません: ${issues.map(x => `[${x.level}] ${x.message}`).join(' / ')}`);
/** 確認事項が何もなく、確定できる。 */
const clean = (shop, id = ICHIRO) => {
  assert.deepEqual(shop.payroll('2026-11', id).issues, []);
  assert.deepEqual(shop.finalize('2026-11', id), { success: true, data: { finalized: 1 } });
};

// ------------------------------------------------------------
// 対象者・スタッフの登録
// ------------------------------------------------------------

test('在籍の期間から外れた人でも、その月に勤怠があれば一覧に出して知らせる', () => {
  const issuesOf = values => {
    const shop = november();
    shop.setStaff(ICHIRO, values);
    return shop.payroll('2026-11').issues;
  };
  has(issuesOf({ hire_date: '2027-01-05' }), 'error', /入社日より前、または退職日より後に出勤/); // 年の打ち間違い
  has(issuesOf({ status: 'inactive', retire_date: '2026-10-31' }), 'error', /入社日より前、または退職日より後に出勤/);
});

test('スタッフIDか日付が正しくない勤怠の行・同じスタッフIDの 2 行目があれば確定できない', () => {
  const monthError = edit => {
    const shop = november();
    edit(shop);
    const { monthIssues } = shop.payroll('2026-11');
    assert.equal(shop.finalize('2026-11').success, false);
    return texts(monthIssues, 'error').join();
  };
  assert.match(monthError(shop => shop.work('2026-11', 's100001', { 7: WORKED })), /勤怠_202611 に、スタッフIDか日付が正しくない行/);
  assert.match(monthError(shop => {
    shop.work('2026-11', ICHIRO, { 7: WORKED });
    shop.setCell('勤怠_202611', 22, '日付', '2026-12-07');
  }), /勤怠_202611 に、スタッフIDか日付が正しくない行.*2026-12-07/);
  // 日付のセルが、日付ではなく文字になっている
  for (const date of ['2026-11-07(土)', '2026-11-07 出勤', '2026-11-31', "'2026/11/07", '11月7日', '']) {
    assert.match(monthError(shop => {
      shop.work('2026-11', ICHIRO, { 7: WORKED });
      shop.setCell('勤怠_202611', 22, '日付', date);
    }), /勤怠_202611 に、スタッフIDか日付が正しくない行/, date);
  }
  assert.match(monthError(shop => shop.addStaff({ staff_id: ICHIRO, name: '試験 二郎', email: 'jiro@example.com' })), /同じスタッフIDの行が 2 つ以上.*: 試験 二郎/);
});

test('在籍か退職かが分からない人がいれば確定できない（黙って一覧から外さない）', () => {
  for (const status of ['休職', '在籍中', '']) {
    const shop = november();
    shop.addStaff({ staff_id: HANAKO, name: '見本 花子', email: 'hanako@example.com', hire_date: '2026-05-01', monthly_salary: 240000, status });
    has(shop.payroll('2026-11').monthIssues, 'error', /ステータスが「在籍」でも「退職」でもない人がいます.*: 見本 花子$/);
    assert.equal(shop.finalize('2026-11').success, false);
  }
});

test('在籍していない月の歩合があれば確定できない', () => {
  const shop = november();
  shop.addStaff({ staff_id: HANAKO, name: '見本 花子', email: 'hanako@example.com', hire_date: '2026-05-01', status: 'inactive', retire_date: '2026-10-31' });
  shop.addRow(TABLES.incentives, { staff_id: HANAKO, name: '見本 花子', item_name: '店販', amount: 3000 });
  has(shop.payroll('2026-11').monthIssues, 'error', /歩合_202611 に、この月の給与計算の対象でない人の行.*: 見本 花子/);
});

test('読み取れない退職日・雇用保険の書き方・15 歳になっていない生年月日は、確定できない', () => {
  const issuesOf = values => {
    const shop = november();
    shop.setStaff(ICHIRO, values);
    return shop.payroll('2026-11').issues;
  };
  has(issuesOf({ retire_date: '11月末' }), 'error', /退職日を読み取れません/);
  has(issuesOf({ employment_enrollment: '加入なし' }), 'error', /「雇用保険」は/);
  has(issuesOf({ birth_date: '2026-04-10' }), 'error', /15 歳になっていません/);
  const shop = november({ tax: null });
  shop.setStaff(ICHIRO, { employment_enrollment: ' 未加入 ' });
  assert.equal(shop.payroll('2026-11').slip.employmentInsurance, 0);
});

test('退職した後にまた入社した人の、前に在籍していた月には「変わっています」と出さない', () => {
  const shop = november();
  shop.finalize('2026-11');
  shop.setStaff(ICHIRO, { hire_date: '2027-03-01' });
  const { finalized, issues, slip } = shop.payroll('2026-11');
  assert.equal(finalized, true);
  assert.equal(slip.netPay, 206806);
  assert.deepEqual(issues, []);
  // 月の最後の日の入社なら、その月の人なので、金額が変わることを知らせる
  shop.setStaff(ICHIRO, { hire_date: '2026-11-30' });
  has(shop.payroll('2026-11').issues, 'warning', /確定した後に、勤怠・月給・税額などが変わっています/);
});

// ------------------------------------------------------------
// 決まり・保険料率・税額・支払日
// ------------------------------------------------------------

test('保険料率・給与設定: 支援金が空・同じ月が 2 行・読めない月があれば、どれを使うか推測しない', () => {
  const rates = { health_insurance_rate: 4.925, child_support_rate: 0.115, nursing_insurance_rate: 0.81, pension_rate: 9.15, employment_insurance_rate: 0.5 };
  const monthError = rows => {
    const shop = november();
    rows.forEach(row => shop.addRow(TABLES.rates, { ...rates, ...row }));
    return [texts(shop.payroll('2026-11').monthIssues, 'error').join(), shop];
  };
  assert.match(monthError([{ effective_date: '2026-10', child_support_rate: '' }])[0], /2026-10 分からの登録.*子ども・子育て支援金/);
  assert.match(monthError([{ effective_date: '来月から' }])[0], /保険料率.*適用開始月を読み取れない/);
  const [error, shop] = monthError([{ effective_date: '2026-10' }, { effective_date: '2026-10', health_insurance_rate: 5 }]);
  assert.match(error, /保険料率.*2026-10 分からの行が 2 つ以上/);
  // 設定の画面で保存し直すと 1 行になる
  const saved = shop.admin('payroll/rates/save', { effectiveMonth: '2026-10', health: 4.925, childSupport: 0.115, nursing: 0.81, pension: 9.15, employment: 0.5 });
  assert.equal(saved.success, true);
  assert.equal(shop.gas.rows('保険料率').length, 1);
  clean(shop);

  const twice = november();
  twice.addRow(TABLES.settings, { effective_month: '2026-04', annual_holidays: 120, daily_work_minutes: 480, variable_hours: 'なし' });
  assert.match(texts(twice.payroll('2026-11').monthIssues, 'error').join(), /給与設定.*2026-04 分からの行が 2 つ以上/);
});

test('支援金は、2026 年 4 月分からは 0% では登録できない。その前の月分は 0% でよい', () => {
  const save = effectiveMonth => createShop().admin('payroll/rates/save', {
    effectiveMonth, health: 4.955, childSupport: 0, nursing: 0.8, pension: 9.15, employment: 0.55,
  });
  assert.match(save('2027-03').error, /子ども・子育て支援金/);
  assert.equal(save('2025-04').success, true);
});

test('税額: マイナスや小数があれば止める。調べた額が分からない税額は知らせる', () => {
  const cell = (column, value) => {
    const shop = november();
    shop.setCell('税額_202611', 1, column, value);
    return shop.payroll('2026-11').issues;
  };
  has(cell('所得税', -5000), 'error', /所得税・住民税が入力されていません/);
  has(cell('住民税', 1000.5), 'error', /所得税・住民税が入力されていません/);
  has(cell('課税対象額', ''), 'warning', /調べたものか分かりません/);
});

test('課税の対象になる額が 0 円の月でも、税額を入れた後の変化が分かる', () => {
  const shop = november({ tax: null });
  shop.setStaff(ICHIRO, { monthly_salary: 1, standard_monthly: '未加入', employment_enrollment: '未加入' });
  shop.setStaff(ICHIRO, { monthly_salary: 260000 });
  assert.equal(shop.tax('2026-11', ICHIRO, 0, 0, { taxableAmount: 0 }).success, true);
  has(shop.payroll('2026-11').issues, 'warning', /社会保険料を引いた後の額が 0 円から 260,000 円に変わっています/);
});

test('支払日: 対象の月より前・1 年以上後は断る。同じ月の分は、先に確定した人の支払日にそろえる', () => {
  const shop = november();
  const finalize = payDate => shop.admin('payroll/finalize', {
    year: 2026, month: 11, payDate, staff: [{ staffId: ICHIRO, netPay: 206806 }],
  });
  assert.equal(shop.payroll('2026-11').payDate, '2026-12-25');
  assert.match(finalize('2026-10-31').error, /支払日/);
  assert.match(finalize('2027-11-01').error, /支払日/);
  assert.equal(finalize('2026-12-10').success, true);
  assert.equal(shop.payroll('2026-11').payDate, '2026-12-10');
  assert.equal(shop.payroll('2026-10').payDate, '2026-11-25');
});

test('同じ人を 2 回送っても、二重に確定しない', () => {
  const shop = november();
  const one = { staffId: ICHIRO, netPay: 206806 };
  assert.equal(shop.admin('payroll/finalize', { year: 2026, month: 11, payDate: '2026-12-25', staff: [one, one] }).success, false);
  assert.equal(shop.gas.hasSheet('給与_202611'), false);
});

// ------------------------------------------------------------
// 欠勤・遅刻・早退
// ------------------------------------------------------------

test('シフト表に「欠勤」と書けば、申請がなくても 1 日分を引く', () => {
  const absent = { 25: '欠勤', 26: '欠勤', 27: '欠勤' };
  const { slip, issues } = november({ shift: absent, work: off([25, 26, 27]) }).payroll('2026-11');
  assert.equal(slip.absenceDays, 3);
  assert.equal(slip.absenceDeduction, 36000);
  assert.equal(slip.netPay, 260000 - 36000 - 36894 - 1120 - 15000); // 健保・支援金・厚年 36,894、雇用保険 224,000 × 0.5%
  assert.deepEqual(texts(issues, 'error'), []);
  has(issues, 'warning', /欠勤 3 日分を基本給から引いています/);
  // 出勤の記録があるのに「欠勤」
  has(november({ shift: { 4: '欠勤' } }).payroll('2026-11').issues, 'error', /欠勤の日に、出勤の記録があります: 11\/4/);
});

test('承認された欠勤の日のシフトを書き換えても消しても、引く額は変わらない', () => {
  const month = (cell, { retire, days, shift = {}, work = {} }) => {
    const shop = createShop({ settings: { prorationMethod: 'hours' } });
    const plan = { ...weekdays('2026-11', FULL), ...shift };
    const worked = { ...weekdays('2026-11', WORKED), ...work, ...off(days) };
    if (retire) for (let d = retire + 1; d <= 30; d++) worked[d] = null;
    if (cell !== undefined) days.forEach(d => { plan[d] = cell; });
    shop.shift('2026-11', { [NAME]: plan });
    shop.work('2026-11', ICHIRO, Object.fromEntries(Object.entries(worked).filter(([, v]) => v)));
    days.forEach(d => shop.application(ICHIRO, `2026-11-${String(d).padStart(2, '0')}`, 'absence', 'approved'));
    if (retire) shop.setStaff(ICHIRO, { status: 'inactive', retire_date: `2026-11-${retire}` });
    return shop.payroll('2026-11').slip.grossPay;
  };
  for (const cell of [undefined, '欠勤', '', '10:00-19:00(仮)']) {
    // 11/20 に退職。12 日・96 時間働いた分 = 96 × 1,500 円
    assert.equal(month(cell, { retire: 20, days: [18, 19, 20] }), 144000, `退職の月・セル「${cell}」`);
    // 週 6 日・48 時間のシフトの月に 1 日欠勤（44 時間を超える 4 時間は残業）
    const six = { shift: { 7: FULL, 14: FULL, 21: FULL, 28: FULL }, work: { 7: WORKED, 14: WORKED, 21: WORKED, 28: WORKED } };
    assert.equal(month(cell, { days: [9], ...six }), 276500, `週 6 日・セル「${cell}」`);
  }
});

test('短いシフトの日の欠勤は、申請に残っている予定の時間だけ引く', () => {
  const { slip } = november({
    shift: { 4: '欠勤' }, work: { 4: null }, applications: [['absence', 'approved', { plannedStart: '10:00', plannedEnd: '15:00' }]],
  }).payroll('2026-11');
  assert.equal(slip.absenceMinutes, 300);
  assert.equal(slip.absenceDeduction, 7500);
});

test('欠勤・遅刻が承認された後にシフトを休み・別の時刻に変えたら、引いていないことを知らせる', () => {
  const absence = november({ shift: { 4: '休' }, work: { 4: null }, applications: [['absence', 'approved']] }).payroll('2026-11');
  assert.equal(absence.slip.absenceDeduction, 0);
  has(absence.issues, 'warning', /シフト表では休みになっています.*: 11\/4/);
  const late = november({
    shift: { 4: '10:40-19:00' }, work: { 4: ['10:40', '19:00'] },
    applications: [['late_arrival', 'approved', { reasonType: 'personal', actualStart: '10:40', actualEnd: '19:00' }]],
  }).payroll('2026-11');
  assert.equal(late.slip.lateEarlyDeduction, 0);
  has(late.issues, 'warning', /承認された遅刻・早退が、シフト表の予定と合いません.*: 11\/4（遅刻）/);
});

test('働かなかった時間が 10 分以内なら、承認された遅刻でも引かない', () => {
  const minutes = clockOut => november({
    work: { 4: ['10:20', clockOut] },
    applications: [['late_arrival', 'approved', { reasonType: 'personal', actualStart: '10:20', actualEnd: clockOut }]],
  }).payroll('2026-11').slip.lateEarlyMinutes;
  assert.equal(minutes('19:10'), 0); // 10 分だけ少ない
  assert.equal(minutes('19:09'), 11);
});

// ------------------------------------------------------------
// シフト表の書き方・組み方
// ------------------------------------------------------------

test('シフト表のセル: いろいろな書き方を読み、打ち間違いは読めないと知らせる', () => {
  const shop = createShop();
  const read = text => shop.gas.call('parseShiftCell_', text);
  for (const text of ['10:00-19:00', '10:00〜19:00', '10:00～19:00', '10:00 – 19:00', '１０：００－１９：００', '10:00ー19:00', '10:00‐19:00', ' 10:00-19:00 ']) {
    assert.deepEqual([read(text).startTime, read(text).endTime, read(text).parseError], ['10:00', '19:00', undefined], text);
  }
  assert.deepEqual([read('9:30-14:00').startTime, read('18:00-27:00').endTime], ['09:30', '27:00']);
  // 境目: 開始は 23:59 まで、終了は翌日 5:59（29:59）まで、長さは 1 分から 15 時間未満
  for (const [text, start, end] of [['23:59-29:59', '23:59', '29:59'], ['10:59-19:59', '10:59', '19:59'], ['10:00-10:01', '10:00', '10:01'], ['10:00-24:59', '10:00', '24:59'], ['0:00-0:30', '00:00', '00:30']]) {
    assert.deepEqual([read(text).startTime, read(text).endTime, read(text).parseError], [start, end, undefined], text);
  }
  assert.deepEqual([read('10:00-19:00(仮)').isTentative, read('10:00-19:00（仮）').isTentative], [true, true]);
  for (const text of ['休', '休み', 'お休み', '休日', '公休', '定休', '定休日', '希望休', '希休', '×', '✕', 'x', 'X', '-', '－', 'ー', '―', 'OFF', 'off', '有給', '年休']) {
    assert.equal(read(text).isOff, true, text);
  }
  assert.equal(read('有給').isPaidLeave, true);
  assert.equal(read('欠勤').isAbsence, true);
  for (const text of ['10:00-9:00', '10:00-10:00', '10:60-19:00', '10:00-19:60', '24:00-29:00', '20:00-30:00', '10:00-25:00', '10-19', '早番', '10:00-19:00 早番']) {
    assert.equal(read(text).parseError, text, text);
    assert.equal(read(text).isOff, false, text);
  }
  assert.equal(read(''), null);
});

test('予定を読み取れない日に出勤していれば確定できない。出勤していなければ知らせる', () => {
  for (const cell of ['', '早番', '10:00-19:00(仮)']) {
    const issues = work => november({ shift: { 4: cell }, work }).payroll('2026-11').issues;
    has(issues({}), 'error', /シフト表の予定を読み取れない日に出勤しています.*: 11\/4/);
    has(issues({ 4: null }), 'warning', /シフト表が空欄か仮のまま、または書き方を読み取れません.*: 11\/4/);
  }
});

test('シフト表がない・本人の列がない・日付が抜けている・同じ日が 2 つあるときは、確定できない', () => {
  const none = november();
  none.gas.evaluate(`__book.deleteSheet(__book.getSheetByName('シフト_202611'))`);
  has(none.payroll('2026-11').monthIssues, 'error', /シフト_202611 がないため/);

  const noColumn = november();
  noColumn.shift('2026-11', { '見本 花子': weekdays('2026-11', FULL) });
  has(noColumn.payroll('2026-11').issues, 'error', /シフト表に、予定が 1 日も書かれていません/);

  const edit = change => {
    const shop = november();
    const table = [['日付', '曜日', NAME], ...Array.from({ length: 30 }, (_, i) => [`11/${i + 1}`, '', weekdays('2026-11', FULL)[i + 1] ?? '休'])];
    change(table);
    shop.gas.setSheet('シフト_202611', table);
    return shop.payroll('2026-11');
  };
  assert.deepEqual(edit(table => table.push(['合計', '', '21 日'], ['', '', 'メモ'])).monthIssues, []); // 日付のない行は数えない
  has(edit(table => { table[14][0] = '11月14日'; table.splice(20, 1); }).monthIssues, 'error', /A 列に、行がないか、読み取れない日付があります.*: 11\/14、11\/20/);
  const doubled = edit(table => table.push(['11/18', '', '休']));
  has(doubled.monthIssues, 'error', /同じ日の予定が 2 つあります.*: 試験 一郎 11\/18/);
  has(doubled.issues, 'error', /シフト表の予定を読み取れない日に出勤しています.*: 11\/18（10:00-19:00・休）/);
  has(edit(table => table.forEach((row, i) => row.push(i ? '休' : '試験　一郎'))).monthIssues, 'error', /同じ日の予定が 2 つあります/);
  assert.deepEqual(edit(table => table.push(['11/18', '', FULL])).monthIssues, []); // 同じ予定なら迷わない
});

test('月初の週にかかる前の月の日に誤りがあれば確定できない。前の月が確定済みなら知らせるだけ', () => {
  const december = () => {
    const shop = november({ now: '2027-01-10 12:00' });
    shop.shift('2026-12', { [NAME]: weekdays('2026-12', FULL) });
    shop.work('2026-12', ICHIRO, weekdays('2026-12', WORKED));
    return shop;
  };
  const shop = december();
  assert.deepEqual(texts(shop.payroll('2026-12').issues, 'error').filter(m => /前の月/.test(m)), []);
  shop.setCell('勤怠_202611', 21, '退勤', ''); // 11/30（月）
  has(shop.payroll('2026-12').issues, 'error', /前の月の勤怠に、直すことが残っています.*: 11\/30/);
  const done = december();
  assert.equal(done.finalize('2026-11').success, true);
  done.setCell('勤怠_202611', 21, '退勤', '');
  has(done.payroll('2026-12').issues, 'warning', /前の月の勤怠に、直すことが残っています.*: 11\/30/);

  // だれの分か・いつの分か分からない行。12 月の計算に関係しないと分かる 11/2 の行では止めない
  const monthErrors = (row, column, value) => {
    const shop = december();
    shop.setCell('勤怠_202611', row, column, value);
    return texts(shop.payroll('2026-12').monthIssues, 'error');
  };
  const lost = /^勤怠_202611 に、スタッフIDか日付が正しくない行があります（この月の計算に入っていません。.*: .*202\d-1/;
  assert.match(monthErrors(21, 'スタッフID', 'S999999').join(), lost);
  assert.match(monthErrors(21, '日付', '2026-11-30(月)').join(), lost);
  assert.match(monthErrors(1, '日付', '2026-11-02(月)').join(), lost); // 日付を読めなければ、関係するかどうかも分からない
  for (const mistake of ['2025-11-30', '2026-10-30', '2027-11-30']) assert.match(monthErrors(21, '日付', mistake).join(), lost); // 年か月の打ち間違い
  assert.deepEqual(monthErrors(1, 'スタッフID', 'S999999'), []);
  // 12 月の最初の週は、11/29（日）から
  const withStranger = day => {
    const shop = december();
    shop.work('2026-11', 'S999999', { [day]: WORKED });
    return texts(shop.payroll('2026-12').monthIssues, 'error');
  };
  assert.match(withStranger(29).join(), lost);
  assert.deepEqual(withStranger(28), []);
});

test('1 日が日曜日の月は、前の月の行の誤りを気にしない。前の月のシートにある、この月の日付の行は、計算に入れずに知らせる', () => {
  const shop = november(); // 2026/11/1 は日曜日
  shop.work('2026-10', 'S999999', { 31: WORKED });
  clean(shop);
  // 11/7 に働いた行を 10 月のシートに書いたのか、10/7 の打ち間違いかは、分からない
  shop.work('2026-10', ICHIRO, { 7: WORKED });
  shop.setCell('勤怠_202610', 2, '日付', '2026-11-07');
  const { slip: november2, monthIssues: found } = shop.payroll('2026-11');
  assert.equal(november2.grossPay, 260000);
  assert.deepEqual(texts(found, 'error'), ['勤怠_202610 に、スタッフIDか日付が正しくない行があります（この月の計算に入っていません。直すか、行を消してください）: S100001 2026-11-07']);
  assert.equal(shop.finalize('2026-11').success, false);
  // この月のシートに、前の月の日付で書かれた行は、確定できない誤りとして知らせる。二重には数えない
  const december = createShop({ now: '2027-01-10 12:00' });
  december.shift('2026-11', { [NAME]: weekdays('2026-11', FULL) });
  december.work('2026-11', ICHIRO, weekdays('2026-11', WORKED));
  december.shift('2026-12', { [NAME]: weekdays('2026-12', FULL) });
  december.work('2026-12', ICHIRO, { ...weekdays('2026-12', WORKED), 5: WORKED });
  december.setCell('勤怠_202612', 5, '日付', '2026-11-29'); // 12/5 のつもりの行
  const { slip, monthIssues } = december.payroll('2026-12');
  assert.deepEqual([slip.overtimeMinutes, slip.grossPay], [0, 260000]);
  assert.match(texts(monthIssues, 'error').join(), /勤怠_202612 に、スタッフIDか日付が正しくない行/);
});

test('前の月のシフト表に、この人の予定が見つからなければ確定できない（氏名を変えて、前の月の分を直し忘れたときなど）', () => {
  // 11/29（日・休み）と 11/30〜12/4 に 8 時間ずつ。週 44 時間を超えた 4 時間は、12/4 の所定の中なので割増の 25% だけ
  const shop = createShop({ now: '2027-01-10 12:00' });
  const rename = (sheet, from, to) => {
    const column = shop.gas.values(sheet)[0].indexOf(from) + 1;
    shop.gas.evaluate(`void __book.getSheetByName('${sheet}').getRange(1, ${column}).setValue('${to}')`);
  };
  const month = () => {
    const { slip, issues } = shop.payroll('2026-12');
    return [slip.overtimePay, texts(issues, 'error').filter(m => /シフト_202611/.test(m))];
  };
  shop.shift('2026-11', { [NAME]: { ...weekdays('2026-11', FULL), 29: '休' } });
  shop.work('2026-11', ICHIRO, { ...weekdays('2026-11', WORKED), 29: WORKED });
  shop.shift('2026-12', { [NAME]: weekdays('2026-12', FULL) });
  shop.work('2026-12', ICHIRO, weekdays('2026-12', WORKED));
  shop.approveMonth(ICHIRO, '2026-12');
  shop.tax('2026-12', ICHIRO, 5000, 10000);
  assert.deepEqual(month(), [1500, []]);

  const lost = 'シフト_202611 に、この人の予定が見つかりません（この月の最初の週の、残業の計算に使います）。氏名を変えたときは、前の月のシフト表の氏名も直してください';
  shop.setStaff(ICHIRO, { name: '見本 一郎' });
  rename('シフト_202612', NAME, '見本 一郎');
  assert.deepEqual(month()[1], [lost]);
  assert.match(shop.finalize('2026-12').error, /シフト_202611 に、この人の予定が見つかりません/);
  rename('シフト_202611', NAME, '見本 一郎');
  assert.deepEqual(month(), [1500, []]);

  // シート名を変えたときも、この人に前の月の勤怠があれば知らせる。なければ（アプリを使い始めた月など）、知らせない
  shop.gas.evaluate(`void __book.getSheetByName('シフト_202611').setName('シフト_202611（前）')`);
  assert.deepEqual(month()[1], [lost]);
  shop.gas.evaluate(`__book.deleteSheet(__book.getSheetByName('勤怠_202611'))`);
  shop.addStaff({ staff_id: HANAKO, name: '見本 花子' });
  shop.work('2026-11', HANAKO, { 30: WORKED });
  shop.work('2026-11', ICHIRO, { 30: ['', ''] });
  assert.deepEqual(month()[1], []);
  // 12 月に入社した人には、前の月の予定は要らない
  shop.gas.evaluate(`void __book.getSheetByName('シフト_202611（前）').setName('シフト_202611')`);
  rename('シフト_202611', '見本 一郎', NAME);
  assert.deepEqual(month()[1], [lost]);
  shop.setStaff(ICHIRO, { hire_date: '2026-12-01' });
  assert.deepEqual(month()[1], []);
  assert.equal(shop.finalize('2026-12').success, true);
});

test('変形労働時間制の月は、暦月ごとに数えるので、前の月のシフト表に予定がなくても確定できる', () => {
  const shop = november({ settings: { variableHours: true }, now: '2027-01-10 12:00' });
  shop.shift('2026-12', { '見本 一郎': weekdays('2026-12', FULL) });
  shop.work('2026-12', ICHIRO, weekdays('2026-12', WORKED));
  shop.approveMonth(ICHIRO, '2026-12');
  shop.setStaff(ICHIRO, { name: '見本 一郎' }); // 11 月のシフト表は、前の氏名のまま
  shop.tax('2026-12', ICHIRO, 5000, 10000);
  const { slip, issues } = shop.payroll('2026-12');
  assert.deepEqual([slip.netPay, texts(issues, 'error')], [206806, []]);
  assert.equal(shop.finalize('2026-12').success, true);
});

test('有給の日のシフトに時刻が残っていれば、その長さを所定として数える', () => {
  // 週 44 時間ちょうどのシフト（11/11 と 11/18 だけ 4 時間）。短い日に有給を取っても、ほかの日に所定外は付かない
  const saturdays = { 14: FULL, 21: FULL };
  const month = cell => {
    const shop = november({
      shift: { ...saturdays, 11: cell, 18: cell }, work: { 11: null, 18: null, 14: WORKED, 21: WORKED },
    });
    ['2026-11-11', '2026-11-18'].forEach(date => shop.paidLeave(ICHIRO, date));
    return shop.payroll('2026-11');
  };
  const kept = month('10:00-14:00');
  assert.equal(kept.slip.extraMinutes, 0);
  assert.equal(kept.slip.grossPay, 260000);
  const replaced = month('有給'); // もとの長さが分からない
  assert.equal(replaced.slip.extraMinutes, 480);
  has(replaced.issues, 'warning', /有給の日を 1 日の所定労働時間で数えたため.*: 11\/14、11\/21/);
});

test('短いシフトの日の有給: 確認事項の案内どおりに直すと、所定外手当が消えて確定できる', () => {
  // 11/8〜11/14 の週は、11/11（水）だけ 4 時間のシフトで、合わせて 44 時間
  const shop = november({ shift: { 11: '有給', 14: FULL }, work: { 11: null, 14: WORKED } });
  shop.admin('paid-leave/overview'); // シフト表の「有給」を登録する
  const { slip, issues } = shop.payroll('2026-11');
  assert.equal(slip.grossPay, 266000);
  has(issues, 'warning', /シフト表をもとの時刻に戻してから「有給休暇」の画面を開き、有給が取り消されていたら登録し直してください/);
  shop.gas.evaluate(`void __book.getSheetByName('シフト_202611').getRange(12, 3).setValue('10:00-14:00')`);
  shop.admin('paid-leave/overview');
  assert.equal(shop.payroll('2026-11').slip.paidLeaveDays, 0); // シフト表から登録された有給は、取り消される
  assert.equal(shop.admin('paid-leave/register', { staffId: ICHIRO, leaveDate: '2026-11-11' }).success, true);
  shop.admin('paid-leave/overview');
  assert.deepEqual([shop.payroll('2026-11').slip.grossPay, shop.payroll('2026-11').slip.paidLeaveDays], [260000, 1]);
  clean(shop);
});

test('歩合がある月に有給があれば、有給の日の歩合の分が入っていないことを知らせる', () => {
  const shop = november({ shift: { 4: '有給' }, work: { 4: null } });
  shop.paidLeave(ICHIRO, '2026-11-04');
  shop.tax('2026-11', ICHIRO, 5000, 10000, { incentives: [{ name: '店販', amount: 20000 }] });
  has(shop.payroll('2026-11').issues, 'warning', /歩合がある月に、有給が 1 日あります/);
});

test('変形労働時間制: 7 日すべて働いた週の土曜（法定休日）のシフトは、週の枠に入れない', () => {
  // 11/8（日）〜11/14（土）は毎日 7 時間（10:00〜17:45、休憩 45 分）のシフトで、実際は 8 時間ずつ働いた
  const days = [8, 9, 10, 11, 12, 13, 14];
  const month = saturday => november({
    settings: { variableHours: true },
    shift: { ...Object.fromEntries(days.map(d => [d, '10:00-17:45'])), 14: saturday },
    work: Object.fromEntries(days.map(d => [d, WORKED])),
  }).payroll('2026-11').slip;
  for (const saturday of ['10:00-17:45', '休']) {
    assert.equal(month(saturday).legalHolidayMinutes, 480);
    assert.equal(month(saturday).overtimeMinutes, 240); // 日〜金の 48 時間 − 44 時間
    assert.equal(month(saturday).grossPay, 286700);
  }
});

test('変形労働時間制: シフトの合計が、在籍した日数で計算した上限を超えたら知らせる', () => {
  const long = Object.fromEntries([1, 2, 3, 4, 5, 8, 9, 10, 11, 12, 15, 16, 17, 18, 19, 22, 23, 24, 25].map(d => [d, '10:00-21:00'])); // 190 時間 > 188.6 時間
  const rest = Object.fromEntries(Object.keys(weekdays('2026-11', 1)).filter(d => !long[d]).map(d => [d, '休']));
  const issuesOf = values => {
    const shop = november({ settings: { variableHours: true }, shift: { ...long, ...rest } });
    shop.setStaff(ICHIRO, values);
    return shop.payroll('2026-11').issues;
  };
  has(issuesOf({}), 'warning', /シフトの合計が、変形労働時間制の上限.*超えています$/);
  // 11/15 入社: 在籍 16 日の上限 100.6 時間に対して 90 時間。11/12 退職: 12 日の上限 75.4 時間に対して 100 時間
  assert.equal(texts(issuesOf({ hire_date: '2026-11-15' }), 'warning').some(m => /変形労働時間制の上限/.test(m)), false);
  has(issuesOf({ status: 'inactive', retire_date: '2026-11-12' }), 'warning', /変形労働時間制の上限.*月の途中の入社・退職/);
});

test('変形労働時間制の「あり」「なし」が変わった月は、前の月から続く週の数え方を確かめるように知らせる', () => {
  // 12/1 は火曜なので、11/29（日）・30（月）が 12 月の最初の週に入る
  const warned = (settings, { lastWeek = { 30: WORKED }, ym = '2026-12' } = {}) => {
    const shop = createShop({ now: '2027-02-10 12:00', settings: null });
    settings.forEach(x => assert.equal(shop.settings(x).success, true));
    shop.shift('2026-11', { [NAME]: { 30: FULL } });
    shop.work('2026-11', ICHIRO, lastWeek);
    shop.shift('2026-12', { [NAME]: weekdays('2026-12', FULL) });
    shop.work('2026-12', ICHIRO, weekdays('2026-12', WORKED));
    shop.shift('2027-01', { [NAME]: weekdays('2027-01', FULL) });
    return texts(shop.payroll(ym).issues, 'warning').map(m => m.match(/「あり」「なし」が、前の月と違います。前の月から続く週（(.*?) に出勤）/)?.[1]).filter(x => x !== undefined);
  };
  const [no, yes] = [{ variableHours: false }, { variableHours: true }];
  const december = settings => ({ effectiveMonth: '2026-12', ...settings });
  assert.deepEqual(warned([no, december(yes)]), ['11/30']);
  assert.deepEqual(warned([yes, december(no)]), ['11/30']);
  assert.deepEqual(warned([yes]), []);
  assert.deepEqual(warned([december(yes)]), []); // 11 月分の決まりがなければ、12 月分の決まりで数える
  assert.deepEqual(warned([no, december(yes)], { lastWeek: {} }), []); // 前の月の日に出勤していない
  assert.deepEqual(warned([no, december(yes)], { ym: '2027-01' }), []); // 変わったのは 12 月
});

test('お店の決まりと合わないシフトは、手当の計算の前提を知らせる', () => {
  const warningsOf = (options, pattern) => has(november(options).payroll('2026-11').issues, 'warning', pattern);
  // 設定は 1 日 7 時間。8 時間のシフトの分は、所定外手当を付けていない
  warningsOf({ settings: { dailyMinutes: 420 } }, /「1 日の所定労働時間」より長いシフトが 21 日あります/);
  // 全員 8 時間の設定で、いつも 6 時間のシフト
  const six = weekdays('2026-11', '10:00-16:00');
  warningsOf({ shift: six, work: weekdays('2026-11', ['10:00', '16:00']) }, /シフトがすべて、設定の「1 日の所定労働時間」より短い人です/);
  // 月の半ばで予定がなくなっている（退職日の登録もれなど）
  const late = Object.keys(weekdays('2026-11', 1)).map(Number).filter(d => d > 13);
  warningsOf({ shift: Object.fromEntries(late.map(d => [d, '休'])), work: off(late) }, /1 か月平均の半分より少ない/);
});

test('欠勤が多く、引いた後の基本給が働いた時間の賃金より少なくなる月は知らせる', () => {
  // 12 月は平日が 23 日（184 時間）で、1 か月平均の 173.3 時間より長い
  const shop = createShop({ now: '2027-01-10 12:00' });
  const days = Object.keys(weekdays('2026-12', 1)).map(Number);
  shop.shift('2026-12', { [NAME]: { ...weekdays('2026-12', FULL), ...Object.fromEntries(days.slice(3).map(d => [d, '欠勤'])) } });
  shop.work('2026-12', ICHIRO, Object.fromEntries(days.slice(0, 3).map(d => [d, WORKED])));
  has(shop.payroll('2026-12').issues, 'warning', /欠勤を引いた後の基本給が、出勤した時間の賃金（36,000 円）より少なく/);
});

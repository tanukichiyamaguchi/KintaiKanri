// 給与計算の境目のテスト: ちょうどの値・今日の分・空欄・余分な行・確定した後の変化。
// 期待値は手計算（1 時間あたりの賃金はちょうど 1,500 円 = 1 分 25 円）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createShop, november, weekdays, messages, ICHIRO, HANAKO, TABLES } from './shop.mjs';

const NAME = '試験 一郎';
const FULL = '10:00-19:00';
const WORKED = ['10:00', '19:00'];
const fill = (days, value) => Object.fromEntries(days.map(d => [d, value]));
const weekdayList = ym => Object.keys(weekdays(ym, 1)).map(Number);
const issuesOf = (options, staff) => {
  const shop = november(options);
  if (staff) shop.setStaff(ICHIRO, staff);
  return shop.payroll('2026-11').issues.map(x => [x.level, x.message]);
};
const about = (issues, text) => issues.filter(x => x[1].includes(text)).map(x => x[1]);

// ------------------------------------------------------------
// 1 日の判定
// ------------------------------------------------------------

test('今日の分は、打刻の途中でも、記録がまだなくても、誤りにしない。次の日になったら知らせる', () => {
  const later = fill(weekdayList('2026-11').filter(d => d > 16), null);
  const about16 = work => ['2026-11-16 15:00', '2026-11-17 09:00'].map(now => {
    const shop = november({ now: '2026-11-16 15:00', work: { ...later, 16: work }, tax: null });
    shop.now(now);
    return about(shop.payroll('2026-11').issues.map(x => [x.level, x.message]), '11/16');
  });
  assert.deepEqual(about16(['10:00', '']), [[], ['出勤か退勤の時刻が入っていません: 11/16']]);
  assert.deepEqual(about16(null),
    [[], ['シフトでは出勤の日ですが、出勤の記録も申請もありません（欠勤なら、シフト表に「欠勤」と書いてください）: 11/16']]);
});

test('在籍していない日は、出勤か退勤だけの打刻でも知らせる', () => {
  const stray = day2 => about(issuesOf({ work: { 2: day2, 3: null } }, { hire_date: '2026-11-04' }), '入社日より前');
  const found = ['入社日より前、または退職日より後に出勤の記録があります: 11/2'];
  assert.deepEqual([stray(WORKED), stray(['10:00', '']), stray(['', '19:00']), stray(null)], [found, found, found, []]);
});

test('出勤か退勤だけの行は、実労働分の列に数字が残っていても、働いた時間に数えない', () => {
  for (const column of ['出勤', '退勤']) {
    const shop = november();
    shop.setCell('勤怠_202611', 1, column, '');
    shop.setCell('勤怠_202611', 1, '実労働分', 480);
    const { slip, issues } = shop.payroll('2026-11');
    assert.equal(slip.workMinutes, 20 * 480, column);
    assert.deepEqual(about(issues.map(x => [x.level, x.message]), '時刻が入っていません'), ['出勤か退勤の時刻が入っていません: 11/2']);
  }
});

test('シフト表の「欠勤(仮)」は、まだ欠勤とみなさない', () => {
  const { slip, issues } = november({ shift: { 4: '欠勤(仮)' }, work: { 4: null } }).payroll('2026-11');
  assert.deepEqual([slip.absenceDays, slip.absenceDeduction], [0, 0]);
  assert.deepEqual(messages({ issues }), ['シフト表が空欄か仮のまま、または書き方を読み取れません（欠勤かどうかを確認できません）: 11/4（欠勤(仮)）']);
});

test('承認待ちの欠勤は、まだ引かない。承認を待っていることだけを知らせる', () => {
  const { slip, issues } = november({ work: { 4: null }, applications: [['absence', 'pending']] }).payroll('2026-11');
  assert.deepEqual([slip.absenceMinutes, slip.absenceDeduction], [0, 0]);
  assert.deepEqual(messages({ issues }), ['承認待ちの申請があります: 11/4']);
});

test('休憩: 手動で直していないのにシートの分数が自動と違えば、自動で計算して知らせる', () => {
  const breakOf = minutes => {
    const { slip, issues } = november({ work: { 4: ['10:00', '19:00', minutes] } }).payroll('2026-11');
    assert.equal(slip.workMinutes, 21 * 480);
    return issues.map(x => [x.level, x.message.split(': ')[1]]);
  };
  assert.deepEqual([60, ''].map(breakOf), [[], []]);
  assert.deepEqual(breakOf(45), [['warning', '11/4（シート 45分・自動 60分）']]);
  assert.deepEqual(breakOf('1時間'), [['warning', '11/4（シート 読み取れない値・自動 60分）']]);
  // 手動の休憩は、そのまま使う。法律の時間より 1 分でも短ければ知らせる
  assert.deepEqual(about(issuesOf({ work: { 4: ['10:00', '19:00', 59, '', true] } }), '休憩が'),
    ['休憩が法律の時間（6 時間を超えたら 45 分、8 時間を超えたら 60 分）より短い日があります: 11/4（59分）']);
});

test('休憩だけが予定より短い日: 休憩相違が承認されていれば、その分は「残業の申請が承認されていません」と知らせない', () => {
  // 予定は 10:00-19:00（休憩 60 分）
  const unapproved = (work, status, actualBreak, more = []) => about(issuesOf({
    work: { 4: work }, applications: [...(status ? [['break_deviation', status, { plannedBreak: 60, actualBreak }]] : []), ...more],
  }), '残業・シフト外勤務').map(m => m.split(': ')[1]).join();
  const short = ['10:00', '19:00', 30, '', true]; // 実働 510 分
  assert.equal(unapproved(short, 'approved', 30), '');
  assert.equal(unapproved(short, 'approved', 0), '');
  assert.deepEqual([unapproved(short), unapproved(short, 'rejected', 30)], ['11/4（30分）', '11/4（30分）']);
  assert.deepEqual([unapproved(short, 'approved', 45), unapproved(short, 'approved', 90), unapproved(short, 'approved')],
    ['11/4（15分）', '11/4（30分）', '11/4（30分）']); // 承認した休憩より短い・承認した休憩が予定より長い・分数が書いていない
  const long = ['10:00', '20:00', 30, '', true]; // 残業 60 分と、休憩の 30 分
  assert.equal(unapproved(long, 'approved', 30), '11/4（60分）');
  assert.equal(unapproved(long, 'approved', 30, [['overtime', 'approved', { overtimeMinutes: 90 }]]), '');
  // 承認の後に、休憩を予定どおりの 60 分か 45 分に直した日は、今の休憩で比べる（残業は 19:30 までの 30 分）
  assert.equal(unapproved(['10:00', '19:30', 60, '', true], 'approved', 30), '11/4（30分）');
  assert.equal(unapproved(['10:00', '19:30', 45, '', true], 'approved', 30), '11/4（30分）');
  // 自動の休憩が 60 分から 45 分に変わって、予定（18:50 まで）より 5 分長く働いた計算になる日も同じ。長くいた分だけを知らせる
  const auto = end => about(issuesOf({ shift: { 4: '10:00-18:50' }, work: { 4: ['10:00', end] } }), '残業・シフト外勤務').join();
  assert.equal(auto('18:40'), '');
  assert.match(auto('19:10'), /: 11\/4（20分）$/);
  // 知らせなくても、手当は計算に入っている（1,500 円 × 1.25 × 30 分）
  const { slip } = november({ work: { 4: short }, applications: [['break_deviation', 'approved', { actualBreak: 30 }]] }).payroll('2026-11');
  assert.deepEqual([slip.overtimeMinutes, slip.overtimePay], [30, 938]);
});

test('時刻がなく実労働分だけの行には、休憩についての注意を出さない', () => {
  const shop = november({ tax: null });
  shop.gas.evaluate(`(function () {
    const sheet = getAttendanceSheet(2026, 11);
    sheet.appendRow(toTableRow_({ headers: getHeaderRow_(sheet) }, { date: '2026-11-07', staff_id: '${ICHIRO}', work_minutes: 500, break_minutes: 30 }));
  })()`);
  shop.tax('2026-11', ICHIRO, 5000, 10000);
  assert.deepEqual(messages(shop.payroll('2026-11')), [
    '出勤・退勤の時刻がなく、実労働分だけが入っています（勤怠シートの行を確認してください）: 11/7（500分）',
    '残業・シフト外勤務の申請が承認されていません（働いた時間なので、手当は計算に入れています）: 11/7（500分）',
  ]);
});

test('計算に影響した日の説明: 法定休日労働・シフト外勤務・所定外・時刻変更・理由の区分がない遅刻', () => {
  const daysOf = options => {
    const { days, issues } = november(options).payroll('2026-11');
    return [days.map(x => [Number(x.date.slice(8)), x.note]), messages({ issues })];
  };
  assert.deepEqual(daysOf({ work: { 1: WORKED, 7: WORKED } })[0], [
    [1, 'シフト外勤務・所定外480分'], [6, '残業240分'], [7, '法定休日労働・シフト外勤務'],
  ]);
  const actual = (actualStart, actualEnd, more) => ({ actualStart, actualEnd, ...more });
  // 時刻変更・シフト外勤務が承認されていれば、予定より長くても「申請が承認されていません」とは出さない
  assert.deepEqual(daysOf({ work: { 4: ['12:00', '21:30'] }, applications: [['shift_change', 'approved', actual('12:00', '21:30')]] }),
    [[[4, '時刻変更・残業30分']], []]);
  assert.deepEqual(daysOf({ work: { 7: WORKED }, applications: [['extra_work', 'approved', actual('10:00', '19:00'), 7]] }),
    [[[7, 'シフト外勤務・残業240分・所定外240分']], []]);
  assert.deepEqual(daysOf({ work: { 4: ['11:00', '19:00', 60, '', true] }, applications: [['late_arrival', 'approved', actual('11:00', '19:00')]] }),
    [[[4, '遅刻60分（理由区分なし）']], ['予定より短い勤務があります（個人都合の遅刻・早退として承認されていないため、控除していません）: 11/4（60分）']]);
});

test('休憩も長かった日は、遅刻として承認された分だけを引き、残りは引かずに知らせる', () => {
  const { slip, issues } = november({
    work: { 4: ['10:30', '19:00', 90, '', true] }, // 実働 7 時間 = 60 分の不足
    applications: [['late_arrival', 'approved', { reasonType: 'personal', actualStart: '10:30', actualEnd: '19:00' }]],
  }).payroll('2026-11');
  assert.deepEqual([slip.lateEarlyMinutes, slip.lateEarlyDeduction], [30, 750]);
  assert.deepEqual(issues.map(x => [x.level, x.message]),
    [['warning', '予定より短い勤務があります（個人都合の遅刻・早退として承認されていないため、控除していません）: 11/4（30分）']]);
});

test('申請の時刻と勤怠の時刻を比べるのは、承認されていて、時刻が書いてある申請だけ', () => {
  const times = { actualStart: '10:00', actualEnd: '21:00' };
  assert.deepEqual(issuesOf({ applications: [['overtime', 'rejected', times]] }), []);
  assert.deepEqual(issuesOf({ work: { 4: ['10:30', '19:00', 60, '', true] }, applications: [['late_arrival', 'approved', { reasonType: 'personal' }]] }), []);
});

test('有給の日のシフトが空欄でも、計算は止まらずに知らせる', () => {
  const shop = november({ shift: { 4: '' }, work: { 4: null } });
  shop.paidLeave(ICHIRO, '2026-11-04');
  const { slip, issues } = shop.payroll('2026-11');
  assert.equal(slip.grossPay, 260000);
  assert.deepEqual(issues.map(x => [x.level, x.message]),
    [['warning', '有給の日が、シフト表では有給にも出勤の日にもなっていません（もともと休みの日には、有給は使えません）: 11/4（記入なし）']]);
});

test('在籍していない日に承認済みの有給があれば、日数に数えず、入社日・退職日との食い違いとして確定を止める', () => {
  const stray = (staff, work) => {
    const shop = november({ work: { 20: null, ...work } });
    shop.setStaff(ICHIRO, staff);
    shop.paidLeave(ICHIRO, '2026-11-20');
    const seen = () => {
      const { slip, issues } = shop.payroll('2026-11');
      return [slip.paidLeaveDays, about(issues.map(x => [x.level, x.message]), '承認済みの有給')];
    };
    assert.deepEqual(seen(), [1, []]); // 入社日・退職日の当日
    ['2026-11-19', '2026-11-24'].forEach(date => shop.paidLeave(ICHIRO, date));
    shop.paidLeave(ICHIRO, '2026-11-25', 'rejected');
    const [paidLeaveDays, found] = seen();
    assert.equal(paidLeaveDays, 2);
    assert.match(shop.finalize('2026-11').error, /入社日より前、または退職日より後に、承認済みの有給があります/);
    return found;
  };
  const text = '入社日より前、または退職日より後に、承認済みの有給があります（入社日・退職日と、「有給休暇」の画面の有給の、間違っているほうを直してください）: ';
  assert.deepEqual(stray({ retire_date: '2026-11-20' }, fill([19, 23, 24, 25, 26, 27, 30], null)), [text + '11/24']);
  assert.deepEqual(stray({ hire_date: '2026-11-20' }, fill(weekdayList('2026-11').filter(d => d < 20 || d === 24 || d === 25), null)), [text + '11/19']);
});

test('入り直した人: 前に勤めていたときの有給が前の月の最後の週にあっても、入り直した月の給与は確定できる。前の月の画面では知らせる', () => {
  const shop = createShop({ now: '2027-01-12 12:00' });
  shop.setStaff(ICHIRO, { hire_date: '2026-12-02' }); // 11/30 まで勤めて、12/2 に入り直した
  shop.shift('2026-11', { [NAME]: { 30: '有給' } });
  shop.shift('2026-12', { [NAME]: weekdays('2026-12', FULL, [1]) });
  shop.work('2026-12', ICHIRO, weekdays('2026-12', WORKED, [1]));
  shop.paidLeave(ICHIRO, '2026-11-30');
  shop.approveMonth(ICHIRO, '2026-12');
  shop.tax('2026-12', ICHIRO, 5000, 10000);
  assert.deepEqual(shop.payroll('2026-12').issues.filter(x => x.level === 'error' || x.message.includes('前の月')), []);
  assert.equal(shop.finalize('2026-12').success, true);
  assert.equal(about(shop.payroll('2026-11').issues.map(x => [x.level, x.message]), '承認済みの有給があります').length, 1);
});

test('在籍していない日の記録で一覧に出た人には、確定できない理由を必ず出す（同じ日の行が 2 つ・読み取れない日付の有給）', () => {
  const early = november({ work: { 2: null, 3: null, 4: ['', '', 0, 'メモ'] } });
  early.work('2026-11', ICHIRO, { 4: WORKED }); // 2 行目にだけ、入社日の前の日の出勤がある
  early.setStaff(ICHIRO, { hire_date: '2026-11-05' });
  assert.deepEqual(about(early.payroll('2026-11').issues.map(x => [x.level, x.message]), '2 行以上'), ['同じ日の勤怠が 2 行以上あります: 11/4']);
  assert.match(early.finalize('2026-11').error, /同じ日の勤怠が 2 行以上あります/);

  const left = november();
  left.addStaff({ staff_id: HANAKO, name: '見本 花子', email: 'hanako@example.com', hire_date: '2026-01-05', retire_date: '2026-10-31', status: 'inactive', monthly_salary: 208000 });
  left.gas.appendRow('有給休暇', ['row-1', HANAKO, '見本 花子', '2026-10-01', '2026-11-12(木)', '承認', '', '']);
  assert.equal(about(left.payroll('2026-11', HANAKO).issues.map(x => [x.level, x.message]), '出勤も有給も 1 日もありません').length, 1);

  // 12/2 に入社した人の 11/30（12 月の最初の週に入る日）に、同じ日の行が 2 つある。時刻のある行がなければ、
  // 11 月の一覧には出ないので（理由を見られない）、12 月も止めない
  const december = second => {
    const shop = createShop({ now: '2027-01-12 12:00' });
    shop.setStaff(ICHIRO, { hire_date: '2026-12-02' });
    shop.shift('2026-12', { [NAME]: weekdays('2026-12', FULL, [1]) });
    shop.work('2026-12', ICHIRO, weekdays('2026-12', WORKED, [1]));
    [['', '', 0, 'メモ'], second].forEach(times => shop.work('2026-11', ICHIRO, { 30: times }));
    const of = (ym, text) => about((shop.payroll(ym).issues ?? []).map(x => [x.level, x.message]), text);
    return [of('2026-11', '2 行以上'), of('2026-12', '前の月の勤怠に')];
  };
  assert.deepEqual(december(WORKED), [['同じ日の勤怠が 2 行以上あります: 11/30'],
    ['前の月の勤怠に、直すことが残っています（この月の最初の週の、残業の判定に使います）: 11/30']]);
  assert.deepEqual(december(['', '']), [[], []]);
  // 在籍している日は、時刻のない行だけでも誤りにする（どちらの行を使うか分からないため）
  const employed = november({ work: { 4: ['', '', 0, 'メモ'] } });
  employed.work('2026-11', ICHIRO, { 4: ['', ''] });
  assert.deepEqual(about(employed.payroll('2026-11').issues.map(x => [x.level, x.message]), '2 行以上'), ['同じ日の勤怠が 2 行以上あります: 11/4']);
});

test('前の日の勤務が終わる（翌日の時刻に退勤する）前に出勤している日があれば、時間が二重になるので確定できない', () => {
  const text = '前の日の退勤（翌日の時刻）より前に、出勤しています（重なった時間が二重にならないよう、どちらかの時刻を直してください）: ';
  const overlap = (work, lastDayOfOctober) => {
    const shop = november({ work });
    if (lastDayOfOctober) shop.work('2026-10', ICHIRO, { 31: lastDayOfOctober });
    const found = about(shop.payroll('2026-11').issues.map(x => [x.level, x.message]), '前の日の退勤');
    if (found.length) assert.match(shop.finalize('2026-11').error, /前の日の退勤（翌日の時刻）より前に、出勤しています/);
    return found;
  };
  assert.deepEqual(overlap({ 4: ['10:00', '01:30'], 5: ['01:29', '10:00'] }), [text + '11/5']);
  assert.deepEqual(overlap({ 4: ['10:00', '01:30'], 5: ['01:29', ''] }), [text + '11/5']);
  assert.deepEqual(overlap({ 4: ['10:00', '01:30'], 5: ['01:30', '10:00'] }), []); // 終わった時刻からの出勤は、重ならない
  assert.deepEqual(overlap({ 4: ['10:00', '19:00'], 5: ['01:00', '10:00'] }), []); // 前の日は、その日のうちに退勤
  assert.deepEqual(overlap({ 4: ['10:00', '01:30'], 5: null }), []); // 次の日は出勤していない
  assert.deepEqual(overlap({ 4: ['10:00', '05:30'], 5: ['05:00', '14:00'] }), []); // 前の日の時刻の誤りとして知らせる
  // 11 月 1 日は日曜日。前の日（10 月 31 日）は、残業の計算には使わない前の週だが、重なりは確かめる
  assert.deepEqual(overlap({ 1: ['00:30', '09:00'] }, ['15:00', '01:00']), [text + '11/1']);
  assert.deepEqual(overlap({ 1: ['01:00', '09:00'] }, ['15:00', '01:00']), []);
});

// ------------------------------------------------------------
// ちょうどの金額・日付
// ------------------------------------------------------------

test('歩合の割増もちょうど 50 銭は切り上げる。差引支給額が 0 円なら確定できる', () => {
  // 総労働 168 時間・深夜 5 時間: 336 ÷ 168 × 5 × 0.25 = 2.5 円
  const night = november({ shift: { 4: '18:00-03:00' }, work: { 4: ['18:00', '03:00'] } });
  night.tax('2026-11', ICHIRO, 5000, 10000, { incentives: [{ name: '店販', amount: 336 }] });
  assert.equal(night.payroll('2026-11').slip.incentivePremium, 3);

  const zero = november({ tax: [211806, 10000] }); // 260,000 − 健保など 36,894 − 雇用 1,300 = 221,806
  assert.equal(zero.payroll('2026-11').slip.netPay, 0);
  assert.equal(zero.finalize('2026-11').success, true);
});

test('支給が 0 円の月は、税額を調べる額も 0 円（マイナスにしない）', () => {
  const absent = weekdays('2026-11', '欠勤');
  const { slip } = november({ shift: { ...absent, 29: '欠勤' }, work: weekdays('2026-11', null) }).payroll('2026-11');
  assert.deepEqual([slip.absenceDeduction, slip.grossPay, slip.taxableAmount], [260000, 0, 0]); // 22 日 = 264,000 円でも、基本給まで
});

test('標準報酬月額の一覧は 50 等級。未登録のときの仮の額は、月給 + 交通費がちょうど間なら上の等級', () => {
  const steps = [[58, 10, 5], [104, 6, 2], [118, 8, 5], [160, 10, 5], [220, 20, 9], [410, 30, 11], [750, 40, 3], [880, 50, 4], [1090, 60, 6]];
  const grades = steps.flatMap(([from, step, count]) => Array.from({ length: count }, (_, i) => (from + step * i) * 1000));
  assert.equal(grades.length, 50);
  assert.deepEqual(JSON.parse(createShop().gas.evaluate('JSON.stringify(STANDARD_MONTHLY_GRADES)')), grades);

  const month = values => {
    const shop = november();
    shop.setStaff(ICHIRO, { standard_monthly: '', ...values });
    return shop.payroll('2026-11');
  };
  assert.equal(month({ monthly_salary: 250000 }).slip.standardMonthly, 260000);
  assert.equal(month({ monthly_salary: 249999 }).slip.standardMonthly, 240000);
  assert.equal(month({ monthly_salary: 245000, transportation: 5000 }).slip.standardMonthly, 260000);
  assert.deepEqual(messages(month({ monthly_salary: 250000 }), 'error'),
    ['標準報酬月額が登録されていません（スタッフ管理）。仮に 260,000 円として社会保険料を計算しています']);
  const none = month({ monthly_salary: 0 });
  assert.deepEqual(messages(none, 'error'), ['月給が登録されていません（スタッフ管理）', '標準報酬月額が登録されていません（スタッフ管理）']);
  assert.equal(none.slip.netPay, undefined);
  // 給与計算の決まりがなく、金額を出せない月は「仮に計算しています」と書かない
  const undecided = november({ settings: null, tax: null });
  undecided.setStaff(ICHIRO, { standard_monthly: '' });
  assert.equal(messages(undecided.payroll('2026-11'), 'error')[0], '標準報酬月額が登録されていません（スタッフ管理）');
});

test('厚生年金の上限（標準報酬 65 万円）を超える人は、上限が上がる予定の 2027 年 9 月分からは確定できない', () => {
  const shop = createShop({ now: '2027-10-10 12:00' });
  shop.admin('payroll/rates/save', { effectiveMonth: '2027-04', health: 4.95, childSupport: 0.12, nursing: 0.81, pension: 9.15, employment: 0.5 });
  const month = (ym, standard_monthly) => {
    shop.setStaff(ICHIRO, { standard_monthly });
    const result = shop.payroll(ym);
    return [result.slip.pension, messages(result, 'error').filter(m => m.includes('厚生年金の標準報酬月額の上限')).length];
  };
  // 650,000 × 9.15% = 59,475 円
  assert.deepEqual([month('2027-08', 680000), month('2027-09', 650000), month('2027-09', 680000)], [[59475, 0], [59475, 0], [59475, 1]]);
});

test('70 歳になる月より前と、社会保険に入っていない人の月の途中の入社は、止めない', () => {
  assert.deepEqual(issuesOf({}, { birth_date: '1956-12-15' }), []); // 12/14 に 70 歳
  const shop = november({ work: fill(weekdayList('2026-11').filter(d => d < 18), null), tax: null });
  shop.setStaff(ICHIRO, { hire_date: '2026-11-18', standard_monthly: '未加入' });
  shop.tax('2026-11', ICHIRO, 5000, 10000);
  const { issues } = shop.payroll('2026-11');
  // 月の途中からの人に、「半分より少ない」とは出さない（在籍した日数が短いだけなので）
  assert.deepEqual(issues, [{ level: 'warning', message: '入社日 11/18 のため、基本給を日割りしています（交通費は日割りしていません）' }]);
});

test('15 歳になるのは誕生日の前日。それより前の月は、生年月日の間違いとみなす', () => {
  const young = birth_date => about(issuesOf({}, { birth_date }), '15 歳').length;
  assert.deepEqual([young('2011-12-01'), young('2011-12-02')], [0, 1]); // 11/30 と 12/1 に 15 歳
});

test('交通費が空欄なら 0 円。その月に 1 日も在籍していなければ、金額を出さない', () => {
  assert.deepEqual(issuesOf({}, { transportation: '' }), []);
  const noCommute = november();
  noCommute.setStaff(ICHIRO, { transportation: '' });
  assert.deepEqual([noCommute.payroll('2026-11').slip.transportation, noCommute.payroll('2026-11').slip.netPay], [0, 206806]);
  const slipOf = (hire_date, work) => {
    const shop = november({ work });
    shop.setStaff(ICHIRO, { hire_date });
    return shop.payroll('2026-11').slip;
  };
  assert.deepEqual([slipOf('2026-12-01').baseSalary, slipOf('2026-12-01').netPay], [undefined, undefined]);
  assert.equal(slipOf('2026-11-30', fill(weekdayList('2026-11').slice(0, -1), null)).baseSalary, 8667); // 260,000 ÷ 30 日
});

test('日割りの説明には、月の途中になった入社日・退職日だけを書く', () => {
  const reasonOf = (hire_date, retire_date) => {
    const outside = weekdayList('2026-11').filter(d => d < Number(hire_date.slice(8)) || d > Number(retire_date.slice(8)));
    const shop = november({ work: fill(outside, null) });
    shop.setStaff(ICHIRO, { hire_date, retire_date, status: 'inactive' });
    return about(shop.payroll('2026-11').issues.map(x => [x.level, x.message]), '日割り')[0].split(' のため')[0];
  };
  assert.equal(reasonOf('2026-11-13', '2026-11-30'), '入社日 11/13');
  assert.equal(reasonOf('2026-11-01', '2026-11-20'), '退職日 11/20');
  assert.equal(reasonOf('2026-11-04', '2026-11-20'), '入社日 11/4・退職日 11/20');
});

test('欠勤が半分以上の月の注意: 半分ちょうどから出し、働いた分より多く払う月には出さない', () => {
  // 11/29（日）も出勤のシフトにすると 22 日 = 176 時間。1 か月平均の 173.3 時間より長い
  const warned = (absentDays, { sunday = FULL, salary = 260000 } = {}) => {
    const days = [...weekdayList('2026-11'), ...(sunday ? [29] : [])].sort((a, b) => a - b);
    const absent = days.slice(0, absentDays);
    const shop = november({ shift: { ...(sunday && { 29: sunday }), ...fill(absent, '欠勤') }, work: { ...(sunday && { 29: WORKED }), ...fill(absent, null) } });
    shop.setStaff(ICHIRO, { monthly_salary: salary });
    return about(shop.payroll('2026-11').issues.map(x => [x.level, x.message]), '欠勤が半分以上').map(m => m.match(/（([\d,]+) 円）/)[1]);
  };
  assert.deepEqual([warned(11), warned(10)], [['132,000'], []]); // 11 日 × 12,000 円 > 260,000 − 132,000
  assert.deepEqual(warned(11, { sunday: null }), []); // 21 日のうち 11 日: 128,000 円 > 10 日 × 12,000 円
  assert.deepEqual(warned(12, { salary: 250000 }), ['115,384']); // 10 日 = 115,384.6 円
});

test('税額: 未入力なら、入力されていないことだけを知らせる。年末調整の欄が空なら 0 円', () => {
  assert.deepEqual(issuesOf({ tax: null }), [['error', '所得税・住民税が入力されていません（0 以上の数字で入れてください）']]);
  assert.deepEqual(november({ tax: null }).payroll('2026-11').inputs,
    { entered: false, incentives: [], incomeTax: 0, residentTax: 0, yearEndAdjustment: 0, incentive: 0 });
  const shop = november();
  shop.setCell('税額_202611', 1, '年末調整', '');
  const { slip, issues } = shop.payroll('2026-11');
  assert.deepEqual([issues, slip.yearEndAdjustment, slip.netPay], [[], 0, 206806]);
});

// ------------------------------------------------------------
// シフトの組み方
// ------------------------------------------------------------

test('シフトの長さの注意は、出勤した日だけで、1 日でも出す', () => {
  // 1 日の所定 7 時間の設定で、4 日だけ 8 時間のシフト
  const seven = weekdays('2026-11', '10:00-17:45');
  const one = issuesOf({
    settings: { dailyMinutes: 420 }, shift: { ...seven, 4: FULL }, work: { ...weekdays('2026-11', ['10:00', '17:45', 45]), 4: WORKED },
  });
  assert.deepEqual(one, [['warning', '設定の「1 日の所定労働時間」より長いシフトが 1 日あります。シフトの時間（8 時間まで）は基本給に含むとして、所定外手当を付けていません']]);
  // 10 時間のシフトの日を欠勤した月: その日の残業はない
  assert.deepEqual(about(issuesOf({ shift: { 4: '10:00-21:00' }, work: { 4: null }, applications: [['absence', 'approved']] }), '8 時間を超えるシフト'), []);
  // 短いシフトが 1 日あるだけなら、注意は出さない
  assert.deepEqual(issuesOf({ shift: { 4: '10:00-16:45' }, work: { 4: ['10:00', '16:45', 45] } }), []);
});

test('予定が 1 か月平均の半分より少ないお知らせは、半分ちょうどなら出さない', () => {
  // 1 か月平均 173 時間 20 分 = 10,400 分。10 日 × 8 時間 = 4,800 分に、11/16 の分を足す
  const warned = cell => {
    const rest = weekdayList('2026-11').filter(d => d > 16);
    const [start, end] = cell === '休' ? [] : cell.split('-');
    return about(issuesOf({ shift: { ...fill(rest, '休'), 16: cell }, work: { ...fill(rest, null), 16: start ? [start, end] : null } }), '1 か月平均の半分').length;
  };
  assert.deepEqual([warned('10:00-17:25'), warned('10:00-17:24'), warned('10:00-13:20')], [0, 1, 1]); // 5,200 分・5,199 分・5,000 分
  const off = issuesOf({ shift: weekdays('2026-11', '休'), work: weekdays('2026-11', null) });
  assert.deepEqual(off, [['error', '出勤も有給も 1 日もありません。1 か月働いていない月は、このアプリでは確定できません']]);
});

test('変形労働時間制の上限の注意は、週 44 時間 × 30 日 ÷ 7（11,314 分）を 1 分でも超えたら出す', () => {
  const saturdays = cell => ({ 7: FULL, 14: FULL, 21: cell }); // 23 日 × 480 = 11,040 分 ＋ 21 日の分
  const warned = cell => about(issuesOf({ settings: { variableHours: true }, shift: saturdays(cell) }), '変形労働時間制の上限').length;
  assert.deepEqual([warned('10:00-14:34'), warned('10:00-14:35')], [0, 1]); // 274 分・275 分
});

test('変形労働時間制: 「有給」「欠勤」とだけ書いた日も、週の枠と月の上限に、1 日の所定労働時間で入れる', () => {
  // 11/8〜11/14 は月〜土に 8 時間ずつ（週 48 時間）のシフト。11/9（月）を休み、休みの日曜 11/8 に 8 時間働いた
  const others = [2, 3, 4, 5, 10, 11, 12, 13, 16, 17, 18, 19, 23, 24, 25, 26, 30];
  const idle = weekdayList('2026-11').filter(d => d !== 9 && !others.includes(d));
  const month = (cell, leave, { days = [], work = {}, staff } = {}) => {
    const shop = november({
      settings: { variableHours: true },
      shift: { ...fill(idle, '休'), ...fill(days, FULL), 14: FULL, 9: cell },
      work: { ...fill(idle, null), ...fill(days, WORKED), 8: WORKED, 9: null, 14: WORKED, ...work },
      applications: [['extra_work', 'approved', {}, 8]],
    });
    if (leave) shop.paidLeave(ICHIRO, '2026-11-09');
    if (staff) shop.setStaff(ICHIRO, staff);
    return shop.payroll('2026-11');
  };
  const pay = ({ slip }) => [slip.overtimeMinutes, slip.extraMinutes, slip.absenceMinutes];
  // 週の枠は 48 時間。働いたのも 48 時間なので、残業（1.25 倍）ではなく所定外（1 倍）
  assert.deepEqual(pay(month(FULL, true)), [0, 480, 0]);
  assert.deepEqual(pay(month('有給', true)), [0, 480, 0]);
  assert.deepEqual(pay(month('欠勤', false)), [0, 480, 480]);
  // 11/13 に退職したら、11/14 に残っているシフトは枠に入れない: 枠は 44 時間で、11/8〜11/13 に 48 時間働いたので 4 時間が残業
  const left = { status: 'inactive', retire_date: '2026-11-13' };
  assert.deepEqual(pay(month(FULL, false, { work: { 9: WORKED, 14: null }, staff: left })), [240, 480, 0]);

  // 月の上限（11,314 分）との比べ方も同じ: 24 日のシフトは 11,520 分、23 日なら 11,040 分
  const text = '変形労働時間制の上限';
  const full = [6, 20, 27, 7, 21];
  const warned = (cell, leave, days) => about(month(cell, leave, { days }).issues.map(x => [x.level, x.message]), text).length;
  assert.deepEqual([warned(FULL, true, full), warned('有給', true, full), warned('欠勤', false, full)], [1, 1, 1]);
  assert.deepEqual([warned(FULL, true, full.slice(1)), warned('有給', true, full.slice(1))], [0, 0]);
});

test('有給の日の長さが分からないせいで所定外が付いたときだけ、日付を出して知らせる', () => {
  const text = '有給の日を 1 日の所定労働時間で数えたため';
  const pushed = (options, leaveDays) => {
    const shop = november(options);
    leaveDays.forEach(date => shop.paidLeave(ICHIRO, date));
    const { issues, slip } = shop.payroll('2026-11');
    return [slip.extraMinutes, about(issues.map(x => [x.level, x.message]), text).map(m => m.split(': ')[1])];
  };
  // 9〜14 日の週は 48 時間のシフト（44 時間を超えた 4 時間は所定に入らない）
  const long = { 14: FULL };
  assert.deepEqual(pushed({ shift: { ...long, 9: '有給' }, work: { 9: null, 14: WORKED } }, ['2026-11-09']), [240, ['11/14']]);
  assert.deepEqual(pushed({ shift: long, work: { 9: null, 14: WORKED } }, ['2026-11-09']), [240, []]); // 有給の日のもとの時刻が残っている
  assert.deepEqual(pushed({ shift: { ...long, 9: '欠勤', 25: '有給' }, work: { 9: null, 14: WORKED, 25: null } }, ['2026-11-25']), [240, []]); // 有給は別の週
  // 変形労働時間制は月の総枠（11,314 分）で数える。24 日 × 480 分なので、最後の 30 日に付く
  const six = { 7: FULL, 14: FULL, 21: FULL };
  assert.deepEqual(pushed({
    settings: { variableHours: true }, shift: { ...six, 4: '有給' }, work: { 4: null, 7: WORKED, 14: WORKED, 21: WORKED },
  }, ['2026-11-04']), [206, ['11/30']]);

  // 月初の週に前の月の有給があるとき: 12/5（土）に付く。変形なら、前の月の有給は関係しない
  const december = variableHours => {
    const shop = createShop({ now: '2027-01-10 12:00', settings: { variableHours } });
    const days = Array.from({ length: 31 }, (_, i) => i + 1).filter(d => variableHours ? (d + 1) % 7 !== 0 : d === 5 || weekdays('2026-12', 1)[d]); // 12/6 が日曜
    shop.shift('2026-11', { [NAME]: { 30: '有給' } });
    shop.paidLeave(ICHIRO, '2026-11-30');
    shop.shift('2026-12', { [NAME]: fill(days, FULL) });
    shop.work('2026-12', ICHIRO, fill(days, WORKED));
    return about(shop.payroll('2026-12').issues.map(x => [x.level, x.message]), text).map(m => m.split(': ')[1]);
  };
  assert.deepEqual([december(false), december(true)], [['12/5'], []]);
});

test('1 か月すべて有給で、シフトの時刻が 1 つもない人に、「シフトが短い人です」とは出さない', () => {
  const shop = november({ shift: weekdays('2026-11', '有給'), work: weekdays('2026-11', null) });
  weekdayList('2026-11').forEach(d => shop.paidLeave(ICHIRO, `2026-11-${String(d).padStart(2, '0')}`));
  assert.deepEqual(shop.payroll('2026-11').issues, []);
});

test('月初の週に入らない前の月の誤りは、この月の計算を止めない', () => {
  const shop = november({ now: '2027-01-10 12:00', work: { 28: WORKED } });
  shop.shift('2026-12', { [NAME]: weekdays('2026-12', FULL) });
  shop.work('2026-12', ICHIRO, weekdays('2026-12', WORKED));
  const before = () => about(shop.payroll('2026-12').issues.map(x => [x.level, x.message]), '前の月の勤怠');
  shop.setCell('勤怠_202611', shop.gas.rows('勤怠_202611').findIndex(r => r['日付'].startsWith('2026-11-28')) + 1, '退勤', ''); // 前の週の土曜
  assert.deepEqual(before(), []);
});

test('月初の週にかかる前の月のシフトは、この月の「長いシフト」「知らない名前」のお知らせに入れない', () => {
  const shop = createShop({ now: '2027-01-10 12:00' });
  shop.shift('2026-11', { [NAME]: { 30: '10:00-21:00' }, '試験 二郎': {} });
  shop.shift('2026-12', { [NAME]: weekdays('2026-12', FULL) });
  shop.work('2026-11', ICHIRO, { 30: ['10:00', '21:00'] });
  shop.work('2026-12', ICHIRO, weekdays('2026-12', WORKED));
  shop.approveMonth(ICHIRO, '2026-12');
  shop.tax('2026-12', ICHIRO, 5000, 10000);
  const { issues, monthIssues } = shop.payroll('2026-12');
  assert.deepEqual([monthIssues, issues], [[], []]);
});

test('シフトを休みに変えた日の欠勤は、申請に予定の時刻が残っていても引かない', () => {
  const planned = { plannedStart: '10:00', plannedEnd: '19:00' };
  const { slip } = november({ shift: { 4: '休' }, work: { 4: null }, applications: [['absence', 'approved', planned]] }).payroll('2026-11');
  assert.deepEqual([slip.absenceDays, slip.absenceDeduction], [0, 0]);
  // シフトが出勤の日のままなら、「休みになっています」とは出さない
  assert.deepEqual(issuesOf({ work: { 4: null }, applications: [['absence', 'approved', planned]] }),
    [['warning', '欠勤 1 日分を基本給から引いています。会社の都合で休ませた日なら、引けません']]);
});

// ------------------------------------------------------------
// シートの行・列
// ------------------------------------------------------------

test('シフト表: 1 日と月末の行がなければ知らせる。別の月の日付の行・知らない名前は 1 回だけ知らせる', () => {
  const monthIssues = change => {
    const shop = november();
    const table = [['日付', '曜日', NAME, '試験 二郎'],
      ...Array.from({ length: 30 }, (_, i) => [`11/${i + 1}`, '', weekdays('2026-11', FULL)[i + 1] ?? '休', '休'])];
    change(table);
    shop.gas.setSheet('シフト_202611', table);
    return shop.payroll('2026-11').monthIssues.map(x => [x.level, x.message]);
  };
  const stranger = ['warning', 'シフト表の名前が、スタッフの氏名と一致しません: 試験 二郎'];
  assert.deepEqual(monthIssues(() => {}), [stranger]);
  assert.deepEqual(monthIssues(table => { table.splice(30, 1); table.splice(1, 1); }), [
    ['error', 'シフト_202611 の A 列に、行がないか、読み取れない日付があります（「11/1」の形で書いてください）: 11/1、11/30'], stranger]);
  assert.deepEqual(monthIssues(table => table.push(['2026-10-30', '', FULL], ['2026-10-31', '', '有給'])), [
    ['warning', 'シフト_202611 に、別の月の日付が 2 行あります（使っていません）。A 列の日付を直してください'], stranger]);
});

test('同じ日に違う予定が 2 つあるセルは、休みとも仮とも読まない', () => {
  const shop = november();
  shop.gas.setSheet('シフト_202611', [['日付', '曜日', NAME], ['11/4', '', FULL], ['11/4', '', '有給']]);
  const both = `${FULL}・有給`;
  assert.deepEqual(shop.gas.call('readShiftSheet_', 2026, 11).shifts,
    [{ staffId: ICHIRO, staffName: NAME, date: '2026-11-04', isOff: false, isTentative: false, parseError: both, rawCell: both }]);
});

test('件数が多いときは、はじめの 10 件と残りの数だけを書く', () => {
  const shop = createShop();
  const list = n => shop.gas.call('listSome_', Array.from({ length: n }, (_, i) => i + 1));
  assert.deepEqual([list(1), list(10), list(11)], ['1', '1、2、3、4、5、6、7、8、9、10', '1、2、3、4、5、6、7、8、9、10 ほか 1 件']);
});

test('だれの分か分からない勤怠の行は、退勤だけ・氏名や日付なしでも知らせる。時刻のない行は気にしない', () => {
  const lost = row => {
    const shop = november();
    shop.gas.evaluate(`(function () {
      const sheet = getAttendanceSheet(2026, 11);
      sheet.appendRow(toTableRow_({ headers: getHeaderRow_(sheet) }, ${JSON.stringify(row)}));
    })()`);
    return messages({ issues: shop.payroll('2026-11').monthIssues }).map(m => m.split(': ')[1]);
  };
  assert.deepEqual(lost({ date: '2026-11-07', staff_id: 'S999999', clock_out: '19:00' }), ['S999999 2026-11-07']);
  assert.deepEqual(lost({ clock_in: '10:00', clock_out: '19:00' }), ['氏名なし 日付なし']);
  assert.deepEqual(lost({ date: '2026-11-07', staff_id: 'S999999' }), []);
});

test('スタッフマスター・給与設定・保険料率のシートに、空の行やメモの行があっても計算できる', () => {
  const shop = november();
  const saved = shop.admin('payroll/rates/save', { effectiveMonth: '2026-10', health: 4.925, childSupport: 0.115, nursing: 0.81, pension: 9.15, employment: 0.5 });
  assert.equal(saved.success, true);
  for (const name of ['給与設定', '保険料率']) {
    const [head, row] = shop.gas.values(name);
    shop.gas.setSheet(name, [head, head.map(() => ''), row]);
  }
  shop.gas.evaluate(`getSpreadsheet().getSheetByName(SHEETS.STAFF_MASTER).getRange(6, 5).setValue('メモ')`);
  const { monthIssues, issues, slip } = shop.payroll('2026-11');
  assert.deepEqual([monthIssues, issues, slip.netPay], [[], [], 206806]);
});

test('月ごとのシートと記録のシートの途中に、空の行があっても、計算も確定もできる', () => {
  const shop = november({ applications: [['overtime', 'rejected']] });
  assert.equal(shop.tax('2026-11', ICHIRO, 5000, 10000, { incentives: [{ name: '指名', amount: 3000 }] }).success, true);
  assert.equal(shop.admin('staff/update', { staffId: ICHIRO, transportation: 5000, payFromMonth: '2026-12' }).success, true);
  shop.paidLeave(ICHIRO, '2026-12-24');
  const before = shop.payroll('2026-11');
  for (const name of ['勤怠_202611', '歩合_202611', '税額_202611', '給与条件の履歴', '勤怠申請', '有給休暇', '月次提出']) {
    const [head, ...rows] = shop.gas.values(name);
    assert.ok(rows.length, name);
    shop.gas.setSheet(name, [head, head.map(() => ''), ...rows]);
  }
  assert.deepEqual(shop.payroll('2026-11'), before);
  assert.equal(shop.finalize('2026-11').success, true);
});

test('対象者: 出勤の記録がまだなくても、月末の日の入社・1 日の退職なら出す', () => {
  const listed = values => {
    const shop = november();
    shop.addStaff({ staff_id: HANAKO, name: '見本 花子', email: 'hanako@example.com', hire_date: '2026-01-05', monthly_salary: 200000, ...values });
    const { data } = shop.admin('payroll/month', { year: 2026, month: 11 });
    assert.equal(data.yearMonth, '2026-11');
    return data.items.some(x => x.slip.staffId === HANAKO);
  };
  assert.deepEqual(['2026-11-30', '2026-12-01'].map(hire_date => listed({ hire_date })), [true, false]);
  assert.deepEqual(['2026-11-01', '2026-10-31'].map(retire_date => listed({ status: 'inactive', retire_date })), [true, false]);
});

test('対象者: 退職した人は、その月に働いた記録か、承認済みの有給があるときだけ出す', () => {
  const retired = () => {
    const shop = november();
    shop.addStaff({
      staff_id: HANAKO, name: '見本 花子', email: 'hanako@example.com', hire_date: '2026-01-05', monthly_salary: 200000, status: 'inactive', retire_date: '2026-10-31',
    });
    return shop;
  };
  const itemOf = shop => shop.admin('payroll/month', { year: 2026, month: 11 }).data.items.find(x => x.slip.staffId === HANAKO);
  const listed = row => {
    const shop = retired();
    shop.gas.evaluate(`(function () {
      const sheet = getAttendanceSheet(2026, 11);
      sheet.appendRow(toTableRow_({ headers: getHeaderRow_(sheet) }, ${JSON.stringify({ staff_id: HANAKO, ...row })}));
    })()`);
    return !!itemOf(shop);
  };
  const onLeave = (date, status) => {
    const shop = retired();
    shop.paidLeave(HANAKO, date, status);
    return itemOf(shop);
  };
  assert.deepEqual([
    listed({ date: '2026-11-02', clock_in: '10:00' }), listed({ date: '2026-11-02', clock_out: '19:00' }), listed({ date: '2026-11-02', work_minutes: 480 }),
    listed({ date: '2026-11-02', remarks: 'メモ' }), listed({ date: '2026-10-30', clock_in: '10:00', clock_out: '19:00' }),
  ], [true, true, true, false, false]);
  assert.deepEqual([
    onLeave('2026-10-30'), onLeave('2026-12-01'), onLeave('2026-11-02', 'pending'), onLeave('2026-11-02', 'rejected'),
  ], [undefined, undefined, undefined, undefined]);
  // 食い違いを知らせる。金額は出さず、「出勤も有給も 1 日もありません」とも書かない
  const { slip, issues } = onLeave('2026-11-02');
  assert.equal(slip.netPay, undefined);
  assert.deepEqual(messages({ issues }, 'error').map(m => m.replace(/（.*）/, '')), [
    '所得税・住民税が入力されていません', '入社日より前、または退職日より後に、承認済みの有給があります: 11/2',
  ]);
});

test('月全体の注意だけなら確定できる。確定した行には、いつ・だれが確定したかが残る', () => {
  const shop = november();
  shop.shift('2026-11', { [NAME]: weekdays('2026-11', FULL), '試験 二郎': {} });
  assert.deepEqual(shop.payroll('2026-11').monthIssues.map(x => x.level), ['warning']);
  assert.deepEqual(shop.finalize('2026-11'), { success: true, data: { finalized: 1 } });
  const row = shop.gas.rows('給与_202611')[0];
  assert.deepEqual([row['氏名'], row['確定者'], new Date(row['確定日時']).toISOString().slice(0, 10)], [NAME, '管理 花', '2026-12-10']);
});

// ------------------------------------------------------------
// 決まり・保険料率・税額・歩合の登録
// ------------------------------------------------------------

test('給与計算の年月は、2020 年 1 月〜2100 年 12 月だけ', () => {
  const shop = createShop();
  const open = (year, month) => shop.admin('payroll/month', { year, month }).error ?? 'OK';
  assert.deepEqual([[2020, 1], [2100, 12]].map(x => open(...x)), ['OK', 'OK']);
  assert.deepEqual([[2019, 12], [2101, 1], [2026, 0], [2026, 13], [undefined, 11]].map(x => open(...x)), Array(5).fill('年月が不正です'));
});

test('保険料率は、範囲の端の値まで登録できる。シートの空欄や誤りは、計算に使わない', () => {
  const rates = { effectiveMonth: '2027-04', health: 4.95, childSupport: 0.12, nursing: 0.81, pension: 9.15, employment: 0.5 };
  const shop = november();
  const save = more => shop.admin('payroll/rates/save', { ...rates, ...more });
  for (const [key, min, max] of [['health', 4, 6], ['childSupport', 0.05, 0.5], ['nursing', 0.5, 1.5], ['pension', 9, 9.5], ['employment', 0.2, 0.8]]) {
    const around = [min - 0.001, min, max, max + 0.001].map(v => Number(v.toFixed(3)));
    assert.deepEqual(around.map(v => save({ [key]: v }).success), [false, true, true, false], key);
  }
  assert.equal(save({ health: 9.9 }).error, '健康保険は、本人負担分の率を 4〜6 %（小数第 3 位まで）で入力してください');
  // 計算機の中では、4.001 × 1000 は 4001.0000000000005 に、4.004 × 1000 は 4003.9999999999995 になる
  for (const [health, yen] of [[4.001, 10403], [4.004, 10410]]) { // 260,000 × 4.001% = 10,402.6、× 4.004% = 10,410.4
    assert.equal(save({ effectiveMonth: '2026-10', health }).success, true);
    assert.equal(shop.payroll('2026-11').slip.healthInsurance, yen);
  }

  const blank = november();
  blank.addRow(TABLES.rates, { effective_date: '2026-10', health_insurance_rate: 4.925, child_support_rate: 0.115, nursing_insurance_rate: '', pension_rate: 9.15, employment_insurance_rate: 0.5 });
  const { monthIssues, slip } = blank.payroll('2026-11');
  assert.match(messages({ issues: monthIssues }, 'error').join(), /2026-10 分からの登録.*介護保険/);
  assert.equal(slip.netPay, undefined);
});

test('給与設定: 上限ぎりぎりと 1 分単位の時間も登録できる。誤った行は計算に使わない', () => {
  const shop = november();
  // 上限は 44 時間 × 365 ÷ 7 = 137,657 分。(365 − 74) 日 × 473 分 = 137,643 分
  assert.equal(shop.settings({ effectiveMonth: '2027-04', annualHolidays: 74, dailyMinutes: 473, prorationMethod: '' }).success, true);
  assert.equal(shop.admin('payroll/settings').data.settings[0].prorationMethod, '');
  shop.addRow(TABLES.settings, { effective_month: '2026-10', annual_holidays: 10, daily_work_minutes: 480, variable_hours: 'なし' });
  const { monthIssues, slip } = shop.payroll('2026-11');
  assert.deepEqual(messages({ issues: monthIssues }, 'error').map(m => /2026-10 分からの登録.*年間休日数/.test(m)), [true]);
  assert.equal(slip.netPay, undefined);
});

test('決まりの画面には、登録した保険料率も新しい順に返す', () => {
  const shop = createShop();
  const rates = { health: 4.95, childSupport: 0.12, nursing: 0.81, pension: 9.15, employment: 0.5 };
  for (const effectiveMonth of ['2027-03', '2027-04']) assert.equal(shop.admin('payroll/rates/save', { effectiveMonth, ...rates }).success, true);
  assert.deepEqual(shop.admin('payroll/settings').data.rates.slice(0, 2), [{ effectiveMonth: '2027-04', ...rates }, { effectiveMonth: '2027-03', ...rates }]);
});

test('同じ人・同じ月の行が 3 つあっても、保存し直せば 1 行になり、ほかの人・ほかの月の行は残る', () => {
  const shop = november({ tax: null });
  for (const [id, tax] of [[ICHIRO, 1000], [HANAKO, 2000], [ICHIRO, 3000], [ICHIRO, 4000], ['S100003', 5000]]) {
    shop.addRow(TABLES.taxes, { staff_id: id, income_tax: tax, resident_tax: 0 });
  }
  assert.equal(shop.tax('2026-11', ICHIRO, 6000, 0).success, true);
  assert.deepEqual(shop.gas.rows('税額_202611').map(r => [r['スタッフID'], r['所得税']]), [[HANAKO, 2000], ['S100003', 5000], [ICHIRO, 6000]]);

  for (const [month, holidays] of [['2026-12', 110], ['2027-04', 120], ['2026-12', 111], ['2026-12', 112], ['2027-05', 121]]) {
    shop.addRow(TABLES.settings, { effective_month: month, annual_holidays: holidays, daily_work_minutes: 480, variable_hours: 'なし' });
  }
  assert.equal(shop.settings({ effectiveMonth: '2026-12', annualHolidays: 115 }).success, true);
  assert.deepEqual(shop.admin('payroll/settings').data.settings.map(s => [s.effectiveMonth, s.annualHolidays]),
    [['2027-05', 121], ['2027-04', 120], ['2026-12', 115], ['2026-04', 105]]);
});

test('歩合の項目名: 画面からは必ず書いてもらい、シートで空欄なら「歩合」と出す', () => {
  const shop = november();
  const { inputs } = shop.payroll('2026-11');
  const save = incentives => shop.admin('payroll/inputs', { year: 2026, month: 11, staffId: ICHIRO, before: inputs, incentives });
  for (const name of ['', undefined, null]) assert.match(save([{ name, amount: 100 }]).error, /項目名/);
  shop.addRow(TABLES.incentives, { staff_id: ICHIRO, amount: 1000 });
  assert.equal(shop.payroll('2026-11').slip.incentiveDetail, '歩合 1,000円');
});

test('歩合の項目名: 記号で始まるものも数式にならず、確定した後の給与明細まで書いたとおりに残る', () => {
  const shop = november();
  shop.tax('2026-11', ICHIRO, 5000, 10000, { incentives: [{ name: '=店販', amount: 1000 }, { name: '+指名', amount: 500 }] });
  const { slip } = shop.payroll('2026-11');
  assert.equal(slip.incentiveDetail, '=店販 1,000円、+指名 500円');
  assert.equal(shop.finalize('2026-11').success, true);
  assert.deepEqual(shop.payroll('2026-11').slip.incentiveDetail, slip.incentiveDetail);
});

test('歩合・税額: 前後の空白を取り、7 桁までの金額を保存する。歩合がなければシートを作らない', () => {
  const shop = november({ tax: null });
  const save = more => shop.admin('payroll/inputs', { year: 2026, month: 11, staffId: ICHIRO, before: shop.payroll('2026-11').inputs, ...more });
  assert.equal(save({ incentives: [] }).success, true);
  assert.equal(shop.gas.hasSheet('歩合_202611'), false);
  assert.match(save({ incentives: [{ name: ' ', amount: 100 }] }).error, /項目名/);
  assert.match(save({ incentives: [{ name: '店販', amount: 10000000 }] }).error, /店販は、1 円単位の数字/);
  assert.equal(save({ incentives: [{ name: ' 店販 ', amount: 9999999 }] }).success, true);
  assert.deepEqual(shop.payroll('2026-11').inputs.incentives, [{ name: '店販', amount: 9999999 }]);
  const tax = { incomeTax: 1000, residentTax: 2000 };
  assert.match(save({ ...tax, yearEndAdjustment: -10000000 }).error, /年末調整の過不足は、1 円単位の数字/);
  assert.equal(save({ ...tax, yearEndAdjustment: -9999999 }).success, true);
  assert.equal(shop.payroll('2026-11').slip.yearEndAdjustment, -9999999);
});

test('登録した行には、だれの分か・いつ・だれが変えたかが残る', () => {
  const shop = november();
  shop.tax('2026-11', ICHIRO, 5000, 10000, { incentives: [{ name: '店販', amount: 1000 }] });
  shop.admin('payroll/rates/save', { effectiveMonth: '2027-04', health: 4.95, childSupport: 0.12, nursing: 0.81, pension: 9.15, employment: 0.5 });
  shop.admin('staff/update', { staffId: ICHIRO, monthlySalary: 270000, payFromMonth: '2026-12' });
  const first = name => shop.gas.rows(name)[0];
  assert.deepEqual([first('税額_202611')['氏名'], first('歩合_202611')['氏名'], first('給与条件の履歴')['氏名']], [NAME, NAME, NAME]);
  for (const name of ['給与設定', '保険料率', '給与条件の履歴']) assert.equal(first(name)['更新者'], '管理 花', name);
  for (const name of ['税額_202611', '給与設定', '保険料率', '給与条件の履歴']) assert.ok(first(name)['更新日時'], name);
});

test('読み取れない給与条件を正しく直すだけなら、何月分からかを聞かず、前の月もその内容で計算する', () => {
  for (const [wrong, right, key, value] of [
    [{ monthly_salary: '26万円' }, { monthlySalary: 260000 }, 'baseSalary', 260000],
    [{ transportation: '1万円' }, { transportation: 10000 }, 'transportation', 10000],
    [{ standard_monthly: '26万円' }, { standardMonthly: 260000 }, 'healthInsurance', 12805], // 260,000 × 4.925%
    [{ employment_enrollment: 'なし' }, { employmentEnrollment: '未加入' }, 'employmentInsurance', 0],
  ]) {
    const shop = november();
    shop.setStaff(ICHIRO, wrong);
    assert.ok(messages(shop.payroll('2026-11'), 'error').length, key);
    assert.equal(shop.admin('staff/update', { staffId: ICHIRO, ...right }).success, true, key);
    assert.deepEqual(shop.gas.rows('給与条件の履歴'), [], key);
    assert.deepEqual([shop.payroll('2026-11').slip[key], messages(shop.payroll('2026-11'), 'error')], [value, []], key);
  }
});

test('前からあるスタッフマスターに、標準報酬月額・雇用保険・退職日の列がなくても、変更と計算ができる', () => {
  const shop = november();
  const [head, row] = shop.gas.values('スタッフマスター');
  const kept = head.map((_, i) => i).filter(i => !['標準報酬月額', '雇用保険', '退職日'].includes(head[i]));
  assert.equal(head.length - kept.length, 3);
  shop.gas.setSheet('スタッフマスター', [head, row].map(cells => kept.map(i => cells[i])));
  const update = values => shop.admin('staff/update', { staffId: ICHIRO, ...values }).success;
  assert.equal(update({ email: 'new@example.com', transportation: 0, employmentEnrollment: '', retireDate: '' }), true);
  assert.deepEqual(messages(shop.payroll('2026-11'), 'error'),
    ['標準報酬月額が登録されていません（スタッフ管理）。仮に 260,000 円として社会保険料を計算しています']);
  assert.equal(update({ standardMonthly: 260000 }), true);
  assert.deepEqual([messages(shop.payroll('2026-11'), 'error'), shop.payroll('2026-11').slip.netPay], [[], 206806]);
  assert.deepEqual(shop.gas.rows('給与条件の履歴'), []);
});

// ------------------------------------------------------------
// 確定した後
// ------------------------------------------------------------

test('確定した後に内容が変われば、今計算した額を知らせる。計算できなければ、そう知らせる', () => {
  const shop = november();
  assert.match(shop.admin('payroll/finalize', { year: 2026, month: 11, payDate: '2026-12-25' }).error, /確定する人と支払日/);
  assert.equal(shop.finalize('2026-11').success, true);
  const changed = () => {
    const { issues, slip } = shop.payroll('2026-11');
    assert.equal(slip.netPay, 206806); // 確定した額はそのまま
    return issues.map(x => [x.level, x.message]);
  };
  assert.deepEqual(changed(), []);
  shop.setCell('税額_202611', 1, '所得税', 6000);
  assert.deepEqual(changed(), [['warning', '確定した後に、勤怠・月給・税額などが変わっています。今計算すると差引支給額は 205,806 円です']]);
  shop.setStaff(ICHIRO, { monthly_salary: '' });
  assert.deepEqual(changed(), [['warning', '確定した後に、勤怠・月給・税額などが変わっています。今計算すると差引支給額は計算できません']]);
});

test('管理者は、選んだ人の給与明細を開ける。確定前なら空', () => {
  const shop = november();
  const slip = () => shop.admin('payroll/payslip', { year: 2026, month: 11, staffId: ICHIRO }).data.slip;
  assert.equal(slip(), null);
  shop.finalize('2026-11');
  assert.deepEqual([slip().staffId, slip().netPay], [ICHIRO, 206806]);
});

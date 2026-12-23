// 打刻・出勤簿の保存・出勤簿シートのテスト。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createShop, normalNovember, november, weekdays, messages, hasMessage, ICHIRO, HANAKO } from './shop.mjs';

const clock = (shop, type, timestamp) => shop.staff('clock', { staffId: ICHIRO, type, timestamp });
const save = (shop, rows, more = {}) => shop.staff('attendance/bulk-save', { staffId: ICHIRO, year: 2026, month: 12, rows, ...more });
const adminSave = (shop, rows, more = {}) => shop.admin('attendance/bulk-save', {
  staffId: ICHIRO, year: 2026, month: 12, editorRole: 'admin', reason: '打刻もれ', rows, ...more,
});
/** 12 月の勤怠シートの 1 日分。 */
const dayOf = (shop, day, sheet = '勤怠_202612') => shop.gas.rows(sheet).find(r => String(r['日付']).slice(8, 10) === String(day).padStart(2, '0'));
const history = shop => shop.gas.rows('編集履歴').filter(r => r['日付']);

test('打刻: 秒を切り捨てて記録し、休憩は法定の時間を引く', () => {
  const shop = createShop({ now: '2026-12-10 10:00' });
  assert.equal(clock(shop, 'clock_in', '2026-12-10T10:00:50+09:00').success, true);
  assert.match(clock(shop, 'clock_in').error, /既に出勤打刻/);
  shop.now('2026-12-10 19:00');
  const res = clock(shop, 'clock_out', '2026-12-10T19:00:10+09:00');
  assert.equal(res.success, true);
  const row = dayOf(shop, 10);
  assert.deepEqual([row['出勤'], row['退勤'], row['休憩分'], row['実労働分'], row['入力方法']],
    ['2026-12-10 10:00', '2026-12-10 19:00', 60, 480, '打刻']);
  assert.match(clock(shop, 'clock_out').error, /既に退勤打刻/);
});

test('打刻: 休憩は、6 時間までは引かず、6 時間を超えたら 45 分、8 時間 45 分を超えたら 60 分引く', () => {
  for (const [end, rest, work] of [['16:00', 0, 360], ['16:01', 45, 316], ['18:45', 45, 480], ['18:46', 60, 466]]) {
    const shop = createShop({ now: '2026-12-10 10:00' });
    clock(shop, 'clock_in');
    shop.now('2026-12-10 ' + end);
    assert.equal(clock(shop, 'clock_out').success, true);
    assert.deepEqual([dayOf(shop, 10)['休憩分'], dayOf(shop, 10)['実労働分']], [rest, work], end);
  }
});

test('打刻: 端末の時計がずれていたら、サーバーの時刻で記録する', () => {
  const shop = createShop({ now: '2026-12-10 10:00' });
  clock(shop, 'clock_in', '2026-12-10T09:00:00+09:00');
  assert.equal(dayOf(shop, 10)['出勤'], '2026-12-10 10:00');
  shop.now('2026-12-10 19:03');
  clock(shop, 'clock_out', '2026-12-10T19:01:59+09:00'); // 数分以内のずれは、押した時刻を使う
  assert.equal(dayOf(shop, 10)['退勤'], '2026-12-10 19:01');
});

test('日付をまたいだ退勤: 打刻は案内を出し、出勤簿からは入力できる', () => {
  const shop = createShop({ now: '2026-12-10 18:00' });
  clock(shop, 'clock_in');
  shop.now('2026-12-11 00:12');
  assert.match(clock(shop, 'clock_out').error, /前の日の行に入力/);
  assert.equal(save(shop, [{ date: '2026-12-10', clockIn: '18:00', clockOut: '00:10' }]).success, true);
  const row = dayOf(shop, 10);
  assert.deepEqual([row['退勤'], row['休憩分'], row['実労働分']], ['2026-12-11 00:10', 45, 325]);
  assert.match(save(shop, [{ date: '2026-12-09', clockIn: '10:00', clockOut: '07:00' }]).error, /退勤が出勤より前/);
});

test('保存: 変えた日だけを書き、打刻の日はそのまま残る。変えた内容は履歴に残る', () => {
  const shop = createShop({ now: '2026-12-10 10:00' });
  clock(shop, 'clock_in');
  shop.now('2026-12-10 19:00');
  clock(shop, 'clock_out');
  const punched = { date: '2026-12-10', clockIn: '10:00', clockOut: '19:00', breakMinutes: 60, breakMinutesIsManual: false, remarks: '' };
  const first = { date: '2026-12-09', clockIn: '10:00', clockOut: '19:30' };
  const empty = { date: '2026-12-08', clockIn: '', clockOut: '', breakMinutes: 0, remarks: '' };
  assert.deepEqual(save(shop, [punched, first, empty]).data, { saved: 1 });
  assert.equal(dayOf(shop, 10)['入力方法'], '打刻');
  assert.equal(dayOf(shop, 9)['入力方法'], '手動入力');
  assert.equal(dayOf(shop, 8), undefined);
  assert.equal(history(shop).length, 0); // 初めての入力は履歴に残さない

  assert.equal(save(shop, [{ ...first, clockOut: '19:00', remarks: '訂正' }]).success, true);
  assert.deepEqual(history(shop).map(r => [r['フィールド'], r['旧値'], r['新値'], r['編集者'], r['編集者種別']]), [
    ['退勤', '19:30', '19:00', '試験 一郎', 'スタッフ'], ['備考', '', '訂正', '試験 一郎', 'スタッフ'],
  ]);
  assert.equal(dayOf(shop, 9)['実労働分'], 480);
});

test('保存: 画面を開いた後に変わった日があれば、上書きしないで知らせる', () => {
  const shop = createShop();
  const before = { clockIn: '', clockOut: '', breakMinutes: 0, breakMinutesIsManual: false, remarks: '' };
  adminSave(shop, [{ date: '2026-12-08', clockIn: '10:00', clockOut: '17:00' }]);
  const rows = [
    { date: '2026-12-07', clockIn: '10:00', clockOut: '19:00', before },
    { date: '2026-12-08', clockIn: '10:00', clockOut: '19:00', before },
  ];
  assert.match(save(shop, rows).error, /12\/8 の勤怠が、画面を開いた後に変わっています/);
  assert.equal(dayOf(shop, 7), undefined); // 1 日でも問題があれば、何も保存しない
  rows[1].before = { ...before, clockIn: '10:00', clockOut: '17:00' };
  assert.equal(save(shop, rows).success, true);
});

test('保存: おかしな時刻・まだ来ていない時刻・この月にない日は受け付けない', () => {
  const shop = createShop({ now: '2026-12-10 12:00' });
  const error = (date, clockIn, clockOut, more) => save(shop, [{ date, clockIn, clockOut, ...more }]).error;
  assert.match(error('2026-12-11', '10:00', '19:00'), /まだ来ていません/);
  assert.match(error('2026-12-10', '10:00', '19:00'), /退勤の時刻がまだ来ていません/);
  assert.match(error('2026-12-09', '10:00', '10:00'), /同じ時刻/);
  assert.match(error('2026-12-09', '25:00', '26:00'), /形式/);
  assert.match(error('2026-11-30', '10:00', '19:00'), /この月にない日付/);
  assert.match(error('2026-12-09', '10:00', '19:00', { breakMinutes: 999, breakMinutesIsManual: true }), /休憩/);
  assert.match(error('2026-12-09', '10:00', '19:00', { breakMinutes: -30, breakMinutesIsManual: true }), /休憩/);
  assert.equal(shop.gas.rows('勤怠_202612').filter(r => r['日付']).length, 0);
});

test('保存: 休憩は、手動で直したときだけ入力した分数。時刻を消すと実働も休憩も 0 に戻る', () => {
  const shop = createShop();
  const set = (clockIn, clockOut, more) => {
    assert.equal(save(shop, [{ date: '2026-12-09', clockIn, clockOut, ...more }]).success, true);
    const row = dayOf(shop, 9);
    return [row['休憩分'], row['休憩手動'], row['実労働分']];
  };
  assert.deepEqual(set('10:00', '19:00', { breakMinutes: 0 }), [60, false, 480]);
  assert.deepEqual(set('10:00', '14:00'), [0, false, 240]);
  assert.deepEqual(set('10:00', '16:01'), [45, false, 316]);
  assert.deepEqual(set('10:00', '19:00', { breakMinutes: 0, breakMinutesIsManual: true }), [0, true, 540]);
  assert.deepEqual(set('', '', { breakMinutes: 30, breakMinutesIsManual: true, remarks: '休み' }), [0, false, 0]);
  assert.equal(dayOf(shop, 9)['備考'], '休み');
});

test('保存: 備考の「1/2」「100%」は、日付や数字に変わらない', () => {
  const shop = createShop();
  for (const remarks of ['1/2', '100%', '10:30', '=1+1', '0120']) {
    save(shop, [{ date: '2026-12-09', clockIn: '10:00', clockOut: '19:00', remarks }]);
    assert.equal(dayOf(shop, 9)['備考'], remarks);
    const [day] = shop.staff('attendance/bulk-get', undefined, { staffId: ICHIRO, year: 2026, month: 12 }).data;
    assert.equal(day.remarks, remarks);
  }
});

test('管理者としての保存には、管理者のログインが必要。承認済みの月も直せて、履歴に残る', () => {
  const shop = createShop();
  const rows = [{ date: '2026-12-09', clockIn: '10:00', clockOut: '18:00' }];
  shop.approveMonth(ICHIRO, '2026-12');
  assert.match(save(shop, rows).error, /提出済み/);
  assert.equal(save(shop, rows, { editorRole: 'admin' }).loginRequired, true);
  const token = shop.staff('auth', { email: 'ichiro@example.com', password: 'staff-pass' }).token;
  assert.equal(save(shop, rows, { editorRole: 'admin', token }).loginRequired, true);
  assert.equal(adminSave(shop, rows).success, true);
  const [row] = history(shop);
  assert.deepEqual([row['編集者'], row['編集者種別'], row['理由']], ['管理 花', '管理者', '打刻もれ']);
});

test('ほかの操作と重なったら、保存しないで知らせる', () => {
  const shop = createShop();
  shop.gas.host.lockBusy = true;
  assert.match(save(shop, [{ date: '2026-12-09', clockIn: '10:00', clockOut: '19:00' }]).error, /重なりました/);
  assert.match(clock(shop, 'clock_in').error, /重なりました/);
  shop.gas.host.lockBusy = false;
  assert.equal(shop.gas.hasSheet('勤怠_202612'), false);
});

test('シートに時刻だけを直接入力しても、正しく計算する', () => {
  const shop = createShop();
  shop.shift('2026-11', { '試験 一郎': { 4: '10:00-19:00' } });
  shop.gas.evaluate('getAttendanceSheet(2026, 11)');
  shop.gas.appendRow('勤怠_202611', ['2026/11/04', ICHIRO, '試験 一郎', '10:00', '20:00', '', 60, false, 0, 0, 0, false, '', '手動入力']);
  const { slip } = shop.payroll('2026-11');
  assert.equal(slip.workMinutes, 540);
  assert.equal(slip.overtimeMinutes, 60);
});

test('出勤・退勤が世界標準時の文字（2026-11-04T01:00:00.000Z）で入っていても、日本時間で計算し、画面と同じ時刻になる', () => {
  const shop = createShop();
  shop.shift('2026-11', { '試験 一郎': { 4: '10:00-19:00' } });
  shop.gas.evaluate('getAttendanceSheet(2026, 11)');
  shop.gas.appendRow('勤怠_202611', ['2026/11/04', ICHIRO, '試験 一郎', '2026-11-04T01:00:00.000Z', '2026-11-04T20:00:00+09:00', '', 60, false, 0, 0, 0, false, '', '打刻']);
  assert.equal(shop.gas.values('勤怠_202611')[1][3], '2026-11-04T01:00:00.000Z');
  const { slip } = shop.payroll('2026-11');
  assert.deepEqual([slip.workMinutes, slip.overtimeMinutes], [540, 60]);
  assert.equal(shop.gas.evaluate("['2026-11-04T01:00:00.000Z', '2026-11-04T20:00:00+09:00', '2026-11-04T09:05:00', '9:05', '10時'].map(formatTimeOnly_).join()"),
    '10:00,20:00,09:05,09:05,10時');
});

test('手動で直していない休憩は、シートの分数が違っても自動の休憩で計算し、違いを知らせる', () => {
  const shop = createShop();
  shop.shift('2026-11', { '試験 一郎': { 4: '10:00-19:00', 5: '10:00-15:00', 6: '10:00-19:00' } });
  shop.work('2026-11', ICHIRO, { 4: ['10:00', '19:00', 0], 5: ['10:00', '15:00', 60], 6: ['10:00', '19:00', 30, '', true] });
  const { slip, issues } = shop.payroll('2026-11');
  assert.deepEqual([slip.workMinutes, slip.overtimeMinutes], [480 + 300 + 510, 30]);
  const message = issues.find(x => /自動の休憩と違います/.test(x.message)).message;
  assert.match(message, /: 11\/4（シート 0分・自動 60分）、11\/5（シート 60分・自動 0分）$/);

  const days = shop.staff('attendance', undefined, { staffId: ICHIRO, year: 2026, month: 11 }).data;
  assert.deepEqual(days.map(d => [d.breakMinutes, d.breakMinutesIsManual, d.workMinutes]), [[60, false, 480], [0, false, 300], [30, true, 510]]);

  shop.gas.evaluate("getAttendanceSheet(2026, 11).getRange(4, 7).setValue('30分')");
  assert.ok(shop.payroll('2026-11').issues.some(x => x.level === 'error' && /休憩の分数を読み取れません: 11\/6/.test(x.message)));
});

test('「休憩手動」の印だけが残った途中の行も、画面から続きを入れて保存できる', () => {
  const shop = createShop();
  shop.work('2026-12', ICHIRO, { 8: ['10:00', '', 0, '', true], 9: ['', '', 0, '研修', true] });
  const before = { clockIn: '', clockOut: '', breakMinutes: 0, breakMinutesIsManual: false, remarks: '' };
  const res = save(shop, [
    { date: '2026-12-08', clockIn: '10:00', clockOut: '19:00', before: { ...before, clockIn: '10:00' } },
    { date: '2026-12-09', clockIn: '10:00', clockOut: '19:00', remarks: '研修', before: { ...before, remarks: '研修' } },
  ]);
  assert.equal(res.success, true);
  for (const day of [8, 9]) {
    const row = dayOf(shop, day);
    assert.deepEqual([row['休憩分'], row['休憩手動'], row['実労働分']], [60, false, 480]);
  }
});

// ---- 出勤簿シート ----

const LOG = '出勤簿_試験 一郎_2026-11';
const rebuild = (shop, ym = '2026-11', id = ICHIRO) => shop.gas.evaluate(`rebuildAttendanceLogSheet_('${id}', '${ym}')`);
const hours = v => Math.round(v * 1440) / 60;

test('出勤簿: 1 日ごとの時間・残業・備考と合計が、給与計算と同じになる', () => {
  const shop = createShop();
  shop.shift('2026-11', { '試験 一郎': { ...weekdays('2026-11', '10:00-19:00'), 5: '有給', 6: '10:00-19:00' } });
  const work = weekdays('2026-11', ['10:00', '19:00'], [5, 6]);
  work[4] = ['10:40', '19:00', 45, '電車の遅れ'];
  work[9] = ['10:00', '20:30'];
  shop.work('2026-11', ICHIRO, work);
  shop.paidLeave(ICHIRO, '2026-11-05');
  shop.application(ICHIRO, '2026-11-04', 'late_arrival', 'approved', { reasonType: 'personal', actualStart: '10:40', actualEnd: '19:00' });
  shop.application(ICHIRO, '2026-11-06', 'absence', 'approved');
  rebuild(shop);
  const v = shop.gas.values(LOG);
  assert.deepEqual([v[0][1], v[0][3], v[0][5]], [2026, 11, '試験 一郎']);
  assert.equal(hours(v[0][7]), 21 * 8);
  assert.deepEqual(v[0].slice(8, 12), ['有給', '1日', '欠勤', '1日']);
  assert.equal(v[1][12], '備考');
  const day = d => v[2 + d];
  assert.deepEqual(day(2).slice(0, 4), ['11/2', '月', '10:00', '14:00']);
  assert.deepEqual([day(2)[5], day(2)[6], hours(day(2)[8]), hours(day(2)[10])], ['15:00', '19:00', 8, 0]);
  assert.equal(day(4)[12], '遅刻40分（個人都合）・控除25分・「電車の遅れ」');
  assert.equal(day(5)[12], '有給');
  assert.equal(day(6)[12], '欠勤');
  assert.deepEqual([hours(day(9)[8]), hours(day(9)[9]), hours(day(9)[10])], [9.5, 8, 1.5]);
  const sum = v[33];
  assert.deepEqual(sum.slice(0, 2), ['合計', '19日']);
  const { slip } = shop.payroll('2026-11');
  assert.equal(Math.round(sum[8] * 1440), slip.workMinutes);
  assert.equal(Math.round(sum[10] * 1440), slip.overtimeMinutes);
  assert.equal(slip.overtimeMinutes, 90);
  assert.match(v[34][2], /1 日 8 時間、または週 44 時間/);
  assert.match(v[36][2], /自動で作り直されます/);
});

test('出勤簿: 退勤もれ・申請もれは「要確認」と出る。記録のない月とこれからの月は作らない', () => {
  const shop = createShop();
  normalNovember(shop);
  shop.gas.evaluate(`(function () {
    const sheet = getAttendanceSheet(2026, 11);
    const rows = sheet.getDataRange().getValues();
    const i = rows.findIndex(function (r) { return formatDateOnly_(r[0]) === '2026-11-04'; });
    sheet.getRange(i + 1, 5).setValue('');
  })()`);
  rebuild(shop);
  assert.equal(shop.gas.values(LOG)[6][2], '10:00');
  assert.match(shop.gas.values(LOG)[6][12], /要確認: 出勤か退勤の時刻が入っていません/);
  shop.shift('2026-12', { '試験 一郎': { 25: '10:00-19:00' } });
  shop.shift('2027-01', { '試験 一郎': { 5: '有給' } });
  shop.paidLeave(ICHIRO, '2027-01-05');
  rebuild(shop, '2026-10');
  rebuild(shop, '2026-12');
  rebuild(shop, '2027-01');
  for (const ym of ['2026-10', '2026-12', '2027-01']) assert.equal(shop.gas.hasSheet('出勤簿_試験 一郎_' + ym), false);
});

test('出勤簿の自動作り直し: 様式が変わったら全部。普段は変わった分と、1 日 1 回は過去 1 年分', () => {
  const shop = createShop({ now: '2026-12-10 01:00' });
  shop.work('2026-08', ICHIRO, { 3: ['10:00', '19:00'] });
  shop.work('2026-11', ICHIRO, { 4: ['10:00', '19:00'] });
  shop.gas.call('attendanceLogRebuildTrigger');
  assert.equal(shop.gas.hasSheet('出勤簿_試験 一郎_2026-08'), true);
  assert.equal(shop.gas.hasSheet(LOG), true);

  shop.gas.setSheet('出勤簿_試験 一郎_2026-08', [['手書き']]);
  shop.now('2026-12-10 01:10');
  shop.gas.call('attendanceLogRebuildTrigger');
  assert.equal(shop.gas.values('出勤簿_試験 一郎_2026-08')[0][0], '手書き'); // もう作り直さない
  adminSave(shop, [{ date: '2026-11-04', clockIn: '10:00', clockOut: '20:00' }], { month: 11 });
  shop.gas.call('attendanceLogRebuildTrigger');
  assert.equal(hours(shop.gas.values(LOG)[6][10]), 1);

  // 勤怠シートを直接直した分は、過去の月でも翌日までに反映する
  shop.work('2026-08', ICHIRO, { 4: ['10:00', '21:00'] });
  shop.now('2026-12-11 02:10');
  shop.gas.call('attendanceLogRebuildTrigger');
  assert.equal(hours(shop.gas.values('出勤簿_試験 一郎_2026-08')[6][10]), 2);
});

test('出勤簿: 前月の勤怠を直すと、月初の週の残業が変わる翌月分も作り直す', () => {
  const shop = createShop({ now: '2026-12-10 12:00' });
  shop.work('2026-11', ICHIRO, { 30: ['10:00', '19:00'] });
  shop.work('2026-12', ICHIRO, weekdays('2026-12', ['10:00', '19:00'], Array.from({ length: 27 }, (_, i) => i + 5)));
  shop.gas.call('attendanceLogRebuildTrigger');
  const december = () => hours(shop.gas.values('出勤簿_試験 一郎_2026-12')[34][10]);
  assert.equal(december(), 0);
  adminSave(shop, [{ date: '2026-11-29', clockIn: '10:00', clockOut: '19:00' }], { month: 11 });
  shop.gas.call('attendanceLogRebuildTrigger');
  assert.equal(december(), 4);
});

test('スタッフの一覧と勤怠は、ほかの人のものと混ざらない', () => {
  const shop = createShop();
  shop.addStaff({ staff_id: HANAKO, name: '見本 花子', email: 'hanako@example.com', hire_date: '2026-06-01' });
  shop.work('2026-11', ICHIRO, { 4: ['10:00', '19:00'] });
  shop.work('2026-11', HANAKO, { 4: ['09:00', '18:00'] });
  const get = staffId => shop.staff('attendance', undefined, { staffId, year: 2026, month: 11 }).data;
  assert.deepEqual(get(HANAKO).map(r => [r.staffId, r.date]), [[HANAKO, '2026-11-04']]);
});

test('同じ日の同じ種類の申請は、1 件しか承認できない。シートで 2 件とも承認にしてある日は、給与を確定できない', () => {
  const shop = november({ work: { 4: ['11:00', '19:00', 45] }, tax: null });
  shop.gas.setSheet('月次提出', shop.gas.values('月次提出').slice(0, 1)); // 出し直せるように、提出の前に戻す
  const apply = reasonType => shop.staff('applications/create', {
    staffId: ICHIRO, date: '2026-11-04', type: 'late_arrival', reason: '電車の遅れ',
    details: { reasonType, plannedStart: '10:00', plannedEnd: '19:00', actualStart: '11:00', actualEnd: '19:00' },
  }).data.id;
  const review = (id, action) => shop.admin(`applications/${action}`, { id, rejectionReason: '理由区分を直してください' });
  const wrong = apply('personal');
  assert.equal(review(wrong, 'reject').success, true);
  const right = apply('company');
  assert.equal(review(right, 'approve').success, true);
  assert.match(review(wrong, 'approve').error, /同じ日の同じ種類の申請が、すでに承認されています/);
  assert.equal(shop.payroll('2026-11').slip.lateEarlyDeduction, 0); // 会社都合なので引かない
  // 承認するほうを替えられる
  assert.equal(review(right, 'reject').success, true);
  assert.equal(review(wrong, 'approve').success, true);
  assert.equal(shop.payroll('2026-11').slip.lateEarlyMinutes, 45);
  assert.ok(!messages(shop.payroll('2026-11')).some(m => m.includes('2 件以上')));
  // ほかの日・ほかの種類・ほかの人の申請は、同じ日に承認済みのものがあっても承認できる
  const details = { reasonType: 'personal', plannedStart: '10:00', plannedEnd: '19:00', actualStart: '10:30', actualEnd: '18:30' };
  shop.addStaff({ staff_id: HANAKO, name: '見本 花子', email: 'hanako@example.com', hire_date: '2026-06-01' });
  for (const [id, date, type] of [[ICHIRO, '2026-11-05', 'late_arrival'], [ICHIRO, '2026-11-04', 'early_leave'], [HANAKO, '2026-11-04', 'late_arrival']]) {
    assert.deepEqual(review(shop.application(id, date, type, 'pending', details), 'approve'), { success: true }, `${id} ${date} ${type}`);
  }
  // シートで直接、2 件とも承認にした
  const rows = shop.gas.rows('勤怠申請');
  shop.setCell('勤怠申請', rows.findIndex(r => r.ID === right) + 1, 'ステータス', '承認');
  hasMessage(shop.payroll('2026-11'), '同じ種類の申請が 2 件以上承認されています', 'error');
});

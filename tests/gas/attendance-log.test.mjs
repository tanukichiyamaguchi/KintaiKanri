// 出勤簿シート（スプレッドシートに作る 1 人 1 か月の表）のテスト。期待値は手計算。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createShop, normalNovember, ICHIRO, HANAKO } from './shop.mjs';

const NAME = '試験 一郎';
const LOG = '出勤簿_試験 一郎_2026-11';
const rebuild = (shop, ym = '2026-11', id = ICHIRO) => shop.gas.evaluate(`rebuildAttendanceLogSheet_('${id}', '${ym}')`);
const hours = v => Math.round(v * 1440) / 60;
const save = (shop, row) => shop.admin('attendance/bulk-save', {
  staffId: ICHIRO, year: 2026, month: Number(row.date.slice(5, 7)), editorRole: 'admin', reason: '打刻もれ', rows: [row],
});

test('出勤簿: 法定休日・深夜・所定外・翌日の退勤・時刻の誤りと、すべての合計の列', () => {
  const shop = createShop();
  const week1 = [1, 2, 3, 4, 5, 6];
  const days = (list, value) => Object.fromEntries(list.map(d => [d, value]));
  shop.shift('2026-11', { [NAME]: { ...days(week1, '10:00-16:00'), 10: '13:00-22:00', 11: '10:00-17:00', 12: '10:00-19:00', 13: '10:00-19:00', 16: '10:00-14:30' } });
  shop.work('2026-11', ICHIRO, {
    ...days(week1, ['10:00', '16:00', 0]), // 日〜金 6 時間ずつ
    7: ['10:00', '15:30', 0], // 7 日続けて働いた週の土曜 → 法定休日 5 時間 30 分
    10: ['13:00', '02:00', 60], // 実働 12 時間・残業 4 時間・深夜 4 時間
    11: ['10:00', '18:00', 45], // 所定 6 時間 15 分より 1 時間多い
    12: ['10:00', '06:00', 60], // 退勤の誤り
    13: ['', '19:00', 60],
    16: ['10:00', '14:30', 0],
  });
  rebuild(shop);
  const v = shop.gas.values(LOG);
  const time = x => (typeof x === 'number' ? hours(x) : x);
  const day = d => v[2 + d].slice(2).map(time);
  assert.deepEqual(day(1), ['10:00', '16:00', 6, '', '', 0, 6, 6, 0, 0, '']);
  assert.deepEqual(day(7), ['10:00', '15:30', 5.5, '', '', 0, 5.5, 0, 0, 0, '法定休日労働・シフト外勤務']);
  assert.deepEqual(day(10), ['13:00', '17:00', 4, '18:00', '02:00', 8, 12, 8, 4, 4, '退勤は翌日']);
  assert.deepEqual(day(11), ['10:00', '14:00', 4, '14:45', '18:00', 3.25, 7.25, 7.25, 0, 0, '所定外60分']);
  assert.deepEqual(day(12), ['10:00', '', 0, '', '06:00', 0, 0, 0, 0, 0, '要確認: 退勤が出勤より前の時刻です']);
  assert.deepEqual(day(13), ['', '', 0, '', '19:00', 0, 0, 0, 0, 0, '要確認: 出勤か退勤の時刻が入っていません']);
  // 所定 = 6×6 + 8 + 6.25 + 8 + 8 + 4.5、実働 = 36 + 5.5 + 12 + 7.25 + 4.5
  assert.equal(hours(v[0][7]), 70.75);
  assert.deepEqual(v[33].map(time), ['合計', '10日', '', '', 54, '', '', 11.25, 65.25, 55.75, 4, 4, '法定休日労働 5:30']);
  const { slip } = shop.payroll('2026-11');
  assert.deepEqual([slip.workMinutes, slip.overtimeMinutes, slip.nightMinutes, slip.legalHolidayMinutes].map(m => m / 60), [65.25, 4, 4, 5.5]);
});

test('出勤簿: 短い日に長い休憩を入れても、午前と午後の合計は総労働時間と同じ', () => {
  const shop = createShop();
  const manual = (start, end, minutes) => [start, end, minutes, '', true];
  shop.work('2026-11', ICHIRO, { 4: manual('10:00', '15:00', 60), 5: manual('10:00', '14:00', 30), 6: manual('10:00', '15:00', 30) });
  rebuild(shop);
  const v = shop.gas.values(LOG);
  const line = row => row.slice(2, 9).map(x => (typeof x === 'number' ? hours(x) : x));
  assert.deepEqual([4, 5, 6].map(d => line(v[2 + d])), [
    ['10:00', '15:00', 4, '', '', 0, 4],
    ['10:00', '14:00', 3.5, '', '', 0, 3.5],
    ['10:00', '14:00', 4, '14:30', '15:00', 0.5, 4.5],
  ]);
  assert.deepEqual(line(v[33]), ['', '', 11.5, '', '', 0.5, 12]);
});

test('出勤簿: 残業と所定は「給与設定」の決まりで決める（1 日の所定・変形労働時間制）', () => {
  const log = settings => {
    const shop = createShop({ settings });
    shop.shift('2026-11', { [NAME]: { 4: '10:00-21:00', 5: '有給' } });
    shop.work('2026-11', ICHIRO, { 4: ['10:00', '21:30'] });
    shop.paidLeave(ICHIRO, '2026-11-05');
    rebuild(shop);
    const v = shop.gas.values(LOG);
    assert.equal(Math.round(v[33][10] * 1440), shop.payroll('2026-11').slip.overtimeMinutes);
    return [hours(v[0][7]), hours(v[33][10]), /変形労働時間制/.test(v[34][2])];
  };
  assert.deepEqual(log({}), [16, 2.5, false]); // 8 + 8 時間、10.5 − 8
  assert.deepEqual(log({ dailyMinutes: 450 }), [15.5, 2.5, false]); // 有給の日は 7.5 時間
  assert.deepEqual(log({ variableHours: true }), [18, 0.5, true]); // 10 + 8 時間、10.5 − 10
});

test('出勤簿: 「給与設定」がまだなくても作れる。出勤だけの日は、出勤の時刻だけを載せる', () => {
  const shop = createShop({ now: '2026-12-10 12:00', settings: null });
  shop.shift('2026-12', { [NAME]: { 8: '10:00-19:00', 9: '10:00-19:00' } });
  shop.work('2026-12', ICHIRO, { 8: ['10:00', '20:00'] });
  save(shop, { date: '2026-12-09', clockIn: '10:00', clockOut: '' });
  shop.gas.call('attendanceLogRebuildTrigger');
  const log = shop.gas.values('出勤簿_試験 一郎_2026-12');
  const minutes = row => [row[2], row[3], row[5], row[6], ...[4, 7, 8, 9, 10, 11].map(i => Math.round(row[i] * 1440))];
  assert.deepEqual(minutes(log[2 + 8]), ['10:00', '14:00', '15:00', '20:00', 240, 300, 540, 480, 60, 0]);
  assert.deepEqual(minutes(log[2 + 9]), ['10:00', '', '', '', 0, 0, 0, 0, 0, 0]);
});

test('出勤簿: 2 人目の人の分も、その人の記録で作る。シフトがない人は「シフト未登録」', () => {
  const shop = createShop();
  shop.addStaff({ staff_id: HANAKO, name: '見本 花子', email: 'hanako@example.com', hire_date: '2026-06-01' });
  shop.shift('2026-11', { [NAME]: { 4: '10:00-19:00' } });
  shop.work('2026-11', ICHIRO, { 4: ['10:00', '19:00'] });
  shop.work('2026-11', HANAKO, { 5: ['09:00', '19:00'] });
  rebuild(shop);
  rebuild(shop, '2026-11', HANAKO);
  const top = name => {
    const v = shop.gas.values(`出勤簿_${name}_2026-11`);
    return [v[0][5], typeof v[0][7] === 'number' ? hours(v[0][7]) : v[0][7], v[6][2], v[7][2], hours(v[33][8]), hours(v[33][10])];
  };
  assert.deepEqual(top(NAME), [NAME, 8, '10:00', '', 8, 0]);
  assert.deepEqual(top('見本 花子'), ['見本 花子', 'シフト未登録', '', '09:00', 9, 1]);
});

test('出勤簿: 勤怠の記録を消した月は、前の内容を残さずに書き直す', () => {
  const shop = createShop();
  save(shop, { date: '2026-11-04', clockIn: '10:00', clockOut: '20:00', remarks: '研修' });
  shop.gas.call('attendanceLogRebuildTrigger');
  const line = () => shop.gas.values(LOG)[6].slice(2).map(x => (typeof x === 'number' ? hours(x) : x));
  assert.deepEqual(line(), ['10:00', '14:00', 4, '15:00', '20:00', 5, 9, 8, 1, 0, '「研修」']);
  assert.equal(save(shop, { date: '2026-11-04', clockIn: '', clockOut: '', remarks: '' }).success, true);
  shop.gas.call('attendanceLogRebuildTrigger');
  assert.deepEqual(line(), ['', '', 0, '', '', 0, 0, 0, 0, 0, '']);
  assert.deepEqual(shop.gas.values(LOG)[33].slice(0, 2), ['合計', '0日']);
});

test('打刻・申請や有給の承認と取り消しは、次の自動処理で出勤簿にも載る', () => {
  const shop = createShop({ now: '2026-12-10 10:00' });
  const clock = type => shop.staff('clock', { staffId: ICHIRO, type });
  shop.setStaff(ICHIRO, { hire_date: '2026-09-01' });
  shop.shift('2026-12', { '試験 一郎': { 8: '10:00-19:00', 9: '10:00-19:00', 10: '10:00-19:00' } });
  clock('clock_in');
  shop.gas.call('attendanceLogRebuildTrigger');
  const log = day => {
    shop.gas.call('attendanceLogRebuildTrigger');
    const row = shop.gas.values('出勤簿_試験 一郎_2026-12')[2 + day];
    return [Math.round(row[8] * 1440), row[12]];
  };
  shop.now('2026-12-10 19:00');
  clock('clock_out');
  assert.deepEqual(log(10), [480, '']);
  const { id } = shop.staff('applications/create', { staffId: ICHIRO, date: '2026-12-08', type: 'absence', reason: '私用', details: {} }).data;
  assert.match(log(8)[1], /承認待ちの申請があります/);
  shop.admin('applications/approve', { id });
  assert.equal(log(8)[1], '欠勤');
  shop.admin('applications/reject', { id, rejectionReason: '有給に変更' });
  assert.doesNotMatch(log(8)[1], /^欠勤/);
  const { requestId } = shop.admin('paid-leave/register', { staffId: ICHIRO, leaveDate: '2026-12-08' }).data;
  assert.equal(log(8)[1], '有給');
  shop.admin('paid-leave/update', { requestId, status: 'rejected' });
  assert.notEqual(log(8)[1], '有給');
  shop.admin('paid-leave/update', { requestId, status: 'approved' });
  assert.equal(log(8)[1], '有給');
  // 有給の申請は、承認待ちのまま却下したときも
  const waiting = shop.staff('paid-leave/request', { staffId: ICHIRO, leaveDate: '2026-12-24' });
  assert.match(log(24)[1], /承認待ちの申請があります/);
  assert.equal(shop.admin('paid-leave/update', { requestId: waiting.requestId, status: 'rejected', reason: '人手が足りないため' }).success, true);
  assert.equal(log(24)[1], '');
});

test('出勤簿をすべて作り直す（メニュー）: 全員・全部の月を作り、元の勤怠シートは隠す。ほかの処理と重なったら知らせる', () => {
  const shop = createShop();
  shop.addStaff({ staff_id: HANAKO, name: '見本 花子', email: 'hanako@example.com', hire_date: '2026-06-01' });
  shop.work('2026-10', ICHIRO, { 5: ['10:00', '19:00'] });
  shop.work('2026-11', ICHIRO, { 4: ['10:00', '20:00'] });
  shop.work('2026-11', HANAKO, { 5: ['09:00', '19:00'] });
  shop.gas.host.lockBusy = 'script';
  assert.throws(() => shop.gas.call('rebuildAllAttendanceLogs_'), /ほかの処理が実行中です/);
  shop.gas.host.lockBusy = false;
  assert.deepEqual([...shop.gas.call('rebuildAllAttendanceLogs_')].sort(),
    ['出勤簿_見本 花子_2026-11', '出勤簿_試験 一郎_2026-10', LOG]);
  assert.deepEqual([shop.gas.values(LOG), shop.gas.values('出勤簿_見本 花子_2026-11')].map(v => [hours(v[33][8]), hours(v[33][10])]), [[9, 1], [9, 1]]);
  assert.deepEqual([...shop.gas.evaluate('getSpreadsheet().getSheets()')].filter(s => s.isSheetHidden()).map(s => s.getName()), ['勤怠_202610', '勤怠_202611']);
});

test('出勤簿の自動の作り直し: 1 人分が失敗しても、ほかの人の分は作り、失敗した分は次の回にやり直す。時間がかかるときも、残りは次の回', () => {
  const shop = createShop();
  shop.addStaff({ staff_id: HANAKO, name: '見本 花子', email: 'hanako@example.com', hire_date: '2026-06-01' });
  shop.work('2026-11', ICHIRO, { 4: ['10:00', '20:00'] });
  shop.work('2026-11', HANAKO, { 5: ['09:00', '19:00'] });
  const names = [LOG, '出勤簿_見本 花子_2026-11'];
  const made = () => names.map(name => shop.gas.hasSheet(name));
  shop.gas.evaluate(`var __rebuild = rebuildAttendanceLogSheet_;
    rebuildAttendanceLogSheet_ = function (id, ym) { if (id === '${ICHIRO}') throw new Error('書けません'); return __rebuild(id, ym); };`);
  shop.gas.call('attendanceLogRebuildTrigger');
  assert.deepEqual(made(), [false, true]);
  shop.gas.evaluate('rebuildAttendanceLogSheet_ = __rebuild');
  shop.gas.call('attendanceLogRebuildTrigger');
  assert.deepEqual(made(), [true, true]);

  // 1 枚に 5 分かかるとき（Apps Script の 1 回の実行は 6 分まで）
  shop.gas.evaluate(`getSpreadsheet().getSheets().filter(function (s) { return /^出勤簿_/.test(s.getName()); }).forEach(function (s) { getSpreadsheet().deleteSheet(s); })`);
  for (const id of [ICHIRO, HANAKO]) shop.gas.call('markAttendanceLogDirty_', id, '2026-11');
  const { host } = shop.gas;
  const { now } = host;
  let spent = 0;
  host.now = () => now() + spent;
  host.spendMinutes = minutes => { spent += minutes * 60 * 1000; };
  shop.gas.evaluate('rebuildAttendanceLogSheet_ = function (id, ym) { __host.spendMinutes(5); return __rebuild(id, ym); }');
  shop.gas.call('attendanceLogRebuildTrigger');
  assert.equal(made().filter(Boolean).length, 1);
  shop.gas.call('attendanceLogRebuildTrigger');
  assert.deepEqual(made(), [true, true]);
});

test('出勤簿シート: 使わない行と列を残さない。前からある大きなシート・小さなシートも、同じ大きさにそろえる', () => {
  const shop = createShop();
  normalNovember(shop);
  const size = () => JSON.parse(shop.gas.evaluate(`JSON.stringify((function (s) { return [s.getMaxRows(), s.getMaxColumns()]; })(__book.getSheetByName('${LOG}')))`));
  rebuild(shop);
  const values = shop.gas.values(LOG);
  const [rows, columns] = size();
  assert.ok(rows >= values.length && rows <= values.length + 3 && columns >= 13 && columns <= 14, `${rows} 行 × ${columns} 列`);
  for (const resize of [
    'sheet.insertRowsAfter(sheet.getMaxRows(), 960); sheet.insertColumnsAfter(sheet.getMaxColumns(), 12); sheet.getRange(900, 20).setValue("メモ");',
    'sheet.deleteRows(11, sheet.getMaxRows() - 10); sheet.deleteColumns(6, sheet.getMaxColumns() - 5);',
  ]) {
    shop.gas.evaluate(`(function (sheet) { ${resize} })(__book.getSheetByName('${LOG}'))`);
    assert.notDeepEqual(size(), [rows, columns]);
    rebuild(shop);
    assert.deepEqual(size(), [rows, columns]);
    assert.deepEqual(shop.gas.values(LOG), values);
  }
});

test('出勤簿シート: 退職した人が入り直しても、前に勤めていた月のシートは、全員分の作り直しで書き直さない', () => {
  const shop = createShop();
  normalNovember(shop);
  rebuild(shop);
  const before = shop.gas.values(LOG);
  let day = 11;
  const rebuildAll = hireDate => {
    shop.setStaff(ICHIRO, { hire_date: hireDate });
    shop.now(`2026-12-${day++} 03:00`); // 1 日 1 回の作り直し
    shop.gas.call('attendanceLogRebuildTrigger');
    shop.gas.call('rebuildAllAttendanceLogs_'); // メニューの「出勤簿を再生成」
    return shop.gas.values(LOG);
  };
  assert.deepEqual(rebuildAll('2026-12-01'), before);
  assert.notDeepEqual(rebuildAll('2026-11-04'), before); // 入社した月からは作り直す
});

test('出勤簿シート: また入社した人の前に勤めていた月は、残っていた申請・有給の審査では書き直さず、勤怠を直したら作り直す', () => {
  const late = { staffId: ICHIRO, date: '2026-11-04', type: 'late_arrival', reason: '電車の遅れ', details: { reasonType: 'personal', actualStart: '10:10' } };
  const shop = createShop({ now: '2026-12-02 12:00' });
  shop.shift('2026-11', { [NAME]: { 4: '10:00-19:00', 5: '10:00-19:00' } });
  shop.work('2026-11', ICHIRO, { 4: ['10:10', '19:00'], 5: ['10:00', '19:00'] });
  assert.equal(shop.staff('paid-leave/request', { staffId: ICHIRO, leaveDate: '2026-11-28' }).success, true);
  const wait = () => shop.gas.call('attendanceLogRebuildTrigger');
  const planned = () => hours(shop.gas.values(LOG)[0][7]);
  wait();
  assert.equal(planned(), 16);
  shop.setStaff(ICHIRO, { hire_date: '2026-12-08' });
  shop.now('2026-12-10 10:00');
  wait();
  const before = shop.gas.values(LOG);
  const { id } = shop.staff('applications/create', late).data;
  wait();
  assert.deepEqual(shop.gas.values(LOG), before);
  assert.equal(shop.admin('applications/reject', { id, rejectionReason: '不要' }).success, true);
  const [leave] = shop.admin('paid-leave/all').data;
  assert.equal(shop.admin('paid-leave/update', { requestId: leave.id, status: 'rejected' }).success, true);
  wait();
  assert.deepEqual(shop.gas.values(LOG), before);
  // 前の月の勤怠を直したときも、直した月の出勤簿だけを作り直す
  shop.work('2026-10', ICHIRO, { 30: ['10:00', '19:00'] });
  assert.equal(save(shop, { date: '2026-10-29', clockIn: '10:00', clockOut: '19:00' }).success, true);
  wait();
  assert.deepEqual([shop.gas.hasSheet(LOG.replace('202611', '202610')), shop.gas.values(LOG)], [true, before]);
  assert.equal(save(shop, { date: '2026-11-05', clockIn: '10:00', clockOut: '20:00' }).success, true);
  wait();
  assert.notDeepEqual(shop.gas.values(LOG), before);
});

test('出勤簿シート: 入社日を後の月に打ち間違えていても、打刻のたびに更新し、入社日を直せば「要確認」が消える', () => {
  const shop = createShop({ now: '2026-11-04 10:00' });
  shop.setStaff(ICHIRO, { hire_date: '2026-12-02' });
  shop.shift('2026-11', { [NAME]: { 4: '10:00-19:00', 5: '10:00-19:00' } });
  const total = () => { const v = shop.gas.values(LOG); return [v[33][1], hours(v[33][8]), /要確認/.test(v[7][12])]; };
  for (const day of ['04', '05']) {
    for (const [time, type] of [['10:00', 'clock_in'], ['19:00', 'clock_out']]) {
      shop.now(`2026-11-${day} ${time}`);
      assert.equal(shop.staff('clock', { staffId: ICHIRO, type }).success, true);
      shop.gas.call('attendanceLogRebuildTrigger');
    }
  }
  assert.deepEqual(total(), ['2日', 16, true]);
  shop.setStaff(ICHIRO, { hire_date: '2026-11-02' });
  shop.now('2026-11-06 03:00');
  shop.gas.call('attendanceLogRebuildTrigger');
  assert.deepEqual(total(), ['2日', 16, false]);
});

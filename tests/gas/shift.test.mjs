// シフト表の読み取りと、シフト表の「有給」の自動の登録・取り消しのテスト。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createShop, ICHIRO, HANAKO } from './shop.mjs';

const NAME = '試験 一郎';
const detail = (shop, staffId = ICHIRO) => shop.admin('staff/detail', {}, { staffId }).data;
const balance = shop => detail(shop).paidLeaveBalance;
const leaves = (shop, staffId) => shop.admin('paid-leave/all').data.filter(r => r.staffId === staffId).map(r => [r.leaveDate, r.status]);
/** 付与日がまだの 2 人（有給の自動の付与が、日数の確認に混ざらない）。 */
const twoPeople = (ichiro, hanako) => {
  const shop = createShop({ now: '2026-12-10 12:00' });
  shop.setStaff(ICHIRO, { hire_date: '2026-09-01', paid_leave_balance: ichiro });
  shop.addStaff({ staff_id: HANAKO, name: '見本 花子', email: 'hanako@example.com', hire_date: '2026-09-01', paid_leave_balance: hanako });
  return shop;
};

// ---- シフト表の読み取り ----

test('シフト表の書き方: 有給・休み・時刻のいろいろな書き方を読む。読めないセルは給与計算で止める', () => {
  const shop = createShop({ now: '2026-12-10 12:00', settings: {} });
  shop.shift('2026-12', {
    [NAME]: {
      1: ' 9：00〜18：00 ', 2: '９:00-18:00', 3: '10:00–19:00(仮)', 4: '×', 5: 'OFF', 6: '-', 7: 'off',
      8: '有休', 9: '年休', 10: '有給休暇', 11: '有 給', 12: '１０時から', 13: '',
    },
  });
  const { shifts } = shop.staff('shifts/staff-month', undefined, { staffId: ICHIRO, year: 2026, month: 12 }).data;
  const cell = d => shifts.find(s => s.date === `2026-12-${String(d).padStart(2, '0')}`);
  assert.deepEqual([cell(1), cell(2)].map(s => [s.startTime, s.endTime, s.isOff, s.isTentative]), [['09:00', '18:00', false, false], ['09:00', '18:00', false, false]]);
  assert.deepEqual([cell(3).startTime, cell(3).isTentative], ['10:00', true]);
  assert.deepEqual([4, 5, 6, 7].map(d => [cell(d).isOff, !!cell(d).isPaidLeave]), Array(4).fill([true, false]));
  assert.deepEqual([8, 9, 10, 11].map(d => [cell(d).isOff, cell(d).isPaidLeave]), Array(4).fill([true, true]));
  assert.deepEqual([cell(12).parseError, cell(12).startTime, cell(13)], ['１０時から', undefined, undefined]);
});

test('シフト表: 日付が文字（12/8・2026/12/8・2026-12-8）でも同じ日として読む', () => {
  // 先頭の ' は、日付に変えずに文字のまま入れるときの書き方
  for (const date of ["'12/8", "'2026/12/8", "'2026-12-8", "' 12/08 "]) {
    const shop = createShop({ now: '2026-12-10 12:00' });
    shop.gas.setSheet('シフト_202612', [['日付', '曜日', NAME], [date, '火', '10:00-19:00'], ['', '', '11:00-20:00'], ['合計', '', '1 日']]);
    const { shifts } = shop.staff('shifts/staff-month', undefined, { staffId: ICHIRO, year: 2026, month: 12 }).data;
    assert.deepEqual(shifts.map(s => [s.date, s.startTime, s.endTime]), [['2026-12-08', '10:00', '19:00']], date);
  }
});

test('同じ氏名の退職者がいても、シフトは在籍中の人のものとして読む', () => {
  const shop = createShop({ now: '2026-12-10 12:00' });
  shop.addStaff({ staff_id: 'S100009', name: NAME, email: 'old@example.com', hire_date: '2025-01-05', status: 'inactive', retire_date: '2025-12-31' });
  shop.shift('2026-12', { [NAME]: { 10: '10:00-19:00' } });
  const days = staffId => shop.staff('shifts/staff-month', undefined, { staffId, year: 2026, month: 12 }).data.shifts.filter(s => !s.isOff).map(s => s.date);
  assert.deepEqual([days(ICHIRO), days('S100009')], [['2026-12-10'], []]);
});

test('シフトの読み取り（スタッフの画面）: 本人の分だけを返し、承認済みの有給の日は「有給」にする', () => {
  const shop = twoPeople(5, 5);
  shop.shift('2026-12', { [NAME]: { 21: '10:00-19:00', 22: '10:00-19:00', 23: '10:00-19:00' }, '見本 花子': { 21: '12:00-20:00', 22: '12:00-20:00', 23: '12:00-20:00' } });
  shop.paidLeave(ICHIRO, '2026-12-22');
  shop.paidLeave(ICHIRO, '2026-12-23', 'pending');
  shop.paidLeave(HANAKO, '2026-12-21');
  const { shifts } = shop.staff('shifts/staff-month', undefined, { staffId: ICHIRO, year: 2026, month: 12 }).data;
  assert.equal(shifts.length, 31);
  const days = shifts.filter(s => !s.isOff || s.isPaidLeave).sort((a, b) => (a.date < b.date ? -1 : 1));
  assert.deepEqual(days.map(s => [s.staffId, s.date.slice(8), s.startTime, !!s.isPaidLeave]), [
    [ICHIRO, '21', '10:00', false], [ICHIRO, '22', undefined, true], [ICHIRO, '23', '10:00', false],
  ]);
});

test('シフト: 有給の申請が承認待ちの日に、印を付ける（シフト表に書いてある、本人の日だけ）', () => {
  const shop = createShop();
  shop.addStaff({ staff_id: HANAKO, name: '見本 花子', email: 'hanako@example.com', hire_date: '2026-06-01' });
  shop.shift('2026-12', { [NAME]: { 21: '10:00-19:00', 22: '10:00-19:00', 23: '10:00-19:00', 24: '' } });
  shop.paidLeave(ICHIRO, '2026-12-21', 'pending');
  shop.paidLeave(ICHIRO, '2026-12-22', 'rejected');
  shop.paidLeave(HANAKO, '2026-12-23', 'pending');
  shop.paidLeave(ICHIRO, '2026-12-24', 'pending');
  const { shifts } = shop.staff('shifts/staff-month', undefined, { staffId: ICHIRO, year: 2026, month: 12 }).data;
  assert.deepEqual(shifts.filter(s => s.paidLeavePending).map(s => [s.date, s.startTime, s.isOff]), [['2026-12-21', '10:00', false]]);
  assert.equal(shifts.some(s => s.date === '2026-12-24'), false);
});

// ---- シフト表の「有給」 ----

test('シフト表の「有給」: 残日数から承認待ちの分を引いて、早い日から登録する。承認待ちの申請があれば承認にする', () => {
  const shop = twoPeople(2, 1);
  shop.paidLeave(ICHIRO, '2026-12-24', 'pending');
  shop.paidLeave(ICHIRO, '2026-12-25', 'pending');
  shop.shift('2026-12', { [NAME]: { 24: '有給', 28: '有給' } });
  shop.shift('2027-01', { '見本 花子': { 6: '有給', 5: '有給' } });
  const overview = () => shop.admin('paid-leave/overview').data.map(r => [r.balance, r.pending, r.shiftPaidLeaveUnregistered]);
  // 一郎: 24 日は申請を承認。残り 1 日は 25 日の申請の分なので、28 日は登録しない
  assert.deepEqual(overview(), [[1, 1, ['2026-12-28']], [0, 0, ['2027-01-06']]]);
  assert.deepEqual(overview(), [[1, 1, ['2026-12-28']], [0, 0, ['2027-01-06']]]);
  assert.deepEqual(leaves(shop, ICHIRO), [['2026-12-24', 'approved'], ['2026-12-25', 'pending']]);
  assert.deepEqual(leaves(shop, HANAKO), [['2027-01-05', 'approved']]);
});

test('シフト表の「有給」: 取り消すのは、シフト表から登録した分だけ。書きかけの（仮）では取り消さない', () => {
  const shop = twoPeople(5, 0);
  assert.equal(shop.admin('paid-leave/register', { staffId: ICHIRO, leaveDate: '2026-12-22' }).success, true);
  shop.paidLeave(ICHIRO, '2026-12-23');
  const sync = cells => {
    shop.shift('2026-12', { [NAME]: cells });
    const [mine] = shop.admin('paid-leave/overview').data;
    return [mine.balance, leaves(shop, ICHIRO).filter(r => r[1] === 'approved').map(r => r[0]), mine.paidLeaveNotInShift];
  };
  const byHand = ['2026-12-22', '2026-12-23'];
  assert.deepEqual(sync({ 22: '10:00-19:00', 23: '休', 24: '有給' }), [3, [...byHand, '2026-12-24'], []]);
  assert.deepEqual(sync({ 22: '10:00-19:00', 23: '休', 24: '(仮)10:00-19:00' }), [3, [...byHand, '2026-12-24'], []]);
  assert.deepEqual(sync({ 22: '10:00-19:00', 23: '休', 24: '10:00-19:00' }), [4, byHand, []]);
});

test('シフト表の「有給」: 管理者が取り消した日は、シフト表を直しても残日数が二重に戻らない。申請の承認も 1 日ずつ', () => {
  const shop = twoPeople(5, 1);
  const sync = cells => {
    shop.shift('2026-12', cells);
    return shop.admin('paid-leave/overview').data.map(r => r.balance);
  };
  assert.deepEqual(sync({ [NAME]: { 24: '有給' } }), [4, 1]);
  const [{ id: requestId }] = shop.admin('paid-leave/all').data;
  assert.equal(shop.admin('paid-leave/update', { requestId, status: 'rejected' }).success, true);
  assert.deepEqual(sync({ [NAME]: { 24: '有給' } }), [5, 1]); // 取り消した日は、登録し直さない
  assert.deepEqual(sync({ [NAME]: { 24: '10:00-19:00' } }), [5, 1]);
  assert.deepEqual(leaves(shop, ICHIRO), [['2026-12-24', 'rejected']]);
  // 承認済みの日は「承認待ち」に数えない（残り 1 日でも登録できる）
  shop.paidLeave(HANAKO, '2026-12-01');
  assert.deepEqual(sync({ '見本 花子': { 1: '有給', 25: '有給' } }), [5, 0]);
  // 承認待ちの 2 日が、どちらもシフト表で有給（残り 2 日）
  shop.setStaff(ICHIRO, { paid_leave_balance: 2 });
  shop.paidLeave(ICHIRO, '2026-12-28', 'pending');
  shop.paidLeave(ICHIRO, '2026-12-29', 'pending');
  assert.deepEqual(sync({ [NAME]: { 28: '有給', 29: '有給' } }), [0, 0]); // 花子の列がなくなっても、登録した有給は取り消さない
  assert.deepEqual(leaves(shop, ICHIRO).map(r => r[1]), ['rejected', 'approved', 'approved']);
});

test('シフト表の「有給」: 見るのは前月から 3 か月先まで。退職した人・ほかの人の列では登録しない', () => {
  const shop = twoPeople(5, 5);
  shop.setStaff(HANAKO, { status: 'inactive', retire_date: '2027-12-31' });
  for (const ym of ['2026-10', '2026-11', '2026-12', '2027-03', '2027-04']) {
    shop.shift(ym, { [NAME]: { 9: '有給' }, '見本 花子': { 10: '有給' }, '別人 次郎': { 11: '有給' } });
  }
  shop.admin('paid-leave/overview');
  assert.deepEqual(leaves(shop, ICHIRO).map(r => r[0]), ['2026-11-09', '2026-12-09', '2027-03-09']);
  assert.deepEqual([balance(shop), detail(shop, HANAKO).paidLeaveBalance, shop.admin('paid-leave/all').data.length], [2, 5, 3]);
});

test('シフト表の「有給」: 確定したかを確かめられない月（給与のシートの見出しが変えられた）があっても、ほかの月とほかの人の日は反映する', () => {
  const shop = twoPeople(5, 5);
  const sync = () => {
    const result = shop.gas.call('ensureShiftPaidLeaveSynced_', true);
    return ['registered', 'cancelled', 'skipped'].map(key => result[key].map(x => `${x.name} ${x.date}${x.reason ? `: ${x.reason}` : ''}`));
  };
  shop.shift('2026-11', { [NAME]: { 24: '有給' } });
  assert.deepEqual(sync(), [['試験 一郎 2026-11-24'], [], []]);
  // 11/24 の有給を 11/25 に移した後、11 月分の給与のシートを読めなくなった
  shop.shift('2026-11', { [NAME]: { 24: '休', 25: '有給' } });
  shop.shift('2026-12', { [NAME]: { 14: '有給' }, '見本 花子': { 15: '有給' } });
  shop.gas.setSheet('給与_202611', [['スタッフID', '氏名'], [HANAKO, '見本 花子']]);
  const [registered, cancelled, skipped] = sync();
  assert.deepEqual([registered, cancelled], [['試験 一郎 2026-12-14', '見本 花子 2026-12-15'], []]);
  assert.deepEqual(skipped.map(x => x.slice(0, 16)), ['試験 一郎 2026-11-24', '試験 一郎 2026-11-25']);
  skipped.forEach(x => assert.match(x, /: シート「給与_202611」の 1 行目に、見出し「.+」が見つかりません。見出しを元に戻してください$/));
  // 読めるようになったら、残りも反映する
  shop.gas.setSheet('給与_202611', []);
  assert.deepEqual(sync(), [['試験 一郎 2026-11-25'], ['試験 一郎 2026-11-24'], []]);
  assert.deepEqual([balance(shop), detail(shop, HANAKO).paidLeaveBalance], [3, 4]);
});

test('シフト表の「有給」: 残日数が足りない人の早い日を確かめられなかったら、その 1 日分を残しておき、後の日で先に使わない（ほかの人は関係ない）', () => {
  const shop = twoPeople(2, 1);
  const sync = () => { shop.admin('paid-leave/overview'); return [balance(shop), leaves(shop, ICHIRO).map(r => r[0])]; };
  shop.shift('2026-11', { [NAME]: { 25: '有給' } });
  shop.shift('2026-12', { [NAME]: { 14: '有給', 15: '有給' }, '見本 花子': { 16: '有給' } });
  shop.gas.setSheet('給与_202611', [['スタッフID', '氏名'], [HANAKO, '見本 花子']]); // 11 月分は、確定したかを確かめられない
  assert.deepEqual(sync(), [1, ['2026-12-14']]);
  assert.deepEqual(leaves(shop, HANAKO), [['2026-12-16', 'approved']]);
  assert.deepEqual(sync(), [1, ['2026-12-14']]);
  shop.gas.setSheet('給与_202611', []);
  assert.deepEqual(sync(), [0, ['2026-12-14', '2026-11-25']]);
});

test('シフト表の「有給」: 早い日を登録できなくても、後の日のために残しておく分を多く数えない', () => {
  // シフト表の「有給」は 11/25 と 12/14
  const after = (days, prepare) => {
    const shop = twoPeople(days, 0);
    shop.shift('2026-11', { [NAME]: { 25: '有給' } });
    shop.shift('2026-12', { [NAME]: { 14: '有給' } });
    prepare(shop);
    shop.admin('paid-leave/overview');
    return [balance(shop), leaves(shop, ICHIRO).sort()];
  };
  const breakNovember = shop => shop.gas.setSheet('給与_202611', [['スタッフID', '氏名'], [HANAKO, '見本 花子']]); // 11/25 を確かめられない
  const requested = date => shop => { shop.paidLeave(ICHIRO, date, 'pending'); breakNovember(shop); };
  // 後の日に本人の申請（承認待ち）があれば、その申請の分で承認済みにする
  assert.deepEqual(after(1, requested('2026-12-14')), [0, [['2026-12-14', 'approved']]]);
  // 早い日に本人の申請があれば、残しておくのはその 1 日分だけ
  assert.deepEqual(after(2, requested('2026-11-25')), [1, [['2026-11-25', 'pending'], ['2026-12-14', 'approved']]]);
  // 出勤していて、もう有給にならない日の分は、残しておかない
  assert.deepEqual(after(1, shop => shop.work('2026-11', ICHIRO, { 25: ['10:00', '19:00'] })), [0, [['2026-12-14', 'approved']]]);
});

test('シフト表の「有給」を登録すると、その日の希望休は取り消し、出勤簿も作り直す', () => {
  const shop = twoPeople(4, 0);
  shop.gas.evaluate('ensureShiftRequestsRowBased_(getOrCreateSheet(SHEETS.SHIFT_REQUESTS))');
  for (const day of ['08', '24']) shop.gas.appendRow('希望休申請', ['x', ICHIRO, '', '2026-12', `2026-12-${day}`, '審査待ち', '', '', '', '', '']);
  shop.shift('2026-12', { [NAME]: { 9: '10:00-19:00' } });
  shop.work('2026-12', ICHIRO, { 9: ['10:00', '19:00'] });
  shop.gas.call('attendanceLogRebuildTrigger');
  const remarks = () => {
    shop.gas.call('attendanceLogRebuildTrigger');
    return shop.gas.values('出勤簿_試験 一郎_2026-12')[10][12];
  };
  assert.equal(remarks(), '');
  shop.shift('2026-12', { [NAME]: { 8: '有給', 9: '10:00-19:00' } });
  shop.admin('paid-leave/overview');
  assert.equal(remarks(), '有給');
  assert.deepEqual(shop.gas.rows('希望休申請').map(r => r['日付'].slice(0, 10)), ['2026-12-24']);
  shop.shift('2026-12', { [NAME]: { 8: '休', 9: '10:00-19:00' } });
  shop.admin('paid-leave/overview');
  assert.equal(remarks(), '');
});

test('シフト表の「有給」: 年を 1 年まちがえて登録した分は、残日数を変えずに日付だけを直す', () => {
  const shop = twoPeople(4, 0);
  const add = (date, approvedAt, remarks) => shop.gas.appendRow('有給休暇', [date, ICHIRO, NAME, '', date, '承認', approvedAt, remarks]);
  add('2026-01-05', '2026-12-10T00:00:00.000Z', 'シフト表から登録'); // 本当は 2027-01-05
  add('2026-01-06', '2026-12-10T00:00:00.000Z', '管理者が登録'); // 手で登録した日は直さない
  shop.shift('2027-01', { [NAME]: { 5: '有給', 6: '10:00-19:00' } });
  shop.admin('paid-leave/overview');
  shop.admin('paid-leave/overview');
  assert.deepEqual(leaves(shop, ICHIRO), [['2027-01-05', 'approved'], ['2026-01-06', 'approved']]);
  assert.equal(balance(shop), 4);
});

test('シフト表の「有給」: 年のまちがいを直すのは、シフト表から登録した日で、正しい年の同じ日が「有給」のときだけ', () => {
  const shop = twoPeople(5, 0);
  const add = (staffId, date, remarks = 'シフト表から登録') => shop.gas.appendRow('有給休暇', [date + staffId, staffId, '', '', date, '承認', '2026-12-10T00:00:00.000Z', remarks]);
  add(HANAKO, '2027-01-05');
  add(ICHIRO, '2026-01-05'); // → 2027-01-05
  add(ICHIRO, '2027-12-24'); // → 2026-12-24
  add(ICHIRO, '2026-01-06'); // 正しい年の日は出勤
  add(ICHIRO, '2026-01-07'); // 正しい年の日は、もう登録されている
  add(ICHIRO, '2027-01-07');
  add(ICHIRO, '2026-01-08', '管理者が登録');
  add(ICHIRO, '2026-01-09'); // 正しい年の日は（仮）
  shop.shift('2026-12', { [NAME]: { 24: '有給' } });
  shop.shift('2027-01', { [NAME]: { 5: '有給', 6: '10:00-19:00', 7: '有給', 8: '有給', 9: '有給(仮)' }, '見本 花子': { 5: '有給' } });
  shop.admin('paid-leave/overview');
  assert.deepEqual(leaves(shop, ICHIRO).map(r => r[0]),
    ['2027-01-05', '2026-12-24', '2026-01-06', '2026-01-07', '2027-01-07', '2026-01-08', '2026-01-09', '2027-01-08']);
  assert.equal(balance(shop), 4); // 新しく登録した 1 月 8 日の分だけ減る
});

test('打刻画面を開いたときに、有給の付与・時効と、シフト表の「有給」が反映される', () => {
  const shop = createShop({ now: '2026-12-10 09:00' });
  shop.setStaff(ICHIRO, { hire_date: '2026-06-10', paid_leave_balance: 0 });
  shop.addStaff({ staff_id: HANAKO, name: '見本 花子', email: 'hanako@example.com', hire_date: '2026-11-01' });
  shop.shift('2026-12', { [NAME]: { 24: '有給' } });
  const { data } = shop.staff('submissions/clock-gate', undefined, { staffId: ICHIRO });
  assert.equal(shop.gas.rows('スタッフマスター')[0]['有給残日数'], 9); // 10 日付いて、1 日使った
  assert.equal(data.paidLeaveNotice, null);
  // 期限（2027-12-09）の 6 か月前からは、残りの日数を知らせる
  shop.now('2027-06-10 09:00');
  shop.paidLeave(HANAKO, '2027-05-10'); // ほかの人の有給は数えない
  assert.deepEqual(shop.staff('submissions/clock-gate', undefined, { staffId: ICHIRO }).data.paidLeaveNotice, { deadline: '2027-12-09', remaining: 4, required: 5 });
});

// 有給の日数（申請・承認・登録・付与・時効・数え直し・年 5 日）のテスト。期待値は手計算。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createShop, normalNovember, ICHIRO, HANAKO } from './shop.mjs';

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
/** 2026-01-14 に入社した人（最初の付与は 2026-07-14）。 */
const leaveShop = now => {
  const shop = createShop({ now });
  shop.setStaff(ICHIRO, { hire_date: '2026-01-14', paid_leave_balance: 0 });
  return shop;
};
/** 入社日を指定した人（付与の記録はまだない）。 */
const hiredOn = (hire_date, paid_leave_balance = 0) => {
  const shop = createShop({ now: '2026-12-10 12:00' });
  shop.setStaff(ICHIRO, { hire_date, paid_leave_balance });
  return shop;
};

// ---- 申請・承認・登録 ----

test('有給の申請: 残日数から承認待ちの分を引いて、足りなければ受け付けない。ほかの人の分は関係ない', () => {
  const shop = twoPeople(2, 1);
  const request = (staffId, leaveDate) => shop.staff('paid-leave/request', { staffId, leaveDate });
  const state = staffId => {
    const { balance, pending } = shop.staff('paid-leave/balance', undefined, { staffId }).data;
    return [balance, pending];
  };
  shop.paidLeave(ICHIRO, '2026-12-21'); // 承認済み（残日数からは引いてある）
  assert.equal(request(HANAKO, '2026-12-24').success, true);
  assert.equal(request(ICHIRO, '2026-12-24').success, true);
  assert.equal(request(ICHIRO, '2026-12-25').success, true);
  assert.match(request(ICHIRO, '2026-12-28').error, /日数が足りない/);
  assert.match(request(HANAKO, '2026-12-25').error, /日数が足りない/);
  assert.deepEqual([state(ICHIRO), state(HANAKO)], [[2, 2], [1, 1]]);
  assert.deepEqual([leaves(shop, ICHIRO).length, leaves(shop, HANAKO).length], [3, 1]);
});

test('有給の承認: 残日数がない・同じ日が承認済み・出勤した日は承認しない。取り消すと戻る', () => {
  const shop = twoPeople(1, 5);
  for (const date of ['2026-12-08', '2026-12-24', '2026-12-24', '2026-12-25']) shop.paidLeave(ICHIRO, date, 'pending');
  shop.paidLeave(HANAKO, '2026-12-24', 'approved');
  shop.work('2026-12', ICHIRO, { 8: ['10:00', '19:00'] });
  shop.work('2026-12', HANAKO, { 25: ['10:00', '19:00'] });
  const [worked, first, second, other] = shop.admin('paid-leave/all').data.filter(r => r.staffId === ICHIRO).map(r => r.id);
  const update = (requestId, status) => shop.admin('paid-leave/update', { requestId, status });
  const left = () => [detail(shop).paidLeaveBalance, detail(shop, HANAKO).paidLeaveBalance];
  assert.match(update(worked, 'approved').error, /出勤の記録/);
  assert.deepEqual(update(first, 'approved').data, { balance: 0 });
  assert.match(update(second, 'approved').error, /すでに有給/);
  assert.match(update(other, 'approved').error, /残り日数が足りません/);
  assert.deepEqual(left(), [0, 5]);
  assert.deepEqual(update(first, 'rejected').data, { balance: 1 });
  assert.deepEqual(left(), [1, 5]);
  assert.equal(update(other, 'approved').success, true);
  assert.deepEqual(left(), [0, 5]);
  assert.deepEqual(leaves(shop, ICHIRO), [['2026-12-08', 'pending'], ['2026-12-24', 'rejected'], ['2026-12-24', 'pending'], ['2026-12-25', 'approved']]);
});

test('有給の登録（管理者）: 同じ日の申請は承認にし、ほかの承認待ちの日数は残す。希望休は取り消す', () => {
  const shop = twoPeople(2, 1);
  shop.paidLeave(ICHIRO, '2026-12-24', 'pending');
  shop.paidLeave(ICHIRO, '2026-12-25', 'pending');
  shop.gas.evaluate('ensureShiftRequestsRowBased_(getOrCreateSheet(SHEETS.SHIFT_REQUESTS))');
  const offDay = (staffId, date, status) => shop.gas.appendRow('希望休申請', ['x', staffId, '', '2026-12', date, status, '', '', '', '', '']);
  offDay(ICHIRO, '2026-12-23', '審査待ち');
  offDay(ICHIRO, '2026-12-24', '審査待ち');
  offDay(HANAKO, '2026-12-24', '承認');
  offDay(ICHIRO, '2026-12-24', '却下');
  const register = (staffId, leaveDate) => shop.admin('paid-leave/register', { staffId, leaveDate });
  shop.paidLeave(HANAKO, '2026-12-01'); // 承認済みの日は、承認待ちに数えない
  const { convertedPending, removedOffDays, balance: left } = register(ICHIRO, '2026-12-24').data;
  assert.deepEqual([convertedPending, removedOffDays, left, balance(shop)], [true, 1, 1, 1]);
  assert.deepEqual(leaves(shop, ICHIRO), [['2026-12-24', 'approved'], ['2026-12-25', 'pending']]);
  assert.deepEqual(shop.gas.rows('希望休申請').map(r => [r['スタッフID'], r['日付'].slice(0, 10), r['ステータス']]), [
    [ICHIRO, '2026-12-23', '審査待ち'], [HANAKO, '2026-12-24', '承認'], [ICHIRO, '2026-12-24', '却下'],
  ]);
  assert.match(register(ICHIRO, '2026-12-24').error, /すでに有給/);
  assert.match(register(ICHIRO, '2026-12-28').error, /残り 1 日・ほかの承認待ち 1 日/);
  assert.equal(register(HANAKO, '2026-12-24').success, true);
  assert.deepEqual([balance(shop), detail(shop, HANAKO).paidLeaveBalance], [1, 0]);
});

test('有給: 入社日と退職日の当日は登録でき、その外の日はできない', () => {
  const shop = twoPeople(5, 5);
  shop.setStaff(ICHIRO, { retire_date: '2026-12-25' });
  const register = leaveDate => shop.admin('paid-leave/register', { staffId: ICHIRO, leaveDate }).error;
  for (const day of ['2026-08-31', '2026-12-26']) assert.match(register(day), /入社日より前、または退職日より後/);
  for (const day of ['2026-09-01', '2026-12-25']) assert.equal(register(day), undefined, day);
  assert.deepEqual([balance(shop), leaves(shop, ICHIRO)], [3, [['2026-09-01', 'approved'], ['2026-12-25', 'approved']]]);
});

test('給与を確定した月の有給は、取り消せない', () => {
  const shop = createShop();
  shop.setStaff(ICHIRO, { hire_date: '2026-09-01', paid_leave_balance: 3 });
  const { requestId } = shop.admin('paid-leave/register', { staffId: ICHIRO, leaveDate: '2026-11-07' }).data;
  normalNovember(shop);
  assert.equal(shop.finalize('2026-11').success, true);
  assert.match(shop.admin('paid-leave/update', { requestId, status: 'rejected' }).error, /確定済み/);
  assert.equal(balance(shop), 2);
});

test('有給の日に出勤した人の有給は、管理者が取り消せる（給与計算が「有給の日に出勤」で止まるため）', () => {
  const shop = twoPeople(4, 0);
  const { requestId, balance: left } = shop.admin('paid-leave/register', { staffId: ICHIRO, leaveDate: '2026-12-08' }).data;
  assert.equal(left, 3);
  shop.work('2026-12', ICHIRO, { 8: ['10:00', '19:00'] });
  assert.equal(shop.admin('paid-leave/update', { requestId, status: 'rejected' }).success, true);
  assert.equal(balance(shop), 4);
  assert.match(shop.admin('paid-leave/update', { requestId, status: 'approved' }).error, /出勤の記録/);
});

test('有給の画面: 残日数・承認待ち・次の付与は、本人の分だけで計算する。却下された日は、もう一度申請できる', () => {
  const shop = createShop({ now: '2026-12-10 12:00' });
  shop.setStaff(ICHIRO, { hire_date: '2026-01-14', paid_leave_balance: 0 });
  shop.addStaff({ staff_id: HANAKO, name: '見本 花子', email: 'hanako@example.com', hire_date: '2026-09-01', paid_leave_balance: 2 });
  shop.addStaff({ staff_id: 'S100003', name: '見本 次郎', email: 'jiro@example.com', hire_date: '2026-01-14', status: 'inactive', retire_date: '2026-11-30' });
  shop.paidLeave(ICHIRO, '2026-12-01');
  shop.paidLeave(ICHIRO, '2026-12-24', 'pending');
  shop.paidLeave(ICHIRO, '2026-12-25', 'rejected');
  shop.paidLeave(HANAKO, '2026-12-28', 'pending');
  const rows = () => shop.admin('paid-leave/overview').data.map(r => [r.staffId, r.balance, r.pending, r.available, r.nextGrant.date]);
  assert.deepEqual(rows(), [[ICHIRO, 10, 1, 9, '2027-07-14'], [HANAKO, 2, 1, 1, '2027-03-01']]);
  const mine = staffId => shop.staff('paid-leave/balance', undefined, { staffId }).data;
  assert.deepEqual([ICHIRO, HANAKO].map(id => [mine(id).balance, mine(id).pending, mine(id).history.length]), [[10, 1, 3], [2, 1, 1]]);
  assert.equal(shop.staff('paid-leave/request', { staffId: ICHIRO, leaveDate: '2026-12-25' }).success, true);
  assert.match(shop.staff('paid-leave/request', { staffId: ICHIRO, leaveDate: '2026-12-01' }).error, /すでに有給を申請/);
  assert.equal(mine(ICHIRO).pending, 2);
});

// ---- 付与・時効 ----

test('有給の付与日: 同じ日のない月は翌月 1 日。年末・うるう年・2 年後の時効も正しい', () => {
  const shop = createShop({ now: '2026-12-29 12:00' });
  shop.setStaff(ICHIRO, { hire_date: '2026-08-29', paid_leave_balance: 0 });
  shop.addStaff({ staff_id: HANAKO, name: '見本 花子', email: 'hanako@example.com', hire_date: '2026-06-30', paid_leave_balance: 0 });
  const days = [
    // 一郎: 2027/3/1（2/29 がない）・2028/2/29・2029/3/1、花子: 12/30
    ['2026-12-29', 0, 0], ['2026-12-30', 0, 10], ['2027-02-28', 0, 10], ['2027-03-01', 10, 10],
    ['2027-12-29', 10, 10], ['2027-12-30', 10, 21], ['2028-02-28', 10, 21], ['2028-02-29', 21, 21],
    ['2028-12-29', 21, 21], ['2028-12-30', 21, 23], ['2029-02-28', 21, 23], ['2029-03-01', 23, 23],
  ];
  for (const [date, ichiro, hanako] of days) {
    shop.now(date + ' 12:00');
    assert.deepEqual([balance(shop), detail(shop, HANAKO).paidLeaveBalance], [ichiro, hanako], date);
  }
  // 入社日 → 最初の付与日
  assert.deepEqual(['2026-02-28', '2026-03-31', '2026-05-31', '2026-08-31', '2026-12-31'].map(d => shop.gas.call('paidLeaveGrantDate_', d, 1)),
    ['2026-08-28', '2026-10-01', '2026-12-01', '2027-03-01', '2027-07-01']);
});

test('有給の付与と時効は、一人ひとりの入社日・記録で計算する。退職した人には付かない', () => {
  const shop = leaveShop('2026-07-14 12:00');
  shop.addStaff({ staff_id: HANAKO, name: '見本 花子', email: 'hanako@example.com', hire_date: '2026-02-20', paid_leave_balance: 1 });
  shop.addStaff({ staff_id: 'S100003', name: '見本 次郎', email: 'jiro@example.com', hire_date: '2026-01-14', paid_leave_balance: 3, status: 'inactive', retire_date: '2026-07-31' });
  const left = () => [ICHIRO, HANAKO, 'S100003'].map(id => detail(shop, id).paidLeaveBalance);
  assert.deepEqual(left(), [10, 1, 3]);
  shop.now('2026-08-20 12:00');
  assert.deepEqual(left(), [10, 11, 3]);
  shop.admin('paid-leave/register', { staffId: HANAKO, leaveDate: '2026-12-24' });
  shop.now('2027-08-20 12:00');
  assert.deepEqual(left(), [21, 21, 3]);
  shop.now('2028-08-20 12:00');
  assert.deepEqual(left(), [23, 23, 3]); // 1 回目の残り（一郎 10 日・花子 10 日）が消えて、12 日が付く
  const ledger = id => shop.gas.rows('有給付与履歴').filter(r => r['スタッフID'] === id).map(r => [r['区分'], r['対象日'].slice(0, 10), r['日数']]);
  const same = day => [['付与', `2026-${day}`, 10], ['付与', `2027-${day}`, 11], ['失効', `2028-${day}`, -10], ['付与', `2028-${day}`, 12]];
  assert.deepEqual([ledger(ICHIRO), ledger(HANAKO), ledger('S100003')], [same('07-14'), same('08-20'), []]);
});

test('有給の時効: 管理者が足した日数・引いた日数も、古い順に使ったとみなして計算する', () => {
  const shop = leaveShop('2026-07-10 12:00');
  const change = (to, from) => assert.equal(shop.admin('staff/update', { staffId: ICHIRO, paidLeaveBalance: to, paidLeaveBalanceBefore: from }).success, true);
  change(2, 0); // 付与の前に持っていた 2 日
  shop.now('2026-12-10 12:00');
  assert.equal(balance(shop), 12);
  change(15, 12); // 付与の後に足した 3 日
  for (const leaveDate of ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24']) {
    assert.equal(shop.admin('paid-leave/register', { staffId: ICHIRO, leaveDate }).success, true);
  }
  shop.now('2027-02-01 12:00');
  change(10, 11); // 1 日引く
  shop.now('2027-07-14 12:00');
  assert.equal(balance(shop), 21);
  // 4 日の有給と引いた 1 日は、前の 2 日と 1 回目の 3 日から → 1 回目の残り 7 日が消え、12 日が付く
  shop.now('2028-07-14 12:00');
  assert.equal(balance(shop), 26);
  shop.now('2028-08-01 12:00');
  change(29, 26);
  shop.now('2028-08-02 12:00');
  assert.equal(balance(shop), 29); // 処理が済んだ時効で、足した分が消えない
  assert.deepEqual(shop.gas.rows('有給付与履歴').map(r => [r['区分'], r['対象日'].slice(0, 10), r['日数'], r['処理後の残日数']]), [
    ['調整', '2026-07-10', 2, 2], ['付与', '2026-07-14', 10, 12], ['調整', '2026-12-10', 3, 15], ['調整', '2027-02-01', -1, 10],
    ['付与', '2027-07-14', 11, 21], ['失効', '2028-07-14', -7, 14], ['付与', '2028-07-14', 12, 26], ['調整', '2028-08-01', 3, 29],
  ]);
});

test('時効: 時効の日からの有給は、新しい付与分から使う。承認待ち・ほかの人の有給は関係ない', () => {
  const shop = createShop({ now: '2026-07-14 12:00' });
  shop.setStaff(ICHIRO, { hire_date: '2026-01-14', paid_leave_balance: 0 });
  shop.addStaff({ staff_id: HANAKO, name: '見本 花子', email: 'hanako@example.com', hire_date: '2026-02-20' });
  const register = (staffId, leaveDate) => assert.equal(shop.admin('paid-leave/register', { staffId, leaveDate }).success, true);
  assert.equal(balance(shop), 10);
  for (const date of ['2026-12-22', '2026-12-23', '2026-12-24']) register(ICHIRO, date);
  shop.now('2027-08-20 12:00');
  assert.equal(balance(shop), 18); // 7 + 11
  assert.equal(shop.admin('staff/update', { staffId: ICHIRO, paidLeaveBalance: 19, paidLeaveBalanceBefore: 18 }).success, true); // 1 日足す
  shop.now('2028-07-01 12:00');
  assert.equal(balance(shop), 19);
  register(ICHIRO, '2028-07-14');
  shop.paidLeave(ICHIRO, '2028-07-20', 'pending');
  register(HANAKO, '2028-08-01');
  // 1 回目の残り 7 日が消え、12 日が付く: 18 − 7 + 12
  shop.now('2028-07-14 12:00');
  assert.equal(balance(shop), 23);
  assert.deepEqual([ICHIRO, HANAKO].map(id => detail(shop, id).leaveNeedsRecount), [false, false]);
});

test('「開始」だけが残っている人（付与の記録がない人）には、数え直すまで自動で足さない', () => {
  const shop = createShop({ now: '2026-12-10 12:00' });
  shop.setStaff(ICHIRO, { hire_date: '2025-07-01', paid_leave_balance: 4 }); // 2026-01-01 の 10 日のうち、残り 4 日
  shop.gas.appendRow('有給付与履歴', ['x', ICHIRO, NAME, '開始', '2026-06-01', 0, '', '', '', 4, '', '']);
  assert.equal(balance(shop), 4);
  assert.equal(detail(shop).leaveNeedsRecount, true);
  shop.now('2027-01-01 12:00');
  assert.equal(balance(shop), 4);
});

test('有給の付与・シフト表の反映は、ほかの処理と重なったら行わない（二重に付けない）', () => {
  const shop = leaveShop('2026-12-10 12:00');
  shop.shift('2026-12', { [NAME]: { 24: '有給' } });
  shop.gas.host.lockBusy = true;
  assert.equal(shop.staff('paid-leave/balance', undefined, { staffId: ICHIRO }).data.balance, 0);
  shop.gas.host.lockBusy = false;
  const { history, balance: left } = shop.staff('paid-leave/balance', undefined, { staffId: ICHIRO }).data;
  assert.deepEqual([left, history.map(h => h.leaveDate)], [9, ['2026-12-24']]);
});

test('次の付与: まだ来ていない、いちばん近い付与日と日数を出す', () => {
  const shop = leaveShop('2026-07-13 12:00');
  const next = () => shop.admin('paid-leave/overview').data[0].nextGrant;
  assert.deepEqual(next(), { date: '2026-07-14', days: 10, serviceLength: '6ヶ月' });
  shop.now('2026-07-14 12:00');
  assert.deepEqual(next(), { date: '2027-07-14', days: 11, serviceLength: '1年6ヶ月' });
  shop.now('2033-07-14 12:00');
  assert.deepEqual(next(), { date: '2034-07-14', days: 20, serviceLength: '8年6ヶ月' });
});

test('年 5 日の有給: 付与日から 1 年の間の、承認済みの日だけを数える。お知らせは期限の 6 か月前から', () => {
  const shop = leaveShop('2027-01-12 12:00');
  shop.addStaff({ staff_id: HANAKO, name: '見本 花子', email: 'hanako@example.com', hire_date: '2026-12-01' });
  assert.equal(balance(shop), 10);
  const add = (date, status) => shop.paidLeave(ICHIRO, date, status);
  add('2026-07-13');
  add('2026-07-14');
  add('2026-12-24');
  add('2026-12-25', 'pending');
  add('2026-12-28', 'rejected');
  add('2027-07-13');
  add('2027-07-14');
  const obligation = () => shop.admin('paid-leave/overview').data.map(r => r.obligation);
  const notice = () => shop.staff('paid-leave/balance', undefined, { staffId: ICHIRO }).data.notice;
  assert.deepEqual(obligation(), [{ periodStart: '2026-07-14', periodEnd: '2027-07-13', taken: 3, required: 5 }, null]);
  assert.equal(notice(), null);
  shop.now('2027-01-13 12:00');
  assert.deepEqual(notice(), { deadline: '2027-07-13', remaining: 2, required: 5 });
  add('2027-02-01');
  add('2027-02-02');
  assert.equal(notice(), null); // 5 日になった
  shop.now('2027-07-13 12:00');
  assert.deepEqual(obligation()[0], { periodStart: '2026-07-14', periodEnd: '2027-07-13', taken: 5, required: 5 });
  shop.now('2027-07-14 12:00');
  assert.deepEqual(obligation()[0], { periodStart: '2027-07-14', periodEnd: '2028-07-13', taken: 1, required: 5 });
});

// ---- 入社日からの数え直し ----

test('入社日から数え直す: 使った日は、その日に使えるいちばん古い付与分から引く。使えない日は残日数から引いて知らせる', () => {
  // 2024-07-14 に 10 日（2026-07-14 に時効）・2025-07-14 に 11 日・2026-07-14 に 12 日 → 使っていなければ 23 日
  const august = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => `2024-08-${String(from + i).padStart(2, '0')}`);
  const cases = [
    [[], 23, ''],
    [['2024-07-13'], 22, '2024年7月13日'], // 付与の前の日
    [['2024-07-14'], 23, ''], // 付与の日
    [[...august(1, 10), '2025-08-01'], 22, ''], // 1 回目の 10 日を使い切り、11 日目は 2 回目から
    [august(1, 11), 22, '2024年8月11日'], // 11 日目は使える分がない
    [['2026-07-13'], 23, ''], // 1 回目の最後の日
    [['2026-07-14'], 22, ''], // 1 回目が時効になった日
  ];
  for (const [dates, expected, uncovered] of cases) {
    const shop = hiredOn('2024-01-14');
    dates.forEach(d => shop.paidLeave(ICHIRO, d));
    shop.paidLeave(ICHIRO, '2026-12-24', 'pending');
    shop.paidLeave(HANAKO, '2026-12-24');
    const { leaveCheck, error } = shop.admin('staff/update', { staffId: ICHIRO, hireDate: '2024-01-14' });
    assert.deepEqual([leaveCheck.balance, (error.match(/残りがない日の有給: ([^（\n]*)/) ?? ['', ''])[1]], [expected, uncovered], dates.join());
    assert.match(error, new RegExp(`記録のある有給（予定も含む）: ${dates.length} 日`));
  }
});

test('数え直しの確認: 付与の記録がないか、残日数が違えば必ず確かめてもらう。手で直した日数も知らせる', () => {
  const shop = hiredOn('2026-09-01', 10);
  const update = body => shop.admin('staff/update', { staffId: ICHIRO, ...body });
  assert.match(update({ hireDate: '2026-09-02' }).error, /付与: まだありません（最初の付与は2027年3月2日）\n.*\n・残日数: 0 日（いまの値は 10 日）/);
  // 2026-07-14 に 10 日。残日数は同じでも、記録がないので確かめる
  assert.equal(update({ hireDate: '2026-01-14' }).leaveCheck.balance, 10);
  assert.equal(update({ hireDate: '2026-01-14', leaveCheckedFor: '2026-01-14' }).success, true);
  assert.equal(update({ hireDate: '2026-01-14' }).success, true); // 記録ができたので、もう聞かない
  assert.equal(update({ paidLeaveBalance: 22, paidLeaveBalanceBefore: 10 }).success, true);
  assert.equal(update({ hireDate: '2026-01-14' }).leaveCheck.balance, 10);
  shop.paidLeave(ICHIRO, '2026-08-01');
  assert.equal(update({ hireDate: '2026-02-20' }).error.split('\n').slice(0, 6).join('\n'), [
    '入社日 2026年2月20日 から有給を数え直しました。',
    '・付与: 2026年8月20日に 10 日（2028年8月19日まで）',
    '・このアプリに記録のある有給（予定も含む）: 1 日',
    '・残日数: 9 日（いまの値は 22 日）',
    '・付与日より前か、残りがない日の有給: 2026年8月1日（入社日が正しいか確かめてください）',
    '・手で直した +12 日は、この残日数に入っていません',
  ].join('\n'));
  // 年 5 日の期間は、付与の日から数える（「開始」や、10 日以上の「調整」の日ではない）
  assert.deepEqual(shop.admin('paid-leave/overview').data[0].obligation, { periodStart: '2026-07-14', periodEnd: '2027-07-13', taken: 1, required: 5 });
});

test('入社日を直しても、ほかの人の有給の記録・残日数は変わらない。承認済みの有給だけを使った日として数える', () => {
  const shop = createShop({ now: '2027-07-14 12:00' });
  shop.setStaff(ICHIRO, { hire_date: '2026-01-14', paid_leave_balance: 0 });
  shop.addStaff({ staff_id: HANAKO, name: '見本 花子', email: 'hanako@example.com', hire_date: '2026-01-20', paid_leave_balance: 0 });
  assert.deepEqual([detail(shop).paidLeaveBalance, detail(shop, HANAKO).paidLeaveBalance], [21, 10]);
  shop.paidLeave(ICHIRO, '2026-12-22'); // 一郎の有給
  shop.paidLeave(HANAKO, '2026-12-23'); // 花子: 使ったのは 1 日だけ
  shop.paidLeave(HANAKO, '2027-07-15', 'pending');
  shop.paidLeave(HANAKO, '2027-07-16', 'rejected');
  const before = JSON.stringify(shop.gas.rows('有給付与履歴').filter(r => r['スタッフID'] === ICHIRO));

  // 花子: 正しくは 2026-01-10 入社。2026-07-10 に 10 日、2027-07-10 に 11 日で、使った 1 日を引いて 20 日
  const save = more => shop.admin('staff/update', { staffId: HANAKO, hireDate: '2026-01-10', paidLeaveBalance: 10, paidLeaveBalanceBefore: 10, ...more });
  const asked = save();
  assert.deepEqual([asked.success, asked.leaveCheck.balance], [false, 20]);
  assert.equal(save({ paidLeaveBalance: 20, leaveCheckedFor: '2026-01-10' }).success, true);
  assert.deepEqual([detail(shop).paidLeaveBalance, detail(shop, HANAKO).paidLeaveBalance], [21, 20]);
  assert.equal(JSON.stringify(shop.gas.rows('有給付与履歴').filter(r => r['スタッフID'] === ICHIRO)), before);
  assert.deepEqual(shop.gas.rows('有給付与履歴').filter(r => r['スタッフID'] === HANAKO).map(r => [r['区分'], r['対象日'].slice(0, 10), r['日数']]).slice(1), [
    ['付与', '2026-07-10', 10], ['付与', '2027-07-10', 11], ['開始', '2027-07-14', 0],
  ]);
});

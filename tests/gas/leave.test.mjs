// 有給（付与・時効・承認・シフト表の「有給」・入社日からの数え直し）のテスト。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createShop, weekdays, ICHIRO } from './shop.mjs';

const NAME = '試験 一郎';
const detail = (shop, staffId = ICHIRO) => shop.admin('staff/detail', {}, { staffId }).data;
const balance = shop => detail(shop).paidLeaveBalance;
/** 有給の自動付与が 2026-07-14 に来る人にする（登録時の残日数は 0）。付与は、付与日の後に初めて開いたときに付く。 */
const leaveShop = now => {
  const shop = createShop({ now });
  shop.setStaff(ICHIRO, { hire_date: '2026-01-14', paid_leave_balance: 0 });
  return shop;
};

test('有給: 6 か月で 10 日、次の年に 11 日・12 日。使わなかった分は 2 年で消える', () => {
  const shop = leaveShop('2026-07-13 12:00');
  assert.equal(balance(shop), 0);
  shop.now('2026-07-14 12:00');
  assert.equal(balance(shop), 10);
  assert.equal(balance(shop), 10); // 何度開いても増えない
  for (const date of ['2026-10-21', '2026-12-30', '2027-01-04']) {
    assert.equal(shop.admin('paid-leave/register', { staffId: ICHIRO, leaveDate: date }).success, true);
  }
  assert.equal(balance(shop), 7);
  shop.now('2027-07-14 12:00');
  assert.equal(balance(shop), 18); // 7 + 11
  shop.now('2028-07-01 12:00');
  assert.equal(shop.admin('paid-leave/register', { staffId: ICHIRO, leaveDate: '2028-07-20' }).success, true);
  assert.equal(balance(shop), 17);
  shop.now('2028-07-14 12:00');
  // 1 回目の残り 7 日が消える（7/20 の有給は 2 回目の分から使う）→ 10 日 + 3 回目の 12 日
  assert.equal(balance(shop), 22);
  assert.deepEqual(shop.gas.rows('有給付与履歴').filter(r => r['対象日']).map(r => [r['対象日'].slice(0, 10), r['日数'], r['処理後の残日数']]), [
    ['2026-07-14', 10, 10], ['2027-07-14', 11, 18], ['2028-07-14', -7, 10], ['2028-07-14', 12, 22],
  ]);
});

test('有給の承認: 残日数は 1 日だけ減り、取り消すと戻る。働いた日・在籍していない日は登録できない', () => {
  const shop = leaveShop('2026-12-10 12:00');
  assert.equal(balance(shop), 10);
  assert.equal(shop.staff('paid-leave/request', { staffId: ICHIRO, leaveDate: '2026-12-25' }).success, true);
  assert.match(shop.staff('paid-leave/request', { staffId: ICHIRO, leaveDate: '2026-12-25' }).error, /すでに有給/);
  assert.match(shop.staff('paid-leave/request', { staffId: ICHIRO, leaveDate: '2026-02-31' }).error, /形式/);
  const [request] = shop.admin('paid-leave/all').data;
  const update = (status, reason) => shop.admin('paid-leave/update', { requestId: request.id, status, reason });
  update('approved');
  update('approved');
  assert.equal(balance(shop), 9);
  update('rejected', '1/2');
  update('rejected');
  assert.equal(balance(shop), 10);
  assert.equal(shop.admin('paid-leave/all').data[0].remarks, '1/2');

  shop.work('2026-12', ICHIRO, { 8: ['10:00', '19:00'] });
  const register = leaveDate => shop.admin('paid-leave/register', { staffId: ICHIRO, leaveDate }).error;
  assert.match(register('2026-12-08'), /出勤の記録/);
  assert.match(register('2026-01-13'), /入社日より前/);
  assert.equal(balance(shop), 10);
});

test('シフト表の「有給」: 登録・取り消し・もう一度登録。管理者が取り消した日は登録し直さない', () => {
  const shop = leaveShop('2026-12-10 12:00');
  const sync = cells => {
    shop.shift('2026-12', { [NAME]: cells });
    shop.admin('paid-leave/overview');
    return [balance(shop), shop.admin('paid-leave/all').data.filter(r => r.status === 'approved').map(r => r.leaveDate)];
  };
  assert.deepEqual(sync({ 24: '有給' }), [9, ['2026-12-24']]);
  assert.deepEqual(sync({ 24: '有給', 25: '(仮)有給' }), [9, ['2026-12-24']]);
  assert.deepEqual(sync({ 24: '10:00-19:00' }), [10, []]);
  assert.deepEqual(sync({ 24: '有給' }), [9, ['2026-12-24']]);
  const { id } = shop.admin('paid-leave/all').data.find(r => r.status === 'approved');
  shop.admin('paid-leave/update', { requestId: id, status: 'rejected', reason: '本人の希望' });
  assert.deepEqual(sync({ 24: '有給' }), [10, []]);
  assert.deepEqual(shop.admin('paid-leave/overview').data[0].shiftPaidLeaveUnregistered, ['2026-12-24']);
});

test('シフト表の「有給」: 管理者が有給休暇シートに「取消」と書いた日も、登録し直さずに知らせる', () => {
  const shop = leaveShop('2026-12-10 12:00');
  shop.shift('2026-12', { [NAME]: { 24: '有給' } });
  assert.equal(shop.admin('paid-leave/overview').data[0].balance, 9);
  shop.setCell('有給休暇', 1, 'ステータス', '取消');
  assert.deepEqual(shop.admin('paid-leave/overview').data[0].shiftPaidLeaveUnregistered, ['2026-12-24']);
  assert.deepEqual([balance(shop), shop.admin('paid-leave/all').data.map(r => r.status)], [9, ['cancelled']]);
});

test('シフト表の「有給」: 在籍していない日・働いた日は登録せず、消えた「有給」は画面で知らせる', () => {
  const shop = leaveShop('2026-12-10 12:00');
  shop.setStaff(ICHIRO, { retire_date: '2026-12-25' });
  shop.work('2026-12', ICHIRO, { 9: ['10:00', '19:00'] });
  const overview = cells => {
    shop.shift('2026-12', { [NAME]: cells });
    const [mine] = shop.admin('paid-leave/overview').data;
    return [mine.balance, mine.shiftPaidLeaveUnregistered, mine.paidLeaveNotInShift];
  };
  assert.deepEqual(overview({ 9: '有給', 24: '有給', 28: '有給' }), [9, ['2026-12-09', '2026-12-28'], []]);
  // セルを空にしただけでは取り消さない（書きかけかもしれないため）
  assert.deepEqual(overview({ 24: '' }), [9, [], ['2026-12-24']]);
  assert.deepEqual(overview({ 24: '休' }), [10, [], []]);
});

test('シフト表を前の月のシートから複製している途中に、有給を登録したり取り消したりしない', () => {
  const shop = leaveShop('2026-12-10 12:00'); // 残日数 10
  shop.shift('2026-12', { [NAME]: { 29: '有給' } });
  shop.gas.call('attendanceLogRebuildTrigger');
  assert.equal(balance(shop), 9);

  // 12 月のシートを複製して中身を先に書き換えた。日付はまだ 12 月のまま
  const january = shop.gas.values('シフト_202612').map(row => [...row]);
  january[29][2] = '休';
  january[5][2] = '有給';
  shop.gas.setSheet('シフト_202701', january);
  shop.gas.call('attendanceLogRebuildTrigger');
  assert.equal(balance(shop), 9);
  assert.match(shop.payroll('2027-01').monthIssues.map(i => i.message).join(), /別の月の日付が 31 行/);

  // 日付を直すと、1 月の表として読む
  shop.gas.setSheet('シフト_202701', january.map(([date, ...cells], i) => [i ? `1/${i}` : date, ...cells]));
  shop.gas.call('attendanceLogRebuildTrigger');
  assert.equal(balance(shop), 8);
  const { history } = shop.staff('paid-leave/balance', undefined, { staffId: ICHIRO }).data;
  assert.deepEqual(history.filter(h => h.status === 'approved').map(h => h.leaveDate).sort(), ['2026-12-29', '2027-01-05']);
});

test('給与を確定した月の有給は、シフト表を変えても動かない', () => {
  const shop = createShop();
  shop.setStaff(ICHIRO, { hire_date: '2026-01-14', paid_leave_balance: 0 });
  const cells = weekdays('2026-11', '10:00-19:00');
  shop.shift('2026-11', { [NAME]: { ...cells, 4: '有給' } });
  shop.admin('paid-leave/overview');
  shop.work('2026-11', ICHIRO, weekdays('2026-11', ['10:00', '19:00'], [4]));
  shop.approveMonth(ICHIRO, '2026-11');
  shop.tax('2026-11', ICHIRO, 5000, 10000);
  assert.equal(shop.payroll('2026-11').slip.paidLeaveDays, 1);
  assert.equal(shop.finalize('2026-11').success, true);
  const before = balance(shop);
  shop.shift('2026-11', { [NAME]: { ...cells, 5: '有給' } });
  shop.admin('paid-leave/overview');
  assert.equal(balance(shop), before);
  assert.deepEqual(shop.admin('paid-leave/all').data.map(r => [r.leaveDate, r.status]), [['2026-11-04', 'approved']]);
  // メニューの「今すぐ反映」では、取り消さなかった日・登録しなかった日と、その理由を出す
  const { skipped } = shop.gas.call('ensureShiftPaidLeaveSynced_', true);
  assert.deepEqual(skipped.map(x => x.date), ['2026-11-04', '2026-11-05']);
  assert.match(skipped[0].reason, /^この月の給与は確定済みのため/);
  assert.match(skipped[1].reason, /^この日は出勤の記録があるため/);
});

// ---- 入社日からの数え直し ----

/** 有給の記録（取り消した分を除く）を [区分, 対象日, 日数, 処理後の残日数] で返す。 */
const leaveLedger = (shop, id = ICHIRO) => shop.gas.rows('有給付与履歴')
  .filter(r => r['スタッフID'] === id && r['区分'] !== '取消')
  .map(r => [r['区分'], r['対象日'].slice(0, 10), r['日数'], r['処理後の残日数']]);

test('スタッフの追加: 付与日が過ぎている人は、残日数を確かめてから登録し、次の付与から自動になる', () => {
  const shop = createShop({ now: '2026-12-10 12:00' });
  const saburo = {
    name: '新人 三郎', email: 'saburo@example.com', password: 'password', monthlySalary: 220000, standardMonthly: 220000,
    hireDate: '2025-07-01', birthDate: '2000-01-01', paidLeaveBalance: 4,
  };
  const asked = shop.admin('staff', saburo);
  assert.deepEqual([asked.success, asked.leaveCheck], [false, { hireDate: '2025-07-01', balance: 10 }]);
  assert.match(asked.error, /2026年1月1日に 10 日（2027年12月31日まで）/);
  assert.equal(shop.admin('staff').data.length, 1);
  const { staffId } = shop.admin('staff', { ...saburo, leaveCheckedFor: '2025-07-01' });
  const details = () => detail(shop, staffId);
  assert.deepEqual([details().paidLeaveBalance, details().monthlySalary, details().standardMonthly, details().status], [4, 220000, 220000, 'active']);
  shop.now('2027-01-01 09:00');
  assert.equal(details().paidLeaveBalance, 15); // 入社 1 年 6 か月の 11 日
  shop.now('2028-01-01 09:00');
  assert.equal(details().paidLeaveBalance, 23); // 1 回目の残り 4 日が消えて、12 日
  // 付与日がまだの人は、確かめずに登録できる
  assert.equal(shop.admin('staff', { ...saburo, name: '新人 四郎', email: 'shiro@example.com', hireDate: '2027-12-01', paidLeaveBalance: 0 }).success, true);
});

test('入社日を直すと、有給を入社日から数え直し、残日数を確かめてから保存する', () => {
  const shop = createShop({ now: '2026-12-22 12:00' });
  // 自分で登録した人の入社日は、登録した日になっている
  const { staffInfo: { staffId } } = shop.staff('auth/register', { name: '見本 花子', email: 'hanako@example.com', password: 'password' });
  const update = body => shop.admin('staff/update', { staffId, ...body });
  assert.equal(update({ hireDate: '2026-12-01' }).success, true); // 付与に関係しない直しは、そのまま保存できる
  const asked = update({ hireDate: '2025-06-01' });
  assert.deepEqual(asked.leaveCheck, { hireDate: '2025-06-01', balance: 21 });
  assert.equal(detail(shop, staffId).hireDate, '2026-12-01');
  // 登録する前に 8 日取っていた → 13 日
  assert.equal(update({ hireDate: '2025-06-01', leaveCheckedFor: '2025-06-01', paidLeaveBalance: 13, paidLeaveBalanceBefore: 0 }).success, true);
  assert.deepEqual(leaveLedger(shop, staffId),
    [['付与', '2025-12-01', 10, ''], ['付与', '2026-12-01', 11, ''], ['調整', '2026-12-22', -8, 13], ['開始', '2026-12-22', 0, 13]]);
  for (const [date, days] of [['2026-12-23', 13], ['2027-12-01', 23], ['2028-12-01', 26], ['2029-12-01', 30], ['2030-12-01', 34]]) {
    shop.now(date + ' 09:00');
    assert.equal(detail(shop, staffId).paidLeaveBalance, days, date);
  }
});

test('入社日を打ち間違えても、直せば有給は元に戻る。後ろへ直すと、次の付与日もそろう', () => {
  const shop = leaveShop('2026-12-10 12:00'); // 入社 1/14、残 10 日
  assert.equal(shop.admin('paid-leave/register', { staffId: ICHIRO, leaveDate: '2026-12-29' }).success, true);
  assert.equal(balance(shop), 9);
  const change = hireDate => {
    const paidLeaveBalance = shop.admin('staff/update', { staffId: ICHIRO, hireDate }).leaveCheck.balance;
    const saved = shop.admin('staff/update', { staffId: ICHIRO, hireDate, leaveCheckedFor: hireDate, paidLeaveBalance, paidLeaveBalanceBefore: balance(shop) });
    assert.equal(saved.success, true, saved.error);
    return [paidLeaveBalance, shop.admin('paid-leave/overview').data[0].nextGrant.date];
  };
  assert.deepEqual(change('2016-01-14'), [39, '2027-07-14']); // 20 + 20 − 1
  assert.deepEqual(change('2026-01-14'), [9, '2027-07-14']);
  assert.deepEqual(change('2026-01-24'), [9, '2027-07-24']);
  assert.deepEqual(leaveLedger(shop), [['付与', '2026-07-24', 10, ''], ['開始', '2026-12-10', 0, 9]]);
  // 付与日がまだ来ていない入社日にすると、先に取った分がマイナスになる
  assert.deepEqual(change('2026-07-01'), [-1, '2027-01-01']);
  shop.now('2027-01-01 09:00');
  assert.equal(balance(shop), 9);
});

test('入社日をシートで直接書き換えると、有給の自動の付与を止めて知らせ、保存し直すと数え直す', () => {
  const shop = leaveShop('2026-12-10 12:00');
  assert.equal(balance(shop), 10);
  shop.setStaff(ICHIRO, { hire_date: '2016-01-14' });
  shop.now('2027-07-14 12:00');
  assert.equal(balance(shop), 10);
  assert.equal(shop.admin('paid-leave/overview').data[0].needsRecount, true);
  assert.equal(detail(shop).leaveNeedsRecount, true);
  assert.equal(shop.admin('staff/update', { staffId: ICHIRO, transportation: 0 }).success, true); // ほかの項目は保存できる
  const fields = { staffId: ICHIRO, hireDate: '2016-01-14' };
  assert.equal(shop.admin('staff/update', fields).leaveCheck.balance, 40);
  assert.equal(shop.admin('staff/update', { ...fields, leaveCheckedFor: '2016-01-14', paidLeaveBalance: 40 }).success, true);
  assert.equal(detail(shop).leaveNeedsRecount, false);
  assert.equal(balance(shop), 40);
});

test('辞めた人が入り直したら、入り直した日から有給を数え直す', () => {
  const shop = leaveShop('2026-12-10 12:00');
  assert.equal(shop.admin('paid-leave/register', { staffId: ICHIRO, leaveDate: '2026-12-16' }).success, true);
  const update = body => shop.admin('staff/update', { staffId: ICHIRO, ...body });
  assert.equal(update({ status: 'inactive', retireDate: '2026-12-31' }).success, true);
  // 間違えて退職にしたときは、そのまま戻せる
  assert.equal(update({ status: 'active', retireDate: '' }).success, true);
  assert.equal(balance(shop), 9);
  assert.equal(update({ status: 'inactive', retireDate: '2026-12-31' }).success, true);
  shop.now('2028-02-01 12:00');
  // 入社日を変えないと、いなかった間の付与（2027/7/14 の 11 日）も入ることを見せる
  assert.equal(update({ status: 'active', retireDate: '' }).leaveCheck.balance, 20);
  const back = { status: 'active', retireDate: '', hireDate: '2028-02-01' };
  assert.equal(update(back).leaveCheck.balance, 0);
  assert.equal(update({ ...back, leaveCheckedFor: '2028-02-01', paidLeaveBalance: 0 }).success, true);
  for (const [date, days] of [['2028-07-31', 0], ['2028-08-01', 10], ['2029-08-01', 21]]) {
    shop.now(date + ' 09:00');
    assert.equal(balance(shop), days, date);
  }
});

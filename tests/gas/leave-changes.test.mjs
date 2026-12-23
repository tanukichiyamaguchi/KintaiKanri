// 有給を後から変えたとき（時効の後・給与を確定した月・ほかの人と同時・書き込みの失敗・読めないセル）のテスト。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createShop, weekdays, ICHIRO, HANAKO } from './shop.mjs';
import { failEverywhere, faultRunner } from './faults.mjs';

const NAME = '試験 一郎';
const HANAKO_NAME = '見本 花子';
const SEPT_28 = '2026-09-28';

/** スタッフマスターの有給残日数のセル。 */
const cell = (shop, id = ICHIRO) => shop.gas.rows('スタッフマスター').find(r => r['スタッフID'] === id)['有給残日数'];
const overview = (shop, id = ICHIRO) => shop.admin('paid-leave/overview').data.find(s => s.staffId === id);
const register = (shop, leaveDate, staffId = ICHIRO) => shop.admin('paid-leave/register', { staffId, leaveDate });
const request = (shop, leaveDate, staffId = ICHIRO) => shop.staff('paid-leave/request', { staffId, leaveDate });
const requestId = (shop, leaveDate) => shop.admin('paid-leave/all').data.find(r => r.leaveDate === leaveDate).id;
const update = (shop, leaveDate, status, more) =>
  shop.admin('paid-leave/update', { requestId: requestId(shop, leaveDate), status, ...more });
const saveBalance = (shop, paidLeaveBalance, more = {}) =>
  shop.admin('staff/update', { staffId: ICHIRO, paidLeaveBalance, paidLeaveBalanceBefore: cell(shop), ...more });

/** 有給の自動付与（2026-07-14 に 10 日）が済んで、残日数が 10 日の人。次の付与は 2027-07-14 の 11 日。hanako: もう 1 人（残 13 日）も足す */
function tenDaysShop({ hanako = false } = {}) {
  const shop = createShop({ now: '2026-12-10 12:00' });
  shop.setStaff(ICHIRO, { hire_date: '2026-01-14', paid_leave_balance: 0 });
  if (hanako) shop.addStaff({ staff_id: HANAKO, email: 'hanako@example.com', name: HANAKO_NAME, hire_date: '2026-01-14', paid_leave_balance: 3 });
  assert.equal(overview(shop).balance, 10);
  return shop;
}

// ---- 時効の後の変更 ----

/** 10/1 に時効で消えた記録（1 回目の付与分）。 */
const lapseRow = shop => shop.gas.rows('有給付与履歴').find(r => r['区分'] === '失効' && r['対象日'].startsWith('2026-10-01'));
const AUGUST = ['2026-08-03', '2026-08-04', '2026-08-05', '2026-08-06', '2026-08-07'];

/**
 * 2024-04-01 に入社した人の 2026-10-03。10/1 に 1 回目の付与分（10 日）の使い残しが時効で消えて、12 日が付いた。
 *  used: 10/1 より前に使った日。5 日なら、21 − 5 日 → 5 日が消えて 12 日が付き、残 23 日
 *  before(shop): 9/20 にすること
 */
function lapsedShop({ used = AUGUST, before = () => {}, lapsed = -5, balance = 23 } = {}) {
  const shop = createShop({ now: '2026-08-01 12:00' });
  shop.setStaff(ICHIRO, { hire_date: '2024-04-01', paid_leave_balance: 0 });
  assert.equal(overview(shop).balance, 21);
  used.forEach(date => assert.equal(register(shop, date).success, true));
  shop.now('2026-09-20 12:00');
  before(shop);
  shop.now('2026-10-01 09:00');
  assert.equal(overview(shop).balance, balance);
  assert.equal(lapseRow(shop)['日数'], lapsed);
  shop.now('2026-10-03 12:00');
  return shop;
}

test('時効の後に、その前の日の有給が変わったら、残日数ではなく、消えた日数を直す', () => {
  const check = (shop, lapsed) => {
    assert.deepEqual([cell(shop), lapseRow(shop)['日数']], [23, lapsed]);
    // 次の時効（2 回目の 11 日が消えて、14 日が付く）も合う
    shop.now('2027-10-01 09:00');
    assert.equal(overview(shop).balance, 26);
  };
  // 9/20 に出た 9/28 の申請を、10/3 に承認した
  const requested = lapsedShop({ before: shop => request(shop, SEPT_28) });
  assert.deepEqual(update(requested, SEPT_28, 'approved'), { success: true, data: { balance: 23 } });
  assert.equal(lapseRow(requested)['備考'],
    '2024-10-01 付与分のうち、使わなかった 4 日が時効により消滅（2026-09-28 の有給を後から承認したため、2026-10-03 に 5 日から直した）');
  check(requested, -4);
  // 10/3 に、管理者が 9/28 を登録した
  const registered = lapsedShop();
  assert.equal(register(registered, SEPT_28).data.balance, 23);
  check(registered, -4);
  // 10/3 に、9 月のシフト表へ「有給」と書いた
  const inShift = lapsedShop();
  inShift.shift('2026-09', { [NAME]: { 28: '有給', 29: '有給' } });
  inShift.gas.call('attendanceLogRebuildTrigger');
  assert.match(lapseRow(inShift)['備考'], /使わなかった 3 日.*2026-09-28 の有給.*5 日から直した.*2026-09-29 の有給.*4 日から直した/);
  check(inShift, -3);
  // 承認済みの 9/28 を、10/3 に取り消した
  const cancelled = lapsedShop({ used: [...AUGUST.slice(1), SEPT_28] });
  assert.equal(update(cancelled, SEPT_28, 'rejected').success, true);
  check(cancelled, -6);
});

test('時効の後に管理者が直した残日数は、その前の日の有給を後から承認しても変わらない', () => {
  const before = shop => request(shop, SEPT_28);
  for (const days of [21, 16, 25]) {
    const shop = lapsedShop({ before });
    assert.equal(saveBalance(shop, days).success, true);
    assert.equal(update(shop, SEPT_28, 'approved').success, true);
    assert.deepEqual([cell(shop), lapseRow(shop)['日数']], [days, -4]);
  }
  // シートで直接直した残日数も同じ
  const edited = lapsedShop({ before });
  edited.setStaff(ICHIRO, { paid_leave_balance: 20 });
  assert.equal(update(edited, SEPT_28, 'approved').success, true);
  assert.equal(cell(edited), 20);

  // 時効の処理より先に管理者が減らしていた 2 日は、新しい付与分から引く（消えるのは 5 日のまま）
  const ledger = [['grant', 1, '2024-10-01', 10], ['grant', 2, '2025-10-01', 11], ['adjust', 0, '2026-10-02', -2]]
    .map(([kind, grantNo, date, days]) => ({ kind, grantNo, date, days }));
  const plan = edited.gas.call('planPaidLeaveGrantsForStaff_',
    { staff_id: ICHIRO, hire_date: '2024-04-01', paid_leave_balance: 14 }, ledger, '2026-10-03', AUGUST);
  assert.deepEqual(plan.entries.map(e => [e.kind, e.days, e.balance_after]), [['lapse', -5, 9], ['grant', 12, 21]]);
});

test('時効になった付与分から使わない日（使い切った後・時効の日より後・ほかに残りがあるとき）は、残日数が変わる', () => {
  const tenDays = [...AUGUST, '2026-08-10', '2026-08-11', '2026-08-12', '2026-08-13', '2026-08-14'];
  let shop = lapsedShop({ used: tenDays, lapsed: 0 });
  const state = () => [cell(shop), lapseRow(shop)['日数']];
  // 1 回目の付与分は残っていないので、9/28 は 2 回目の付与分から引く
  assert.equal(register(shop, SEPT_28).data.balance, 22);
  assert.deepEqual(state(), [22, 0]);
  assert.equal(update(shop, SEPT_28, 'rejected').success, true);
  assert.deepEqual(state(), [23, 0]);
  // 使ったはずの日を取り消すと、その 1 日は時効で消えたことになる
  assert.equal(update(shop, '2026-08-03', 'rejected').success, true);
  assert.deepEqual(state(), [23, -1]);
  assert.equal(register(shop, '2026-10-01').data.balance, 22); // 時効の日の有給は、新しい付与分から
  assert.deepEqual(state(), [22, -1]);
  // 残日数が 0 日でも、消えた分で足りる日は登録できる。足りない日は登録できない
  assert.equal(saveBalance(shop, 0).success, true);
  assert.equal(register(shop, SEPT_28).success, true);
  assert.deepEqual(state(), [0, 0]);
  assert.match(register(shop, '2026-09-29').error, /残り日数が足りません（残り 0 日）/);

  // 9/20 にシートで直接 16 → 30 日に増やしてあった: 10/1 に 1 回目の付与分は 10 日とも消えて、30 − 10 + 12 = 32 日。
  // 9/28 は、増やした分から引く（消える日数は、付与した 10 日のまま）
  shop = lapsedShop({ before: s => s.setStaff(ICHIRO, { paid_leave_balance: 30 }), lapsed: -10, balance: 32 });
  assert.equal(register(shop, SEPT_28).data.balance, 31);
  assert.deepEqual(state(), [31, -10]);
  assert.equal(update(shop, SEPT_28, 'rejected').success, true);
  assert.deepEqual(state(), [32, -10]);
});

test('時効が 2 回済んだ後の変更は、古い付与分から順に、その日に使えた付与分の消えた日数を直す', () => {
  // 1 回目（2024-10-01 の 10 日）は 2026-10-01 に、2 回目（2025-10-01 の 11 日）は 2027-10-01 に、どちらも一部が消えた
  const shop = lapsedShop();
  assert.equal(register(shop, '2026-11-02').success, true);
  shop.now('2027-10-03 12:00');
  assert.equal(overview(shop).balance, 26); // 12 日 + 14 日
  const lapses = () => shop.gas.rows('有給付与履歴').filter(r => r['区分'] === '失効').map(r => [r['対象日'].slice(0, 10), r['日数']]);
  const change = (action, first, second) => {
    assert.equal(action().data.balance, 26);
    assert.deepEqual([cell(shop), lapses()], [26, [['2026-10-01', first], ['2027-10-01', second]]]);
  };
  change(() => update(shop, '2026-08-03', 'rejected'), -6, -10);
  change(() => register(shop, SEPT_28), -5, -10);
  change(() => register(shop, '2026-10-01'), -5, -9);
  change(() => update(shop, '2026-11-02', 'rejected'), -5, -10);
});

test('時効の後の変更: 手で直した日数があっても、残日数と「失効」の、正しいほうを直す', () => {
  const state = shop => [cell(shop), ...shop.gas.rows('有給付与履歴').filter(r => r['区分'] === '失効').map(r => r['日数'])];
  const tenDays = [...AUGUST, '2026-08-10', '2026-08-11', '2026-08-12', '2026-08-13', '2026-08-14'];
  // 時効の後に手で足した 2 日は、消えた付与分には関係ない: 8/3 を取り消すと、その 1 日が消えたことになる
  let shop = lapsedShop({ used: tenDays, lapsed: 0 });
  assert.equal(saveBalance(shop, 25).success, true);
  assert.equal(update(shop, '2026-08-03', 'rejected').success, true);
  assert.deepEqual(state(shop), [25, -1]);
  // 時効の日に手で減らした 1 日は、新しい付与分から引いてある
  shop = lapsedShop({ used: tenDays, lapsed: 0 });
  shop.now('2026-10-01 15:00');
  assert.equal(saveBalance(shop, 22).success, true);
  shop.now('2026-10-03 12:00');
  assert.equal(update(shop, '2026-08-03', 'rejected').success, true);
  assert.deepEqual(state(shop), [22, -1]);

  // 1 回目の付与より前に手で足した 3 日がある人。時効はどちらも全部（10 日と 11 日）で、その間に使った 3 日は、手で足した分から
  shop = createShop({ now: '2024-06-01 12:00' });
  shop.setStaff(ICHIRO, { hire_date: '2024-04-01', paid_leave_balance: 0 });
  assert.equal(saveBalance(shop, 3).success, true);
  shop.now('2026-10-01 09:00');
  assert.equal(overview(shop).balance, 26); // 3 + 11 + 12
  ['2026-11-02', '2026-11-04', '2026-11-05'].forEach(date => assert.equal(register(shop, date).success, true));
  shop.now('2027-10-03 12:00');
  assert.equal(overview(shop).balance, 26); // 12 + 14
  assert.deepEqual(state(shop), [26, -10, -11]);
  // 9/28 も手で足した分から使ったことになり、11 月の 1 日が 2 回目の付与分へ移る
  assert.equal(register(shop, SEPT_28).data.balance, 26);
  assert.deepEqual(state(shop), [26, -10, -10]);
});

test('時効をまたいで登録と取り消しをくり返しても、残日数は、入社日から数え直した日数と同じ', () => {
  const shop = createShop({ now: '2026-08-01 12:00' });
  shop.setStaff(ICHIRO, { hire_date: '2024-04-01', paid_leave_balance: 0 });
  let seed = 3;
  const random = n => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return Math.floor(seed / 65536) % n; };
  const dayAfter = days => new Date(Date.UTC(2026, 7, 1 + days)).toISOString().slice(0, 10);
  const approved = () => shop.admin('paid-leave/all').data.filter(r => r.status === 'approved').map(r => r.leaveDate);
  for (let elapsed = 0; elapsed < 900; elapsed += 15) {
    const today = dayAfter(elapsed);
    shop.now(today + ' 12:00');
    overview(shop);
    const dates = approved();
    if (dates.length && random(3) === 0) update(shop, dates[random(dates.length)], 'rejected');
    else register(shop, dayAfter(Math.max(0, elapsed + random(500) - 400)));
    assert.equal(cell(shop), shop.gas.call('recountPaidLeave_', '2024-04-01', approved(), today).balance, today);
  }
  assert.ok(shop.gas.rows('有給付与履歴').some(r => r['備考'].includes('後から承認した')));
  assert.ok(shop.gas.rows('有給付与履歴').some(r => r['備考'].includes('取り消した')));
});

// ---- 手で足した日数・前に勤めていたときの有給 ----

const ledgerRows = (shop, kind) => shop.gas.rows('有給付与履歴').filter(r => r['区分'] === kind)
  .map(r => [r['対象日'].slice(0, 10), r['日数']]);

/** 確認の文が出る保存を、確認まで済ませる。 */
function confirmLeave(shop, fields, paidLeaveBalance) {
  const asked = shop.admin('staff/update', { staffId: ICHIRO, ...fields });
  const saved = shop.admin('staff/update', {
    staffId: ICHIRO, ...fields, paidLeaveBalance, paidLeaveBalanceBefore: cell(shop), leaveCheckedFor: asked.leaveCheck.hireDate,
  });
  assert.equal(saved.success, true, saved.error);
  return asked;
}

test('手で足した有給は、入社日を直しても・在籍に戻しても、付与分と一緒に時効で消えない', () => {
  /** 2026-01-10 入社。7/10 の 10 日に、手で 3 日足して、5 日使った人（残 8 日）が、2028-07-12 に何日になるか */
  const later = change => {
    const shop = createShop({ now: '2026-07-20 12:00' });
    shop.setStaff(ICHIRO, { hire_date: '2026-01-10', paid_leave_balance: 0 });
    assert.equal(overview(shop).balance, 10);
    assert.equal(saveBalance(shop, 13).success, true);
    AUGUST.forEach(date => assert.equal(register(shop, date).success, true));
    shop.now('2026-09-01 12:00');
    change(shop);
    assert.equal(cell(shop), 8);
    shop.now('2027-07-12 12:00');
    overview(shop);
    shop.now('2028-07-12 12:00');
    return [overview(shop).balance, ...ledgerRows(shop, '失効').map(r => r[1])];
  };
  const expected = [26, -5]; // 3 + 11 + 12。消えるのは、1 回目の付与分の残り 5 日だけ
  assert.deepEqual(later(() => {}), expected);
  assert.deepEqual(later(shop => {
    confirmLeave(shop, { hireDate: '2026-01-11' }, 8);
    assert.deepEqual(ledgerRows(shop, '調整'), [['2026-09-01', 3]]);
    assert.match(shop.gas.rows('有給付与履歴').find(r => r['区分'] === '調整')['備考'], /残日数 5 日より多く入れた分/);
  }), expected);
  assert.deepEqual(later(shop => {
    assert.equal(shop.admin('staff/update', { staffId: ICHIRO, status: 'inactive', retireDate: '2026-08-31' }).success, true);
    confirmLeave(shop, { status: 'active', retireDate: '' }, 8);
  }), expected);
});

test('スタッフの追加: 計算した残日数と違う日数を入れたら、その差を「調整」に記録する（入社日が未登録の人は記録しない）', () => {
  const shop = createShop({ now: '2026-09-01 12:00' });
  const add = (name, more) => shop.admin('staff', { name, email: `${more.hireDate || 'none'}@example.com`, password: 'password', ...more });
  assert.equal(add('新人 三郎', { hireDate: '2026-01-10', paidLeaveBalance: 13, leaveCheckedFor: '2026-01-10' }).success, true);
  assert.deepEqual(ledgerRows(shop, '調整'), [['2026-09-01', 3]]);
  assert.equal(add('新人 四郎', { paidLeaveBalance: 13 }).success, true);
  assert.equal(add('新人 五郎', { hireDate: '2026-01-11', paidLeaveBalance: 9, leaveCheckedFor: '2026-01-11' }).success, true);
  assert.deepEqual(ledgerRows(shop, '調整'), [['2026-09-01', 3], ['2026-09-01', -1]]);
  assert.equal(add('新人 六郎', { hireDate: '2026-01-12', paidLeaveBalance: 10, leaveCheckedFor: '2026-01-12' }).success, true);
  assert.equal(ledgerRows(shop, '調整').length, 2); // 計算したとおりなら、記録しない
});

test('数え直しの確認で残日数を打ち間違えて、同じ日に直しても、時効で消える日数は変わらない', () => {
  // 2024-07-01 に入社した人の 2026-12-10: 2025-01-01 の 10 日（2027-01-01 に時効）＋ 2026-01-01 の 11 日 = 21 日
  const after = (typed, corrected) => {
    const shop = createShop({ now: '2026-12-10 12:00' });
    shop.setStaff(ICHIRO, { hire_date: '2026-01-14', paid_leave_balance: 0 });
    overview(shop);
    confirmLeave(shop, { hireDate: '2024-07-01' }, typed);
    if (corrected !== undefined) assert.equal(saveBalance(shop, corrected).success, true);
    shop.now('2027-01-01 09:00');
    return [overview(shop).balance, ...ledgerRows(shop, '失効').map(r => r[1])];
  };
  assert.deepEqual(after(21), [23, -10]); // 21 − 10 ＋ 12
  assert.deepEqual(after(11, 21), [23, -10]);
  assert.deepEqual(after(18), [23, -7]); // 登録する前に 3 日使っていた: 18 − 7 ＋ 12
  assert.deepEqual(after(16, 18), [23, -7]);
  assert.deepEqual(after(25), [27, -10]); // 手で足した 4 日は消えない
  assert.deepEqual(after(16, 25), [27, -10]);
});

test('付与日に手で足した有給も、付与分と一緒に時効で消えない', () => {
  const shop = createShop({ now: '2026-07-10 12:00' });
  shop.setStaff(ICHIRO, { hire_date: '2026-01-10', paid_leave_balance: 0 });
  assert.equal(overview(shop).balance, 10);
  assert.equal(saveBalance(shop, 15).success, true);
  assert.equal(register(shop, '2026-08-03').success, true);
  shop.now('2028-07-10 12:00');
  assert.equal(overview(shop).balance, 28); // 5 + 11 + 12
  assert.deepEqual(ledgerRows(shop, '失効'), [['2028-07-10', -9]]);
});

test('有給残日数を打ち間違えて、同じ日に直しても、時効で消える日数は変わらない', () => {
  for (const mistake of [100, 1]) {
    const shop = tenDaysShop();
    assert.equal(saveBalance(shop, mistake).success, true);
    assert.equal(saveBalance(shop, 10).success, true);
    shop.now('2028-07-14 12:00');
    assert.equal(overview(shop).balance, 23); // 11 + 12
    assert.deepEqual(ledgerRows(shop, '失効'), [['2028-07-14', -10]]);
  }
});

test('入り直した人の、前に勤めていたときの有給を取り消しても、残日数は変わらない', () => {
  const leave = (shop, retireDate) =>
    assert.equal(shop.admin('staff/update', { staffId: ICHIRO, status: 'inactive', retireDate }).success, true);
  const shop = tenDaysShop();
  ['2026-12-16', '2026-12-17'].forEach(date => assert.equal(register(shop, date).success, true));
  leave(shop, '2026-12-31');
  shop.now('2027-02-01 12:00');
  confirmLeave(shop, { status: 'active', retireDate: '', hireDate: '2027-02-01' }, 0);
  shop.now('2027-08-02 12:00');
  assert.equal(overview(shop).balance, 10);
  assert.deepEqual(update(shop, '2026-12-16', 'rejected'), { success: true, data: { balance: 10 } });
  assert.equal(cell(shop), 10);
  // 入り直した後の有給は、これまでどおり、取り消すと戻る
  assert.equal(register(shop, '2027-08-09').data.balance, 9);
  assert.equal(update(shop, '2027-08-09', 'rejected').data.balance, 10);
  // 時効の後に取り消しても、消えた日数は変わらない
  shop.now('2029-08-02 12:00');
  assert.equal(overview(shop).balance, 23);
  assert.equal(update(shop, '2026-12-17', 'rejected').data.balance, 23);
  assert.deepEqual(ledgerRows(shop, '失効'), [['2029-08-01', -10]]);

  // 前の勤めに付与がなく、手で足した日を使っていた人も同じ
  const short = createShop({ now: '2026-09-01 12:00' });
  short.setStaff(ICHIRO, { hire_date: '2026-08-01', paid_leave_balance: 0 });
  assert.equal(saveBalance(short, 1).success, true);
  assert.equal(register(short, '2026-09-10').data.balance, 0);
  leave(short, '2026-10-31');
  short.now('2026-12-01 12:00');
  assert.equal(short.admin('staff/update', { staffId: ICHIRO, status: 'active', retireDate: '', hireDate: '2026-12-01' }).success, true);
  assert.equal(update(short, '2026-09-10', 'rejected').data.balance, 0);
});

test('入社日を後ろに直した人の、その前の日の有給: 数え直しの前に登録した分は、取り消しても戻さず、後に登録した分は戻す', () => {
  const shop = tenDaysShop();
  const cancel = date => update(shop, date, 'rejected').data.balance;
  const hire = (hireDate, balance) => confirmLeave(shop, { hireDate }, balance);
  assert.equal(register(shop, '2026-12-15').data.balance, 9);
  // 登録した日のうちに、入社日を後ろに直した。12/15 は、数え直した残日数に入っていない
  hire('2026-12-20', 0);
  assert.equal(cancel('2026-12-15'), 0);

  shop.now('2026-12-11 12:00');
  hire('2026-01-14', 10);
  assert.equal(update(shop, '2026-12-15', 'approved').data.balance, 9); // 数え直しと同じ日の承認
  shop.now('2026-12-12 12:00');
  assert.equal(register(shop, '2026-12-16').data.balance, 8);
  // スプレッドシートで入社日だけを直すと、数え直しは行われない。12/16 は、残日数から引いてある
  shop.setStaff(ICHIRO, { hire_date: '2026-12-20' });
  assert.equal(cancel('2026-12-16'), 9);
});

// ---- 給与を確定した月・画面を開いた後に変わった申請 ----

test('給与を確定した月の有給: 承認待ちは却下だけできる。承認・取り消し・スタッフの申請は断る', () => {
  const shop = createShop();
  shop.shift('2026-11', { [NAME]: { ...weekdays('2026-11', '10:00-19:00'), 4: '有給' } });
  overview(shop); // 11/4 を登録する
  shop.work('2026-11', ICHIRO, weekdays('2026-11', ['10:00', '19:00'], [4]));
  shop.approveMonth(ICHIRO, '2026-11');
  shop.tax('2026-11', ICHIRO, 5000, 10000);
  assert.equal(shop.finalize('2026-11').success, true);
  const before = cell(shop);

  // スタッフ: マイページからも、希望休の画面からも申請できない。働いた日でも、先に確定済みと知らせる
  const locked = 'この月の給与は確定済みです。直したいときは、管理者に連絡してください';
  assert.equal(request(shop, '2026-11-08').error, locked);
  assert.equal(request(shop, '2026-11-05').error, locked);
  const plan = dates => shop.gas.evaluate(`planPaidLeaveSync_(readSheetRows_(SHEETS.STAFF_MASTER)[0], '2026-11', ${JSON.stringify(dates)}).error`);
  assert.equal(plan(['2026-11-08']), '2026年11月8日: ' + locked);
  assert.equal(plan(['2026-11-04']), undefined); // 登録済みの日を、そのまま残すだけなら断らない
  assert.equal(request(shop, '2026-12-25').success, true);

  // 管理者: 確定した後に残っていた申請
  shop.paidLeave(ICHIRO, '2026-11-08', 'pending');
  assert.match(update(shop, '2026-11-08', 'approved').error, /給与は確定済み.*確定を取り消して/);
  assert.equal(update(shop, '2026-11-08', 'rejected', { reason: '確定した後の申請のため' }).success, true);
  assert.match(update(shop, '2026-11-04', 'rejected').error, /給与は確定済み.*確定を取り消して/);
  assert.deepEqual(shop.admin('paid-leave/all').data.map(r => [r.leaveDate, r.status, r.remarks]), [
    ['2026-11-04', 'approved', 'シフト表から登録'], ['2026-12-25', 'pending', ''], ['2026-11-08', 'rejected', '確定した後の申請のため'],
  ]);
  assert.equal(cell(shop), before);
});

test('有給の承認・却下: 画面を開いた後に変わっていたら、上書きせずに知らせる', () => {
  const shop = tenDaysShop();
  request(shop, '2026-12-25');
  const save = (status, seenStatus, reason) => update(shop, '2026-12-25', status, { seenStatus, reason });
  const state = () => [cell(shop), ...shop.gas.rows('有給休暇').map(r => [r['ステータス'], r['備考']])];
  assert.equal(save('approved', 'pending').success, true);
  assert.equal(save('rejected', 'pending', '人が足りない').error, '画面を開いた後に「承認」に変わっています。画面を読み込み直してください');
  assert.deepEqual(state(), [9, ['承認', '']]);
  // 同じ結果になる操作は、古い画面からでも成功にする
  assert.equal(save('approved', 'pending').success, true);
  assert.equal(save('rejected', 'approved', '管理者が取り消し').success, true);
  assert.equal(save('rejected', 'approved', '管理者が取り消し').success, true);
  assert.match(save('rejected', 'pending', '別の理由').error, /「却下」に変わっています/);
  assert.deepEqual(state(), [10, ['却下', '管理者が取り消し']]);
  // 状態を送らない画面では、今までどおり
  assert.equal(save('approved').success, true);
  assert.equal(cell(shop), 9);
});

test('有給の申請・承認・登録: 足りない項目・知らない状態・見つからない申請・いない人は断り、何も書かない', () => {
  const shop = tenDaysShop();
  const refused = (role, action, body, reason) => assert.match(shop[role]('paid-leave/' + action, body).error, reason, JSON.stringify(body));
  refused('staff', 'request', { leaveDate: '2026-12-25' }, /必須項目/);
  refused('staff', 'request', { staffId: ICHIRO }, /必須項目/);
  refused('staff', 'request', { staffId: 'S999999', leaveDate: '2026-12-25' }, /スタッフが見つかりません/);
  refused('admin', 'update', { status: 'approved' }, /必須項目/);
  refused('admin', 'update', { requestId: 'x' }, /必須項目/);
  refused('admin', 'update', { requestId: 'x', status: 'pending' }, /不正なステータス/);
  refused('admin', 'update', { requestId: 'x', status: 'approved' }, /申請が見つかりません/);
  refused('admin', 'register', { leaveDate: '2026-12-25' }, /スタッフと日付を指定/);
  refused('admin', 'register', { staffId: ICHIRO }, /スタッフと日付を指定/);
  refused('admin', 'register', { staffId: ICHIRO, leaveDate: '2026/12/25' }, /日付の形式/);
  refused('admin', 'register', { staffId: ICHIRO, leaveDate: '2026-02-31' }, /日付の形式/);
  refused('admin', 'register', { staffId: 'S999999', leaveDate: '2026-12-25' }, /スタッフが見つかりません/);
  assert.deepEqual([shop.gas.rows('有給休暇'), cell(shop)], [[], 10]);
  shop.paidLeave('S999999', '2026-12-25', 'pending'); // スタッフマスターから消えた人の申請
  assert.match(update(shop, '2026-12-25', 'approved').error, /スタッフが見つかりません/);
});

test('有給の記録: 承認した日時・備考を書き、却下すると承認日を消す。却下した日を登録すると、新しい行になる', () => {
  const shop = tenDaysShop();
  const rows = () => shop.gas.rows('有給休暇').map(r => [r['取得希望日'].slice(0, 10), r['ステータス'], r['申請日'], r['承認日'], r['備考']]);
  const [asked, reviewed] = ['2026-12-10T03:00:00.000Z', '2026-12-11T00:30:00.000Z'];
  const { requestId: id } = request(shop, '2026-12-25');
  assert.equal(id, requestId(shop, '2026-12-25'));
  shop.now('2026-12-11 09:30');
  assert.deepEqual(update(shop, '2026-12-25', 'approved'), { success: true, data: { balance: 9 } });
  assert.deepEqual(update(shop, '2026-12-25', 'approved'), { success: true, data: { unchanged: true } });
  assert.deepEqual(rows(), [['2026-12-25', '承認', asked, reviewed, '']]);
  assert.deepEqual(update(shop, '2026-12-25', 'approved', { reason: '午後に連絡あり' }), { success: true, data: { unchanged: true } });
  assert.deepEqual(rows(), [['2026-12-25', '承認', asked, reviewed, '午後に連絡あり']]);
  assert.deepEqual(update(shop, '2026-12-25', 'rejected'), { success: true, data: { balance: 10 } });
  assert.deepEqual(rows(), [['2026-12-25', '却下', asked, '', '午後に連絡あり']]);

  // 管理者の登録: 却下した行はそのまま残す。承認待ちの行があれば、それを承認にする
  const add = (leaveDate, remarks) => shop.admin('paid-leave/register', { staffId: ICHIRO, leaveDate, remarks }).data;
  const added = add(' 2026-12-25 ', ' ' + '話'.repeat(201));
  assert.deepEqual([added.balance, added.convertedPending, added.removedOffDays, added.requestId === id], [9, false, 0, false]);
  const pending = request(shop, '2026-12-28').requestId;
  assert.deepEqual(add('2026-12-28'), { requestId: pending, balance: 8, convertedPending: true, removedOffDays: 0 });
  assert.deepEqual(rows().slice(1), [
    ['2026-12-25', '承認', reviewed, reviewed, '管理者が登録：' + '話'.repeat(200)], ['2026-12-28', '承認', reviewed, reviewed, '管理者が登録'],
  ]);
});

test('スタッフの画面への有給の返事には、残日数・申請できる残り・次の付与を入れない', () => {
  const shop = tenDaysShop();
  request(shop, '2026-12-25');
  const { data } = shop.staff('paid-leave/balance', undefined, { staffId: ICHIRO });
  assert.deepEqual(Object.keys(data).sort(), ['history', 'notice', 'pending']);
  assert.deepEqual([data.notice, data.pending], [null, 1]);
});

// ---- シフト表の「有給」 ----

test('入社日からの数え直し: シフト表にあって、まだ登録していない有給の日を並べて、二重に引かないように知らせる', () => {
  const shop = createShop({ now: '2026-12-22 12:00' });
  // 12/11 は働いた日、12/25 は仮、12/28 は登録済みなので、この後に登録する日ではない
  const shift = name => {
    shop.shift('2026-11', { [name]: { 18: '有給' } });
    shop.shift('2026-12', { [name]: { 10: '有給', 11: '有給', 24: '有給', 25: '(仮)有給', 28: '有給' } });
  };
  const text = /・シフト表に「有給」とあり、まだ登録していない日: 2026年11月18日、2026年12月10日、2026年12月24日（この日は保存した後に自動で引くので、ここでは引かないでください）\n/;

  // 自分で登録した人の入社日（登録した日になっている）を、管理者が直す
  const { staffInfo: { staffId } } = shop.staff('auth/register', { name: HANAKO_NAME, email: 'hanako@example.com', password: 'password' });
  shift(HANAKO_NAME);
  shop.work('2026-12', staffId, { 11: ['10:00', '19:00'] });
  shop.paidLeave(staffId, '2026-12-28');
  const asked = shop.admin('staff/update', { staffId, hireDate: '2025-04-01' });
  assert.equal(asked.leaveCheck.balance, 20); // 10 + 11 − 12/28 の 1 日
  assert.match(asked.error, text);
  // アプリに記録のない 2 日だけを引いて保存すると、シフト表の 3 日は自動で引く
  const saved = { staffId, hireDate: '2025-04-01', leaveCheckedFor: '2025-04-01', paidLeaveBalance: 18, paidLeaveBalanceBefore: 0 };
  assert.equal(shop.admin('staff/update', saved).success, true);
  shop.gas.call('attendanceLogRebuildTrigger');
  assert.equal(cell(shop, staffId), 15);

  // 新しく登録する人も同じ
  const saburo = {
    name: '新人 三郎', email: 'saburo@example.com', password: 'password', monthlySalary: 220000, standardMonthly: 220000,
    hireDate: '2025-04-01', birthDate: '2000-01-01', paidLeaveBalance: 18,
  };
  assert.doesNotMatch(shop.admin('staff', saburo).error, /シフト表/); // 書いてある日がなければ、知らせない
  shop.shift('2026-12', { '新人 三郎': { 24: '有給' } });
  assert.match(shop.admin('staff', saburo).error, /まだ登録していない日: 2026年12月24日（/);
});

test('入社日からの数え直し: 時効になった付与分から使った日は、残日数から引かないように知らせ、後から登録しても引かない', () => {
  const shop = createShop({ now: '2026-12-22 12:00' });
  const { staffInfo: { staffId } } = shop.staff('auth/register', { name: HANAKO_NAME, email: 'hanako@example.com', password: 'password' });
  shop.shift('2026-11', { [HANAKO_NAME]: { 18: '有給' } });
  shop.shift('2026-12', { [HANAKO_NAME]: { 10: '有給' } });
  shop.paidLeave(staffId, '2025-02-03');
  const ask = hireDate => shop.admin('staff/update', { staffId, hireDate });
  assert.doesNotMatch(ask('2024-07-01').error, /時効/); // 1 回目の付与分（2025-01-01）も、まだ使える
  const asked = ask('2024-06-01');
  assert.equal(asked.leaveCheck.balance, 23); // 2025-12-01 の 11 日 + 2026-12-01 の 12 日
  assert.match(asked.error, /\n・期限が 2026年11月30日までの付与分は、時効になっています（このアプリの記録では、使わなかった 9 日が消えています）。その付与分から使った日は、引かないでください（.*）\n/);

  const saved = { staffId, hireDate: '2024-06-01', leaveCheckedFor: '2024-06-01', paidLeaveBalance: 23, paidLeaveBalanceBefore: 0 };
  assert.equal(shop.admin('staff/update', saved).success, true);
  // シフト表の 11/18 は時効になった 1 回目の付与分（10 日）から、12/10 は 2 回目の付与分から引く
  const lapsed = () => shop.gas.rows('有給付与履歴').filter(r => r['区分'] === '失効').map(r => r['日数']);
  assert.deepEqual([cell(shop, staffId), lapsed()], [23, [-9]]);
  shop.gas.call('attendanceLogRebuildTrigger');
  assert.deepEqual([cell(shop, staffId), lapsed()], [22, [-8]]);
  // 数え直す前の有給を取り消しても、消えた日数が変わるだけ
  const { id } = shop.admin('paid-leave/all').data.find(r => r.leaveDate === '2025-02-03');
  assert.equal(shop.admin('paid-leave/update', { requestId: id, status: 'rejected' }).data.balance, 22);
  assert.deepEqual([cell(shop, staffId), lapsed()], [22, [-9]]);
});

test('シフト表の「有給」を、アプリの読めない書き方に変えても、有給を取り消さずに知らせる', () => {
  const shop = tenDaysShop();
  const sync = text => {
    shop.shift('2026-12', { [NAME]: { 24: text } });
    const mine = overview(shop);
    return [mine.balance, mine.paidLeaveNotInShift];
  };
  assert.deepEqual(sync('有給'), [9, []]);
  for (const text of ['有給(本人希望)', '有給（午前）', '半休', '？']) assert.deepEqual(sync(text), [9, ['2026-12-24']], text);
  assert.deepEqual(sync('有給'), [9, []]);
  // 同じ人の列が 2 つあって、違う予定が書いてあるときも、どちらか分からないので取り消さない
  shop.shift('2026-12', { [NAME]: { 24: '有給' }, '試験　一郎': { 24: '10:00-19:00' } });
  assert.deepEqual([overview(shop).balance, overview(shop).paidLeaveNotInShift], [9, ['2026-12-24']]);
  assert.deepEqual(sync('休'), [10, []]);
});

test('シフト表の「有給」: 同じ回に、時効の後の日を取り消し、時効の前の日を登録しても、残日数が合う', () => {
  const shop = lapsedShop();
  shop.shift('2026-10', { [NAME]: { 5: '有給' } });
  shop.now('2026-10-04 12:00');
  assert.deepEqual([overview(shop).balance, lapseRow(shop)['日数']], [22, -5]);
  shop.shift('2026-10', { [NAME]: { 5: '休' } });
  shop.shift('2026-09', { [NAME]: { 28: '有給' } });
  shop.now('2026-10-05 12:00');
  assert.deepEqual([overview(shop).balance, lapseRow(shop)['日数']], [23, -4]);

  // 時効になる付与分を 1 日も使っていなかったとき
  const unused = lapsedShop({ used: [], lapsed: -10, balance: 23 });
  unused.shift('2026-10', { [NAME]: { 5: '有給' } });
  unused.now('2026-10-04 12:00');
  assert.deepEqual([overview(unused).balance, lapseRow(unused)['日数']], [22, -10]);
  unused.shift('2026-10', { [NAME]: { 5: '休' } });
  unused.shift('2026-09', { [NAME]: { 28: '有給' } });
  unused.now('2026-10-05 12:00');
  assert.deepEqual([overview(unused).balance, lapseRow(unused)['日数']], [23, -9]);
});

test('シフト表の「有給」: 承認待ちだった日は承認済みにし、残日数ちょうどまで登録する', () => {
  const shop = tenDaysShop();
  shop.setStaff(ICHIRO, { paid_leave_balance: 3 });
  request(shop, '2026-12-24');
  request(shop, '2026-12-25');
  shop.shift('2026-12', { [NAME]: { 24: '有給', 25: '有給', 28: '有給', 29: '有給' } });
  const mine = overview(shop);
  assert.deepEqual([mine.balance, mine.pending, mine.shiftPaidLeaveUnregistered], [0, 0, ['2026-12-29']]);
});

test('残日数が足りないときは、承認も登録もしない（登録は、ほかの承認待ちの分も残しておく）', () => {
  const shop = tenDaysShop();
  request(shop, '2026-12-24');
  shop.setStaff(ICHIRO, { paid_leave_balance: 1 });
  assert.match(register(shop, '2026-12-25').error, /残り日数が足りません（残り 1 日・ほかの承認待ち 1 日）/);
  shop.setStaff(ICHIRO, { paid_leave_balance: 0 });
  assert.match(update(shop, '2026-12-24', 'approved').error, /残り日数が足りません（残り 0 日）/);
  assert.deepEqual([cell(shop), overview(shop).pending], [0, 1]);
});

test('有給にする日に、出勤の時刻がなくても実労働分が入っていれば、出勤の記録があるとみなして断る', () => {
  const shop = tenDaysShop();
  shop.work('2026-12', ICHIRO, { 9: ['', ''], 11: ['', ''] });
  shop.setCell('勤怠_202612', 1, '実労働分', 480);
  assert.match(register(shop, '2026-12-09').error, /出勤の記録があるため、有給にできません/);
  assert.equal(register(shop, '2026-12-11').success, true); // 時刻も分数もない行は、出勤の記録ではない
});

// ---- 数として読めない残日数 ----

test('有給残日数のセルが数字ではない間は、付与で上書きせずに知らせ、保存し直すと数字に戻る', () => {
  for (const text of ['15日', '']) {
    const shop = tenDaysShop();
    request(shop, '2026-12-25');
    shop.setStaff(ICHIRO, { paid_leave_balance: text });
    shop.now('2027-07-14 12:00'); // 付与日
    assert.equal(overview(shop).needsRecount, true, text);
    assert.equal(shop.admin('dashboard/summary').data.counts.paidLeaveRecount, 1);
    // 残日数が変わる操作は断る。承認待ちの却下は、残日数が変わらないのでできる
    const label = text ? '「15日」' : '空欄';
    const error = `有給残日数が数字になっていません（いまの値は${label}）。「スタッフ」の画面で、この人の有給休暇残日数を入れ直してください`;
    assert.equal(register(shop, '2027-07-20').error, error);
    assert.equal(update(shop, '2026-12-25', 'approved').error, error);
    assert.equal(update(shop, '2026-12-25', 'rejected').success, true);
    assert.equal(cell(shop), text);

    // 入社日と一緒に保存すると、入社日から数え直す（今日の付与分も入った日数で保存する）
    const fields = { staffId: ICHIRO, hireDate: '2026-01-14' };
    const asked = shop.admin('staff/update', fields);
    assert.equal(asked.leaveCheck.balance, 21);
    assert.ok(asked.error.includes(`・残日数: 21 日（いまの値は ${label}）`), asked.error);
    assert.match(shop.admin('staff/update', { ...fields, leaveCheckedFor: '2026-01-14' }).error, /残日数を入力してから/);
    assert.equal(shop.admin('staff/update', { ...fields, leaveCheckedFor: '2026-01-14', paidLeaveBalance: 21 }).success, true);
    shop.now('2027-07-15 12:00');
    assert.deepEqual([overview(shop).balance, cell(shop), overview(shop).needsRecount], [21, 21, false]);
  }
});

test('数字ではない有給残日数を、残日数だけ保存しても数字に戻り、止まっていた付与が次の日に付く', () => {
  const shop = tenDaysShop();
  shop.setStaff(ICHIRO, { paid_leave_balance: '15日' });
  shop.now('2027-07-14 12:00');
  // 0 日と見間違えないように、画面には数字ではないことと、いまの値を返す
  const { paidLeaveBalance, paidLeaveBalanceText } = shop.admin('staff/detail', undefined, { staffId: ICHIRO }).data;
  assert.deepEqual([overview(shop).balance, overview(shop).balanceText], [null, '「15日」']);
  assert.deepEqual([paidLeaveBalance, paidLeaveBalanceText], [null, '「15日」']);
  assert.equal(shop.admin('staff/update', { staffId: ICHIRO, paidLeaveBalance: 15 }).success, true);
  assert.equal(cell(shop), 15);
  // 何日増えたのかは分からないので、増減は 0 日と記録する
  const adjusted = shop.gas.rows('有給付与履歴').at(-1);
  assert.deepEqual([adjusted['日数'], adjusted['備考']], [0, '管理者が有給残日数を 「15日」 → 15 日に変更']);
  shop.now('2027-07-15 12:00');
  assert.equal(overview(shop).balance, 26);
});

test('数字ではない有給残日数を、2 人の管理者が同時に直したら、後の保存は断る', () => {
  const shop = tenDaysShop();
  shop.setStaff(ICHIRO, { paid_leave_balance: '15日' });
  const fix = paidLeaveBalance => shop.admin('staff/update', { staffId: ICHIRO, paidLeaveBalance, paidLeaveBalanceBefore: null });
  assert.equal(fix(15).success, true);
  assert.match(fix(13).error, /有給残日数が、画面を開いた後に付与や承認で変わっています（現在 15 日）/);
  assert.equal(cell(shop), 15);
});

test('有給残日数が数字ではない間、スタッフの申請は「日数が足りない」とせずに断る。新しい有給の日を外せば、希望休は送信できる', () => {
  const shop = tenDaysShop();
  const send = (paidLeaveDates, offDays = ['2027-03-01']) => shop.staff('shift-requests/submit', {
    staffId: ICHIRO, targetYearMonth: '2027-03', remarks: '', offDays: offDays.map(date => ({ date, status: 'pending' })), paidLeaveDates,
  });
  const requested = () => shop.admin('paid-leave/all').data.map(r => [r.leaveDate, r.status]);
  assert.equal(send(['2027-03-05'], []).success, true); // 前に出した申請
  shop.setStaff(ICHIRO, { paid_leave_balance: '15日' });
  assert.equal(request(shop, '2026-12-25').error, '有給の日数を確かめているところのため、いまは有給を申請できません。管理者に相談してください。');
  assert.equal(send(['2027-03-02', '2027-03-05']).error,
    '有給の日数を確かめているところのため、いまは有給を申請できません（新しく選んだ有給の日だけを外せば、希望休は送信できます）。管理者に相談してください。');
  assert.equal(send(['2027-03-05']).success, true);
  assert.deepEqual(requested(), [['2027-03-05', 'pending']]);
  // 数字なら、足りないと知らせる（日数は見せない）
  shop.setStaff(ICHIRO, { paid_leave_balance: 0 });
  assert.equal(request(shop, '2026-12-25').error, '有給の日数が足りないため申請できません。管理者に相談してください。');
  assert.equal(send(['2027-03-02', '2027-03-05']).error, '有給の日数が足りないため、選んだ日をすべては申請できません。管理者に相談してください。');
});

// ---- ホームとメニュー ----

test('ホーム: 有給の数え直しが必要な人数を返し、今日の勤怠は、月のシートを作らずに読む', () => {
  const shop = tenDaysShop({ hanako: true });
  const summary = () => shop.admin('dashboard/summary').data;
  shop.staff('clock', { staffId: ICHIRO, type: 'clock_in' });
  assert.equal(summary().today[ICHIRO].status, 'working');
  assert.equal(summary().counts.paidLeaveRecount, 0);

  // シートで入社日を直接書き換えた人を数える。退職した人は数えない
  shop.setStaff(ICHIRO, { hire_date: '2016-01-14' });
  shop.setStaff(HANAKO, { hire_date: '2016-01-14' });
  assert.equal(summary().counts.paidLeaveRecount, 2);
  shop.setStaff(HANAKO, { status: 'inactive', retire_date: '2026-12-09' });
  assert.equal(summary().counts.paidLeaveRecount, 1);

  // 月の初めに開いても、勤怠のシートを作らない
  shop.now('2027-01-01 08:00');
  assert.equal(summary().today[ICHIRO].status, 'not_started');
  assert.equal(shop.gas.hasSheet('勤怠_202701'), false);

  // メニュー: 自動の付与が止まっている人の名前も出す
  const texts = [];
  shop.gas.host.ui = { ButtonSet: { OK: 'OK' }, alert: (title, text) => { texts.push(text); } };
  shop.gas.evaluate('menuProcessPaidLeaveGrants()');
  assert.match(texts[0], /次の人は、.*自動の付与を止めています: 試験 一郎\n/);
  shop.setStaff(ICHIRO, { hire_date: '2026-01-14' });
  shop.gas.evaluate('menuProcessPaidLeaveGrants()');
  assert.equal(texts[1], '新しく付与・消滅する分はありませんでした（反映済みです）。');
  // 入社日のない人は数え直せないので、残日数を入れ直してもらう
  shop.setStaff(ICHIRO, { hire_date: '', paid_leave_balance: '15日' });
  shop.gas.evaluate('menuProcessPaidLeaveGrants()');
  assert.match(texts[2], /自動の付与を止めています: 試験 一郎\n.*入社日が未登録の人は、有給休暇残日数を入れ直してください/);
  shop.setStaff(ICHIRO, { hire_date: '2026-01-14', paid_leave_balance: 10 });

  // 数えられなかったときは、0 人とせずに null（ほかの件数は出す）
  shop.gas.evaluate(`readPaidLeaveGrantRows_ = function () { throw new Error('読めません'); }`);
  assert.deepEqual([summary().counts.paidLeaveRecount, summary().counts.pendingPaidLeave], [null, 0]);
});

// ---- 書き込みの失敗 ----

/** 1 人ずつの、有給の記録・付与の記録・残日数など。 */
const recordsOf = (shop, ids) => ids.map(id => {
  const list = (sheet, ...keys) => shop.gas.rows(sheet).filter(r => r['スタッフID'] === id).map(r => keys.map(k => r[k]).join(' ')).sort();
  return JSON.stringify([
    list('スタッフマスター', '入社日', '有給残日数', '月給', '氏名'), list('有給休暇', '取得希望日', 'ステータス', '備考'),
    list('有給付与履歴', '区分', '対象日', '日数', '処理後の残日数', '備考'), list('給与条件の履歴', 'この月分まで', '月給', '交通費'),
    list('希望休申請', '日付', 'ステータス', '却下理由', '備考'),
  ]);
});

/** run() の途中のどこで失敗しても、有給の記録・付与の記録・残日数が、1 人ずつそろっていること（faults.mjs）。 */
function checkEveryFailure(shop, run, ids = [ICHIRO]) {
  shop.gas.evaluate('openTable_(SHEETS.PAY_HISTORY, PAY_HISTORY_HEADERS)');
  return failEverywhere(shop, run, () => recordsOf(shop, ids));
}

const RESTORED = 'を保存できなかったため、元に戻しました。少し待ってから、もう一度お試しください';
const notRestored = label => `${label}を保存する途中でエラーになり、元に戻せませんでした。画面を読み込み直して、${label}が正しいか確かめてください`;

/**
 * 残日数が変わる処理（run）の途中の、どこで失敗しても（checkEveryFailure）、また、どこかから失敗が続いて元に戻せなくても、
 * 1 人ずつ「変わる前」か「変わった後」にそろっているか、残日数が印になっていて、管理者の画面に数え直しの案内が出ること。
 *  label: 元に戻せなかったときの文に出る名前（null なら、文を返さない自動の処理）
 */
function checkBalanceFailures(shop, run, { ids = [ICHIRO], label = '有給の記録' } = {}) {
  const { errors, runWithFault } = checkEveryFailure(shop, run, ids);
  runWithFault(1, 0);
  const after = recordsOf(shop, ids);
  const texts = [];
  let marked = 0;
  // 5 回・6 回: 元に戻すときのやり直しを使い切ったところで、また書けるようになる
  for (const times of [5, 6, Infinity]) errors.forEach((_, i) => {
    const at = `${i + 1} 回目の読み書きから ${times} 回失敗したとき`;
    texts.push(runWithFault(i + 1, times).res?.error);
    const stopped = ids.filter(id => /^書き込みの途中（もとは \d+ 日）$/.test(cell(shop, id)));
    marked += stopped.length;
    assert.equal(shop.admin('dashboard/summary').data.counts.paidLeaveRecount, stopped.length, at);
    // 印のない人は、次の回で正しくなる。印のある人は、数え直すまで何も書かない
    const states = recordsOf(shop, ids);
    run();
    recordsOf(shop, ids).forEach((now, n) => assert.equal(now, stopped.includes(ids[n]) ? states[n] : after[n], at));
  });
  assert.ok(marked > 0);
  if (label) assert.ok(texts.slice(-errors.length).includes(notRestored(label)), texts.join('\n')); // 失敗が続いているときも、この文を返す
  return { errors, runWithFault };
}

test('有給の承認・却下・取り消し・登録の途中で書き込みに失敗しても、記録と残日数が食い違わない', () => {
  const change = (shop, leaveDate, status, { reason, check = checkBalanceFailures } = {}) => {
    const id = requestId(shop, leaveDate);
    return check(shop, () => shop.admin('paid-leave/update', { requestId: id, status, reason }));
  };
  const pending = () => { const shop = tenDaysShop(); request(shop, '2026-12-25'); return shop; };
  const { errors, runWithFault } = change(pending(), '2026-12-25', 'approved');
  // 残日数の印・有給の記録・シートへの反映（flush）の、どこで失敗しても元に戻して知らせる
  assert.equal(errors.filter(e => e === '有給の記録' + RESTORED).length, 3, errors.join('\n'));
  // 元に戻すときの失敗は、3 回までやり直す。それでも元に戻せなかったときは、そう知らせる
  const errorsOf = times => errors.map((_, i) => runWithFault(i + 1, times).res.error);
  assert.equal(errorsOf(4).filter(e => e === '有給の記録' + RESTORED).length, 3);
  assert.ok(errorsOf(5).includes(notRestored('有給の記録')));

  // 残日数が変わらない審査
  change(pending(), '2026-12-25', 'rejected', { reason: '人が足りない', check: checkEveryFailure });
  // 理由だけを直すとき。元の理由「1/2」は、日付に変わらずに戻る
  const rejected = pending();
  update(rejected, '2026-12-25', 'rejected', { reason: '1/2' });
  change(rejected, '2026-12-25', 'rejected', { reason: '人が足りない', check: checkEveryFailure });

  const cancelling = tenDaysShop();
  register(cancelling, '2026-12-25');
  change(cancelling, '2026-12-25', 'rejected', { reason: '管理者が取り消し' });
  for (const registering of [tenDaysShop(), pending()]) checkBalanceFailures(registering, () => register(registering, '2026-12-25'));
  // 時効の後の承認・登録（残日数ではなく、「失効」の日数を直す）
  change(lapsedShop({ before: shop => request(shop, SEPT_28) }), SEPT_28, 'approved');
  const registering = lapsedShop();
  checkBalanceFailures(registering, () => register(registering, SEPT_28));
});

test('希望休の画面からの送信の途中で書き込みに失敗しても、希望休と有給の片方だけが変わらない', () => {
  const shop = tenDaysShop();
  const send = (off, paid, remarks) => shop.staff('shift-requests/submit', {
    staffId: ICHIRO, targetYearMonth: '2027-03', remarks, offDays: off.map(d => ({ date: `2027-03-0${d}`, status: 'pending' })), paidLeaveDates: paid.map(d => `2027-03-0${d}`),
  });
  const review = (day, status, rejectionReason) => shop.admin('shift-requests/review-day', { staffId: ICHIRO, targetYearMonth: '2027-03', date: `2027-03-0${day}`, status, rejectionReason });
  assert.equal(send([1, 2, 3, 4, 5], [8, 9], '1/2').success, true);
  for (const res of [review(4, 'approved'), review(5, 'rejected', '人が足りない')]) assert.equal(res.success, true);
  // 1 日は有給に変え、3 日は取り下げ、5 日は出し直し、6 日を足す。有給は 8 日を取り下げ、1 日を足す
  const { errors } = checkEveryFailure(shop, () => send([2, 5, 6], [1, 9], '3/4'));
  assert.ok(errors.includes('希望を保存できなかったため、元に戻しました。少し待ってから、もう一度お試しください'), errors.join('\n'));
  assert.deepEqual(shop.gas.rows('希望休申請').map(r => [r['日付'].slice(8, 10), r['ステータス'], r['却下理由'], r['備考']]).sort(), [
    ['02', '審査待ち', '', '3/4'], ['04', '承認', '', '3/4'], ['05', '審査待ち', '', '3/4'], ['06', '審査待ち', '', '3/4'],
  ]);
  assert.deepEqual(shop.gas.rows('有給休暇').filter(r => r['取得希望日'].startsWith('2027-03')).map(r => r['取得希望日'].slice(8, 10)).sort(), ['01', '09']);
});

test('有給の自動の処理の途中で書き込みに失敗しても、記録と残日数が食い違わず、次に開いたときにやり直す', () => {
  // シフト表の「有給」: 1 人は登録、1 人は取り消し
  const syncing = tenDaysShop({ hanako: true });
  syncing.shift('2026-12', { [NAME]: {}, [HANAKO_NAME]: { 24: '有給' } });
  assert.equal(overview(syncing, HANAKO).balance, 12);
  syncing.shift('2026-12', { [NAME]: { 25: '有給' }, [HANAKO_NAME]: {} });
  const sync = () => syncing.gas.call('ensureShiftPaidLeaveSynced_', true);
  const both = { ids: [ICHIRO, HANAKO], label: null };
  checkBalanceFailures(syncing, sync, both).runWithFault(1, 0);
  assert.deepEqual([cell(syncing), cell(syncing, HANAKO)], [9, 13]);
  // 時効の後に、その前の日がシフト表で「有給」になったとき（「失効」の日数を直す）
  const lapsed = lapsedShop();
  lapsed.shift('2026-09', { [NAME]: { 28: '有給' } });
  checkBalanceFailures(lapsed, () => lapsed.gas.call('ensureShiftPaidLeaveSynced_', true), { label: null }).runWithFault(1, 0);
  assert.deepEqual([cell(lapsed), lapseRow(lapsed)['日数']], [23, -4]);

  // 付与と時効（2028-07-14 に、1 回目の 10 日が消えて、12 日が付く）
  const granting = tenDaysShop({ hanako: true });
  granting.now('2027-07-14 09:00');
  assert.equal(overview(granting).balance, 21);
  granting.now('2028-07-14 09:00');
  checkBalanceFailures(granting, () => granting.gas.call('ensurePaidLeaveGrantsCurrent_'), both).runWithFault(1, 0);
  assert.deepEqual([cell(granting), cell(granting, HANAKO)], [23, 26]);
});

test('シフト表の「有給」が同じ人に 2 日あり、1 日目が書けたか分からないまま失敗しても、次の反映で、時効で消えた日数まで正しくなる', () => {
  // 時効の後に、その前の日が 2 日「有給」になった（消えるはずだった 5 日のうち、2 日は使った日になる）
  const shop = lapsedShop();
  shop.shift('2026-09', { [NAME]: { 28: '有給', 29: '有給' } });
  const sync = () => shop.gas.call('ensureShiftPaidLeaveSynced_', true);
  const runWithFault = faultRunner(shop, sync);
  let marked = 0;
  for (const times of [1, 4, 5, 6, Infinity]) {
    for (let failAt = 1; !runWithFault(failAt, times).isDone; failAt++) {
      sync(); // 10 分後の反映
      const isMarked = /^書き込みの途中（もとは \d+ 日）$/.test(cell(shop)); // 数え直すまで、何も書かない
      if (isMarked) marked++;
      else assert.deepEqual([cell(shop), lapseRow(shop)['日数']], [23, -3], `${failAt} 回目の読み書きから ${times} 回失敗したとき`);
    }
  }
  assert.ok(marked > 0);
});

test('スタッフの保存・希望休の画面からの有給も、途中で書き込みに失敗したら元に戻す', () => {
  // 月給と残日数を一緒に変える。先に登録した「2027 年 4 月分から」の変更より前の分も、一緒に書き直す
  const raising = tenDaysShop();
  assert.equal(raising.admin('staff/update', { staffId: ICHIRO, monthlySalary: 300000, payFromMonth: '2027-04' }).success, true);
  const raise = more => raising.admin('staff/update', { staffId: ICHIRO, name: '試験 太郎', monthlySalary: 280000, payFromMonth: '2027-01', ...more });
  const { errors, runWithFault } = checkEveryFailure(raising, () => raise({ paidLeaveBalance: 7, paidLeaveBalanceBefore: 10 }));
  assert.ok(errors.includes('スタッフの情報' + RESTORED), errors.join('\n'));
  assert.deepEqual(raising.gas.rows('給与条件の履歴').map(r => [r['この月分まで'], r['月給']]), [['2027-03-01 00:00', 280000], ['2026-12-01 00:00', 260000]]);
  // 失敗が続いて元に戻せなくても、変える前の月（2026 年 12 月分まで）の月給は変わらない
  const salaryOf = ym => raising.gas.evaluate(`payTermsFor_(readTable_(SHEETS.PAY_HISTORY, PAY_HISTORY_HEADERS), readSheetRows_(SHEETS.STAFF_MASTER)[0], '${ym}').monthlySalary`);
  for (const times of [4, 5, 6, Infinity]) errors.forEach((_, i) => {
    runWithFault(i + 1, times);
    assert.deepEqual([salaryOf('2026-11'), salaryOf('2026-12')], [260000, 260000], `${i + 1} 回目の読み書きから ${times} 回失敗したとき`);
  });

  // 残日数の手直しと、入社日からの数え直し
  const label = 'スタッフの情報';
  const adjusting = tenDaysShop();
  checkBalanceFailures(adjusting, () => adjusting.admin('staff/update', { staffId: ICHIRO, paidLeaveBalance: 7, paidLeaveBalanceBefore: 10 }), { label });
  const recounting = tenDaysShop();
  checkBalanceFailures(recounting, () => recounting.admin('staff/update', {
    staffId: ICHIRO, hireDate: '2025-04-01', leaveCheckedFor: '2025-04-01', paidLeaveBalance: 18, paidLeaveBalanceBefore: 10,
  }), { label });
  // 1/6 を取り下げて、1/7 を申請する
  const choosing = tenDaysShop();
  request(choosing, '2027-01-06');
  checkEveryFailure(choosing, () => {
    try {
      choosing.gas.evaluate(`withDataLock_(function () {
        const staff = readSheetRows_(SHEETS.STAFF_MASTER)[0];
        return applyPaidLeaveSync_(staff, planPaidLeaveSync_(staff, '2027-01', ['2027-01-07']));
      })`);
      return { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });
});

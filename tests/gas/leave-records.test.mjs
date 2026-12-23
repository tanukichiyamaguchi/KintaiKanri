// 有給の記録（有給付与履歴・有給休暇シート）に残る内容と、シフト表の「有給」を反映するときの細かい場合のテスト。期待値は手計算。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createShop, ICHIRO, HANAKO } from './shop.mjs';

const NAME = '試験 一郎';
const overview = (shop, staffId = ICHIRO) => shop.admin('paid-leave/overview').data.find(s => s.staffId === staffId);
const update = (shop, more) => shop.admin('staff/update', { staffId: ICHIRO, ...more });
const day = cell => String(cell).slice(0, 10);
/** 有給付与履歴の行: 区分・対象日・日数・付与回数・勤続期間・有効期限・処理後の残日数・記録した日・備考 */
const ledger = shop => shop.gas.rows('有給付与履歴').map(r => {
  assert.deepEqual([r['スタッフID'], r['氏名'], !!r['ID']], [ICHIRO, NAME, true]);
  return [r['区分'], day(r['対象日']), r['日数'], r['付与回数'], r['勤続期間'], day(r['有効期限']), r['処理後の残日数'], day(r['記録日時']), r['備考']];
});
/** 有給休暇の行: 取得希望日・状態・承認日・備考 */
const leaves = shop => shop.gas.rows('有給休暇').map(r => [day(r['取得希望日']), r['ステータス'], day(r['承認日']), r['備考']]);
/** 付与日がまだの人（自動の付与が、日数の確認に混ざらない）。 */
const shiftShop = (balance, now = '2026-12-10 12:00') => {
  const shop = createShop({ now });
  shop.setStaff(ICHIRO, { hire_date: '2026-09-01', paid_leave_balance: balance });
  return shop;
};
/** 有給休暇シートに 1 行、そのまま書く。 */
const addLeave = (shop, date, status, approvedDate, remarks) =>
  shop.gas.appendRow('有給休暇', [`row-${date}-${status}`, ICHIRO, NAME, '2026-10-01', date, status, approvedDate, remarks]);

// ---- 付与の記録 ----

test('有給付与履歴: 付与日の付与・後からまとめて付けた付与・時効の、記録の中身', () => {
  const shop = createShop({ now: '2026-12-09 12:00' });
  shop.setStaff(ICHIRO, { hire_date: '2024-06-10', paid_leave_balance: 0 });
  overview(shop);
  const late = [
    ['付与', '2024-12-10', 10, 1, '6ヶ月', '2026-12-09', 10, '2026-12-09', '法定の付与（入社 2024-06-10）。付与日の後にまとめて反映'],
    ['付与', '2025-12-10', 11, 2, '1年6ヶ月', '2027-12-09', 21, '2026-12-09', '法定の付与（入社 2024-06-10）。付与日の後にまとめて反映'],
  ];
  assert.deepEqual(ledger(shop), late);
  shop.now('2026-12-10 09:30'); // 1 回目の分の時効と、3 回目の付与が同じ日。時効を先に数える
  overview(shop);
  assert.deepEqual(ledger(shop), [
    ...late,
    ['失効', '2026-12-10', -10, 1, '6ヶ月', '', 11, '2026-12-10', '2024-12-10 付与分のうち、使わなかった 10 日が時効により消滅'],
    ['付与', '2026-12-10', 12, 3, '2年6ヶ月', '2028-12-09', 23, '2026-12-10', '法定の付与（入社 2024-06-10）'],
  ]);
  assert.equal(overview(shop).balance, 23);
});

test('有給付与履歴: 記録のない長く勤めた人は、時効の過ぎた付与分も記録する（残日数は、まだ使える分だけ）。使い切った分の時効は 0 日', () => {
  const shop = createShop({ now: '2026-12-10 12:00' });
  shop.setStaff(ICHIRO, { hire_date: '2022-12-15', paid_leave_balance: 0 });
  overview(shop);
  assert.deepEqual(ledger(shop).map(r => r.slice(0, 7)), [
    ['付与', '2023-06-15', 10, 1, '6ヶ月', '2025-06-14', 10],
    ['付与', '2024-06-15', 11, 2, '1年6ヶ月', '2026-06-14', 21],
    ['失効', '2025-06-15', -10, 1, '6ヶ月', '', 11],
    ['付与', '2025-06-15', 12, 3, '2年6ヶ月', '2027-06-14', 23],
    ['失効', '2026-06-15', -11, 2, '1年6ヶ月', '', 12],
    ['付与', '2026-06-15', 14, 4, '3年6ヶ月', '2028-06-14', 26],
  ]);
  for (let d = 1; d <= 12; d++) shop.paidLeave(ICHIRO, `2027-01-${String(d).padStart(2, '0')}`);
  shop.setStaff(ICHIRO, { paid_leave_balance: 14 });
  shop.now('2027-06-15 12:00');
  overview(shop);
  assert.deepEqual(ledger(shop).slice(6), [
    ['失効', '2027-06-15', 0, 3, '2年6ヶ月', '', 14, '2027-06-15', '2025-06-15 付与分は使い切り（消滅する日数なし）'],
    ['付与', '2027-06-15', 16, 5, '4年6ヶ月', '2029-06-14', 30, '2027-06-15', '法定の付与（入社 2022-12-15）'],
  ]);
});

test('有給付与履歴: 前の版の記録（時効になっていた付与分の行がない）でも、「開始」より前の付与をもう一度足さない', () => {
  const shop = createShop({ now: '2026-07-09 12:00' });
  shop.setStaff(ICHIRO, { hire_date: '2022-01-10', paid_leave_balance: 20 }); // 有効な 26 日のうち 6 日は、登録より前に使った
  [['付与', '2024-07-10', 12, 3, '2年6ヶ月', '2026-07-09', ''], ['付与', '2025-07-10', 14, 4, '3年6ヶ月', '2027-07-09', ''], ['開始', '2026-07-01', 0, '', '', '', 20]]
    .forEach((row, i) => shop.gas.appendRow('有給付与履歴', [`old-${i}`, ICHIRO, NAME, ...row, '2026-07-01T03:00:00.000Z', '']));
  assert.deepEqual([overview(shop).balance, ledger(shop).length], [20, 3]);
  shop.now('2026-07-10 12:00');
  assert.equal(overview(shop).balance, 30); // 12 日のうち残っていた 6 日が消え、16 日が付く
  assert.deepEqual(ledger(shop).slice(3).map(r => r.slice(0, 4)), [['失効', '2026-07-10', -6, 3], ['付与', '2026-07-10', 16, 5]]);
});

test('有給付与履歴: 入社日を直した日の「取消」「付与」「開始」と、残日数を手で直した日の「調整」の、記録の中身', () => {
  const shop = createShop({ now: '2026-12-10 09:30' });
  shop.setStaff(ICHIRO, { hire_date: '2025-06-10', paid_leave_balance: 0 });
  overview(shop); // 2025-12-10 に 10 日、2026-12-10 に 11 日
  assert.equal(update(shop, { hireDate: '2025-06-20', leaveCheckedFor: '2025-06-20', paidLeaveBalance: 9 }).success, true);
  assert.equal(update(shop, { paidLeaveBalance: 7 }).success, true);
  assert.equal(update(shop, { paidLeaveBalance: 8 }).success, true);
  const voided = (kind, more) => `取り消した記録（もとは「${kind}」）。2026-12-10 に入社日 2025-06-20 から数え直したため。${more}`;
  assert.deepEqual(ledger(shop), [
    ['取消', '2025-12-10', 10, 1, '6ヶ月', '2027-12-09', 10, '2026-12-10', voided('付与', '法定の付与（入社 2025-06-10）。付与日の後にまとめて反映')],
    ['取消', '2026-12-10', 11, 2, '1年6ヶ月', '2028-12-09', 21, '2026-12-10', voided('付与', '法定の付与（入社 2025-06-10）')],
    ['付与', '2025-12-20', 10, 1, '6ヶ月', '2027-12-19', '', '2026-12-10', '入社 2025-06-20 から数えた付与。「開始」の残日数に含まれている'],
    ['調整', '2026-12-10', -1, '', '', '', 9, '2026-12-10', '入社日から数えた残日数 10 日より少なく入れた分（このアプリに記録のない日に使った日数）'],
    ['開始', '2026-12-10', 0, '', '', '', 9, '2026-12-10', '今日の残日数 9 日（今日までの付与分を含む）。明日からの付与は、入社日をもとに自動で足す'],
    ['調整', '2026-12-10', -2, '', '', '', 7, '2026-12-10', '管理者が有給残日数を 9 日 → 7 日に変更'],
    ['調整', '2026-12-10', 1, '', '', '', 8, '2026-12-10', '管理者が有給残日数を 7 日 → 8 日に変更'],
  ]);
});

test('有給付与履歴: 辞めた後の日の付与はしない（最後の給与を確定するまで「在籍中」のままの人）。退職日の当日は付与し、退職日を消したら続きを付与する', () => {
  const shop = createShop({ now: '2026-07-04 12:00' }); // 最初の付与は 7 月 5 日
  shop.setStaff(ICHIRO, { paid_leave_balance: 0, retire_date: '2026-07-05' });
  assert.equal(overview(shop).nextGrant.date, '2026-07-05');
  assert.equal(update(shop, { retireDate: '2026-07-04' }).success, true);
  assert.equal(overview(shop).nextGrant, null);
  shop.now('2026-07-06 12:00');
  assert.deepEqual([overview(shop).balance, ledger(shop)], [0, []]);
  assert.equal(update(shop, { retireDate: '2026-07-05' }).success, true);
  assert.deepEqual([overview(shop).balance, ledger(shop).map(r => r.slice(0, 4))], [10, [['付与', '2026-07-05', 10, 1]]]);
  shop.now('2027-07-10 12:00');
  assert.deepEqual([overview(shop).balance, overview(shop).nextGrant], [10, null]);
  assert.equal(update(shop, { retireDate: '' }).success, true);
  assert.deepEqual([overview(shop).balance, overview(shop).nextGrant.date], [21, '2028-07-05']);
});

test('入社日からの数え直し: 退職日より後の付与は数えない。退職日を消したら、足りない付与があるので、もう一度数え直しを求める', () => {
  const start = retireDate => {
    const shop = createShop({ now: '2027-07-10 12:00' }); // 付与は 2026 年と 2027 年の 7 月
    shop.setStaff(ICHIRO, { paid_leave_balance: 0, retire_date: retireDate });
    const recount = balance => update(shop, { hireDate: '2026-01-06', ...(balance && { leaveCheckedFor: '2026-01-06', paidLeaveBalance: balance }) });
    const seen = () => { const { balance, needsRecount, nextGrant } = overview(shop); return [balance, needsRecount, nextGrant && nextGrant.date]; };
    return { shop, recount, seen };
  };
  // 退職日の当日の付与は数える。退職日がまだ先なら、退職日のことは書かない
  assert.equal(start('2027-07-06').recount().leaveCheck.balance, 21);
  assert.equal(start('2027-07-05').recount().leaveCheck.balance, 10);
  const later = start('2027-08-31').recount();
  assert.equal(later.leaveCheck.balance, 21);
  assert.doesNotMatch(later.error, /退職日/);

  const { shop, recount, seen } = start('2027-03-31');
  assert.deepEqual(recount().leaveCheck, { hireDate: '2026-01-06', balance: 10 });
  assert.equal(recount(10).success, true);
  assert.deepEqual([seen(), ledger(shop).filter(r => r[0] === '付与').map(r => r[1])], [[10, false, null], ['2026-07-06']]);
  assert.equal(update(shop, { retireDate: '' }).success, true);
  assert.deepEqual(seen(), [10, true, '2028-07-06']);
  assert.deepEqual(recount().leaveCheck, { hireDate: '2026-01-06', balance: 21 });
  assert.equal(recount(21).success, true);
  assert.deepEqual(seen(), [21, false, '2028-07-06']);
  // スタッフの追加も同じ（もう辞めた人を、最後の給与のために登録するとき）
  const added = shop.admin('staff', { name: '見本 花子', email: 'hanako@example.com', password: 'staff-pass', paidLeaveBalance: 0, hireDate: '2026-01-06', retireDate: '2027-06-30' });
  assert.deepEqual(added.leaveCheck, { hireDate: '2026-01-06', balance: 10 });
  assert.match(added.error, /・付与: 2026年7月6日に 10 日（2028年7月5日まで）\n・退職日（2027年6月30日）より後の付与は、数えていません\n/);
  // 退職日までで数え直した人も、時効は自動で処理する
  const left = start('2027-03-31');
  assert.equal(left.recount(10).success, true);
  left.shop.now('2028-07-06 12:00');
  assert.deepEqual(left.seen(), [0, false, null]);
});

test('もう付いた付与より前の退職日を入れたら、数え直しを確かめてもらってから、その付与を取り消す。付与日の当日なら、そのまま', () => {
  const shop = createShop({ now: '2026-07-06 12:00' }); // 7/5 に 10 日付いた後
  shop.setStaff(ICHIRO, { paid_leave_balance: 0 });
  const seen = () => [overview(shop).balance, ledger(shop).map(r => r.slice(0, 2))];
  assert.deepEqual(seen(), [10, [['付与', '2026-07-05']]]);
  assert.equal(update(shop, { retireDate: '2026-07-05' }).success, true);
  const { error, leaveCheck } = update(shop, { retireDate: '2026-06-30' });
  assert.deepEqual(leaveCheck, { hireDate: '2026-01-05', balance: 0 });
  assert.match(error, /・付与: まだありません（最初の付与は2026年7月5日）\n・退職日（2026年6月30日）より後の付与は、数えていません\n.*\n・残日数: 0 日（いまの値は 10 日）/);
  assert.deepEqual(seen(), [10, [['付与', '2026-07-05']]]);
  assert.equal(update(shop, { retireDate: '2026-06-30', leaveCheckedFor: '2026-01-05', paidLeaveBalance: 0, paidLeaveBalanceBefore: 10 }).success, true);
  assert.deepEqual(seen(), [0, [['取消', '2026-07-05'], ['開始', '2026-07-06']]]);

  // 退職日より後にあるのが「調整」の記録だけなら、取り消す付与はないので、そのまま
  const adjusted = createShop({ now: '2026-08-10 12:00' });
  adjusted.setStaff(ICHIRO, { paid_leave_balance: 0 });
  assert.equal(overview(adjusted).balance, 10);
  assert.equal(update(adjusted, { paidLeaveBalance: 9 }).success, true);
  assert.equal(update(adjusted, { retireDate: '2026-07-31' }).success, true);
  assert.equal(overview(adjusted).balance, 9);
});

test('退職日を入れたときの確認: 時効になった付与しかない人に「まだありません」と言わない。退職日より後の有給は、退職日も確かめてもらう', () => {
  const shop = createShop({ now: '2026-07-10 12:00' });
  shop.setStaff(ICHIRO, { hire_date: '2022-06-01', paid_leave_balance: 0 });
  assert.equal(overview(shop).balance, 26); // 2024-12-01 の 12 日と 2025-12-01 の 14 日
  const { error, leaveCheck } = update(shop, { retireDate: '2024-03-31' }); // 2022-12-01 と 2023-12-01 の付与は、どちらも時効
  assert.equal(leaveCheck.balance, 0);
  assert.match(error, /\n・付与: いま使えるものはありません\n・退職日（2024年3月31日）より後の付与は、数えていません\n/);

  const later = createShop({ now: '2026-07-06 12:00' });
  later.setStaff(ICHIRO, { paid_leave_balance: 0 });
  assert.equal(overview(later).balance, 10);
  for (const leaveDate of ['2026-07-08', '2026-07-09']) assert.equal(later.admin('paid-leave/register', { staffId: ICHIRO, leaveDate }).success, true);
  assert.match(update(later, { retireDate: '2026-06-30' }).error,
    /\n・残日数: -2 日（いまの値は 8 日）\n・付与日より前か、残りがない日の有給: 2026年7月8日、2026年7月9日（入社日・退職日と、この日の有給が正しいか確かめてください）\n/);
});

test('数え直しの確認: 見せた残日数が、保存するまでに変わっていたら（付与日を越えたときなど）、もう一度確かめてもらう', () => {
  const shop = createShop({ now: '2026-07-04 23:58' });
  shop.setStaff(ICHIRO, { hire_date: '2026-06-01', paid_leave_balance: 0 });
  const save = more => update(shop, { hireDate: '2025-01-05', paidLeaveBalanceBefore: 0, ...more });
  assert.equal(save({}).leaveCheck.balance, 10); // 2025-07-05 の付与
  shop.now('2026-07-05 00:01'); // 2 回目（11 日）の付与日
  const again = save({ leaveCheckedFor: '2025-01-05', leaveCheckedBalance: 10, paidLeaveBalance: 10 });
  assert.deepEqual(again.leaveCheck, { hireDate: '2025-01-05', balance: 21 });
  assert.match(again.error, /^確かめている間に、数え直した残日数が変わりました。もう一度確かめてください。\n入社日 2025年1月5日 から有給を数え直しました。\n・付与: 2025年7月5日に 10 日/);
  assert.deepEqual(ledger(shop), []);
  // 確かめた残日数から手で引いた数字は、そのまま保存する
  assert.equal(save({ leaveCheckedFor: '2025-01-05', leaveCheckedBalance: 21, paidLeaveBalance: 19 }).success, true);
  assert.deepEqual(ledger(shop).map(r => r.slice(0, 3)), [['付与', '2025-07-05', 10], ['付与', '2026-07-05', 11], ['調整', '2026-07-05', -2], ['開始', '2026-07-05', 0]]);
  assert.equal(overview(shop).balance, 19);
});

test('有給の画面の履歴: 本人の記録を、日付の新しい順に 30 件まで。同じ日の中は、後の記録が先', () => {
  const shop = createShop({ now: '2026-12-10 09:30' });
  shop.setStaff(ICHIRO, { hire_date: '2025-06-10', paid_leave_balance: 0 });
  shop.addStaff({ staff_id: HANAKO, name: '見本 花子', email: 'hanako@example.com', hire_date: '2026-06-10' });
  assert.equal(overview(shop, HANAKO).ledger.length, 1);
  assert.deepEqual(overview(shop).ledger, [
    { kind: 'grant', date: '2026-12-10', days: 11, grantNo: 2, serviceLength: '1年6ヶ月', expiresOn: '2028-12-09', balanceAfter: 21, remarks: '法定の付与（入社 2025-06-10）' },
    { kind: 'grant', date: '2025-12-10', days: 10, grantNo: 1, serviceLength: '6ヶ月', expiresOn: '2027-12-09', balanceAfter: 10, remarks: '法定の付与（入社 2025-06-10）。付与日の後にまとめて反映' },
  ]);
  for (let n = 1; n <= 29; n++) assert.equal(update(shop, { paidLeaveBalance: 21 + n }).success, true);
  const { ledger: list, name, hireDate, balance } = overview(shop);
  assert.deepEqual([name, hireDate, balance, list.length], [NAME, '2025-06-10', 50, 30]);
  assert.deepEqual(list[0], { kind: 'adjust', date: '2026-12-10', days: 1, balanceAfter: 50, remarks: '管理者が有給残日数を 49 日 → 50 日に変更' });
  assert.deepEqual([list[28].balanceAfter, list[29].kind, list[29].date], [22, 'grant', '2026-12-10']); // 31 件目（2025-12-10 の付与）は出さない
});

// ---- 残日数の入力と、数え直しの確認 ----

test('有給残日数の入力は、0 から 100 までの整数だけ', () => {
  const shop = shiftShop(3);
  for (const wrong of [101, -1, 0.5, 'なし']) assert.match(update(shop, { paidLeaveBalance: wrong }).error, /有給残日数は、0 から 100 までの整数で/, String(wrong));
  for (const right of [100, 0, '7']) {
    assert.equal(update(shop, { paidLeaveBalance: right }).success, true, String(right));
    assert.equal(overview(shop).balance, Number(right));
  }
});

test('数え直しの確認: 手で足した日数は「+」で知らせる。まだ付与のない人には、最初の付与日を知らせる', () => {
  const shop = createShop({ now: '2026-12-10 12:00' });
  shop.setStaff(ICHIRO, { hire_date: '2026-01-14', paid_leave_balance: 0 });
  overview(shop);
  assert.equal(update(shop, { paidLeaveBalance: 13 }).success, true);
  const { error, leaveCheck } = update(shop, { hireDate: '2026-07-01' });
  assert.deepEqual(leaveCheck, { hireDate: '2026-07-01', balance: 0 });
  assert.match(error, /・付与: まだありません（最初の付与は2027年1月1日）\n・このアプリに記録のある有給（予定も含む）: 0 日\n・残日数: 0 日（いまの値は 13 日）\n・手で直した \+3 日は、この残日数に入っていません/);
});

test('有給付与履歴: 入社日から数え直したとき、時効になった付与分は「付与」と「失効」の 2 行で残す', () => {
  const shop = createShop({ now: '2026-12-10 09:30' });
  shop.setStaff(ICHIRO, { hire_date: '2026-09-01', paid_leave_balance: 0 });
  for (const date of ['2024-12-20', '2025-01-10', '2026-12-09']) shop.paidLeave(ICHIRO, date); // 2 日は 1 回目、12/9 は 2 回目の付与分から
  assert.equal(update(shop, { hireDate: '2024-06-10', leaveCheckedFor: '2024-06-10', paidLeaveBalance: 23 }).success, true);
  assert.deepEqual(ledger(shop), [
    ['付与', '2024-12-10', 10, 1, '6ヶ月', '2026-12-09', '', '2026-12-10', '入社 2024-06-10 から数えた付与。時効になっているため、「開始」の残日数に含まれていない'],
    ['失効', '2026-12-10', -7, 1, '6ヶ月', '', '', '2026-12-10', '2024-12-10 付与分のうち、使わなかった 7 日が時効により消滅'],
    ['付与', '2025-12-10', 11, 2, '1年6ヶ月', '2027-12-09', '', '2026-12-10', '入社 2024-06-10 から数えた付与。「開始」の残日数に含まれている'],
    ['付与', '2026-12-10', 12, 3, '2年6ヶ月', '2028-12-09', '', '2026-12-10', '入社 2024-06-10 から数えた付与。「開始」の残日数に含まれている'],
    ['開始', '2026-12-10', 0, '', '', '', 23, '2026-12-10', '今日の残日数 23 日（今日までの付与分を含む）。明日からの付与は、入社日をもとに自動で足す'],
  ]);
  // 1 回目の付与分を 9 日使ってあれば、消えたのは 1 日。10 日とも使ってあれば 0 日
  for (const [used, lapsed] of [[9, -1], [10, 0]]) {
    const other = createShop({ now: '2026-12-10 09:30' });
    other.setStaff(ICHIRO, { hire_date: '2026-09-01', paid_leave_balance: 0 });
    for (let d = 1; d <= used; d++) other.paidLeave(ICHIRO, `2025-03-${String(d).padStart(2, '0')}`);
    assert.equal(update(other, { hireDate: '2024-06-10', leaveCheckedFor: '2024-06-10', paidLeaveBalance: 23 }).success, true);
    assert.deepEqual(ledger(other)[1].slice(0, 3), ['失効', '2026-12-10', lapsed]);
  }
});

test('スタッフの追加・入社日の変更: シフト表にもう「有給」がある人は、在籍の期間の日だけを、後で引く日として知らせる', () => {
  const shop = createShop({ now: '2026-12-10 12:00' });
  shop.shift('2026-12', { '見本 花子': { 20: '有給', 21: '有給', 22: '有給' }, [NAME]: { 14: '有給', 15: '有給' } });
  const create = more => shop.admin('staff', { name: '見本 花子', email: 'hanako@example.com', password: 'staff-pass', paidLeaveBalance: 0, ...more });
  const listed = reply => reply.error.match(/まだ登録していない日: (.*?)（/)?.[1];
  assert.equal(listed(create({ hireDate: '2024-01-10' })), '2026年12月20日、2026年12月21日、2026年12月22日');
  assert.equal(listed(create({ hireDate: '2024-01-10', retireDate: '2026-12-21' })), '2026年12月20日、2026年12月21日');
  shop.setStaff(ICHIRO, { hire_date: '2026-09-01', paid_leave_balance: 1 });
  assert.equal(listed(update(shop, { hireDate: '2026-12-15' })), '2026年12月15日');
});

// ---- シフト表の「有給」の反映 ----

test('有給休暇シート: シフト表から登録・申請を承認・取り消したときの、承認日と備考', () => {
  const shop = shiftShop(5);
  shop.shift('2026-12', { [NAME]: { 21: '有給', 22: '有給', 23: '年休' } });
  shop.paidLeave(ICHIRO, '2026-12-22', 'pending');
  assert.equal(overview(shop).balance, 2);
  assert.deepEqual(leaves(shop), [
    ['2026-12-22', '承認', '2026-12-10', 'シフト表から登録（承認待ちの申請を承認）'],
    ['2026-12-21', '承認', '2026-12-10', 'シフト表から登録'],
    ['2026-12-23', '承認', '2026-12-10', 'シフト表から登録'],
  ]);
  shop.now('2026-12-11 12:00');
  shop.shift('2026-12', { [NAME]: { 21: '10:00-19:00', 22: '休', 23: '年休' } });
  assert.equal(overview(shop).balance, 4);
  assert.deepEqual(leaves(shop), [
    ['2026-12-22', '却下', '', 'シフト表で有給ではなくなったため自動で取り消し（休）'],
    ['2026-12-21', '却下', '', 'シフト表で有給ではなくなったため自動で取り消し（10:00-19:00）'],
    ['2026-12-23', '承認', '2026-12-10', 'シフト表から登録'],
  ]);
});

test('シフト表の「有給」: 残日数が足りないときは、シフト表の行の順ではなく、日付の早い日から登録する', () => {
  const shop = shiftShop(2);
  shop.gas.setSheet('シフト_202612', [['日付', '曜日', NAME], ['12/25', '', '有給'], ['12/21', '', '有給'], ['12/23', '', '有給']]);
  assert.equal(overview(shop).balance, 0);
  assert.deepEqual(leaves(shop).map(r => r[0]), ['2026-12-21', '2026-12-23']);
});

test('シフト表の「有給」: 残日数のセルが数字ではない間は、シフト表から消しても取り消さず、直したら取り消す', () => {
  const shop = shiftShop(5);
  shop.shift('2026-12', { [NAME]: { 21: '有給' } });
  overview(shop);
  shop.shift('2026-12', { [NAME]: { 21: '休' } });
  shop.setStaff(ICHIRO, { paid_leave_balance: '4日' });
  shop.now('2026-12-11 12:00');
  overview(shop);
  assert.deepEqual([leaves(shop)[0][1], shop.gas.rows('スタッフマスター')[0]['有給残日数']], ['承認', '4日']);
  shop.setStaff(ICHIRO, { paid_leave_balance: 4 });
  shop.now('2026-12-12 12:00');
  assert.equal(overview(shop).balance, 5);
  assert.equal(leaves(shop)[0][1], '却下');
});

test('シフト表の「有給」: 承認済みの記録があれば、同じ日に自動で取り消した記録が残っていても、二重に登録しない', () => {
  const shop = shiftShop(5);
  addLeave(shop, '2026-12-21', '承認', '2026-12-01', '');
  addLeave(shop, '2026-12-21', '却下', '', 'シフト表で有給ではなくなったため自動で取り消し（休）');
  shop.shift('2026-12', { [NAME]: { 21: '有給' } });
  assert.equal(overview(shop).balance, 5);
  assert.equal(leaves(shop).length, 2);
});

test('シフト表の「有給」: 年のまちがいを直すと、記録に残し、その日の希望休を取り消す。残日数は変えない', () => {
  const shop = shiftShop(5);
  addLeave(shop, '2027-12-24', '承認', '2026-12-05', 'シフト表から登録');
  shop.gas.setSheet('希望休申請', [
    ['ID', 'スタッフID', 'スタッフ名', '対象年月', '日付', 'ステータス', '却下理由', '審査日時', '審査者', '提出日時', '備考'],
    ['a', ICHIRO, NAME, '2026-12', '2026-12-24', '承認', '', '', '', '', ''],
    ['b', ICHIRO, NAME, '2026-12', '2026-12-25', '承認', '', '', '', '', ''],
  ]);
  shop.shift('2026-12', { [NAME]: { 24: '有給' } });
  assert.equal(overview(shop).balance, 5);
  assert.deepEqual(leaves(shop), [['2026-12-24', '承認', '2026-12-05', 'シフト表から登録（日付の年を修正: 2027-12-24 → 2026-12-24）']]);
  assert.deepEqual(shop.gas.rows('希望休申請').map(r => day(r['日付'])), ['2026-12-25']);
  shop.now('2026-12-11 12:00'); // 直した後も、シフト表から登録した有給として扱う
  shop.shift('2026-12', { [NAME]: { 24: '休' } });
  assert.equal(overview(shop).balance, 6);
});

test('シフト表の「有給」: 年を直すのは、登録した日の前の月から 3 か月先までに入る日だけ。同じ日が承認済みなら直さない', () => {
  // [登録した日, 記録の日付, 直した後の日付（直さなければ null）]。シフト表は 2026-11〜2027-03 が「有給」
  const cases = [
    ['2026-12-05', '2027-11-16', '2026-11-16'], ['2027-01-05', '2027-11-16', null], // 前の月 / 2 か月前
    ['2026-12-05', '2028-03-16', '2027-03-16'], ['2026-11-05', '2028-03-16', null], // 3 か月先 / 4 か月先
    ['2027-01-05', '2026-01-16', '2027-01-16'], // 1 年前の日付になっている
    ['', '2027-12-16', null], // 登録した日が分からない
  ];
  for (const [approved, date, fixed] of cases) {
    const shop = shiftShop(0);
    addLeave(shop, date, '承認', approved, 'シフト表から登録');
    for (const ym of ['2026-11', '2026-12', '2027-01', '2027-02', '2027-03']) shop.shift(ym, { [NAME]: { 16: '有給' } });
    overview(shop);
    assert.equal(leaves(shop)[0][0], fixed ?? date, `${approved} に登録した ${date}`);
  }
  for (const [status, fixed] of [['承認', '2027-12-24'], ['却下', '2026-12-24']]) {
    const shop = shiftShop(0);
    addLeave(shop, '2027-12-24', '承認', '2026-12-05', 'シフト表から登録');
    addLeave(shop, '2026-12-24', status, '', '');
    shop.shift('2026-12', { [NAME]: { 24: '有給' } });
    overview(shop);
    assert.equal(leaves(shop)[0][0], fixed, status);
  }
});

test('希望休の画面からの有給: 対象の月の外の日・日付ではないものは断り、何も書かない', () => {
  const shop = shiftShop(5);
  const submit = paidLeaveDates => shop.staff('shift-requests/submit', { staffId: ICHIRO, targetYearMonth: '2027-03', offDays: [], remarks: '', paidLeaveDates });
  for (const wrong of ['2027-02-28', '2027-04-01', '2026-03-10', 'あした', '']) {
    assert.match(submit(['2027-03-10', wrong]).error ?? '', /対象の月にない日付が入っています/, wrong);
  }
  assert.deepEqual(leaves(shop), []);
  assert.equal(submit(['2027-03-01', '2027-03-31']).success, true);
  assert.deepEqual(leaves(shop).map(r => r.slice(0, 2)), [['2027-03-01', '審査待ち'], ['2027-03-31', '審査待ち']]);
});

test('希望休の画面から有給を 2 日取り下げると、残した日だけが残る', () => {
  const shop = shiftShop(5);
  const submit = paidLeaveDates => shop.staff('shift-requests/submit', { staffId: ICHIRO, targetYearMonth: '2027-03', offDays: [], remarks: '', paidLeaveDates });
  assert.equal(submit(['2027-03-10', '2027-03-11', '2027-03-12', '2027-03-15']).success, true);
  assert.equal(submit(['2027-03-12']).success, true);
  assert.deepEqual(leaves(shop).map(r => r.slice(0, 2)), [['2027-03-12', '審査待ち']]);
});

test('有給の自動の処理: ほかの処理が動いている間は何もせず、済んだら放す。失敗したら、付与は次に、シフト表の反映は 10 分後にやり直す', () => {
  const shop = createShop({ now: '2026-12-10 12:00' });
  shop.setStaff(ICHIRO, { hire_date: '2026-01-14', paid_leave_balance: 0 });
  shop.shift('2026-12', { [NAME]: { 21: '有給' } });
  const state = () => [shop.gas.rows('スタッフマスター')[0]['有給残日数'], leaves(shop).length];
  const run = () => { shop.gas.call('ensurePaidLeaveGrantsCurrent_'); shop.gas.call('ensureShiftPaidLeaveSynced_'); };
  // 自動の処理どうし（script）だけでなく、画面からの保存（user）が動いている間も、何もしない
  for (const busy of [true, 'user', 'script']) {
    shop.gas.host.lockBusy = busy;
    run();
    assert.deepEqual(state(), [0, 0], String(busy));
  }
  shop.gas.host.lockBusy = false;

  // 書き込みに失敗している間
  shop.gas.evaluate(`var __append = appendRows_; appendRows_ = function () { throw new Error('書けません'); };`);
  run();
  assert.deepEqual(state(), [0, 0]);
  shop.gas.evaluate('appendRows_ = __append');
  run(); // 付与はすぐにやり直す
  assert.deepEqual(state(), [10, 0]);
  shop.now('2026-12-10 12:11');
  run();
  assert.deepEqual(state(), [9, 1]);
});

// 希望休（同じ画面から出す有給も）の提出と審査のテスト。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createShop, ICHIRO, HANAKO } from './shop.mjs';

const requestShop = now => {
  const shop = createShop({ now });
  shop.setStaff(ICHIRO, { hire_date: '2026-09-01', paid_leave_balance: 3 });
  shop.addStaff({ staff_id: HANAKO, name: '見本 花子', email: 'hanako@example.com', hire_date: '2026-09-01', paid_leave_balance: 5 });
  const ymd = d => (typeof d === 'number' ? `2027-02-${String(d).padStart(2, '0')}` : d);
  return Object.assign(shop, {
    /** 2027 年 2 月分の希望休（と有給）を出す。日にちだけで書く。 */
    send: (off, paid, more = {}) => shop.staff('shift-requests/submit', {
      staffId: ICHIRO, targetYearMonth: '2027-02', offDays: off.map(d => ({ date: ymd(d), status: 'pending' })), remarks: '備考',
      ...(paid && { paidLeaveDates: paid.map(ymd) }), ...more,
    }),
    review: (date, status, more = {}) => shop.admin('shift-requests/review-day', { staffId: ICHIRO, targetYearMonth: '2027-02', date: ymd(date), status, reviewedBy: '管理 花', ...more }),
    /** その人の希望休: [日, 状態, 却下の理由] */
    offDays: (staffId = ICHIRO) => (shop.staff('shift-requests/list', undefined, { staffId, targetYearMonth: '2027-02' }).data[0]?.offDays ?? [])
      .map(d => [Number(d.date.slice(8)), d.status, d.rejectionReason ?? '']),
    leaves: (staffId = ICHIRO) => shop.admin('paid-leave/all').data.filter(r => r.staffId === staffId).map(r => [r.leaveDate, r.status]).sort(),
  });
};

test('希望休: 提出は 2 か月前の 7 日まで。おかしな内容は受け付けず、何も書かない', () => {
  const shop = requestShop('2026-12-07 23:59');
  const send = (more, days = [1]) => shop.send(days, undefined, more);
  assert.match(send({ targetYearMonth: '2027-01' }).error, /期限を過ぎています（期限: 2026-11-07）/);
  assert.match(send({ targetYearMonth: '2027-13' }).error, /月番号/);
  assert.match(send({ targetYearMonth: '2027年2月' }).error, /形式/);
  assert.match(send({ staffId: 'S999999' }).error, /スタッフが見つかりません/);
  assert.match(send({ offDays: undefined }).error, /必須/);
  assert.match(send({}, Array.from({ length: 32 }, (_, i) => i + 1)).error, /最大 31 日/);
  assert.deepEqual(shop.offDays(), []);
  assert.equal(send({}).success, true);
  assert.deepEqual(shop.offDays(), [[1, 'pending', '']]);
  shop.now('2026-12-08 00:01');
  assert.match(send({}, [1, 2]).error, /期限を過ぎています（期限: 2026-12-07）/);
  assert.equal(send({ targetYearMonth: '2027-03', offDays: [{ date: '2027-03-01', status: 'pending' }] }).success, true);
  assert.deepEqual(shop.offDays(), [[1, 'pending', '']]);
});

test('希望休: 出し直すと、外した審査待ちの日は消え、承認済みは残り、却下された日は審査待ちに戻る。ほかの人・ほかの月は変わらない', () => {
  const shop = requestShop('2026-12-01 12:00');
  assert.equal(shop.send([5, 6, 7, 8, 20]).success, true);
  assert.equal(shop.send([5, 6, 8], undefined, { staffId: HANAKO }).success, true);
  assert.equal(shop.send([], undefined, { targetYearMonth: '2027-03', offDays: [{ date: '2027-03-08', status: 'pending' }] }).success, true);
  assert.equal(shop.review(5, 'approved').success, true);
  assert.match(shop.review(6, 'rejected').error, /却下理由は必須/);
  assert.equal(shop.review(6, 'rejected', { rejectionReason: '人が足りない' }).success, true);
  assert.equal(shop.review(7, 'rejected', { rejectionReason: '行事' }).success, true);
  assert.match(shop.review(9, 'approved').error, /対象日が見つかりません/);
  assert.match(shop.review(8, 'pending').error, /不正/);
  assert.deepEqual(shop.offDays(), [[5, 'approved', ''], [6, 'rejected', '人が足りない'], [7, 'rejected', '行事'], [8, 'pending', ''], [20, 'pending', '']]);

  for (const days of [[5, 9, 6], [9, 6]]) { // 承認済みの 5 日は、入れても外しても承認済みのまま
    assert.equal(shop.send(days).success, true);
    assert.deepEqual(shop.offDays(), [[5, 'approved', ''], [6, 'pending', ''], [7, 'rejected', '行事'], [9, 'pending', '']]);
  }
  // 同じ日に 2 人が出していても、審査した人の分だけが変わる
  assert.equal(shop.review(6, 'approved', { staffId: HANAKO }).success, true);
  assert.deepEqual(shop.offDays(), [[5, 'approved', ''], [6, 'pending', ''], [7, 'rejected', '行事'], [9, 'pending', '']]);
  assert.deepEqual(shop.offDays(HANAKO), [[5, 'pending', ''], [6, 'approved', ''], [8, 'pending', '']]);
  const all = shop.admin('shift-requests/list').data;
  assert.deepEqual(all.map(r => [r.staffId, r.staffName, r.targetYearMonth, r.offDays.length, r.remarks]), [
    [ICHIRO, '試験 一郎', '2027-02', 4, '備考'], [HANAKO, '見本 花子', '2027-02', 3, '備考'], [ICHIRO, '試験 一郎', '2027-03', 1, '備考'],
  ]);
});

test('希望休と有給をまとめて出す: 残日数を超える分は何も書かずに断る。外した有給は取り下げ、承認済みは残す', () => {
  const shop = requestShop('2026-12-01 12:00');
  shop.paidLeave(ICHIRO, '2027-01-20', 'pending'); // ほかの月の承認待ち
  for (const day of ['2027-01-21', '2027-01-22']) shop.paidLeave(ICHIRO, day); // 承認済み（残日数からは引いてある）
  shop.paidLeave(ICHIRO, '2027-02-10');
  shop.paidLeave(HANAKO, '2027-02-03', 'pending'); // ほかの人
  const others = [['2027-01-20', 'pending'], ['2027-01-21', 'approved'], ['2027-01-22', 'approved'], ['2027-02-10', 'approved']];
  const paid = (...days) => [...others, ...days.map(d => [d, 'pending'])].sort();

  // 残 3 日 − ほかの月の 1 日 = 2 日まで
  assert.match(shop.send([1], [3, 4, 5, 10]).error, /有給の日数が足りない/);
  assert.match(shop.send([1], [3, '2027-03-01']).error, /対象の月にない日付/);
  assert.deepEqual([shop.offDays(), shop.leaves()], [[], paid()]);
  assert.equal(shop.send([1, 2], [3, 10]).success, true);
  assert.equal(shop.send([1, 2], [3, 4, 10]).success, true); // 1 日増やす
  assert.deepEqual([shop.offDays(), shop.leaves()], [[[1, 'pending', ''], [2, 'pending', '']], paid('2027-02-03', '2027-02-04')]);

  // 出し直し: 3 日の有給を外し、2 日は希望休から有給へ変える
  assert.equal(shop.send([1, 2], [2, 4, 10]).success, true);
  assert.deepEqual([shop.offDays(), shop.leaves()], [[[1, 'pending', '']], paid('2027-02-02', '2027-02-04')]);
  // 残日数が減った後でも、減らす・そのままの出し直しはできる。増やすことはできない
  shop.setStaff(ICHIRO, { paid_leave_balance: 0 });
  assert.match(shop.send([1], [2, 4, 5, 10]).error, /有給の日数が足りない/);
  assert.equal(shop.send([1], [2, 4, 10]).success, true);
  assert.equal(shop.send([1], [4]).success, true);
  assert.deepEqual(shop.leaves(), paid('2027-02-04'));
  // 有給を送らない古い画面からの提出では、有給に触れない
  assert.equal(shop.send([1]).success, true);
  assert.deepEqual([shop.leaves(), shop.leaves(HANAKO)], [paid('2027-02-04'), [['2027-02-03', 'pending']]]);
  // 承認済みの希望休の日は、有給にできない
  assert.equal(shop.review(1, 'approved').success, true);
  assert.match(shop.send([], [1]).error, /承認済みの希望休の日は有給にできません: 2027-02-01/);
  assert.deepEqual(shop.leaves(), paid('2027-02-04'));
  // その日の有給が前から承認待ちなら（マイページから申請したときなど）、ほかの日を出せるように、そのまま残す
  shop.paidLeave(ICHIRO, '2027-02-01', 'pending');
  assert.equal(shop.send([2], [1, 4]).success, true);
  assert.deepEqual([shop.offDays(), shop.leaves()], [[[1, 'approved', ''], [2, 'pending', '']], paid('2027-02-01', '2027-02-04')]);
});

test('希望休の提出も、ほかの操作と重なったら保存しないで知らせる', () => {
  const shop = requestShop('2026-12-01 12:00');
  shop.gas.host.lockBusy = true;
  const res = shop.send([1], [2]);
  shop.gas.host.lockBusy = false;
  assert.equal(res.success, false);
  assert.deepEqual([shop.offDays(), shop.leaves()], [[], []]);
});

// ---- 開いたままの画面・ほかの人の操作・おかしな値 ----

/** 2027 年 2 月の希望休を送る（12/7 まで送れる）。 */
const request = (shop, days, more = {}) => shop.staff('shift-requests/submit', {
  staffId: ICHIRO, targetYearMonth: '2027-02', offDays: days.map(d => ({ date: `2027-02-${d}`, status: 'pending' })), remarks: '', ...more,
});
/** 希望休の 1 日を審査する。 */
const review = (shop, day, status, more = {}) => shop.admin('shift-requests/review-day', {
  staffId: ICHIRO, targetYearMonth: '2027-02', date: `2027-02-${day}`, status, rejectionReason: '人数が足りません', reviewedBy: '管理 花', ...more,
});
const requested = shop => shop.gas.rows('希望休申請').filter(r => r['日付']).map(r => [r['日付'].slice(8, 10), r['ステータス'], r['備考']]);
const leaves = shop => shop.gas.rows('有給休暇').filter(r => r['スタッフID']).map(r => [r['取得希望日'].slice(5, 10), r['ステータス']]);
/** 希望休の画面を開いたときに、承認待ちだった日（画面と同じ作り方）。 */
const seenPending = shop => {
  const isPending = x => (x.status || 'pending') === 'pending';
  const [found] = shop.staff('shift-requests/list', undefined, { staffId: ICHIRO, targetYearMonth: '2027-02' }).data;
  const { history: all } = shop.staff('paid-leave/balance', undefined, { staffId: ICHIRO }).data;
  return {
    offDays: (found?.offDays ?? []).filter(isPending).map(d => d.date),
    paidLeave: all.filter(isPending).map(l => l.leaveDate).filter(d => d.startsWith('2027-02')),
  };
};

test('希望休: 画面を開いた後に別の端末から出した希望を、古い画面の内容で取り下げない', () => {
  const shop = createShop({ now: '2026-12-05 12:00' });
  const opened = seenPending(shop);
  assert.equal(request(shop, ['01', '02'], { paidLeaveDates: ['2027-02-10'], seenPending: opened }).success, true);
  const before = [requested(shop), leaves(shop)];
  const stale = more => request(shop, ['03'], { paidLeaveDates: [], seenPending: { ...seenPending(shop), ...more } });
  for (const more of [opened, { offDays: ['2027-02-01'] }, { offDays: ['2027-02-01', '2027-02-02', '2027-02-03'] }, { paidLeave: [] }]) {
    assert.match(stale(more).error, /この月の希望は、画面を開いた後に変わっています。画面を読み込み直してから、もう一度送信してください/);
  }
  assert.deepEqual([requested(shop), leaves(shop)], before);

  assert.equal(stale({}).success, true); // 読み込み直した画面からは、入れ替えも取り下げもできる
  assert.deepEqual([requested(shop), leaves(shop)], [[['03', '審査待ち', '']], []]);
  assert.equal(request(shop, ['04', '05']).success, true); // 状態を送らない古い画面では、今までどおり
  assert.deepEqual(requested(shop).map(r => r[0]), ['04', '05']);
  // 審査の済んだ日は、比べる「承認待ち」に入れない
  assert.equal(review(shop, '04', 'approved').success, true);
  assert.equal(review(shop, '05', 'rejected').success, true);
  assert.equal(request(shop, ['06'], { paidLeaveDates: [], seenPending: seenPending(shop) }).success, true);
  assert.deepEqual(requested(shop).map(r => r.slice(0, 2)), [['04', '承認'], ['05', '却下'], ['06', '審査待ち']]);
});

test('希望休: 有給を読み込めなかった画面や、同じ日の二重の申請・状態が空の行があっても、送信できる', () => {
  const shop = createShop({ now: '2026-12-05 12:00' });
  assert.equal(request(shop, ['01'], { paidLeaveDates: ['2027-02-10', '2027-02-11'] }).success, true);
  const { offDays } = seenPending(shop);
  assert.equal(request(shop, ['01', '10'], { seenPending: { offDays } }).success, true); // 10 日は、希望休と有給の両方になる
  shop.setCell('希望休申請', 1, 'ステータス', '');
  shop.setCell('有給休暇', 2, 'ステータス', '');
  const seen = seenPending(shop);
  assert.deepEqual(seen, { offDays: ['2027-02-01', '2027-02-10'], paidLeave: ['2027-02-10', '2027-02-11'] });
  assert.equal(request(shop, ['01'], { paidLeaveDates: ['2027-02-10'], seenPending: seen }).success, true);
  assert.deepEqual([requested(shop).map(r => r[0]), leaves(shop).map(l => l[0])], [['01'], ['02-10']]);
});

test('希望休: 備考と却下の理由は、入力した文字のまま残る', () => {
  const shop = createShop({ now: '2026-12-05 12:00' });
  assert.equal(request(shop, ['01', '02', '03'], { remarks: '1/2' }).success, true);
  assert.deepEqual(requested(shop).map(r => r[2]), ['1/2', '1/2', '1/2']);
  assert.match(shop.gas.mails[0].body, /備考: 1\/2\n/); // 管理者へのメールも同じ
  assert.equal(review(shop, '01', 'approved').success, true);
  assert.equal(review(shop, '02', 'rejected', { rejectionReason: '3/5' }).success, true);
  assert.equal(shop.gas.rows('希望休申請')[1]['却下理由'], '3/5');
  // 承認済み・却下から出し直し・承認待ち・新しい日の 4 とおり
  assert.equal(request(shop, ['02', '03', '04'], { remarks: '0120' }).success, true);
  assert.deepEqual(requested(shop), [
    ['01', '承認', '0120'], ['02', '審査待ち', '0120'], ['03', '審査待ち', '0120'], ['04', '審査待ち', '0120'],
  ]);
});

test('希望休: 備考を書いておける日がなくなるときは、黙って消さずに断る（希望休を全部有給に切り替えたときなど）', () => {
  const shop = createShop({ now: '2026-12-05 12:00' });
  const remarks = '10日は午前だけなら出られます';
  const refused = (days, more) => {
    const before = [requested(shop), leaves(shop)];
    assert.match(request(shop, days, more).error, /^希望休の日がないと、備考は残りません。希望休の日を選ぶか、備考を消してから送信してください/);
    assert.deepEqual([requested(shop), leaves(shop)], before);
  };
  const paidLeaveDates = ['2027-02-10'];
  refused([], { remarks, paidLeaveDates });
  assert.equal(request(shop, ['10'], { remarks }).success, true);
  refused([], { remarks, paidLeaveDates }); // 前に送った備考が、入力欄に残ったまま
  refused(['10'], { remarks, paidLeaveDates }); // 同じ日は有給を優先するので、希望休の日はなくなる
  refused([], { remarks });
  assert.equal(request(shop, ['11'], { remarks, paidLeaveDates }).success, true);
  assert.deepEqual([requested(shop), leaves(shop)], [[['11', '審査待ち', remarks]], [['02-10', '審査待ち']]]);

  // 却下された日の行に残っている備考と同じなら送れる。書き換えた備考は残らないので断る
  assert.equal(review(shop, '11', 'rejected').success, true);
  assert.equal(request(shop, [], { remarks, paidLeaveDates: [] }).success, true);
  refused([], { remarks: remarks + '。', paidLeaveDates });
  assert.equal(request(shop, [], { remarks: ' ', paidLeaveDates }).success, true);
  assert.deepEqual([requested(shop), leaves(shop)], [[['11', '却下', remarks]], [['02-10', '審査待ち']]]);

  // 承認済みの日があれば、その行に残る
  assert.equal(request(shop, ['12'], { paidLeaveDates }).success, true);
  assert.equal(review(shop, '12', 'approved').success, true);
  assert.equal(request(shop, ['12'], { remarks: '12日は家の用事', paidLeaveDates }).success, true);
  assert.deepEqual(requested(shop), [['11', '却下', remarks], ['12', '承認', '12日は家の用事']]);
});

test('希望休: 却下された日が残っていても、最後に出した備考を出す（備考を消したら、空のまま）', () => {
  const shop = createShop({ now: '2026-12-05 12:00' });
  const remarks = () => shop.staff('shift-requests/list', undefined, { staffId: ICHIRO }).data.map(r => r.remarks).join();
  assert.equal(request(shop, ['10'], { remarks: '家の用事' }).success, true);
  assert.equal(review(shop, '10', 'rejected', { rejectionReason: '人が足りない' }).success, true);
  assert.equal(remarks(), '家の用事'); // 却下された日しかなければ、そのときの備考
  assert.equal(request(shop, ['17'], { remarks: '歯医者（午後）' }).success, true);
  assert.equal(remarks(), '歯医者（午後）');
  assert.equal(request(shop, ['17'], { remarks: '' }).success, true);
  assert.equal(remarks(), '');

  // ほかの人・ほかの月の希望休があっても、却下された日しかない人には、そのときの備考を出す
  const other = requestShop('2026-12-05 12:00');
  assert.equal(other.send([10], undefined, { staffId: HANAKO, remarks: '家の用事' }).success, true);
  assert.equal(other.review(10, 'rejected', { staffId: HANAKO, rejectionReason: '人が足りない' }).success, true);
  const march = { staffId: HANAKO, targetYearMonth: '2027-03', offDays: [{ date: '2027-03-10', status: 'pending' }], remarks: '' };
  assert.equal(other.send([], undefined, march).success, true);
  assert.equal(other.send([11], undefined, { remarks: '歯医者（午後）' }).success, true);
  const list = other.admin('shift-requests/list').data.map(r => [r.staffId, r.targetYearMonth, r.remarks]);
  assert.deepEqual(list.sort(), [[ICHIRO, '2027-02', '歯医者（午後）'], [HANAKO, '2027-02', '家の用事'], [HANAKO, '2027-03', '']]);
});

test('希望休: 管理者がシートに「取消」と書いた日は、却下と同じに扱う（記録は残し、もう一度出したら承認待ちに戻す）', () => {
  const shop = createShop({ now: '2026-12-05 12:00' });
  const remarks = () => shop.staff('shift-requests/list', undefined, { staffId: ICHIRO }).data[0].remarks;
  assert.equal(request(shop, ['01', '02'], { remarks: '家の用事' }).success, true);
  shop.setCell('希望休申請', 1, 'ステータス', '取消');
  assert.equal(shop.admin('dashboard/summary').data.counts.pendingShiftRequests, 1); // 2 日の分
  assert.equal(request(shop, ['02'], { remarks: '歯医者' }).success, true);
  assert.deepEqual([requested(shop), remarks()], [[['01', '取消', '家の用事'], ['02', '審査待ち', '歯医者']], '歯医者']);
  assert.equal(shop.admin('paid-leave/register', { staffId: ICHIRO, leaveDate: '2027-02-01' }).data.removedOffDays, 0);
  assert.equal(requested(shop)[0][1], '取消');

  assert.equal(request(shop, ['01', '02'], { remarks: '歯医者' }).success, true);
  assert.deepEqual(requested(shop), [['01', '審査待ち', '歯医者'], ['02', '審査待ち', '歯医者']]);
});

test('希望休: 却下された日を出し直すと、前の審査の記録（理由・日時・審査した人）は消える。ほかの行の記録は変わらない', () => {
  const shop = createShop({ now: '2026-12-05 12:00' });
  assert.equal(request(shop, ['01', '02', '03']).success, true);
  assert.equal(review(shop, '01', 'approved').success, true);
  assert.equal(review(shop, '02', 'rejected', { rejectionReason: '人が足りない' }).success, true);
  assert.equal(review(shop, '03', 'rejected', { rejectionReason: '行事' }).success, true);
  const [first, , third] = shop.gas.rows('希望休申請');
  assert.ok(first['審査日時'] && first['審査者']);
  shop.now('2026-12-06 09:00');
  assert.equal(request(shop, ['01', '02', '04'], { remarks: '家の用事' }).success, true);
  const rows = shop.gas.rows('希望休申請');
  assert.deepEqual(rows[0], { ...first, '備考': '家の用事' });
  assert.deepEqual(rows[1], { ...rows[3], 'ID': rows[1]['ID'], '日付': '2027-02-02 00:00' }); // 新しく出した日と同じ中身になる
  assert.equal(rows[1]['提出日時'], '2026-12-06T00:00:00.000Z');
  assert.deepEqual(rows[2], third);
  assert.equal(rows.length, 4);
});

test('希望休: 書き込みに失敗したら、送信できたとは返さない', () => {
  for (const [name, days] of [['setValues', ['01']], ['deleteRow', ['02']]]) {
    const shop = createShop({ now: '2026-12-05 12:00' });
    assert.equal(request(shop, ['01']).success, true);
    shop.gas.evaluate(name === 'setValues'
      ? "setRowValuesByColumnNames_ = function () { throw new Error('サーバーが混み合っています'); }"
      : "getOrCreateSheet(SHEETS.SHIFT_REQUESTS).deleteRow = function () { throw new Error('サーバーが混み合っています'); }");
    assert.equal(request(shop, days).success, false, name);
  }
});

test('希望休: 対象の月にない日・実在しない日が入っていたら、何も書かずに断る', () => {
  const shop = createShop({ now: '2026-12-05 12:00' });
  for (const date of ['2027-02-29', '2027-03-01', '2027/02/05', '2027-2-5', '', null]) {
    const wrong = /対象の月にない日付が入っています/;
    assert.match(request(shop, ['01'], { offDays: [{ date: '2027-02-01', status: 'pending' }, { date, status: 'pending' }] }).error, wrong);
    assert.match(request(shop, ['01'], { paidLeaveDates: ['2027-02-10', date] }).error, wrong);
  }
  assert.deepEqual([requested(shop), leaves(shop)], [[], []]);
});

test('希望休の審査: 状態が変わっていた・取り下げられた・ほかの処理と重なったときは、書かずに知らせる', () => {
  const shop = createShop({ now: '2026-12-05 12:00' });
  request(shop, ['01', '02']);
  assert.equal(review(shop, '01', 'approved', { seenStatus: 'pending' }).success, true);
  assert.match(review(shop, '01', 'rejected', { seenStatus: 'pending' }).error, /「承認」に変わっています/);
  assert.equal(review(shop, '01', 'rejected', { seenStatus: 'approved' }).success, true);
  request(shop, []); // 本人が 2 日を取り下げた
  assert.match(review(shop, '02', 'approved', { seenStatus: 'pending' }).error, /スタッフが取り下げた可能性があります/);
  shop.gas.mails.length = 0;
  shop.gas.host.lockBusy = true;
  assert.match(review(shop, '01', 'approved').error, /ほかの操作と重なりました/);
  assert.deepEqual([requested(shop).map(r => r.slice(0, 2)), shop.gas.mails], [[['01', '却下']], []]);
});

test('希望休の審査: 同じ日が 2 行あれば、まだ審査していない行から審査する。状態が空の行も審査待ちとして扱う', () => {
  const shop = createShop({ now: '2026-12-05 12:00' });
  request(shop, ['03']);
  shop.gas.appendRow('希望休申請', ['SR2', ICHIRO, '試験 一郎', '2027-02', '2027-02-03', '', '', '', '', '2026-12-01T00:00:00.000Z', '']);
  const waiting = () => shop.admin('dashboard/summary').data.counts.pendingShiftRequests;
  assert.equal(waiting(), 1);
  assert.equal(review(shop, '03', 'approved', { seenStatus: 'pending' }).success, true);
  assert.equal(waiting(), 1);
  assert.equal(review(shop, '03', 'approved', { seenStatus: 'pending' }).success, true);
  assert.equal(waiting(), 0);
  assert.deepEqual(requested(shop).map(r => r.slice(0, 2)), [['03', '承認'], ['03', '承認']]);
  assert.match(review(shop, '03', 'rejected', { seenStatus: 'pending' }).error, /「承認」に変わっています/);
});

test('希望休: ほかの人の希望が承認待ちでも送信できる。管理者へのメールには、本人の承認待ちの日数だけを書く', () => {
  const shop = requestShop('2026-12-05 12:00');
  const seenPending = { offDays: [], paidLeave: [] }; // 画面を開いたときは、どちらの人も希望を出していない
  assert.equal(shop.send([5, 6, 9], [8], { staffId: HANAKO, seenPending }).success, true);
  assert.equal(shop.send([3, 10], [4], { seenPending }).success, true);
  assert.deepEqual(shop.gas.mails.map(m => m.body.match(/未承認の(希望休|有給): \d+日/g)),
    [['未承認の希望休: 3日', '未承認の有給: 1日'], ['未承認の希望休: 2日', '未承認の有給: 1日']]);
});

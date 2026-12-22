// 有給の自動の付与・時効と残日数を、決まりだけから数える別の計算（このファイルの expected）と突き合わせるテスト。
// 登録と取り消しを、でたらめな日・順番で何年分も続けて、付与・失効の記録と残日数がいつも一致することを確かめる。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createShop, ICHIRO } from './shop.mjs';

const DAYS = [10, 11, 12, 14, 16, 18, ...Array(15).fill(20)]; // 入社 6 か月、1 年 6 か月、… の付与日数
const text = date => date.toISOString().slice(0, 10);
const addDays = (day, n) => text(new Date(Date.parse(day) + n * 86400000));
/** n か月後の同じ日。その月に同じ日がなければ、次の月の 1 日。 */
function addMonths(day, n) {
  const [y, m, d] = day.split('-').map(Number);
  const isShort = d > new Date(Date.UTC(y, m + n, 0)).getUTCDate();
  return text(new Date(isShort ? Date.UTC(y, m + n, 1) : Date.UTC(y, m - 1 + n, d)));
}

/** 入社日と有給の日だけから、today の時点の付与・失効・残日数を数える（使った日は、その日に使える古い付与分から引く）。 */
function expected(hired, leaves, today) {
  const grants = DAYS.map((days, i) => {
    const from = addMonths(hired, 6 + 12 * i);
    return { from, until: addMonths(from, 24), days, left: days, label: (i ? `${i}年` : '') + '6ヶ月' };
  }).filter(g => g.from <= today);
  let over = 0; // どの付与分からも引けなかった日
  for (const day of [...leaves].sort()) {
    const grant = grants.find(g => g.left > 0 && g.from <= day && day < g.until);
    if (grant) grant.left -= 1;
    else over += 1;
  }
  return {
    over,
    balance: grants.filter(g => today < g.until).reduce((sum, g) => sum + g.left, 0) - over,
    grants: grants.map(g => [g.from, g.days, g.label, addDays(g.until, -1)]),
    lapses: grants.filter(g => g.until <= today).map(g => [g.until, g.left ? -g.left : 0]),
  };
}

/** 記録されている付与・失効と残日数。 */
function recorded(shop) {
  const rows = shop.gas.rows('有給付与履歴').map(r => ({ ...r, day: r['対象日'].slice(0, 10) })).sort((a, b) => (a.day < b.day ? -1 : 1));
  return {
    balance: shop.gas.rows('スタッフマスター')[0]['有給残日数'],
    grants: rows.filter(r => r['区分'] === '付与').map(r => [r.day, r['日数'], r['勤続期間'], r['有効期限'].slice(0, 10)]),
    lapses: rows.filter(r => r['区分'] === '失効').map(r => [r.day, r['日数']]),
  };
}

/** hired に入社し、start にこのアプリへ登録した人について、years 年の間、有給の登録と取り消しをくり返す。 */
function run(shop, hired, start, years, seed) {
  let state = seed;
  const random = n => { state = (state * 1103515245 + 12345) % 2 ** 31; return Math.floor(state / 65536) % n; };
  const leaves = [];
  // 付与日と時効の日は、前の日・その日を必ず通る。それ以外は、間をあけて開く
  const keyDays = DAYS.flatMap((_, i) => [addDays(addMonths(hired, 6 + 12 * i), -1), addMonths(hired, 6 + 12 * i)]);
  let today = start;
  let corrected = 0;
  while (today < addMonths(start, 12 * years)) {
    shop.now(today + ' 12:00');
    shop.gas.call('ensurePaidLeaveGrantsCurrent_');
    if (random(4) === 0 && leaves.length) {
      const [day] = leaves.splice(random(leaves.length), 1);
      const { id } = shop.gas.call('handleGetAllPaidLeave').data.find(r => r.leaveDate === day && r.status === 'approved');
      assert.equal(shop.gas.call('handleUpdatePaidLeaveStatus', { requestId: id, status: 'rejected' }).success, true);
    } else {
      const day = addDays(today, random(560) - 440); // 1 年 2 か月前から 4 か月先まで
      const next = expected(hired, [...leaves, day], today);
      const now = expected(hired, leaves, today);
      // 決まりのとおりなら取れる日だけを登録する（残りがない・まだ付与されていない日は、別のテストで確かめている）
      if (day >= hired && !leaves.includes(day) && next.over === 0 && next.balance >= 0) {
        const res = shop.gas.call('handleRegisterPaidLeaveByAdmin', { staffId: ICHIRO, leaveDate: day });
        assert.deepEqual([res.error, res.data?.balance], [undefined, next.balance], `${today} に ${day} を登録`);
        leaves.push(day);
        if (next.balance === now.balance) corrected += 1; // 残日数ではなく、消えた日数が変わる日
      }
    }
    const want = expected(hired, leaves, today);
    const got = recorded(shop);
    assert.equal(want.over, 0);
    assert.equal(got.balance, want.balance, `${today} の残日数`);
    assert.deepEqual(got.lapses, want.lapses, `${today} の失効`);
    assert.deepEqual(got.grants, want.grants, `${today} の付与`);
    const step = addDays(today, 1 + random(45));
    today = keyDays.find(d => d > today && d < step) ?? step;
  }
  return corrected;
}

test('有給: 入社日から何年分も登録と取り消しをくり返しても、付与・失効・残日数が、決まりだけから数えた結果と同じ', () => {
  let corrected = 0;
  // 同じ日のない月（8/31・10/30・2/29）に付与日が来る人も
  [['2019-04-01', 1], ['2020-08-31', 2], ['2021-10-30', 3], ['2024-02-29', 4]].forEach(([hired, seed]) => {
    const shop = createShop({ now: hired + ' 12:00' });
    shop.setStaff(ICHIRO, { hire_date: hired, paid_leave_balance: 0 });
    corrected += run(shop, hired, hired, 5, seed);
  });
  assert.ok(corrected > 5, `時効の後の登録が ${corrected} 回しかありません`);
});

test('有給: 入社の何年も後にアプリへ登録した人も、登録より前の日の有給を後から直しても、同じ結果になる', () => {
  [['2016-04-01', '2026-03-31', 5], ['2023-08-31', '2026-02-28', 6], ['2024-01-14', '2026-07-14', 7]].forEach(([hired, start, seed]) => {
    const shop = createShop({ now: start + ' 09:00' });
    shop.setStaff(ICHIRO, { hire_date: start, paid_leave_balance: 0 });
    const save = more => shop.admin('staff/update', { staffId: ICHIRO, hireDate: hired, ...more });
    const { balance } = save().leaveCheck;
    assert.equal(balance, expected(hired, [], start).balance);
    assert.equal(save({ leaveCheckedFor: hired, paidLeaveBalance: balance, paidLeaveBalanceBefore: 0 }).success, true);
    run(shop, hired, start, 4, seed);
  });
});

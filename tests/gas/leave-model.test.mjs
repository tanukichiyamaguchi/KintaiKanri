// 有給の自動の付与・時効と残日数を、決まりだけから数える別の計算（このファイルの expected）と突き合わせるテスト。
// 2 人分の登録・取り消し・残日数の手直しを、でたらめな日・順番で何年分も続けて、付与・失効の記録と残日数がいつも一致することを確かめる。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createShop, ICHIRO, HANAKO } from './shop.mjs';

const DAYS = [10, 11, 12, 14, 16, 18, ...Array(15).fill(20)]; // 入社 6 か月、1 年 6 か月、… の付与日数
const text = date => date.toISOString().slice(0, 10);
const addDays = (day, n) => text(new Date(Date.parse(day) + n * 86400000));
/** n か月後の同じ日。その月に同じ日がなければ、次の月の 1 日。 */
function addMonths(day, n) {
  const [y, m, d] = day.split('-').map(Number);
  const isShort = d > new Date(Date.UTC(y, m + n, 0)).getUTCDate();
  return text(new Date(isShort ? Date.UTC(y, m + n, 1) : Date.UTC(y, m - 1 + n, d)));
}

/**
 * 入社日・有給の日・手直しだけから、today の時点の付与・失効・残日数を数える。使った日は、その日に使える古い分から引く。
 * 手で足した分は、その日から使えて時効がない（同じ日の付与より先に使う）。手で減らした分は、その日に使ったものとする。
 */
function expected({ hired, leaves, fixes }, today) {
  const pools = [
    ...fixes.filter(f => f.days > 0).map(f => ({ from: f.date, until: '9999', left: f.days })),
    ...DAYS.map((days, i) => {
      const from = addMonths(hired, 6 + 12 * i);
      return { from, until: addMonths(from, 24), days, left: days, label: (i ? `${i}年` : '') + '6ヶ月' };
    }).filter(g => g.from <= today),
  ].sort((a, b) => (a.from === b.from ? 0 : a.from < b.from ? -1 : 1));
  const uses = [...leaves, ...fixes.flatMap(f => Array(Math.max(0, -f.days)).fill(f.date))].sort();
  let over = 0; // どの分からも引けなかった日
  for (const day of uses) {
    const pool = pools.find(g => g.left > 0 && g.from <= day && day < g.until);
    if (pool) pool.left -= 1;
    else over += 1;
  }
  const grants = pools.filter(g => g.days);
  return {
    over,
    balance: pools.filter(g => today < g.until).reduce((sum, g) => sum + g.left, 0) - over,
    grants: grants.map(g => [g.from, g.days, g.label, addDays(g.until, -1)]),
    lapses: grants.filter(g => g.until <= today).map(g => [g.until, g.left ? -g.left : 0]),
  };
}

const balanceOf = (shop, id) => shop.gas.rows('スタッフマスター').find(r => r['スタッフID'] === id)['有給残日数'];

/** 記録されている付与・失効と残日数が、expected と同じか。 */
function check(shop, person, today) {
  const rows = shop.gas.rows('有給付与履歴').filter(r => r['スタッフID'] === person.id)
    .map(r => ({ ...r, day: r['対象日'].slice(0, 10) })).sort((a, b) => (a.day < b.day ? -1 : 1));
  const { balance, grants, lapses } = expected(person, today);
  const when = `${today}（入社 ${person.hired}、手直し ${JSON.stringify(person.fixes)}）`;
  assert.equal(balanceOf(shop, person.id), balance, `${when} の残日数`);
  assert.deepEqual(rows.filter(r => r['区分'] === '失効').map(r => [r.day, r['日数']]), lapses, `${when} の失効`);
  assert.deepEqual(rows.filter(r => r['区分'] === '付与').map(r => [r.day, r['日数'], r['勤続期間'], r['有効期限'].slice(0, 10)]), grants, `${when} の付与`);
}

/** start から years 年の間、有給の登録・取り消し・手直しをくり返す。戻り値は、残日数ではなく「失効」の日数が変わった回数。 */
function run(shop, people, start, years, seed) {
  let state = seed;
  const random = n => { state = (state * 1103515245 + 12345) % 2 ** 31; return Math.floor(state / 65536) % n; };
  // 付与日と時効の日は、前の日・その日を必ず通る。それ以外は間をあけて開き、ときどき 1〜2 年だれも開かない
  const keyDays = people.flatMap(p => DAYS.flatMap((_, i) => [addDays(addMonths(p.hired, 6 + 12 * i), -1), addMonths(p.hired, 6 + 12 * i)])).sort();
  let today = start;
  let corrected = 0;
  while (today < addMonths(start, 12 * years)) {
    shop.now(today + ' 12:00');
    shop.gas.call('ensurePaidLeaveGrantsCurrent_');
    const person = people[random(people.length)];
    const { id, leaves, fixes } = person;
    const now = expected(person, today);
    // 決まりのとおりなら使える分がある変更だけを行う（残りがない・まだ付与されていない日は、別のテストで確かめている）
    const next = change => {
      const after = expected({ ...person, ...change }, today);
      return after.over === 0 && after.balance >= 0 ? after : null;
    };
    const kind = random(8);
    if (kind < 2 && leaves.length) {
      const day = leaves[random(leaves.length)];
      const rest = leaves.filter(d => d !== day);
      if (next({ leaves: rest })) {
        const { id: requestId } = shop.gas.call('handleGetAllPaidLeave').data.find(r => r.staffId === id && r.leaveDate === day && r.status === 'approved');
        assert.equal(shop.gas.call('handleUpdatePaidLeaveStatus', { requestId, status: 'rejected' }).success, true);
        person.leaves = rest;
      }
    } else if (kind === 2) {
      const fix = { date: today, days: [1, 2, 5, -1, -2][random(5)] };
      if (next({ fixes: [...fixes, fix] })?.balance === now.balance + fix.days) {
        const res = shop.admin('staff/update', { staffId: id, paidLeaveBalance: now.balance + fix.days, paidLeaveBalanceBefore: now.balance });
        assert.equal(res.success, true, res.error);
        fixes.push(fix);
      }
    } else {
      const day = addDays(today, random(1000) - 880); // 2 年 5 か月前から 4 か月先まで
      const after = day >= person.hired && !leaves.includes(day) && next({ leaves: [...leaves, day] });
      if (after) {
        const res = shop.gas.call('handleRegisterPaidLeaveByAdmin', { staffId: id, leaveDate: day });
        assert.deepEqual([res.error, res.data?.balance], [undefined, after.balance], `${today} に ${day} を登録`);
        leaves.push(day);
        if (after.balance === now.balance) corrected += 1;
      }
    }
    people.forEach(p => check(shop, p, today));
    const isLongGap = random(20) === 0;
    const step = addDays(today, isLongGap ? 300 + random(500) : 1 + random(45));
    today = (!isLongGap && keyDays.find(d => d > today && d < step)) || step;
  }
  return { corrected, today };
}

/** 入社日を直し、画面の案内のとおりに残日数を確かめて保存する。 */
function changeHireDate(shop, id, hired) {
  const save = more => shop.admin('staff/update', { staffId: id, hireDate: hired, ...more });
  const { balance } = save().leaveCheck;
  assert.equal(save({ leaveCheckedFor: hired, paidLeaveBalance: balance, paidLeaveBalanceBefore: balanceOf(shop, id) }).success, true);
}

test('有給: 入社日から何年分も登録・取り消し・手直しをくり返しても、付与・失効・残日数が、決まりだけから数えた結果と同じ', () => {
  let corrected = 0;
  // 同じ日のない月（8/31・10/30・2/29）に付与日が来る人も。2 人の記録は混ざらない
  [['2019-04-01', '2020-08-31', 1], ['2021-10-30', '2024-02-29', 2]].forEach(([first, second, seed]) => {
    const people = [ICHIRO, HANAKO].map((id, i) => ({ id, hired: [first, second][i], leaves: [], fixes: [] }));
    const shop = createShop({ now: first + ' 12:00' });
    shop.addStaff({ staff_id: HANAKO, name: '見本 花子', email: 'hanako@example.com', hire_date: second });
    shop.setStaff(ICHIRO, { hire_date: first, paid_leave_balance: 0 });
    const result = run(shop, people, first, 7, seed);
    corrected += result.corrected;

    // 入社日を直して数え直すと、直した日から勤めていたときの記録になる（手直しは数え直しに入らない）
    shop.now(result.today + ' 12:00');
    people.forEach(p => {
      Object.assign(p, { hired: addDays(p.hired, -20), fixes: [] });
      changeHireDate(shop, p.id, p.hired);
      check(shop, p, result.today);
    });
  });
  assert.ok(corrected > 20, `時効の後の登録が ${corrected} 回しかありません`);
});

test('有給: 入社の何年も後にアプリへ登録した人も、登録より前の日の有給を後から直しても、同じ結果になる', () => {
  [['2016-04-01', '2026-03-31', 5], ['2023-08-31', '2026-02-28', 6], ['2024-01-14', '2026-07-14', 7]].forEach(([hired, start, seed]) => {
    const shop = createShop({ now: start + ' 09:00' });
    shop.setStaff(ICHIRO, { hire_date: start, paid_leave_balance: 0 });
    const person = { id: ICHIRO, hired, leaves: [], fixes: [] };
    changeHireDate(shop, ICHIRO, hired);
    check(shop, person, start);
    run(shop, [person], start, 4, seed);
  });
});

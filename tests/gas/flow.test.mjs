// ログイン・申請・月次提出・スタッフ情報・シフト表のテスト。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createGas } from './harness.mjs';
import { createShop, normalNovember, weekdays, ICHIRO } from './shop.mjs';

const NAME = '試験 一郎';
const detail = (shop, staffId = ICHIRO) => shop.admin('staff/detail', {}, { staffId }).data;

// ---- ログイン ----

test('ログイン: パスワード違い・退職した人は入れない', () => {
  const shop = createShop();
  const auth = (email, password) => shop.gas.request('auth', { body: { email, password } });
  assert.equal(auth('Admin@Example.com ', 'admin-pass').isAdmin, true);
  assert.equal(auth('ichiro@example.com', 'staff-pass').staffInfo.staffId, ICHIRO);
  assert.equal(auth('ichiro@example.com', 'wrong').success, false);
  shop.setStaff(ICHIRO, { status: 'inactive', retire_date: '2026-11-30' });
  assert.match(auth('ichiro@example.com', 'staff-pass').error, /無効/);
});

test('管理者だけの操作は、管理者のログインがないと使えない', () => {
  const shop = createShop();
  const staffToken = shop.login('ichiro@example.com', 'staff-pass');
  const adminToken = shop.login();
  const actions = JSON.parse(shop.gas.evaluate('JSON.stringify(ADMIN_ACTIONS.concat(LIST_ACTIONS))'));
  assert.ok(actions.length >= 24);
  const altered = adminToken.replace('admin', 'admin%20');
  for (const action of actions) {
    for (const token of [undefined, staffToken, 'x', altered, staffToken.replace('staff', 'admin')]) {
      const res = shop.gas.request(action, { body: { token, staffId: ICHIRO } });
      assert.equal(res.loginRequired, true, `${action} が通ってしまう`);
    }
  }
  assert.equal(shop.gas.request('staff', {}).loginRequired, true);
  // 本人の分だけの一覧は、これまでどおり使える
  assert.equal(shop.staff('applications/list', undefined, { staffId: ICHIRO }).success, true);
  // 期限（管理者は 8 時間）
  assert.equal(shop.gas.request('staff', { body: { token: adminToken } }).success, true);
  shop.now('2026-12-10 20:01');
  assert.equal(shop.gas.request('staff', { body: { token: adminToken } }).loginRequired, true);
});

test('給与明細は、本人の確定した分だけを見られる', () => {
  const shop = createShop();
  shop.addStaff({ staff_id: 'S100009', name: '別人 次郎', email: 'jiro@example.com', hire_date: '2026-01-05' });
  normalNovember(shop);
  const slip = (email, body) => shop.gas.request('payroll/payslip', {
    body: { token: email && shop.login(email, 'staff-pass'), year: 2026, month: 11, ...body },
  });
  assert.equal(slip('ichiro@example.com').data.slip, null); // 確定前は見えない
  const { netPay } = shop.payroll('2026-11').slip;
  assert.equal(shop.finalize('2026-11').success, true);
  assert.equal(slip('ichiro@example.com').data.slip.netPay, netPay);
  assert.equal(slip('jiro@example.com').data.slip, null);
  assert.notEqual(slip('jiro@example.com', { staffId: ICHIRO }).data?.slip?.staffId, ICHIRO);
  assert.equal(slip('').loginRequired, true);
});

// ---- 勤怠申請 ----

const apply = (shop, type, more = {}) => shop.staff('applications/create', {
  staffId: ICHIRO, date: '2026-12-08', type, reason: '1/2 の件', details: {}, ...more,
});

test('申請: 二重に出せない。承認・却下・承認の取り消しができ、だれが行ったかが残る', () => {
  const shop = createShop();
  assert.equal(apply(shop, 'overtime').success, true);
  assert.match(apply(shop, 'overtime').error, /承認待ち/);
  assert.match(apply(shop, 'overtime', { type: 'unknown' }).error, /必須/);
  assert.match(apply(shop, 'absence', { staffId: 'S999999' }).error, /スタッフが見つかりません/);
  const [app] = shop.admin('applications/list').data;
  assert.deepEqual([app.staffName, app.reason, app.status], [NAME, '1/2 の件', 'pending']);

  assert.equal(shop.admin('applications/approve', { id: app.id }).success, true);
  assert.match(apply(shop, 'overtime').error, /すでに承認/);
  assert.match(shop.admin('applications/reject', { id: app.id, rejectionReason: ' ' }).error, /理由/);
  assert.equal(shop.admin('applications/reject', { id: app.id, rejectionReason: '時刻の間違い' }).success, true);
  const [after] = shop.admin('applications/list').data;
  assert.deepEqual([after.status, after.reviewedBy, after.rejectionReason], ['rejected', '管理 花', '時刻の間違い']);
  assert.equal(apply(shop, 'overtime').success, true); // 却下されたものは出し直せる
  assert.match(shop.admin('applications/approve', { id: '' }).error, /見つかりません/);
});

test('申請・勤怠・有給は、提出した月・給与を確定した月では変えられない', () => {
  const shop = createShop();
  shop.application(ICHIRO, '2026-11-04', 'overtime', 'approved');
  normalNovember(shop);
  assert.match(apply(shop, 'overtime', { date: '2026-11-05' }).error, /提出済み/);
  assert.equal(shop.finalize('2026-11').success, true);
  const [app] = shop.admin('applications/list').data;
  const denied = [
    shop.admin('applications/reject', { id: app.id, rejectionReason: '取り消し' }),
    shop.admin('attendance/bulk-save', {
      staffId: ICHIRO, year: 2026, month: 11, editorRole: 'admin', rows: [{ date: '2026-11-04', clockIn: '10:00', clockOut: '18:00' }],
    }),
    shop.admin('paid-leave/register', { staffId: ICHIRO, leaveDate: '2026-11-07' }),
    shop.admin('submissions/reject', { staffId: ICHIRO, yearMonth: '2026-11', rejectionReason: '直し' }),
  ];
  denied.forEach(res => assert.match(res.error, /確定/));
  assert.equal(shop.admin('payroll/reopen', { year: 2026, month: 11, staffId: ICHIRO }).success, true);
  assert.equal(shop.admin('submissions/reject', { staffId: ICHIRO, yearMonth: '2026-11', rejectionReason: '直し' }).success, true);
  assert.equal(shop.staff('submissions/status', undefined, { staffId: ICHIRO, yearMonth: '2026-11' }).data.status, 'rejected');
});

// ---- 月次提出 ----

const submit = (shop, yearMonth = '2026-11') => shop.staff('submissions/submit', { staffId: ICHIRO, yearMonth });

test('提出: そろっていない出勤簿は、日付を示して受け付けない', () => {
  const problem = ({ work = {}, shift = {}, before = () => {}, now } = {}) => {
    const shop = createShop({ now });
    shop.shift('2026-11', { [NAME]: { ...weekdays('2026-11', '10:00-19:00'), ...shift } });
    const days = { ...weekdays('2026-11', ['10:00', '19:00']), ...work };
    Object.keys(days).filter(d => !days[d]).forEach(d => delete days[d]);
    shop.work('2026-11', ICHIRO, days);
    before(shop);
    return submit(shop).error;
  };
  assert.equal(problem(), undefined);
  assert.match(problem({ work: { 4: null } }), /記録がありません。.*: 11\/4$/);
  assert.match(problem({ work: { 4: ['10:00', ''], 5: ['', '19:00'] } }), /時刻が入っていません: 11\/4、11\/5$/);
  assert.match(problem({ before: s => s.application(ICHIRO, '2026-11-04', 'overtime', 'pending') }), /審査待ちの申請/);
  assert.match(problem({ before: s => s.paidLeave(ICHIRO, '2026-11-04') }), /有給の日に出勤の記録があります: 11\/4$/);
  assert.match(problem({ now: '2026-11-27 20:00', work: { 30: null } }), /まだ終わっていない勤務の予定があります: 11\/30$/);
  assert.equal(problem({ work: { 4: null }, before: s => s.application(ICHIRO, '2026-11-04', 'absence', 'approved') }), undefined);
  assert.equal(problem({ work: { 4: null }, before: s => s.paidLeave(ICHIRO, '2026-11-04') }), undefined);
  const shop = createShop();
  assert.match(submit(shop, '2026-10').error, /1 日もありません/);
  assert.match(submit(shop, '2027-01').error, /まだ始まっていない/);
});

test('提出 → 差戻し → 出し直し → 承認。未提出の人も一覧に出る', () => {
  const shop = createShop();
  shop.work('2026-11', ICHIRO, weekdays('2026-11', ['10:00', '19:00']));
  const list = () => shop.admin('submissions/list').data.map(r => [r.staffId, r.yearMonth, r.status]);
  assert.deepEqual(list(), [[ICHIRO, '2026-11', 'draft']]);
  assert.match(shop.admin('submissions/approve', { staffId: ICHIRO, yearMonth: '2026-11' }).error, /提出されていません/);

  assert.equal(submit(shop).success, true);
  assert.match(submit(shop).error, /すでに提出済み/);
  assert.match(shop.admin('submissions/reject', { staffId: ICHIRO, yearMonth: '2026-11' }).error, /理由/);
  shop.admin('submissions/reject', { staffId: ICHIRO, yearMonth: '2026-11', rejectionReason: '11/4 を直してください' });
  shop.now('2026-12-10 13:00');
  assert.equal(submit(shop).success, true);
  const status = () => shop.staff('submissions/status', undefined, { staffId: ICHIRO, yearMonth: '2026-11' }).data;
  assert.deepEqual([status().status, status().rejectionReason], ['submitted', '']);
  shop.admin('submissions/approve', { staffId: ICHIRO, yearMonth: '2026-11' });
  assert.deepEqual(list(), [[ICHIRO, '2026-11', 'approved']]);
  assert.match(submit(shop).error, /確定済み/);
  assert.equal(shop.gas.rows('月次提出').filter(r => r['スタッフID']).length, 1);
});

test('提出のお知らせは期限の後も続き、提出した人への案内メールには出勤簿の項目を入れない', () => {
  const shop = createShop({ now: '2026-12-20 12:00' });
  const gate = () => shop.staff('submissions/clock-gate', undefined, { staffId: ICHIRO }).data;
  assert.equal(gate().alertActive, false); // 前月に出勤していない人には出さない
  shop.work('2026-11', ICHIRO, weekdays('2026-11', ['10:00', '19:00']));
  assert.equal(gate().alertActive, true);
  shop.gas.call('sendMonthlyDeadlineReminders_');
  submit(shop);
  assert.equal(gate().alertActive, false);
  shop.gas.mails.splice(1);
  shop.gas.call('sendMonthlyDeadlineReminders_');
  assert.match(shop.gas.mails[0].body, /出勤簿（2026-11 分）/);
  assert.doesNotMatch(shop.gas.mails[1].body, /出勤簿（/);
});

// ---- スタッフ・管理者 ----

test('スタッフ情報: 間違った値は受け付けない', () => {
  const shop = createShop();
  const update = body => shop.admin('staff/update', { staffId: ICHIRO, ...body });
  assert.match(update({ status: 'inactive' }).error, /退職日/);
  assert.match(update({ retireDate: '2025-12-31' }).error, /入社日より前/);
  assert.match(update({ standardMonthly: 255000, payFromMonth: '2026-12' }).error, /等級表/);
  assert.match(update({ monthlySalary: -1, payFromMonth: '2026-12' }).error, /月給/);
  assert.match(update({ monthlySalary: 'abc', payFromMonth: '2026-12' }).error, /月給/);
  assert.match(update({ hireDate: '2026-02-31' }).error, /入社日の日付/);
  assert.match(update({ hireDate: '' }).error, /入社日は空にできません/);
  assert.match(update({ name: ' ' }).error, /氏名/);
  assert.match(update({ paidLeaveBalance: 7, paidLeaveBalanceBefore: 9 }).error, /現在 20 日|現在 10 日/);
  for (const paidLeaveBalance of [-1, 0.5, 'x']) assert.match(update({ paidLeaveBalance }).error, /有給残日数/);
  const same = { name: '試験　一郎', email: 'other@example.com', password: 'password' };
  assert.match(shop.admin('staff', same).error, /同じ氏名/);
  assert.match(shop.admin('staff', { ...same, name: '別人', email: 'Ichiro@example.com' }).error, /既に登録/);
  assert.equal(update({ status: 'inactive', retireDate: '2026-12-31' }).success, true);
  assert.equal(detail(shop).retireDate, '2026-12-31');
  // 退職日を過ぎた人を、退職日を残したまま在籍中に戻すと、給与が計算されなくなる
  shop.now('2027-02-01 12:00');
  assert.match(update({ status: 'active' }).error, /退職日を空に/);
  assert.equal(update({ status: 'active', retireDate: '', leaveCheckedFor: '2026-01-05' }).success, true);
});

test('最後の管理者は消せない。スタッフのメールアドレスは管理者に使えない', () => {
  const shop = createShop();
  const [admin] = shop.admin('admins').data;
  assert.match(shop.admin('admins/delete', { adminId: admin.adminId }).error, /最後の管理者/);
  assert.match(shop.admin('admins', { name: '別', email: 'ichiro@example.com', password: 'password' }).error, /スタッフとして/);
});

test('最初の管理者は、スプレッドシートのメニューから 1 人だけ登録できる', () => {
  const gas = createGas({ now: '2026-12-10 12:00' });
  const messages = [];
  let email = ' Owner@example.com ';
  gas.host.ui = {
    ButtonSet: {}, Button: { OK: 'ok' },
    prompt: () => ({ getSelectedButton: () => 'ok', getResponseText: () => email }),
    alert: text => messages.push(text),
  };
  gas.call('setupSystem');
  gas.call('menuAddFirstAdmin');
  gas.call('menuAddFirstAdmin');
  const password = messages[0].match(/パスワード: (\S+)/)[1];
  assert.equal(gas.request('auth', { body: { email: 'owner@example.com', password } }).success, true);
  assert.match(messages[1], /すでに登録されています/);
  assert.equal(gas.rows('管理者').length, 1);
  // パスワードのない行しか残っていなければ、だれもログインできないので、もう一度使える（同じメールアドレスなら、その行のパスワードを決める）
  for (const [next, rows] of [['owner@example.com', 1], ['second@example.com', 2]]) {
    gas.evaluate("setRowValuesByColumnNames_(getOrCreateSheet(SHEETS.ADMINS), 2, getHeaderRow_(getOrCreateSheet(SHEETS.ADMINS)), [], { password_hash: '' })");
    email = next;
    gas.setNow('2026-12-10 12:0' + rows);
    gas.call('menuAddFirstAdmin');
    assert.equal(gas.request('auth', { body: { email, password: messages.at(-1).match(/パスワード: (\S+)/)[1] } }).success, true);
    assert.equal(gas.rows('管理者').length, rows);
  }
});

// ---- シフト表 ----

test('シフト表の雛形: まだない、いちばん近い月を作る', () => {
  const shop = createShop({ now: '2026-12-31 12:00' });
  const make = () => shop.gas.call('generateShiftTemplate');
  assert.equal(make().sheetName, 'シフト_202701');
  assert.equal(make().sheetName, 'シフト_202702');
  const february = shop.gas.values('シフト_202702');
  assert.deepEqual([february.length, february[28][0], february[0].slice(2)], [29, '2027-02-28 00:00', [NAME]]);
  assert.equal(make().sheetName, 'シフト_202703');
  assert.match(make().message, /3 か月先までのシフト表は、すでにあります/);
});

test('シフト表の見出しは、氏名の空白が違っても読み取る', () => {
  const shop = createShop({ now: '2026-12-10 12:00' });
  shop.shift('2026-12', { '試験　一郎': { 10: '10:00-19:00' } });
  const { shifts } = shop.staff('shifts/staff-month', undefined, { staffId: ICHIRO, year: 2026, month: 12 }).data;
  assert.equal(shifts.find(s => s.date === '2026-12-10').startTime, '10:00');
});

test('ホームのまとめと、シフトの読み取りが動く', () => {
  const shop = createShop({ now: '2026-12-10 12:00' });
  shop.shift('2026-12', { [NAME]: { 10: '10:00-19:00', 24: '有給' } });
  shop.work('2026-12', ICHIRO, { 10: ['10:00', ''] });
  assert.equal(shop.admin('dashboard/summary').success, true);
  const month = shop.staff('shifts/staff-month', undefined, { staffId: ICHIRO, year: 2026, month: 12 }).data;
  const days = Array.isArray(month) ? month : month.shifts;
  const day = d => days.find(x => x.date === `2026-12-${d}`);
  assert.deepEqual([day(10).startTime, day(10).endTime, day(24).isPaidLeave], ['10:00', '19:00', true]);
});

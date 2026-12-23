// 勤怠の申請・月次提出・その審査・お知らせのテスト。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createShop, messages, normalNovember, weekdays, ICHIRO, HANAKO } from './shop.mjs';

const NAME = '試験 一郎';
const NOVEMBER = { staffId: ICHIRO, yearMonth: '2026-11' };
const submit = (shop, yearMonth = '2026-11') => shop.staff('submissions/submit', { staffId: ICHIRO, yearMonth });
const submissionStatus = shop => shop.staff('submissions/status', undefined, NOVEMBER).data;
const apply = (shop, type, more = {}) => shop.staff('applications/create', {
  staffId: ICHIRO, date: '2026-12-08', type, reason: '1/2 の件', details: {}, ...more,
});
const addHanako = shop => shop.addStaff({ staff_id: HANAKO, name: '見本 花子', email: 'hanako@example.com', hire_date: '2026-09-01', paid_leave_balance: 5 });

// ---- 申請 ----

test('申請: 人・日・種別が違えば出せる。一覧は本人の分だけで、入力した時刻・分数・理由がそのまま出る', () => {
  const shop = createShop();
  addHanako(shop);
  const details = { plannedStart: '10:00', plannedEnd: '19:00', actualStart: '09:05', actualEnd: '20:30', plannedBreak: 60, actualBreak: 0, overtimeMinutes: 90, reasonType: 'personal' };
  const sent = [
    apply(shop, 'overtime', { details }), apply(shop, 'overtime', { staffId: HANAKO }),
    apply(shop, 'late_arrival'), apply(shop, 'overtime', { date: '2026-12-09' }), apply(shop, 'overtime', { date: '2026-11-08', details: { reasonType: 'company' } }),
  ];
  assert.deepEqual(sent.map(r => r.success), Array(5).fill(true));
  const list = params => shop.staff('applications/list', undefined, { staffId: ICHIRO, ...params }).data;
  assert.deepEqual(list().map(r => [r.date, r.type]), [
    ['2026-12-08', 'overtime'], ['2026-12-08', 'late_arrival'], ['2026-12-09', 'overtime'], ['2026-11-08', 'overtime'],
  ]);
  assert.deepEqual(list()[0].details, details);
  assert.deepEqual(list()[3].details, { reasonType: 'company' });
  assert.deepEqual(list({ yearMonth: '2026-11' }).map(r => r.date), ['2026-11-08']);
  shop.admin('applications/approve', { id: list()[1].id });
  assert.deepEqual([list({ status: 'approved' }).map(r => r.type), list({ status: 'pending' }).length], [['late_arrival'], 3]);
  assert.equal(shop.admin('applications/list').data.length, 5);
});

test('申請: 理由・日付のない依頼は断る。記録は審査待ちで始まり、分数のない項目は空のままにする', () => {
  const shop = createShop();
  assert.match(apply(shop, 'overtime', { reason: ' ' }).error, /必須/);
  assert.match(apply(shop, 'overtime', { date: '' }).error, /必須/);
  assert.deepEqual(shop.admin('applications/list').data, []);
  const details = { plannedStart: null, plannedEnd: null, actualStart: null, actualEnd: null, plannedBreak: null, actualBreak: null, overtimeMinutes: null, reasonType: null };
  assert.equal(apply(shop, 'overtime', { details }).success, true);
  const { ID: id, ...row } = shop.gas.rows('勤怠申請')[0];
  assert.ok(id);
  assert.deepEqual(row, {
    'スタッフID': ICHIRO, 'スタッフ名': NAME, '日付': '2026-12-08 00:00', '種別': '残業', '理由': '1/2 の件', '理由区分': '',
    '予定開始時刻': '', '予定終了時刻': '', '実績開始時刻': '', '実績終了時刻': '', '予定休憩(分)': '', '実績休憩(分)': '', '残業(分)': '',
    'ステータス': '審査待ち', '提出日時': '2026-12-10T03:00:00.000Z', '審査日時': '', '審査者': '', '却下理由': '',
  });
});

test('申請: 出勤簿が承認待ち・承認済みの月には出せない（ほかの人の提出は関係ない）', () => {
  const shop = createShop();
  addHanako(shop);
  shop.gas.appendRow('月次提出', [ICHIRO, NAME, '2026-12', '承認待ち', '2026-12-10T00:00:00.000Z', '', '', '', '']);
  assert.match(apply(shop, 'overtime').error, /提出済み/);
  assert.equal(apply(shop, 'overtime', { staffId: HANAKO }).success, true);
  shop.admin('submissions/reject', { staffId: ICHIRO, yearMonth: '2026-12', rejectionReason: '直し' });
  assert.equal(apply(shop, 'overtime').success, true);
});

// ---- 提出 ----

test('月次提出: その月の、在籍している日だけを確かめる。有給だけ・欠勤だけの月も提出できる', () => {
  const submitMonth = (shop, yearMonth = '2026-12') => shop.staff('submissions/submit', { staffId: ICHIRO, yearMonth });
  // 12 月 14 日（月）入社。入社前の日・前の月の最後の週に、シフトが残っている
  const shop = createShop({ now: '2026-12-31 12:00' });
  shop.setStaff(ICHIRO, { hire_date: '2026-12-14' });
  shop.shift('2026-11', { [NAME]: { 30: '10:00-19:00' } });
  shop.shift('2026-12', { [NAME]: { 10: '10:00-19:00', 14: '10:00-19:00', 15: '10:00-19:00', 31: '10:00-19:00' } });
  shop.work('2026-12', ICHIRO, { 14: ['10:00', '19:00'] });
  // 残業の承認があっても、記録のない日は「欠勤」ではない。今日の勤務も、記録がなければ提出できない
  shop.application(ICHIRO, '2026-12-15', 'overtime', 'approved');
  assert.match(submitMonth(shop).error, /記録がありません.*: 12\/15、12\/31$/);
  shop.application(ICHIRO, '2026-12-15', 'absence', 'approved');
  shop.work('2026-12', ICHIRO, { 31: ['10:00', '12:00'] });
  assert.deepEqual(submitMonth(shop), { success: true });
  assert.equal(shop.admin('submissions/approve', { staffId: ICHIRO, yearMonth: '2026-12' }).success, true); // 承認済みの申請があっても承認できる

  for (const [cell, setup] of [['有給', s => s.paidLeave(ICHIRO, '2026-12-08')], ['10:00-19:00', s => s.application(ICHIRO, '2026-12-08', 'absence', 'approved')]]) {
    const other = createShop({ now: '2026-12-31 12:00' });
    other.shift('2026-12', { [NAME]: { 8: cell } });
    assert.match(submitMonth(other).error, /記録/);
    setup(other);
    assert.equal(submitMonth(other).success, true, cell);
  }
  // 欠勤は、管理者がシフト表に書いてもよい（給与計算と同じ見方）
  const written = createShop({ now: '2026-12-31 12:00' });
  written.shift('2026-12', { [NAME]: { 8: '欠勤' } });
  assert.equal(submitMonth(written).success, true);
});

test('申請・有給の状態がシートで空欄でも、審査待ちとして扱う（提出・承認・確定はできず、画面から承認できる）', () => {
  for (const [sheet, waiting] of [['勤怠申請', shop => shop.application(ICHIRO, '2026-11-04', 'overtime', 'pending')], ['有給休暇', shop => shop.paidLeave(ICHIRO, '2026-11-04', 'pending')]]) {
    const shop = createShop();
    shop.shift('2026-11', { [NAME]: { 4: '10:00-19:00', 5: '10:00-19:00' } });
    shop.work('2026-11', ICHIRO, { 4: ['10:00', '19:00'], 5: ['10:00', '19:00'] });
    waiting(shop);
    shop.setCell(sheet, 1, 'ステータス', '');
    assert.match(submit(shop).error, /^審査待ちの申請があります。.*: 11\/4$/, sheet);
    assert.equal(messages(shop.payroll('2026-11'), 'error').filter(m => /承認待ちの申請があります/.test(m)).length, 1, sheet);
    if (sheet !== '勤怠申請') continue;
    const [app] = shop.admin('applications/list', undefined, { status: 'pending' }).data;
    assert.equal(app.status, 'pending');
    assert.match(apply(shop, 'overtime', { date: '2026-11-04' }).error, /すでに承認待ちで存在します/);
    assert.equal(shop.admin('applications/approve', { id: app.id, seenStatus: 'pending' }).success, true);
    assert.equal(submit(shop).success, true);
  }
});

test('申請・有給・希望休・月次提出の状態に、決まった書き方でない文字があれば、審査待ちとして画面に出し、そこで審査してもらう', () => {
  const shop = createShop({ now: '2026-12-05 12:00' });
  shop.shift('2026-11', { [NAME]: { 4: '10:00-19:00' } });
  shop.work('2026-11', ICHIRO, { 4: ['10:00', '19:00'] });
  shop.application(ICHIRO, '2026-11-04', 'overtime', 'approved');
  shop.paidLeave(ICHIRO, '2026-11-05', 'approved');
  shop.approveMonth(ICHIRO, '2026-11');
  const target = { staffId: ICHIRO, targetYearMonth: '2027-02' };
  assert.equal(shop.staff('shift-requests/submit', { ...target, offDays: [{ date: '2027-02-03', status: 'pending' }] }).success, true);
  const sheets = ['勤怠申請', '有給休暇', '希望休申請', '月次提出'];
  for (const sheet of sheets) shop.setCell(sheet, 1, 'ステータス', '承認済み'); // シートに書く言葉は「承認」

  const lists = () => [
    shop.admin('applications/list', undefined, { status: 'pending' }).data,
    shop.staff('applications/list', undefined, { staffId: ICHIRO }).data,
    shop.admin('paid-leave/all').data,
    shop.staff('paid-leave/balance', undefined, { staffId: ICHIRO }).data.history,
    shop.staff('shift-requests/list', undefined, { staffId: ICHIRO }).data[0].offDays,
    shop.admin('submissions/list', undefined, { status: 'submitted' }).data,
  ].map(rows => rows.map(r => r.status).join());
  assert.deepEqual(lists(), ['pending', 'pending', 'pending', 'pending', 'pending', 'submitted']);
  assert.equal(shop.staff('submissions/status', undefined, { staffId: ICHIRO, yearMonth: '2026-11' }).data.status, 'submitted');
  const counts = () => {
    const { pendingApplications, pendingPaidLeave, pendingShiftRequests, pendingSubmissions } = shop.admin('dashboard/summary').data.counts;
    return [pendingApplications, pendingPaidLeave, pendingShiftRequests, pendingSubmissions];
  };
  assert.deepEqual(counts(), [1, 1, 1, 1]);
  const errors = () => messages(shop.payroll('2026-11'), 'error').map(m => m.split(/[:（]/)[0]);
  assert.deepEqual(errors().filter(m => /承認/.test(m)), ['出勤簿がまだ承認されていません', '承認待ちの申請があります']);

  const [app] = shop.admin('applications/list').data;
  const [leave] = shop.admin('paid-leave/all').data;
  for (const [action, body] of [
    ['applications/approve', { id: app.id, seenStatus: 'pending' }],
    ['paid-leave/update', { requestId: leave.id, status: 'rejected', seenStatus: 'pending' }],
    ['shift-requests/review-day', { ...target, date: '2027-02-03', status: 'approved', seenStatus: 'pending' }],
    ['submissions/approve', { staffId: ICHIRO, yearMonth: '2026-11', seenStatus: 'submitted' }],
  ]) assert.deepEqual([action, shop.admin(action, body).error], [action, undefined]);
  assert.deepEqual(sheets.map(sheet => shop.gas.rows(sheet).map(r => r['ステータス']).join()), ['承認', '却下', '承認', '承認']);
  assert.deepEqual(counts(), [0, 0, 0, 0]);
  assert.deepEqual(errors().filter(m => /承認/.test(m)), []);
});

test('提出: 予定が分からない月は、最後の日が終わるまで提出できない', () => {
  const problem = (now, { shift, ...staff } = {}) => {
    const shop = createShop({ now });
    if (shift) shop.shift('2026-11', shift);
    shop.setStaff(ICHIRO, staff);
    shop.work('2026-11', ICHIRO, weekdays('2026-11', ['10:00', '19:00'], [23, 24, 25, 26, 27, 30]));
    return submit(shop).error;
  };
  const unknown = /シフト表に登録がないため、勤務がすべて終わるまで提出できません/;
  assert.match(problem('2026-11-20 20:00'), unknown);
  assert.match(problem('2026-11-20 20:00', { shift: { '見本 花子': { 2: '10:00-19:00' } } }), unknown);
  assert.match(problem('2026-11-30 23:59'), unknown);
  assert.equal(problem('2026-12-01 00:00'), undefined);
  // 月の途中で退職する人は、退職日が終われば提出できる
  assert.match(problem('2026-11-20 20:00', { retire_date: '2026-11-20' }), unknown);
  assert.equal(problem('2026-11-21 00:00', { retire_date: '2026-11-20' }), undefined);
  // 予定がすべて終わっていれば、月の途中でも提出できる
  assert.equal(problem('2026-11-20 20:00', { shift: { [NAME]: { 20: '10:00-19:00' } } }), undefined);
});

test('提出: 予定が 1 日でも書いてあれば、残りの日を確かめて受け付ける。今日の勤務は、出勤の打刻だけでは受け付けない', () => {
  const problem = (now, days, shift = { 27: '10:00-19:00' }) => {
    const shop = createShop({ now });
    shop.shift('2026-11', { [NAME]: { ...weekdays('2026-11', ''), 1: '', 7: '', 8: '', 14: '', 15: '', 21: '', 22: '', 28: '', 29: '', ...shift } });
    shop.work('2026-11', ICHIRO, days);
    return submit(shop).error;
  };
  const worked = { 26: ['10:00', '19:00'] };
  assert.match(problem('2026-11-26 20:00', worked), /まだ終わっていない勤務の予定があります: 11\/27$/);
  assert.match(problem('2026-11-27 09:00', worked), /記録がありません。.*: 11\/27$/);
  assert.match(problem('2026-11-27 12:00', { ...worked, 27: ['10:00', ''] }), /時刻が入っていません: 11\/27$/);
  assert.match(problem('2026-11-27 20:00', { ...worked, 27: ['', '19:00'] }), /時刻が入っていません: 11\/27$/);
  assert.equal(problem('2026-11-27 20:00', { ...worked, 27: ['10:00', '19:00'] }), undefined);
  // 1 分だけの勤務も、出勤の記録
  assert.equal(problem('2026-11-27 20:00', { 27: ['10:00', '10:01', 0] }), undefined);
});

test('提出: 承認待ちの有給・在籍していない日の記録・前の日の勤務と重なる出勤は、日付を示して受け付けない', () => {
  const problem = before => {
    const shop = createShop();
    const work = weekdays('2026-11', ['10:00', '19:00']);
    delete work[4];
    shop.shift('2026-11', { [NAME]: weekdays('2026-11', '10:00-19:00', [4]) });
    shop.work('2026-11', ICHIRO, work);
    before(shop);
    return submit(shop).error;
  };
  assert.equal(problem(() => {}), undefined);
  assert.match(problem(shop => shop.paidLeave(ICHIRO, '2026-11-04', 'pending')), /^審査待ちの申請があります。.*: 11\/4$/);
  assert.match(problem(shop => shop.work('2026-11', ICHIRO, { 7: ['10:00', '01:30'], 8: ['01:00', '05:00'] })),
    /^前の日の退勤（翌日の時刻）より前に、出勤しています。どちらかの時刻を直してください: 11\/8$/);
  const outside = /^入社日より前、または退職日より後に出勤の記録があります。管理者に確認してください: /;
  assert.match(problem(shop => shop.setStaff(ICHIRO, { hire_date: '2026-11-04' })), new RegExp(outside.source + '11/2、11/3$'));
  assert.match(problem(shop => shop.setStaff(ICHIRO, { retire_date: '2026-11-26' })), new RegExp(outside.source + '11/27、11/30$'));
  // 出勤だけ・退勤だけの日も、記録のある日。前の月の最後の週（10/26〜）は、11 月の提出では見ない
  for (const punch of [['09:00', ''], ['', '18:00']]) {
    assert.match(problem(shop => {
      shop.setStaff(ICHIRO, { hire_date: '2026-11-02' });
      shop.work('2026-11', ICHIRO, { 1: punch });
      shop.work('2026-10', ICHIRO, { 30: ['10:00', '19:00'] });
    }), new RegExp(outside.source + '11/1$'), punch.join('〜'));
  }
});

// ---- 審査 ----

test('提出・差戻し・承認は、その人のその月だけ。2 人の分が混ざらない', () => {
  const shop = createShop();
  addHanako(shop);
  for (const id of [ICHIRO, HANAKO]) {
    shop.work('2026-10', id, { 5: ['10:00', '19:00'] });
    shop.work('2026-11', id, { 5: ['10:00', '19:00'] });
  }
  const send = (staffId, yearMonth) => shop.staff('submissions/submit', { staffId, yearMonth, remarks: '1/2 まで' }).success;
  const list = params => shop.admin('submissions/list', {}, params).data.map(r => [r.staffId, r.yearMonth, r.status, r.remarks]);
  assert.deepEqual([send(HANAKO, '2026-10'), send(HANAKO, '2026-11'), send(ICHIRO, '2026-11')], [true, true, true]);
  assert.deepEqual(list(), [
    [HANAKO, '2026-10', 'submitted', '1/2 まで'], [HANAKO, '2026-11', 'submitted', '1/2 まで'], [ICHIRO, '2026-11', 'submitted', '1/2 まで'],
    [ICHIRO, '2026-10', 'draft', ''],
  ]);
  // 花子の 11 月に承認待ちの申請があっても、一郎の 11 月・花子の 10 月は承認できる
  const id = shop.gas.call('createApplicationCore_', { date: '2026-12-08', type: 'overtime', reason: '-' }, { staff_id: HANAKO, name: '見本 花子' }).data.id;
  shop.gas.evaluate(`saveTableRow_(openTable_(SHEETS.APPLICATIONS, []), function (r) { return r.id === '${id}'; }, { date: '2026-11-05' })`);
  const approve = (staffId, yearMonth) => shop.admin('submissions/approve', { staffId, yearMonth });
  assert.match(approve(HANAKO, '2026-11').error, /承認待ちの申請が 1 件/);
  assert.deepEqual([approve(ICHIRO, '2026-11').success, approve(HANAKO, '2026-10').success], [true, true]);
  assert.equal(shop.admin('submissions/reject', { staffId: HANAKO, yearMonth: '2026-11', rejectionReason: '11/5 を確認' }).success, true);
  assert.deepEqual(list({ yearMonth: '2026-11' }), [[HANAKO, '2026-11', 'rejected', '1/2 まで'], [ICHIRO, '2026-11', 'approved', '1/2 まで']]);
  assert.deepEqual(list({ status: 'approved' }).map(r => r.slice(0, 2)), [[HANAKO, '2026-10'], [ICHIRO, '2026-11']]);
});

test('審査: 日時・審査した人・理由を記録し、本人に 1 回だけメールで知らせる。人・月・申請が分からない依頼は断る', () => {
  const shop = createShop();
  shop.work('2026-11', ICHIRO, weekdays('2026-11', ['10:00', '19:00']));
  assert.equal(submit(shop).success, true);
  apply(shop, 'overtime');
  const id = shop.admin('applications/list').data[0].id;
  const reviewed = name => { const r = shop.gas.rows(name)[0]; return [r['ステータス'], r['審査日時'], r['審査者'], r['却下理由']]; };
  const mails = () => shop.gas.mails.splice(0).map(m => [m.to, m.subject, m.body]);
  shop.now('2026-12-11 09:30');
  mails();
  for (const [path, target, sheet, subject, body] of [
    ['applications/', { id }, '勤怠申請', s => `【勤怠申請】2026-12-08 の残業が ${s} されました`,
      (s, more = '') => `${NAME}さん\n\n2026-12-08 の残業申請が ${s} されました。\n${more && `\n却下理由: ${more}\n`}`],
    ['submissions/', NOVEMBER, '月次提出', s => `【月次勤怠】2026-11 が ${s === '却下' ? '差し戻し' : '確定'} されました`,
      (s, more = '') => `${NAME}さん\n\n2026-11 の勤怠が ${more ? '差し戻し' : '確定'} されました。\n${more && `\n差戻理由: ${more}\n再編集後に再提出してください。\n`}`],
  ]) {
    const reviewAs = (action, more) => shop.admin(path + action, { ...target, ...more });
    for (let i = 0; i < 2; i++) assert.equal(reviewAs('reject', { rejectionReason: ' 時刻の間違い ' }).success, true);
    assert.deepEqual(reviewed(sheet), ['却下', '2026-12-11T00:30:00.000Z', '管理 花', '時刻の間違い']);
    assert.deepEqual(mails(), [['ichiro@example.com', subject('却下'), body('却下', '時刻の間違い')]]);
    for (let i = 0; i < 2; i++) assert.equal(reviewAs('approve').success, true);
    assert.deepEqual(reviewed(sheet), ['承認', '2026-12-11T00:30:00.000Z', '管理 花', '']);
    assert.deepEqual(mails(), [['ichiro@example.com', subject('承認'), body('承認')]]);
  }
  assert.match(shop.admin('submissions/approve', { staffId: '', yearMonth: '2026-11' }).error, /必須パラメータ/);
  assert.match(shop.admin('submissions/approve', { staffId: ICHIRO, yearMonth: '' }).error, /必須パラメータ/);
  assert.match(shop.admin('applications/approve', { id: 'ID' }).error, /申請が見つかりません/); // 見出しの行には書かない
  assert.match(shop.admin('applications/approve', {}).error, /申請が見つかりません/);
  assert.deepEqual(mails(), []);
});

test('月次提出に同じ月の行が 2 つあるときは、審査・提出が新しいほうを使い、承認すると両方に付ける', () => {
  const statusOf = rows => {
    const shop = createShop();
    shop.work('2026-11', ICHIRO, { 5: ['10:00', '19:00'] });
    for (const [status, submitted, reviewed] of rows) {
      shop.gas.appendRow('月次提出', [ICHIRO, NAME, '2026-11', status, submitted, reviewed, '', '', '']);
    }
    const one = shop.staff('submissions/status', undefined, { staffId: ICHIRO, yearMonth: '2026-11' }).data.status;
    const [listed] = shop.admin('submissions/list').data;
    assert.equal(listed.status, one);
    return [one, shop];
  };
  const at = n => `2026-12-0${n}T00:00:00.000Z`;
  assert.equal(statusOf([['下書き', '', ''], ['承認待ち', at(1), '']])[0], 'submitted');
  assert.equal(statusOf([['承認待ち', at(2), ''], ['下書き', at(1), '']])[0], 'submitted');
  assert.equal(statusOf([['却下', at(1), at(3)], ['承認', at(1), at(4)]])[0], 'approved');
  assert.equal(statusOf([['却下', at(1), at(4)], ['承認', at(1), at(3)]])[0], 'rejected');
  assert.equal(statusOf([['承認待ち', at(5), ''], ['承認', at(1), at(2)]])[0], 'approved');
  assert.equal(statusOf([['下書き', '', ''], ['承認待ち', '', '']])[0], 'submitted');
  assert.equal(statusOf([['承認待ち', '', ''], ['下書き', '', '']])[0], 'submitted');
  const [, shop] = statusOf([['下書き', '', ''], ['承認待ち', at(1), '']]);
  assert.equal(shop.admin('submissions/approve', { staffId: ICHIRO, yearMonth: '2026-11' }).success, true);
  assert.deepEqual(shop.gas.rows('月次提出').filter(r => r['スタッフID']).map(r => r['ステータス']), ['承認', '承認']);
});

test('差し戻した出勤簿は、出し直しを待たずに、管理者がそのまま承認できる', () => {
  const shop = createShop();
  normalNovember(shop);
  const reviewMonth = (action, more) => shop.admin('submissions/' + action, { ...NOVEMBER, ...more });
  assert.equal(reviewMonth('reject', { rejectionReason: '11/4 を確認してください' }).success, true);
  assert.equal(shop.finalize('2026-11').success, false);
  assert.equal(reviewMonth('approve', { seenStatus: 'rejected' }).success, true);
  assert.deepEqual([submissionStatus(shop).status, submissionStatus(shop).rejectionReason], ['approved', '']);
  assert.equal(shop.finalize('2026-11').success, true);
});

test('審査: 画面を開いた後にほかの人が審査していたら、上書きしないで知らせる', () => {
  const shop = createShop();
  const id = shop.application(ICHIRO, '2026-12-08', 'overtime', 'pending');
  shop.work('2026-11', ICHIRO, weekdays('2026-11', ['10:00', '19:00']));
  submit(shop);
  const targets = [
    ['applications/', { id }, 'pending', '却下', () => shop.admin('applications/list').data[0].status],
    ['submissions/', NOVEMBER, 'submitted', '差戻し', () => submissionStatus(shop).status],
  ];
  for (const [path, target, waiting, rejected, status] of targets) {
    const reviewAs = (action, seenStatus) => shop.admin(path + action, { ...target, seenStatus, rejectionReason: '時刻の間違い' });
    assert.equal(reviewAs('approve', waiting).success, true);
    assert.match(reviewAs('reject', waiting).error, /画面を開いた後に「承認」に変わっています。画面を読み込み直してください/);
    assert.match(reviewAs('approve', waiting).error, /「承認」に変わっています/);
    assert.equal(status(), 'approved');
    assert.equal(reviewAs('reject', 'approved').success, true);
    assert.match(reviewAs('reject', 'approved').error, new RegExp(`「${rejected}」に変わっています`));
    assert.equal(reviewAs('approve').success, true); // 状態を送らない古い画面では、今までどおり
    assert.equal(status(), 'approved');
  }
});

// ---- 給与が確定した月 ----

/** 給与を確定した後に、提出の記録が差戻しになった 11 月（シートを直接直した場合など）。 */
function finalizedNovember(shop) {
  normalNovember(shop);
  assert.equal(shop.finalize('2026-11').success, true);
  shop.gas.evaluate(`updateSubmissionRows_('${ICHIRO}', '2026-11', { status: 'rejected' })`);
}

test('給与が確定した月に残っていた審査待ちの申請は、却下だけができる', () => {
  const shop = createShop();
  finalizedNovember(shop);
  shop.gas.evaluate(`(function () {
    const table = openTable_(SHEETS.APPLICATIONS, []);
    table.sheet.appendRow(toTableRow_(table, { id: 'APP1', staff_id: '${ICHIRO}', date: '2026-11-04', type: 'overtime', status: 'pending' }));
  })()`);
  const reviewAs = action => shop.admin('applications/' + action, { id: 'APP1', rejectionReason: '給与の確定後のため' });
  assert.match(reviewAs('approve').error, /確定済み/);
  assert.equal(reviewAs('reject').success, true);
  assert.match(reviewAs('approve').error, /確定済み/);
  assert.equal(shop.admin('applications/list').data[0].status, 'rejected');
});

test('給与が確定した月は、提出できず、提出のお知らせも案内のメールも出さない', () => {
  const shop = createShop();
  const isAlerted = () => shop.staff('submissions/clock-gate', undefined, { staffId: ICHIRO }).data.alertActive;
  finalizedNovember(shop);
  assert.match(submit(shop).error, /給与は確定済みです。直したいときは、管理者に連絡してください/);
  assert.equal(isAlerted(), false);
  shop.gas.mails.length = 0;
  shop.gas.call('sendMonthlyDeadlineReminders_');
  assert.doesNotMatch(shop.gas.mails[0].body, /■ 出勤簿/);
  assert.equal(shop.admin('payroll/reopen', { year: 2026, month: 11, staffId: ICHIRO }).success, true);
  assert.equal(isAlerted(), true);
  assert.equal(submit(shop).success, true);
});

// ---- お知らせ ----

test('提出のお知らせ: 前月に出勤した本人だけに、提出するまで出す（1 月は前の年の 12 月）', () => {
  const shop = createShop({ now: '2027-01-05 12:00' });
  addHanako(shop);
  shop.work('2026-12', HANAKO, { 5: ['10:00', '19:00'] });
  shop.work('2026-12', ICHIRO, { 5: ['', '', 0, '休み'] });
  const gate = staffId => {
    const g = shop.staff('submissions/clock-gate', undefined, { staffId }).data;
    return [g.prevYearMonth, g.prevStatus, g.alertActive];
  };
  assert.deepEqual([gate(ICHIRO), gate(HANAKO)], [['2026-12', 'draft', false], ['2026-12', 'draft', true]]);
  shop.gas.appendRow('月次提出', [HANAKO, '', '2026-12', '承認', '2027-01-02T00:00:00.000Z', '2027-01-03T00:00:00.000Z', '', '', '']);
  assert.deepEqual(gate(HANAKO), ['2026-12', 'approved', false]);
});

test('提出期限の案内: 前の月に出勤していない人には、希望休の案内だけを送る', () => {
  const shop = createShop({ now: '2026-12-01 08:30' });
  shop.addStaff({ staff_id: HANAKO, name: '見本 花子', email: 'hanako@example.com', hire_date: '2026-12-01' });
  shop.work('2026-11', ICHIRO, { 30: ['10:00', '19:00'] });
  assert.deepEqual(shop.gas.call('sendMonthlyDeadlineReminders_'), { sent: 2, skipped: 0 });
  const bodyTo = email => shop.gas.mails.find(m => m.to === email).body;
  assert.match(bodyTo('ichiro@example.com'), /■ 出勤簿（2026-11 分）/);
  assert.doesNotMatch(bodyTo('hanako@example.com'), /■ 出勤簿/);
  assert.match(bodyTo('hanako@example.com'), /■ 希望休（2027-02 分）/);
});

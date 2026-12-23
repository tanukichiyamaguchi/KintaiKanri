// 画面に渡す一覧（勤怠・申請・月次提出・希望休・ホームの件数・スタッフの詳細）の中身のテスト。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createShop, weekdays, ICHIRO, HANAKO } from './shop.mjs';

const NAME = '試験 一郎';
const HANAKO_NAME = '見本 花子';
const addHanako = (shop, more) => shop.addStaff({ staff_id: HANAKO, name: HANAKO_NAME, email: 'hanako@example.com', hire_date: '2026-10-01', ...more });

test('勤怠の一覧: 本人のその月の記録だけを、日付の順に返す。休憩と実働は、手動の休憩か自動の休憩で数える', () => {
  const shop = createShop();
  addHanako(shop);
  shop.work('2026-11', ICHIRO, { 10: ['10:00', '19:30', 0, '予約が長引いた'], 4: ['10:00', '15:00', 30, '', true] });
  shop.work('2026-11', HANAKO, { 5: ['10:00', '19:00'] });
  shop.work('2026-12', ICHIRO, { 1: ['10:00', '19:00'] });
  const list = (staffId, year, month) => shop.staff('attendance', undefined, { staffId, year, month });
  assert.deepEqual(list(ICHIRO, '2026', '11').data, [
    {
      date: '2026-11-04', staffId: ICHIRO, name: '', clockIn: '2026-11-04T01:00:00.000Z', clockOut: '2026-11-04T06:00:00.000Z',
      breakMinutes: 30, breakMinutesIsManual: true, breakIsUnreadable: false, workMinutes: 270, remarks: '', source: 'punch',
    },
    {
      date: '2026-11-10', staffId: ICHIRO, name: '', clockIn: '2026-11-10T01:00:00.000Z', clockOut: '2026-11-10T10:30:00.000Z',
      breakMinutes: 60, breakMinutesIsManual: false, breakIsUnreadable: false, workMinutes: 510, remarks: '予約が長引いた', source: 'punch',
    },
  ]);
  assert.deepEqual(list(HANAKO, '2026', '11').data.map(r => [r.date, r.workMinutes]), [['2026-11-05', 480]]);
  // 手で入れた休憩が、分数として読めない日（画面では 0 分に見えるので、印を付けて返す）。空欄は 0 分、自動の休憩なら読まない
  shop.work('2026-12', HANAKO, { 7: ['10:00', '19:00', 'なし', '', true], 8: ['10:00', '19:00', 'なし'], 9: ['10:00', '19:00', '', '', true] });
  assert.deepEqual(list(HANAKO, '2026', '12').data.map(r => [r.breakMinutes, r.breakIsUnreadable]), [[0, true], [60, false], [0, false]]);
  assert.deepEqual(list(ICHIRO, '2026', '10').data, []); // シートのない月
  for (const [staffId, year, month] of [['', '2026', '11'], [ICHIRO, '', '11'], [ICHIRO, '2026', ''], [ICHIRO, '2026', '13'], [ICHIRO, '2026', '-1']]) {
    const res = list(staffId, year, month);
    assert.deepEqual([res.success, !!res.error], [false, true], `${staffId} ${year} ${month}`);
  }
});

test('申請の一覧: 入力した内容・審査の結果をそのまま返し、人・状態・月で絞り込む', () => {
  const shop = createShop({ now: '2026-12-10 12:00' });
  addHanako(shop);
  const overtime = shop.application(ICHIRO, '2026-12-08', 'overtime', 'pending', { plannedStart: '10:00', plannedEnd: '19:00', actualStart: '10:00', actualEnd: '19:30', overtimeMinutes: 30 });
  const late = shop.application(ICHIRO, '2026-11-09', 'late_arrival', 'pending', { plannedStart: '9:00', actualStart: '9:30', reasonType: 'personal' });
  const pause = shop.application(HANAKO, '2026-12-09', 'break_deviation', 'pending', { plannedBreak: 60, actualBreak: 0 });
  shop.now('2026-12-10 15:00');
  assert.equal(shop.admin('applications/approve', { id: late }).success, true);
  assert.equal(shop.admin('applications/reject', { id: pause, rejectionReason: '60 分休んでいました' }).success, true);

  const list = params => shop.admin('applications/list', {}, params).data;
  const row = (id, staffId, date, type, details, more) => ({
    id, staffId, staffName: '', date, type, reason: 'テスト', details, status: 'pending', submittedAt: '2026-12-10T03:00:00.000Z', reviewedAt: '', reviewedBy: '', rejectionReason: '', ...more,
  });
  const all = [
    row(overtime, ICHIRO, '2026-12-08', 'overtime', { plannedStart: '10:00', plannedEnd: '19:00', actualStart: '10:00', actualEnd: '19:30', overtimeMinutes: 30 }),
    row(late, ICHIRO, '2026-11-09', 'late_arrival', { plannedStart: '09:00', actualStart: '09:30', reasonType: 'personal' },
      { status: 'approved', reviewedAt: '2026-12-10T06:00:00.000Z', reviewedBy: '管理 花' }),
    row(pause, HANAKO, '2026-12-09', 'break_deviation', { plannedBreak: 60, actualBreak: 0 },
      { status: 'rejected', reviewedAt: '2026-12-10T06:00:00.000Z', reviewedBy: '管理 花', rejectionReason: '60 分休んでいました' }),
  ];
  assert.deepEqual(list({}), all);
  assert.deepEqual(list({ staffId: ICHIRO }), all.slice(0, 2));
  assert.deepEqual(list({ status: 'pending' }), all.slice(0, 1));
  assert.deepEqual(list({ yearMonth: '2026-12' }), [all[0], all[2]]);
});

test('月次提出の一覧: 提出・差し戻しの記録と、まだ提出していない月を返す', () => {
  const shop = createShop({ now: '2026-12-01 09:00' });
  addHanako(shop);
  shop.work('2026-11', ICHIRO, weekdays('2026-11', ['10:00', '19:00']));
  shop.shift('2026-11', { [NAME]: weekdays('2026-11', '10:00-19:00') });
  shop.work('2026-11', HANAKO, { 4: ['10:00', '19:00'] });
  assert.equal(shop.staff('submissions/submit', { staffId: ICHIRO, yearMonth: '2026-11', remarks: '確認しました' }).success, true);
  const list = params => shop.admin('submissions/list', {}, params).data;
  const mine = { staffId: ICHIRO, staffName: NAME, yearMonth: '2026-11', status: 'submitted', submittedAt: '2026-12-01T00:00:00.000Z', reviewedAt: '', reviewedBy: '', remarks: '確認しました', rejectionReason: '' };
  assert.deepEqual(list({ status: 'submitted' }), [mine]);
  assert.deepEqual(list({}).map(r => [r.staffId, r.yearMonth, r.status]), [[ICHIRO, '2026-11', 'submitted'], [HANAKO, '2026-11', 'draft']]);
  assert.deepEqual(list({ yearMonth: '2026-10' }), []);
  shop.now('2026-12-01 10:00');
  assert.equal(shop.admin('submissions/reject', { staffId: ICHIRO, yearMonth: '2026-11', rejectionReason: '4 日の退勤を確認してください' }).success, true);
  assert.deepEqual(list({ yearMonth: '2026-11' })[0], { ...mine, status: 'rejected', reviewedAt: '2026-12-01T01:00:00.000Z', reviewedBy: '管理 花', rejectionReason: '4 日の退勤を確認してください' });
});

test('月次提出の一覧: 未提出として出すのは、在籍中の人が出勤した、先月までの 3 か月', () => {
  const shop = createShop({ now: '2026-12-10 12:00' });
  addHanako(shop);
  shop.addStaff({ staff_id: 'S100003', name: '見本 次郎', email: 'jiro@example.com', hire_date: '2026-05-01', status: 'inactive', retire_date: '2026-11-30' });
  for (const ym of ['2026-08', '2026-09', '2026-10', '2026-11', '2026-12']) shop.work(ym, ICHIRO, { 4: ['10:00', '19:00'] });
  shop.work('2026-11', HANAKO, { 4: ['', ''] }); // 出勤の時刻がない行だけの人
  shop.work('2026-11', 'S100003', { 4: ['10:00', '19:00'] });
  const drafts = shop.admin('submissions/list', {}, {}).data;
  assert.deepEqual(drafts.map(r => [r.staffId, r.staffName, r.yearMonth, r.status]),
    [[ICHIRO, NAME, '2026-11', 'draft'], [ICHIRO, NAME, '2026-10', 'draft'], [ICHIRO, NAME, '2026-09', 'draft']]);
});

test('打刻の画面のお知らせ: 今日・先月・期限と、先月の提出の状態、年 5 日の有給の期限と残りを返す', () => {
  const shop = createShop({ now: '2027-01-05 12:00' });
  shop.work('2026-12', ICHIRO, { 4: ['10:00', '19:00'] });
  const gate = () => shop.staff('submissions/clock-gate', undefined, { staffId: ICHIRO }).data;
  assert.deepEqual(gate(), {
    today: '2027-01-05', dayOfMonth: 5, currentYearMonth: '2027-01', prevYearMonth: '2026-12', prevStatus: 'draft',
    hasPrevAttendance: true, deadlineDay: 7, deadlineDate: '2027-01-07', alertActive: true,
    paidLeaveNotice: { deadline: '2027-07-04', remaining: 5, required: 5 }, // 2026-07-05 に 10 日付いた
  });
  shop.approveMonth(ICHIRO, '2026-12');
  const next = gate();
  assert.deepEqual([next.prevStatus, next.alertActive], ['approved', false]);
});

test('シフトの一覧（管理者）: 全員の分を、読めた内容とセルの文字のまま返す。シートのない月・おかしな年月も分かる', () => {
  const shop = createShop();
  addHanako(shop);
  shop.shift('2026-12', { [NAME]: { 1: '10:00-19:00', 2: '有給' }, [HANAKO_NAME]: { 1: '休', 2: '11:00-20:00（仮）' } });
  const monthly = (year, month) => shop.admin('shifts/monthly', {}, { year, month });
  const { exists, shifts } = monthly('2026', '12').data;
  assert.equal(exists, true);
  const plain = JSON.parse(JSON.stringify(shifts)).filter(s => ['2026-12-01', '2026-12-02'].includes(s.date));
  assert.deepEqual(plain, [
    { staffId: ICHIRO, staffName: NAME, date: '2026-12-01', startTime: '10:00', endTime: '19:00', isOff: false, isTentative: false, rawCell: '10:00-19:00' },
    { staffId: HANAKO, staffName: HANAKO_NAME, date: '2026-12-01', isOff: true, isTentative: false, rawCell: '休' },
    { staffId: ICHIRO, staffName: NAME, date: '2026-12-02', isOff: true, isPaidLeave: true, isTentative: false, rawCell: '有給' },
    { staffId: HANAKO, staffName: HANAKO_NAME, date: '2026-12-02', startTime: '11:00', endTime: '20:00', isOff: false, isTentative: true, rawCell: '11:00-20:00（仮）' },
  ]);
  assert.deepEqual(monthly('2027', '2').data, { exists: false, shifts: [] });
  for (const [year, month] of [['', '12'], ['2026', ''], ['2026', '13'], ['2026', '-1']]) assert.equal(monthly(year, month).success, false, `${year} ${month}`);
});

test('シフトの一覧（スタッフ）: 承認済みの有給の日は、シフト表に書いていなくても「有給」として返す。ほかの月の有給は入れない', () => {
  const shop = createShop();
  shop.shift('2026-12', { [NAME]: { 1: '10:00-19:00' } });
  shop.paidLeave(ICHIRO, '2026-12-24');
  shop.paidLeave(ICHIRO, '2026-11-24');
  shop.paidLeave(ICHIRO, '2026-12-25', 'rejected');
  const mine = (year, month, staffId = ICHIRO) => shop.staff('shifts/staff-month', undefined, { staffId, year, month });
  const { exists, shifts } = mine('2026', '12').data;
  assert.equal(exists, true);
  assert.deepEqual(shifts.filter(s => s.isPaidLeave), [
    { staffId: ICHIRO, staffName: '', date: '2026-12-24', isOff: true, isPaidLeave: true, isTentative: false, rawCell: '有給' },
  ]);
  assert.deepEqual(mine('2027', '2').data, { exists: false, shifts: [], outsideDates: [] });
  for (const args of [['', '12'], ['2026', ''], ['2026', '13'], ['2026', '-1'], ['2026', '12', '']]) assert.equal(mine(...args).success, false, args.join(' '));
});

test('シフトの一覧（スタッフ）: 入社日より前・退職日より後の日は、予定が書いてあっても返さず、在籍していない日として返す', () => {
  const shop = createShop({ now: '2026-12-31 12:00' });
  shop.shift('2026-12', { [NAME]: weekdays('2026-12', '10:00-19:00') });
  shop.paidLeave(ICHIRO, '2026-12-08');
  const mine = values => {
    shop.setStaff(ICHIRO, values);
    const { shifts, outsideDates } = shop.staff('shifts/staff-month', undefined, { staffId: ICHIRO, year: 2026, month: 12 }).data;
    return [shifts, outsideDates.map(date => ({ date }))].map(days => days.map(d => Number(d.date.slice(8))));
  };
  const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
  assert.deepEqual(mine({ hire_date: '2026-12-10', retire_date: '2026-12-16' }), [range(10, 16), [...range(1, 9), ...range(17, 31)]]);
  assert.deepEqual(mine({ hire_date: '2026-12-29', retire_date: '' }), [[29, 30, 31], range(1, 28)]);
  assert.deepEqual(mine({ hire_date: '', retire_date: '2026-12-01' }), [[1], range(2, 31)]);
  assert.deepEqual(mine({ hire_date: '2026-12-01', retire_date: '2026-12-31' })[1], []);
});

test('中身を消しただけの空の行は、一覧にも件数にも入れない。空の行より下にいる人も、ログインやパスワードの変更ができる', () => {
  const shop = createShop({ now: '2026-12-05 12:00' });
  addHanako(shop);
  shop.work('2026-11', HANAKO, { 4: ['10:00', '19:00'] });
  shop.work('2026-12', HANAKO, { 5: ['10:00', ''] });
  shop.application(HANAKO, '2026-11-04', 'overtime', 'rejected');
  shop.paidLeave(HANAKO, '2026-12-24');
  shop.approveMonth(HANAKO, '2026-10');
  const offDays = [{ date: '2027-02-03', status: 'pending' }];
  assert.equal(shop.staff('shift-requests/submit', { staffId: HANAKO, targetYearMonth: '2027-02', offDays }).success, true);
  const lists = () => ['dashboard/summary', 'staff', 'admins', 'applications/list', 'paid-leave/all', 'paid-leave/overview', 'shift-requests/list', 'submissions/list']
    .map(path => shop.admin(path));
  const before = lists();
  assert.ok(before.every(r => r.success));
  for (const sheet of ['スタッフマスター', '管理者', '勤怠申請', '有給休暇', '希望休申請', '月次提出', '有給付与履歴', '勤怠_202611', '勤怠_202612']) {
    const [head, ...table] = shop.gas.values(sheet);
    // ハッシュは「+」で始まることがある。数式とみなされないように、文字として書き直す
    const rows = table.map(row => row.map((v, i) => (v && /ハッシュ|ソルト/.test(head[i]) ? `'${v}` : v)));
    shop.gas.setSheet(sheet, [head, head.map(() => ''), head.map((_, i) => (i === 1 ? ' ' : '')), ...rows]);
  }
  assert.deepEqual(lists(), before);

  const hashes = () => shop.gas.rows('スタッフマスター').map(r => r['パスワードハッシュ']);
  const old = hashes();
  const change = oldPassword => shop.staff('password/change', { email: ' Hanako@Example.com', oldPassword, newPassword: 'password-2' });
  assert.equal(shop.admin('staff/update', { staffId: HANAKO, password: 'password-1' }).success, true);
  assert.equal(change('password-1').success, true);
  assert.deepEqual(hashes().slice(0, 3), old.slice(0, 3)); // ほかの行には書かない
  assert.notEqual(hashes()[3], old[3]);
  assert.equal(shop.staff('auth', { email: 'hanako@example.com', password: 'password-2' }).success, true);
});

test('月次提出: 提出すると管理者へメールで知らせる。断ったときは知らせない。いない人・月のない提出は断る', () => {
  const shop = createShop({ now: '2026-12-01 09:00' });
  shop.work('2026-11', ICHIRO, weekdays('2026-11', ['10:00', '19:00']));
  const submit = (staffId, yearMonth) => shop.staff('submissions/submit', { staffId, yearMonth });
  for (const [staffId, yearMonth] of [['S999999', '2026-11'], ['', '2026-11'], [ICHIRO, ''], [ICHIRO, '2026-10']]) {
    const res = submit(staffId, yearMonth);
    assert.deepEqual([res.success, !!res.error], [false, true], `${staffId} ${yearMonth}`);
  }
  assert.equal(shop.gas.mails.length, 0);
  assert.equal(submit(ICHIRO, '2026-11').success, true);
  assert.deepEqual(shop.gas.mails.map(m => m.to), ['admin@example.com']);
  assert.match(shop.gas.mails[0].subject, /試験 一郎.*2026/);
});

test('月次提出: 前の月・次の月の記録もれは、この月の提出を止めない', () => {
  const shop = createShop({ now: '2026-12-08 12:00' });
  // 11/30（月）と 12/1 からの週は、どちらの月にもかかる。10 月の終わりと 12 月の初めに、記録のない予定がある
  shop.shift('2026-10', { [NAME]: { 30: '10:00-19:00', 31: '10:00-19:00' } });
  shop.shift('2026-11', { [NAME]: weekdays('2026-11', '10:00-19:00') });
  shop.shift('2026-12', { [NAME]: { 1: '10:00-19:00', 2: '10:00-19:00' } });
  shop.work('2026-11', ICHIRO, weekdays('2026-11', ['10:00', '19:00']));
  assert.deepEqual(shop.staff('submissions/submit', { staffId: ICHIRO, yearMonth: '2026-11' }), { success: true });
  assert.match(shop.staff('submissions/submit', { staffId: ICHIRO, yearMonth: '2026-10' }).error, /出勤の記録が 1 日もありません/);
});

test('希望休の一覧: 人と月ごとにまとめて、日付の順に返す。審査の結果はスタッフへメールで知らせる', () => {
  const shop = createShop({ now: '2026-12-05 09:00' });
  addHanako(shop);
  const submit = (staffId, targetYearMonth, dates, remarks) =>
    shop.staff('shift-requests/submit', { staffId, targetYearMonth, remarks, offDays: dates.map(date => ({ date, status: 'pending' })) });
  assert.equal(submit(ICHIRO, '2027-02', ['2027-02-20', '2027-02-03'], '家の用事').success, true);
  assert.equal(submit(HANAKO, '2027-02', ['2027-02-10'], '').success, true);
  shop.gas.mails.length = 0;
  shop.now('2026-12-06 09:00');
  const review = (date, status, more) => shop.admin('shift-requests/review-day', { staffId: ICHIRO, targetYearMonth: '2027-02', date, status, reviewedBy: '管理 花', ...more });
  assert.equal(review('2027-02-20', 'rejected', { rejectionReason: 'ほかの人が休みます' }).success, true);
  assert.equal(review('2027-02-03', 'approved').success, true);

  const list = params => shop.admin('shift-requests/list', {}, params).data;
  const mine = {
    id: `SR-${ICHIRO}-2027-02`, staffId: ICHIRO, staffName: NAME, targetYearMonth: '2027-02', remarks: '家の用事', submittedAt: '2026-12-05T00:00:00.000Z',
    offDays: [
      { date: '2027-02-03', status: 'approved', reviewedAt: '2026-12-06T00:00:00.000Z', reviewedBy: '管理 花' },
      { date: '2027-02-20', status: 'rejected', reviewedAt: '2026-12-06T00:00:00.000Z', reviewedBy: '管理 花', rejectionReason: 'ほかの人が休みます' },
    ],
  };
  const plain = value => JSON.parse(JSON.stringify(value)); // 画面に届く形（値のない項目は送られない）
  assert.deepEqual(plain(list({ staffId: ICHIRO })), [mine]);
  assert.deepEqual(plain(list({ targetYearMonth: '2027-02' })).map(g => [g.staffId, g.offDays.map(d => [d.date, d.status])]),
    [[ICHIRO, [['2027-02-03', 'approved'], ['2027-02-20', 'rejected']]], [HANAKO, [['2027-02-10', 'pending']]]]);
  assert.deepEqual(list({ targetYearMonth: '2027-03' }), []);

  assert.deepEqual(shop.gas.mails.map(m => [m.to, m.subject]), [
    ['ichiro@example.com', '【希望休】2027-02-20 の希望が 却下 されました'],
    ['ichiro@example.com', '【希望休】2027-02-03 の希望が 承認 されました'],
  ]);
  assert.match(shop.gas.mails[0].body, /試験 一郎さん[\s\S]*却下理由: ほかの人が休みます/);
  assert.doesNotMatch(shop.gas.mails[1].body, /却下/);
});

test('ホーム: 今日の勤怠と、確認を待っている件数。シフト表の「有給」も、開いたときに反映する', () => {
  const shop = createShop({ now: '2026-12-10 12:00' });
  shop.setStaff(ICHIRO, { hire_date: '2026-09-01', paid_leave_balance: 5 });
  addHanako(shop, { hire_date: '2026-09-01', paid_leave_balance: 5 });
  shop.work('2026-12', ICHIRO, { 9: ['10:00', '19:00'], 10: ['10:00', ''] });
  shop.application(ICHIRO, '2026-12-08', 'overtime', 'pending', { overtimeMinutes: 30 });
  shop.application(HANAKO, '2026-12-08', 'overtime', 'pending', { overtimeMinutes: 30 });
  shop.application(ICHIRO, '2026-12-07', 'overtime', 'approved', { overtimeMinutes: 30 });
  shop.gas.appendRow('月次提出', [ICHIRO, NAME, '2026-11', '承認待ち', '2026-12-01T00:00:00.000Z', '', '', '', '']);
  shop.approveMonth(ICHIRO, '2026-10');
  for (const day of ['24', '25', '28']) shop.paidLeave(HANAKO, `2026-12-${day}`, 'pending');
  shop.paidLeave(HANAKO, '2026-12-29');
  shop.shift('2026-12', { [NAME]: { 21: '有給' } });
  shop.now('2026-12-05 09:00');
  for (const [staffId, dates] of [[ICHIRO, ['2027-02-03', '2027-02-04']], [HANAKO, ['2027-02-10']]]) {
    assert.equal(shop.staff('shift-requests/submit', { staffId, targetYearMonth: '2027-02', offDays: dates.map(date => ({ date, status: 'pending' })) }).success, true);
  }
  assert.equal(shop.admin('shift-requests/review-day', { staffId: HANAKO, targetYearMonth: '2027-02', date: '2027-02-10', status: 'approved' }).success, true);
  shop.now('2026-12-10 12:00');

  const { staff, today, counts } = shop.admin('dashboard/summary').data;
  assert.deepEqual(staff, [
    { staffId: ICHIRO, email: 'ichiro@example.com', name: NAME, status: 'active' },
    { staffId: HANAKO, email: 'hanako@example.com', name: HANAKO_NAME, status: 'active' },
  ]);
  assert.deepEqual([today[ICHIRO].status, today[HANAKO].status], ['working', 'not_started']);
  assert.deepEqual(today[ICHIRO].records.map(r => [r.type, r.time]), [['clock_in', '2026-12-10T01:00:00.000Z']]);
  assert.deepEqual(counts, { pendingApplications: 2, pendingSubmissions: 1, pendingPaidLeave: 3, pendingShiftRequests: 1, paidLeaveRecount: 0 });
  assert.equal(shop.gas.rows('スタッフマスター')[0]['有給残日数'], 4); // シフト表の 12/21
});

test('スタッフの詳細: 登録した内容と、前の給与条件を古い順に返す', () => {
  const shop = createShop({ now: '2026-12-10 12:00' });
  addHanako(shop, { monthly_salary: 230000 });
  const history = { staff_id: ICHIRO, transportation: 5000, changed_at: '', changed_by: '' };
  shop.addRow(['SHEETS.PAY_HISTORY', 'PAY_HISTORY_HEADERS'], { ...history, until_month: '2026-08', monthly_salary: 250000, standard_monthly: 260000, employment_enrollment: '未加入' });
  shop.addRow(['SHEETS.PAY_HISTORY', 'PAY_HISTORY_HEADERS'], { ...history, until_month: '2026-05', monthly_salary: 240000, standard_monthly: '', employment_enrollment: '' });
  shop.setStaff(ICHIRO, { transportation: 6000, retire_date: '2027-03-31', hire_date: '2026-09-01', paid_leave_balance: 3 });
  const detail = staffId => shop.admin('staff/detail', {}, { staffId });
  assert.deepEqual(detail(ICHIRO).data, {
    staffId: ICHIRO, email: 'ichiro@example.com', name: NAME, monthlySalary: 260000, transportation: 6000,
    standardMonthly: 260000, employmentEnrollment: '', retireDate: '2027-03-31',
    payHistory: [
      { untilMonth: '2026-05', monthlySalary: 240000, transportation: 5000, standardMonthly: '', employmentEnrollment: '' },
      { untilMonth: '2026-08', monthlySalary: 250000, transportation: 5000, standardMonthly: 260000, employmentEnrollment: '未加入' },
    ],
    hireDate: '2026-09-01', paidLeaveBalance: 3, paidLeaveBalanceText: '3 日', leaveNeedsRecount: false, status: 'active', birthDate: '1995-04-10',
  });
  assert.deepEqual([detail(HANAKO).data.monthlySalary, detail(HANAKO).data.payHistory], [230000, []]);
  assert.equal(detail('S999999').error, 'スタッフが見つかりません');
  assert.equal(detail('').success, false);
});

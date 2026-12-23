// 打刻と出勤簿の保存の、細かい場合のテスト。期待値は手計算。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createShop, hasMessage, normalNovember, weekdays, ICHIRO, HANAKO } from './shop.mjs';
import { failEverywhere } from './faults.mjs';

const NAME = '試験 一郎';
const clock = (shop, type, timestamp) => shop.staff('clock', { staffId: ICHIRO, type, timestamp });
const save = (shop, rows, more = {}) => shop.staff('attendance/bulk-save', { staffId: ICHIRO, year: 2026, month: 12, rows, ...more });
const adminSave = (shop, rows) => shop.admin('attendance/bulk-save', { staffId: ICHIRO, year: 2026, month: 12, editorRole: 'admin', reason: '打刻もれ', rows });
/** 12 月の勤怠シートの、行の全部と 1 日分。 */
const attendance = shop => shop.gas.rows('勤怠_202612').filter(r => r['日付']);
const dayOf = (shop, day) => attendance(shop).find(r => r['日付'].startsWith(`2026-12-${String(day).padStart(2, '0')}`));
const history = shop => shop.gas.rows('編集履歴').filter(r => r['日付']);
const hanako = { staff_id: HANAKO, name: '見本 花子', email: 'hanako@example.com', hire_date: '2026-06-01' };
/** 出勤簿の画面が、何も入っていない日について送ってくる値。 */
const EMPTY = { clockIn: '', clockOut: '', breakMinutes: 0, breakMinutesIsManual: false, remarks: '' };

/** シートの列を、逆の順番に並べ替える。 */
const reverseColumns = (shop, name) => shop.gas.setSheet(name, shop.gas.values(name).map(row => [...row].reverse()));

// ---- 打刻 ----

test('打刻: 日付が変わる境目では、サーバーの日付と時刻で記録する', () => {
  const shop = createShop({ now: '2026-12-10 00:01' });
  assert.equal(clock(shop, 'clock_in', '2026-12-09T23:59:00+09:00').success, true); // 端末の時計が 2 分遅れている
  assert.equal(dayOf(shop, 10)['出勤'], '2026-12-10 00:01');
});

test('打刻: 出勤・退勤で書く行の中身。返事には、今日の状態と前月の提出の案内が入る', () => {
  const shop = createShop();
  shop.work('2026-11', ICHIRO, { 30: ['10:00', '19:00'] });
  shop.now('2026-12-10 10:00');
  const gate = { prevYearMonth: '2026-11', prevStatus: 'draft', alertActive: true };
  const reply = clock(shop, 'clock_in');
  assert.deepEqual([reply.today.status, { ...reply.gate, ...gate }], ['working', reply.gate]);
  const row = {
    '日付': '2026-12-10 00:00', 'スタッフID': ICHIRO, '氏名': NAME, '出勤': '2026-12-10 10:00', '退勤': '', '退勤区分': '',
    '休憩分': 0, '休憩手動': false, '実労働分': 0, '遅刻分': 0, '早退分': 0, '休日': false, '備考': '', '入力方法': '打刻',
  };
  assert.deepEqual(attendance(shop), [row]);
  shop.now('2026-12-10 16:01'); // 6 時間を 1 分超えたので、休憩は 45 分
  assert.equal(clock(shop, 'clock_out').success, true);
  assert.deepEqual(attendance(shop), [{ ...row, '退勤': '2026-12-10 16:01', '退勤区分': '通常', '休憩分': 45, '実労働分': 316 }]);
});

test('打刻: 人か種別が足りない・いない人・提出済みの月（1 月）は断り、何も書かない', () => {
  const shop = createShop({ now: '2027-01-05 10:00' });
  const send = body => shop.staff('clock', body).error;
  assert.match(send({ type: 'clock_in' }), /必須項目/);
  assert.match(send({ staffId: ICHIRO }), /必須項目/);
  assert.match(send({ staffId: ICHIRO, type: 'break_start' }), /不正な打刻種別/);
  assert.match(send({ staffId: 'S999999', type: 'clock_in' }), /スタッフが見つかりません/);
  shop.approveMonth(ICHIRO, '2027-01');
  assert.match(send({ staffId: ICHIRO, type: 'clock_in' }), /提出済みのため打刻できません/);
  assert.deepEqual(shop.gas.rows('勤怠_202701') ?? [], []);
});

test('打刻: 端末の時計のずれが 5 分までなら、押したときの端末の時刻で記録する', () => {
  for (const [timestamp, recorded] of [['09:55', '09:55'], ['09:54', '10:00'], ['10:05', '10:05'], ['10:06', '10:00'], ['', '10:00']]) {
    const shop = createShop({ now: '2026-12-10 10:00' });
    clock(shop, 'clock_in', timestamp && `2026-12-10T${timestamp}:00+09:00`);
    assert.equal(dayOf(shop, 10)['出勤'], '2026-12-10 ' + recorded, timestamp);
  }
});

test('打刻: 秒は切り捨てて記録する。画面には本人のその日の状態だけを返す', () => {
  const shop = createShop();
  shop.addStaff(hanako);
  shop.shift('2026-12', { '試験 一郎': weekdays('2026-12', '10:00-19:00') });
  const today = staffId => shop.staff('attendance/today', undefined, { staffId }).data;
  const clock = (staffId, type, now, timestamp) => { shop.now(now); return shop.staff('clock', { staffId, type, timestamp }); };
  shop.work('2026-12', ICHIRO, { 9: ['10:00', '19:00'] }); // 前の日
  assert.equal(today(ICHIRO).status, 'not_started');
  clock(ICHIRO, 'clock_in', '2026-12-10 10:00', '2026-12-10T01:00:50.000Z');
  assert.deepEqual([today(ICHIRO).status, today(HANAKO).status], ['working', 'not_started']);
  clock(ICHIRO, 'clock_out', '2026-12-10 19:00', '2026-12-10T10:00:10.000Z');
  assert.deepEqual([today(ICHIRO).status, today(ICHIRO).records.map(r => [r.type, r.time]), today(HANAKO).status],
    ['finished', [['clock_in', '2026-12-10T01:00:00.000Z'], ['clock_out', '2026-12-10T10:00:00.000Z']], 'not_started']);
  assert.equal(shop.payroll('2026-12').slip.workMinutes, 960); // 2 日
});

test('打刻: 備考だけの日にも出勤を打刻できる。手動で入れた休憩は、退勤しても変わらない', () => {
  const shop = createShop({ now: '2026-12-10 09:00' });
  save(shop, [{ date: '2026-12-10', clockIn: '', clockOut: '', remarks: '午後は研修' }]);
  assert.match(clock(shop, 'clock_out').error, /出勤打刻が記録されていません/);
  shop.now('2026-12-10 10:00');
  assert.equal(clock(shop, 'clock_in').success, true);
  const row = () => [dayOf(shop, 10)['出勤'], dayOf(shop, 10)['退勤'], dayOf(shop, 10)['休憩分'], dayOf(shop, 10)['実労働分'], dayOf(shop, 10)['備考']];
  assert.deepEqual(row(), ['2026-12-10 10:00', '', 0, 0, '午後は研修']);
  shop.gas.evaluate('getAttendanceSheet(2026, 12).getRange(2, 7, 1, 2).setValues([[30, true]])');
  shop.now('2026-12-10 19:00');
  assert.equal(clock(shop, 'clock_out').success, true);
  assert.deepEqual(row(), ['2026-12-10 10:00', '2026-12-10 19:00', 30, 510, '午後は研修']);
});

test('打刻: 退勤の前から残っていた「休憩手動」の印では、休憩を 0 分にしない', () => {
  const clockOut = (breakMinutes, manual = true) => {
    const shop = createShop({ now: '2026-12-10 19:00' });
    shop.work('2026-12', ICHIRO, { 10: ['10:00', '', breakMinutes, '', manual] });
    assert.equal(clock(shop, 'clock_out').success, true);
    const row = dayOf(shop, 10);
    return [row['休憩分'], row['休憩手動'], row['実労働分']];
  };
  assert.deepEqual(clockOut(0), [60, false, 480]);
  assert.deepEqual(clockOut(''), [60, false, 480]);
  assert.deepEqual(clockOut(30, false), [60, false, 480]);
  assert.deepEqual(clockOut(30), [30, true, 510]); // 手で入れた休憩は、そのまま使う
  assert.deepEqual(clockOut('30分').slice(0, 2), ['30分', true]); // 読めない休憩は、消さずに残す（給与計算で知らせる）
});

test('打刻・保存: 同じ日に 2 人が書いても、ほかの人の行は変わらない', () => {
  const shop = createShop({ now: '2026-12-10 09:00' });
  shop.addStaff({ staff_id: HANAKO, name: '見本 花子', email: 'hanako@example.com', hire_date: '2026-06-01' });
  const punch = (now, staffId, type) => {
    shop.now('2026-12-10 ' + now);
    assert.equal(shop.staff('clock', { staffId, type }).success, true);
  };
  punch('09:00', HANAKO, 'clock_in');
  punch('10:00', ICHIRO, 'clock_in');
  punch('19:00', ICHIRO, 'clock_out');
  punch('19:30', HANAKO, 'clock_out');
  const rows = () => shop.gas.rows('勤怠_202612').map(r => [r['氏名'], r['出勤'].slice(11), r['退勤'].slice(11), r['実労働分']]);
  assert.deepEqual(rows(), [['見本 花子', '09:00', '19:30', 570], ['試験 一郎', '10:00', '19:00', 480]]);
  for (const [staffId, clockOut] of [[ICHIRO, '18:00'], [HANAKO, '18:30']]) {
    assert.equal(save(shop, [{ date: '2026-12-10', clockIn: '10:00', clockOut }], { staffId }).success, true);
  }
  assert.deepEqual(rows(), [['見本 花子', '10:00', '18:30', 465], ['試験 一郎', '10:00', '18:00', 435]]);
});

test('打刻・保存: 提出済み・承認済みの月は、スタッフが変えられない', () => {
  for (const status of ['承認待ち', '承認']) {
    const shop = createShop({ now: '2026-12-31 10:00' });
    shop.gas.appendRow('月次提出', [ICHIRO, '', '2026-12', status, '2026-12-31T00:00:00.000Z', '', '', '', '']);
    assert.match(clock(shop, 'clock_in').error, /提出済み/);
    assert.match(save(shop, [{ date: '2026-12-09', clockIn: '10:00', clockOut: '19:00' }]).error, /提出済み/);
    assert.equal(shop.gas.hasSheet('勤怠_202612') && !!dayOf(shop, 9), false);
  }
});

test('勤怠の読み取り: 本人のその月の分だけを、日付順に返す。時刻・休憩・実労働も正しい', () => {
  const shop = createShop();
  shop.addStaff(hanako);
  shop.work('2026-11', ICHIRO, { 10: ['10:00', '19:30', 60, '研修'], 4: ['09:00', '18:00', 45, '', true] });
  shop.work('2026-11', HANAKO, { 5: ['11:00', '20:00'] });
  shop.work('2026-12', ICHIRO, { 1: ['10:00', '19:00'] });
  const get = (staffId, month) => shop.staff('attendance', undefined, { staffId, year: 2026, month }).data;
  const show = r => [r.staffId, r.date, r.clockIn, r.clockOut, r.breakMinutes, r.workMinutes, r.remarks];
  assert.deepEqual(get(ICHIRO, 11).map(show), [
    [ICHIRO, '2026-11-04', '2026-11-04T00:00:00.000Z', '2026-11-04T09:00:00.000Z', 45, 495, ''],
    [ICHIRO, '2026-11-10', '2026-11-10T01:00:00.000Z', '2026-11-10T10:30:00.000Z', 60, 510, '研修'],
  ]);
  assert.deepEqual([get(HANAKO, 11).map(show), get(ICHIRO, 12).length, get(ICHIRO, 10)], [[[HANAKO, '2026-11-05', '2026-11-05T02:00:00.000Z', '2026-11-05T11:00:00.000Z', 60, 480, '']], 1, []]);
});

// ---- 出勤簿の保存 ----

test('保存: まだ来ていない出勤・おかしな時刻や休憩・ない日付は受け付けず、何も書かない', () => {
  const shop = createShop({ now: '2026-12-10 12:00' });
  const cases = [
    [{ clockIn: '12:01' }, /出勤の時刻がまだ来ていません/],
    [{ clockOut: '12:01' }, /退勤の時刻がまだ来ていません/],
    [{ clockIn: '09:00', clockOut: '12:01' }, /退勤の時刻がまだ来ていません/],
    [{ clockIn: '25:00', clockOut: '11:00' }, /時刻の形式/],
    [{ clockIn: '10:00', clockOut: '9:00' }, /時刻の形式/],
    [{ clockIn: '09:00', clockOut: '09:00' }, /同じ時刻/],
    [{ clockIn: '09:00', clockOut: '12:00', breakMinutes: 30.5, breakMinutesIsManual: true }, /休憩は/],
    [{ clockIn: '09:00', clockOut: '12:00', breakMinutes: 180, breakMinutesIsManual: true }, /休憩は/], // 3 時間すべて休憩
    [{ date: '2026-12-32', clockIn: '09:00' }, /この月にない日付/],
    [{ date: '2026-11-30', clockIn: '09:00' }, /この月にない日付/],
  ];
  for (const [row, message] of cases) {
    // 正しい日と一緒に送っても、どちらも保存しない
    assert.match(save(shop, [{ date: '2026-12-09', clockIn: '10:00', clockOut: '19:00' }, { date: '2026-12-10', ...row }]).error, message, JSON.stringify(row));
  }
  assert.match(save(shop, [{ date: '2026-11-31', clockIn: '09:00' }], { month: 11 }).error, /この月にない日付/);
  assert.match(save(shop, [{ date: '2026-12-09', clockIn: '09:00' }], { staffId: 'S999999' }).error, /スタッフが見つかりません/);
  assert.equal((shop.gas.hasSheet('勤怠_202612') ? shop.gas.rows('勤怠_202612') : []).filter(r => r['日付']).length, 0);
  assert.equal(save(shop, [{ date: '2026-12-10', clockIn: '12:00' }]).success, true); // いまの時刻ちょうど
  assert.equal(save(shop, [{ date: '2026-11-30', clockIn: '10:00', clockOut: '19:00' }], { month: 11 }).success, true); // 月末の日
});

test('保存: 翌日の退勤は 5 時ちょうどまで。まだ来ていない翌日の時刻は受け付けない', () => {
  const shop = createShop({ now: '2026-12-10 23:00' });
  const night = (date, clockOut) => save(shop, [{ date, clockIn: '18:00', clockOut }]);
  assert.equal(night('2026-12-08', '05:00').success, true);
  assert.deepEqual([dayOf(shop, 8)['退勤'], dayOf(shop, 8)['実労働分']], ['2026-12-09 05:00', 600]);
  assert.match(night('2026-12-08', '05:01').error, /退勤が出勤より前/);
  assert.match(night('2026-12-10', '00:30').error, /退勤の時刻がまだ来ていません/);
  assert.equal(night('2026-12-10', '23:00').success, true); // いまの時刻ちょうどは保存できる
});

test('休憩: 拘束 6 時間までは 0 分、8 時間 45 分までは 45 分、それより長ければ 60 分', () => {
  const shop = createShop();
  const breakOf = clockOut => {
    assert.equal(save(shop, [{ date: '2026-12-09', clockIn: '10:00', clockOut }]).success, true);
    return [dayOf(shop, 9)['休憩分'], dayOf(shop, 9)['実労働分']];
  };
  assert.deepEqual(['16:00', '16:01', '18:45', '18:46'].map(breakOf), [[0, 360], [45, 316], [45, 480], [60, 466]]);
});

test('保存: 人・年・月・内容のどれかが足りない依頼は断る。前後の空白は無視し、日付の後ろに時刻があるものは受け付けない', () => {
  const shop = createShop();
  const day = { date: '2026-12-09', clockIn: '10:00', clockOut: '19:00' };
  for (const more of [{ staffId: '' }, { staffId: undefined }, { year: 0 }, { month: 0 }, { month: 13 }, { month: undefined }, { rows: undefined }, { rows: day }]) {
    assert.match(save(shop, [day], more).error, /パラメータが不正または不足/, JSON.stringify(more));
  }
  assert.match(save(shop, [{ ...day, date: '2026-12-09T00:00' }]).error, /日付/);
  assert.deepEqual(attendance(shop), []);
  assert.equal(save(shop, [{ ...day, clockIn: ' 10:00 ', clockOut: '19:00 ', remarks: ' 早番 ' }]).data.saved, 1);
  assert.deepEqual(attendance(shop), [{
    '日付': '2026-12-09 00:00', 'スタッフID': ICHIRO, '氏名': NAME, '出勤': '2026-12-09 10:00', '退勤': '2026-12-09 19:00', '退勤区分': '通常',
    '休憩分': 60, '休憩手動': false, '実労働分': 480, '遅刻分': 0, '早退分': 0, '休日': false, '備考': '早番', '入力方法': '手動入力',
  }]);
  // 1 月（翌年）・12 月とも保存できる
  shop.now('2027-01-10 12:00');
  assert.equal(save(shop, [{ ...day, date: '2027-01-09' }], { year: 2027, month: 1 }).data.saved, 1);
});

test('保存: 確定した月は断る。スタッフには管理者への連絡を、管理者には確定の取り消しを案内する。直した日時も履歴に残る', () => {
  const shop = createShop();
  normalNovember(shop);
  assert.equal(shop.finalize('2026-11').success, true);
  const november = { staffId: ICHIRO, year: 2026, month: 11, rows: [{ date: '2026-11-04', clockIn: '10:00', clockOut: '20:00' }] };
  assert.match(shop.admin('attendance/bulk-save', { ...november, editorRole: 'admin', reason: '打刻もれ' }).error, /確定済みのため.*確定を取り消して/);
  assert.match(shop.staff('attendance/bulk-save', november).error, /提出済みのため編集できません/);
  shop.setCell('月次提出', 1, 'ステータス', '下書き'); // シートで提出の状態を書き換えても、確定した月は直せない
  assert.match(shop.staff('attendance/bulk-save', november).error, /確定済みです。直したいときは、管理者に連絡/);
  assert.equal(adminSave(shop, [{ date: '2026-12-09', clockIn: '10:00' }]).success, true);
  assert.deepEqual(history(shop).map(r => r['編集日時']), ['2026-12-10T03:00:00.000Z']);
});

test('保存: 出勤だけ・休憩だけ・備考だけの直しも保存する', () => {
  const shop = createShop();
  const row = () => ['出勤', '退勤', '休憩分', '実労働分', '備考'].map(key => String(dayOf(shop, 9)[key]).replace('2026-12-09 ', ''));
  const day = { date: '2026-12-09', clockIn: '10:00', clockOut: '19:00' };
  const steps = [
    [day, ['10:00', '19:00', '60', '480', '']],
    [{ ...day, clockIn: '10:30', breakMinutes: 5, breakMinutesIsManual: false }, ['10:30', '19:00', '45', '465', '']], // 手動でなければ、送られた分数は使わない
    [{ ...day, clockIn: '10:30', breakMinutes: 45, breakMinutesIsManual: true }, ['10:30', '19:00', '45', '465', '']],
    [{ ...day, clockIn: '10:30', breakMinutes: 30, breakMinutesIsManual: true }, ['10:30', '19:00', '30', '480', '']],
    [{ ...day, clockIn: '10:30' }, ['10:30', '19:00', '45', '465', '']],
    [{ ...day, clockIn: '10:30', remarks: '電車の遅れ' }, ['10:30', '19:00', '45', '465', '電車の遅れ']],
  ];
  for (const [input, expected] of steps) {
    assert.deepEqual(save(shop, [input]).data, { saved: 1 });
    assert.deepEqual(row(), expected);
  }
  assert.deepEqual(save(shop, [steps[5][0]]).data, { saved: 0 });
});

test('保存: 新しい行の氏名は本人のもの。出勤だけの日の時刻を直しても、履歴に残る', () => {
  const shop = createShop({ now: '2026-12-10 12:00' });
  shop.addStaff({ staff_id: HANAKO, name: '見本 花子', email: 'hanako@example.com', hire_date: '2026-06-01' });
  const hanako = clockIn => save(shop, [{ date: '2026-12-10', clockIn }], { staffId: HANAKO });
  hanako('10:10');
  assert.deepEqual(shop.gas.rows('勤怠_202612').map(r => [r['スタッフID'], r['氏名'], r['実労働分']]), [[HANAKO, '見本 花子', 0]]);
  hanako('10:00');
  assert.deepEqual(shop.gas.rows('編集履歴').filter(r => r['日付']).map(r => [r['スタッフID'], r['フィールド'], r['旧値'], r['新値'], r['編集者']]),
    [[HANAKO, '出勤', '10:10', '10:00', '見本 花子']]);
});

test('保存: 備考だけを直したときは、時刻・休憩・入力方法に触らない', () => {
  const shop = createShop();
  shop.work('2026-12', ICHIRO, { 8: ['', '19:00'], 9: ['10:00', '19:00', 60, '', true] });
  shop.setCell('勤怠_202612', 1, '出勤', '10時');
  shop.setCell('勤怠_202612', 2, '休憩分', '30分');
  assert.deepEqual(save(shop, [
    { date: '2026-12-08', ...EMPTY, clockOut: '19:00', remarks: '研修', before: { ...EMPTY, clockOut: '19:00' } },
    { date: '2026-12-09', ...EMPTY, clockIn: '10:00', clockOut: '19:00', breakMinutesIsManual: true, remarks: '研修' },
  ]).data, { saved: 2 });
  const cells = day => ['出勤', '休憩分', '休憩手動', '入力方法', '備考'].map(key => dayOf(shop, day)[key]);
  assert.deepEqual(cells(8), ['10時', 60, false, '打刻', '研修']);
  assert.deepEqual(cells(9), ['2026-12-09 10:00', '30分', true, '打刻', '研修']);
  assert.deepEqual(history(shop).map(r => r['フィールド']), ['備考', '備考']);
});

test('保存: シートに「10時」のような文字が入っている日も、画面から直せる', () => {
  const shop = createShop();
  shop.work('2026-12', ICHIRO, { 8: ['', '19:00'], 9: ['', ''] });
  shop.setCell('勤怠_202612', 1, '出勤', '10時');
  shop.setCell('勤怠_202612', 2, '出勤', '１０：００');
  shop.setCell('勤怠_202612', 2, '退勤', '19:00頃');
  const res = save(shop, [
    { date: '2026-12-08', clockIn: '10:00', clockOut: '19:00', before: { ...EMPTY, clockOut: '19:00' } },
    { date: '2026-12-09', clockIn: '10:00', clockOut: '19:00', before: EMPTY }, // 読めない文字は、画面では空に見える
  ]);
  assert.deepEqual(res.data, { saved: 2 });
  for (const day of [8, 9]) {
    const row = dayOf(shop, day);
    assert.deepEqual([row['出勤'].slice(11), row['退勤'].slice(11), row['実労働分']], ['10:00', '19:00', 480]);
  }
  assert.deepEqual(history(shop).filter(r => r['フィールド'] === '出勤').map(r => r['旧値']), ['10時', '１０：００']);
});

test('保存: 休憩の分数を読み取れない日は、時刻だけを直しても 0 分にしない。休憩を空にするか、入れ直せば保存できる', () => {
  const day = { date: '2026-12-09', clockIn: '10:00', clockOut: '19:00', breakMinutes: 0, breakMinutesIsManual: true, remarks: '' };
  const auto = { breakMinutes: 60, breakMinutesIsManual: false };
  // 「1:00」と入れたセルは、時刻になる
  for (const [cell, old] of [['60分', '60分'], ['なし', 'なし'], ['1:00', '01:00']]) {
    for (const send of [save, adminSave]) {
      const shop = createShop();
      shop.work('2026-12', ICHIRO, { 9: ['10:00', '19:00', 60, '', true] });
      shop.setCell('勤怠_202612', 1, '休憩分', cell);
      const kept = JSON.stringify([shop.gas.values('勤怠_202612'), history(shop)]);
      assert.equal(send(shop, [{ ...day, clockOut: '19:05', before: day }]).error,
        '12/9: 休憩の分数を読み取れません。休憩の欄を空にして保存してください（自動の分数と違うときは、その後で入れ直してください）');
      assert.equal(JSON.stringify([shop.gas.values('勤怠_202612'), history(shop)]), kept);
      hasMessage(shop.payroll('2026-12'), '休憩の分数を読み取れません: 12/9', 'error');

      assert.deepEqual(send(shop, [{ ...day, ...auto, clockOut: '19:05', before: day }]).data, { saved: 1 });
      const row = dayOf(shop, 9);
      assert.deepEqual([row['退勤'], row['休憩分'], row['休憩手動'], row['実労働分']], ['2026-12-09 19:05', 60, false, 485]);
      assert.deepEqual(history(shop).map(r => [r['フィールド'], r['旧値'], r['新値']]), [['退勤', '19:00', '19:05'], ['休憩分', old, '60']]);
    }
  }
  const shop = createShop();
  shop.work('2026-12', ICHIRO, { 9: ['10:00', '19:00', 60, '', true] });
  shop.setCell('勤怠_202612', 1, '休憩分', '30分');
  assert.deepEqual(save(shop, [{ ...day, clockOut: '19:05', breakMinutes: 30, before: day }]).data, { saved: 1 });
  assert.deepEqual([dayOf(shop, 9)['休憩分'], dayOf(shop, 9)['休憩手動']], [30, true]);
});

test('シートに文字で書いた時刻（10:00・9:30）や、日付に変わった備考（12/8）も、画面の値としてそのまま読み、直せる', () => {
  const shop = createShop();
  shop.work('2026-12', ICHIRO, { 8: ['', ''], 9: ['10:00', '19:00'] });
  shop.setCell('勤怠_202612', 1, '出勤', '9:30'); // 時刻のセルになる
  shop.gas.evaluate(`(function () {
    const sheet = getAttendanceSheet(2026, 12);
    const column = function (key) { return findHeaderIndex_(getHeaderRow_(sheet), key) + 1; };
    sheet.getRange(2, column('clock_out')).setValue("'19:00"); // 文字のセル
    sheet.getRange(3, column('remarks')).setValue(new Date(2026, 11, 8));
  })()`);
  const time = value => (value.includes('T') ? new Date(Date.parse(value) + 9 * 3600000).toISOString().slice(11, 16) : value);
  const read = shop.staff('attendance', undefined, { staffId: ICHIRO, year: 2026, month: 12 }).data
    .map(d => [d.date, time(d.clockIn), time(d.clockOut), d.breakMinutes, d.workMinutes, d.remarks]);
  assert.deepEqual(read, [['2026-12-08', '09:30', '19:00', 60, 510, ''], ['2026-12-09', '10:00', '19:00', 60, 480, '2026-12-08']]);
  const day = { date: '2026-12-09', clockIn: '10:00', clockOut: '19:00', breakMinutes: 60, breakMinutesIsManual: false, remarks: '2026-12-08' };
  assert.deepEqual(save(shop, [{ ...day, clockOut: '19:10', before: day }]).data, { saved: 1 });
});

test('保存: 画面を開いた後に、休憩や備考だけが変わった日も上書きしない', () => {
  const day = { date: '2026-12-09', clockIn: '10:00', clockOut: '19:00', breakMinutes: 60, breakMinutesIsManual: false, remarks: '' };
  for (const changed of [{ remarks: '早番' }, { breakMinutes: 30, breakMinutesIsManual: true }, { clockIn: '09:30' }]) {
    const shop = createShop();
    save(shop, [day]);
    adminSave(shop, [{ ...day, ...changed }]);
    assert.match(save(shop, [{ ...day, clockOut: '20:00', before: day }]).error, /画面を開いた後に変わっています/);
    assert.equal(dayOf(shop, 9)['退勤'], '2026-12-09 19:00');
  }
});

test('保存: 前の版の画面（before を付けずに 1 か月分を送る）からは、画面を開いた後に変わった日があれば保存しない', () => {
  const shop = createShop();
  shop.work('2026-12', ICHIRO, { 8: ['10:00', '19:00'] });
  const month = changed => Array.from({ length: 31 }, (_, i) => ({
    date: `2026-12-${String(i + 1).padStart(2, '0')}`, clockIn: '', clockOut: '', breakMinutes: 0, remarks: '', ...changed[i + 1],
  }));
  const opened = { 8: { clockIn: '10:00', clockOut: '19:00', breakMinutes: 60 } };
  const today = { clockIn: '10:00', clockOut: '19:00' };
  assert.deepEqual(save(shop, month({ ...opened, 7: today })).data, { saved: 1 });
  // 管理者が 8 日を直し、9 日を入れた後に、開いたままの前の画面から保存する
  adminSave(shop, [{ date: '2026-12-08', clockIn: '10:00', clockOut: '19:30' }, { date: '2026-12-09', clockIn: '10:00', clockOut: '18:00' }]);
  assert.equal(save(shop, month({ ...opened, 7: today, 4: today })).error, 'アプリが新しくなりました。画面を読み込み直してください');
  assert.deepEqual([dayOf(shop, 4), dayOf(shop, 8)['退勤'], dayOf(shop, 9)['退勤']], [undefined, '2026-12-08 19:30', '2026-12-09 18:00']);
});

test('保存: 返事が届かず、もう一度保存しても断られない。ほかの人が直した日は断る', () => {
  const shop = createShop();
  const rows = [
    { date: '2026-12-08', clockIn: '10:00', clockOut: '19:00', remarks: '研修', before: EMPTY },
    { date: '2026-12-09', clockIn: '10:00', clockOut: '18:00', before: EMPTY },
  ];
  assert.deepEqual(save(shop, rows).data, { saved: 2 });
  assert.deepEqual(save(shop, rows).data, { saved: 0 });
  assert.equal(history(shop).length, 0);
  assert.equal(adminSave(shop, [{ date: '2026-12-09', clockIn: '10:00', clockOut: '17:00' }]).success, true);
  assert.match(save(shop, rows).error, /12\/9 の勤怠が、画面を開いた後に変わっています/);
  assert.equal(dayOf(shop, 9)['退勤'], '2026-12-09 17:00');
});

test('保存: シートの行（1,000 行）がいっぱいでも、行を足して記録する', () => {
  const shop = createShop({ now: '2026-12-10 12:00' });
  shop.work('2026-12', ICHIRO, { 1: ['10:00', '19:00'] });
  const [head] = shop.gas.values('編集履歴');
  shop.gas.setSheet('編集履歴', [head, ...Array.from({ length: 999 }, (_, i) => ['2026-11-01', ICHIRO, '備考', '', `直し ${i + 1}`])]);
  assert.equal(adminSave(shop, [{ date: '2026-12-01', clockIn: '10:00', clockOut: '18:30' }]).success, true);
  const rows = history(shop);
  assert.deepEqual([rows.length, rows[998]['新値'], rows[999]['新値'], dayOf(shop, 1)['実労働分']], [1001, '直し 999', '18:30', 465]);
});

// ---- 勤怠シートの作り方・見出し ----

test('勤怠シートは、打刻か保存のときに作る。読むだけでは作らない', () => {
  const shop = createShop({ now: '2027-01-01 09:55' });
  const today = () => shop.staff('attendance/today', undefined, { staffId: ICHIRO }).data;
  assert.deepEqual(today(), { status: 'not_started', records: [] });
  assert.deepEqual(shop.staff('attendance', undefined, { staffId: ICHIRO, year: 2027, month: 1 }).data, []);
  assert.equal(shop.staff('submissions/clock-gate', undefined, { staffId: ICHIRO }).success, true);
  assert.equal(shop.gas.hasSheet('勤怠_202701'), false);
  assert.equal(clock(shop, 'clock_in').today.status, 'working');
  assert.equal(shop.gas.hasSheet('勤怠_202701'), true);
  assert.equal(today().records[0].time, '2027-01-01T00:55:00.000Z');
});

test('列の並びを変えても、打刻・保存・編集履歴は、見出しの列に書く。打刻の書き込みは 1 回', () => {
  const shop = createShop({ now: '2026-12-10 10:00' });
  shop.work('2026-12', ICHIRO, { 9: ['10:00', '19:00'] });
  reverseColumns(shop, '勤怠_202612');
  reverseColumns(shop, '編集履歴');
  shop.gas.evaluate(`(function () {
    const sheet = getAttendanceSheet(2026, 12);
    const range = Object.getPrototypeOf(sheet.getRange(1, 1));
    [[range, 'setValue'], [range, 'setValues'], [sheet, 'appendRow']].forEach(function (x) {
      const write = x[0][x[1]];
      x[0][x[1]] = function () { __host.steps.push('書き込み'); return write.apply(this, arguments); };
    });
  })()`);
  const { steps } = shop.gas.host;
  const writes = run => { steps.length = 0; assert.equal(run().success, true); return steps.filter(s => s === '書き込み').length; };
  assert.equal(writes(() => clock(shop, 'clock_in')), 1);
  shop.now('2026-12-10 19:00');
  assert.equal(writes(() => clock(shop, 'clock_out')), 1);
  const cells = ['スタッフID', '氏名', '出勤', '退勤', '休憩分', '休憩手動', '実労働分', '入力方法'].map(key => dayOf(shop, 10)[key]);
  assert.deepEqual(cells, [ICHIRO, NAME, '2026-12-10 10:00', '2026-12-10 19:00', 60, false, 480, '打刻']);

  assert.equal(adminSave(shop, [{ date: '2026-12-10', clockIn: '10:00', clockOut: '18:50', remarks: '早退' }]).success, true);
  assert.deepEqual([dayOf(shop, 10)['退勤'], dayOf(shop, 10)['備考'], dayOf(shop, 10)['入力方法']], ['2026-12-10 18:50', '早退', '手動入力']);
  assert.deepEqual(history(shop).map(r => ['スタッフID', 'フィールド', '旧値', '新値', '編集者', '編集者種別'].map(key => r[key])), [
    [ICHIRO, '退勤', '19:00', '18:50', '管理 花', '管理者'], [ICHIRO, '備考', '', '早退', '管理 花', '管理者'],
  ]);
  assert.equal(attendance(shop).length, 2);
});

test('月の最初の打刻で、勤怠シートを作る途中で止まっても、次の打刻から記録できる', () => {
  const shop = createShop({ now: '2027-01-04 10:00' });
  shop.gas.evaluate(`(function () {
    const ss = getSpreadsheet();
    const insert = ss.insertSheet;
    ss.insertSheet = function (name) {
      ss.insertSheet = insert;
      insert.call(ss, name);
      throw new Error('サーバーが混み合っています');
    };
  })()`);
  assert.equal(clock(shop, 'clock_in').success, false);
  assert.deepEqual(shop.gas.values('勤怠_202701'), [['']]); // 見出しのないシートが残った
  assert.equal(clock(shop, 'clock_in').today.status, 'working');
  shop.now('2027-01-04 19:00');
  assert.equal(clock(shop, 'clock_out').today.status, 'finished');
  assert.deepEqual(shop.gas.rows('勤怠_202701').map(r => [r['日付'], r['出勤'], r['退勤'], r['実労働分']]),
    [['2027-01-04 00:00', '2027-01-04 10:00', '2027-01-04 19:00', 480]]);
});

test('勤怠シートの見出しが変わっていたら、打刻も保存もしないで知らせる', () => {
  const shop = createShop({ now: '2026-12-10 10:00' });
  shop.work('2026-12', ICHIRO, { 9: ['10:00', '19:00'] });
  const rows = [{ date: '2026-12-08', clockIn: '10:00', clockOut: '19:00', remarks: '研修' }];
  shop.setCell('勤怠_202612', 0, '備考', 'メモ');
  assert.match(save(shop, rows).error, /「備考」の列が見つからない/);
  assert.equal(clock(shop, 'clock_in').success, true); // 打刻に使わない列なら、打刻はできる
  shop.now('2026-12-10 19:00');
  shop.setCell('勤怠_202612', 0, '退勤', '帰り');
  assert.match(clock(shop, 'clock_out').error, /「退勤」の列が見つからない/);
  assert.match(save(shop, rows).error, /「退勤」「備考」の列が見つからない/);
  assert.equal(attendance(shop).length, 2);
});

// ---- ロック ----

/** ロック・メール・出勤簿シートの作り直しを、行った順に host.steps へ残す。 */
function recordSteps(shop) {
  shop.gas.evaluate(`(function () {
    const record = function (owner, key, label) {
      const original = owner[key];
      owner[key] = function () { __host.steps.push(label); return original.apply(owner, arguments); };
    };
    record(LockService.getUserLock(), 'tryLock', 'ロックする');
    record(MailApp, 'sendEmail', 'メール');
    record(globalThis, 'rebuildAttendanceLogSheet_', '出勤簿シート');
  })()`);
  return shop.gas.host.steps;
}
/** step をロックの外だけで行ったか（1 回も行っていなければ false）。 */
const isDoneUnlocked = (steps, step) => steps.includes(step)
  && steps.every((s, i) => s !== step || steps.slice(0, i).findLast(x => /^ロック/.test(x)) === 'ロックを外す');

test('ロックを持っている間は、出勤簿シートの作り直しも、メールの送信もしない', () => {
  const shop = createShop({ now: '2026-12-05 12:00' });
  // トリガーを作れないときは、出勤簿シートをその場で作り直す。時間がかかるので、ロックを外した後に行う
  shop.gas.evaluate("ScriptApp.newTrigger = function () { throw new Error('トリガーを作れません'); }");
  const steps = recordSteps(shop);
  const check = (step, run) => {
    steps.length = 0;
    assert.equal(run().success, true);
    const locked = steps.slice(0, steps.indexOf('ロックを外す'));
    assert.deepEqual([locked[0], locked.at(-1)], ['ロックする', '反映'], steps.join(' → ')); // 書いた内容を反映し終えてから外す
    assert.ok(isDoneUnlocked(steps, step), steps.join(' → '));
  };
  check('出勤簿シート', () => save(shop, [{ date: '2026-12-04', clockIn: '10:00', clockOut: '19:00' }]));
  check('出勤簿シート', () => clock(shop, 'clock_in'));
  const february = { staffId: ICHIRO, targetYearMonth: '2027-02' };
  check('メール', () => shop.staff('shift-requests/submit', { ...february, offDays: [{ date: '2027-02-01', status: 'pending' }] }));
  check('メール', () => shop.admin('shift-requests/review-day', { ...february, date: '2027-02-01', status: 'approved', reviewedBy: '管理 花' }));
});

test('保存の途中で書き込みに失敗したら、勤怠も編集履歴も元に戻し、もう一度保存できる', () => {
  const shop = createShop();
  shop.addStaff(hanako);
  shop.work('2026-12', ICHIRO, { 7: ['10:00', '19:00', 60, '1/2'], 8: ['10:00', '19:00'], 9: ['10:00', '19:00'] });
  shop.work('2026-12', HANAKO, { 1: ['10:00', '19:00'], 8: ['11:00', '20:00'] });
  adminSave(shop, [{ date: '2026-12-07', clockIn: '10:00', clockOut: '19:30', remarks: '1/2' }]); // 前の編集履歴
  shop.now('2026-12-10 12:01');
  const list = sheet => shop.gas.rows(sheet).filter(r => r['日付']).map(r => JSON.stringify(r)).sort();
  // 7 日の退勤と備考、8 日の消し込み、1 日・2 日の追加をまとめて保存する
  const { errors } = failEverywhere(shop, () => adminSave(shop, [
    { date: '2026-12-01', clockIn: '10:00', clockOut: '19:00' }, { date: '2026-12-02', clockIn: '10:00', clockOut: '18:00' },
    { date: '2026-12-07', clockIn: '10:00', clockOut: '20:00', remarks: '3/4' }, { date: '2026-12-08', ...EMPTY },
  ]), () => [JSON.stringify([list('勤怠_202612'), list('編集履歴')])]);
  assert.ok(errors.includes('勤怠を保存できなかったため、元に戻しました。少し待ってから、もう一度お試しください'), errors.join('\n'));
  assert.deepEqual([1, 2, 7, 8, 9].map(d => dayOf(shop, d)['退勤'].slice(11)), ['19:00', '18:00', '20:00', '', '19:00']);
  // 1 日・2 日・8 日は出勤・退勤・休憩、7 日は退勤・備考。それと、前の編集の 2 件
  assert.equal(history(shop).filter(r => r['編集者'] === '管理 花').length, 3 * 3 + 2 + 2);
});

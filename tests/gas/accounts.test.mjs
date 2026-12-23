// 登録・ログイン・入力の確かめ方・シートへの書き方のテスト。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createShop, normalNovember, weekdays, ICHIRO, HANAKO } from './shop.mjs';

const MASTER = 'スタッフマスター';
const ADMINS = '管理者';
const NAME = '試験 一郎';
const PASSWORD = 'new-password';

const login = (shop, email, password = PASSWORD) => shop.staff('auth', { email, password });
const register = (shop, more) => shop.staff('auth/register', { name: '見本 花子', email: 'hanako@example.com', password: PASSWORD, ...more });
const addStaff = (shop, more) => shop.admin('staff', { name: '見本 花子', email: 'hanako@example.com', password: PASSWORD, ...more });
const updateStaff = (shop, more) => shop.admin('staff/update', { staffId: ICHIRO, ...more });
/** 管理者を足す（管理者 ID は時刻から作るので、最初の管理者を登録した時刻から進める）。 */
const addAdmin = (shop, more) => {
  shop.now('2026-12-10 12:01');
  return shop.admin('admins', { name: '管理 次郎', email: 'sub@example.com', password: PASSWORD, ...more });
};
const adminId = (shop, email) => shop.admin('admins').data.find(a => a.email === email).adminId;
const updateAdmin = (shop, email, more) => shop.admin('admins/update', { adminId: adminId(shop, email), ...more });
const detail = (shop, staffId = ICHIRO) => shop.admin('staff/detail', {}, { staffId }).data;
const master = shop => shop.gas.rows(MASTER);
const hanako = { staff_id: HANAKO, name: '見本 花子', email: 'hanako@example.com', hire_date: '2026-09-01' };
const column = (shop, sheet, label) => shop.gas.rows(sheet).map(r => r[label]);
/** 見出しの行だけを書き換える。 */
const renameHeaders = (shop, sheet, labels) => shop.gas.evaluate(`(function () {
  const s = __book.getSheetByName(${JSON.stringify(sheet)});
  const labels = ${JSON.stringify(labels)};
  s.getRange(1, 1, 1, s.getLastColumn()).setValues([getHeaderRow_(s).map(function (h) { return labels[h] || h; })]);
})()`);
/** 左から after 番目の列の右に、列を 1 つ足す（value: 1 人目の値）。 */
const insertColumn = (shop, sheet, after, label, value = '') => shop.gas.evaluate(`(function () {
  const s = __book.getSheetByName(${JSON.stringify(sheet)});
  s.insertColumnsAfter(${after}, 1);
  s.getRange(1, ${after + 1}, 2, 1).setValues(${JSON.stringify([[label], [value]])});
})()`);

// ---- シートへの書き方 ----

test('模擬環境: 「=」「+」で始まる文字は数式とみなし、先頭に「\'」があれば文字のまま入る', () => {
  const { gas } = createShop();
  gas.setSheet('メモ', [['=1+1', '+abc', '+5', '-5%', "'=1+1", "'+abc", 'a=1']]);
  assert.deepEqual(gas.values('メモ')[0], ['#ERROR!', '#ERROR!', 5, -0.05, '=1+1', '+abc', 'a=1']);
});

test('行の一部を書き換えても、間にある列の文字は、日付・数・数式に変わらない', () => {
  const { gas } = createShop();
  for (const text of ['12/24', '10:00', '001', '100%', 'TRUE', '=1+1', '+81', "'引用'"]) {
    gas.setSheet('メモ', [['スタッフID', '備考', '対象日', '日数', '休日', 'ステータス'], ['S1', "'" + text, '2026-12-24', 1.5, true, '承認待ち']]);
    gas.evaluate(`(function () {
      const sheet = __book.getSheetByName('メモ');
      const rows = sheet.getDataRange().getValues();
      setRowValuesByColumnNames_(sheet, 2, rows[0], rows[1], { staff_id: 'S2', status: 'approved' });
    })()`);
    assert.deepEqual(gas.values('メモ')[1], ['S2', text, '2026-12-24 00:00', 1.5, true, '承認']);
  }
});

test('月次提出の備考は、承認・差し戻しの後も、書いたとおりに残る', () => {
  const shop = createShop();
  shop.work('2026-11', ICHIRO, weekdays('2026-11', ['10:00', '19:00']));
  const month = { staffId: ICHIRO, yearMonth: '2026-11' };
  const remarks = () => shop.staff('submissions/status', undefined, month).data.remarks;
  assert.equal(shop.staff('submissions/submit', { ...month, remarks: '12/24' }).success, true);
  assert.equal(remarks(), '12/24');
  assert.equal(shop.admin('submissions/approve', month).success, true);
  assert.equal(remarks(), '12/24');
  assert.equal(shop.admin('submissions/reject', { ...month, rejectionReason: '11/4 を直してください' }).success, true);
  assert.equal(remarks(), '12/24');
});

test('見出しの前後に空白（全角も）があっても、同じ列として読み書きする', () => {
  const shop = createShop();
  updateStaff(shop, { transportation: 12000, payFromMonth: '2026-11', retireDate: '2026-11-20', employmentEnrollment: '未加入' });
  normalNovember(shop);
  shop.tax('2026-11', ICHIRO, 5000, 10000, { yearEndAdjustment: 8000 });
  const slip = () => shop.payroll('2026-11').slip;
  const before = slip();
  assert.deepEqual([before.transportation, before.employmentInsurance, before.yearEndAdjustment], [12000, 0, 8000]);

  const width = shop.gas.values(MASTER)[0].length;
  renameHeaders(shop, MASTER, { 交通費: '交通費 ', 退職日: '　退職日', 雇用保険: ' 雇用保険　' });
  renameHeaders(shop, '税額_202611', { 年末調整: '年末調整 ' });
  renameHeaders(shop, '勤怠_202611', { 休憩分: '休憩分 ' });
  assert.deepEqual(slip(), before);
  // 書き込むときも同じ列を使い、同じ名前の列を足さない
  assert.equal(updateStaff(shop, { transportation: 15000, payFromMonth: '2026-11' }).success, true);
  assert.deepEqual([shop.gas.values(MASTER)[0].length, column(shop, MASTER, '交通費 ')], [width, [15000]]);
  assert.equal(slip().transportation, 15000);
  // 空白のない見出しの列もあれば、読むときも書くときも、そちらを使う
  insertColumn(shop, MASTER, 1, '交通費', 9000);
  assert.equal(slip().transportation, 9000);
  assert.equal(updateStaff(shop, { transportation: 10000, payFromMonth: '2026-11' }).success, true);
  assert.deepEqual([column(shop, MASTER, '交通費'), column(shop, MASTER, '交通費 ')], [[10000], [15000]]);
});

test('スタッフマスターと管理者のシートの途中に列を足しても、新しく登録する人の列がずれない', () => {
  const shop = createShop();
  insertColumn(shop, MASTER, 5, 'ふりがな');
  insertColumn(shop, ADMINS, 2, 'メモ');
  assert.equal(register(shop).success, true);
  assert.equal(addAdmin(shop).success, true);
  const staff = shop.gas.rows(MASTER)[1];
  assert.deepEqual(
    ['氏名', 'メールアドレス', 'ふりがな', '月給', '交通費', '入社日', '有給残日数', 'ステータス'].map(k => staff[k]),
    ['見本 花子', 'hanako@example.com', '', 0, 0, '2026-12-10 00:00', 0, '在籍']);
  const admin = shop.gas.rows(ADMINS)[1];
  assert.deepEqual([admin['氏名'], admin['メールアドレス'], admin['メモ']], ['管理 次郎', 'sub@example.com', '']);
  assert.equal(login(shop, 'hanako@example.com').isAdmin, false);
  assert.equal(login(shop, 'sub@example.com').isAdmin, true);
});

// ---- 氏名・メールアドレス・パスワード ----

test('氏名・メールアドレス: 記号で始まるものは、登録でも変更でも断る', () => {
  const shop = createShop();
  const sheets = () => [MASTER, ADMINS, '有給付与履歴'].map(name => shop.gas.values(name));
  const before = sheets();
  const saves = [register, addStaff, updateStaff, addAdmin, (s, more) => updateAdmin(s, 'admin@example.com', more)];
  for (const mark of ['=', '+', '-', '@', "'", '＝']) {
    for (const save of saves) {
      assert.match(save(shop, { name: mark + '見本' }).error, /^氏名は、記号/);
      assert.match(save(shop, { email: mark + 'a@example.com' }).error, /^メールアドレスは、記号/);
    }
  }
  assert.deepEqual(sheets(), before);
});

test('氏名は、日付や数に見えるものも、書いたとおりに残る', () => {
  const shop = createShop();
  assert.equal(register(shop, { name: '1/2' }).success, true);
  assert.equal(addStaff(shop, { name: '3/4', email: 'jiro@example.com' }).success, true);
  assert.equal(updateStaff(shop, { name: '5/6' }).success, true);
  assert.equal(addAdmin(shop, { name: '7/8' }).success, true);
  assert.equal(updateAdmin(shop, 'admin@example.com', { name: '009' }).success, true);
  // ほかの項目だけを直しても変わらない
  assert.equal(updateStaff(shop, { email: 'new@example.com', transportation: 500, payFromMonth: '2026-12' }).success, true);
  assert.deepEqual(column(shop, MASTER, '氏名'), ['5/6', '1/2', '3/4']);
  assert.deepEqual(column(shop, ADMINS, '氏名'), ['009', '7/8']);
});

test('ほかのシートに写す氏名（本人・審査した人・直した人）も、書いたとおりに残る', () => {
  const shop = createShop();
  assert.equal(updateAdmin(shop, 'admin@example.com', { name: '009' }).success, true);
  assert.equal(updateStaff(shop, { name: '5/6' }).success, true);
  shop.setStaff(ICHIRO, { hire_date: '2026-01-14' });
  shop.work('2026-11', ICHIRO, { 30: ['10:00', '19:00'] });
  const month = { staffId: ICHIRO, yearMonth: '2026-11' };
  const rows = [{ date: '2026-12-09', clockIn: '10:00', clockOut: '19:00' }];
  const writes = [
    () => shop.staff('clock', { staffId: ICHIRO, type: 'clock_in' }),
    () => shop.staff('clock', { staffId: ICHIRO, type: 'clock_out' }),
    () => shop.staff('attendance/bulk-save', { staffId: ICHIRO, year: 2026, month: 12, rows }),
    () => shop.staff('applications/create', { staffId: ICHIRO, date: '2026-12-09', type: 'overtime', reason: '片付け' }),
    () => shop.admin('applications/approve', { id: shop.admin('applications/list').data[0].id }),
    () => shop.staff('paid-leave/request', { staffId: ICHIRO, leaveDate: '2026-12-25' }),
    () => shop.staff('submissions/submit', month),
    () => shop.admin('submissions/approve', month),
    () => shop.staff('shift-requests/submit', { staffId: ICHIRO, targetYearMonth: '2027-03', offDays: [{ date: '2027-03-01', status: 'pending' }] }),
    () => updateStaff(shop, { monthlySalary: 270000, payFromMonth: '2026-12' }),
  ];
  writes.forEach((write, i) => assert.equal(write().success, true, `${i + 1} 番目`));
  for (const [sheet, label, count] of [
    ['勤怠_202612', '氏名', 2], ['勤怠申請', 'スタッフ名', 1], ['有給休暇', '氏名', 1], ['有給付与履歴', '氏名', 1], ['月次提出', 'スタッフ名', 1],
    ['希望休申請', 'スタッフ名', 1], ['給与条件の履歴', '氏名', 1],
  ]) assert.deepEqual(column(shop, sheet, label), Array(count).fill('5/6'), sheet);
  assert.deepEqual([column(shop, '勤怠申請', '審査者'), column(shop, '月次提出', '審査者'), column(shop, '給与条件の履歴', '更新者')], [['009'], ['009'], ['009']]);
});

test('パスワード: ハッシュとソルトが「+」で始まっても、文字のまま保存して、ログインできる', () => {
  const shop = createShop();
  shop.gas.evaluate(`
    generateSalt = (original => () => original().replace(/^./, '+'))(generateSalt);
    hashPassword = (original => (password, salt) => original(password, salt).replace(/^./, '+'))(hashPassword);
  `);
  const canLogin = (email, password) => assert.equal(login(shop, email, password).success, true, email + ' でログインできない');
  register(shop);
  canLogin('hanako@example.com');
  addStaff(shop, { name: '見本 次郎', email: 'jiro@example.com' });
  canLogin('jiro@example.com');
  updateStaff(shop, { password: 'password-2' });
  canLogin('ichiro@example.com', 'password-2');
  shop.staff('password/change', { email: 'ichiro@example.com', oldPassword: 'password-2', newPassword: 'password-3' });
  canLogin('ichiro@example.com', 'password-3');
  updateStaff(shop, { email: 'new@example.com', name: '試験 太郎' }); // 間にあるハッシュとソルトも書き戻される
  canLogin('new@example.com', 'password-3');
  addAdmin(shop);
  canLogin('sub@example.com');
  updateAdmin(shop, 'sub@example.com', { password: 'password-4' });
  canLogin('sub@example.com', 'password-4');
  // 最初の管理者（1 行目）は、登録し直していないので除く
  const secrets = [MASTER, ADMINS].flatMap(name => ['パスワードハッシュ', 'ソルト'].flatMap(label => column(shop, name, label).slice(name === ADMINS ? 1 : 0)));
  assert.deepEqual(secrets.map(v => v[0]), Array(8).fill('+'));
});

test('メールアドレス: スタッフと管理者で同じものは使えない（大文字と、前後の空白の違いは無視する）', () => {
  const shop = createShop();
  assert.equal(addAdmin(shop).success, true);
  shop.addStaff({ staff_id: 'S100009', name: '見本 三郎', email: ' Saburo@example.com', hire_date: '2026-01-05', status: 'inactive', retire_date: '2026-06-30' });
  shop.gas.evaluate(`getOrCreateSheet(SHEETS.ADMINS).getRange(2, 2).setValue(' Admin@example.com　')`);

  for (const email of ['admin@example.com', 'SUB@example.com ']) {
    assert.match(register(shop, { email }).error, /既に登録されています/);
    assert.match(addStaff(shop, { email }).error, /管理者として登録されています/);
    assert.match(updateStaff(shop, { email }).error, /管理者として登録されています/);
  }
  assert.match(register(shop, { email: 'saburo@example.com' }).error, /既に登録されています/);
  for (const email of ['Ichiro@example.com', 'saburo@example.com ']) {
    assert.match(addAdmin(shop, { email }).error, /スタッフとして登録されています/);
    assert.match(updateAdmin(shop, 'sub@example.com', { email }).error, /スタッフとして登録されています/);
  }
  assert.match(addAdmin(shop, { email: 'ADMIN@example.com' }).error, /既に登録されています/);
  assert.match(updateAdmin(shop, 'sub@example.com', { name: '変えない', email: 'admin@example.com' }).error, /既に登録されています/);
  assert.deepEqual(column(shop, ADMINS, '氏名'), ['管理 花', '管理 次郎']); // 断ったときは、ほかの項目も変えない
  assert.equal(login(shop, 'admin@example.com', 'admin-pass').isAdmin, true);
  assert.equal(login(shop, 'ichiro@example.com', 'staff-pass').isAdmin, false);
});

test('メールアドレス: すでに重なっている人も、ほかの項目は直せる', () => {
  const shop = createShop();
  addAdmin(shop);
  shop.setStaff(ICHIRO, { email: 'Sub@example.com' });
  shop.addStaff({ staff_id: 'S100009', name: '見本 三郎', email: 'sub@example.com', hire_date: '2026-01-05' });
  assert.equal(updateStaff(shop, { email: 'sub@example.com', name: '試験 太郎' }).success, true);
  assert.equal(updateAdmin(shop, 'sub@example.com', { email: 'sub@example.com', name: '管理 三郎', password: PASSWORD }).success, true);
  assert.deepEqual([column(shop, MASTER, '氏名'), column(shop, ADMINS, '氏名')], [['試験 太郎', '見本 三郎'], ['管理 花', '管理 三郎']]);
  assert.equal(updateStaff(shop, { email: 'ichiro@example.com' }).success, true); // 直すこともできる
});

// ---- スタッフの登録・編集 ----

test('スタッフの登録: 同じ氏名・メールアドレスは断る。管理者の登録と本人の登録のどちらでも、給与 0 円・有給 0 日から始まる', () => {
  const shop = createShop();
  const register = more => shop.staff('auth/register', { name: '見本 花子', email: 'hanako@example.com', password: 'password', ...more });
  assert.match(register({ name: '試験　一郎' }).error, /同じ氏名/);
  assert.match(register({ email: 'ICHIRO@example.com' }).error, /既に登録/);
  assert.match(register({ email: 'admin@example.com' }).error, /既に登録/);
  assert.match(register({ password: 'short77' }).error, /8文字以上/);
  assert.match(register({ email: 'hanako' }).error, /形式/);
  for (const lack of ['name', 'email', 'password']) assert.equal(register({ [lack]: '' }).success, false);
  assert.equal(master(shop).length, 1);
  const { staffInfo, token } = register();
  assert.equal(shop.staff('payroll/payslip', { year: 2026, month: 11, token }).success, true); // 本人としてログインした状態になる
  const created = shop.admin('staff', { name: '見本 次郎', email: ' Jiro@example.com ', password: 'password' });
  for (const id of [staffInfo.staffId, created.staffId]) {
    const d = detail(shop, id);
    assert.deepEqual([d.monthlySalary, d.transportation, d.standardMonthly, d.paidLeaveBalance, d.status], [0, 0, '', 0, 'active']);
  }
  assert.equal(detail(shop, staffInfo.staffId).hireDate, '2026-12-10');
  assert.equal(shop.login('jiro@example.com', 'password').length > 0, true);
  assert.equal(new Set(master(shop).map(r => r['スタッフID'])).size, 3);
});

test('自分で登録した人: 登録した日が入社日になり、有給は 0 日から始まって、6 か月後に 10 日付く', () => {
  const shop = createShop({ now: '2026-12-10 12:00' });
  const res = shop.staff('auth/register', { name: ' 見本 花子 ', email: ' Hanako@example.com ', password: 'password' });
  const id = res.staffInfo.staffId;
  assert.deepEqual(res.staffInfo, { staffId: id, email: 'hanako@example.com', name: '見本 花子', status: 'active' });
  assert.equal(res.isAdmin, false);
  const history = () => shop.gas.rows('有給付与履歴').filter(r => r['スタッフID'] === id).map(r => [r['氏名'], r['区分'], r['日数'], r['処理後の残日数']]);
  assert.deepEqual(history(), [['見本 花子', '開始', 0, 0]]);
  shop.now('2027-06-09 12:00');
  shop.gas.call('attendanceLogRebuildTrigger');
  assert.equal(detail(shop, id).paidLeaveBalance, 0);
  shop.now('2027-06-10 12:00');
  assert.equal(detail(shop, id).paidLeaveBalance, 10);
  assert.deepEqual(history().slice(1), [['見本 花子', '付与', 10, 10]]);
});

test('スタッフ情報の保存: 直した項目だけが変わり、ほかの項目・ほかの人の行は変わらない', () => {
  const shop = createShop();
  shop.addStaff({ ...hanako, monthly_salary: 200000, transportation: 3000, standard_monthly: 200000, birth_date: '1990-04-01' });
  shop.setStaff(ICHIRO, { transportation: 5000, birth_date: '1995-05-05', standard_monthly: 260000 });
  const [ichiro, other] = master(shop);
  // 離れた列（月給と雇用保険）を 1 回で直しても、間の列は前のまま
  assert.equal(shop.admin('staff/update', { staffId: ICHIRO, monthlySalary: 280000, employmentEnrollment: '未加入', payFromMonth: '2026-12' }).success, true);
  assert.deepEqual(master(shop), [{ ...ichiro, 月給: 280000, 雇用保険: '未加入' }, other]);
  assert.equal(shop.admin('staff/update', { staffId: HANAKO, name: '見本 はな', birthDate: '1986-12-01' }).success, true);
  assert.deepEqual(master(shop), [{ ...ichiro, 月給: 280000, 雇用保険: '未加入' }, { ...other, 氏名: '見本 はな', 生年月日: '1986-12-01 00:00' }]);
});

test('スタッフ情報: 開いて、そのまま保存しても何も変わらない（未加入・交通費・生年月日・退職日も）', () => {
  const shop = createShop();
  shop.addStaff({
    ...hanako, monthly_salary: 200000, transportation: 3000, birth_date: '1990-04-01', retire_date: '2027-03-31',
    standard_monthly: '未加入', employment_enrollment: '未加入', paid_leave_balance: 3,
  });
  const d = detail(shop, HANAKO);
  const before = master(shop);
  assert.deepEqual([d.monthlySalary, d.transportation, d.standardMonthly, d.employmentEnrollment, d.birthDate, d.hireDate, d.retireDate, d.paidLeaveBalance, d.status, d.payHistory],
    [200000, 3000, '未加入', '未加入', '1990-04-01', '2026-09-01', '2027-03-31', 3, 'active', []]);
  assert.equal(shop.admin('staff/update', { ...d, hireDate: undefined, paidLeaveBalanceBefore: d.paidLeaveBalance }).success, true);
  assert.deepEqual(master(shop), before);
  assert.deepEqual(shop.gas.rows('給与条件の履歴'), []);
  // 保険の加入・交通費・生年月日は、そのまま給与の計算に使う
  assert.equal(shop.admin('staff/update', { staffId: HANAKO, standardMonthly: 200000, employmentEnrollment: '', birthDate: '1980-04-01', transportation: 8000, payFromMonth: '2026-12' }).success, true);
  const { slip } = shop.payroll('2026-12', HANAKO);
  assert.deepEqual([slip.transportation, slip.standardMonthly, slip.nursingInsurance > 0, slip.employmentInsurance > 0], [8000, 200000, true, true]);
});

test('スタッフ情報の保存: 画面を開いた後に、ほかの画面で同じ項目が変わっていたら、上書きしないで知らせる', () => {
  const shop = createShop();
  const detail = () => shop.admin('staff/detail', undefined, { staffId: ICHIRO }).data;
  const save = body => shop.admin('staff/update', { staffId: ICHIRO, payFromMonth: '2026-12', ...body });
  const changes = { // 項目: [ほかの画面で保存した値, 開いたままの画面で入れた値]
    name: ['試験 一朗', '試験 市郎'], email: ['a@example.com', 'b@example.com'], monthlySalary: [270000, 280000], transportation: [5000, 6000],
    standardMonthly: [280000, 300000], employmentEnrollment: ['未加入', '未加入'], hireDate: ['2026-09-01', '2026-10-01'], birthDate: ['1996-04-10', '1997-04-10'],
    retireDate: ['2027-01-31', '2027-02-28'], status: ['inactive', 'inactive'],
  };
  const labels = ['氏名', 'メールアドレス', '月給', '交通費', '標準報酬月額', null, '入社日', '生年月日', '退職日', null];
  Object.entries(changes).forEach(([key, [other, mine]], i) => {
    const before = { [key]: detail()[key] };
    const more = key === 'hireDate' ? { leaveCheckedFor: other, paidLeaveBalance: 0 } : {};
    const first = save({ [key]: other, before, ...more });
    assert.equal(first.success, true, `${key}: ${first.error}`);
    assert.equal(save({ [key]: other, before }).success, true, key); // 返事が届かずに、同じ内容を送り直したとき
    const late = save({ [key]: mine, before });
    if (labels[i]) assert.equal(late.error, labels[i] + 'が、画面を開いた後に変わっています。画面を開き直してから、もう一度変更してください');
    else assert.equal(late.success, true, key); // 同じ値への変更なら、ぶつからない
    assert.equal(String(detail()[key]), String(other), key);
  });
  // 別の項目を変えるだけなら、ほかの画面の変更があっても保存できる
  assert.equal(save({ transportation: 7000, before: { transportation: 5000 } }).success, true);
  assert.deepEqual([detail().transportation, detail().monthlySalary], [7000, 270000]);
  // before を送らない前の版の画面
  assert.equal(save({ transportation: 8000 }).success, true);
});

test('スタッフ情報の保存: いない人・空のメールアドレスは断る。未登録に戻せる項目・まだ決まっていない項目は、空のまま保存できる', () => {
  const shop = createShop({ now: '2026-12-10 12:00' });
  shop.addStaff({ ...hanako, hire_date: '', standard_monthly: 200000, monthly_salary: 200000, paid_leave_balance: '3日' });
  const save = (staffId, body) => shop.admin('staff/update', { staffId, ...body });
  const before = master(shop);
  assert.equal(save('S999999', { name: '見本 次郎' }).error, 'スタッフが見つかりません');
  assert.equal(save(HANAKO, { email: ' ' }).error, 'メールアドレスを入力してください');
  assert.equal(save(HANAKO, { name: ' ' }).error, '氏名を入力してください');
  assert.deepEqual(master(shop), before);
  // 入社日も残日数も決まっていない人の、ほかの項目を直せる（標準報酬月額は、未登録に戻せる）
  assert.equal(save(HANAKO, { hireDate: '', birthDate: '', retireDate: '', standardMonthly: '', transportation: 4000, payFromMonth: '2026-12' }).success, true);
  assert.deepEqual(master(shop), [before[0], { ...before[1], 標準報酬月額: '', 交通費: 4000 }]);
});

test('退職日: 入社日と同じ日・今日までなら、在籍のまま保存でき、在籍に戻せる', () => {
  const shop = createShop({ now: '2026-12-10 12:00' });
  shop.addStaff({ ...hanako, hire_date: '2026-12-10' });
  const save = body => shop.admin('staff/update', { staffId: HANAKO, ...body });
  assert.match(save({ retireDate: '2026-12-09' }).error, /入社日より前/);
  assert.match(save({ status: 'inactive' }).error, /退職日を入力してください/);
  assert.equal(save({ retireDate: '2026-12-10', status: 'inactive' }).success, true);
  assert.equal(save({ status: 'active' }).success, true); // 最後の出勤日は今日なので、まだ打刻する
  assert.equal(save({ status: 'inactive' }).success, true);
  shop.now('2026-12-11 09:00');
  assert.match(save({ status: 'active' }).error, /退職日を空にしてください/);
  assert.equal(save({ status: 'active', retireDate: '' }).success, true);
});

test('月給の履歴: 本人の分だけを、古い順に出す', () => {
  const shop = createShop();
  shop.addStaff({ ...hanako, monthly_salary: 200000 });
  const update = (staffId, monthlySalary, payFromMonth) => assert.equal(shop.admin('staff/update', { staffId, monthlySalary, payFromMonth }).success, true);
  update(ICHIRO, 270000, '2026-10');
  update(HANAKO, 210000, '2026-11');
  update(ICHIRO, 280000, '2026-12');
  assert.deepEqual(detail(shop).payHistory.map(h => [h.untilMonth, h.monthlySalary]), [['2026-09', 260000], ['2026-11', 270000]]);
  assert.deepEqual(detail(shop, HANAKO).payHistory.map(h => [h.untilMonth, h.monthlySalary]), [['2026-10', 200000]]);
});

// ---- ログイン ----

test('ログイン: 削除・退職・パスワードの変更の後は、前のログインのまま操作できない', () => {
  const shop = createShop();
  addAdmin(shop);
  const staffList = token => shop.gas.request('staff', { body: { token } });
  const payslip = token => shop.gas.request('payroll/payslip', { body: { token, year: 2026, month: 11 } });
  const expired = res => assert.deepEqual([res.loginRequired, res.error], [true, 'ログインの有効期限が切れました。もう一度ログインしてください']);

  // 管理者のパスワードの変更。氏名とメールアドレスの変更では切れない
  const first = login(shop, 'sub@example.com').token;
  updateAdmin(shop, 'sub@example.com', { name: '管理 三郎', email: 'saburo@example.com' });
  assert.equal(staffList(first).success, true);
  updateAdmin(shop, 'saburo@example.com', { password: 'password-2' });
  expired(staffList(first));
  // 管理者の削除
  const second = login(shop, 'saburo@example.com', 'password-2').token;
  assert.equal(staffList(second).success, true);
  shop.admin('admins/delete', { adminId: adminId(shop, 'saburo@example.com') });
  expired(staffList(second));

  // スタッフのパスワードの変更と退職
  const before = login(shop, 'ichiro@example.com', 'staff-pass').token;
  assert.equal(payslip(before).success, true);
  updateStaff(shop, { password: PASSWORD });
  expired(payslip(before));
  const after = login(shop, 'ichiro@example.com').token;
  assert.equal(payslip(after).success, true);
  updateStaff(shop, { status: 'inactive', retireDate: '2026-12-09' });
  expired(payslip(after));
  // 新規登録で受け取ったものも、そのまま使える
  assert.equal(payslip(register(shop).token).success, true);
});

test('自分のパスワードを変えた人には新しい印を返し、そのまま使い続けられる。ほかの人のパスワードを変えたときは返さない', () => {
  const shop = createShop();
  addAdmin(shop);
  const canList = token => shop.gas.request('staff', { body: { token } }).success;
  const save = (token, more) => shop.gas.request('admins/update', { body: { token, ...more } });
  const [first, sub] = ['admin@example.com', 'sub@example.com'].map(email => adminId(shop, email));

  const before = login(shop, 'sub@example.com').token;
  const after = save(before, { adminId: sub, password: 'password-2' }).data.token;
  assert.deepEqual([canList(before), canList(after)], [false, true]);
  assert.deepEqual(save(after, { adminId: sub, name: '管理 三郎' }), { success: true });
  assert.deepEqual(save(after, { adminId: first, password: 'password-3' }), { success: true });

  const change = (email, oldPassword) => shop.staff('password/change', { email, oldPassword, newPassword: PASSWORD }).data.token;
  assert.equal(canList(change('sub@example.com', 'password-2')), true);
  const staff = change('ichiro@example.com', 'staff-pass');
  assert.equal(canList(staff), false);
  assert.equal(shop.gas.request('payroll/payslip', { body: { token: staff, year: 2026, month: 11 } }).success, true);
});

test('管理者の追加・変更・削除とパスワードの変更は、ほかの保存と重なったら断り、何も変えない', () => {
  const shop = createShop();
  addAdmin(shop);
  const sub = adminId(shop, 'sub@example.com');
  const sheets = () => [MASTER, ADMINS].map(name => shop.gas.values(name));
  const before = sheets();
  const changePassword = () => shop.staff('password/change', { email: 'ichiro@example.com', oldPassword: 'staff-pass', newPassword: PASSWORD });
  shop.gas.host.lockBusy = true;
  for (const save of [
    () => shop.admin('admins', { name: '管理 三郎', email: 'saburo@example.com', password: PASSWORD }),
    () => shop.admin('admins/update', { adminId: sub, name: '管理 三郎' }), () => shop.admin('admins/delete', { adminId: sub }), changePassword,
  ]) assert.match(save().error, /ほかの操作と重なりました/);
  assert.deepEqual(sheets(), before);
  shop.gas.host.lockBusy = false;

  // 今のパスワードを確かめた後に、管理者が別のパスワードに変えたら、上書きしない
  shop.gas.evaluate(`newPassword_ = (function (original) {
    return function (password) {
      const secret = original(password);
      newPassword_ = original;
      updateStaffCore_({ staffId: '${ICHIRO}', password: 'admin-choice' }, { name: '管理 花' });
      return secret;
    };
  })(newPassword_)`);
  assert.match(changePassword().error, /ほかの画面で変わっています/);
  assert.deepEqual([login(shop, 'ichiro@example.com', 'admin-choice').success, login(shop, 'ichiro@example.com').success], [true, false]);
});

test('ログイン: 印のない依頼には読み込み直しを、期限切れにはログインし直しを案内する', () => {
  const shop = createShop();
  const ask = body => shop.gas.request('staff', { body });
  const reload = { success: false, loginRequired: true, error: 'アプリが新しくなりました。画面を読み込み直してください' };
  const again = { ...reload, error: 'ログインの有効期限が切れました。もう一度ログインしてください' };
  assert.deepEqual(shop.gas.request('staff'), reload);
  assert.deepEqual(ask({}), reload);
  assert.deepEqual(shop.gas.request('payroll/payslip', { body: { year: 2026, month: 11 } }), reload);
  assert.deepEqual(ask({ token: '0b8f3a52-1c1d-4a53-9a43-000000000000' }), again); // 前の版で保存されたログイン
  const token = shop.login();
  assert.equal(ask({ token }).success, true);
  shop.now('2026-12-10 20:01');
  assert.deepEqual(ask({ token }), again);
});

test('ログインの印を確かめる（シートを読む）のは、ログインが必要な操作だけ', () => {
  const shop = createShop();
  const token = shop.login('ichiro@example.com', 'staff-pass');
  shop.gas.evaluate('checked = 0; readToken_ = (original => t => { checked++; return original(t); })(readToken_)');
  assert.equal(shop.staff('clock', { staffId: ICHIRO, type: 'clock_in', token }).success, true);
  assert.equal(shop.gas.request('attendance/today', { body: { token }, params: { staffId: ICHIRO } }).success, true);
  assert.equal(shop.gas.evaluate('checked'), 0);
  assert.equal(shop.gas.request('payroll/payslip', { body: { token, year: 2026, month: 11 } }).success, true);
  assert.equal(shop.gas.evaluate('checked'), 1);
});

test('ログイン: パスワードが決まっていない行（シートに手で足した人）では入れない', () => {
  const shop = createShop();
  const add = (id, values) => shop.addStaff({ staff_id: id, name: id, email: id + '@example.com', hire_date: '2026-01-05', ...values });
  add('S100007', { password_hash: '', password_salt: '' });
  add('S100008', { password_hash: '' });
  shop.gas.appendRow(ADMINS, ['A999999', 'hand@example.com', '', '', '管理 四郎', '']);
  for (const email of ['s100007@example.com', 's100008@example.com', 'hand@example.com']) {
    for (const password of ['x', PASSWORD, []]) {
      for (const action of ['auth', 'admin-auth']) {
        assert.equal(shop.staff(action, { email, password }).error, 'メールアドレスまたはパスワードが正しくありません');
      }
      assert.match(shop.staff('password/change', { email, oldPassword: password, newPassword: PASSWORD }).error, /現在のパスワードが正しくありません/);
    }
  }
  // 空のハッシュになるパスワードは、保存しないで断る
  assert.match(updateStaff(shop, { password: [] }).error, /^パスワードを設定できませんでした/);
  assert.equal(login(shop, 'ichiro@example.com', 'staff-pass').success, true);
  // ログインできる管理者は 1 人だけなので、消せない
  assert.match(shop.admin('admins/delete', { adminId: adminId(shop, 'admin@example.com') }).error, /最後の管理者/);
  // 管理者がパスワードを決めれば、ログインできる
  assert.equal(shop.admin('admins/update', { adminId: 'A999999', password: PASSWORD }).success, true);
  assert.equal(login(shop, 'hand@example.com').isAdmin, true);
  assert.equal(shop.admin('admins/delete', { adminId: adminId(shop, 'admin@example.com') }).success, true);
});

test('ログイン: 管理者もパスワードを確かめる。2 人目の管理者は、自分のパスワードで自分としてログインする', () => {
  const shop = createShop();
  assert.equal(shop.admin('admins', { name: '管理 次郎', email: 'Second@Example.com', password: 'second-pass' }).success, true);
  const auth = (email, password) => shop.gas.request('auth', { body: { email, password } });
  for (const [email, password] of [['admin@example.com', 'wrong'], ['admin@example.com', 'second-pass'], ['admin@example.com', 'staff-pass'], ['nobody@example.com', 'admin-pass'], ['admin@example.com', '']]) {
    const error = password ? 'メールアドレスまたはパスワードが正しくありません' : 'メールアドレスとパスワードを入力してください';
    assert.deepEqual(auth(email, password), { success: false, error }, `${email} ${password}`);
  }
  assert.equal(auth('second@example.com', 'second-pass').adminInfo.name, '管理 次郎');
  assert.equal(auth('admin@example.com', 'admin-pass').adminInfo.name, '管理 花');
});

test('ログイン: 返事には本人の情報だけを入れる。メールアドレスの空白・大文字は無視し、入力もれは案内する', () => {
  const shop = createShop();
  shop.setStaff(ICHIRO, { email: ' Ichiro@Example.com ' });
  const { token, ...staff } = login(shop, 'ichiro@example.com', 'staff-pass');
  assert.deepEqual(staff, { success: true, isAdmin: false, staffInfo: { staffId: ICHIRO, email: ' Ichiro@Example.com ', name: NAME, status: 'active' } });
  assert.equal(shop.staff('payroll/payslip', { year: 2026, month: 11, token }).success, true);
  const { token: adminToken, ...admin } = login(shop, ' ADMIN@example.com ', 'admin-pass');
  assert.deepEqual(admin, { success: true, isAdmin: true, adminInfo: { adminId: adminId(shop, 'admin@example.com'), email: 'admin@example.com', name: '管理 花' } });
  assert.equal(shop.gas.request('staff', { body: { token: adminToken } }).success, true);
  for (const [email, password] of [['', 'staff-pass'], ['ichiro@example.com', ''], [undefined, undefined]]) {
    assert.deepEqual(login(shop, email, password ?? null), { success: false, error: 'メールアドレスとパスワードを入力してください' });
  }
});

test('管理者の追加: 氏名・メールアドレス・パスワードのどれかが空なら断る。氏名の前後の空白は除く', () => {
  const shop = createShop();
  for (const lack of ['name', 'email', 'password']) {
    for (const value of ['', undefined]) assert.equal(addAdmin(shop, { [lack]: value }).error, '必須項目が入力されていません', lack);
  }
  assert.equal(shop.gas.rows(ADMINS).length, 1);
  assert.equal(addAdmin(shop, { name: ' 管理 次郎　', email: ' Sub@example.com ' }).success, true);
  const [, added] = shop.gas.rows(ADMINS);
  assert.deepEqual([added['氏名'], added['メールアドレス'], added['作成日時']], ['管理 次郎', 'sub@example.com', '2026-12-10T03:01:00.000Z']);
  assert.match(added['管理者ID'], /^A\d{6}$/);
});

test('ログインの期限: 管理者は 8 時間、スタッフは 24 時間。給与明細で確かめる', () => {
  const shop = createShop({ now: '2026-12-10 12:00' });
  const admin = shop.login();
  const staff = shop.login('ichiro@example.com', 'staff-pass');
  const slip = token => shop.gas.request('payroll/payslip', { body: { token, year: 2026, month: 11 } }).success;
  const list = token => shop.gas.request('staff', { body: { token } }).success;
  const at = { '2026-12-10 19:59': [true, true], '2026-12-10 20:01': [false, true], '2026-12-11 11:59': [false, true], '2026-12-11 12:01': [false, false] };
  for (const [now, expected] of Object.entries(at)) {
    shop.now(now);
    assert.deepEqual([list(admin), slip(staff)], expected, now);
  }
});

test('パスワードの変更: 今のパスワードが違えば変えられない。変わるのは、その人の分だけ', () => {
  const shop = createShop();
  shop.addStaff(hanako);
  assert.equal(shop.admin('admins', { name: '管理 二郎', email: 'admin2@example.com', password: 'second-pass' }).success, true);
  const auth = (email, password) => shop.staff('auth', { email, password }).success;
  const change = (email, oldPassword, newPassword) => shop.staff('password/change', { email, oldPassword, newPassword });
  assert.match(change('hanako@example.com', 'wrong-pass', 'new-pass-1').error, /現在のパスワード/);
  assert.match(change('nobody@example.com', 'staff-pass', 'new-pass-1').error, /見つかりません/);
  assert.equal(auth('hanako@example.com', 'staff-pass'), true);
  assert.equal(change('Hanako@example.com', 'staff-pass', 'new-pass-1').success, true);
  assert.equal(change('admin2@example.com', 'second-pass', 'new-pass-2').success, true);
  assert.deepEqual([auth('hanako@example.com', 'staff-pass'), auth('hanako@example.com', 'new-pass-1'), auth('ichiro@example.com', 'staff-pass')], [false, true, true]);
  assert.deepEqual([auth('admin2@example.com', 'second-pass'), auth('admin2@example.com', 'new-pass-2'), auth('admin@example.com', 'admin-pass')], [false, true, true]);
  // 管理者が直すときも、選んだ人だけ
  const [first] = shop.admin('admins').data;
  assert.equal(shop.admin('admins/update', { adminId: first.adminId, name: '管理 花', email: 'admin@example.com', password: 'new-pass-3' }).success, true);
  assert.deepEqual([auth('admin@example.com', 'new-pass-3'), auth('admin2@example.com', 'new-pass-2')], [true, true]);
  assert.equal(shop.login('admin@example.com', 'new-pass-3').length > 0, true);
});

test('管理者の削除: 選んだ人だけが消え、その人はログインできなくなる', () => {
  const shop = createShop();
  shop.now('2026-12-10 12:01'); // 管理者 ID は登録した時刻から作る
  const { adminId } = shop.admin('admins', { name: '管理 太郎', email: 'taro@example.com', password: 'test-pass-2' }).data;
  assert.ok(shop.login('taro@example.com', 'test-pass-2'));
  const names = () => shop.admin('admins').data.map(a => a.name);
  const [first] = names();
  assert.equal(shop.admin('admins/delete', { adminId: 'A999999' }).success, false);
  assert.deepEqual(names(), [first, '管理 太郎']);
  assert.equal(shop.admin('admins/delete', { adminId }).success, true);
  assert.deepEqual(names(), [first]);
  assert.equal(shop.login('taro@example.com', 'test-pass-2'), undefined);
});

// ---- 日付 ----

test('日付: 1900 年より前は、年の打ち間違いとして断る', () => {
  const shop = createShop();
  const ymd = value => shop.gas.evaluate(`toYmdString_(${value})`);
  for (const value of ["'0026-12-25'", "'26-12-25'", "'1899/12/31'", "'0026-12-25T00:00:00.000Z'", 'new Date(1899, 11, 30, 10, 0)', "new Date('0026-12-25T00:00:00+09:00')"]) {
    assert.equal(ymd(value), '', value);
  }
  for (const value of ["'1900-01-01'", "'1900/1/1'", 'new Date(1900, 0, 1)']) assert.equal(ymd(value), '1900-01-01', value);
  assert.equal(ymd("'2026-12-24T15:00:00.000Z'"), '2026-12-25');

  assert.match(updateStaff(shop, { hireDate: '0026-01-05' }).error, /^入社日の日付が正しくありません/);
  assert.match(updateStaff(shop, { birthDate: '0095-04-10' }).error, /^生年月日の日付が正しくありません/);
  assert.match(updateStaff(shop, { retireDate: '0026-12-31' }).error, /^退職日の日付が正しくありません/);
  assert.match(addStaff(shop, { hireDate: '0026-12-01' }).error, /^入社日の日付が正しくありません/);
  assert.equal(shop.admin('paid-leave/register', { staffId: ICHIRO, leaveDate: '0026-12-11' }).success, false);
  assert.equal(shop.staff('applications/create', { staffId: ICHIRO, date: '0026-12-08', type: 'overtime', reason: 'テスト' }).success, false);
  normalNovember(shop);
  const { netPay } = shop.payroll('2026-11').slip;
  const finalize = payDate => shop.admin('payroll/finalize', { year: 2026, month: 11, payDate, staff: [{ staffId: ICHIRO, netPay }] });
  assert.match(finalize('0026-12-25').error, /支払日/);
  assert.equal(finalize('2026-12-25').success, true);
});

test('生年月日: 入社日（なければ今日）の時点で 15 歳未満になるものは断る', () => {
  const shop = createShop();
  for (const birthDate of ['2026-04-10', '2085-04-10', '2011-01-06']) {
    assert.match(updateStaff(shop, { birthDate }).error, /^生年月日を確認してください（入社日 2026-01-05 の時点で、15 歳未満/);
  }
  assert.equal(updateStaff(shop, { birthDate: '2011-01-05' }).success, true); // 入社日が 15 歳の誕生日
  assert.match(updateStaff(shop, { hireDate: '2025-12-31', leaveCheckedFor: '2025-12-31' }).error, /^生年月日を確認してください（入社日 2025-12-31/);
  assert.match(addStaff(shop, { birthDate: '2011-12-11' }).error, /^生年月日を確認してください（今日の時点で、15 歳未満/);
  assert.equal(addStaff(shop, { birthDate: '2011-12-10' }).success, true);
  // 登録済みの生年月日が誤っていても、ほかの項目は直せる
  shop.setStaff(ICHIRO, { birth_date: '2026-04-10' });
  assert.equal(updateStaff(shop, { transportation: 500, payFromMonth: '2026-12' }).success, true);
  assert.equal(updateStaff(shop, { birthDate: '' }).success, true);
});

// ---- 勤怠申請 ----

test('勤怠申請: 時刻・分数・理由区分を読み取れないときは、保存しないで断る', () => {
  const shop = createShop();
  const apply = (date, details) => shop.staff('applications/create', { staffId: ICHIRO, date, type: 'late_arrival', reason: '電車の遅れ', details });
  const wrong = (key, values, message) => values.forEach(value => {
    const res = apply('2026-12-08', { [key]: value });
    assert.equal(res.success, false, `${key}: ${JSON.stringify(value)} が保存される`);
    assert.match(res.error, message);
  });
  for (const key of ['plannedStart', 'plannedEnd', 'actualStart', 'actualEnd']) {
    wrong(key, ['9時', '=1+1', '12/24', '10:60', '30:00', '10:00 ', '10:00:00', 1000, ['10:00']], /^時刻を読み取れませんでした/);
  }
  for (const key of ['plannedBreak', 'actualBreak', 'overtimeMinutes']) {
    wrong(key, [-1, 1.5, 'abc', '1時間', '', true, [60]], /^休憩・残業の分数を読み取れませんでした/);
  }
  wrong('reasonType', ['x', '=1+1', '会社の都合', ['company']], /^理由区分は/);
  assert.deepEqual(shop.gas.rows('勤怠申請'), []);

  // 画面が送る形は、これまでどおり受け付ける
  const sent = [
    ['2026-12-01', undefined],
    ['2026-12-02', {}],
    ['2026-12-03', { actualStart: '10:40', actualEnd: '19:00', actualBreak: 60, plannedStart: '10:00', plannedEnd: '19:00', plannedBreak: 0, reasonType: 'company' }],
    ['2026-12-04', { actualStart: '9:05', actualEnd: '00:30', actualBreak: 0, plannedStart: '17:00', plannedEnd: '25:00', overtimeMinutes: 30, reasonType: 'personal' }],
    ['2026-12-05', { actualStart: null, actualEnd: '', actualBreak: null }],
  ];
  sent.forEach(([date, details]) => assert.equal(apply(date, details).success, true, date));
  const saved = shop.staff('applications/list', undefined, { staffId: ICHIRO }).data.map(a => a.details);
  assert.deepEqual([saved[0], saved[1], saved[2], saved[4]], [{}, {}, sent[2][1], {}]);
  assert.deepEqual([saved[3].actualStart, saved[3].actualEnd, saved[3].overtimeMinutes, saved[3].reasonType], ['09:05', '00:30', 30, 'personal']);
});

test('勤怠申請: 給与を確定した月には出せない（出勤簿が未提出でも）', () => {
  const shop = createShop();
  shop.shift('2026-11', { [NAME]: weekdays('2026-11', '10:00-19:00') });
  shop.work('2026-11', ICHIRO, weekdays('2026-11', ['10:00', '19:00']));
  shop.tax('2026-11', ICHIRO, 5000, 10000);
  const apply = () => shop.staff('applications/create', { staffId: ICHIRO, date: '2026-11-05', type: 'overtime', reason: '片付け' });
  assert.equal(shop.finalize('2026-11').success, true);
  assert.equal(apply().error, 'この月の給与は確定済みです。直したいときは、管理者に連絡してください');
  assert.deepEqual(shop.gas.rows('勤怠申請'), []);
  shop.admin('payroll/reopen', { year: 2026, month: 11, staffId: ICHIRO });
  assert.equal(apply().success, true);
});

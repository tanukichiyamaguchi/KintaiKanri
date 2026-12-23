// シートの見出し（1 行目）の文字が変えられたとき: その列を空とみなして違う金額・日数にせず、直す見出しを知らせて止める。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createShop, normalNovember, weekdays, ICHIRO, HANAKO, TABLES } from './shop.mjs';

const NAME = '試験 一郎';
const hanako = {
  staff_id: HANAKO, name: '見本 花子', email: 'hanako@example.com', hire_date: '2026-06-01',
  monthly_salary: 240000, birth_date: '1980-04-10', standard_monthly: 240000,
};
const header = (shop, sheet) => shop.gas.values(sheet)[0];
/** 見出しを 1 つだけ書き換える（戻り値: 元に戻す関数）。 */
function rename(shop, sheet, from, to = from + '（変更）') {
  const column = header(shop, sheet).indexOf(from) + 1;
  assert.ok(column, `${sheet} に、見出し「${from}」がない`);
  shop.gas.evaluate(`void __book.getSheetByName('${sheet}').getRange(1, ${column}).setValue('${to}')`);
  return () => rename(shop, sheet, to, from);
}
/** その見出しを直すように、断られたか。 */
const refused = (reply, sheet, name) => {
  assert.equal(reply.success, false, `${sheet}「${name}」: 断られない`);
  assert.match(reply.error, new RegExp(`シート「${sheet}」の 1 行目に、見出し「${name}」が見つかりません。見出しを元に戻してください`));
};
const month = shop => shop.admin('payroll/month', { year: 2026, month: 11 });
/** 1 行目が空になった表。 */
const BLANK_FIRST_ROWS = {
  見出しを消した: ([head, ...rows]) => [head.map(() => ''), ...rows],
  上に行を足した: table => [table[0].map(() => ''), ...table],
};

/** 給与計算に使うシートと見出し。 */
const PAYROLL_HEADERS = {
  'スタッフマスター': ['スタッフID', '氏名', '月給', '交通費', '入社日', 'ステータス', '生年月日', '標準報酬月額', '退職日', '雇用保険'],
  '給与設定': ['適用開始月', '年間休日数', '1日の所定労働分', '変形労働時間制', '日割りの方法'],
  '保険料率': ['適用開始日', '健康保険料率', '介護保険料率', '厚生年金料率', '雇用保険料率'],
  '給与条件の履歴': ['スタッフID', 'この月分まで', '月給', '交通費', '標準報酬月額', '雇用保険'],
  '勤怠申請': ['スタッフID', '日付', '種別', '理由区分', '予定開始時刻', '予定終了時刻', '実績開始時刻', '実績終了時刻', 'ステータス'],
  '有給休暇': ['スタッフID', '取得希望日', 'ステータス'],
  '月次提出': ['スタッフID', '対象年月', 'ステータス'],
  '勤怠_202610': ['日付', 'スタッフID', '出勤', '退勤', '休憩分', '休憩手動', '実労働分'],
  '勤怠_202611': ['日付', 'スタッフID', '出勤', '退勤', '休憩分', '休憩手動', '実労働分'],
  '歩合_202611': ['スタッフID', '項目', '金額'],
  '税額_202611': ['スタッフID', '所得税', '住民税', '年末調整', '課税対象額'],
};

/** 給与計算に使うシートのすべてに、行がある 11 月。 */
function fullNovember() {
  const shop = createShop();
  shop.addStaff(hanako);
  shop.addRow(TABLES.rates, {
    effective_date: '2026-04', health_insurance_rate: 4.925, nursing_insurance_rate: 0.81, pension_rate: 9.15,
    employment_insurance_rate: 0.5, child_support_rate: 0.115,
  });
  shop.shift('2026-11', { [NAME]: { ...weekdays('2026-11', '10:00-19:00'), 5: '有給' } });
  shop.work('2026-10', ICHIRO, { 30: ['10:00', '19:00'] });
  shop.work('2026-11', ICHIRO, weekdays('2026-11', ['10:00', '19:00'], [5]));
  shop.application(ICHIRO, '2026-11-09', 'overtime', 'rejected', {});
  shop.admin('paid-leave/overview'); // 「有給」を登録する
  shop.approveMonth(ICHIRO, '2026-11');
  assert.equal(shop.admin('staff/update', { staffId: ICHIRO, transportation: 5000, payFromMonth: '2026-12' }).success, true);
  shop.tax('2026-11', ICHIRO, 5000, 10000, { incentives: [{ name: '指名', amount: 3000 }] });
  return shop;
}

test('給与計算: 使うシートの見出しが 1 つでも変わっていれば、金額を出さず、確定もしない。戻せば同じ金額になる', () => {
  const shop = fullNovember();
  const before = month(shop);
  assert.equal(before.success, true);
  const { netPay } = shop.payroll('2026-11').slip;
  for (const [sheet, names] of Object.entries(PAYROLL_HEADERS)) {
    for (const name of names) {
      const restore = rename(shop, sheet, name);
      refused(month(shop), sheet, name);
      refused(shop.finalize('2026-11', ICHIRO, netPay), sheet, name);
      restore();
    }
  }
  assert.deepEqual(month(shop), before);
  // 子育て支援金率は、前の版のシートには無い列なので、率が入っていないことで気づく
  rename(shop, '保険料率', '子育て支援金率');
  assert.match(shop.finalize('2026-11', ICHIRO, netPay).error, /子ども・子育て支援金は、本人負担分の率を/);
  assert.equal(shop.gas.hasSheet('給与_202611'), false);
});

test('確定した給与: 給与シートの見出しが変わっていれば、明細を出さず、その月の勤怠も変えさせない（確定が消えたことにならない）', () => {
  const shop = createShop();
  normalNovember(shop);
  assert.equal(shop.finalize('2026-11').success, true);
  const slip = () => shop.admin('payroll/payslip', { year: 2026, month: 11, staffId: ICHIRO });
  const edit = () => shop.admin('attendance/bulk-save', {
    staffId: ICHIRO, year: 2026, month: 11, editorRole: 'admin', reason: '打刻もれ', rows: [{ date: '2026-11-02', clockIn: '09:00', clockOut: '19:00' }],
  });
  assert.equal(slip().data.slip.netPay, 206806);
  for (const name of header(shop, '給与_202611')) {
    const restore = rename(shop, '給与_202611', name);
    refused(slip(), '給与_202611', name);
    refused(month(shop), '給与_202611', name);
    refused(edit(), '給与_202611', name);
    restore();
  }
  assert.equal(slip().data.slip.netPay, 206806);
  assert.match(edit().error, /確定済みのため、変更できません/);
});

test('1 行目が空になったシートは、記録がないことにして計算しないで、直す見出しを知らせて止める', () => {
  const shop = fullNovember();
  const slip = () => shop.admin('payroll/payslip', { year: 2026, month: 11, staffId: ICHIRO });
  const edit = () => shop.admin('attendance/bulk-save', {
    staffId: ICHIRO, year: 2026, month: 11, editorRole: 'admin', reason: '打刻もれ', rows: [{ date: '2026-11-02', clockIn: '09:00', clockOut: '19:00' }],
  });
  const stopsWhenBlank = (sheet, actions) => {
    const table = shop.gas.values(sheet);
    for (const [label, blank] of Object.entries(BLANK_FIRST_ROWS)) {
      shop.gas.setSheet(sheet, blank(table));
      for (const action of actions) {
        const reply = action();
        assert.equal(reply.success, false, `${sheet} ${label}`);
        assert.match(reply.error, new RegExp(`シート「${sheet}」の 1 行目に、見出し「.*が見つかりません。見出しを元に戻してください`));
      }
    }
    shop.gas.setSheet(sheet, table);
  };
  const before = month(shop);
  const { netPay } = shop.payroll('2026-11').slip;
  for (const sheet of Object.keys(PAYROLL_HEADERS)) stopsWhenBlank(sheet, [() => month(shop), () => shop.finalize('2026-11', ICHIRO, netPay)]);
  assert.deepEqual(month(shop), before);
  assert.equal(shop.finalize('2026-11', ICHIRO, netPay).success, true);
  stopsWhenBlank('給与_202611', [() => month(shop), slip, edit]); // 確定が消えたことにして、勤怠を変えさせない
  assert.equal(slip().data.slip.netPay, netPay);
});

test('見出しの行が消されて、記録が 1 行だけ残ったシートも、記録がないことにしないで止める。見出しだけのシートは、行がないとみなす', () => {
  const shop = fullNovember();
  const before = month(shop);
  const { netPay } = shop.payroll('2026-11').slip;
  for (const sheet of ['給与設定', '保険料率', '給与条件の履歴', '勤怠申請', '有給休暇', '月次提出', '勤怠_202610', '歩合_202611', '税額_202611']) {
    const table = shop.gas.values(sheet);
    assert.equal(table.length, 2, sheet);
    shop.gas.setSheet(sheet, table.slice(1));
    for (const reply of [month(shop), shop.finalize('2026-11', ICHIRO, netPay)]) {
      assert.equal(reply.success, false, sheet);
      assert.match(reply.error, new RegExp(`シート「${sheet}」の 1 行目に、見出し「.*が見つかりません。見出しを元に戻してください`));
    }
    shop.gas.setSheet(sheet, table.slice(0, 1));
    assert.equal(month(shop).success, true, `${sheet} の見出しだけ`);
    shop.gas.setSheet(sheet, table);
  }
  assert.deepEqual(month(shop), before);
  // 確定した記録が 1 行だけのシートでも、未確定に戻ったことにして、勤怠を変えさせたり、もう一度確定させたりしない
  assert.equal(shop.finalize('2026-11', ICHIRO, netPay).success, true);
  const table = shop.gas.values('給与_202611');
  shop.gas.setSheet('給与_202611', table.slice(1));
  const edit = shop.admin('attendance/bulk-save', {
    staffId: ICHIRO, year: 2026, month: 11, editorRole: 'admin', reason: '打刻もれ', rows: [{ date: '2026-11-02', clockIn: '09:00', clockOut: '19:00' }],
  });
  for (const reply of [month(shop), shop.finalize('2026-11', ICHIRO, netPay), edit]) assert.match(reply.error, /シート「給与_202611」の 1 行目に、見出し「/);
  assert.equal(shop.gas.values('給与_202611').length, 1);
  // 前の版で作られた、見出しだけのシート（足りない列がある）には、列を足して確定できる
  shop.gas.setSheet('給与_202611', [['スタッフID', '氏名', '月給']]);
  assert.equal(shop.finalize('2026-11', ICHIRO, netPay).success, true);
  assert.equal(shop.payroll('2026-11').finalized, true);
});

test('同じ見出しの列が 2 つあっても、書き込む列と同じ列を読む（変えた内容が、もう一方の列の古い値に戻らない）', () => {
  const shop = createShop();
  const copy = (sheet, name) => {
    const table = shop.gas.values(sheet);
    shop.gas.setSheet(sheet, table.map(row => [...row, row[table[0].indexOf(name)]])); // 列をコピーして、右に貼り付けた
  };
  copy('スタッフマスター', '月給');
  copy('スタッフマスター', '有給残日数');
  assert.equal(shop.admin('staff/update', { staffId: ICHIRO, monthlySalary: 270000, payFromMonth: '2026-11' }).success, true);
  assert.equal(shop.admin('paid-leave/register', { staffId: ICHIRO, leaveDate: '2026-12-24' }).success, true);
  assert.equal(shop.admin('paid-leave/register', { staffId: ICHIRO, leaveDate: '2026-12-25' }).success, true);
  const { monthlySalary, paidLeaveBalance } = shop.admin('staff/detail', undefined, { staffId: ICHIRO }).data;
  assert.deepEqual([monthlySalary, paidLeaveBalance, shop.payroll('2026-11').slip.baseSalary], [270000, 18, 270000]); // 10 日 + 付与 10 日 − 2 日
});

test('有給: 有給のシートの見出しが変わっている間は、付与もシフト表からの登録もしない（毎日くり返して、残日数がずれない）', () => {
  const shop = createShop({ now: '2026-12-10 12:00' });
  shop.setStaff(ICHIRO, { hire_date: '2026-01-14', paid_leave_balance: 0 });
  shop.shift('2026-12', { [NAME]: { 24: '有給' } });
  const overview = () => shop.admin('paid-leave/overview');
  const state = () => [shop.gas.rows('スタッフマスター')[0]['有給残日数'], shop.gas.rows('有給休暇').length, shop.gas.rows('有給付与履歴').length];
  assert.equal(overview().success, true);
  assert.deepEqual(state(), [9, 1, 1]); // 10 日付与 − 1 日
  let day = 10;
  for (const [sheet, names] of [['有給休暇', ['ID', 'スタッフID', '取得希望日', 'ステータス', '備考']], ['有給付与履歴', ['ID', 'スタッフID', '区分', '対象日', '日数', '付与回数']]]) {
    for (const name of names) {
      const restore = rename(shop, sheet, name);
      shop.now(`2026-12-${++day} 12:00`);
      refused(overview(), sheet, name);
      refused(shop.admin('paid-leave/register', { staffId: ICHIRO, leaveDate: '2026-12-28' }), sheet, name);
      assert.deepEqual(state(), [9, 1, 1], `${sheet}「${name}」`);
      restore();
    }
  }
  shop.shift('2026-12', { [NAME]: { 24: '有給', 28: '有給' } });
  shop.now('2026-12-21 12:00');
  assert.equal(overview().success, true);
  assert.deepEqual(state(), [8, 2, 1]); // 戻したら、また動く
});

test('有給のメニュー: 見出しが変わっていて反映できないときは、待つようにではなく、直す見出しを知らせる', () => {
  const shop = createShop({ now: '2026-12-10 12:00' });
  let shown;
  shop.gas.host.ui = { ButtonSet: { OK: 'OK' }, alert: (title, text) => { shown = [title, text]; } };
  const press = menu => { shop.gas.evaluate(`${menu}()`); return shown; };
  const menus = ['menuSyncShiftPaidLeave', 'menuProcessPaidLeaveGrants'];
  menus.forEach(press);
  const restore = rename(shop, '有給休暇', 'ステータス');
  for (const menu of menus) {
    assert.deepEqual(press(menu), ['反映に失敗しました', 'シート「有給休暇」の 1 行目に、見出し「ステータス」が見つかりません。見出しを元に戻してください']);
  }
  restore();
  assert.deepEqual(menus.map(menu => press(menu)[0]), ['シフト表の有給', '有給の自動付与']);
  shop.gas.host.lockBusy = true;
  for (const menu of menus) assert.match(press(menu)[1], /^ほかの処理が実行中のため/);
});

test('スタッフの保存: 見出しが変わっていれば断り、同じ意味の列を足さない（ほかの人の交通費などが、空になったことにならない）', () => {
  const shop = createShop();
  shop.setStaff(ICHIRO, { transportation: 5000 });
  for (const name of ['氏名', '交通費', '雇用保険']) {
    const restore = rename(shop, 'スタッフマスター', name);
    const headers = header(shop, 'スタッフマスター');
    refused(shop.admin('staff/update', { staffId: ICHIRO, birthDate: '1995-05-10' }), 'スタッフマスター', name);
    refused(shop.staff('auth/register', { name: '見本 花子', email: 'hanako@example.com', password: 'staff-pass' }), 'スタッフマスター', name);
    assert.deepEqual(header(shop, 'スタッフマスター'), headers);
    restore();
  }
  assert.equal(shop.admin('staff/update', { staffId: ICHIRO, birthDate: '1995-05-10' }).success, true);
  assert.deepEqual(shop.gas.rows('スタッフマスター').map(r => [r['交通費'], r['生年月日']]), [[5000, '1995-05-10 00:00']]);
});

test('設定の保存: 給与設定・保険料率・給与条件の履歴の見出しが変わっていれば断り、列を足さない', () => {
  const shop = fullNovember();
  const rates = { effectiveMonth: '2026-04', health: 4.925, childSupport: 0.115, nursing: 0.81, pension: 9.15, employment: 0.5 };
  const saves = {
    '給与設定': ['年間休日数', () => shop.settings()],
    '保険料率': ['健康保険料率', () => shop.admin('payroll/rates/save', rates)],
    '給与条件の履歴': ['月給', () => shop.admin('staff/update', { staffId: ICHIRO, monthlySalary: 270000, payFromMonth: '2027-01' })],
  };
  for (const [sheet, [name, save]] of Object.entries(saves)) {
    const restore = rename(shop, sheet, name);
    const table = shop.gas.values(sheet);
    refused(save(), sheet, name);
    assert.deepEqual(shop.gas.values(sheet), table);
    restore();
    assert.equal(save().success, true, sheet);
  }
});

test('前の版で作ったシート: まだ無い列は変えられた見出しとみなさず、保存するときに足す', () => {
  const shop = createShop();
  const columns = (sheet, count) => shop.gas.setSheet(sheet, shop.gas.values(sheet).map(row => row.slice(0, count)));
  columns('スタッフマスター', 11); // 標準報酬月額・退職日・雇用保険が無い
  const oldSalary = [
    'スタッフID', '氏名', '基本給', '総労働時間', '残業時間', '深夜時間', '休日労働時間', '残業手当', '深夜手当', '休日手当', '交通費', 'インセンティブ',
    '総支給', '遅刻控除', '早退控除', '健康保険料', '介護保険料', '厚生年金', '雇用保険料', '所得税', '住民税', '控除合計', '差引支給額',
  ];
  shop.gas.setSheet('給与_202611', [oldSalary, oldSalary.map((name, i) => [ICHIRO, NAME][i] ?? 1000 * i)]);
  shop.shift('2026-11', { [NAME]: weekdays('2026-11', '10:00-19:00') });
  shop.work('2026-11', ICHIRO, weekdays('2026-11', ['10:00', '19:00']));
  shop.approveMonth(ICHIRO, '2026-11');
  shop.gas.setSheet('税額_202611', [['スタッフID', '氏名', '所得税', '住民税', '更新日時'], [ICHIRO, NAME, 5000, 10000, '']]);
  assert.match(shop.payroll('2026-11').issues.map(x => x.message).join(), /標準報酬月額が登録されていません/);
  assert.equal(shop.admin('staff/update', { staffId: ICHIRO, standardMonthly: 260000, payFromMonth: '2026-11' }).success, true);
  assert.deepEqual(header(shop, 'スタッフマスター').slice(10), ['生年月日', '標準報酬月額', '退職日', '雇用保険']);
  assert.equal(shop.finalize('2026-11', ICHIRO, 206806).success, true);
  assert.deepEqual(shop.gas.rows('給与_202611').map(r => [r['ステータス'], r['差引支給額']]), [['', 22000], ['確定', 206806]]);
});

test('打刻と勤怠の保存は、関係のない見出しが変わっていても止めない', () => {
  const shop = createShop({ now: '2026-12-10 10:00' });
  rename(shop, 'スタッフマスター', '交通費');
  rename(shop, '編集履歴', '旧値');
  assert.equal(shop.staff('clock', { staffId: ICHIRO, type: 'clock_in', timestamp: '2026-12-10T10:00:00+09:00' }).success, true);
  assert.equal(shop.admin('attendance/bulk-save', {
    staffId: ICHIRO, year: 2026, month: 12, editorRole: 'admin', reason: '打刻もれ', rows: [{ date: '2026-12-09', clockIn: '10:00', clockOut: '19:00' }],
  }).success, true);
  assert.deepEqual(shop.gas.rows('編集履歴').map(r => [r['フィールド'], r['旧値（変更）'], r['旧値'], r['新値']]), [
    ['出勤', '', '', '10:00'], ['退勤', '', '', '19:00'], ['休憩分', '', '0', '60'],
  ]);
});

test('これまでのシートの見出しと、書いてある言葉（種別・状態など）を変えない。変えると、前の記録を読めなくなる', () => {
  const shop = fullNovember();
  shop.gas.evaluate('[SHEETS.PAID_LEAVE_GRANTS, SHEETS.SHIFT_REQUESTS, SHEETS.ATTENDANCE_HISTORY].forEach(getOrCreateSheet)');
  const used = {
    'スタッフマスター': 'スタッフID,メールアドレス,パスワードハッシュ,ソルト,氏名,月給,交通費,入社日,有給残日数,ステータス,生年月日',
    '管理者': '管理者ID,メールアドレス,パスワードハッシュ,ソルト,氏名,作成日時',
    '勤怠_202611': '日付,スタッフID,氏名,出勤,退勤,退勤区分,休憩分,休憩手動,実労働分,遅刻分,早退分,休日,備考,入力方法',
    '勤怠申請': 'ID,スタッフID,スタッフ名,日付,種別,理由,理由区分,予定開始時刻,予定終了時刻,実績開始時刻,実績終了時刻,'
      + '予定休憩(分),実績休憩(分),残業(分),ステータス,提出日時,審査日時,審査者,却下理由',
    '月次提出': 'スタッフID,スタッフ名,対象年月,ステータス,提出日時,審査日時,審査者,備考,却下理由',
    '有給休暇': 'ID,スタッフID,氏名,申請日,取得希望日,ステータス,承認日,備考',
    '有給付与履歴': 'ID,スタッフID,氏名,区分,対象日,日数,付与回数,勤続期間,有効期限,処理後の残日数,記録日時,備考',
    '希望休申請': 'ID,スタッフID,スタッフ名,対象年月,日付,ステータス,却下理由,審査日時,審査者,提出日時,備考',
    '編集履歴': '日付,スタッフID,フィールド,旧値,新値,編集日時,編集者,編集者種別,理由',
    '税額_202611': 'スタッフID,氏名,所得税,住民税,更新日時',
    '歩合_202611': 'スタッフID,氏名,項目,金額,備考',
  };
  for (const [sheet, labels] of Object.entries(used)) {
    assert.deepEqual(labels.split(',').filter(label => !header(shop, sheet).includes(label)), [], sheet);
  }
  const words = {
    遅刻: 'late_arrival', 早退: 'early_leave', 残業: 'overtime', 欠勤: 'absence', シフト外勤務: 'extra_work', 時刻変更: 'shift_change', 休憩相違: 'break_deviation',
    審査待ち: 'pending', 承認待ち: 'submitted', 下書き: 'draft', 承認: 'approved', 却下: 'rejected', 取消: 'cancelled',
    打刻: 'punch', 手動入力: 'manual', 通常: 'normal', 打刻忘れ: 'forgot', スタッフ: 'staff', 管理者: 'admin',
    在籍: 'active', 退職: 'inactive', 会社都合: 'company', 個人都合: 'personal', 確定: 'finalized', 確定取消: 'reopened',
  };
  for (const [word, key] of Object.entries(words)) {
    assert.deepEqual([shop.gas.call('normalizeEnumValueFromCell_', 'status', word), shop.gas.call('localizeEnumValue_', key)], [key, word]);
  }
});

test('状態の言葉は、日本語でも前の版の英語でも同じに読む。備考などに書いた同じ言葉は、書いたとおりに残す', () => {
  const shop = createShop();
  shop.paidLeave(ICHIRO, '2026-12-08', 'pending');
  shop.paidLeave(ICHIRO, '2026-12-09', 'approved');
  shop.setCell('有給休暇', 1, '備考', '承認');
  shop.setCell('有給休暇', 2, 'ステータス', 'approved');
  assert.deepEqual(shop.admin('paid-leave/all').data.map(r => [r.leaveDate, r.status, r.remarks]),
    [['2026-12-08', 'pending', '承認'], ['2026-12-09', 'approved', '']]);
});

test('表の右の、見出しのない列にメモが書いてあっても、行を読み落とさず、同じ給与になる', () => {
  const shop = fullNovember();
  const before = month(shop);
  assert.equal(before.success, true);
  for (const sheet of Object.keys(PAYROLL_HEADERS)) {
    shop.gas.evaluate(`{ const s = __book.getSheetByName('${sheet}'); s.getRange(2, s.getLastColumn() + 2).setValue('確認済み'); }`);
    assert.deepEqual(month(shop), before, sheet);
  }
});

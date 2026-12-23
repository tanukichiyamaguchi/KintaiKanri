/**
 * KATEstageLASH 勤怠管理システム - サーバー（Google Apps Script）
 *
 * このファイルと Payroll.gs（給与計算）の 2 つで動く。設定と反映の手順は docs/GAS_DEPLOYMENT.md。
 */

// Configuration
const SPREADSHEET_ID = '1cQJf5tgTwRIpNUU-rtQMeSCn9DKti4qyzTm-1j2DXC0'; // KintaiKanri spreadsheet
const WEEKLY_HOURS = 44; // Beauty industry special measure

// このコードのバージョン。Apps Script に最新コードが反映されているかを
// メニュー「コードのバージョンを確認」で確認するための目印。
const CODE_VERSION = '2026-12-23.6 (給与計算を作り直し: 残業は 1 日 8 時間超・週 44 時間超、令和 8 年度の保険料率、確定と給与明細 / 勤怠の休憩・実働はサーバーで計算し、修正の履歴を残す / 出勤簿に備考（有給・欠勤・遅刻など）を表示 / 有給の自動付与・シフト表の「有給」の自動登録・年 5 日の有給のお知らせ)';

// 月次出勤簿の提出期限: 毎月 7 日（前月分の出勤簿）。過ぎても打刻はできる
const MONTHLY_SUBMISSION_DEADLINE_DAY = 7;

// PBKDF2 iteration count for password hashing
const PBKDF2_ITERATIONS = 10000;

// Sheet names (日本語に統一)
const SHEETS = {
  STAFF_MASTER: 'スタッフマスター',
  ADMINS: '管理者',
  PAID_LEAVE: '有給休暇',
  INSURANCE_RATES: '保険料率',
  PAYROLL_SETTINGS: '給与設定',
  // 月給・交通費・標準報酬月額を変えたとき、変える前の額をいつの分まで使うかの記録
  PAY_HISTORY: '給与条件の履歴',
  APPLICATIONS: '勤怠申請',
  SUBMISSIONS: '月次提出',
  ATTENDANCE_HISTORY: '編集履歴',
  SHIFT_REQUESTS: '希望休申請',
  // 有給の付与・時効消滅・管理者による調整の記録（有給の自動付与で使う）
  PAID_LEAVE_GRANTS: '有給付与履歴',
};

// 旧シート名 → 新シート名のマッピング（移行ヘルパで使用）
const LEGACY_SHEET_NAME_MAP = {
  'staff_master': SHEETS.STAFF_MASTER,
  'admins': SHEETS.ADMINS,
  'paid_leave': SHEETS.PAID_LEAVE,
  'insurance_rates': SHEETS.INSURANCE_RATES,
  'applications': SHEETS.APPLICATIONS,
  'submissions': SHEETS.SUBMISSIONS,
  'attendance_history': SHEETS.ATTENDANCE_HISTORY,
  'shift_requests': SHEETS.SHIFT_REQUESTS,
};

// シートのカラムヘッダー: 英語キー(コード) ↔ 日本語ラベル(表示) のマッピング。
// コード内では英語キー（snake_case）でアクセスし、シート上の表示は日本語にする。
// sheetToObjects / findHeaderIndex_ などの helper が両方向を吸収する。
const HEADER_LABELS = {
  'id': 'ID',
  'staff_id': 'スタッフID',
  'staff_name': 'スタッフ名',
  'admin_id': '管理者ID',
  'email': 'メールアドレス',
  'password_hash': 'パスワードハッシュ',
  'password_salt': 'ソルト',
  'name': '氏名',
  'monthly_salary': '月給',
  'transportation': '交通費',
  'hire_date': '入社日',
  'paid_leave_balance': '有給残日数',
  'status': 'ステータス',
  'birth_date': '生年月日',
  'created_at': '作成日時',
  'request_date': '申請日',
  'leave_date': '取得希望日',
  'approved_date': '承認日',
  'remarks': '備考',
  'effective_date': '適用開始日',
  'effective_month': '適用開始月',
  'health_insurance_rate': '健康保険料率',
  'nursing_insurance_rate': '介護保険料率',
  'pension_rate': '厚生年金料率',
  'employment_insurance_rate': '雇用保険料率',
  'child_support_rate': '子育て支援金率',
  'updated_at': '更新日時',
  'updated_by': '更新者',
  'standard_monthly': '標準報酬月額',
  'retire_date': '退職日',
  'employment_enrollment': '雇用保険',
  'until_month': 'この月分まで',
  'annual_holidays': '年間休日数',
  'daily_work_minutes': '1日の所定労働分',
  'variable_hours': '変形労働時間制',
  'proration_method': '日割りの方法',
  'date': '日付',
  'type': '種別',
  'reason': '理由',
  'details_json': '詳細(JSON)',
  'details_summary': '内容',
  'reason_type': '理由区分',
  'planned_start': '予定開始時刻',
  'planned_end': '予定終了時刻',
  'actual_start': '実績開始時刻',
  'actual_end': '実績終了時刻',
  'planned_break_min': '予定休憩(分)',
  'actual_break_min': '実績休憩(分)',
  'overtime_min': '残業(分)',
  'submitted_at': '提出日時',
  'reviewed_at': '審査日時',
  'reviewed_by': '審査者',
  'rejection_reason': '却下理由',
  'year_month': '対象年月',
  'field': 'フィールド',
  'old_value': '旧値',
  'new_value': '新値',
  'edited_at': '編集日時',
  'edited_by': '編集者',
  'editor_role': '編集者種別',
  'target_year_month': '対象年月',
  'days_json': '希望日(JSON)',
  'days_summary': '日付別状況',
  'clock_in': '出勤',
  'clock_out': '退勤',
  'clock_out_type': '退勤区分',
  'break_minutes': '休憩分',
  'break_minutes_is_manual': '休憩手動',
  'work_minutes': '実労働分',
  'late_minutes': '遅刻分',
  'early_leave_minutes': '早退分',
  'is_holiday': '休日',
  'source': '入力方法',
  'pay_date': '支払日',
  'work_days': '出勤日数',
  'paid_leave_days': '有給日数',
  'absence_days': '欠勤日数',
  'overtime_minutes': '時間外労働分',
  'overtime_in_plan_minutes': 'うち所定内の時間外分',
  'overtime_60_minutes': 'うち60時間超分',
  'extra_minutes': '所定外労働分',
  'night_minutes': '深夜労働分',
  'legal_holiday_minutes': '法定休日労働分',
  'late_early_minutes': '遅刻早退分',
  'base_salary': '基本給',
  'overtime_pay': '残業手当',
  'extra_pay': '所定外手当',
  'night_pay': '深夜手当',
  'holiday_pay': '休日手当',
  'incentive': 'インセンティブ',
  'incentive_detail': '歩合の内訳',
  'incentive_premium': '歩合の割増',
  'absence_deduction': '欠勤控除',
  'late_early_deduction': '遅刻早退控除',
  'gross_pay': '総支給',
  'health_insurance': '健康保険料',
  'child_support': '子育て支援金',
  'nursing_insurance': '介護保険料',
  'pension': '厚生年金',
  'employment_insurance': '雇用保険料',
  'income_tax': '所得税',
  'resident_tax': '住民税',
  'year_end_adjustment': '年末調整',
  'total_deduction': '控除合計',
  'net_pay': '差引支給額',
  'taxable_amount': '課税対象額',
  'hourly_rate': '1時間あたりの賃金',
  'rate_month': '保険料率',
  'finalized_at': '確定日時',
  'finalized_by': '確定者',
  'item_name': '項目',
  'amount': '金額',
  // 有給付与履歴
  'kind': '区分',
  'target_date': '対象日',
  'days': '日数',
  'grant_no': '付与回数',
  'service_length': '勤続期間',
  'expires_on': '有効期限',
  'balance_after': '処理後の残日数',
  'recorded_at': '記録日時',
};

// 日本語 → 英語の逆引き（実行時に1回だけ構築）
const REVERSE_HEADER_LABELS = (function () {
  const out = {};
  for (const k in HEADER_LABELS) {
    if (Object.prototype.hasOwnProperty.call(HEADER_LABELS, k)) {
      out[HEADER_LABELS[k]] = k;
    }
  }
  return out;
})();

// 列に格納される選択値 (enum) の英語キー ↔ 日本語ラベル。
// シート上は日本語で表示し、コード上は従来通り英語キーで比較する。
// sheetToObjects が読込時に日本語→英語へ正規化し、setRowValuesByColumnNames_/
// localizeEnumValue_ が書込時に英語→日本語へ変換する。
const ENUM_LABEL_MAP = {
  // 申請種別 (application.type / shift diff kind)
  'late_arrival': '遅刻',
  'early_leave': '早退',
  'overtime': '残業',
  'absence': '欠勤',
  'extra_work': 'シフト外勤務',
  'shift_change': '時刻変更',
  'break_deviation': '休憩相違',
  // 申請 / 有給 / 希望休のステータス
  'pending': '審査待ち',
  // 月次提出のステータス（『審査待ち』とは別概念のため区別）
  'submitted': '承認待ち',
  'draft': '下書き',
  // 共通の承認結果
  'approved': '承認',
  'rejected': '却下',
  'cancelled': '取消',
  // 勤怠の入力経路
  'punch': '打刻',
  'manual': '手動入力',
  // 退勤区分
  'normal': '通常',
  'forgot': '打刻忘れ',
  // 編集者種別
  'staff': 'スタッフ',
  'admin': '管理者',
  // スタッフ在籍状況
  'active': '在籍',
  'inactive': '退職',
  // 遅刻/早退の理由区分
  'company': '会社都合',
  'personal': '個人都合',
  // 給与の状態
  'finalized': '確定',
  'reopened': '確定取消',
};

const REVERSE_ENUM_LABEL_MAP = (function () {
  const out = {};
  for (const k in ENUM_LABEL_MAP) {
    if (Object.prototype.hasOwnProperty.call(ENUM_LABEL_MAP, k)) {
      out[ENUM_LABEL_MAP[k]] = k;
    }
  }
  return out;
})();

// enum 値として localize/normalize 対象とする列キーの集合（英語キーで指定）
const ENUM_COLUMNS = {
  'type': true,
  'status': true,
  'source': true,
  'clock_out_type': true,
  'editor_role': true,
  'reason_type': true,
};

// 英語キー → 日本語ラベル。未登録キーはそのまま返す（user 入力テキスト等を破壊しないため）。
function localizeEnumValue_(value) {
  if (typeof value !== 'string') return value;
  return ENUM_LABEL_MAP[value] || value;
}

// セル値（日本語ラベル想定）から英語キーに正規化する。
// columnName が enum カラムでない、または値が未登録の場合は as-is で返す。
function normalizeEnumValueFromCell_(columnName, value) {
  if (!ENUM_COLUMNS[columnName]) return value;
  if (typeof value !== 'string') return value;
  return REVERSE_ENUM_LABEL_MAP[value] || value;
}

// 英語 headers 配列 → 日本語 labels 配列。
// 既知の英語キーのみ翻訳、未登録のものはそのまま通す。
function localizeHeaders_(headers) {
  if (!headers) return [];
  return headers.map(function (h) {
    if (typeof h !== 'string') return h;
    return HEADER_LABELS[h] || h;
  });
}

// 与えた headers 行 (英語/日本語混在許容) から、英語キー or 日本語キー どちらでも
// 該当する列の 0-indexed インデックスを返す。見つからなければ -1。
function findHeaderIndex_(headers, key) {
  if (!headers || !headers.length || !key) return -1;
  // 直接ヒット
  const direct = headers.indexOf(key);
  if (direct !== -1) return direct;
  // key が英語 → 日本語ラベルでも探す
  const ja = HEADER_LABELS[key];
  if (ja) {
    const i = headers.indexOf(ja);
    if (i !== -1) return i;
  }
  // key が日本語 → 英語キーでも探す
  const en = REVERSE_HEADER_LABELS[key];
  if (en) {
    const i = headers.indexOf(en);
    if (i !== -1) return i;
  }
  // 見出しの前後に空白（全角も）があっても探す（見つからないと、その列がだまって無視されるため）
  return headers.findIndex(function (h) { return typeof h === 'string' && [key, ja, en].indexOf(h.trim()) !== -1; });
}

// 月次シート名（年・月から組み立てる）
function shiftSheetName(year, month) {
  return 'シフト_' + year + String(month).padStart(2, '0');
}
function attendanceSheetName_(year, month) {
  return '勤怠_' + year + String(month).padStart(2, '0');
}
function salarySheetName_(year, month) {
  return '給与_' + year + String(month).padStart(2, '0');
}
function taxSheetName_(year, month) {
  return '税額_' + year + String(month).padStart(2, '0');
}
function incentiveSheetName_(year, month) {
  return '歩合_' + year + String(month).padStart(2, '0');
}

const STAFF_MASTER_HEADERS = [
  'staff_id', 'email', 'password_hash', 'password_salt', 'name',
  'monthly_salary', 'transportation', 'hire_date', 'paid_leave_balance', 'status', 'birth_date',
  'standard_monthly', 'retire_date', 'employment_enrollment',
];

/**
 * 初期セットアップ - この関数を一度実行してすべてのシートを作成
 * Run this function once to set up all sheets
 */
function setupSystem() {
  const ss = getSpreadsheet();

  // Create all master sheets
  const sheetsToCreate = [
    {
      name: SHEETS.STAFF_MASTER,
      headers: STAFF_MASTER_HEADERS
    },
    {
      name: SHEETS.ADMINS,
      headers: ['admin_id', 'email', 'password_hash', 'password_salt', 'name', 'created_at']
    },
    {
      name: SHEETS.PAID_LEAVE,
      headers: ['id', 'staff_id', 'name', 'request_date', 'leave_date', 'status', 'approved_date', 'remarks']
    },
    {
      name: SHEETS.INSURANCE_RATES,
      headers: INSURANCE_RATE_HEADERS
    },
    {
      name: SHEETS.PAYROLL_SETTINGS,
      headers: PAYROLL_SETTING_HEADERS
    },
    {
      name: SHEETS.PAY_HISTORY,
      headers: PAY_HISTORY_HEADERS
    },
    {
      // handleCreateApplication が書き込むフラットスキーマと一致させる。
      // 旧 details_json ベースの定義のまま setupSystem でシート作成すると、
      // reason_type/planned_start 等がヘッダー無しの列にずれて書かれ、
      // 残業分・会社都合区分などが読み取れず給与控除が誤る不具合があった。
      name: SHEETS.APPLICATIONS,
      headers: ['id', 'staff_id', 'staff_name', 'date', 'type', 'reason',
        'reason_type', 'planned_start', 'planned_end', 'actual_start', 'actual_end',
        'planned_break_min', 'actual_break_min', 'overtime_min',
        'status', 'submitted_at', 'reviewed_at', 'reviewed_by', 'rejection_reason']
    },
    {
      name: SHEETS.SUBMISSIONS,
      headers: ['staff_id', 'staff_name', 'year_month', 'status', 'submitted_at', 'reviewed_at', 'reviewed_by', 'remarks', 'rejection_reason']
    },
    {
      name: SHEETS.ATTENDANCE_HISTORY,
      headers: ['date', 'staff_id', 'field', 'old_value', 'new_value', 'edited_at', 'edited_by', 'editor_role', 'reason']
    },
    {
      name: SHEETS.SHIFT_REQUESTS,
      headers: ['id', 'staff_id', 'staff_name', 'target_year_month', 'days_json', 'remarks', 'submitted_at']
    },
    {
      name: SHEETS.PAID_LEAVE_GRANTS,
      headers: PAID_LEAVE_GRANT_HEADERS
    }
  ];

  for (const sheetInfo of sheetsToCreate) {
    let sheet = ss.getSheetByName(sheetInfo.name);
    if (!sheet) {
      sheet = ss.insertSheet(sheetInfo.name);
      Logger.log('Created sheet: ' + sheetInfo.name);
    }

    // 新規シートはデフォルトカラム数が少ない可能性があるため、必要数まで拡張する
    if (sheet.getMaxColumns() < sheetInfo.headers.length) {
      sheet.insertColumnsAfter(sheet.getMaxColumns(), sheetInfo.headers.length - sheet.getMaxColumns());
    }
    // Set headers if row 1 is empty
    const firstRow = sheet.getRange(1, 1, 1, sheetInfo.headers.length).getValues()[0];
    if (!firstRow[0]) {
      const labels = localizeHeaders_(sheetInfo.headers);
      sheet.getRange(1, 1, 1, labels.length).setValues([labels]);
      Logger.log('Added headers to: ' + sheetInfo.name);
    }
  }

  Logger.log('System setup complete!');
  return { success: true, message: 'System setup complete!' };
}

/**
 * メニュー: 最初の管理者を登録し、作ったパスワードを 1 度だけ表示する。
 * ログインできる管理者が 1 人もいないときだけ使える。2 人目からは、アプリの「スタッフ管理」で追加する。
 */
function menuAddFirstAdmin() {
  const ui = SpreadsheetApp.getUi();
  if (readSheetRows_(SHEETS.ADMINS).some(function (a) { return a.password_hash; })) {
    ui.alert('管理者はすでに登録されています。追加・変更は、アプリの「スタッフ管理」から行ってください');
    return;
  }
  const answer = ui.prompt('最初の管理者', 'ログインに使うメールアドレスを入力してください', ui.ButtonSet.OK_CANCEL);
  if (answer.getSelectedButton() !== ui.Button.OK) return;
  const email = answer.getResponseText().trim();
  const password = Utilities.getUuid().slice(0, 13);
  // パスワードの空いた行が残っていれば、その行のパスワードを決める
  const row = readSheetRows_(SHEETS.ADMINS).find(function (a) { return a.admin_id && emailKey_(a.email) === emailKey_(email); });
  const result = row
    ? handleUpdateAdmin({ adminId: row.admin_id, password: password })
    : handleCreateAdmin({ name: '管理者', email: email, password: password });
  ui.alert(result.success
    ? '管理者を登録しました。パスワード: ' + password + '\n\nこの画面を閉じると表示できません。ログインした後、「スタッフ管理」で変えてください'
    : result.error);
}

// Get spreadsheet
// 【高速化】1 回の実行（= 1 リクエスト / 1 トリガー実行）の中で openById を何度も
// 呼ぶと、そのたびにスプレッドシートを開き直すコストがかかる。GAS のグローバル変数は
// 実行ごとに初期化されるため、実行内だけで使い回す（実行をまたいで古い参照が残ることはない）。
let SPREADSHEET_MEMO_ = null;
function getSpreadsheet() {
  if (!SPREADSHEET_ID) {
    throw new Error('SPREADSHEET_ID is not configured. Please set your spreadsheet ID.');
  }
  if (!SPREADSHEET_MEMO_) {
    SPREADSHEET_MEMO_ = SpreadsheetApp.openById(SPREADSHEET_ID);
  }
  return SPREADSHEET_MEMO_;
}

// Get or create sheet
function getOrCreateSheet(sheetName) {
  const ss = getSpreadsheet();
  let sheet = ss.getSheetByName(sheetName);
  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
    initializeSheet(sheet, sheetName);
  }
  return sheet;
}

// シートの見出し（1 行目）。何も書いていないシートなら []。
// 読み取りに失敗したときは、エラーのままにする（[] を返すと、見出しがないとみなして上書きしてしまうため）。
function getHeaderRow_(sheet) {
  const lastCol = sheet.getLastColumn();
  return lastCol < 1 ? [] : sheet.getRange(1, 1, 1, lastCol).getValues()[0];
}

// 数値セルを安全に Number に変換。null/undefined/'' は 0、NaN も 0。
function safeNumber_(value, fallback) {
  if (value === null || value === undefined || value === '') return fallback || 0;
  const n = Number(value);
  return isNaN(n) ? (fallback || 0) : n;
}

// new Date() の結果が有効な Date かどうかを判定するヘルパ。
function isValidDate_(d) {
  return d instanceof Date && !isNaN(d.getTime());
}

// Date / 文字列を安全に Date オブジェクトに変換。失敗時 null。
function toDateOrNull_(value) {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) return isValidDate_(value) ? value : null;
  const d = new Date(value);
  return isValidDate_(d) ? d : null;
}

// Initialize sheet with headers (ヘッダーは setupSystem の定義と同期)
function initializeSheet(sheet, sheetName) {
  const headers = {
    [SHEETS.STAFF_MASTER]: STAFF_MASTER_HEADERS,
    [SHEETS.ADMINS]: [
      'admin_id', 'email', 'password_hash', 'password_salt', 'name', 'created_at'
    ],
    [SHEETS.PAID_LEAVE]: [
      'id', 'staff_id', 'name', 'request_date', 'leave_date',
      'status', 'approved_date', 'remarks'
    ],
    [SHEETS.APPLICATIONS]: [
      'id', 'staff_id', 'staff_name', 'date', 'type', 'reason',
      'reason_type', 'planned_start', 'planned_end', 'actual_start', 'actual_end',
      'planned_break_min', 'actual_break_min', 'overtime_min',
      'status', 'submitted_at', 'reviewed_at', 'reviewed_by',
      'rejection_reason'
    ],
    [SHEETS.SUBMISSIONS]: [
      'staff_id', 'staff_name', 'year_month', 'status', 'submitted_at',
      'reviewed_at', 'reviewed_by', 'remarks', 'rejection_reason'
    ],
    [SHEETS.ATTENDANCE_HISTORY]: [
      'date', 'staff_id', 'field', 'old_value', 'new_value', 'edited_at',
      'edited_by', 'editor_role', 'reason'
    ],
    [SHEETS.SHIFT_REQUESTS]: [
      'id', 'staff_id', 'staff_name', 'target_year_month', 'date',
      'status', 'rejection_reason', 'reviewed_at', 'reviewed_by',
      'submitted_at', 'remarks'
    ],
    [SHEETS.PAID_LEAVE_GRANTS]: PAID_LEAVE_GRANT_HEADERS,
  };

  if (headers[sheetName]) {
    if (sheet.getMaxColumns() < headers[sheetName].length) {
      sheet.insertColumnsAfter(sheet.getMaxColumns(), headers[sheetName].length - sheet.getMaxColumns());
    }
    const labels = localizeHeaders_(headers[sheetName]);
    sheet.getRange(1, 1, 1, labels.length).setValues([labels]);
  }
}

// 後方互換: 既存の英名シートが残っているケース用に try-fallback で取得
// columnFormats: { 英語キー: 'HH:mm' 等 } を渡すと、新規作成時のみ列全体に書式設定を適用する
function getOrCreateMonthlySheet_(year, month, primaryName, legacyName, headers, columnFormats) {
  const ss = getSpreadsheet();
  let sheet = ss.getSheetByName(primaryName);
  if (!sheet && legacyName) {
    sheet = ss.getSheetByName(legacyName);
    if (sheet) {
      try { sheet.setName(primaryName); } catch (e) { Logger.log('rename failed: ' + e.message); }
    }
  }
  // 作った後、見出しを書く前に止まって、空のまま残ったシートにも、見出しから書く
  if (!sheet || sheet.getLastRow() === 0) {
    if (!sheet) sheet = ss.insertSheet(primaryName);
    if (headers && headers.length) {
      if (sheet.getMaxColumns() < headers.length) {
        try { sheet.insertColumnsAfter(sheet.getMaxColumns(), headers.length - sheet.getMaxColumns()); } catch (e) {}
      }
      const labels = localizeHeaders_(headers);
      sheet.getRange(1, 1, 1, labels.length).setValues([labels]);
    }
    if (columnFormats && headers && headers.length) {
      applyMonthlyColumnFormats_(sheet, headers, columnFormats);
    }
  } else if (columnFormats) {
    // 既存シートにも書式が無ければ適用（idempotent）
    applyMonthlyColumnFormats_(sheet, null, columnFormats);
  }
  return sheet;
}

// 列ごとの数値フォーマットを適用するヘルパ。headers が null の場合はシートの1行目から解決する。
function applyMonthlyColumnFormats_(sheet, headersOrNull, columnFormats) {
  if (!sheet || !columnFormats) return;
  const lastCol = sheet.getLastColumn();
  if (!lastCol) return;
  const headers = headersOrNull && headersOrNull.length
    ? headersOrNull
    : sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  const maxRows = Math.max(sheet.getMaxRows(), 1);
  Object.keys(columnFormats).forEach(function (key) {
    const idx = findHeaderIndex_(headers, key);
    if (idx === -1) return;
    try {
      sheet.getRange(2, idx + 1, Math.max(maxRows - 1, 1), 1).setNumberFormat(columnFormats[key]);
    } catch (e) {
      Logger.log('setNumberFormat failed for ' + key + ': ' + (e && e.message));
    }
  });
}

// 【高速化】勤怠シートの列の表示形式を適用済みかどうかの目印。
// 以前は getAttendanceSheet が呼ばれるたびに（＝勤怠を読むだけのリクエストでも）
// 約 1000 行 × 5 列へ表示形式を書き込んでおり、全リクエストが遅くなっていた。
// 行数（maxRows）が変わらない限り再適用は不要なので、シート名 + 行数をキーに
// CacheService へ「適用済み」を記録し、記録がある間は再適用をスキップする。
// キャッシュが消えても（最大 6 時間）再適用されるだけなので結果は変わらない。
const ATTENDANCE_FORMAT_CACHE_TTL_SEC = 6 * 60 * 60;
function attendanceFormatCacheKey_(sheet) {
  return 'attfmt:v1:' + sheet.getName() + ':' + sheet.getMaxRows();
}
function isAttendanceFormatApplied_(sheet) {
  try {
    return CacheService.getScriptCache().get(attendanceFormatCacheKey_(sheet)) === '1';
  } catch (e) {
    return false;
  }
}
function markAttendanceFormatApplied_(sheet) {
  try {
    CacheService.getScriptCache().put(attendanceFormatCacheKey_(sheet), '1', ATTENDANCE_FORMAT_CACHE_TTL_SEC);
  } catch (e) { /* キャッシュに書けなくても次回再適用されるだけ */ }
}

// Get attendance sheet for a specific month
function getAttendanceSheet(year, month) {
  const mm = String(month).padStart(2, '0');
  // 高速パス: 既存シートで、現在の行数に対して書式適用済みならそのまま返す
  const existing = getSpreadsheet().getSheetByName(attendanceSheetName_(year, month));
  if (existing && isAttendanceFormatApplied_(existing)) return existing;

  const sheet = getOrCreateMonthlySheet_(year, month, attendanceSheetName_(year, month), 'attendance_' + year + mm, [
    'date', 'staff_id', 'name', 'clock_in', 'clock_out', 'clock_out_type',
    'break_minutes', 'break_minutes_is_manual', 'work_minutes',
    'late_minutes', 'early_leave_minutes',
    'is_holiday', 'remarks', 'source'
  ], {
    'date': 'yyyy-mm-dd',
    'clock_in': 'HH:mm',
    'clock_out': 'HH:mm',
  });
  markAttendanceFormatApplied_(sheet);
  return sheet;
}

// PBKDF2-HMAC-SHA256 風のパスワードハッシュ（GAS には bcrypt / scrypt が無いため自前実装）。
// 注: 厳密な RFC 2898 準拠ではない（GAS の computeHmacSha256Signature(value, key) は
// "value=メッセージ / key=鍵" の順なので、ここでは password と salt の役割が標準とは
// 入れ替わっているが、ハッシュ生成と検証で同じ手順を踏めば自己整合する）。
// 注: GAS の Utilities.computeHmacSha256Signature は (String,String) または (Byte[],Byte[])
// のオーバーロードしか持たず、(Byte[],String) は実行時例外になる。そのため2回目以降の
// 反復では salt を base64 デコードしたバイト列に切り替える。
function hashPassword(password, salt) {
  if (!password || !salt) return '';
  // password / salt は必ず String に正規化（Date/Number セルが渡された場合の保険）
  const passwordStr = String(password);
  const saltStr = String(salt);
  if (!passwordStr || !saltStr) return '';
  const iterations = PBKDF2_ITERATIONS;
  // 初回: (String, String) 版で U_1（途中で失敗したら、途中までの値は使わずにエラーのままにする）
  let buffer = Utilities.computeHmacSha256Signature(passwordStr, saltStr);
  // result は JS 配列にコピーして以降は通常配列として扱う
  const result = [];
  for (let j = 0; j < buffer.length; j++) {
    result[j] = buffer[j];
  }
  // 2回目以降は (Byte[], Byte[]) 版を使うため salt をバイトに変換。
  // 万一 saltStr が base64 として不正な場合は 1 回ハッシュで終了する（互換のためエラーにはしない）。
  let saltBytes;
  try {
    saltBytes = Utilities.base64Decode(saltStr);
  } catch (e) {
    Logger.log('hashPassword base64Decode(salt) failed: ' + (e && e.message));
    return Utilities.base64Encode(result);
  }
  if (!saltBytes || !saltBytes.length) return Utilities.base64Encode(result);
  for (let i = 1; i < iterations; i++) {
    buffer = Utilities.computeHmacSha256Signature(buffer, saltBytes);
    for (let j = 0; j < buffer.length; j++) {
      // signed byte 同士の XOR は signed byte 範囲に収まる(-128..127)
      result[j] = (result[j] ^ buffer[j]) | 0;
      // -128..127 にクランプ（万一 32bit 拡張で範囲外になった場合の保険）
      if (result[j] > 127) result[j] -= 256;
      else if (result[j] < -128) result[j] += 256;
    }
  }
  return Utilities.base64Encode(result);
}

// 16バイトの salt を生成して base64 エンコード。
// GAS の base64Encode は signed byte (-128..127) の配列を受け付ける。
function generateSalt() {
  const bytes = [];
  for (let i = 0; i < 16; i++) {
    // Math.random は暗号学的に弱いが GAS には crypto.getRandomValues が無いため、
    // タイムスタンプを混ぜてエントロピーを補強する。
    const r = Math.floor(Math.random() * 256) ^ ((Date.now() >>> (i % 24)) & 0xFF);
    bytes.push((r & 0xFF) - 128);
  }
  return Utilities.base64Encode(bytes);
}

// Generate unique ID
function generateId() {
  return Utilities.getUuid();
}

// 日本語ラベル → 対応する英語キー（複数可）。
// 同じ日本語ラベルに複数の英語キーが割り当てられている場合（例: 「対象年月」→
// year_month と target_year_month）、REVERSE_HEADER_LABELS は後勝ちで1つしか
// 返せず、もう片方のキーで読むコードが undefined になる。sheetToObjects で
// 全ての別名キーに値を入れて、どちらのキーで読んでも取得できるようにする。
const HEADER_LABEL_TO_KEYS = (function () {
  const out = {};
  for (const k in HEADER_LABELS) {
    if (Object.prototype.hasOwnProperty.call(HEADER_LABELS, k)) {
      const lab = HEADER_LABELS[k];
      (out[lab] = out[lab] || []).push(k);
    }
  }
  return out;
})();

/** シートの 2 行目からを、1 行ずつのオブジェクトにする。中身を消しただけの空の行は、記録ではないので入れない（行の番号とは対応しない）。 */
function sheetToObjects(sheet) {
  if (!sheet) return [];
  const data = sheet.getDataRange().getValues();
  if (!data || data.length <= 1) return [];

  const headers = data[0] || [];
  // ヘッダー行が完全に空なら（=シート初期化失敗）空配列を返す
  if (!headers.length || headers.every(h => h === '' || h == null)) return [];
  const isFilled = v => v !== null && v !== undefined && String(v).trim() !== '';
  return data.slice(1).filter(row => row.some(isFilled)).map(row => rowToObject_(headers, row));
}

// シートの 1 行（値の配列）を、英語キーのオブジェクトに変換する。
// sheetToObjects と同じ変換規則。シートを読み直さずに、手元の行データから
// 同じ形のオブジェクトを作りたい場合（打刻直後の応答など）にも使う。
function rowToObject_(headers, row) {
  const obj = {};
  headers.forEach((rawHeader, index) => {
    const header = typeof rawHeader === 'string' ? rawHeader.trim() : rawHeader;
    if (header !== '' && header != null) {
      const cellVal = row[index];
      // 日本語ラベルが複数の英語キーに対応する場合は、その全ての別名キーに値を入れる
      // （例: 「対象年月」→ year_month と target_year_month の両方）。これを怠ると
      // 片方のキーで読むコードが undefined になり、月次提出の対象年月が読めず
      // 「提出済みでも常に下書き扱い」になる不具合が起きる。
      const keys = (typeof header === 'string' && HEADER_LABEL_TO_KEYS[header])
        ? HEADER_LABEL_TO_KEYS[header]
        : [((typeof header === 'string' && REVERSE_HEADER_LABELS[header]) || header)];
      // enum セルの日本語表示も英語キーへ正規化（status/type/source/clock_out_type/editor_role）
      keys.forEach(function (key) {
        // 同じ見出しの列が 2 つ以上あるときは、書き込むとき（findHeaderIndex_）と同じ列を読む
        if (findHeaderIndex_(headers, key) !== index) return;
        obj[key] = normalizeEnumValueFromCell_(key, cellVal);
      });
    }
  });
  return obj;
}

// 1 行の複数の列を、1 回の setValues でまとめて書き込む（1 セルずつ書くと、1 か月分の保存がとても遅くなるため）。
//  - values: { 英語キー: 値 }。列はヘッダー名で解決する（列順が変わっても安全）。
//  - currentRow: その行の現在の値（getValues で読んだ配列）。書き込み範囲は
//    「対象列の最左〜最右」の連続範囲で、間に挟まる対象外の列は現在値をそのまま書き戻す
//    （文字は textCell_ を通す。「1/2」などが、書き戻しただけで日付や数に変わらないように）。
//  - enum 列は、日本語ラベルに変換して書き込む。
// 戻り値: 書き込み後の行の値（currentRow のコピーに変更を反映したもの）。
function setRowValuesByColumnNames_(sheet, rowIndex, headers, currentRow, values) {
  const nextRow = (currentRow || []).slice();
  const written = {};
  let minIdx = -1;
  let maxIdx = -1;
  Object.keys(values).forEach(function (key) {
    const idx = findHeaderIndex_(headers, key);
    if (idx === -1) {
      Logger.log('setRowValuesByColumnNames_: column "' + key + '" not found in sheet ' + (sheet && sheet.getName ? sheet.getName() : '?'));
      return;
    }
    while (nextRow.length <= idx) nextRow.push('');
    nextRow[idx] = ENUM_COLUMNS[key] ? localizeEnumValue_(values[key]) : values[key];
    written[idx] = true;
    if (minIdx === -1 || idx < minIdx) minIdx = idx;
    if (idx > maxIdx) maxIdx = idx;
  });
  if (minIdx === -1 || !rowIndex || rowIndex < 1) return nextRow;
  const cells = nextRow.map(function (v, i) { return typeof v === 'string' && !written[i] ? textCell_(v) : v; });
  sheet.getRange(rowIndex, minIdx + 1, 1, maxIdx - minIdx + 1)
    .setValues([cells.slice(minIdx, maxIdx + 1)]);
  return nextRow;
}

/** 行の配列を、シートの最後にまとめて追加する。 */
function appendRows_(sheet, rows) {
  if (!rows.length) return;
  const start = sheet.getLastRow() + 1;
  const lack = start + rows.length - 1 - sheet.getMaxRows();
  if (lack > 0) sheet.insertRowsAfter(sheet.getMaxRows(), lack);
  sheet.getRange(start, 1, rows.length, rows[0].length).setValues(rows);
}

/** 入力された文を、数式・日付・数値に変換させずにセルへ書くための値。 */
function textCell_(text) {
  return text ? "'" + text : '';
}

// Find row index by column value (英語キー / 日本語ラベル どちらでも検索可能)
function findRowIndex(sheet, column, value) {
  if (!sheet) return -1;
  const data = sheet.getDataRange().getValues();
  if (!data || data.length === 0) return -1;
  const headers = data[0] || [];
  const colIndex = findHeaderIndex_(headers, column);

  if (colIndex === -1) return -1;

  // 列が enum の場合、セルが日本語の可能性があるので英語キーへ正規化して比較
  for (let i = 1; i < data.length; i++) {
    const cellNormalized = normalizeEnumValueFromCell_(column, data[i][colIndex]);
    if (cellNormalized === value || data[i][colIndex] === value) {
      return i + 1; // 1-indexed
    }
  }
  return -1;
}

// Web App entry points
function doGet(e) {
  return handleRequest(e, 'GET');
}

function doPost(e) {
  return handleRequest(e, 'POST');
}

function handleRequest(e, method) {
  // Set CORS headers
  const output = ContentService.createTextOutput();
  output.setMimeType(ContentService.MimeType.JSON);

  try {
    // e は doGet / doPost から渡される EventObject。スクリプトエディタから直接実行された場合は undefined。
    const safeEvent = e || {};
    const safeParam = safeEvent.parameter || {};
    const path = safeParam.action || safeEvent.pathInfo || '';
    let body = {};

    // Parse body from POST request or from 'data' query parameter (for GET requests to avoid CORS)
    if (method === 'POST' && safeEvent.postData && safeEvent.postData.contents) {
      try {
        body = JSON.parse(safeEvent.postData.contents) || {};
        if (typeof body !== 'object' || body === null) body = {};
      } catch (parseErr) {
        Logger.log('Failed to parse postData contents: ' + parseErr.message);
        body = {};
      }
    } else if (safeParam.data) {
      // Support GET requests with data parameter to avoid CORS preflight issues
      try {
        body = JSON.parse(safeParam.data) || {};
        if (typeof body !== 'object' || body === null) body = {};
      } catch (parseError) {
        Logger.log('Failed to parse data parameter: ' + parseError.message);
        body = {};
      }
    }

    const params = safeParam;
    const token = body.token;
    delete body.token;
    const hasBody = Object.keys(body).length > 0;

    const needsAdmin = ADMIN_ACTIONS.indexOf(path) !== -1 || body.editorRole === 'admin'
      || (LIST_ACTIONS.indexOf(path) !== -1 && !params.staffId);
    const needsLogin = needsAdmin || path === 'payroll/payslip';
    // トークンの確認はシートを読むので、確認のいらない依頼（打刻など）ではしない
    const session = needsLogin ? readToken_(token) : null;
    if (needsLogin && !(session && (session.admin || !needsAdmin))) {
      output.setContent(JSON.stringify({
        success: false,
        loginRequired: true,
        // トークンのない依頼は、開いたままの古い画面から来る。ログインし直しても直らないので、読み込み直してもらう
        error: token
          ? 'ログインの有効期限が切れました。もう一度ログインしてください'
          : 'アプリが新しくなりました。画面を読み込み直してください'
      }));
      return output;
    }

    // Route the request
    let result;

    switch (path) {
      // Authentication
      case 'auth':
        result = handleAuth(body);
        break;

      // Admin Authentication
      case 'admin-auth':
        result = handleAdminAuth(body);
        break;

      // Self-registration (staff only)
      case 'auth/register':
        result = handleRegister(body);
        break;

      // Clock operations
      case 'clock':
        result = handleClock(body);
        break;

      // Attendance
      case 'attendance/today':
        result = handleGetTodayAttendance(params);
        break;
      case 'attendance':
        result = handleGetAttendance(params);
        break;
      case 'attendance/bulk-get':
        result = handleGetAttendance(params);
        break;
      case 'attendance/bulk-save':
        result = handleBulkSaveAttendance(body, session);
        break;

      // Staff
      case 'staff':
        if (hasBody) {
          result = handleCreateStaff(body);
        } else {
          result = handleGetStaffList();
        }
        break;
      case 'staff/detail':
        result = handleGetStaffDetail(params);
        break;
      case 'staff/update':
        result = handleUpdateStaff(body, session);
        break;

      // Paid leave
      case 'paid-leave/balance':
        result = handleGetPaidLeaveBalance(params);
        break;
      case 'paid-leave/request':
        result = handlePaidLeaveRequest(body);
        break;
      case 'paid-leave/all':
        result = handleGetAllPaidLeave();
        break;
      case 'paid-leave/update':
        result = handleUpdatePaidLeaveStatus(body);
        break;
      case 'paid-leave/register':
        result = handleRegisterPaidLeaveByAdmin(body);
        break;
      case 'paid-leave/overview':
        result = handleGetPaidLeaveOverview();
        break;

      // 給与
      case 'payroll/month':
        result = handleGetPayroll(body);
        break;
      case 'payroll/finalize':
        result = handleFinalizePayroll(body, session);
        break;
      case 'payroll/reopen':
        result = handleReopenPayroll(body, session);
        break;
      case 'payroll/inputs':
        result = handleSavePayrollInputs(body);
        break;
      case 'payroll/settings':
        result = handleGetPayrollSettings();
        break;
      case 'payroll/settings/save':
        result = handleSavePayrollSettings(body, session);
        break;
      case 'payroll/rates/save':
        result = handleSaveInsuranceRates(body, session);
        break;
      case 'payroll/payslip':
        result = handleGetPayslip(body, session);
        break;

      // Shifts (read-only from spreadsheet)
      case 'shifts/monthly':
        result = handleGetMonthlyShifts(params);
        break;
      case 'shifts/staff-month':
        result = handleGetStaffMonthShifts(params);
        break;

      // Applications
      case 'applications/create':
        result = handleCreateApplication(body);
        break;
      case 'applications/list':
        result = handleListApplications(params);
        break;
      case 'applications/approve':
        result = handleApproveApplication(body, session);
        break;
      case 'applications/reject':
        result = handleRejectApplication(body, session);
        break;

      // Monthly submission
      case 'submissions/submit':
        result = handleSubmitMonthly(body);
        break;
      case 'submissions/status':
        result = handleGetSubmissionStatus(params);
        break;
      case 'submissions/clock-gate':
        result = handleGetClockGate(params);
        break;
      case 'submissions/list':
        result = handleListSubmissions(params);
        break;
      case 'submissions/approve':
        result = handleApproveSubmission(body, session);
        break;
      case 'submissions/reject':
        result = handleRejectSubmission(body, session);
        break;

      // Password management
      case 'password/change':
        result = handleChangePassword(body);
        break;

      // Admins (manager UI)
      case 'admins':
        if (hasBody) {
          result = handleCreateAdmin(body);
        } else {
          result = handleListAdmins();
        }
        break;
      case 'admins/update':
        result = handleUpdateAdmin(body, session);
        break;
      case 'admins/delete':
        result = handleDeleteAdmin(body);
        break;

      // Attendance edit history
      case 'attendance/history':
        result = handleGetAttendanceHistory(params);
        break;

      // Shift requests (希望休 申請)
      case 'shift-requests/submit':
        result = handleSubmitShiftRequest(body);
        break;
      case 'shift-requests/list':
        result = handleListShiftRequests(params);
        break;
      case 'shift-requests/review-day':
        result = handleReviewShiftRequestDay(body);
        break;

      // 管理者ダッシュボードのまとめ取得（複数 API の往復を 1 回に集約）
      case 'dashboard/summary':
        result = handleGetDashboardSummary();
        break;

      default:
        result = { success: false, error: 'アプリが新しくなりました。画面を読み込み直してください（' + path + '）' };
    }

    output.setContent(JSON.stringify(result));

  } catch (error) {
    // error は Error / 文字列 / その他 何でも投げられる可能性があるため安全に文字列化。
    const errMsg = error && error.message ? error.message : String(error);
    Logger.log('handleRequest caught: ' + errMsg + ' stack=' + (error && error.stack));
    try {
      output.setContent(JSON.stringify({
        success: false,
        error: errMsg
      }));
    } catch (jsonErr) {
      output.setContent('{"success":false,"error":"internal error"}');
    }
  }

  return output;
}

// ============================================================
// ログインの確認
//   ログインしたときに、だれが・いつまで使えるかを書いて署名したトークンを渡す。
//   給与と、管理者だけの操作（ADMIN_ACTIONS）は、トークンが正しいときだけ受け付ける。
// ============================================================

const ADMIN_ACTIONS = [
  'dashboard/summary', 'staff', 'staff/detail', 'staff/update', 'admins', 'admins/update', 'admins/delete',
  'applications/approve', 'applications/reject',
  'submissions/list', 'submissions/approve', 'submissions/reject',
  'paid-leave/all', 'paid-leave/overview', 'paid-leave/update', 'paid-leave/register',
  'shifts/monthly', 'shift-requests/review-day', 'attendance/history',
  'payroll/month', 'payroll/finalize', 'payroll/reopen', 'payroll/inputs',
  'payroll/settings', 'payroll/settings/save', 'payroll/rates/save',
];
// スタッフを指定すれば本人の分だけを返す一覧。指定がなければ全員分なので、管理者だけが使える
const LIST_ACTIONS = ['applications/list', 'shift-requests/list'];

/** トークンの署名。パスワードのハッシュも混ぜるので、パスワードを変えると、前に渡したトークンは使えなくなる。 */
function signToken_(text, passwordHash) {
  const props = PropertiesService.getScriptProperties();
  let secret = props.getProperty('SESSION_SECRET');
  if (!secret) {
    secret = Utilities.getUuid() + Utilities.getUuid();
    props.setProperty('SESSION_SECRET', secret);
  }
  return Utilities.base64Encode(Utilities.computeHmacSha256Signature(text + '|' + String(passwordHash).slice(0, 16), secret));
}

/** トークンを作る。有効期間は画面（AuthContext.tsx）と同じで、管理者 8 時間・スタッフ 24 時間。 */
function issueToken_(id, passwordHash, isAdmin) {
  const expires = Date.now() + (isAdmin ? 8 : 24) * 60 * 60 * 1000;
  const text = [expires, isAdmin ? 'admin' : 'staff', encodeURIComponent(id)].join('|');
  return text + '|' + signToken_(text, passwordHash);
}

/** トークンが正しく、期限内で、その人が今も登録されていれば（スタッフは在籍中なら）{ admin, id, name }。それ以外は null。 */
function readToken_(token) {
  const p = String(token || '').split('|');
  if (p.length !== 4 || !(Number(p[0]) >= Date.now())) return null;
  const isAdmin = p[1] === 'admin';
  const idKey = isAdmin ? 'admin_id' : 'staff_id';
  const user = readSheetRows_(isAdmin ? SHEETS.ADMINS : SHEETS.STAFF_MASTER).find(function (u) {
    return encodeURIComponent(u[idKey]) === p[2] && (isAdmin || u.status === 'active')
      && p[3] === signToken_(p.slice(0, 3).join('|'), u.password_hash);
  });
  return user ? { admin: isAdmin, id: String(user[idKey]), name: String(user.name || '') } : null;
}

/** パスワードが、登録してあるものと同じか。ハッシュが空の行は、パスワードが決まっていないので、だれも入れない。 */
function passwordMatches_(password, user) {
  return !!user.password_hash && hashPassword(password, user.password_salt) === user.password_hash;
}

/** 新しいパスワードの、ハッシュとソルト。 */
function newPassword_(password) {
  const salt = generateSalt();
  const hash = hashPassword(password, salt);
  if (!hash) throw new Error('パスワードを設定できませんでした。もう一度入力してください');
  return { password_hash: hash, password_salt: salt };
}

/** 氏名・メールアドレス・パスワードの列を、文字のままシートに書く形にする（「1/2」や「+」で始まる値が、日付や数式に変わらないように）。 */
function accountCells_(values) {
  const cells = Object.assign({}, values);
  ['name', 'email', 'password_hash', 'password_salt'].forEach(function (key) {
    if (cells[key]) cells[key] = textCell_(cells[key]);
  });
  return cells;
}

/** 氏名・メールアドレスの先頭に使えない記号があれば、その理由。なければ空文字（氏名は、ほかのシートにも写すため、入口で断る）。 */
function leadingSymbolError_(text, label) {
  return /^[=+\-@'＝＋－＠＇]/.test(text) ? label + 'は、記号（= + - @ \'）で始められません。先頭の記号を消してください' : '';
}

/** メールアドレスを見分けるときの形（前後の空白と、大文字・小文字の違いは無視する）。 */
function emailKey_(email) {
  return String(email || '').trim().toLowerCase();
}

/** rows の中に、同じメールアドレスの人がいるか（email は emailKey_ の形）。 */
function hasEmail_(rows, email) {
  return rows.some(function (r) { return emailKey_(r.email) === email; });
}

// Handler functions

/**
 * 統合ログイン: email + password。
 * staff_master を先に検索し、見つからなければ admins を検索する。
 */
function handleAuth(body) {
  const { email, password } = body;

  if (!email || !password) {
    return { success: false, error: 'メールアドレスとパスワードを入力してください' };
  }

  const normalizedEmail = String(email).trim().toLowerCase();

  // 1) Try staff first
  const staffSheet = getOrCreateSheet(SHEETS.STAFF_MASTER);
  const staffData = sheetToObjects(staffSheet);
  const staff = staffData.find(s => String(s.email || '').trim().toLowerCase() === normalizedEmail);

  if (staff) {
    if (staff.status !== 'active') {
      return { success: false, error: 'アカウントが無効です' };
    }
    if (!passwordMatches_(password, staff)) {
      return { success: false, error: 'メールアドレスまたはパスワードが正しくありません' };
    }
    return {
      success: true,
      isAdmin: false,
      staffInfo: {
        staffId: staff.staff_id,
        email: staff.email,
        name: staff.name,
        status: staff.status
      },
      token: issueToken_(staff.staff_id, staff.password_hash, false)
    };
  }

  // 2) Try admin
  const adminSheet = getOrCreateSheet(SHEETS.ADMINS);
  const adminData = sheetToObjects(adminSheet);
  const admin = adminData.find(a => String(a.email || '').trim().toLowerCase() === normalizedEmail);

  if (admin) {
    if (!passwordMatches_(password, admin)) {
      return { success: false, error: 'メールアドレスまたはパスワードが正しくありません' };
    }
    return {
      success: true,
      isAdmin: true,
      adminInfo: {
        adminId: admin.admin_id,
        email: admin.email,
        name: admin.name
      },
      token: issueToken_(admin.admin_id, admin.password_hash, true)
    };
  }

  return { success: false, error: 'メールアドレスまたはパスワードが正しくありません' };
}

/**
 * 後方互換: 管理者専用ログイン。新フローでは handleAuth に統合済みだが
 * 既存ルーティングが残る場合のため email/password を受けて admins から検索する。
 */
function handleAdminAuth(body) {
  return handleAuth(body);
}

/**
 * スタッフのセルフ登録（ログイン画面の「新規登録」フォームから呼ばれる）。
 * 管理者は、アプリの「スタッフ管理」（最初の 1 人だけはスプレッドシートのメニュー）からのみ作成する。
 *
 * 登録時の値:
 *   - 必須: name / email / password
 *   - 自動: staffId / hire_date(今日) / status='active'
 *   - 0: monthly_salary, transportation, paid_leave_balance
 *   - 空欄: 生年月日など。給与・生年月日・有給日数は、管理者が「スタッフ管理」で後から入れる
 *
 * 重複チェック: staff_master と admins の両方で email を確認する
 * （両方で同じ email を作らない）。
 *
 * 成功時は {staffInfo, token} を返し、フロント側で自動ログイン可能にする。
 */
function handleRegister(body) {
  return withDataLock_(function () { return registerCore_(body); });
}

function registerCore_(body) {
  const name = body && body.name ? String(body.name).trim() : '';
  const email = body && body.email ? String(body.email).trim().toLowerCase() : '';
  const password = body && body.password ? String(body.password) : '';

  if (!name || !email || !password) {
    return { success: false, error: '氏名・メールアドレス・パスワードをすべて入力してください' };
  }

  const symbolError = leadingSymbolError_(name, '氏名') || leadingSymbolError_(email, 'メールアドレス');
  if (symbolError) return { success: false, error: symbolError };
  // 簡易バリデーション
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { success: false, error: 'メールアドレスの形式が正しくありません' };
  }
  if (password.length < 8) {
    return { success: false, error: 'パスワードは8文字以上で設定してください' };
  }

  // 既存登録チェック（staff_master）
  const table = openTable_(SHEETS.STAFF_MASTER, STAFF_MASTER_HEADERS);
  const staffData = sheetToObjects(table.sheet);
  if (hasEmail_(staffData, email)) return { success: false, error: 'このメールアドレスは既に登録されています' };
  if (isNameTaken_(staffData, name)) return { success: false, error: NAME_TAKEN_ERROR };

  // 既存登録チェック（admins）— 衝突を避ける
  if (hasEmail_(readSheetRows_(SHEETS.ADMINS), email)) return { success: false, error: 'このメールアドレスは既に登録されています' };

  // 作成
  const staffId = newStaffId_(staffData);
  const secret = newPassword_(password);
  const today = Utilities.formatDate(new Date(), scriptTimeZone_(), 'yyyy-MM-dd');

  // 有給の記録を先に書く（途中で失敗しても、登録だけが残って付与がずれることがないように）
  startPaidLeave_(readPaidLeaveGrantRows_(), { staff_id: staffId, name: name }, today, recountPaidLeave_(today, [], today), 0, today);
  // 列の順番ではなく、見出しの名前で書く（途中に列を足してあっても、ずれないように）
  table.sheet.appendRow(toTableRow_(table, accountCells_(Object.assign({
    staff_id: staffId, email: email, name: name,
    monthly_salary: 0, transportation: 0, hire_date: today, paid_leave_balance: 0, status: 'active',
  }, secret))));

  return {
    success: true,
    isAdmin: false,
    staffInfo: {
      staffId: staffId,
      email: email,
      name: name,
      status: 'active'
    },
    token: issueToken_(staffId, secret.password_hash, false)
  };
}

/**
 * リアルタイム打刻処理。GPSは不要、休憩は法定基準で自動付与（実労働時間から算出）。
 * 月次提出済み(submitted/approved)の場合はブロックする。
 */
function handleClock(body) {
  return withDataLock_(function () { return clockCore_(body); });
}

// 端末の時計が、サーバーとこれより大きくずれていたら、サーバーの時刻で記録する
const CLOCK_MAX_DRIFT_MS = 5 * 60 * 1000;

function clockCore_(body) {
  const { staffId, type, timestamp } = body;

  if (!staffId || !type) {
    return { success: false, error: '必須項目が入力されていません' };
  }

  const allowedTypes = ['clock_in', 'clock_out'];
  if (allowedTypes.indexOf(type) === -1) {
    return { success: false, error: '不正な打刻種別です' };
  }

  // 「どの日の記録として書き込むか」は必ずサーバ時刻(Asia/Tokyo)基準で決める。
  // handleGetTodayAttendance 等の「今日」判定も同じくサーバ時刻基準のため、
  // ここをクライアントのローカル時刻基準にすると、両者の日付境界がズレたときに
  // 「打刻したのに今日の記録に出てこない/前日の記録に紛れる」不具合になる。
  const serverNow = new Date();
  const year = serverNow.getFullYear();
  const month = serverNow.getMonth() + 1;
  const dateStr = Utilities.formatDate(serverNow, scriptTimeZone_(), 'yyyy-MM-dd');
  const yearMonth = year + '-' + String(month).padStart(2, '0');

  // 時刻は、ボタンを押した瞬間の端末の時刻を使う（通信にかかった時間を含めないため）。
  // 端末の時計がずれているときや、日付が変わる境目では、サーバーの時刻を使う。
  let now = timestamp ? new Date(timestamp) : serverNow;
  if (!isValidDate_(now) || Math.abs(now.getTime() - serverNow.getTime()) > CLOCK_MAX_DRIFT_MS || formatDateOnly_(now) !== dateStr) {
    now = serverNow;
  }
  // 出勤簿と同じ「分」の単位で計算が合うように、秒は切り捨てて記録する
  now = new Date(Math.floor(now.getTime() / 60000) * 60000);

  // 月次提出ステータスチェック (submitted/approved の月は打刻不可)
  const submissionStatus = getSubmissionStatus_(staffId, yearMonth);
  if (submissionStatus === 'submitted' || submissionStatus === 'approved') {
    return { success: false, error: 'この月は提出済みのため打刻できません' };
  }

  // 【撤去】前月出勤簿の未提出による打刻ブロックは廃止した。
  // 以前は「前月分が未提出（draft）かつ毎月4日以降」または「差戻し(rejected)」のとき
  // 打刻を拒否していたが、業務上「提出しないと打刻できない」運用を無くす要望により撤去。
  // 提出のリマインド自体は computeClockGate_ の alertActive（非ブロックの通知）で継続する。

  const sheet = getAttendanceSheet(year, month);
  const staffSheet = getOrCreateSheet(SHEETS.STAFF_MASTER);
  const staffData = sheetToObjects(staffSheet);
  const staff = staffData.find(s => s.staff_id === staffId);

  if (!staff) {
    return { success: false, error: 'スタッフが見つかりません' };
  }

  // Find or create today's record。
  // 列は見出しの名前で決める（列を足したり入れ替えたりしても、違う列に書かないように）。
  // date 列は文字列で書き込んでいるが、Sheets が Date 型に自動変換する場合があるため両対応。
  let rowIndex = -1;
  const data = sheet.getDataRange().getValues();
  const headers = (data && data[0]) ? data[0] : [];
  const headerError = attendanceHeaderError_(headers, []);
  if (headerError) return { success: false, error: headerError };
  const dateIdx = findHeaderIndex_(headers, 'date');
  const idIdx = findHeaderIndex_(headers, 'staff_id');

  for (let i = 1; i < data.length; i++) {
    if (data[i][idIdx] === staffId && formatDateOnly_(data[i][dateIdx]) === dateStr) {
      rowIndex = i + 1;
      break;
    }
  }

  // Date オブジェクトとして書き込み、シート側で HH:mm 形式に表示させる。
  // toISOString() の UTC-Z 文字列はスプレッドシート上で読みづらいため。
  const timeValue = now;

  // 【高速化】以前は判定のたびに getRange().getValue() でセルを 1 つずつ読み、
  // 書き込みも 1 セルずつ行っていた（読み書きが交互になると毎回シートとの往復が
  // 発生して遅い）。判定は直前に読んだ data を使い、書き込みは 1 回にまとめる。
  // 判定内容・書き込む値は以前と同じ。
  let finalRow; // 書き込み後のこの行の値（応答の組み立てに使う）

  if (rowIndex === -1) {
    // Create new record
    if (type !== 'clock_in') {
      return {
        success: false,
        error: '今日の出勤打刻が記録されていません。日付をまたいだ退勤は、出勤簿の画面で前の日の行に入力してください',
      };
    }
    finalRow = toTableRow_({ headers: headers }, {
      date: dateStr, staff_id: staffId, name: textCell_(staff.name), clock_in: timeValue,
      break_minutes: 0, break_minutes_is_manual: false,
      work_minutes: 0, late_minutes: 0, early_leave_minutes: 0,
      is_holiday: false, source: 'punch',
    });
    sheet.appendRow(finalRow);
  } else {
    const row = data[rowIndex - 1];
    const record = rowToObject_(headers, row);
    if (type === 'clock_in') {
      // 同日2回目以降の出勤打刻はブロック（誤操作防止）。
      if (record.clock_in) {
        return { success: false, error: '本日は既に出勤打刻されています' };
      }
      finalRow = setRowValuesByColumnNames_(sheet, rowIndex, headers, row, { clock_in: timeValue });
    } else if (type === 'clock_out') {
      if (!record.clock_in) {
        return { success: false, error: '出勤打刻が記録されていません' };
      }
      if (record.clock_out) {
        return { success: false, error: '本日は既に退勤打刻されています' };
      }
      const elapsedMinutes = minutesBetween_(formatTimeOnly_(record.clock_in), formatTimeOnly_(now));
      const values = { clock_out: timeValue, clock_out_type: 'normal' };
      let breakMinutes = Math.max(0, safeNumber_(record.break_minutes, 0));
      // 休憩が 0 分か空の「休憩手動」は、退勤の前から残っていた印なので、手動で直した休憩とはみなさない
      if (record.break_minutes_is_manual !== true || Number(record.break_minutes) === 0) {
        breakMinutes = computeLegalBreakMinutes_(elapsedMinutes);
        values.break_minutes = breakMinutes;
        values.break_minutes_is_manual = false;
      }
      values.work_minutes = Math.max(0, elapsedMinutes - breakMinutes);
      finalRow = setRowValuesByColumnNames_(sheet, rowIndex, headers, row, values);
    }
  }

  // 【高速化】打刻直後の状態（今日の勤怠 + 提出ゲート）を同梱して返し、
  // フロントが getToday / clock-gate を追加取得する往復（計2回）を不要にする。
  // 今日の勤怠はシートを読み直さず、書き込んだ行の値から組み立てる。
  const result = { success: true };
  try {
    result.today = todayAttendanceFromRecord_(rowToObject_(headers, finalRow));
  } catch (e) { Logger.log('handleClock: todayAttendanceFromRecord_ failed: ' + (e && e.message)); }
  try {
    result.gate = computeClockGate_(staffId, new Date());
  } catch (e) { Logger.log('handleClock: computeClockGate_ failed: ' + (e && e.message)); }

  // 【高速化】以前はここで出勤簿シート（出勤簿_氏名_年月）を同期で作り直していた。
  // 大量の書式操作を伴い打刻の応答を大きく遅くしていたため、「作り直しが必要」と
  // 記録だけして、10 分ごとのトリガーで作り直す方式にした（最大約 10 分遅れで反映）。
  markAttendanceLogDirty_(staffId, yearMonth, true);
  return result;
}

/**
 * 法定休憩時間（分）を拘束時間から算出（労働基準法 第34条）。
 *
 * 法的要件（実労働時間ベース）:
 *   実労働 6h超 → 45分以上 / 実労働 8h超 → 60分以上
 *
 * 拘束時間ベースの閾値:
 *   - 拘束 8h45m超 → 60分（実労働 7h45m超〜になり、8h超ケースで60分必要を担保）
 *   - 拘束 6時間超 → 45分（実労働 5h15m〜7h台、6h超ケースで45分必要を担保）
 *   - それ以外      → 0分
 *
 * 例: 拘束 9h00m → 60分（45分だと実労働 8h15m で60分必要だが付与不足）
 *     拘束 7h00m → 45分（実労働 6h15m）
 */
function computeLegalBreakMinutes_(elapsedMinutes) {
  if (elapsedMinutes > 8 * 60 + 45) return 60;
  if (elapsedMinutes > 6 * 60) return 45;
  return 0;
}

/**
 * 指定スタッフの「その日」の勤怠状態（status / records / currentRecord）を組み立てる。
 * handleGetTodayAttendance と handleClock（打刻レスポンス同梱）の両方から使う共通ヘルパ。
 * @param {string} staffId
 * @param {string} dateStr 'yyyy-MM-dd'（サーバ基準）。省略時はサーバの本日。
 */
function buildTodayAttendance_(staffId, dateStr) {
  const now = new Date();
  const targetDate = dateStr || Utilities.formatDate(now, scriptTimeZone_(), 'yyyy-MM-dd');
  const parts = String(targetDate).split('-');
  const year = Number(parts[0]);
  const month = Number(parts[1]);

  // 読むだけなので、シートがなくても作らない（作っている途中に、ほかの人の打刻と重ならないように）
  const todayRecord = readSheetRows_(attendanceSheetName_(year, month))
    .find(r => formatDateOnly_(r.date) === targetDate && r.staff_id === staffId);
  return todayAttendanceFromRecord_(todayRecord);
}

/**
 * 勤怠 1 行（sheetToObjects / rowToObject_ 形式）から「その日」の状態を組み立てる。
 * 行が無ければ未出勤。buildTodayAttendance_ と handleClock（シートを読み直さずに
 * 打刻直後の状態を返す）の両方から使う。
 */
function todayAttendanceFromRecord_(todayRecord) {
  if (!todayRecord) {
    return { status: 'not_started', records: [] };
  }

  // Build records array (Date オブジェクトは ISO 文字列に正規化)
  const records = [];
  if (todayRecord.clock_in) {
    records.push({ type: 'clock_in', time: toIsoString_(todayRecord.clock_in) });
  }
  if (todayRecord.clock_out) {
    records.push({ type: 'clock_out', time: toIsoString_(todayRecord.clock_out) });
  }

  // Determine status (no break state in new model)
  let status = 'not_started';
  if (todayRecord.clock_out) {
    status = 'finished';
  } else if (todayRecord.clock_in) {
    status = 'working';
  }

  return { status: status, records: records, currentRecord: todayRecord };
}

function handleGetTodayAttendance(params) {
  const staffId = params.staffId;

  if (!staffId) {
    return { success: false, error: 'スタッフIDが指定されていません' };
  }

  return { success: true, data: buildTodayAttendance_(staffId, null) };
}

function handleGetAttendance(params) {
  const { staffId, year, month } = params;

  if (!staffId || !year || !month) {
    return { success: false, error: '必須パラメータが指定されていません' };
  }

  const yNum = parseInt(year, 10);
  const mNum = parseInt(month, 10);
  if (!yNum || !mNum || mNum < 1 || mNum > 12) {
    return { success: false, error: '年月が不正です' };
  }
  const rows = readSheetRows_(attendanceSheetName_(yNum, mNum))
    .filter(function (r) { return String(r.staff_id) === String(staffId); });
  return {
    success: true,
    data: rows.map(function (r) {
      const entry = attendanceEntryFromRow_(r);
      const facts = attendanceFacts_(r);
      return {
        date: formatDateOnly_(r.date),
        staffId: r.staff_id,
        name: r.name,
        clockIn: toIsoString_(r.clock_in),
        clockOut: toIsoString_(r.clock_out),
        breakMinutes: entry.breakMinutes,
        breakMinutesIsManual: entry.breakMinutesIsManual,
        breakIsUnreadable: entry.breakMinutesIsManual && isNaN(facts.sheetBreak), // 「なし」のような文字（画面では 0 分に見える）
        workMinutes: facts.workMinutes,
        remarks: entry.remarks,
        source: r.source || 'punch',
      };
    }).sort(function (a, b) { return a.date < b.date ? -1 : 1; }),
  };
}

// Date / 文字列を ISO 文字列に正規化。空・無効値は空文字を返す。
// スクリプトの実効タイムゾーン。Session.getScriptTimeZone() が空を返す環境への防御。
function scriptTimeZone_() {
  try {
    const tz = Session.getScriptTimeZone();
    if (tz && typeof tz === 'string' && tz.length > 0) return tz;
  } catch (e) { /* fall through */ }
  return 'Asia/Tokyo';
}

function toIsoString_(value) {
  if (!value) return '';
  if (value instanceof Date) {
    return isNaN(value.getTime()) ? '' : value.toISOString();
  }
  // 既に ISO 文字列ならそのまま、その他はパースして再フォーマット
  const s = String(value);
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) return s;
  const d = new Date(s);
  return isNaN(d.getTime()) ? s : d.toISOString();
}

// 日付セル（Date / "YYYY-MM-DD" 文字列）を YYYY-MM-DD に正規化。
function formatDateOnly_(value) {
  if (!value) return '';
  if (value instanceof Date) {
    if (isNaN(value.getTime())) return '';
    return Utilities.formatDate(value, scriptTimeZone_(), 'yyyy-MM-dd');
  }
  return String(value);
}

// "YYYY-MM" 形式に正規化。Google Sheets は "2026-05" 等の文字列を自動的に
// Date オブジェクトに変換してしまうことがあるため、比較前に必ずこれを通す。
// month が 1-12 範囲外なら空文字を返す（不正値のシート書込を防ぐ）。
function formatYearMonthValue_(value) {
  if (value == null || value === '') return '';
  if (value instanceof Date) {
    if (isNaN(value.getTime())) return '';
    return Utilities.formatDate(value, scriptTimeZone_(), 'yyyy-MM');
  }
  const s = String(value).trim();
  const validate = function (yyyy, mm) {
    const m = parseInt(mm, 10);
    if (!(m >= 1 && m <= 12)) return '';
    return yyyy + '-' + String(m).padStart(2, '0');
  };
  // "YYYY-MM" / "YYYY-M" 形式
  const m1 = s.match(/^(\d{4})-(\d{1,2})$/);
  if (m1) return validate(m1[1], m1[2]);
  // "YYYY-MM-DD" 形式（先頭7文字を取って正規化）
  const m2 = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m2) return validate(m2[1], m2[2]);
  // "YYYY/MM" or "YYYY/MM/DD"
  const m3 = s.match(/^(\d{4})\/(\d{1,2})/);
  if (m3) return validate(m3[1], m3[2]);
  return '';
}

function handleGetStaffList() {
  const sheet = getOrCreateSheet(SHEETS.STAFF_MASTER);
  const data = sheetToObjects(sheet);

  return {
    success: true,
    data: data.map(s => ({
      staffId: s.staff_id,
      email: s.email,
      name: s.name,
      status: s.status
    }))
  };
}

/**
 * 管理者ダッシュボード用のまとめ取得。
 *
 * 【高速化】以前のダッシュボードは「スタッフ一覧 → スタッフ人数分の今日の勤怠 →
 * 申請・月次提出・有給・希望休」を別々のリクエストで取得していた（4 人なら 9 回、
 * さらに件数は 30 秒ごとに 4 回）。GAS はリクエストごとに起動とスプレッドシートを開く
 * コストがかかり、今日の勤怠シートも人数分読み直していたため、1 回にまとめる。
 * 各値は個別 API と同じ処理・同じ条件で算出する（表示される内容は以前と同じ）。
 *   staff:  handleGetStaffList と同じ（在籍/退職の絞り込みは画面側で行う）
 *   today:  { staffId: handleGetTodayAttendance と同じ形 }（今日の勤怠シートは 1 回だけ読む）
 *   counts: 承認待ちの件数と、有給の数え直しが必要な人数。取得に失敗した項目は null
 */
function handleGetDashboardSummary() {
  // 有給の付与・シフト表の「有給」を先に反映する（件数や残日数に反映された状態で返す）
  runPaidLeaveAutoJobs_();
  const staffRes = handleGetStaffList();
  const staff = staffRes && staffRes.success ? staffRes.data : [];

  // 今日の勤怠: buildTodayAttendance_ と同じ「今日」判定・同じ行の選び方（最初に一致した行）
  const todayStr = Utilities.formatDate(new Date(), scriptTimeZone_(), 'yyyy-MM-dd');
  const parts = todayStr.split('-');
  // 読むだけにする（月の初めにここでシートを作ると、同時に押された打刻と重なるため）
  const rows = readSheetRows_(attendanceSheetName_(Number(parts[0]), Number(parts[1])));
  const firstRowByStaff = {};
  rows.forEach(function (r) {
    if (formatDateOnly_(r.date) !== todayStr || !r.staff_id) return;
    if (!firstRowByStaff[r.staff_id]) firstRowByStaff[r.staff_id] = r;
  });
  const today = {};
  staff.forEach(function (s) {
    const t = todayAttendanceFromRecord_(firstRowByStaff[s.staffId]);
    // currentRecord は画面で使っていないため、通信量を減らすために省く
    today[s.staffId] = { status: t.status, records: t.records };
  });

  const countOf = function (label, fn) {
    try {
      return fn();
    } catch (e) {
      Logger.log('handleGetDashboardSummary: ' + label + ' failed: ' + (e && e.message ? e.message : e));
      return null;
    }
  };
  const counts = {
    // 画面の従来の数え方と同じ条件
    pendingApplications: countOf('applications', function () {
      const r = handleListApplications({ status: 'pending' });
      return r && r.success ? (r.data || []).length : null;
    }),
    pendingSubmissions: countOf('submissions', function () {
      const r = handleListSubmissions({ status: 'submitted' });
      return r && r.success ? (r.data || []).length : null;
    }),
    pendingPaidLeave: countOf('paidLeave', function () {
      const r = handleGetAllPaidLeave();
      return r && r.success ? (r.data || []).filter(function (x) { return x.status === 'pending'; }).length : null;
    }),
    // 未承認の希望休が 1 日でも残っているリクエスト数
    pendingShiftRequests: countOf('shiftRequests', function () {
      const r = handleListShiftRequests({});
      return r && r.success
        ? (r.data || []).filter(function (x) {
          return (x.offDays || []).some(function (d) { return d.status === 'pending'; });
        }).length
        : null;
    }),
    // 有給の自動の付与・時効が止まっていて、数え直しが必要な人数
    paidLeaveRecount: countOf('paidLeaveRecount', function () { return staffNeedingPaidLeaveRecount_().length; }),
  };

  return { success: true, data: { staff: staff, today: today, counts: counts } };
}

function handleGetStaffDetail(params) {
  const staffId = params.staffId;

  if (!staffId) {
    return { success: false, error: 'スタッフIDが指定されていません' };
  }

  // 有給残日数を表示するので、付与日が来ていれば先に反映する（1 日 1 回だけ実際に処理する）
  ensurePaidLeaveGrantsCurrent_();

  const sheet = getOrCreateSheet(SHEETS.STAFF_MASTER);
  const data = sheetToObjects(sheet);
  const staff = data.find(s => s.staff_id === staffId);

  if (!staff) {
    return { success: false, error: 'スタッフが見つかりません' };
  }

  return {
    success: true,
    data: Object.assign(staffFields_(staff), {
      staffId: staff.staff_id,
      // 月給・交通費・標準報酬月額・雇用保険を途中で変えたときの、前の内容（古い順）
      payHistory: readSheetRows_(SHEETS.PAY_HISTORY)
        .filter(function (h) { return String(h.staff_id) === String(staffId); })
        .map(function (h) {
          return {
            untilMonth: formatYearMonthValue_(h.until_month),
            monthlySalary: safeNumber_(h.monthly_salary, 0),
            transportation: safeNumber_(h.transportation, 0),
            standardMonthly: h.standard_monthly || '',
            employmentEnrollment: h.employment_enrollment || '',
          };
        })
        .sort(function (a, b) { return a.untilMonth < b.untilMonth ? -1 : 1; }),
      paidLeaveBalance: paidLeaveBalanceFromCell_(staff.paid_leave_balance), // 数として読めなければ null
      paidLeaveBalanceText: paidLeaveBalanceLabel_(staff.paid_leave_balance),
      // 有給の付与の記録が入社日と合っていない（スプレッドシートで入社日を直接書き換えたとき）か、残日数が読めない
      leaveNeedsRecount: paidLeaveNeedsRecount_(staff, readPaidLeaveGrantRows_().rows),
    }),
  };
}

const STAFF_FIELD_LABELS = {
  name: '氏名', email: 'メールアドレス', monthlySalary: '月給', transportation: '交通費', standardMonthly: '標準報酬月額',
  employmentEnrollment: '雇用保険', hireDate: '入社日', birthDate: '生年月日', retireDate: '退職日', status: '在籍状況',
};

/** スタッフの編集画面に出す内容（STAFF_FIELD_LABELS の項目）。 */
function staffFields_(staff) {
  // シートの日付セルはそのまま返すと「2026-01-13T15:00:00.000Z」（UTC）になり、
  // 画面で 1 日前に見えたり、入力欄に表示されなかったりするため 'YYYY-MM-DD' にそろえる
  const date = function (value) { return toYmdString_(value) || (value ? String(value) : ''); };
  return {
    name: staff.name,
    email: staff.email,
    monthlySalary: safeNumber_(staff.monthly_salary, 0),
    transportation: safeNumber_(staff.transportation, 0),
    // 数字・'未加入'・''（未登録）のどれか
    standardMonthly: staff.standard_monthly || '',
    employmentEnrollment: staff.employment_enrollment || '',
    hireDate: date(staff.hire_date),
    birthDate: date(staff.birth_date),
    retireDate: toYmdString_(staff.retire_date),
    status: staff.status,
  };
}

const NAME_TAKEN_ERROR = '同じ氏名のスタッフがいます。シフト表と出勤簿は氏名で見分けるため、同じ氏名は登録できません（区別できる名前にしてください）';

/** 同じ氏名の人がほかにいるか（空白の違いは無視する。退職した人も含む）。 */
function isNameTaken_(staffData, name, exceptId) {
  return staffData.some(function (s) {
    return s.staff_id && String(s.staff_id) !== String(exceptId || '') && nameKey_(s.name) === nameKey_(name);
  });
}

/** 氏名を見分けるときの形（空白の違いは無視する）。 */
function nameKey_(name) {
  return String(name || '').replace(/\s/g, '');
}

/** まだ使われていないスタッフ ID を作る。 */
function newStaffId_(staffData) {
  let id;
  do {
    id = 'S' + String(Math.floor(Math.random() * 1000000)).padStart(6, '0');
  } while (staffData.some(function (s) { return String(s.staff_id) === id; }));
  return id;
}

/**
 * 画面から送られたスタッフ情報を確認し、スタッフマスターに書く値にする（送られた項目だけ）。
 * current: 今の行（新規は {}）。誤りがあれば例外を投げる（handleRequest がそのままエラーとして返す）。
 */
function staffValuesFromInput_(body, staffData, current) {
  const staffId = String(current.staff_id || '');
  const values = {};
  const read = function (key, column, parse) {
    if (body[key] !== undefined && body[key] !== null) values[column] = parse(body[key]);
  };
  const date = function (label) {
    return function (value) {
      const ymd = toYmdString_(value);
      if (value !== '' && !ymd) throw new Error(label + 'の日付が正しくありません');
      return ymd;
    };
  };
  read('name', 'name', function (value) {
    const name = String(value).trim();
    if (!name) throw new Error('氏名を入力してください');
    const symbolError = leadingSymbolError_(name, '氏名');
    if (symbolError) throw new Error(symbolError);
    if (isNameTaken_(staffData, name, staffId)) throw new Error(NAME_TAKEN_ERROR);
    return name;
  });
  read('email', 'email', function (value) {
    const email = emailKey_(value);
    if (!email) throw new Error('メールアドレスを入力してください');
    const symbolError = leadingSymbolError_(email, 'メールアドレス');
    if (symbolError) throw new Error(symbolError);
    // すでに重なっている人の、ほかの項目だけを直せるように、変えたときだけ確かめる
    if (email !== emailKey_(current.email)) {
      if (hasEmail_(staffData.filter(function (s) { return String(s.staff_id) !== staffId; }), email)) {
        throw new Error('このメールアドレスは既に登録されています');
      }
      if (hasEmail_(readSheetRows_(SHEETS.ADMINS), email)) {
        throw new Error('このメールアドレスは管理者として登録されています。スタッフには別のメールアドレスを使ってください');
      }
    }
    return email;
  });
  read('monthlySalary', 'monthly_salary', function (value) { return yenInput_(value, '月給'); });
  read('transportation', 'transportation', function (value) { return yenInput_(value, '交通費'); });
  read('standardMonthly', 'standard_monthly', function (value) {
    if (value === '' || value === NOT_ENROLLED) return value;
    if (STANDARD_MONTHLY_GRADES.indexOf(Number(value)) === -1) throw new Error('標準報酬月額は、決まった額（等級表の額）から選んでください');
    return Number(value);
  });
  read('employmentEnrollment', 'employment_enrollment', function (value) { return value === NOT_ENROLLED ? NOT_ENROLLED : ''; });
  read('hireDate', 'hire_date', function (value) {
    const ymd = date('入社日')(value);
    if (!ymd && toYmdString_(current.hire_date)) throw new Error('入社日は空にできません（有給の付与と給与の計算に使います）');
    return ymd;
  });
  read('birthDate', 'birth_date', date('生年月日'));
  read('retireDate', 'retire_date', date('退職日'));
  read('status', 'status', function (value) { return value === 'inactive' ? 'inactive' : 'active'; });
  if (body.password) Object.assign(values, newPassword_(body.password));

  const next = Object.assign({}, current, values);
  const hired = toYmdString_(next.hire_date);
  const born = toYmdString_(next.birth_date);
  // 年の打ち間違いを保存しない（介護保険の対象かどうかが変わるため）。登録済みの人の、ほかの項目だけを直すときは確かめない
  const checksAge = born && (values.birth_date !== undefined || values.hire_date !== undefined);
  if (checksAge && addMonthsLegal_(born, 15 * 12) > (hired || todayYmd_())) {
    throw new Error('生年月日を確認してください（' + (hired ? '入社日 ' + hired + ' ' : '今日') + 'の時点で、15 歳未満になっています）');
  }
  const retired = toYmdString_(next.retire_date);
  if (retired && retired < hired) throw new Error('退職日が、入社日より前になっています');
  if (next.status === 'inactive' && !retired) throw new Error('「退職」にするときは、退職日を入力してください');
  if (current.status === 'inactive' && next.status === 'active' && retired && retired < todayYmd_()) {
    throw new Error('在籍中に戻すときは、退職日を空にしてください（退職日より後の給与が計算されないため）');
  }
  return values;
}

/** 有給残日数の入力（1 日単位）。数え直した残日数がマイナスのとき（付与日より前に取ったとき）だけ、その値まで認める。 */
function leaveBalanceInput_(value, recounted) {
  const n = Number(value);
  if (!(n % 1 === 0 && n >= Math.min(0, recounted || 0) && n <= 100)) throw new Error('有給残日数は、0 から 100 までの整数で入力してください');
  return n;
}

function handleCreateStaff(body) {
  if (!body.name || !body.email || !body.password) {
    return { success: false, error: '氏名・メール・パスワードは必須です' };
  }
  return withDataLock_(function () {
    const table = openTable_(SHEETS.STAFF_MASTER, STAFF_MASTER_HEADERS);
    const staffData = sheetToObjects(table.sheet);
    const balance = leaveBalanceInput_(body.paidLeaveBalance || 0);
    const values = Object.assign({
      staff_id: newStaffId_(staffData), monthly_salary: 0, transportation: 0, status: 'active', paid_leave_balance: balance,
    }, staffValuesFromInput_(body, staffData, {}));
    // 有給: 付与日がもう来ている人は、残日数を確かめてもらってから登録する
    const today = todayYmd_();
    const hireDate = values.hire_date || '';
    const recount = recountPaidLeave_(hireDate, [], today, values.retire_date);
    const check = recount.grants.length ? paidLeaveCheck_(body, hireDate, recount, [], balance) : null;
    if (check) return check;
    // 有給の記録を先に書く（途中で失敗しても、登録だけが残って付与がずれることがないように）
    startPaidLeave_(readPaidLeaveGrantRows_(), values, hireDate, recount, balance, today);
    table.sheet.appendRow(toTableRow_(table, accountCells_(values)));
    return { success: true, staffId: values.staff_id };
  });
}

function handleUpdateStaff(body, session) {
  return withDataLock_(function () { return updateStaffCore_(body, session); });
}

function updateStaffCore_(body, session) {
  const table = openTable_(SHEETS.STAFF_MASTER, STAFF_MASTER_HEADERS);
  const rows = table.sheet.getDataRange().getValues();
  const staffData = rows.slice(1).map(function (row) { return rowToObject_(table.headers, row); });
  const index = staffData.findIndex(function (s) { return s.staff_id && String(s.staff_id) === String(body.staffId); });
  if (index === -1) return { success: false, error: 'スタッフが見つかりません' };
  const current = staffData[index];
  const values = staffValuesFromInput_(body, staffData, current);

  // before（変えた項目の、画面を開いたときの値）と今の値が違えば、ほかの画面で変えた内容を上書きしないよう断る（送らない古い画面では確かめない）。
  // 今の値がもう新しい値と同じなら、保存の返事が届かずに送り直したときなので、そのまま進める
  const before = body.before || {};
  const now = staffFields_(current);
  const changedElsewhere = Object.keys(STAFF_FIELD_LABELS).filter(function (key) {
    return before[key] !== undefined && String(before[key]) !== String(now[key]) && String(body[key]) !== String(now[key]);
  });
  if (changedElsewhere.length) {
    return {
      success: false,
      error: changedElsewhere.map(function (key) { return STAFF_FIELD_LABELS[key]; }).join('・')
        + 'が、画面を開いた後に変わっています。画面を開き直してから、もう一度変更してください',
    };
  }

  // 有給残日数: 画面を開いた後に自動付与・承認で変わっていたら、古い値で上書きせずに知らせる
  const balance = paidLeaveBalanceFromCell_(current.paid_leave_balance); // 数として読めなければ null（保存した値で書き直す）
  const isGiven = function (value) { return value !== undefined && value !== null && value !== ''; };
  const nextBalance = isGiven(body.paidLeaveBalance) ? Number(body.paidLeaveBalance) : balance;
  if (isGiven(body.paidLeaveBalance) && body.paidLeaveBalanceBefore !== undefined && paidLeaveBalanceFromCell_(body.paidLeaveBalanceBefore) !== balance) {
    return {
      success: false,
      error: '有給残日数が、画面を開いた後に付与や承認で変わっています（現在 ' + paidLeaveBalanceLabel_(current.paid_leave_balance) + '）。画面を開き直してから、もう一度変更してください',
    };
  }

  // 入社日を直したとき・退職した人を在籍に戻したとき・もう付いた付与より前の退職日を入れたときは、有給を入社日から数え直し、残日数を確かめてもらう
  const today = todayYmd_();
  const hireDate = toYmdString_(values.hire_date !== undefined ? values.hire_date : current.hire_date);
  const retireDate = toYmdString_(values.retire_date !== undefined ? values.retire_date : current.retire_date);
  const ledger = readPaidLeaveGrantRows_();
  const mine = ledger.rows.filter(function (r) { return r.staffId === String(current.staff_id); });
  const dropsGrant = !!values.retire_date && mine.some(function (r) { return r.kind === 'grant' && r.date > retireDate; });
  const recounts = !!hireDate && (values.hire_date !== undefined || dropsGrant || (current.status === 'inactive' && values.status === 'active'));
  const leaveDates = recounts ? readPaidLeaveRows_().rows.filter(function (r) {
    return r.staffId === String(current.staff_id) && r.status === 'approved';
  }).map(function (r) { return r.date; }) : [];
  const recount = recounts && recountPaidLeave_(hireDate, leaveDates, today, retireDate);
  const check = recounts ? paidLeaveCheck_(body, hireDate, recount, mine, current.paid_leave_balance, Object.assign({}, current, values)) : null;
  if (check) return check;
  if (recounts && nextBalance === null) return { success: false, error: '有給残日数が数字になっていません。残日数を入力してから、もう一度保存してください' };
  // 入社日より前の有給（前に勤めていたときの分）がある人は、残日数が同じでも記録を始め直す（数えていないことが分かるように）
  const restarts = recounts && (body.leaveCheckedFor === hireDate || leaveDates.some(function (d) { return d < hireDate; }));
  if (nextBalance !== balance) leaveBalanceInput_(nextBalance, recount && recount.balance);

  const oldTerms = planOldPayTerms_(current, values, body.payFromMonth, session.name);
  if (oldTerms.error) return { success: false, error: oldTerms.error };

  // 給与条件の履歴・スタッフの行・有給の記録は、そろって書けたときだけ残す
  const row = { rowIndex: index + 2, raw: rows[index + 1] };
  const write = function (undo) {
    if (oldTerms.write) oldTerms.write(undo);
    updateRowWithUndo_(table, row, accountCells_(values), undo);
    if (restarts) {
      startPaidLeave_(ledger, Object.assign({}, current, values), hireDate, recount, nextBalance, today, undo);
    } else if (nextBalance !== balance) {
      appendPaidLeaveGrantEntries_(ledger, [{
        id: generateId(),
        staff_id: current.staff_id,
        name: String(values.name || current.name),
        kind: 'adjust',
        target_date: today,
        days: balance === null ? 0 : nextBalance - balance, // 前の値が分からないときは、増減を 0 として残す
        balance_after: nextBalance,
        recorded_at: new Date().toISOString(),
        remarks: '管理者が有給残日数を ' + paidLeaveBalanceLabel_(current.paid_leave_balance) + ' → ' + nextBalance + ' 日に変更',
      }], undo);
    }
  };
  if (restarts || nextBalance !== balance) writePaidLeaveBalance_('スタッフの情報', table, row, nextBalance, write);
  else writeAllOrNothing_('スタッフの情報', write);
  // 入社日・退職日・在籍状況が変わったら、有給の付与予定が変わるので、今日の処理をやり直す
  const isDateChanged = function (key) { return values[key] !== undefined && values[key] !== toYmdString_(current[key]); };
  if ((values.status !== undefined && values.status !== current.status) || isDateChanged('hire_date') || isDateChanged('retire_date')) {
    invalidatePaidLeaveGrantMarker_();
  }
  return { success: true };
}

// ============================================================
// 有給休暇
//   - 申請はマイページ（1 日ずつ）と、希望休の画面（月ごとにまとめて）の 2 か所から行える。
//   - 申請できるのは「残日数 − 承認待ちの日数」まで（サーバーでも確認する）。
//   - 承認は「有給休暇」画面と「希望シフト」画面のどちらからでも行える。
//     どちらで承認しても残日数は 1 日だけ減る（同じ状態への変更は何もしない）。
//     承認済みを却下に変えた場合は残日数を 1 日戻す。
//   - 有給休暇シートと残日数を書き換える処理は、同時に動いて二重に数えないよう
//     ロックの中で行う（10 分トリガーのスクリプトロックとは別のユーザーロックを使い、
//     出勤簿の作り直し中でも待たされないようにする）。
// ============================================================

// withDataLock_ の中で呼ばれた markAttendanceLogDirty_ を、ロックを外すまでためておく所（ロックの外では null）
let LOG_DIRTY_QUEUE_ = null;

/** 同じデータを書き換える処理（有給・打刻・出勤簿・申請・給与の確定）を、1 つずつ順番に実行する。 */
function withDataLock_(fn) {
  const lock = LockService.getUserLock();
  if (!lock.tryLock(10000)) {
    return { success: false, error: 'ほかの操作と重なりました。少し待ってからもう一度お試しください' };
  }
  const queue = LOG_DIRTY_QUEUE_ = [];
  let failed = false;
  try {
    return fn();
  } catch (e) {
    failed = true;
    throw e;
  } finally {
    LOG_DIRTY_QUEUE_ = null;
    try {
      releaseDataLock_(lock);
    } catch (e) {
      if (!failed) throw e; // 先に起きたエラーの文（元に戻せたかどうか）を、上書きしない
    } finally {
      // 出勤簿シートの作り直しは時間がかかることがあるので、ほかの人の打刻を待たせないよう、ロックを外した後に行う。
      // 途中で失敗したときも、それまでに書いた分は反映する
      queue.forEach(function (x) {
        try {
          markAttendanceLogDirty_(x[0], x[1], x[2]);
        } catch (e) {
          Logger.log('markAttendanceLogDirty_ failed: ' + (e && e.message ? e.message : e));
        }
      });
    }
  }
}

/** 書いた内容をシートに反映し終えてから、ロックを外す（次の処理が、書く前の内容を読まないように）。 */
function releaseDataLock_(lock) {
  try {
    SpreadsheetApp.flush();
  } finally {
    try { lock.releaseLock(); } catch (e) { /* ignore */ }
  }
}

/**
 * 画面に出ていた状態（seenStatus）と、今の状態が違うときの知らせ。同じなら空文字。
 * ほかの管理者が先に承認・却下したものを、古い画面から上書きしないため。seenStatus を送らない古い画面では確かめない。
 * label: 今の状態の、画面での呼び方（シートの書き方と違うとき）
 */
function seenStatusError_(body, status, label) {
  const seen = body && body.seenStatus ? String(body.seenStatus) : '';
  return !seen || seen === status ? '' : '画面を開いた後に「' + (label || localizeEnumValue_(status)) + '」に変わっています。画面を読み込み直してください';
}

/** 有給の計算に使う、有給休暇シートの列。 */
const PAID_LEAVE_COLUMNS_USED = ['id', 'staff_id', 'leave_date', 'status'];

/** 有給休暇シートの全行を読む（取得日は 'YYYY-MM-DD'、状態は英語キーに正規化）。 */
function readPaidLeaveRows_() {
  const sheet = getOrCreateSheet(SHEETS.PAID_LEAVE);
  const values = sheet.getDataRange().getValues();
  const headers = values[0];
  // 備考には、シフト表から登録した有給の印が入っている。読めないと、シフト表が変わっても取り消せない
  requireColumns_(SHEETS.PAID_LEAVE, PAID_LEAVE_COLUMNS_USED.concat('remarks'), headers);
  const rows = [];
  for (let i = 1; i < values.length; i++) {
    const o = rowToObject_(headers, values[i]);
    if (!o.id && !o.staff_id) continue;
    rows.push({
      rowIndex: i + 1,
      id: String(o.id || ''),
      staffId: String(o.staff_id || ''),
      date: formatDateOnly_(o.leave_date),
      status: reviewStatusOf_(o),
      remarks: String(o.remarks || ''),
      approvedDate: toYmdString_(o.approved_date),
      raw: values[i],
    });
  }
  return { sheet: sheet, headers: headers, rows: rows };
}

/**
 * スタッフマスターの有給残日数のセルを、数として読む。空欄や「15日」のように、数として読めないときは null。
 * 0 日とみなすと、付与や承認で正しい日数を上書きしてしまうので、読めない間は自動の付与・時効と承認を止めて、管理者に知らせる。
 */
function paidLeaveBalanceFromCell_(value) {
  const n = typeof value === 'string' && value.trim() ? Number(value) : value;
  return typeof n === 'number' && isFinite(n) ? n : null;
}

/** 有給残日数のセルの値を、文の中に書く形にする。 */
function paidLeaveBalanceLabel_(value) {
  if (paidLeaveBalanceFromCell_(value) !== null) return Number(value) + ' 日';
  const text = formatDateOnly_(value).trim();
  return text ? '「' + text + '」' : '空欄';
}

/** 有給残日数が数として読めないときの、管理者への知らせ。読めるなら空文字。 */
function paidLeaveBalanceError_(staff) {
  return paidLeaveBalanceFromCell_(staff.paid_leave_balance) !== null ? ''
    : '有給残日数が数字になっていません（いまの値は' + paidLeaveBalanceLabel_(staff.paid_leave_balance) + '）。「スタッフ」の画面で、この人の有給休暇残日数を入れ直してください';
}

/** スタッフマスターの 1 人の行（残日数は、書く直前に読んだ値から足し引きする）。いなければ null。 */
function readPaidLeaveStaff_(staffId) {
  const sheet = getOrCreateSheet(SHEETS.STAFF_MASTER);
  const values = sheet.getDataRange().getValues();
  const headers = values[0] || [];
  const staffRows = values.map(function (row) { return rowToObject_(headers, row); });
  const index = staffRows.findIndex(function (s, i) { return i > 0 && String(s.staff_id) === String(staffId); });
  return index === -1 ? null
    : { sheet: sheet, headers: headers, rowIndex: index + 1, raw: values[index], staff: staffRows[index] };
}

/** 有給の記録・付与の記録を、まとめて書く（残日数が変わらないとき）。 */
function writePaidLeave_(write) {
  writeAllOrNothing_('有給の記録', write);
}

/**
 * 1 人の有給残日数を、ほかの記録（writeRecords(undo) で書く）と合わせて書き換える。
 * はじめに、残日数を数字ではない印にする。残日数を書くのは、ほかの記録がすべてシートに入ったと確かめた後。
 * 途中で止まって元に戻せなくても印が残り、自動の付与・時効が止まって、管理者の画面に数え直しの案内が出る
 *（記録と残日数の片方だけが変わって、だれも気づかない、ということがないように）。
 *  label: エラーの文に出す、書くものの名前   table, row: スタッフマスターと、その人の行（{ rowIndex, raw: 今の値 }）
 */
function writePaidLeaveBalance_(label, table, row, balance, writeRecords) {
  const before = row.raw[findHeaderIndex_(table.headers, 'paid_leave_balance')];
  const mark = { paid_leave_balance: isWritingMark_(before) ? before : WRITING_MARK + '（もとは ' + paidLeaveBalanceLabel_(before) + '）' };
  writeAllOrNothing_(label, function (undo) {
    updateRowWithUndo_(table, row, mark, function (restore) {
      // ほかの記録を元に戻せなかったときは、印のままにする
      undo(function (isUndone) {
        if (isUndone) restore();
        else setRowValuesByColumnNames_(table.sheet, row.rowIndex, table.headers, row.raw, mark);
      });
    });
    writeRecords(undo);
  });
  const error = tryUntilDone_({ left: WRITE_RETRIES }, function () {
    setRowValuesByColumnNames_(table.sheet, row.rowIndex, table.headers, row.raw, { paid_leave_balance: balance });
    SpreadsheetApp.flush();
  });
  if (error) throw new Error(notUndoneError_(label));
}

// 書いている途中であることを示す、数字の代わりの値（途中で止まると残る）
const WRITING_MARK = '書き込みの途中';

function isWritingMark_(value) {
  return String(value).indexOf(WRITING_MARK) === 0;
}

// Google 側の失敗は続くことがあるので、1 秒待って、この回数までやり直す
const WRITE_RETRIES = 3;

/** fn() を、できるまで行う（retries.left 回までやり直す）。できたら null、できなければ最後のエラーを返す。 */
function tryUntilDone_(retries, fn) {
  for (;;) {
    try {
      fn();
      return null;
    } catch (e) {
      Logger.log('tryUntilDone_: ' + (e && e.message ? e.message : e));
      if (retries.left <= 0) return e;
      retries.left--;
      Utilities.sleep(1000);
    }
  }
}

function notUndoneError_(label) {
  return label + 'を保存する途中でエラーになり、元に戻せませんでした。画面を読み込み直して、' + label + 'が正しいか確かめてください';
}

/**
 * いくつかのシートに、まとめて書く。どれかを書けなかったときは、先に書いた分を元に戻してからエラーにする。
 * write(undo) の中では、1 つ書く前に毎回、undo(元に戻す処理) を呼ぶ。label: エラーの文に出す、書くものの名前
 * 元に戻す処理は、後に書いた分から順に、1 つずつシートに入ったことを確かめながら行う（引数: ここまで、すべて元に戻せたか）。
 */
function writeAllOrNothing_(label, write) {
  const undos = [];
  try {
    write(function (fn) { undos.unshift(fn); });
    SpreadsheetApp.flush(); // 書いた内容のエラーは、シートに反映するときに出ることもある
  } catch (e) {
    Logger.log('writeAllOrNothing_ failed: ' + (e && e.message ? e.message : e));
    let isUndone = true;
    const retries = { left: WRITE_RETRIES }; // すべてを合わせた回数
    undos.forEach(function (fn) {
      const error = tryUntilDone_(retries, function () {
        fn(isUndone);
        SpreadsheetApp.flush();
      });
      if (error) isUndone = false;
    });
    throw new Error(isUndone
      ? label + 'を保存できなかったため、元に戻しました。少し待ってから、もう一度お試しください'
      : notUndoneError_(label));
  }
}

/** 1 行のうち values の列を書き換える（row: { rowIndex, raw: 今の値 }）。writeAllOrNothing_ の中で使う。 */
function updateRowWithUndo_(table, row, values, undo) {
  const before = row.raw;
  undo(function () {
    restoreCells_(table, row.rowIndex, before, Object.keys(values));
    row.raw = before;
  });
  row.raw = setRowValuesByColumnNames_(table.sheet, row.rowIndex, table.headers, before, values);
}

/** 1 行（raw: 今の値）を消す。writeAllOrNothing_ の中で使う。元に戻すときは、シートの最後に足す。 */
function deleteRowWithUndo_(sheet, rowIndex, raw, undo) {
  const text = JSON.stringify(raw);
  undo(function () {
    if (sheet.getDataRange().getValues().some(function (row) { return JSON.stringify(row) === text; })) return; // 消せていなかった
    sheet.appendRow(rowCells_(raw));
  });
  sheet.deleteRow(rowIndex);
}

/** getValues で読んだ 1 行を、書き戻すための値にする（文字は、日付や数に変わらないよう、文字のまま書く）。 */
function rowCells_(raw) {
  return raw.map(function (v) { return typeof v === 'string' ? textCell_(v) : v; });
}

/** 1 行のうち keys の列を、前の値（raw）に戻す。文字は、日付や数に変わらないよう、文字のまま書く。 */
function restoreCells_(table, rowIndex, raw, keys) {
  const values = {};
  keys.forEach(function (key) {
    const value = raw[findHeaderIndex_(table.headers, key)];
    values[key] = typeof value === 'string' ? textCell_(value) : value;
  });
  setRowValuesByColumnNames_(table.sheet, rowIndex, table.headers, raw, values);
}

/**
 * 有給休暇シートに申請を 1 行追加する（列は見出し名で合わせる）。
 * opts（任意）: { status: 'approved', approvedDate, remarks } — 管理者が登録する場合に使う。
 * 省略時は従来どおり承認待ち。
 * undo（任意）: writePaidLeave_ の中で使うとき。
 */
function appendPaidLeaveRow_(ctx, staff, leaveDate, requestedAt, opts, undo) {
  const o = opts || {};
  const values = {
    id: generateId(),
    staff_id: staff.staff_id,
    name: textCell_(staff.name),
    request_date: requestedAt,
    leave_date: leaveDate,
    status: o.status || 'pending',
    approved_date: o.approvedDate || '',
    remarks: o.remarks || '',
  };
  if (undo) undo(function () { deleteTableRows_(ctx, function (r) { return r.id === values.id; }); });
  ctx.sheet.appendRow(toTableRow_(ctx, values));
  return values.id;
}

/** スタッフの有給の状況（残日数・承認待ち・あと何日申請できるか）。 */
function paidLeaveAvailability_(staff, rows) {
  const balance = safeNumber_(staff.paid_leave_balance, 0);
  const pending = rows.filter(function (r) { return r.staffId === String(staff.staff_id) && r.status === 'pending'; }).length;
  return { balance: balance, pending: pending, available: balance - pending };
}

/**
 * 有給を申請できないときの、スタッフへの知らせ（日数は見せない。管理者の指示）。
 * 残日数が数として読めない間は、足りないのかどうか分からないので、shortText ではなく、そう知らせる。
 */
function paidLeaveShortError_(staff, shortText, hint) {
  return (paidLeaveBalanceFromCell_(staff.paid_leave_balance) !== null ? shortText
    : '有給の日数を確かめているところのため、いまは有給を申請できません' + (hint || '')) + '。管理者に相談してください。';
}

function handleGetPaidLeaveBalance(params) {
  const staffId = params.staffId;

  if (!staffId) {
    return { success: false, error: 'スタッフIDが指定されていません' };
  }

  // 付与日・時効の日が来ていれば、先に反映する（1 日 1 回だけ実際に処理する）
  ensurePaidLeaveGrantsCurrent_();
  // シフト表の「有給」も反映する（10 分に 1 回まで）
  ensureShiftPaidLeaveSynced_(false);

  // Get balance from staff master
  const staffSheet = getOrCreateSheet(SHEETS.STAFF_MASTER);
  const staffData = sheetToObjects(staffSheet);
  const staff = staffData.find(s => s.staff_id === staffId);

  if (!staff) {
    return { success: false, error: 'スタッフが見つかりません' };
  }

  // Get history
  const leaveSheet = getOrCreateSheet(SHEETS.PAID_LEAVE);
  const leaveData = sheetToObjects(leaveSheet);
  const history = leaveData.filter(l => l.staff_id === staffId);
  const pending = history.filter(isWaiting_).length;

  // 年 5 日のお知らせ。取得に失敗しても申請の一覧の表示は妨げない
  let notice = null;
  try {
    const ledger = readPaidLeaveGrantRows_().rows.filter(function (r) { return r.staffId === staffId; });
    const mine = history.map(function (h) {
      return { date: formatDateOnly_(h.leave_date), status: reviewStatusOf_(h) };
    });
    notice = paidLeaveStaffNotice_(ledger, mine, todayYmd_());
  } catch (e) {
    Logger.log('handleGetPaidLeaveBalance: notice failed: ' + (e && e.message ? e.message : e));
  }

  return {
    success: true,
    data: {
      // スタッフには有給の日数を見せないので、残日数・申請できる残り・次の付与は返さない（足りないときは、申請したときに断る）
      pending: pending,
      notice: notice,
      history: history.map(h => ({
        id: h.id,
        staffId: h.staff_id,
        name: h.name,
        requestDate: h.request_date,
        // シートが日付型に変換している場合があるため 'YYYY-MM-DD' に揃える
        leaveDate: formatDateOnly_(h.leave_date) || h.leave_date,
        status: reviewStatusOf_(h),
        approvedDate: h.approved_date,
        remarks: h.remarks
      }))
    }
  };
}

/** マイページからの有給申請（1 日）。 */
function handlePaidLeaveRequest(body) {
  const staffId = body && body.staffId ? String(body.staffId) : '';
  const leaveDate = body && body.leaveDate ? toYmdString_(String(body.leaveDate).slice(0, 10)) : '';

  if (!staffId || !body.leaveDate) {
    return { success: false, error: '必須項目が入力されていません' };
  }
  if (!leaveDate) {
    return { success: false, error: '日付の形式が正しくありません' };
  }

  // 付与日が来ていれば先に反映してから残日数を確認する（ロックの外で行う）
  ensurePaidLeaveGrantsCurrent_();

  return withDataLock_(function () {
    const staff = readSheetRows_(SHEETS.STAFF_MASTER).find(function (s) { return s.staff_id === staffId; });
    if (!staff) return { success: false, error: 'スタッフが見つかりません' };
    const ctx = readPaidLeaveRows_();
    const mine = ctx.rows.filter(function (r) { return r.staffId === staffId; });
    if (mine.some(function (r) { return r.date === leaveDate && (r.status === 'pending' || r.status === 'approved'); })) {
      return { success: false, error: 'この日はすでに有給を申請しています' };
    }
    const problem = paidLeaveDayProblem_(staff, leaveDate, true);
    if (problem) return { success: false, error: problem };
    if (paidLeaveAvailability_(staff, ctx.rows).available < 1) {
      return { success: false, error: paidLeaveShortError_(staff, '有給の日数が足りないため申請できません') };
    }
    const requestId = appendPaidLeaveRow_(ctx, staff, leaveDate, new Date().toISOString());
    markAttendanceLogDirty_(staffId, leaveDate.slice(0, 7));
    return { success: true, requestId: requestId };
  });
}

/**
 * 希望休の画面から送られた「対象月の有給の日」に合わせて、申請の追加・取り下げを計画する（まだ書き込まない）。
 *  - 新しく選ばれた日 → 承認待ちで追加
 *  - 承認待ちのまま選択から外された日 → 取り下げ（行を削除）
 *  - 承認済みの日 → そのまま（この画面からは取り下げない）
 *  - 却下された日を再び選んだ → 新しい申請として追加（却下の履歴は残す）
 * 残日数: 対象月の承認待ち（申請後）が「残日数 − 他の月の承認待ち」を超える場合はエラー。
 *         ただし既に超えている過去分を減らす・そのままにする操作は妨げない（増やす場合だけ止める）。
 *  requestedDates: 対象月の日付（yyyy-MM-dd。確かめてあるもの）
 */
function planPaidLeaveSync_(staff, targetYearMonth, requestedDates) {
  const staffId = String(staff.staff_id);
  const prefix = targetYearMonth + '-';
  const desired = {};
  requestedDates.forEach(function (d) { desired[d] = true; });

  const ctx = readPaidLeaveRows_();
  const mine = ctx.rows.filter(function (r) { return r.staffId === staffId; });
  const inMonth = function (r) { return r.date.indexOf(prefix) === 0; };
  const activeByDate = {};
  mine.filter(inMonth).forEach(function (r) {
    if (r.status === 'approved' || (r.status === 'pending' && !activeByDate[r.date])) activeByDate[r.date] = r;
  });

  const toAppend = Object.keys(desired).filter(function (d) { return !activeByDate[d]; }).sort();
  const toDelete = mine.filter(inMonth).filter(function (r) { return r.status === 'pending' && !desired[r.date]; });
  for (let i = 0; i < toAppend.length; i++) {
    const problem = paidLeaveDayProblem_(staff, toAppend[i], true);
    if (problem) return { ok: false, error: jpDate_(toAppend[i]) + ': ' + problem };
  }

  const balance = safeNumber_(staff.paid_leave_balance, 0);
  const pendingOther = mine.filter(function (r) { return r.status === 'pending' && !inMonth(r); }).length;
  const pendingInMonthNow = mine.filter(function (r) { return r.status === 'pending' && inMonth(r); }).length;
  const pendingInMonthAfter = Object.keys(desired).filter(function (d) {
    return !(activeByDate[d] && activeByDate[d].status === 'approved');
  }).length;
  const limit = balance - pendingOther;
  if (pendingInMonthAfter > Math.max(limit, pendingInMonthNow)) {
    return { ok: false, error: paidLeaveShortError_(staff, '有給の日数が足りないため、選んだ日をすべては申請できません', '（新しく選んだ有給の日だけを外せば、希望休は送信できます）') };
  }
  return { ok: true, ctx: ctx, desired: desired, toAppend: toAppend, toDelete: toDelete };
}

/** planPaidLeaveSync_ の計画を書き込む（追加 → 削除の順。削除は下の行から）。writeAllOrNothing_ の中で使う。 */
function applyPaidLeaveSync_(staff, plan, undo) {
  const now = new Date().toISOString();
  plan.toAppend.forEach(function (d) { appendPaidLeaveRow_(plan.ctx, staff, d, now, null, undo); });
  plan.toDelete.slice().sort(function (a, b) { return b.rowIndex - a.rowIndex; }).forEach(function (row) {
    deleteRowWithUndo_(plan.ctx.sheet, row.rowIndex, row.raw, undo);
  });
  return { added: plan.toAppend.length, withdrawn: plan.toDelete.length };
}

function handleGetAllPaidLeave() {
  const sheet = getOrCreateSheet(SHEETS.PAID_LEAVE);
  const data = sheetToObjects(sheet);

  return {
    success: true,
    data: data.map(l => ({
      id: l.id,
      staffId: l.staff_id,
      name: l.name,
      requestDate: l.request_date,
      leaveDate: formatDateOnly_(l.leave_date) || l.leave_date,
      status: reviewStatusOf_(l),
      approvedDate: l.approved_date,
      remarks: l.remarks
    }))
  };
}

/**
 * 有給の承認・却下（「有給休暇」画面・「希望シフト」画面の両方から呼ばれる）。
 *  - 同じ状態への変更（二重の承認など）は何もしない → 残日数を二重に減らさない
 *  - 承認待ち/却下 → 承認: 残日数を 1 日減らす
 *  - 承認 → 却下: 残日数を 1 日戻す
 *  - 時効の処理が済んだ日より前の日は、残日数ではなく「失効」の日数が変わる（planPaidLeaveDay_）
 *  - reason（任意）は備考に書く（却下理由など）
 *  - seenStatus（任意）は、画面に出ていた状態。今の状態と違えば、保存しない
 */
function handleUpdatePaidLeaveStatus(body) {
  const requestId = body && body.requestId ? String(body.requestId) : '';
  const status = body && body.status ? String(body.status) : '';
  const reason = body && body.reason != null ? String(body.reason) : null;

  if (!requestId || !status) {
    return { success: false, error: '必須項目が入力されていません' };
  }
  if (status !== 'approved' && status !== 'rejected') {
    return { success: false, error: '不正なステータスです' };
  }

  return withDataLock_(function () {
    const ctx = readPaidLeaveRows_();
    const leave = ctx.rows.find(function (r) { return r.id === requestId; });
    if (!leave) return { success: false, error: '申請が見つかりません（取り下げられた可能性があります）' };
    const unchanged = { success: true, data: { unchanged: true } };
    if (leave.status === status && (reason === null || reason === leave.remarks)) return unchanged;
    const changedError = seenStatusError_(body, leave.status);
    if (changedError) return { success: false, error: changedError };

    const values = reason === null ? {} : { remarks: textCell_(reason) };
    if (leave.status !== status) {
      values.status = status;
      values.approved_date = status === 'approved' ? new Date().toISOString() : '';
    }
    const writeLeave = function (undo) { updateRowWithUndo_(ctx, leave, values, undo); };
    // 理由だけの変更と、承認待ちの却下は、残日数も給与も変わらない（給与を確定した月でも、残日数が読めなくても、できる）
    if (leave.status === status || (status === 'rejected' && leave.status !== 'approved')) {
      writePaidLeave_(writeLeave);
      if (leave.status === status) return unchanged;
      markAttendanceLogDirty_(leave.staffId, leave.date.slice(0, 7));
      return { success: true };
    }

    const member = readPaidLeaveStaff_(leave.staffId);
    if (!member) return { success: false, error: 'スタッフが見つかりません' };
    const balanceError = paidLeaveBalanceError_(member.staff);
    if (balanceError) return { success: false, error: balanceError };
    const plan = planPaidLeaveDay_(ctx, member.staff, leave.date, status === 'approved' ? -1 : 1);
    if (status === 'approved') {
      if (ctx.rows.some(function (r) { return r.staffId === leave.staffId && r.date === leave.date && r.status === 'approved'; })) {
        return { success: false, error: 'この日はすでに有給（承認済み）として登録されています' };
      }
      if (plan.balance < 0) return { success: false, error: '有給の残り日数が足りません（残り ' + plan.before + ' 日）' };
    }
    const problem = status === 'approved' ? paidLeaveDayProblem_(member.staff, leave.date) : payrollLockError_(leave.staffId, leave.date.slice(0, 7));
    if (problem) return { success: false, error: problem };

    savePaidLeaveDay_(member, plan, writeLeave);
    markAttendanceLogDirty_(leave.staffId, leave.date.slice(0, 7));
    return { success: true, data: { balance: plan.balance } };
  });
}

/** その日を有給にできない理由。なければ空文字。byStaff: スタッフの画面に出すとき（確定した月の出勤簿は直せないので、確定済みを先に知らせる）。 */
function paidLeaveDayProblem_(staff, ymd, byStaff) {
  const locked = payrollLockError_(staff.staff_id, ymd.slice(0, 7), byStaff);
  if (byStaff && locked) return locked;
  if (!isEmployedOn_(ymd, toYmdString_(staff.hire_date), toYmdString_(staff.retire_date))) {
    return '入社日より前、または退職日より後の日は、有給にできません';
  }
  const worked = readSheetRows_(attendanceSheetName_(Number(ymd.slice(0, 4)), Number(ymd.slice(5, 7)))).some(function (r) {
    return String(r.staff_id) === String(staff.staff_id) && formatDateOnly_(r.date) === ymd && (r.clock_in || attendanceFacts_(r).workMinutes > 0);
  });
  if (worked) return 'この日は出勤の記録があるため、有給にできません（出勤の記録が間違いなら、先に出勤簿を直してください）';
  return locked;
}

/**
 * 給与を確定した月の勤怠・申請・有給は変えられない。変えられない理由を返す（変えられるなら空文字）。
 * byStaff: スタッフの画面に出すとき（スタッフは確定を取り消せない）。
 */
function payrollLockError_(staffId, yearMonth, byStaff) {
  if (!isPayrollFinalized_(staffId, Number(yearMonth.slice(0, 4)), Number(yearMonth.slice(5)))) return '';
  return byStaff
    ? 'この月の給与は確定済みです。直したいときは、管理者に連絡してください'
    : 'この月の給与は確定済みのため、変更できません。先に「給与計算」で確定を取り消してください';
}

// ============================================================
// 有給の自動付与（法定どおり）と時効による消滅
//
//   付与の規則（労働基準法 39 条。週 5 日以上 または 週 30 時間以上働く方の日数）:
//     入社日から 6 ヶ月 → 10 日。以降 1 年ごとに 11・12・14・16・18・20 日（6 年 6 ヶ月以降は毎年 20 日）。
//     付与日 = 入社日の 6 ヶ月後（以降 1 年ごと）の同じ日。その月に同じ日が無いときは翌月 1 日
//     （例: 1/14 入社 → 7/14、8/31 入社 → 翌年 3/1。期間の数え方の決まりどおり）。
//   時効: 付与日から 2 年で、使わなかった分が消える（有効期限 = 2 年後の同じ日の前日）。
//     どの付与分から使ったかは「古い付与分から先に使う」とみなして計算する。
//   前提: 出勤率 8 割以上を満たしている（自動では判定しない）。週 4 日以下かつ週 30 時間未満の
//         パートの方の少ない日数（比例付与）には対応していない（その場合は管理者が残日数を調整する）。
//
//   仕組み:
//   - 「有給残日数」（スタッフマスター）は今までどおり「残っている日数」そのもの。
//     承認で −1、承認済みを取り消すと +1（今までどおり）。
//   - 付与日が来たら残日数に付与日数を足し、「有給付与履歴」シートに記録する。
//     何回目の付与か（付与回数）で判定するので、同じ付与を二度足すことはない。
//   - 時効の日が来たら、その付与分の残りを残日数から引き、記録する。
//     その後で、時効の日より前の日の有給を承認・登録・取り消ししたときは、「失効」の日数を直す
//     （古い付与分から使ったとみなすので、残日数は変わらない。planPaidLeaveDay_）。
//   - 処理は 1 日 1 回（その日の最初の読み込み、または 10 分ごとのトリガー）。何度呼んでも結果は同じ。
//   - この仕組みを入れる前から登録されているスタッフは、過去の付与分も一度だけ付与し、時効の過ぎた分はすぐに引く。
//     これ以降に登録されたスタッフには「開始」の記録を付け、登録日より後の付与だけを自動で足す
//     （登録時の残日数に、それより前の付与分が含まれているため）。
//   - 入社日を登録・変更したときと、退職した人を在籍に戻したときは、入社日から数え直した付与と残日数を
//     管理者に見せ、残日数を確かめてもらってから、記録を作り直す（recountPaidLeave_ / startPaidLeave_）。
//   - スプレッドシートで入社日を直接書き換えると、記録と付与日が合わなくなる。その間は自動の付与と時効を止め、
//     有給休暇の画面で知らせる（paidLeaveRecordMatches_）。残日数のセルが数字ではないとき（空欄や「15日」）も同じ。
//   - 管理者がスタッフ管理で残日数を変えた場合は「調整」として記録する。手で足した日数は、時効では消えない。
// ============================================================

const STATUTORY_PAID_LEAVE_DAYS = [10, 11, 12, 14, 16, 18, 20];
const PAID_LEAVE_FIRST_GRANT_MONTHS = 6;
const PAID_LEAVE_VALID_MONTHS = 24;
const PAID_LEAVE_OBLIGATION_DAYS = 5; // 年 10 日以上付与される方は、付与日から 1 年以内に 5 日取得させる義務
const PAID_LEAVE_GRANT_DONE_PROP = 'PAID_LEAVE_GRANT_DATE';
const PAID_LEAVE_GRANT_CACHE_PREFIX = 'plgrant:v1:';
const PAID_LEAVE_GRANT_HEADERS = [
  'id', 'staff_id', 'name', 'kind', 'target_date', 'days', 'grant_no',
  'service_length', 'expires_on', 'balance_after', 'recorded_at', 'remarks'
];
const PAID_LEAVE_GRANT_KIND_LABELS = { grant: '付与', lapse: '失効', start: '開始', adjust: '調整' };
const PAID_LEAVE_VOID_LABEL = '取消'; // 数え直す前の記録（読み込みの対象にしない）

function pad2_(n) {
  return String(n).padStart(2, '0');
}

/** 今日（スクリプトのタイムゾーン）を 'YYYY-MM-DD' で返す。 */
function todayYmd_() {
  return Utilities.formatDate(new Date(), scriptTimeZone_(), 'yyyy-MM-dd');
}

function daysInMonth_(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/**
 * 日付の値を 'YYYY-MM-DD' にそろえる。読めない値は ''（1900 年より前は、年の打ち間違いか、時刻だけのセルなので、読めない値とする）。
 *  - Date（シートの日付セル）→ スクリプトのタイムゾーンの日付
 *  - 'YYYY-MM-DD' / 'YYYY/M/D'
 *  - 時刻付き（'2026-01-13T15:00:00.000Z' など）→ 日時として読み、スクリプトのタイムゾーンの日付
 */
function toYmdString_(value) {
  if (value === null || value === undefined || value === '') return '';
  const s = String(value).trim();
  if (value instanceof Date || /^\d{4}-\d{2}-\d{2}T/.test(s)) {
    const dt = value instanceof Date ? value : new Date(s);
    const ymd = isNaN(dt.getTime()) ? '' : Utilities.formatDate(dt, scriptTimeZone_(), 'yyyy-MM-dd');
    return Number(ymd.split('-')[0]) < 1900 ? '' : ymd;
  }
  const m = s.match(/^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})$/);
  if (!m) return '';
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < 1900 || mo < 1 || mo > 12 || d < 1 || d > daysInMonth_(y, mo)) return '';
  return y + '-' + pad2_(mo) + '-' + pad2_(d);
}

/** 'YYYY-MM-DD' の months ヶ月後の同じ日。その月に同じ日が無いときは翌月 1 日。 */
function addMonthsLegal_(ymd, months) {
  const p = String(ymd).split('-').map(Number);
  const idx = p[0] * 12 + (p[1] - 1) + months;
  const y = Math.floor(idx / 12);
  const m = idx - y * 12 + 1;
  if (p[2] <= daysInMonth_(y, m)) return y + '-' + pad2_(m) + '-' + pad2_(p[2]);
  const idx2 = idx + 1;
  const y2 = Math.floor(idx2 / 12);
  return y2 + '-' + pad2_(idx2 - y2 * 12 + 1) + '-01';
}

function addDaysYmd_(ymd, n) {
  const p = String(ymd).split('-').map(Number);
  const dt = new Date(Date.UTC(p[0], p[1] - 1, p[2] + n));
  return dt.getUTCFullYear() + '-' + pad2_(dt.getUTCMonth() + 1) + '-' + pad2_(dt.getUTCDate());
}

/** 'YYYY-MM-DD' を「2026年1月5日」の形にする。 */
function jpDate_(ymd) {
  return ymd.replace(/^(\d+)-0?(\d+)-0?(\d+)$/, '$1年$2月$3日');
}

/** n 回目（1 = 入社 6 ヶ月）の付与日数。 */
function paidLeaveGrantDays_(grantNo) {
  return STATUTORY_PAID_LEAVE_DAYS[Math.min(Math.max(grantNo, 1), STATUTORY_PAID_LEAVE_DAYS.length) - 1];
}

/** n 回目の付与時点の勤続期間（表示用）。 */
function paidLeaveServiceLabel_(grantNo) {
  return grantNo <= 1 ? '6ヶ月' : (grantNo - 1) + '年6ヶ月';
}

/** n 回目の付与日。 */
function paidLeaveGrantDate_(hireYmd, grantNo) {
  return addMonthsLegal_(hireYmd, PAID_LEAVE_FIRST_GRANT_MONTHS + 12 * (grantNo - 1));
}

/** 時効で消える日（この日からは使えない）。 */
function paidLeaveLapseDate_(grantYmd) {
  return addMonthsLegal_(grantYmd, PAID_LEAVE_VALID_MONTHS);
}

/** 有効期限（この日まで使える）。 */
function paidLeaveExpiresOn_(grantYmd) {
  return addDaysYmd_(paidLeaveLapseDate_(grantYmd), -1);
}

function paidLeaveKindFromCell_(value) {
  const s = String(value == null ? '' : value).trim();
  for (const k in PAID_LEAVE_GRANT_KIND_LABELS) {
    if (Object.prototype.hasOwnProperty.call(PAID_LEAVE_GRANT_KIND_LABELS, k)) {
      if (PAID_LEAVE_GRANT_KIND_LABELS[k] === s || k === s) return k;
    }
  }
  return '';
}

/** 有給付与履歴シートを読む（日付は 'YYYY-MM-DD'、区分は英語キー）。 */
function readPaidLeaveGrantRows_() {
  const sheet = getOrCreateSheet(SHEETS.PAID_LEAVE_GRANTS);
  const values = sheet.getDataRange().getValues();
  const headers = values[0];
  requireColumns_(SHEETS.PAID_LEAVE_GRANTS, PAID_LEAVE_GRANT_HEADERS, headers);
  const rows = [];
  for (let i = 1; i < values.length; i++) {
    const o = rowToObject_(headers, values[i]);
    const kind = paidLeaveKindFromCell_(o.kind);
    if (!o.staff_id || !kind) continue;
    rows.push({
      rowIndex: i + 1,
      id: String(o.id || ''),
      staffId: String(o.staff_id),
      kind: kind,
      date: toYmdString_(o.target_date),
      days: safeNumber_(o.days, 0),
      grantNo: safeNumber_(o.grant_no, 0),
      serviceLength: String(o.service_length || ''),
      expiresOn: toYmdString_(o.expires_on),
      balanceAfter: (o.balance_after === '' || o.balance_after == null) ? null : safeNumber_(o.balance_after, 0),
      recordedAt: toIsoString_(o.recorded_at),
      remarks: String(o.remarks || ''),
      raw: values[i],
    });
  }
  return { sheet: sheet, headers: headers, rows: rows };
}

/** 有給付与履歴シートに記録を追加する（entry は英語キーのオブジェクト）。writePaidLeave_ の中で使う。 */
function appendPaidLeaveGrantEntries_(ctx, entries, undo) {
  const ids = entries.map(function (e) { return e.id; });
  undo(function () { deleteTableRows_(ctx, function (r) { return ids.indexOf(r.id) !== -1; }); });
  appendRows_(ctx.sheet, entries.map(function (e) {
    return toTableRow_(ctx, Object.assign({}, e, { kind: PAID_LEAVE_GRANT_KIND_LABELS[e.kind], name: textCell_(e.name) }));
  }));
}

/**
 * 入社日から、今日（退職日が過ぎていれば退職日）までの付与を並べて、有給を数え直す。使った日（承認済みの有給。これからの予定も含む）は、
 * その日に使えるいちばん古い付与分から引く。入社日より前の有給（前に勤めていたときの分）は数えない。
 * 戻り値: { grants: まだ有効な付与 [{ grantNo, date, days, left: 残り }], expired: 時効になった付与（left は消えた日数）,
 *          used: 使った日数, uncovered: 使える付与がない日, balance: 残日数 }
 */
function recountPaidLeave_(hireYmd, leaveDates, todayYmd, retiredYmd) {
  const grants = [];
  for (let n = 1; hireYmd && n <= 100; n++) {
    const date = paidLeaveGrantDate_(hireYmd, n);
    if (date > todayYmd || (retiredYmd && date > retiredYmd)) break;
    grants.push({ grantNo: n, date: date, days: paidLeaveGrantDays_(n), left: paidLeaveGrantDays_(n) });
  }
  const used = leaveDates.filter(function (d) { return d >= hireYmd; }).sort();
  const uncovered = used.filter(function (d) {
    const grant = grants.find(function (g) { return g.left > 0 && g.date <= d && d < paidLeaveLapseDate_(g.date); });
    if (grant) grant.left--;
    return !grant;
  });
  const isExpired = function (g) { return paidLeaveLapseDate_(g.date) <= todayYmd; };
  const valid = grants.filter(function (g) { return !isExpired(g); });
  return {
    grants: valid,
    expired: grants.filter(isExpired),
    used: used.length,
    uncovered: uncovered,
    balance: valid.reduce(function (sum, g) { return sum + g.left; }, 0) - uncovered.length,
  };
}

/** 付与の記録（1 人分）から、付与の日付（付与回数ごと）と「開始」の日付を取り出す。 */
function paidLeaveRecord_(ledger) {
  const record = { grantDates: {}, startDate: '' };
  ledger.forEach(function (r) {
    if (r.kind === 'grant' && r.grantNo > 0) record.grantDates[r.grantNo] = r.date;
    if (r.kind === 'start' && r.date > record.startDate) record.startDate = r.date;
  });
  return record;
}

/** 付与の記録が、入社日から計算した付与日と合っているか（まだ自動で足していない、「開始」より後の付与は除く）。 */
function paidLeaveRecordMatches_(hireYmd, ledger, todayYmd, retiredYmd) {
  const record = paidLeaveRecord_(ledger);
  const isWrong = Object.keys(record.grantDates).some(function (n) {
    return record.grantDates[n] !== paidLeaveGrantDate_(hireYmd, Number(n));
  });
  return !isWrong && recountPaidLeave_(hireYmd, [], todayYmd, retiredYmd).grants.every(function (g) {
    return record.grantDates[g.grantNo] || g.date > record.startDate;
  });
}

/**
 * 入社日から数え直した結果が今の記録と違うときに、管理者に残日数を確かめてもらうための応答を返す。
 * 確かめ済み（leaveCheckedFor に見せた入社日、leaveCheckedBalance に見せた残日数が入っている）か、違いがなければ null。
 *  balance: 今の残日数（セルの値のまま。数として読めないときは、違いがあるとみなす）
 *  staff:   保存した後のスタッフの行（新しく登録する人は、まだ行がないので省略する）
 */
function paidLeaveCheck_(body, hireYmd, recount, ledger, balance, staff) {
  const recorded = paidLeaveRecord_(ledger).grantDates;
  const isSame = recount.balance === paidLeaveBalanceFromCell_(balance)
    && recount.grants.every(function (g) { return recorded[g.grantNo] === g.date; })
    && Object.keys(recorded).every(function (n) { return recorded[n] === paidLeaveGrantDate_(hireYmd, Number(n)); });
  const isChecked = body.leaveCheckedFor === hireYmd;
  // 確かめてもらっている間に、付与日を越えた・ほかの画面で退職日が入ったなどで、見せた残日数と変わったとき（送らない古い画面では確かめない）
  const isStale = isChecked && body.leaveCheckedBalance !== undefined && Number(body.leaveCheckedBalance) !== recount.balance;
  if (!isStale && (isSame || isChecked)) return null;

  const person = staff || { staff_id: 'new', name: body.name, hire_date: hireYmd, retire_date: body.retireDate };
  const today = todayYmd_();
  const retired = toYmdString_(person.retire_date);
  const adjusted = ledger.reduce(function (sum, r) { return r.kind === 'adjust' ? sum + r.days : sum; }, 0);
  const lines = recount.grants.map(function (g) {
    return '・付与: ' + jpDate_(g.date) + 'に ' + g.days + ' 日（' + jpDate_(paidLeaveExpiresOn_(g.date)) + 'まで）';
  });
  if (!lines.length) {
    lines.push(recount.expired.length ? '・付与: いま使えるものはありません' : '・付与: まだありません（最初の付与は' + jpDate_(paidLeaveGrantDate_(hireYmd, 1)) + '）');
  }
  if (retired && retired < today) lines.push('・退職日（' + jpDate_(retired) + '）より後の付与は、数えていません');
  lines.push('・このアプリに記録のある有給（予定も含む）: ' + recount.used + ' 日');
  lines.push('・残日数: ' + recount.balance + ' 日（いまの値は ' + paidLeaveBalanceLabel_(balance) + '）');
  if (recount.uncovered.length) {
    lines.push('・付与日より前か、残りがない日の有給: ' + recount.uncovered.map(jpDate_).join('、')
      + (retired ? '（入社日・退職日と、この日の有給が正しいか確かめてください）' : '（入社日が正しいか確かめてください）'));
  }
  if (adjusted) lines.push('・手で直した ' + (adjusted > 0 ? '+' : '') + adjusted + ' 日は、この残日数に入っていません');
  const inShift = shiftPaidLeaveToRegister_(person, today);
  if (inShift.length) {
    lines.push('・シフト表に「有給」とあり、まだ登録していない日: ' + inShift.map(jpDate_).join('、') + '（この日は保存した後に自動で引くので、ここでは引かないでください）');
  }
  const lastExpired = recount.expired[recount.expired.length - 1];
  if (lastExpired) {
    lines.push('・期限が ' + jpDate_(paidLeaveExpiresOn_(lastExpired.date)) + 'までの付与分は、時効になっています（このアプリの記録では、使わなかった ' + lastExpired.left
      + ' 日が消えています）。その付与分から使った日は、引かないでください（有給は、古い付与分から先に使ったものとして数えます）');
  }
  return {
    success: false,
    error: (isStale ? '確かめている間に、数え直した残日数が変わりました。もう一度確かめてください。\n' : '')
      + '入社日 ' + jpDate_(hireYmd) + ' から有給を数え直しました。\n' + lines.join('\n')
      + '\nこのアプリに記録のない有給（登録する前に取った分など）があれば、その日数を引いて「有給休暇残日数」を直してください。よければ、もう一度保存してください。',
    leaveCheck: { hireDate: hireYmd, balance: recount.balance },
  };
}

/**
 * 有給の記録を、今日の残日数（balance）から始め直す。前の記録は「取消」にして残し、「開始」と、
 * まだ有効な付与（残日数に含まれている分。時効と年 5 日の計算に使う）と、手で足した日数（「調整」）を書く。時効になった付与分も「付与」と「失効」を書く
 * （後からその期間の有給が変わったときに、残日数ではなく「失効」を直すため）。
 *  recount: recountPaidLeave_ の結果
 *  undo: ほかの書き込みとまとめて writePaidLeave_ の中で呼ぶときに渡す
 */
function startPaidLeave_(ctx, staff, hireYmd, recount, balance, todayYmd, undo) {
  if (!undo) {
    writePaidLeave_(function (undoAll) { startPaidLeave_(ctx, staff, hireYmd, recount, balance, todayYmd, undoAll); });
    return;
  }
  ctx.rows.filter(function (r) { return r.staffId === String(staff.staff_id); }).forEach(function (r) {
    updateRowWithUndo_(ctx, r, {
      kind: PAID_LEAVE_VOID_LABEL,
      remarks: '取り消した記録（もとは「' + PAID_LEAVE_GRANT_KIND_LABELS[r.kind] + '」）。' + todayYmd + ' に入社日 ' + hireYmd + ' から数え直したため。' + r.remarks,
    }, undo);
  });
  const recordedAt = new Date().toISOString();
  const entry = function (values) {
    return Object.assign({ id: generateId(), staff_id: staff.staff_id, name: staff.name || '', recorded_at: recordedAt }, values);
  };
  const grantEntry = function (g, note) {
    return entry({
      kind: 'grant', target_date: g.date, days: g.days, grant_no: g.grantNo,
      service_length: paidLeaveServiceLabel_(g.grantNo), expires_on: paidLeaveExpiresOn_(g.date),
      remarks: '入社 ' + hireYmd + ' から数えた付与。' + note,
    });
  };
  const entries = [];
  recount.expired.forEach(function (g) {
    entries.push(grantEntry(g, '時効になっているため、「開始」の残日数に含まれていない'));
    entries.push(entry({
      kind: 'lapse', target_date: paidLeaveLapseDate_(g.date), days: g.left > 0 ? -g.left : 0, grant_no: g.grantNo,
      service_length: paidLeaveServiceLabel_(g.grantNo), remarks: paidLeaveLapseRemark_(g.date, g.left),
    }));
  });
  recount.grants.forEach(function (g) { entries.push(grantEntry(g, '「開始」の残日数に含まれている')); });
  // 数え直した日数と違う分は、手で足した日数か、アプリに記録のない日に使った日数。多い分を記録しないと、付与の残りとみなされて、
  // 時効で一緒に消えてしまう。少ない分も記録する（打ち間違えて、同じ日に直したときに、足した日数とみなさないように）
  //（入社日が未登録の人は、付与分がいくつ入っているか分からないので、入社日を登録したときの数え直しに任せる）
  const difference = balance - recount.balance;
  if (hireYmd && difference) {
    entries.push(entry({
      kind: 'adjust', target_date: todayYmd, days: difference, balance_after: balance,
      remarks: '入社日から数えた残日数 ' + recount.balance + (difference > 0
        ? ' 日より多く入れた分（手で足した日数。時効では消えない）'
        : ' 日より少なく入れた分（このアプリに記録のない日に使った日数）'),
    }));
  }
  entries.push(entry({
    kind: 'start', target_date: todayYmd, days: 0, balance_after: balance,
    remarks: '今日の残日数 ' + balance + ' 日（今日までの付与分を含む）。明日からの付与は、入社日をもとに自動で足す',
  }));
  appendPaidLeaveGrantEntries_(ctx, entries, undo);
}

/**
 * 1 人分の付与・時効を、今日の時点まで計算する（シートには書かない）。
 *  staff:  スタッフマスターの 1 行（英語キー）
 *  ledger: このスタッフの付与履歴（readPaidLeaveGrantRows_ の rows）
 *  leaveDates: このスタッフの承認済みの有給の日
 * 戻り値: { entries: 追加する記録, balance: 処理後の残日数, startBalance: 処理前の残日数 }
 */
function planPaidLeaveGrantsForStaff_(staff, ledger, todayYmd, leaveDates) {
  const startBalance = paidLeaveBalanceFromCell_(staff.paid_leave_balance);
  const result = { entries: [], balance: startBalance, startBalance: startBalance };
  const hire = toYmdString_(staff.hire_date);
  const retired = toYmdString_(staff.retire_date);
  if (startBalance === null || !hire || hire > todayYmd || !paidLeaveRecordMatches_(hire, ledger, todayYmd, retired)) return result;

  // 「開始」の記録があれば、その日より後の付与だけを自動で足す
  const baseline = paidLeaveRecord_(ledger).startDate;

  // これまでの付与（付与回数ごと）と、時効の処理済みかどうか
  const grants = {};
  ledger.forEach(function (r) {
    if (r.kind === 'grant' && r.grantNo > 0 && !grants[r.grantNo]) {
      grants[r.grantNo] = { grantNo: r.grantNo, date: r.date, days: r.days, active: true, lapsed: false };
    }
  });
  ledger.forEach(function (r) {
    if (r.kind === 'lapse' && r.grantNo > 0 && grants[r.grantNo]) grants[r.grantNo].lapsed = true;
  });

  // 今日までに来た付与のうち、まだ足していないもの
  const events = [];
  for (let n = 1; n <= 100; n++) {
    const gd = paidLeaveGrantDate_(hire, n);
    if (gd > todayYmd || (retired && gd > retired)) break; // 最後の給与を確定するまで「在籍中」の人に、辞めた後の付与をしない
    if (grants[n] || gd <= baseline) continue; // 「開始」の日までの分は、そのときの残日数に含まれている
    grants[n] = { grantNo: n, date: gd, days: paidLeaveGrantDays_(n), active: false, lapsed: false };
    events.push({ type: 'grant', date: gd, grantNo: n });
  }
  // 今日までに時効の日が来た付与のうち、まだ処理していないもの
  Object.keys(grants).forEach(function (k) {
    const g = grants[k];
    if (g.lapsed || !g.date) return;
    const ld = paidLeaveLapseDate_(g.date);
    if (ld <= todayYmd) events.push({ type: 'lapse', date: ld, grantNo: g.grantNo });
  });
  // 日付順。同じ日は「時効 → 付与」の順（2 年前の付与分が消えてから新しい付与が入る）
  events.sort(function (a, b) {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    if (a.type !== b.type) return a.type === 'lapse' ? -1 : 1;
    return a.grantNo - b.grantNo;
  });

  const recordedAt = new Date().toISOString();
  let balance = startBalance;
  events.forEach(function (ev) {
    const g = grants[ev.grantNo];
    if (ev.type === 'grant') {
      balance += g.days;
      g.active = true;
      result.entries.push({
        id: generateId(),
        staff_id: String(staff.staff_id),
        name: staff.name || '',
        kind: 'grant',
        target_date: g.date,
        days: g.days,
        grant_no: g.grantNo,
        service_length: paidLeaveServiceLabel_(g.grantNo),
        expires_on: paidLeaveExpiresOn_(g.date),
        balance_after: balance,
        recorded_at: recordedAt,
        remarks: '法定の付与（入社 ' + hire + '）' + (g.date < todayYmd ? '。付与日の後にまとめて反映' : ''),
      });
      return;
    }
    // 時効: 古い付与分から先に使ったとみなし、この付与分の残りを消す
    const inBalance = Object.keys(grants).map(function (k) { return grants[k]; }).filter(function (o) { return o.active && !o.lapsed; });
    const remaining = Math.min(g.days, Math.max(0, paidLeaveLeftAtLapse_(g, ev.date, balance, inBalance, ledger, leaveDates)));
    balance -= remaining;
    g.lapsed = true;
    result.entries.push({
      id: generateId(),
      staff_id: String(staff.staff_id),
      name: staff.name || '',
      kind: 'lapse',
      target_date: ev.date,
      days: remaining > 0 ? -remaining : 0,
      grant_no: g.grantNo,
      service_length: paidLeaveServiceLabel_(g.grantNo),
      expires_on: '',
      balance_after: balance,
      recorded_at: recordedAt,
      remarks: paidLeaveLapseRemark_(g.date, remaining),
    });
  });
  result.balance = balance;
  return result;
}

/** 「失効」の備考。 */
function paidLeaveLapseRemark_(grantYmd, days) {
  return days > 0
    ? grantYmd + ' 付与分のうち、使わなかった ' + days + ' 日が時効により消滅'
    : grantYmd + ' 付与分は使い切り（消滅する日数なし）';
}

/**
 * 付与分 grant のうち、時効の日（lapseYmd）に残っていた日数（使いすぎなら 0 未満、ほかの分も残っていれば付与日数を超える）。
 * 残日数（balance）のうち、これより新しい付与分（と、この付与の後に管理者が足した分）を除いた部分。
 *  grants: 残日数に入っている付与
 */
function paidLeaveLeftAtLapse_(grant, lapseYmd, balance, grants, ledger, leaveDates) {
  // 管理者が手で直した日数。同じ日の分は差し引きする（打ち間違えて、すぐ直した分は、なかったことにする）
  const adjusted = {};
  ledger.forEach(function (r) { if (r.kind === 'adjust') adjusted[r.date] = (adjusted[r.date] || 0) + r.days; });
  const adjustedDays = function (isTarget) {
    return Object.keys(adjusted).reduce(function (sum, date) { return isTarget(date, adjusted[date]) ? sum + adjusted[date] : sum; }, 0);
  };
  // 付与日に足した分は、付与の後（自動の付与は、その日の最初の読み込みで済んでいる）
  const newer = grants.reduce(function (sum, g) { return g.grantNo > grant.grantNo ? sum + g.days : sum; }, 0)
    + adjustedDays(function (date, days) { return days > 0 && date >= grant.date; });
  // 時効の日から後の有給と、管理者が減らした分は、新しい付与分から使う（残日数からはすでに引いてあるので足し戻して数える）
  const later = leaveDates.filter(function (d) { return d >= lapseYmd; }).length
    - adjustedDays(function (date, days) { return days < 0 && date >= lapseYmd; });
  return balance + later - newer;
}

/**
 * 有給が 1 日変わったとき（change: 承認・登録は −1、承認済みの取り消しは +1）に、日数を直す「失効」。なければ null（残日数が変わる）。
 * 時効の処理が済んだ日より前の日（ymd）は、古い付与分から順に、消えた日数がこの 1 日で変わるものを探す。
 * 全部を計算し直さず、1 日分だけを直す（シートで直接直した残日数を、計算した値で上書きしないため）。
 * 戻り値: { row: 「失効」の行, grantDate: その付与日 }
 */
function paidLeaveLapseToCorrect_(ledger, leaveDates, balance, ymd, change) {
  const grants = ledger.filter(function (r) { return r.kind === 'grant'; });
  const lapses = ledger.filter(function (r) { return r.kind === 'lapse' && r.date > ymd; })
    .sort(function (a, b) { return a.grantNo - b.grantNo; });
  let restored = lapses.reduce(function (sum, r) { return sum - r.days; }, balance); // 時効で引く前の残日数
  for (let i = 0; i < lapses.length; i++) {
    const row = lapses[i];
    const lapsed = -row.days;
    const grant = grants.find(function (g) { return g.grantNo === row.grantNo; });
    const left = grant ? paidLeaveLeftAtLapse_(grant, row.date, restored, grants, ledger, leaveDates) : 0;
    restored -= lapsed;
    // 1 日も消えていない付与分は減らせず、全部が消えた付与分は増やせない。その境目では、ほかの分の残りや使いすぎが先に変わる
    if (grant && (change < 0
      ? lapsed >= 1 && (lapsed < grant.days || left <= grant.days)
      : lapsed + 1 <= grant.days && (lapsed > 0 || left >= 0))) {
      return { row: row, grantDate: grant.date };
    }
  }
  return null;
}

/**
 * 有給 1 日分の変更（change: 承認・登録は −1、承認済みの取り消しは +1）が、何を変えるかを決める（まだ書かない）。
 *  ctx: readPaidLeaveRows_ の結果（変更する前）。付与の記録は、最初の 1 回だけ読んで ctx.ledger に持つ
 *  staff: スタッフマスターの行（残日数が数として読めること）
 * 戻り値: { date, change: 変わる日数, before: 今の残日数, balance: 変更後の残日数, ledger, lapse: 直す「失効」（なければ null で、残日数を変える） }
 */
function planPaidLeaveDay_(ctx, staff, ymd, change) {
  const sid = String(staff.staff_id);
  const before = paidLeaveBalanceFromCell_(staff.paid_leave_balance);
  ctx.ledger = ctx.ledger || readPaidLeaveGrantRows_();
  const ledger = ctx.ledger.rows.filter(function (r) { return r.staffId === sid; });
  const leaves = ctx.rows.filter(function (r) { return r.staffId === sid && r.status === 'approved'; });

  // 入社日より前の有給（前に勤めていたときの分）は、数え直した残日数に入っていないので、取り消しても日数は変わらない
  //（数え直しの後に登録した分は、残日数から引いてあるので、取り消したら戻す）
  const recountedOn = paidLeaveRecord_(ledger).startDate;
  const isNotCounted = change > 0 && ymd < toYmdString_(staff.hire_date) && leaves.some(function (r) {
    return r.date === ymd && r.approvedDate && r.approvedDate <= recountedOn;
  });
  if (isNotCounted) return { date: ymd, change: 0, before: before, balance: before, ledger: ctx.ledger, lapse: null };

  const lapse = paidLeaveLapseToCorrect_(ledger, leaves.map(function (r) { return r.date; }), before, ymd, change);
  return { date: ymd, change: change, before: before, balance: lapse ? before : before + change, ledger: ctx.ledger, lapse: lapse };
}

/** planPaidLeaveDay_ の計画を、有給の記録（writeLeave(undo) で書く）とまとめて書く。member: readPaidLeaveStaff_ の結果。 */
function savePaidLeaveDay_(member, plan, writeLeave) {
  const row = plan.lapse && plan.lapse.row;
  const next = {};
  if (row) {
    const remarkOf = function (days) { return paidLeaveLapseRemark_(plan.lapse.grantDate, -days); };
    next.days = row.days - plan.change;
    // 前に直したときの経過は残す
    next.remarks = remarkOf(next.days) + row.remarks.replace(remarkOf(row.days), '')
      + '（' + plan.date + ' の有給を' + (plan.change < 0 ? '後から承認した' : '取り消した') + 'ため、' + todayYmd_() + ' に ' + (-row.days) + ' 日から直した）';
  }
  writePaidLeaveBalance_('有給の記録', member, member, plan.balance, function (undo) {
    writeLeave(undo);
    if (row) updateRowWithUndo_(plan.ledger, row, next, undo);
  });
  if (row) Object.assign(row, next); // 続けてほかの日を直すときのため
}

/**
 * 全スタッフ（退職者を除く）の付与・時効を今日の時点まで反映する。
 * 呼ぶ側でロックを取ること（ensurePaidLeaveGrantsCurrent_ / menuProcessPaidLeaveGrants）。
 * 書けなかった人がいたら、ほかの人の分を書き終えてからエラーにする（次の読み込みで、もう一度行うように）。
 * 戻り値: { changes: [{ staffId, name, entries }] }
 */
function processPaidLeaveGrants_(todayYmd) {
  const today = todayYmd || todayYmd_();
  const ledgerCtx = readPaidLeaveGrantRows_();
  const leaves = readPaidLeaveRows_().rows.filter(function (r) { return r.status === 'approved'; });
  const changes = [];
  let error = null;
  readSheetRows_(SHEETS.STAFF_MASTER).forEach(function (s) {
    if (!s.staff_id || s.status === 'inactive') return;
    const sid = String(s.staff_id);
    const mine = ledgerCtx.rows.filter(function (r) { return r.staffId === sid; });
    const leaveDates = leaves.filter(function (r) { return r.staffId === sid; }).map(function (r) { return r.date; });
    if (!planPaidLeaveGrantsForStaff_(s, mine, today, leaveDates).entries.length) return;
    try {
      // ほかの人の分を書く間に残日数が変わっていても取りこぼさないよう、書く直前に読んだ値で計算する
      const member = readPaidLeaveStaff_(sid);
      const plan = planPaidLeaveGrantsForStaff_(member.staff, mine, today, leaveDates);
      if (!plan.entries.length) return;
      writePaidLeaveBalance_('有給の記録', member, member, plan.balance, function (undo) { appendPaidLeaveGrantEntries_(ledgerCtx, plan.entries, undo); });
      changes.push({ staffId: sid, name: s.name || '', entries: plan.entries });
    } catch (e) {
      error = e;
    }
  });
  if (error) throw error;
  return { changes: changes };
}

/**
 * 付与日・時効の日が来ていれば反映する（1 日 1 回だけ実際に処理する）。
 * 他のロックの中から呼ばないこと（同じロックを二重に取らないため）。
 * ほかの処理が実行中なら何もせず null を返す（次の読み込みで行う）。失敗したときは、戻り値の error に理由を入れる。
 */
function ensurePaidLeaveGrantsCurrent_(force) {
  const today = todayYmd_();
  const cacheKey = PAID_LEAVE_GRANT_CACHE_PREFIX + today;
  let cache = null;
  try {
    cache = CacheService.getScriptCache();
    if (!force && cache.get(cacheKey) === '1') return null;
  } catch (e) {
    cache = null;
  }
  const props = PropertiesService.getScriptProperties();
  const remember = function () {
    try { if (cache) cache.put(cacheKey, '1', 6 * 60 * 60); } catch (e) { /* ignore */ }
  };
  if (!force && props.getProperty(PAID_LEAVE_GRANT_DONE_PROP) === today) {
    remember();
    return null;
  }
  // 同時に 2 つの処理が付与して二重にならないよう、スクリプト全体のロックを取る。
  // さらに承認・申請（有給のロック）とも重ならないよう、有給のロックも取る。
  const scriptLock = LockService.getScriptLock();
  if (!scriptLock.tryLock(3000)) return null;
  try {
    const userLock = LockService.getUserLock();
    if (!userLock.tryLock(5000)) return null;
    try {
      if (!force && props.getProperty(PAID_LEAVE_GRANT_DONE_PROP) === today) {
        remember();
        return null;
      }
      const summary = processPaidLeaveGrants_(today);
      props.setProperty(PAID_LEAVE_GRANT_DONE_PROP, today);
      remember();
      return summary;
    } finally {
      releaseDataLock_(userLock);
    }
  } catch (e) {
    Logger.log('ensurePaidLeaveGrantsCurrent_ failed: ' + (e && e.message ? e.message : e));
    return { changes: [], error: String(e && e.message ? e.message : e) };
  } finally {
    try { scriptLock.releaseLock(); } catch (e) { /* ignore */ }
  }
}

/** 入社日・退職日・在籍状況の変更後に、今日の処理をやり直せるようにする。 */
function invalidatePaidLeaveGrantMarker_() {
  try { PropertiesService.getScriptProperties().deleteProperty(PAID_LEAVE_GRANT_DONE_PROP); } catch (e) { /* ignore */ }
  try { CacheService.getScriptCache().remove(PAID_LEAVE_GRANT_CACHE_PREFIX + todayYmd_()); } catch (e) { /* ignore */ }
}

/** 付与の記録が入社日と合っていないか、残日数が数として読めないため、数え直しが必要か（それまで自動の付与と時効は止まる）。 */
function paidLeaveNeedsRecount_(staff, ledgerRows) {
  if (paidLeaveBalanceFromCell_(staff.paid_leave_balance) === null) return true;
  const hire = toYmdString_(staff.hire_date);
  const mine = ledgerRows.filter(function (r) { return r.staffId === String(staff.staff_id); });
  return !!hire && !paidLeaveRecordMatches_(hire, mine, todayYmd_(), toYmdString_(staff.retire_date));
}

/** 在籍中で、有給の数え直しが必要な人。 */
function staffNeedingPaidLeaveRecount_() {
  const ledger = readPaidLeaveGrantRows_().rows;
  return readSheetRows_(SHEETS.STAFF_MASTER).filter(function (s) {
    return s.staff_id && s.status !== 'inactive' && paidLeaveNeedsRecount_(s, ledger);
  });
}

/** 次の付与（まだ来ていない最初の付与日と日数）。入社日が無いときと、退職日までに付与日が来ないときは null。 */
function nextPaidLeaveGrant_(staff, ledger, todayYmd) {
  const hire = toYmdString_(staff && staff.hire_date);
  if (!hire) return null;
  const retired = toYmdString_(staff.retire_date);
  const granted = {};
  (ledger || []).forEach(function (r) {
    if (r.kind === 'grant' && r.grantNo > 0) granted[r.grantNo] = true;
  });
  for (let n = 1; n <= 100; n++) {
    const gd = paidLeaveGrantDate_(hire, n);
    if (gd <= todayYmd || granted[n]) continue;
    if (retired && gd > retired) return null;
    return { date: gd, days: paidLeaveGrantDays_(n), serviceLength: paidLeaveServiceLabel_(n) };
  }
  return null;
}

/**
 * 年 5 日の取得義務の状況（10 日以上付与された方。付与日から 1 年の期間で数える）。
 * 承認済みの有給の日（これからの予定の日を含む）を数える。対象の期間が無ければ null。
 */
function paidLeaveObligation_(ledger, leaveRows, todayYmd) {
  let target = null;
  (ledger || []).forEach(function (r) {
    if (r.kind !== 'grant' || r.days < 10 || !r.date || r.date > todayYmd) return;
    const end = addDaysYmd_(addMonthsLegal_(r.date, 12), -1);
    if (todayYmd > end) return;
    if (!target || r.date > target.start) target = { start: r.date, end: end };
  });
  if (!target) return null;
  const taken = (leaveRows || []).filter(function (r) {
    return r.status === 'approved' && r.date >= target.start && r.date <= target.end;
  }).length;
  return { periodStart: target.start, periodEnd: target.end, taken: taken, required: PAID_LEAVE_OBLIGATION_DAYS };
}

// スタッフ向けの「年 5 日の有給を取りましょう」のお知らせを出し始める時期（期限の何か月前から）
const PAID_LEAVE_NOTICE_MONTHS_BEFORE = 6;
const PAID_LEAVE_NOTICE_CACHE_SECONDS = 10 * 60;

/**
 * スタッフ向けの「年 5 日の有給を取りましょう」のお知らせ。
 * 年 10 日以上付与された期間で、承認済みの有給（これからの予定の日を含む）がまだ 5 日に届かず、
 * 期限（付与日から 1 年）の 6 か月前の日を過ぎていれば { deadline, remaining, required } を返す。
 * それ以外は null。スタッフには有給の残日数などは見せないため、期限と「あと何日」だけを返す。
 */
function paidLeaveStaffNotice_(ledger, leaveRows, todayYmd) {
  const ob = paidLeaveObligation_(ledger, leaveRows, todayYmd);
  if (!ob || ob.taken >= ob.required) return null;
  const showFrom = addMonthsLegal_(ob.periodEnd, -PAID_LEAVE_NOTICE_MONTHS_BEFORE);
  if (todayYmd < showFrom) return null;
  return { deadline: ob.periodEnd, remaining: ob.required - ob.taken, required: ob.required };
}

/**
 * 指定スタッフのお知らせ（paidLeaveStaffNotice_）を返す。打刻画面を開くたびに呼ばれるため、
 * スタッフ・日ごとに 10 分間キャッシュする（有給の承認などは最大 10 分遅れて反映される）。
 */
function getPaidLeaveStaffNotice_(staffId) {
  const today = todayYmd_();
  const key = 'plnotice:v1:' + staffId + ':' + today;
  let cache = null;
  try {
    cache = CacheService.getScriptCache();
    const hit = cache.get(key);
    if (hit) return JSON.parse(hit).notice;
  } catch (e) {
    cache = null;
  }
  let notice = null;
  try {
    const ledger = readPaidLeaveGrantRows_().rows.filter(function (r) { return r.staffId === staffId; });
    const leave = readPaidLeaveRows_().rows.filter(function (r) { return r.staffId === staffId; });
    notice = paidLeaveStaffNotice_(ledger, leave, today);
  } catch (e) {
    Logger.log('getPaidLeaveStaffNotice_ failed: ' + (e && e.message ? e.message : e));
    return null;
  }
  try { if (cache) cache.put(key, JSON.stringify({ notice: notice }), PAID_LEAVE_NOTICE_CACHE_SECONDS); } catch (e) { /* ignore */ }
  return notice;
}

/** 指定スタッフ・日付の希望休（承認待ち・承認済み）を削除する。削除した件数を返す。 */
function removeShiftRequestOffDays_(staffId, ymd) {
  const sheet = getOrCreateSheet(SHEETS.SHIFT_REQUESTS);
  ensureShiftRequestsRowBased_(sheet);
  const data = sheet.getDataRange().getValues();
  const headers = data && data[0] ? data[0] : [];
  const sIdx = findHeaderIndex_(headers, 'staff_id');
  const dIdx = findHeaderIndex_(headers, 'date');
  const stIdx = findHeaderIndex_(headers, 'status');
  if (sIdx === -1 || dIdx === -1) return 0;
  const rowsToDelete = [];
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][sIdx]) !== staffId) continue;
    if (toYmdString_(data[i][dIdx]) !== ymd) continue;
    const raw = stIdx === -1 ? '' : data[i][stIdx];
    const status = REVERSE_ENUM_LABEL_MAP[raw] || raw || 'pending';
    if (isDeclined_(status)) continue; // 却下・取消の記録は残す
    rowsToDelete.push(i + 1);
  }
  rowsToDelete.sort(function (a, b) { return b - a; }).forEach(function (r) { sheet.deleteRow(r); });
  return rowsToDelete.length;
}

/**
 * 管理者が有給を登録する（承認済みとして記録）。過去の日・希望休の提出期限を過ぎた月にも使える。
 * body: { staffId, leaveDate: 'YYYY-MM-DD', remarks? }
 *  - 同じ日にすでに承認済みの有給があればエラー
 *  - 同じ日に承認待ちの有給があれば、それを承認済みにする
 *  - 同じ日の希望休（承認待ち・承認済み）は取り消す（同じ日が希望休と有給の両方にならないように）
 *  - 残日数から 1 日引く（時効の処理が済んだ日より前の日は、「失効」の日数を 1 日減らす。planPaidLeaveDay_）。
 *    残日数（ほかの承認待ちを除く）が 1 日未満ならエラー
 */
function handleRegisterPaidLeaveByAdmin(body) {
  const staffId = body && body.staffId ? String(body.staffId) : '';
  const rawDate = body && body.leaveDate ? String(body.leaveDate).trim() : '';
  const leaveDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? toYmdString_(rawDate) : '';
  const note = body && body.remarks ? String(body.remarks).trim().slice(0, 200) : '';
  if (!staffId || !rawDate) {
    return { success: false, error: 'スタッフと日付を指定してください' };
  }
  if (!leaveDate) {
    return { success: false, error: '日付の形式が正しくありません' };
  }

  // 付与日が来ていれば先に反映してから残日数を確認する（ロックの外で行う）
  ensurePaidLeaveGrantsCurrent_();

  return withDataLock_(function () {
    const member = readPaidLeaveStaff_(staffId);
    if (!member) {
      return { success: false, error: 'スタッフが見つかりません' };
    }

    const ctx = readPaidLeaveRows_();
    const mine = ctx.rows.filter(function (r) { return r.staffId === staffId; });
    if (mine.some(function (r) { return r.date === leaveDate && r.status === 'approved'; })) {
      return { success: false, error: 'この日はすでに有給（承認済み）として登録されています' };
    }
    const problem = paidLeaveBalanceError_(member.staff) || paidLeaveDayProblem_(member.staff, leaveDate);
    if (problem) return { success: false, error: problem };
    const plan = planPaidLeaveDay_(ctx, member.staff, leaveDate, -1);
    const pendingSame = mine.filter(function (r) { return r.date === leaveDate && r.status === 'pending'; })[0] || null;
    const pendingOther = mine.filter(function (r) { return r.status === 'pending' && r !== pendingSame; }).length;
    if (plan.balance - pendingOther < 0) {
      return {
        success: false,
        error: '有給の残り日数が足りません（残り ' + plan.before + ' 日'
          + (pendingOther ? '・ほかの承認待ち ' + pendingOther + ' 日' : '') + '）',
      };
    }

    const nowIso = new Date().toISOString();
    const remark = '管理者が登録' + (note ? '：' + note : '');
    let requestId = pendingSame && pendingSame.id;
    savePaidLeaveDay_(member, plan, function (undo) {
      if (pendingSame) {
        updateRowWithUndo_(ctx, pendingSame, { status: 'approved', approved_date: nowIso, remarks: remark }, undo);
        return;
      }
      requestId = appendPaidLeaveRow_(ctx, member.staff, leaveDate, nowIso, {
        status: 'approved',
        approvedDate: nowIso,
        remarks: remark,
      }, undo);
    });
    markAttendanceLogDirty_(staffId, leaveDate.slice(0, 7));

    let removedOffDays = 0;
    try {
      removedOffDays = removeShiftRequestOffDays_(staffId, leaveDate);
    } catch (e) {
      Logger.log('handleRegisterPaidLeaveByAdmin: remove off day failed: ' + (e && e.message ? e.message : e));
    }

    return {
      success: true,
      data: {
        requestId: requestId,
        balance: plan.balance,
        convertedPending: !!pendingSame,
        removedOffDays: removedOffDays,
      },
    };
  });
}

/**
 * 管理者の「有給休暇」画面用のまとめ。在籍中のスタッフごとに
 * 残日数・承認待ち・次の付与・年 5 日の取得状況・付与履歴（新しい順に最大 30 件）を返す。
 */
function handleGetPaidLeaveOverview() {
  ensurePaidLeaveGrantsCurrent_();
  // シフト表の「有給」を反映してから集計する（管理者が開いたときは毎回）
  ensureShiftPaidLeaveSynced_(true);
  const today = todayYmd_();
  const staffList = sheetToObjects(getOrCreateSheet(SHEETS.STAFF_MASTER))
    .filter(function (s) { return s.staff_id && s.status !== 'inactive'; });
  const ledger = readPaidLeaveGrantRows_().rows;
  const leave = readPaidLeaveRows_().rows;
  let mismatch = { missing: {}, extra: {} };
  try {
    mismatch = shiftPaidLeaveMismatch_(staffList, leave, today);
  } catch (e) {
    Logger.log('handleGetPaidLeaveOverview: shift check failed: ' + (e && e.message ? e.message : e));
  }
  const data = staffList.map(function (s) {
    const sid = String(s.staff_id);
    const mine = ledger.filter(function (r) { return r.staffId === sid; });
    const myLeave = leave.filter(function (r) { return r.staffId === sid; });
    const balance = paidLeaveBalanceFromCell_(s.paid_leave_balance); // 数として読めなければ null
    const pending = myLeave.filter(function (r) { return r.status === 'pending'; }).length;
    const history = mine.slice().sort(function (a, b) {
      if (a.date !== b.date) return a.date < b.date ? 1 : -1;
      return b.rowIndex - a.rowIndex;
    }).slice(0, 30).map(function (r) {
      return {
        kind: r.kind,
        date: r.date,
        days: r.days,
        grantNo: r.grantNo || undefined,
        serviceLength: r.serviceLength || undefined,
        expiresOn: r.expiresOn || undefined,
        balanceAfter: r.balanceAfter,
        remarks: r.remarks || undefined,
      };
    });
    return {
      staffId: sid,
      name: s.name || '',
      hireDate: toYmdString_(s.hire_date),
      balance: balance,
      balanceText: paidLeaveBalanceLabel_(s.paid_leave_balance),
      pending: pending,
      available: (balance || 0) - pending,
      nextGrant: nextPaidLeaveGrant_(s, mine, today),
      needsRecount: paidLeaveNeedsRecount_(s, mine),
      obligation: paidLeaveObligation_(mine, myLeave, today),
      ledger: history,
      shiftPaidLeaveUnregistered: mismatch.missing[sid] || [],
      paidLeaveNotInShift: mismatch.extra[sid] || [],
    };
  });
  return { success: true, data: data };
}

/**
 * シフト表（前月〜3 か月先）と有給の登録が食い違う日を、スタッフ別に返す（{ staffId: ['YYYY-MM-DD', ...] }）。
 *   missing  シフト表は「有給」なのに、有給の登録（承認済み・承認待ち）が無い日。「有給」は自動で登録されるので、
 *            ここに残るのは登録できなかった日（取り消し・却下済み、残日数不足など）
 *   extra    シフト表から登録した有給なのに、シフト表が「有給」ではない日（セルを空にしたときと、
 *            アプリの読めない書き方に変えたとき。自動では取り消さない）
 * 仮（(仮)）のシフトと、見出しの名前がスタッフ情報の氏名と一致しない列は対象外。
 */
function shiftPaidLeaveMismatch_(staffList, leaveRows, todayYmd) {
  const win = collectShiftWindow_(staffIdsByName_(staffList), todayYmd);
  const registered = {};
  const out = { missing: {}, extra: {} };
  const add = function (group, staffId, date) { (group[staffId] = group[staffId] || []).push(date); };
  leaveRows.forEach(function (r) {
    if (r.status !== 'approved' && r.status !== 'pending') return;
    const key = r.staffId + '|' + r.date;
    registered[key] = true;
    const sh = win.byKey[key];
    if (r.status === 'approved' && r.remarks.indexOf(SHIFT_PAID_LEAVE_MARK) === 0
        && win.months[r.date.slice(0, 7)] && !(sh && (sh.isPaidLeave || sh.isTentative))) {
      add(out.extra, r.staffId, r.date);
    }
  });
  Object.keys(win.byKey).forEach(function (key) {
    const sh = win.byKey[key];
    if (sh.isPaidLeave && !sh.isTentative && !registered[key]) add(out.missing, sh.staffId, sh.date);
  });
  [out.missing, out.extra].forEach(function (group) {
    Object.keys(group).forEach(function (staffId) { group[staffId].sort(); });
  });
  return out;
}

// ============================================================
// シフト表の「有給」から有給を自動で登録する
//
//   - シフト表（前月〜3 か月先）で「有給」と書かれた日に、有給の記録が無ければ
//     承認済みの有給として登録し、残日数を 1 日減らす（同じ日の希望休は取り消す。手動の登録と同じ）。
//     その日に承認待ちの申請があれば、それを承認済みにする。
//   - 次の日は登録しない（「有給休暇」画面の「登録できていない日」に出る）:
//       管理者が却下・取り消した日（管理者の判断を優先）、残日数が足りない日、仮（(仮)）の日、
//       在籍していない日、出勤の記録がある日、給与を確定した月の日
//   - シフト表から登録した有給は、そのセルが「有給」以外（休・時間など）に変わったら自動で取り消し、
//     残日数を 1 日戻す。セルが空・列が無い（見出しが氏名と一致しない）・アプリの読めない書き方（「午前有給」など）の
//     場合は取り消さず、「有給休暇」画面で知らせる。シートが無い月は何もしない。
//     管理者・スタッフが登録・申請した有給は、シフト表の内容で取り消さない。
//   - 処理は 10 分ごとのトリガー、管理者の「有給休暇」画面を開いたとき、残日数の読み込み（10 分に 1 回まで）。
// ============================================================

const SHIFT_PAID_LEAVE_MARK = 'シフト表から登録';
const SHIFT_PAID_LEAVE_CANCEL_MARK = 'シフト表で有給ではなくなったため自動で取り消し';
const SHIFT_PAID_LEAVE_SYNC_CACHE_KEY = 'shiftplsync:v1';
const SHIFT_PAID_LEAVE_SYNC_SECONDS = 10 * 60;

/** ymd（'YYYY-MM-DD'）が、baseYmd の前月〜3 か月先（シフト表を読む範囲）の月に入っているか。 */
function isInShiftSyncWindow_(ymd, baseYmd) {
  const a = String(ymd).split('-').map(Number);
  const b = String(baseYmd).split('-').map(Number);
  if (a.length < 2 || b.length < 2 || isNaN(a[0]) || isNaN(a[1]) || isNaN(b[0]) || isNaN(b[1])) return true;
  const diff = (a[0] * 12 + a[1]) - (b[0] * 12 + b[1]);
  return diff >= -1 && diff <= 3;
}

/** シフト表（前月〜3 か月先）を読み、{ byKey: { 'staffId|date': shift }, months: { 'YYYY-MM': true } } を返す。 */
function collectShiftWindow_(nameToId, todayYmd) {
  const p = String(todayYmd).split('-').map(Number);
  const byKey = {};
  const months = {};
  for (let k = -1; k <= 3; k++) {
    const idx = p[0] * 12 + (p[1] - 1) + k;
    const y = Math.floor(idx / 12);
    const m = idx - y * 12 + 1;
    const res = readShiftSheet_(y, m, nameToId);
    if (!res.exists) continue;
    months[y + '-' + pad2_(m)] = true;
    res.shifts.forEach(function (sh) {
      if (sh.staffId && sh.date) byKey[sh.staffId + '|' + sh.date] = sh;
    });
  }
  return { byKey: byKey, months: months };
}

/** シフト表の「有給」の日を、自動では登録しない理由（残日数が足りないことのほか）。なければ空文字。records: その日の有給の記録。 */
function shiftPaidLeaveSkipReason_(staff, ymd, records) {
  // 管理者が却下・取り消した日は、管理者の判断を優先する（シフト表が変わって自動で取り消した日は、また登録する）
  const isPending = records.some(function (r) { return r.status === 'pending'; });
  if (!isPending && records.some(function (r) { return isDeclined_(r.status) && r.remarks.indexOf(SHIFT_PAID_LEAVE_CANCEL_MARK) !== 0; })) return 'rejected';
  return paidLeaveDayProblem_(staff, ymd);
}

/** シフト表に「有給」とあり、まだ登録していない日（スタッフ情報を保存した後に、自動で登録する日）。 */
function shiftPaidLeaveToRegister_(staff, todayYmd) {
  if (staff.status === 'inactive') return [];
  const sid = String(staff.staff_id);
  const nameToId = {};
  nameToId[nameKey_(staff.name)] = sid;
  const byKey = collectShiftWindow_(nameToId, todayYmd).byKey;
  const mine = readPaidLeaveRows_().rows.filter(function (r) { return r.staffId === sid; });
  return Object.keys(byKey).map(function (key) { return byKey[key]; }).filter(function (sh) {
    const records = mine.filter(function (r) { return r.date === sh.date; });
    return sh.isPaidLeave && !sh.isTentative
      && !records.some(function (r) { return r.status === 'approved'; })
      && !shiftPaidLeaveSkipReason_(staff, sh.date, records);
  }).map(function (sh) { return sh.date; }).sort();
}

/**
 * シフト表の「有給」を有給の記録に反映する（登録・取り消し）。呼ぶ側でロックを取ること。
 * 1 日分ずつ書く。登録できない日は skipped に入れて、次の日へ進む。書き込みに失敗したときは、その人の残りの日を、次に反映するときに行う。
 * 戻り値: { registered: [], cancelled: [], skipped: [], repaired: [] }（各要素 { staffId, name, date, reason? }）
 */
function syncShiftPaidLeave_(todayYmd) {
  const today = todayYmd || todayYmd_();
  const staffById = {};
  const nameToId = {};
  readSheetRows_(SHEETS.STAFF_MASTER).forEach(function (s) {
    if (!s.staff_id || s.status === 'inactive') return;
    const sid = String(s.staff_id);
    staffById[sid] = { row: s, name: String(s.name || '') };
    if (s.name) nameToId[nameKey_(s.name)] = sid;
  });

  const win = collectShiftWindow_(nameToId, today);
  const ctx = readPaidLeaveRows_();
  const result = { registered: [], cancelled: [], skipped: [], repaired: [] };
  const nowIso = new Date().toISOString();
  // check() が書けない理由を返すか、失敗したら skipped へ。書けたら done へ。戻り値: 書けたら true、理由があれば false、失敗したら null
  const record = function (item, done, check, write) {
    let reason;
    let isWriting = false;
    let isFailed = false;
    try {
      reason = check();
      if (!reason) {
        isWriting = true;
        write();
      }
    } catch (e) {
      Logger.log('syncShiftPaidLeave_: ' + item.staffId + ' ' + item.date + ' failed: ' + (e && e.message ? e.message : e));
      reason = String(e && e.message ? e.message : e);
      // 読んである記録が、シートと違うかもしれない。この人の残りの日は、次に反映するときに読み直してから行う
      if (isWriting) delete staffById[item.staffId];
      isFailed = true;
    }
    if (reason) result.skipped.push(Object.assign({ reason: reason }, item));
    else done.push(item);
    return isFailed ? null : !reason;
  };

  // 0) 年を取り違えて登録した有給を直す（シフト表の日付セルの年がシートの年と違っていた不具合の後始末）。
  //    シフト表から登録した有給は、登録した日の前月〜3 か月先の日のはず。そこから外れていて、
  //    年を 1 つずらすと範囲に入り、その日がシフト表で「有給」なら、日付の年だけを直す
  //    （残日数はすでに 1 日引いてあるので変えない）。同じ日の希望休は取り消す。
  ctx.rows.forEach(function (r) {
    const st = staffById[r.staffId];
    if (!st || r.status !== 'approved' || r.remarks.indexOf(SHIFT_PAID_LEAVE_MARK) !== 0) return;
    if (!r.date || !r.approvedDate || isInShiftSyncWindow_(r.date, r.approvedDate)) return;
    [1, -1].some(function (dy) {
      const fixed = String(Number(r.date.slice(0, 4)) + dy) + r.date.slice(4);
      if (!isInShiftSyncWindow_(fixed, r.approvedDate)) return false;
      const sh = win.byKey[r.staffId + '|' + fixed];
      if (!sh || !sh.isPaidLeave || sh.isTentative) return false;
      const taken = ctx.rows.some(function (x) {
        return x !== r && x.staffId === r.staffId && x.date === fixed && x.status === 'approved';
      });
      if (taken) return false;
      const note = SHIFT_PAID_LEAVE_MARK + '（日付の年を修正: ' + r.date + ' → ' + fixed + '）';
      if (!record({ staffId: r.staffId, name: st.name, from: r.date, date: fixed }, result.repaired, function () { return ''; }, function () {
        writePaidLeave_(function (undo) { updateRowWithUndo_(ctx, r, { leave_date: fixed, remarks: note }, undo); });
      })) return true;
      try {
        removeShiftRequestOffDays_(r.staffId, fixed);
      } catch (e) {
        Logger.log('syncShiftPaidLeave_: remove off day failed: ' + (e && e.message ? e.message : e));
      }
      r.date = fixed;
      r.remarks = note;
      return true;
    });
  });

  const recordsByKey = {};
  const pendingCount = {};
  const heldCount = {}; // 確かめに失敗した日の分。後の日が先に使うと、確かめられるようになったときに登録できない
  ctx.rows.forEach(function (r) {
    const key = r.staffId + '|' + r.date;
    (recordsByKey[key] = recordsByKey[key] || []).push(r);
    if (r.status === 'pending') pendingCount[r.staffId] = (pendingCount[r.staffId] || 0) + 1;
  });

  // 1) シフト表から登録した有給のうち、シフト表で「有給」ではなくなった日を取り消す
  ctx.rows.forEach(function (r) {
    if (r.status !== 'approved' || r.remarks.indexOf(SHIFT_PAID_LEAVE_MARK) !== 0) return;
    const st = staffById[r.staffId];
    if (!st || !win.months[r.date.slice(0, 7)]) return;
    const sh = win.byKey[r.staffId + '|' + r.date];
    // 読めない書き方（parseError）は、有給をやめたのかどうか分からないので、取り消さない
    if (!sh || sh.parseError || sh.isPaidLeave || sh.isTentative) return;
    let member;
    if (!record({ staffId: r.staffId, name: st.name, date: r.date }, result.cancelled, function () {
      const locked = payrollLockError_(r.staffId, r.date.slice(0, 7));
      if (locked) return locked;
      member = readPaidLeaveStaff_(r.staffId);
      return paidLeaveBalanceError_(member.staff);
    }, function () {
      savePaidLeaveDay_(member, planPaidLeaveDay_(ctx, member.staff, r.date, 1), function (undo) {
        updateRowWithUndo_(ctx, r, {
          status: 'rejected',
          approved_date: '',
          remarks: SHIFT_PAID_LEAVE_CANCEL_MARK + '（' + String(sh.rawCell || '') + '）',
        }, undo);
      });
    })) return;
    r.status = 'rejected';
  });

  // 2) シフト表で「有給」の日を登録する（日付順）
  Object.keys(win.byKey).sort(function (a, b) {
    const da = a.split('|')[1];
    const db = b.split('|')[1];
    return da === db ? (a < b ? -1 : 1) : (da < db ? -1 : 1);
  }).forEach(function (key) {
    const sh = win.byKey[key];
    if (!sh.isPaidLeave || sh.isTentative) return;
    const st = staffById[sh.staffId];
    if (!st) return;
    const recs = recordsByKey[key] || [];
    if (recs.some(function (r) { return r.status === 'approved'; })) return;
    const pendingSame = recs.filter(function (r) { return r.status === 'pending'; })[0] || null;
    let member;
    let plan;
    const isDone = record({ staffId: sh.staffId, name: st.name, date: sh.date }, result.registered, function () {
      const skipReason = shiftPaidLeaveSkipReason_(st.row, sh.date, recs);
      if (skipReason) return skipReason;
      member = st.member || readPaidLeaveStaff_(sh.staffId);
      st.member = member; // 登録できない日が続いても、読むのは 1 人 1 回
      const balanceError = paidLeaveBalanceError_(member.staff);
      if (balanceError) return balanceError;
      plan = planPaidLeaveDay_(ctx, member.staff, sh.date, -1);
      // 承認待ちの申請の分は残しておく（この日に申請があれば、その分を使う）
      const kept = (pendingCount[sh.staffId] || 0) + (pendingSame ? -1 : heldCount[sh.staffId] || 0);
      return plan.balance - kept < 0 ? 'balance' : '';
    }, function () {
      st.member = null; // 書いた後は読み直す
      savePaidLeaveDay_(member, plan, function (undo) {
        if (pendingSame) {
          updateRowWithUndo_(ctx, pendingSame, {
            status: 'approved', approved_date: nowIso, remarks: SHIFT_PAID_LEAVE_MARK + '（承認待ちの申請を承認）',
          }, undo);
          return;
        }
        appendPaidLeaveRow_(ctx, member.staff, sh.date, nowIso, {
          status: 'approved',
          approvedDate: nowIso,
          remarks: SHIFT_PAID_LEAVE_MARK,
        }, undo);
      });
    });
    if (isDone === null && !pendingSame) heldCount[sh.staffId] = (heldCount[sh.staffId] || 0) + 1;
    if (!isDone) return;
    if (pendingSame) {
      pendingSame.status = 'approved';
      pendingCount[sh.staffId] -= 1;
    } else {
      ctx.rows.push({ staffId: sh.staffId, date: sh.date, status: 'approved' });
    }
    try {
      removeShiftRequestOffDays_(sh.staffId, sh.date);
    } catch (e) {
      Logger.log('syncShiftPaidLeave_: remove off day failed: ' + (e && e.message ? e.message : e));
    }
  });
  return result;
}

/**
 * シフト表の「有給」を反映する（force でなければ 10 分に 1 回まで）。
 * 他のロックの中から呼ばないこと。ほかの処理が実行中なら何もせず null を返す（次の機会に行う）。
 * 失敗したときも、画面の処理を止めないようエラーにはせず、戻り値の error に理由を入れる。
 */
function ensureShiftPaidLeaveSynced_(force) {
  const res = runShiftPaidLeaveSync_(force);
  // 出勤簿の備考に「有給」が載るので、変わった月を作り直す（ロックを放してから記録する）
  if (res) {
    res.registered.concat(res.cancelled, res.repaired).forEach(function (x) {
      markAttendanceLogDirty_(x.staffId, x.date.slice(0, 7));
    });
  }
  return res;
}

function runShiftPaidLeaveSync_(force) {
  let cache = null;
  try {
    cache = CacheService.getScriptCache();
    if (!force && cache.get(SHIFT_PAID_LEAVE_SYNC_CACHE_KEY) === '1') return null;
  } catch (e) {
    cache = null;
  }
  const scriptLock = LockService.getScriptLock();
  if (!scriptLock.tryLock(3000)) return null;
  try {
    const userLock = LockService.getUserLock();
    if (!userLock.tryLock(5000)) return null;
    try {
      const res = syncShiftPaidLeave_(todayYmd_());
      try { if (cache) cache.put(SHIFT_PAID_LEAVE_SYNC_CACHE_KEY, '1', SHIFT_PAID_LEAVE_SYNC_SECONDS); } catch (e) { /* ignore */ }
      return res;
    } finally {
      releaseDataLock_(userLock);
    }
  } catch (e) {
    Logger.log('ensureShiftPaidLeaveSynced_ failed: ' + (e && e.message ? e.message : e));
    // 失敗したときも、アプリを開くたびに試して遅くならないよう、次は 10 分後に試す
    try { if (cache && !force) cache.put(SHIFT_PAID_LEAVE_SYNC_CACHE_KEY, '1', SHIFT_PAID_LEAVE_SYNC_SECONDS); } catch (e2) { /* ignore */ }
    return { registered: [], cancelled: [], skipped: [], repaired: [], error: String(e && e.message ? e.message : e) };
  } finally {
    try { scriptLock.releaseLock(); } catch (e) { /* ignore */ }
  }
}

/**
 * 有給の自動処理（法定の付与・時効、シフト表の「有給」の反映）を、アプリを開いたときにも行う。
 * 10 分ごとのトリガーが動いていない場合でも、管理者のホーム（1 分ごとに取り直す）や
 * スタッフの打刻画面を開いたときに反映されるようにするため。
 * 付与は 1 日 1 回、シフト表は 10 分に 1 回までしか実際には処理しないので、
 * 通常はキャッシュを確認するだけで終わる。失敗しても画面の処理は止めない。
 */
function runPaidLeaveAutoJobs_() {
  try {
    ensurePaidLeaveGrantsCurrent_();
  } catch (e) {
    Logger.log('runPaidLeaveAutoJobs_: grants failed: ' + (e && e.message ? e.message : e));
  }
  try {
    ensureShiftPaidLeaveSynced_(false);
  } catch (e) {
    Logger.log('runPaidLeaveAutoJobs_: shift paid leave sync failed: ' + (e && e.message ? e.message : e));
  }
}

/** メニュー: シフト表の「有給」を今すぐ有給に反映し、結果を表示する。 */
function menuSyncShiftPaidLeave() {
  const ui = SpreadsheetApp.getUi();
  try {
    ensurePaidLeaveGrantsCurrent_();
    const res = ensureShiftPaidLeaveSynced_(true);
    if (!res) {
      ui.alert('シフト表の有給', 'ほかの処理が実行中のため、今は反映できませんでした。少し待ってからもう一度お試しください。', ui.ButtonSet.OK);
      return;
    }
    if (res.error) throw new Error(res.error);
    const reasonLabel = { rejected: '取り消し・却下済みのため', balance: '残日数が足りないため' };
    const lines = []
      .concat(res.registered.map(function (x) { return '登録: ' + x.name + ' ' + x.date; }))
      .concat(res.cancelled.map(function (x) { return '取り消し: ' + x.name + ' ' + x.date; }))
      .concat((res.repaired || []).map(function (x) { return '日付の年を修正: ' + x.name + ' ' + x.from + ' → ' + x.date; }))
      .concat(res.skipped.map(function (x) { return '反映しなかった: ' + x.name + ' ' + x.date + '（' + (reasonLabel[x.reason] || x.reason) + '）'; }));
    ui.alert('シフト表の有給', lines.length ? lines.join('\n') : '新しく反映する有給はありませんでした。', ui.ButtonSet.OK);
  } catch (e) {
    ui.alert('反映に失敗しました', String(e && e.message ? e.message : e), ui.ButtonSet.OK);
  }
}

/**
 * メニュー: 有給の付与・時効を今すぐ反映し、結果を表示する（動作確認用。通常は自動で行われる）。
 */
function menuProcessPaidLeaveGrants() {
  const ui = SpreadsheetApp.getUi();
  try {
    const summary = ensurePaidLeaveGrantsCurrent_(true);
    if (!summary) {
      ui.alert('有給の自動付与', 'ほかの処理が実行中のため、今は反映できませんでした。少し待ってからもう一度お試しください。', ui.ButtonSet.OK);
      return;
    }
    if (summary.error) throw new Error(summary.error);
    const lines = [];
    summary.changes.forEach(function (c) {
      c.entries.forEach(function (e) {
        if (e.kind === 'grant') lines.push(c.name + ': ' + e.target_date + ' に ' + e.days + ' 日を付与（勤続' + e.service_length + '）');
        if (e.kind === 'lapse') lines.push(c.name + ': ' + e.target_date + ' に ' + (-e.days) + ' 日が時効で消滅');
      });
    });
    const stopped = staffNeedingPaidLeaveRecount_().map(function (s) { return s.name; });
    ui.alert('有給の自動付与',
      (lines.length ? lines.join('\n') + '\n\n「有給付与履歴」シートに記録しました。'
        : '新しく付与・消滅する分はありませんでした' + (stopped.length ? '。' : '（反映済みです）。'))
        + (stopped.length ? '\n\n次の人は、入社日と有給の記録が合わないか、有給残日数が数字になっていないため、自動の付与を止めています: '
          + stopped.join('、') + '\nアプリの「スタッフ」の画面でこの人を編集して保存すると、入社日から有給を数え直します（入社日が未登録の人は、有給休暇残日数を入れ直してください）。' : ''),
      ui.ButtonSet.OK);
  } catch (e) {
    ui.alert('反映に失敗しました', String(e && e.message ? e.message : e), ui.ButtonSet.OK);
  }
}

// ============================================================
// 出勤簿の保存
// ============================================================

// 退勤が出勤より前の時刻のとき、翌日の退勤とみなすのはこの時刻まで（入れ間違いを長時間勤務にしないため）
const LATEST_NEXT_DAY_CLOCK_OUT = '05:00';

/**
 * 勤怠シートの 1 行を、画面とやり取りする値にそろえる。
 * 手動で直していない休憩は、シートの分数ではなく、出勤・退勤から決まる法定の時間にする
 * （シートで時刻だけを直しても、画面・出勤簿・給与の休憩がそろうように）。
 * 出勤か退勤がまだない行は、「休憩手動」の印があっても手動とみなさない（画面からの保存と同じ）。
 */
function attendanceEntryFromRow_(row) {
  const remarks = row ? row.remarks : '';
  const entry = {
    clockIn: row ? formatTimeOnly_(row.clock_in) : '',
    clockOut: row ? formatTimeOnly_(row.clock_out) : '',
    breakMinutes: Math.max(0, safeNumber_(row && row.break_minutes, 0)),
    breakMinutesIsManual: false,
    remarks: remarks instanceof Date ? formatDateOnly_(remarks) : String(remarks || ''),
  };
  if (entry.clockIn && entry.clockOut) {
    entry.breakMinutesIsManual = row.break_minutes_is_manual === true;
    if (!entry.breakMinutesIsManual) {
      entry.breakMinutes = computeLegalBreakMinutes_(minutesBetween_(entry.clockIn, entry.clockOut));
    }
  }
  return entry;
}

/** 画面から送られた 1 日分。休憩は、手動で直していなければ法定の時間にする。 */
function attendanceEntryFromInput_(x) {
  const entry = {
    clockIn: String(x.clockIn || '').trim(),
    clockOut: String(x.clockOut || '').trim(),
    breakMinutes: 0,
    breakMinutesIsManual: false,
    remarks: String(x.remarks || '').trim(),
  };
  if (entry.clockIn && entry.clockOut) {
    entry.breakMinutesIsManual = x.breakMinutesIsManual === true;
    entry.breakMinutes = entry.breakMinutesIsManual
      ? Number(x.breakMinutes)
      : computeLegalBreakMinutes_(minutesBetween_(entry.clockIn, entry.clockOut));
  }
  return entry;
}

/** 出勤・退勤・休憩が同じか（手動でない休憩は、時刻が同じなら同じとみなす）。 */
function isSameWork_(a, b) {
  return a.clockIn === b.clockIn && a.clockOut === b.clockOut
    && a.breakMinutesIsManual === b.breakMinutesIsManual
    && (!a.breakMinutesIsManual || a.breakMinutes === b.breakMinutes);
}

/** 入力の誤り。なければ空文字。 */
function attendanceInputError_(entry, date) {
  const wrongTime = [entry.clockIn, entry.clockOut].some(function (t) { return t && !/^([01]\d|2[0-3]):[0-5]\d$/.test(t); });
  if (wrongTime) return '時刻の形式が正しくありません';
  if (!entry.clockIn && !entry.clockOut) return '';

  const now = Utilities.formatDate(new Date(), scriptTimeZone_(), 'yyyy-MM-dd HH:mm');
  if (entry.clockIn && date + ' ' + entry.clockIn > now) return '出勤の時刻がまだ来ていません。出勤してから入力してください';
  const crossesMidnight = !!entry.clockIn && !!entry.clockOut && entry.clockOut < entry.clockIn;
  if (crossesMidnight && entry.clockOut > LATEST_NEXT_DAY_CLOCK_OUT) return '退勤が出勤より前の時刻になっています';
  if (entry.clockOut && (crossesMidnight ? nextDate_(date) : date) + ' ' + entry.clockOut > now) {
    return '退勤の時刻がまだ来ていません。退勤してから入力してください';
  }
  if (entry.clockIn && entry.clockIn === entry.clockOut) return '出勤と退勤が同じ時刻です';
  if (entry.breakMinutesIsManual) {
    const elapsed = minutesBetween_(entry.clockIn, entry.clockOut);
    if (!(entry.breakMinutes % 1 === 0 && entry.breakMinutes >= 0 && entry.breakMinutes < elapsed)) {
      return '休憩は、0 分以上・勤務時間より短い分数で入力してください';
    }
  }
  return '';
}

/** 翌日の 'YYYY-MM-DD'。 */
function nextDate_(ymd) {
  const p = ymd.split('-').map(Number);
  return Utilities.formatDate(new Date(p[0], p[1] - 1, p[2] + 1), scriptTimeZone_(), 'yyyy-MM-dd');
}

/**
 * 出勤簿の保存。スタッフの入力（1 か月分）と、管理者の修正（editorRole: 'admin'）で使う。
 * body: { staffId, year, month, editorRole, reason,
 *         rows: [{ date, clockIn, clockOut, breakMinutes, breakMinutesIsManual, remarks, before }] }
 *   before: 画面を開いたときの値。今の記録と違えば、ほかの変更を消さないように保存しない。
 * 値が変わった日だけを書く。1 日でも誤りがあれば、何も保存しない。
 */
function handleBulkSaveAttendance(body, session) {
  return withDataLock_(function () { return saveAttendanceCore_(body, session); });
}

function saveAttendanceCore_(body, session) {
  const staffId = String(body.staffId || '');
  const year = parseInt(body.year, 10);
  const month = parseInt(body.month, 10);
  const byAdmin = body.editorRole === 'admin';
  if (!staffId || !year || !(month >= 1 && month <= 12) || !Array.isArray(body.rows)) {
    return { success: false, error: 'パラメータが不正または不足しています' };
  }
  const yearMonth = year + '-' + pad2_(month);
  const submissionStatus = getSubmissionStatus_(staffId, yearMonth);
  if (!byAdmin && (submissionStatus === 'submitted' || submissionStatus === 'approved')) {
    return { success: false, error: 'この月は提出済みのため編集できません' };
  }
  const locked = payrollLockError_(staffId, yearMonth, !byAdmin);
  if (locked) return { success: false, error: locked };
  const staff = readSheetRows_(SHEETS.STAFF_MASTER).find(function (s) { return String(s.staff_id) === staffId; });
  if (!staff) return { success: false, error: 'スタッフが見つかりません' };

  const sheet = getAttendanceSheet(year, month);
  const values = sheet.getDataRange().getValues();
  const headers = values[0];
  const headerError = attendanceHeaderError_(headers, ['break_minutes', 'break_minutes_is_manual', 'remarks']);
  if (headerError) return { success: false, error: headerError };
  const indexByDate = {};
  for (let i = values.length - 1; i > 0; i--) {
    const r = rowToObject_(headers, values[i]);
    if (String(r.staff_id) === staffId) indexByDate[formatDateOnly_(r.date)] = i;
  }

  const editedAt = new Date().toISOString();
  const editor = byAdmin ? session.name : staff.name;
  const changes = [];
  const history = [];
  for (let n = 0; n < body.rows.length; n++) {
    const date = String(body.rows[n].date || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date.slice(0, 7) !== yearMonth || Number(date.slice(8)) > daysInMonth_(year, month)) {
      return { success: false, error: 'この月にない日付が含まれています: ' + date };
    }
    const index = indexByDate[date];
    const current = index ? rowToObject_(headers, values[index]) : null;
    const old = attendanceEntryFromRow_(current);
    const next = attendanceEntryFromInput_(body.rows[n]);
    // 画面に出ている内容。「10時」のような時刻として読めない文字は、画面では空に見える
    const shown = attendanceEntryFromInput_(Object.assign({}, old, current && {
      clockIn: shownTime_(current.clock_in), clockOut: shownTime_(current.clock_out),
    }));
    const sameWork = isSameWork_(shown, next);
    // 保存の返事だけが届かず、もう一度保存されたときも、ここで済む（before とは違っていても、断らない）
    if (sameWork && shown.remarks === next.remarks) continue;
    const before = body.rows[n].before ? attendanceEntryFromInput_(body.rows[n].before) : null;
    if (before && (!isSameWork_(before, shown) || before.remarks !== shown.remarks)) {
      return { success: false, error: shortDate_(date) + ' の勤怠が、画面を開いた後に変わっています。画面を読み込み直してから、もう一度入力してください' };
    }
    // 前の版の画面は、before を付けずに 1 か月分を送る。画面を開いた後に管理者が直した日まで、古い内容に戻してしまうので断る
    if (!before && current && body.rows.length >= 28) return { success: false, error: 'アプリが新しくなりました。画面を読み込み直してください' };
    // 読み取れない休憩（「60分」のような文字）は、画面では 0 分に見える。時刻だけを直した保存で、0 分に変えない
    const unreadableBreak = old.breakMinutesIsManual && isNaN(attendanceFacts_(current).sheetBreak) ? formatTimeOnly_(current.break_minutes) : '';
    if (unreadableBreak && !sameWork && next.breakMinutesIsManual && next.breakMinutes === old.breakMinutes) {
      return {
        success: false,
        error: shortDate_(date) + ': 休憩の分数を読み取れません。休憩の欄を空にして保存してください（自動の分数と違うときは、その後で入れ直してください）',
      };
    }
    const error = attendanceInputError_(next, date);
    if (error) return { success: false, error: shortDate_(date) + ': ' + error };

    const cells = { remarks: textCell_(next.remarks) };
    const edited = [['remarks', old.remarks, next.remarks]];
    // 備考だけを直したときは、時刻と休憩に触らない（画面に出ない「10時」「30分」のような文字を、消したり 0 分にしたりしないため）
    if (!sameWork || !current) {
      Object.assign(cells, {
        clock_in: attendanceTimeCell_(date, next.clockIn),
        clock_out: attendanceTimeCell_(next.clockOut < next.clockIn ? nextDate_(date) : date, next.clockOut),
        clock_out_type: next.clockOut ? 'normal' : '',
        break_minutes: next.breakMinutes,
        break_minutes_is_manual: next.breakMinutesIsManual,
        work_minutes: next.clockIn && next.clockOut ? minutesBetween_(next.clockIn, next.clockOut) - next.breakMinutes : 0,
        late_minutes: 0,
        early_leave_minutes: 0,
        is_holiday: false,
        source: 'manual',
      });
      edited.unshift(['clock_in', old.clockIn, next.clockIn], ['clock_out', old.clockOut, next.clockOut],
        ['break_minutes', unreadableBreak || String(old.breakMinutes), String(next.breakMinutes)]);
    }
    changes.push({ date: date, index: index, values: cells });
    // 初めての入力は「手動」の印だけで分かるので、値を変えた・消したときと、管理者の修正を履歴に残す
    edited.forEach(function (x) {
      if (x[1] === x[2] || (!byAdmin && !old.clockIn && !old.clockOut)) return;
      history.push({
        date: date, staff_id: staffId, field: HEADER_LABELS[x[0]], old_value: textCell_(x[1]), new_value: textCell_(x[2]),
        edited_at: editedAt, edited_by: editor, editor_role: byAdmin ? 'admin' : 'staff', reason: textCell_(String(body.reason || '')),
      });
    });
  }

  if (!changes.length) return { success: true, data: { saved: 0 } };

  // 途中で失敗しても、書いた分が出勤簿シートに反映されるように、書く前に知らせておく（実行はロックを外した後）
  markAttendanceLogDirty_(staffId, yearMonth, true);
  // 勤怠と編集履歴は、全部書けたときだけ残す（勤怠だけが変わって、履歴が残らないことがないように）
  writeAllOrNothing_('勤怠', function (undo) {
    const table = { sheet: sheet, headers: headers };
    const added = changes.filter(function (c) { return !c.index; });
    changes.forEach(function (c) {
      if (c.index) updateRowWithUndo_(table, { rowIndex: c.index + 1, raw: values[c.index] }, c.values, undo);
    });
    if (added.length) {
      undo(function () {
        deleteTableRows_(table, function (r) {
          return String(r.staff_id) === staffId && added.some(function (c) { return c.date === formatDateOnly_(r.date); });
        });
      });
      appendRows_(sheet, added.map(function (c) {
        return toTableRow_(table, Object.assign({ date: c.date, staff_id: staffId, name: textCell_(staff.name) }, c.values));
      }));
    }
    if (history.length) {
      const historySheet = getOrCreateSheet(SHEETS.ATTENDANCE_HISTORY);
      const historyTable = { sheet: historySheet, headers: ensureColumns_(historySheet, Object.keys(history[0])) };
      undo(function () {
        deleteTableRows_(historyTable, function (r) { return String(r.staff_id) === staffId && toIsoString_(r.edited_at) === editedAt; });
      });
      appendRows_(historySheet, history.map(function (h) { return toTableRow_(historyTable, h); }));
    }
  });
  return { success: true, data: { saved: changes.length } };
}

/** 勤怠シートの出勤・退勤に書く日時。 */
function attendanceTimeCell_(ymd, hhmm) {
  return hhmm ? new Date(ymd + 'T' + hhmm + ':00') : '';
}

/** 勤怠シートの出勤・退勤が、画面に出るときの時刻。時刻として読めない文字は空文字（画面の extractLocalTimeHHMM と同じ）。 */
function shownTime_(cell) {
  const text = String(cell).trim();
  if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(text)) return formatTimeOnly_(text);
  return formatTimeOnly_(toDateOrNull_(toIsoString_(cell)));
}

/** 勤怠シートの見出しが変わっていて、書いても残らない列（日付・スタッフ・出勤・退勤と keys）があるときの知らせ。なければ空文字。 */
function attendanceHeaderError_(headers, keys) {
  const missing = ['date', 'staff_id', 'clock_in', 'clock_out'].concat(keys).filter(function (key) { return findHeaderIndex_(headers, key) === -1; });
  return missing.length ? '勤怠シートに「' + localizeHeaders_(missing).join('」「') + '」の列が見つからないため、記録できません。'
    + '管理者に、シートの 1 行目（見出し）を元に戻してもらってください' : '';
}

// ============================================================
// Shift parser & handlers
// ============================================================

/** シフト表のセルが「有給」を表すか（有給・有休・有給休暇・年休。空白は無視）。 */
function isPaidLeaveShiftText_(text) {
  const t = String(text == null ? '' : text).replace(/[\s　]/g, '');
  return t === '有給' || t === '有休' || t === '有給休暇' || t === '年休';
}

/**
 * シフト表の 1 つのセルを読む。「(仮)」が付いていれば isTentative（まだ決まっていない予定）。
 *   「10:00-19:00」 → startTime・endTime   「休」「公休」「×」など → isOff   「有給」 → isOff と isPaidLeave
 *   「欠勤」 → isAbsence（本人が申請できないときに、管理者が書く）   読めない書き方 → parseError   空欄 → null
 */
function parseShiftCell_(cellValue) {
  const raw = cellValue == null ? '' : String(cellValue).trim();
  if (!raw) return null;
  const text = raw.normalize('NFKC').replace(/\s/g, ''); // 全角の英数字・記号を半角にそろえる
  const cell = { isOff: false, isTentative: text.indexOf('(仮)') !== -1, rawCell: raw };
  const cleaned = text.replace(/\(仮\)/g, '');

  if (/^(お?休み?|休日|公休|定休日?|希望?休|off|[×✕✖x]|[-ー―‐–—−])$/i.test(cleaned)) return Object.assign(cell, { isOff: true });
  // 有給は勤務しない日なので、休みとして扱う。有給の記録への反映（残日数を減らす）は syncShiftPaidLeave_ が行う
  if (isPaidLeaveShiftText_(cleaned)) return Object.assign(cell, { isOff: true, isPaidLeave: true });
  if (cleaned === '欠勤') return Object.assign(cell, { isAbsence: true });

  const m = cleaned.match(/^(\d{1,2}):(\d{2})[-~〜ー―‐–—−](\d{1,2}):(\d{2})$/);
  if (m) {
    const startTime = pad2_(m[1]) + ':' + m[2];
    const endTime = pad2_(m[3]) + ':' + m[4];
    // 「10:00-9:00」「10:00-10:00」「10:60-19:00」などの打ち間違いを、長い予定とみなさない
    const minutes = minutesBetween_(startTime, endTime);
    if (m[1] < 24 && m[2] < 60 && m[3] < 30 && m[4] < 60 && minutes > 0 && minutes < 15 * 60) {
      return Object.assign(cell, { startTime: startTime, endTime: endTime });
    }
  }
  return Object.assign(cell, { parseError: raw });
}

/** シフト表の見出し（氏名）→ スタッフ ID。同じ氏名の退職者がいれば、在籍中の人を優先する。 */
function staffIdsByName_(staffRows) {
  const ids = {};
  staffRows.filter(s => s.name).sort((a, b) => (a.status === 'active') - (b.status === 'active')).forEach(s => {
    ids[nameKey_(s.name)] = s.staff_id;
  });
  return ids;
}

/**
 * その月のシフト表（シフト_YYYYMM。古い名前 shift_YYYYMM でもよい）を読む。shifts は、記入のあるセルを 1 つずつ。
 *   skippedRows  別の月の日付の行の数。前の月のシートを複製して作っている途中に、前の月の「有給」などを読み取って、
 *                有給を登録したり取り消したりしないため、使わない
 *   problems     日付が抜けている・同じ日の予定が 2 つあるなど、直すまで給与を計算できないことの説明
 */
function readShiftSheet_(year, month, nameToIdOpt) {
  const name = shiftSheetName(year, month);
  const ss = getSpreadsheet();
  const sheet = ss.getSheetByName(name) || ss.getSheetByName('shift_' + year + pad2_(month));
  if (!sheet) return { exists: false, shifts: [], skippedRows: 0, problems: [] };

  const ym = year + '-' + pad2_(month);
  const data = sheet.getDataRange().getValues();
  // A 列 = 日付、B 列 = 曜日、C 列から右 = スタッフの氏名
  const staffCols = data[0].map(function (h, c) { return { name: String(h == null ? '' : h).trim(), col: c }; })
    .filter(function (sc) { return sc.col >= 2 && sc.name; });
  // スタッフ名 → staff_id（呼び出し側で作ってあれば使い回す）
  const nameToId = nameToIdOpt || staffIdsByName_(readSheetRows_(SHEETS.STAFF_MASTER));

  const dates = {}; // 行がある日
  const cells = {}; // 氏名と日付ごとの予定
  const doubled = [];
  let skippedRows = 0;
  for (let r = 1; r < data.length; r++) {
    const date = formatDateValue_(data[r][0], year, month);
    if (!date) continue;
    if (date.slice(0, 7) !== ym) {
      skippedRows++;
      continue;
    }
    dates[date] = true;
    staffCols.forEach(function (sc) {
      const shift = parseShiftCell_(data[r][sc.col]);
      const key = nameKey_(sc.name) + ' ' + date;
      const other = cells[key];
      if (!shift || (other && other.rawCell === shift.rawCell)) return;
      if (other) doubled.push(sc.name + ' ' + shortDate_(date));
      const both = other && other.rawCell + '・' + shift.rawCell;
      cells[key] = Object.assign({ staffId: nameToId[nameKey_(sc.name)] || '', staffName: sc.name, date: date },
        // 同じ人の同じ日に違う予定があれば、どちらか分からないので、読み取れない日として扱う
        other ? { isOff: false, isTentative: false, parseError: both, rawCell: both } : shift);
    });
  }

  const missing = [];
  for (let d = 1; d <= daysInMonth_(year, month); d++) {
    if (!dates[ym + '-' + pad2_(d)]) missing.push(month + '/' + d);
  }
  const problems = [];
  if (missing.length) problems.push(name + ' の A 列に、行がないか、読み取れない日付があります（「' + month + '/1」の形で書いてください）: ' + listSome_(missing));
  if (doubled.length) problems.push(name + ' に、同じ日の予定が 2 つあります（日付の行か、氏名の列が重なっています）: ' + listSome_(doubled));
  return {
    exists: true,
    shifts: Object.keys(cells).map(function (key) { return cells[key]; }),
    skippedRows: skippedRows,
    problems: problems,
  };
}

/** 「、」でつなぐ。多いときは、はじめの 10 個と残りの数だけにする。 */
function listSome_(items) {
  return items.slice(0, 10).join('、') + (items.length > 10 ? ' ほか ' + (items.length - 10) + ' 件' : '');
}

/**
 * 日付セルの値を YYYY-MM-DD に正規化。
 *  - Date オブジェクト → そのまま整形
 *  - "7/1" → year/month を補って整形
 */
function formatDateValue_(value, defaultYear, defaultMonth) {
  if (value == null || value === '') return null;
  if (value instanceof Date) {
    if (isNaN(value.getTime())) return null;
    const ymd = Utilities.formatDate(value, scriptTimeZone_(), 'yyyy-MM-dd');
    // シフト表の「1/4」などはシートが日付型に変え、入力した年（例: 2026 年に作った
    // 2027 年 1 月の表なら 2026）が付く。表示は「1/4」のままで年は見えないため、
    // 月がシートの月と同じなら、年はシート名（シフト_YYYYMM）の年に合わせる。
    if (defaultYear && defaultMonth && Number(ymd.slice(5, 7)) === Number(defaultMonth)) {
      return String(defaultYear) + ymd.slice(4);
    }
    return ymd;
  }
  // 数値（シリアル値）として保持されているケースは GAS で日付セルから来ることがあるが、
  // 通常 getValue() が Date を返すため通常は到達しない。念のため数値→文字列化してパース継続。
  const s = String(value).trim();
  if (!s) return null;
  // M/D
  let m = s.match(/^(\d{1,2})\/(\d{1,2})$/);
  if (m) {
    return defaultYear + '-' + String(parseInt(m[1], 10)).padStart(2, '0') + '-' + String(parseInt(m[2], 10)).padStart(2, '0');
  }
  // YYYY/M/D
  m = s.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/);
  if (m) {
    return m[1] + '-' + String(parseInt(m[2], 10)).padStart(2, '0') + '-' + String(parseInt(m[3], 10)).padStart(2, '0');
  }
  // YYYY-MM-DD
  m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) {
    return m[1] + '-' + String(parseInt(m[2], 10)).padStart(2, '0') + '-' + String(parseInt(m[3], 10)).padStart(2, '0');
  }
  return null;
}

/** GET shifts/monthly?year=&month= → 全スタッフの月次シフト */
function handleGetMonthlyShifts(params) {
  const year = parseInt(params.year, 10);
  const month = parseInt(params.month, 10);
  if (!year || !month || month < 1 || month > 12) return { success: false, error: '年月が不正または不足しています' };
  const result = readShiftSheet_(year, month);
  return { success: true, data: { exists: result.exists, shifts: result.shifts } };
}

/**
 * GET shifts/staff-month?staffId=&year=&month= → 当該スタッフの月次シフト。
 * outsideDates は、在籍していない日（入社日より前・退職日より後）。予定が書いてあっても shifts には入れない（欠勤の申請などを求めないため）。
 */
function handleGetStaffMonthShifts(params) {
  const { staffId } = params;
  const year = parseInt(params.year, 10);
  const month = parseInt(params.month, 10);
  if (!staffId || !year || !month || month < 1 || month > 12) return { success: false, error: '必須パラメータが不正または不足しています' };
  const staffRows = readSheetRows_(SHEETS.STAFF_MASTER);
  const result = readShiftSheet_(year, month, staffIdsByName_(staffRows));
  const staff = staffRows.find(function (s) { return s.staff_id === staffId; }) || {};
  const hired = toYmdString_(staff.hire_date);
  const retired = toYmdString_(staff.retire_date);
  const outsideDates = [];
  for (let d = 1; d <= daysInMonth_(year, month); d++) {
    const date = year + '-' + pad2_(month) + '-' + pad2_(d);
    if (!isEmployedOn_(date, hired, retired)) outsideDates.push(date);
  }
  // 承認済みの有給の日は、シフト表に「有給」と書いていなくても有給として返し、申請が承認待ちの日には印を付ける
  // （欠勤の申請を求めないため）
  const prefix = year + '-' + pad2_(month) + '-';
  const requests = readSheetRows_(SHEETS.PAID_LEAVE).filter(function (r) {
    return r.staff_id === staffId && formatDateOnly_(r.leave_date).indexOf(prefix) === 0;
  });
  const leaves = requests.filter(function (r) { return r.status === 'approved'; }).map(function (r) {
    return { staffId: staffId, staffName: r.name, date: formatDateOnly_(r.leave_date), isOff: true, isPaidLeave: true, isTentative: false, rawCell: '有給' };
  });
  const pending = requests.filter(isWaiting_).map(function (r) { return formatDateOnly_(r.leave_date); });
  const shifts = result.shifts.filter(function (s) {
    return s.staffId === staffId && !leaves.some(function (l) { return l.date === s.date; });
  }).map(function (s) {
    return pending.indexOf(s.date) === -1 ? s : Object.assign({}, s, { paidLeavePending: true });
  });
  return {
    success: true,
    data: {
      exists: result.exists,
      shifts: shifts.concat(leaves).filter(function (s) { return outsideDates.indexOf(s.date) === -1; }),
      outsideDates: outsideDates,
    },
  };
}

/**
 * シフト表の雛形（日付・曜日・在籍中のスタッフの列）を作る。
 * 作るのは、翌月から 3 か月先までのうち、まだシートのないいちばん近い月。
 */
function generateShiftTemplate() {
  const ss = getSpreadsheet();
  const today = new Date();
  const next = [1, 2, 3].map(function (n) { return new Date(today.getFullYear(), today.getMonth() + n, 1); })
    .find(function (d) { return !ss.getSheetByName(shiftSheetName(d.getFullYear(), d.getMonth() + 1)); });
  if (!next) return { success: false, message: '3 か月先までのシフト表は、すでにあります' };
  const year = next.getFullYear();
  const month = next.getMonth() + 1;
  const name = shiftSheetName(year, month);
  const sheet = ss.insertSheet(name);

  const staffSheet = getOrCreateSheet(SHEETS.STAFF_MASTER);
  const staffData = sheetToObjects(staffSheet).filter(s => s.status === 'active');
  const headers = ['日付', '曜日'].concat(staffData.map(s => s.name));
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);

  const lastDay = new Date(year, month, 0).getDate();
  const weekdays = ['日', '月', '火', '水', '木', '金', '土'];
  const rows = [];
  for (let d = 1; d <= lastDay; d++) {
    const dow = new Date(year, month - 1, d).getDay();
    // 年も書く（「2/28」だけだと、作った日の年の日付になる）
    rows.push([year + '/' + month + '/' + d, weekdays[dow]].concat(staffData.map(() => '')));
  }
  sheet.getRange(2, 1, rows.length, headers.length).setValues(rows);
  sheet.getRange(2, 1, rows.length, 1).setNumberFormat('m/d');

  Logger.log('Generated shift template: ' + name);
  return { success: true, sheetName: name };
}

// ============================================================
// Application handlers
// ============================================================

function handleCreateApplication(body) {
  const staff = readSheetRows_(SHEETS.STAFF_MASTER).find(function (s) { return s.staff_id && s.staff_id === body.staffId; });
  if (!staff) return { success: false, error: 'スタッフが見つかりません' };
  const result = withDataLock_(function () { return createApplicationCore_(body, staff); });
  if (result.success) notifyAdminsApplicationSubmitted_(staff, body.date, body.type, body.reason);
  return result;
}

/** 申請の内訳（時刻・分数・理由区分）の誤り。なければ空文字。送られていない項目は、空のままにする。 */
function applicationDetailsError_(details) {
  const isWrong = function (keys, pattern) {
    return keys.some(function (k) {
      const v = details[k];
      return v !== undefined && v !== null && (typeof v === 'object' || !pattern.test(v));
    });
  };
  const retry = '画面を読み込み直してから、もう一度申請してください（直らないときは、管理者に連絡してください）';
  // 時刻は「9:00」と、シフト表の「24:00」「25:00」（翌日の 0 時・1 時）も受け付ける
  if (isWrong(['plannedStart', 'plannedEnd', 'actualStart', 'actualEnd'], /^([0-2]?\d:[0-5]\d)?$/)) return '時刻を読み取れませんでした。' + retry;
  if (isWrong(['plannedBreak', 'actualBreak', 'overtimeMinutes'], /^\d+$/)) return '休憩・残業の分数を読み取れませんでした。' + retry;
  if (isWrong(['reasonType'], /^(company|personal)?$/)) return '理由区分は、会社都合か個人都合から選んでください';
  return '';
}

function createApplicationCore_(body, staff) {
  const staffId = staff.staff_id;
  const { type, details } = body;
  const reason = String(body.reason || '').trim();
  const date = toYmdString_(body.date);
  if (!date || !APPLICATION_TYPE_LABELS[type] || !reason) {
    return { success: false, error: '必須項目が入力されていません' };
  }
  const error = applicationDetailsError_(details || {}) || payrollLockError_(staffId, date.slice(0, 7), true);
  if (error) return { success: false, error: error };
  const submissionStatus = getSubmissionStatus_(staffId, date.slice(0, 7));
  if (submissionStatus === 'submitted' || submissionStatus === 'approved') {
    return { success: false, error: 'この月の出勤簿は提出済みのため、申請できません。先に差し戻してもらってください' };
  }

  const sheet = getOrCreateSheet(SHEETS.APPLICATIONS);
  const data = sheet.getDataRange().getValues();
  const sheetHeaders = data[0];

  // 同じ日・同じ種別の申請は、承認待ち・承認済みがあれば受け付けない（却下されたものは再申請できる）
  const same = data.slice(1).map(function (row) { return rowToObject_(sheetHeaders, row); }).filter(function (a) {
    return String(a.staff_id) === String(staffId) && formatDateOnly_(a.date) === date && a.type === type;
  });
  if (same.some(isWaiting_)) {
    return { success: false, error: '同じ申請がすでに承認待ちで存在します。承認/却下されるまでお待ちください。' };
  }
  if (same.some(function (a) { return a.status === 'approved'; })) {
    return { success: false, error: '同じ申請がすでに承認されています。' };
  }

  const id = 'AP' + Date.now() + Math.random().toString(36).slice(2, 6);
  const d = details || {};
  const minutes = function (v) { return v === undefined || v === null ? '' : Number(v); };
  sheet.appendRow(toTableRow_({ sheet: sheet, headers: sheetHeaders }, {
    id: id, staff_id: staffId, staff_name: textCell_(staff.name), date: date, type: type, reason: textCell_(reason),
    reason_type: d.reasonType || '',
    planned_start: d.plannedStart || '', planned_end: d.plannedEnd || '', planned_break_min: minutes(d.plannedBreak),
    actual_start: d.actualStart || '', actual_end: d.actualEnd || '', actual_break_min: minutes(d.actualBreak),
    overtime_min: minutes(d.overtimeMinutes),
    status: 'pending', submitted_at: new Date().toISOString(),
  }));
  // 出勤簿の備考に、承認待ちの申請があることが載る
  markAttendanceLogDirty_(staffId, date.slice(0, 7));
  return { success: true, data: { id } };
}

function handleListApplications(params) {
  const sheet = getOrCreateSheet(SHEETS.APPLICATIONS);
  const data = sheetToObjects(sheet);
  const { staffId, status, yearMonth } = params;

  data.forEach(function (r) { r.status = reviewStatusOf_(r); });
  let filtered = data;
  if (staffId) filtered = filtered.filter(r => r.staff_id === staffId);
  if (status) filtered = filtered.filter(r => r.status === status);
  if (yearMonth) filtered = filtered.filter(r => formatDateOnly_(r.date).startsWith(yearMonth));

  return {
    success: true,
    data: filtered.map(function (r) {
      // 列展開された値から従来の details オブジェクトを再構成（API 互換維持）
      // 旧 details_json が残っている行（migration 前）はそちらも併用
      const fromJson = safeJsonParse_(r.details_json) || {};
      const details = {};
      // 時刻の列は、シートが「9:00」を時刻型に変えて保存するため Date（1899-12-30 基準）で読まれる。
      // そのまま返すと画面に「1899-12-30T01:00:00.000Z」と出るので 'HH:mm' に揃えて返す。
      if (fromJson.plannedStart || r.planned_start) details.plannedStart = formatTimeOnly_(r.planned_start || fromJson.plannedStart);
      if (fromJson.plannedEnd || r.planned_end) details.plannedEnd = formatTimeOnly_(r.planned_end || fromJson.plannedEnd);
      if (fromJson.actualStart || r.actual_start) details.actualStart = formatTimeOnly_(r.actual_start || fromJson.actualStart);
      if (fromJson.actualEnd || r.actual_end) details.actualEnd = formatTimeOnly_(r.actual_end || fromJson.actualEnd);
      if (r.planned_break_min !== '' && r.planned_break_min !== undefined && r.planned_break_min !== null) {
        details.plannedBreak = Number(r.planned_break_min);
      } else if (fromJson.plannedBreak !== undefined) {
        details.plannedBreak = fromJson.plannedBreak;
      }
      if (r.actual_break_min !== '' && r.actual_break_min !== undefined && r.actual_break_min !== null) {
        details.actualBreak = Number(r.actual_break_min);
      } else if (fromJson.actualBreak !== undefined) {
        details.actualBreak = fromJson.actualBreak;
      }
      if (r.overtime_min !== '' && r.overtime_min !== undefined && r.overtime_min !== null) {
        details.overtimeMinutes = Number(r.overtime_min);
      } else if (fromJson.overtimeMinutes !== undefined) {
        details.overtimeMinutes = fromJson.overtimeMinutes;
      }
      const reasonTypeRaw = r.reason_type || fromJson.reasonType || '';
      if (reasonTypeRaw === 'company' || reasonTypeRaw === 'personal') details.reasonType = reasonTypeRaw;
      return {
        id: r.id,
        staffId: r.staff_id,
        staffName: r.staff_name,
        date: formatDateOnly_(r.date),
        type: r.type,
        reason: r.reason,
        details: details,
        status: r.status,
        submittedAt: toIsoString_(r.submitted_at),
        reviewedAt: toIsoString_(r.reviewed_at),
        reviewedBy: r.reviewed_by,
        rejectionReason: r.rejection_reason
      };
    })
  };
}

function handleApproveApplication(body, session) {
  return reviewApplication_(body, 'approved', '', session);
}

function handleRejectApplication(body, session) {
  const reason = String(body.rejectionReason || '').trim();
  if (!reason) return { success: false, error: '却下の理由を入力してください' };
  return reviewApplication_(body, 'rejected', reason, session);
}

/** 申請を承認・却下する。承認済みを却下に変えること（承認の取り消し）もできる。 */
function reviewApplication_(body, status, rejectionReason, session) {
  const id = body.id;
  let reviewed = null;
  const result = withDataLock_(function () {
    const sheet = getOrCreateSheet(SHEETS.APPLICATIONS);
    const values = sheet.getDataRange().getValues();
    const index = values.findIndex(function (row, i) { return i > 0 && !!id && rowToObject_(values[0], row).id === id; });
    if (index === -1) return { success: false, error: '申請が見つかりません' };
    const app = rowToObject_(values[0], values[index]);
    app.status = reviewStatusOf_(app);
    const changed = seenStatusError_(body, app.status);
    if (changed) return { success: false, error: changed };
    if (app.status === status) return { success: true };
    const date = formatDateOnly_(app.date);
    // 承認待ちの却下は、確定した給与を変えないので、確定した後でもできる
    const locked = app.status === 'pending' && status === 'rejected' ? '' : payrollLockError_(app.staff_id, date.slice(0, 7));
    if (locked) return { success: false, error: locked };
    // 却下した申請と、出し直した申請の両方を承認すると、給与計算でどちらを使うか決められない
    const isTwice = status === 'approved' && values.slice(1).some(function (row) {
      const other = rowToObject_(values[0], row);
      return other.status === 'approved' && other.type === app.type
        && String(other.staff_id) === String(app.staff_id) && formatDateOnly_(other.date) === date;
    });
    if (isTwice) return { success: false, error: '同じ日の同じ種類の申請が、すでに承認されています。こちらを使うときは、先に、承認済みのほうを却下に変更してください' };
    setRowValuesByColumnNames_(sheet, index + 1, values[0], values[index], {
      status: status,
      reviewed_at: new Date().toISOString(),
      reviewed_by: textCell_(session.name),
      rejection_reason: textCell_(rejectionReason),
    });
    // 出勤簿の備考に、承認した申請が載る
    markAttendanceLogDirty_(String(app.staff_id), date.slice(0, 7));
    reviewed = app;
    return { success: true };
  });
  if (reviewed) notifyStaffApplicationReviewed_(reviewed, status, rejectionReason);
  return result;
}

// ============================================================
// Monthly submission handlers
// ============================================================

// 月次提出ステータス優先度（新しい状態ほど大きい数値）。
// approve/reject 済み(reviewed) > 提出済み(submitted) > 下書き(draft)。
const SUBMISSION_STATUS_ORDER = { approved: 4, rejected: 3, submitted: 2, draft: 1 };

/** 月次提出の行の状態。空欄や、アプリの知らない書き方なら、管理者が確かめるまで提出済み（承認待ち）とみなす。 */
function submissionStatusOf_(row) {
  return SUBMISSION_STATUS_ORDER[row.status] ? row.status : 'submitted';
}

// 指定スタッフ×年月に一致する月次提出行のうち「最も確からしい1行」を返す（無ければ null）。
//
// 重要: 同一 (staffId, yearMonth) に複数行が存在しうる（過去の Date 比較バグ等で生まれた重複）。
// 単純な find() で先頭行を返すと、古い draft 行が新しい submitted 行より前にあった場合に
// 「提出済みなのに draft と判定 → 打刻ゲートで誤ブロック」が起きる。
// handleListSubmissions と同じ優先順位（reviewed_at → submitted_at → status 優先度）で
// 重複を解決し、常に正しい最新のステータスを返す。
// staff_id は数値・文字列が混在しうるため String 化して比較する。
// rows: 月次提出シートの全行（読んであれば渡す）。
function getBestSubmissionRecord_(staffId, yearMonth, rows) {
  const data = rows || readSheetRows_(SHEETS.SUBMISSIONS);
  const targetYm = formatYearMonthValue_(yearMonth);
  const sid = String(staffId);

  let best = null;
  for (let i = 0; i < data.length; i++) {
    const r = data[i];
    if (String(r.staff_id) !== sid) continue;
    if (formatYearMonthValue_(r.year_month) !== targetYm) continue;
    if (!best) { best = r; continue; }

    const newReviewed = toIsoString_(r.reviewed_at) || '';
    const oldReviewed = toIsoString_(best.reviewed_at) || '';
    if (newReviewed !== oldReviewed) {
      if (newReviewed > oldReviewed) best = r;
      continue;
    }
    const newSubmitted = toIsoString_(r.submitted_at) || '';
    const oldSubmitted = toIsoString_(best.submitted_at) || '';
    if (newSubmitted !== oldSubmitted) {
      if (newSubmitted > oldSubmitted) best = r;
      continue;
    }
    if (SUBMISSION_STATUS_ORDER[submissionStatusOf_(r)] > SUBMISSION_STATUS_ORDER[submissionStatusOf_(best)]) best = r;
  }
  return best && Object.assign({}, best, { status: submissionStatusOf_(best) });
}

// 指定スタッフ×年月の月次提出ステータスを返す（無ければ 'draft'）。重複行は dedupe 済み。
function getSubmissionStatus_(staffId, yearMonth) {
  const best = getBestSubmissionRecord_(staffId, yearMonth);
  return best ? best.status : 'draft';
}

// "YYYY-MM" の前月を "YYYY-MM" で返す。
function previousYearMonth_(yearMonth) {
  const m = String(yearMonth || '').match(/^(\d{4})-(\d{1,2})$/);
  if (!m) return '';
  let y = parseInt(m[1], 10);
  let mo = parseInt(m[2], 10) - 1;
  if (mo < 1) { mo = 12; y -= 1; }
  return y + '-' + String(mo).padStart(2, '0');
}

// 指定スタッフが対象月（YYYY-MM）に 1 件でも出勤打刻のある勤怠を持つか。
// 出勤実績が無い月（新入社・休職など）は「提出すべきものが無い」とみなすための判定。
function hasAttendanceInMonth_(staffId, yearMonth) {
  const m = String(yearMonth || '').match(/^(\d{4})-(\d{1,2})$/);
  if (!m) return false;
  const year = parseInt(m[1], 10);
  const month = parseInt(m[2], 10);
  // getAttendanceSheet は存在しなければ空シートを新規作成してしまう副作用がある。
  // ゲート判定では「過去月の実績有無を確認するだけ」なので、既存シートの存在チェックに留める。
  const ss = getSpreadsheet();
  const sheet = ss.getSheetByName(attendanceSheetName_(year, month));
  if (!sheet) return false;
  const rows = sheetToObjects(sheet);
  return rows.some(function (r) {
    return r.staff_id === staffId && r.clock_in !== '' && r.clock_in != null;
  });
}

/**
 * 打刻ゲート / 提出期限アラートの状態を算出する。
 * - 前月に出勤の記録があり、出勤簿が未提出・差戻しの間: 提出のお知らせを出す（alertActive。期限を過ぎても、給与が確定するまで出し続ける）
 * - 未提出でも打刻はできる
 * now を省略すると現在時刻を使う。
 */
function computeClockGate_(staffId, now) {
  const d = (now && isValidDate_(now)) ? now : new Date();
  const dayOfMonth = parseInt(Utilities.formatDate(d, scriptTimeZone_(), 'd'), 10);
  const curYm = Utilities.formatDate(d, scriptTimeZone_(), 'yyyy-MM');
  const prevYm = previousYearMonth_(curYm);
  const deadlineDate = curYm + '-' + String(MONTHLY_SUBMISSION_DEADLINE_DAY).padStart(2, '0');

  let prevStatus = 'draft';
  let hasPrevAttendance = false;
  if (staffId && prevYm) {
    prevStatus = getSubmissionStatus_(staffId, prevYm);
  }
  const prevSubmitted = (prevStatus === 'submitted' || prevStatus === 'approved');
  // 前月の勤怠シートを読むのは、提出が済んでいないときだけ
  if (staffId && prevYm && !prevSubmitted) {
    hasPrevAttendance = hasAttendanceInMonth_(staffId, prevYm);
  }
  const alertActive = !prevSubmitted && hasPrevAttendance && !payrollLockError_(staffId, prevYm);

  return {
    today: Utilities.formatDate(d, scriptTimeZone_(), 'yyyy-MM-dd'),
    dayOfMonth: dayOfMonth,
    currentYearMonth: curYm,
    prevYearMonth: prevYm,
    prevStatus: prevStatus,
    hasPrevAttendance: hasPrevAttendance,
    deadlineDay: MONTHLY_SUBMISSION_DEADLINE_DAY,
    deadlineDate: deadlineDate,
    alertActive: alertActive,
  };
}

// API: 打刻ゲート / 提出アラートの状態を返す。params: { staffId }
function handleGetClockGate(params) {
  const staffId = params && params.staffId ? String(params.staffId) : '';
  if (!staffId) return { success: false, error: 'スタッフIDが指定されていません' };
  // スタッフが打刻画面を開いたときにも、有給の付与・シフト表の「有給」を反映する
  runPaidLeaveAutoJobs_();
  const gate = computeClockGate_(staffId, new Date());
  // 「年 5 日の有給を取りましょう」のお知らせ（対象でなければ null）
  gate.paidLeaveNotice = getPaidLeaveStaffNotice_(staffId);
  return { success: true, data: gate };
}

function handleGetSubmissionStatus(params) {
  const { staffId, yearMonth } = params;
  if (!staffId || !yearMonth) return { success: false, error: '必須パラメータが指定されていません' };
  // 重複行があっても最新の確定ステータスを返す（getSubmissionStatus_ と同じ dedupe ロジック）
  const rec = getBestSubmissionRecord_(staffId, yearMonth);
  if (!rec) {
    return { success: true, data: { staffId, yearMonth, status: 'draft' } };
  }
  return {
    success: true,
    data: {
      staffId: rec.staff_id,
      staffName: rec.staff_name,
      yearMonth: formatYearMonthValue_(rec.year_month),
      status: rec.status,
      submittedAt: toIsoString_(rec.submitted_at),
      reviewedAt: toIsoString_(rec.reviewed_at),
      reviewedBy: rec.reviewed_by,
      remarks: rec.remarks,
      rejectionReason: rec.rejection_reason
    }
  };
}

/** 月次提出（スタッフ）。出勤簿がそろっていなければ受け付けない。 */
function handleSubmitMonthly(body) {
  const staff = readSheetRows_(SHEETS.STAFF_MASTER).find(function (s) { return s.staff_id && s.staff_id === body.staffId; });
  const yearMonth = formatYearMonthValue_(body.yearMonth);
  if (!staff || !yearMonth) return { success: false, error: 'スタッフか年月が正しくありません' };
  const result = withDataLock_(function () {
    const locked = payrollLockError_(staff.staff_id, yearMonth, true);
    if (locked) return { success: false, error: locked };
    const status = getSubmissionStatus_(staff.staff_id, yearMonth);
    if (status === 'submitted') {
      return { success: false, error: 'すでに提出済みです。管理者が承認または差戻しするまで再提出はできません。' };
    }
    if (status === 'approved') return { success: false, error: 'この月は既に確定済みのため再提出できません。' };
    const problem = submissionProblem_(staff, yearMonth);
    if (problem) return { success: false, error: problem };

    const values = {
      status: 'submitted',
      submitted_at: new Date().toISOString(),
      remarks: textCell_(String(body.remarks || '')),
      // 前回の審査の内容は消す（残すと、古い審査結果が優先されてしまう）
      reviewed_at: '',
      reviewed_by: '',
      rejection_reason: '',
    };
    if (!updateSubmissionRows_(staff.staff_id, yearMonth, values)) {
      const sheet = getOrCreateSheet(SHEETS.SUBMISSIONS);
      sheet.appendRow(toTableRow_({ headers: getHeaderRow_(sheet) }, Object.assign({
        staff_id: staff.staff_id, staff_name: textCell_(staff.name), year_month: yearMonth,
      }, values)));
    }
    SpreadsheetApp.flush();
    return { success: true };
  });
  if (result.success) notifyAdminsMonthlySubmitted_(staff, yearMonth);
  return result;
}

/** 提出できない理由。なければ空文字。 */
function submissionProblem_(staff, yearMonth) {
  if (yearMonth > todayYmd_().slice(0, 7)) return 'まだ始まっていない月は提出できません';
  const src = loadPayrollSource_(Number(yearMonth.slice(0, 4)), Number(yearMonth.slice(5)));
  const outside = buildWorkDays_(src, staff).filter(function (d) {
    return d.inMonth && !d.employed && (d.clockIn || d.clockOut || d.workMinutes > 0);
  });
  if (outside.length) {
    return '入社日より前、または退職日より後に出勤の記録があります。管理者に確認してください: '
      + outside.map(function (d) { return shortDate_(d.date); }).join('、');
  }
  const days = buildWorkDays_(src, staff).filter(function (d) { return d.inMonth && d.employed; });
  if (!days.some(function (d) { return d.workMinutes > 0 || d.paidLeave || d.absent; })) return '出勤の記録が 1 日もありません';
  const noRecord = function (d) { return d.planned && !d.clockIn && !d.clockOut && !d.paidLeave && !d.absent; };
  const checks = [
    ['審査待ちの申請があります。管理者の承認後に提出してください', function (d) {
      return d.paidLeavePending || d.applications.some(isWaiting_);
    }],
    ['出勤か退勤の時刻が入っていません', function (d) { return !d.clockIn !== !d.clockOut; }],
    ['出勤・退勤・休憩の時刻を確認してください', function (d) { return !!d.timeError; }],
    ['前の日の退勤（翌日の時刻）より前に、出勤しています。どちらかの時刻を直してください', function (d) { return d.overlapped; }],
    ['有給の日に出勤の記録があります', function (d) { return d.paidLeave && d.workMinutes > 0; }],
    ['シフトでは出勤の日ですが、記録がありません。出勤した日は時刻を入れ、休んだ日は「欠勤」を申請してください。'
      + 'シフトが変わった日は、管理者にシフト表を直してもらってください', function (d) { return d.date <= src.today && noRecord(d); }],
    ['まだ終わっていない勤務の予定があります', function (d) { return d.date > src.today && noRecord(d); }],
  ];
  for (let i = 0; i < checks.length; i++) {
    const dates = days.filter(checks[i][1]).map(function (d) { return shortDate_(d.date); });
    if (dates.length) return checks[i][0] + ': ' + dates.join('、');
  }
  // 予定が分からないうちに提出すると、残りの日の打刻ができなくなる
  if (src.today <= days[days.length - 1].date && !days.some(function (d) { return d.shift; })) {
    return 'シフト表に登録がないため、勤務がすべて終わるまで提出できません。管理者に確認してください';
  }
  return '';
}

/** その人・その月の提出の行（重複があれば全部）を書き換える。戻り値は行数。 */
function updateSubmissionRows_(staffId, yearMonth, values) {
  const sheet = getOrCreateSheet(SHEETS.SUBMISSIONS);
  const rows = sheet.getDataRange().getValues();
  const indexes = findAllSubmissionRows_(sheet, staffId, yearMonth);
  indexes.forEach(function (rowIndex) {
    setRowValuesByColumnNames_(sheet, rowIndex, rows[0], rows[rowIndex - 1], values);
  });
  return indexes.length;
}

// 同一 staffId × yearMonth に複数行が存在するケース（過去の Date 比較バグで生まれた重複）
// に対応するため、一致する全行のインデックスを返す。
// approve / reject 系処理ではこれを使い、見つかった全行に同じステータス更新を適用することで
// 既存重複を実質的にデデュープする。
function findAllSubmissionRows_(sheet, staffId, yearMonth) {
  const result = [];
  if (!sheet) return result;
  const data = sheet.getDataRange().getValues();
  if (!data || data.length < 2) return result;
  const headers = data[0] || [];
  const sIdx = findHeaderIndex_(headers, 'staff_id');
  const ymIdx = findHeaderIndex_(headers, 'year_month');
  if (sIdx === -1 || ymIdx === -1) return result;
  const targetYm = formatYearMonthValue_(yearMonth);
  for (let i = 1; i < data.length; i++) {
    if (data[i][sIdx] === staffId && formatYearMonthValue_(data[i][ymIdx]) === targetYm) {
      result.push(i + 1);
    }
  }
  return result;
}

function handleListSubmissions(params) {
  const sheet = getOrCreateSheet(SHEETS.SUBMISSIONS);
  const data = sheetToObjects(sheet);
  const { yearMonth, status } = params;

  // 過去のバグ等で同一 (staffId, yearMonth) に複数行が存在する可能性があるため、
  // ここで dedupe する。判定優先度:
  //   1) reviewed_at が新しい方を優先（つまり既に承認/差戻し済みの記録）
  //   2) submitted_at が新しい方
  //   3) status の優先順位 approved > rejected > submitted > draft
  //      （approve/reject 系で全行に同じ更新を入れるためどれを残しても結果は同等だが、
  //       UI 上の見え方が安定するように決定論的に選ぶ）
  const dedupedMap = {};
  for (let i = 0; i < data.length; i++) {
    const r = data[i];
    if (!r.staff_id) continue;
    r.status = submissionStatusOf_(r);
    const ym = formatYearMonthValue_(r.year_month);
    if (!ym) continue;
    const key = r.staff_id + '|' + ym;
    const existing = dedupedMap[key];
    if (!existing) {
      dedupedMap[key] = r;
      continue;
    }
    const newReviewed = toIsoString_(r.reviewed_at) || '';
    const oldReviewed = toIsoString_(existing.reviewed_at) || '';
    if (newReviewed !== oldReviewed) {
      if (newReviewed > oldReviewed) dedupedMap[key] = r;
      continue;
    }
    const newSubmitted = toIsoString_(r.submitted_at) || '';
    const oldSubmitted = toIsoString_(existing.submitted_at) || '';
    if (newSubmitted !== oldSubmitted) {
      if (newSubmitted > oldSubmitted) dedupedMap[key] = r;
      continue;
    }
    if (SUBMISSION_STATUS_ORDER[r.status] > SUBMISSION_STATUS_ORDER[existing.status]) dedupedMap[key] = r;
  }
  // 絞り込みがないとき（承認の画面）は、出勤の記録があるのに提出していない人も「下書き」として入れる
  if (!status) {
    unsubmittedMonths_().forEach(function (r) {
      const key = r.staff_id + '|' + r.year_month;
      if (!dedupedMap[key]) dedupedMap[key] = r;
    });
  }
  let filtered = Object.keys(dedupedMap).map(k => dedupedMap[k]);

  if (yearMonth) {
    const targetYm = formatYearMonthValue_(yearMonth);
    filtered = filtered.filter(r => formatYearMonthValue_(r.year_month) === targetYm);
  }
  if (status) filtered = filtered.filter(r => r.status === status);
  return {
    success: true,
    data: filtered.map(r => ({
      staffId: r.staff_id,
      staffName: r.staff_name,
      yearMonth: formatYearMonthValue_(r.year_month),
      status: r.status,
      submittedAt: toIsoString_(r.submitted_at),
      reviewedAt: toIsoString_(r.reviewed_at),
      reviewedBy: r.reviewed_by,
      remarks: r.remarks,
      rejectionReason: r.rejection_reason
    }))
  };
}

/** 直近 3 か月（今月を除く）で、在籍中の人が出勤した月。提出の一覧と突き合わせて、未提出を見つける。 */
function unsubmittedMonths_() {
  const names = {};
  readSheetRows_(SHEETS.STAFF_MASTER).forEach(function (s) {
    if (s.staff_id && s.status === 'active') names[String(s.staff_id)] = s.name;
  });
  const result = [];
  let ym = todayYmd_().slice(0, 7);
  for (let n = 0; n < 3; n++) {
    ym = previousYearMonth_(ym);
    const found = {};
    readSheetRows_(attendanceSheetName_(Number(ym.slice(0, 4)), Number(ym.slice(5)))).forEach(function (r) {
      if (names[String(r.staff_id)] && r.clock_in) found[String(r.staff_id)] = true;
    });
    Object.keys(found).forEach(function (id) {
      result.push({ staff_id: id, staff_name: names[id], year_month: ym, status: 'draft', remarks: '', rejection_reason: '' });
    });
  }
  return result;
}

function handleApproveSubmission(body, session) {
  return reviewSubmission_(body, 'approved', '', session);
}

function handleRejectSubmission(body, session) {
  const reason = String(body.rejectionReason || '').trim();
  if (!reason) return { success: false, error: '差戻しの理由を入力してください' };
  return reviewSubmission_(body, 'rejected', reason, session);
}

/**
 * 提出された出勤簿を承認・差戻しする。承認済みを差し戻すことも、差し戻したものをそのまま承認することもできる
 * （本人が出し直せないときのため）。どちらも給与の確定前まで。
 */
function reviewSubmission_(body, status, rejectionReason, session) {
  const staffId = String(body.staffId || '');
  const yearMonth = formatYearMonthValue_(body.yearMonth);
  if (!staffId || !yearMonth) return { success: false, error: '必須パラメータが指定されていません' };
  const result = withDataLock_(function () {
    const current = getSubmissionStatus_(staffId, yearMonth);
    const changed = seenStatusError_(body, current, current === 'rejected' ? '差戻し' : '');
    if (changed) return { success: false, error: changed };
    if (current === status) return { success: true };
    if (['submitted', 'approved', 'rejected'].indexOf(current) === -1) {
      return { success: false, error: 'この月の出勤簿は提出されていません。画面を読み込み直してください' };
    }
    const locked = payrollLockError_(staffId, yearMonth);
    if (locked) return { success: false, error: locked };
    const waiting = readSheetRows_(SHEETS.APPLICATIONS).filter(function (a) {
      return String(a.staff_id) === staffId && isWaiting_(a) && formatDateOnly_(a.date).slice(0, 7) === yearMonth;
    });
    if (status === 'approved' && waiting.length) {
      return { success: false, error: '承認待ちの申請が ' + waiting.length + ' 件あります。先に「勤怠申請」を承認または却下してください' };
    }
    const updated = updateSubmissionRows_(staffId, yearMonth, {
      status: status,
      reviewed_at: new Date().toISOString(),
      reviewed_by: textCell_(session.name),
      rejection_reason: textCell_(rejectionReason),
    });
    return { success: true, data: { updated: updated } };
  });
  if (result.data) notifyStaffMonthlyReviewed_(staffId, yearMonth, status, rejectionReason);
  return result;
}

// ============================================================
// Password / Admin management
// ============================================================

function handleChangePassword(body) {
  const { email, oldPassword, newPassword } = body;
  if (!email || !oldPassword || !newPassword) return { success: false, error: '必須項目が入力されていません' };

  const normalized = String(email).trim().toLowerCase();
  const ctx = findUserByEmail_(normalized);
  if (!ctx) return { success: false, error: 'ユーザーが見つかりません' };

  if (!passwordMatches_(oldPassword, ctx.user)) {
    return { success: false, error: '現在のパスワードが正しくありません' };
  }

  const secret = newPassword_(newPassword); // 計算に時間がかかるので、ロックを取る前に済ませておく
  return withDataLock_(function () {
    // 確かめている間に、ほかの保存で行の内容や位置が変わっていることがあるので、読み直す
    const now = findUserByEmail_(normalized);
    if (!now || now.user.password_hash !== ctx.user.password_hash) {
      return { success: false, error: 'パスワードが、ほかの画面で変わっています。画面を読み込み直してから、もう一度お試しください' };
    }
    const headers = getHeaderRow_(now.sheet);
    const row = now.sheet.getRange(now.rowIndex, 1, 1, headers.length).getValues()[0];
    setRowValuesByColumnNames_(now.sheet, now.rowIndex, headers, row, accountCells_(secret));
    const isAdmin = now.kind === 'admin';
    return { success: true, data: { token: issueToken_(isAdmin ? now.user.admin_id : now.user.staff_id, secret.password_hash, isAdmin) } };
  });
}

/** メールアドレス（emailKey_ の形）が同じスタッフか管理者と、その行。いなければ null。 */
function findUserByEmail_(email) {
  const find = function (name, kind) {
    const sheet = getOrCreateSheet(name);
    const values = sheet.getDataRange().getValues();
    const users = values.map(function (row) { return rowToObject_(values[0], row); });
    const index = users.findIndex(function (u, i) { return i > 0 && emailKey_(u.email) === email; });
    return index === -1 ? null : { user: users[index], sheet: sheet, rowIndex: index + 1, kind: kind };
  };
  return find(SHEETS.STAFF_MASTER, 'staff') || find(SHEETS.ADMINS, 'admin');
}

function handleListAdmins() {
  const sheet = getOrCreateSheet(SHEETS.ADMINS);
  const data = sheetToObjects(sheet);
  return {
    success: true,
    data: data.map(a => ({ adminId: a.admin_id, email: a.email, name: a.name }))
  };
}

/** 管理者の氏名・メールアドレスの誤り。なければ空文字。others: ほかの管理者、currentEmail: 今のメールアドレス（新規は空）。 */
function adminInputError_(name, email, others, currentEmail) {
  const symbolError = leadingSymbolError_(name, '氏名') || leadingSymbolError_(email, 'メールアドレス');
  // すでに重なっている人の、ほかの項目だけを直せるように、変えたときだけ確かめる
  if (symbolError || !email || email === emailKey_(currentEmail)) return symbolError;
  if (hasEmail_(others, email)) return 'このメールアドレスは既に登録されています';
  return hasEmail_(readSheetRows_(SHEETS.STAFF_MASTER), email)
    ? 'このメールアドレスはスタッフとして登録されています。管理者には別のメールアドレスを使ってください'
    : '';
}

function handleCreateAdmin(body) {
  const name = String(body.name || '').trim();
  const email = emailKey_(body.email);
  if (!name || !email || !body.password) return { success: false, error: '必須項目が入力されていません' };

  const secret = newPassword_(body.password); // 計算に時間がかかるので、ロックを取る前に済ませておく
  return withDataLock_(function () {
    const sheet = getOrCreateSheet(SHEETS.ADMINS);
    const error = adminInputError_(name, email, sheetToObjects(sheet), '');
    if (error) return { success: false, error: error };

    const adminId = 'A' + String(Date.now()).slice(-6);
    sheet.appendRow(toTableRow_({ headers: getHeaderRow_(sheet) }, accountCells_(Object.assign({
      admin_id: adminId, email: email, name: name, created_at: new Date().toISOString(),
    }, secret))));
    return { success: true, data: { adminId } };
  });
}

/** session: 操作している管理者。自分のパスワードを変えたときは、そのまま使い続けられるように、新しいトークンを返す。 */
function handleUpdateAdmin(body, session) {
  if (!body.adminId) return { success: false, error: '管理者IDが指定されていません' };
  const secret = body.password ? newPassword_(body.password) : null;
  return withDataLock_(function () {
    const result = updateAdminCore_(body, secret);
    const isSelf = !!secret && !!session && session.id === String(body.adminId);
    return result.success && isSelf ? { success: true, data: { token: issueToken_(session.id, secret.password_hash, true) } } : result;
  });
}

function updateAdminCore_(body, secret) {
  const sheet = getOrCreateSheet(SHEETS.ADMINS);
  const rows = sheet.getDataRange().getValues();
  const admins = rows.slice(1).map(function (row) { return rowToObject_(rows[0], row); });
  const index = admins.findIndex(function (a) { return a.admin_id === body.adminId; });
  if (index === -1) return { success: false, error: '管理者が見つかりません' };

  const name = String(body.name || '').trim();
  const email = emailKey_(body.email);
  const error = adminInputError_(name, email, admins.filter(function (a, i) { return i !== index; }), admins[index].email);
  if (error) return { success: false, error: error };

  const values = Object.assign({}, secret);
  if (name) values.name = name;
  if (email) values.email = email;
  setRowValuesByColumnNames_(sheet, index + 2, rows[0], rows[index + 1], accountCells_(values));
  return { success: true };
}

function handleDeleteAdmin(body) {
  if (!body.adminId) return { success: false, error: '管理者IDが指定されていません' };
  return withDataLock_(function () { return deleteAdminCore_(body.adminId); });
}

function deleteAdminCore_(adminId) {
  const sheet = getOrCreateSheet(SHEETS.ADMINS);
  const rowIndex = findRowIndex(sheet, 'admin_id', adminId);
  if (rowIndex === -1) return { success: false, error: '管理者が見つかりません' };
  // パスワードのない行（シートに手で足した行）は、ログインできないので数えない
  if (!sheetToObjects(sheet).some(function (a) { return a.admin_id && a.admin_id !== adminId && a.password_hash; })) {
    return { success: false, error: '最後の管理者は削除できません（だれも管理画面に入れなくなります）' };
  }
  sheet.deleteRow(rowIndex);
  return { success: true };
}

// ============================================================
// Attendance edit history
// ============================================================

function handleGetAttendanceHistory(params) {
  const sheet = getOrCreateSheet(SHEETS.ATTENDANCE_HISTORY);
  const data = sheetToObjects(sheet);
  const { staffId, date } = params;
  let filtered = data;
  if (staffId) filtered = filtered.filter(r => r.staff_id === staffId);
  if (date) filtered = filtered.filter(r => formatDateOnly_(r.date) === date);
  return {
    success: true,
    data: filtered.map(r => ({
      date: formatDateOnly_(r.date),
      staffId: r.staff_id,
      field: r.field,
      oldValue: r.old_value == null ? '' : String(r.old_value),
      newValue: r.new_value == null ? '' : String(r.new_value),
      editedAt: toIsoString_(r.edited_at),
      editedBy: r.edited_by,
      editorRole: r.editor_role,
      reason: r.reason
    }))
  };
}

// ============================================================
// Email notifications (MailApp.sendEmail)
// ============================================================

function getAdminEmails_() {
  const sheet = getOrCreateSheet(SHEETS.ADMINS);
  const emails = sheetToObjects(sheet).map(function (a) { return a.email; }).filter(function (e) { return !!e; });
  if (emails.length === 0) Logger.log('[WARN] 管理者メールアドレスが 1 件も登録されていません。通知が届きません。');
  return emails;
}

function safeSendEmail_(to, subject, body) {
  if (!to) return false;
  try {
    // 残量チェック（MailApp は 1 日 100 通の上限あり）
    const remaining = MailApp.getRemainingDailyQuota();
    if (typeof remaining === 'number' && remaining <= 0) {
      Logger.log('[WARN] メール送信枠超過のため送信スキップ to=' + to);
      return false;
    }
  } catch (e) { /* quota 取得失敗は無視して送信を試みる */ }
  try {
    // noReply: true は Google Workspace 契約のドメインでのみ有効。個人アカウントでは無視される。
    MailApp.sendEmail({ to: to, subject: subject, body: body, noReply: true });
    return true;
  } catch (e) {
    // noReply 等のオプションで失敗するケースのため、フォールバックで再送
    try {
      MailApp.sendEmail(to, subject, body);
      return true;
    } catch (e2) {
      Logger.log('[WARN] Mail send failed to=' + to + ' err=' + (e2 && e2.message ? e2.message : e2));
      return false;
    }
  }
}

function notifyAdminsApplicationSubmitted_(staff, date, type, reason) {
  const admins = getAdminEmails_();
  if (admins.length === 0) return;
  const typeLabel = applicationTypeLabel_(type);
  const subject = '【勤怠申請】' + staff.name + ' から ' + typeLabel + ' の申請があります';
  const body = staff.name + 'さんから以下の申請が届きました。\n\n'
    + '対象日: ' + date + '\n'
    + '種別: ' + typeLabel + '\n'
    + '理由: ' + reason + '\n\n'
    + '管理画面にて承認/却下をお願いします。';
  admins.forEach(email => safeSendEmail_(email, subject, body));
}

function notifyStaffApplicationReviewed_(app, status, rejectionReason) {
  const staffSheet = getOrCreateSheet(SHEETS.STAFF_MASTER);
  const staff = sheetToObjects(staffSheet).find(s => s.staff_id === app.staff_id);
  if (!staff || !staff.email) return;
  const typeLabel = applicationTypeLabel_(app.type);
  const date = formatDateOnly_(app.date);
  const subject = '【勤怠申請】' + date + ' の' + typeLabel + 'が ' + (status === 'approved' ? '承認' : '却下') + ' されました';
  let body = staff.name + 'さん\n\n'
    + date + ' の' + typeLabel + '申請が ' + (status === 'approved' ? '承認' : '却下') + ' されました。\n';
  if (status === 'rejected' && rejectionReason) {
    body += '\n却下理由: ' + rejectionReason + '\n';
  }
  safeSendEmail_(staff.email, subject, body);
}

function notifyAdminsMonthlySubmitted_(staff, yearMonth) {
  const admins = getAdminEmails_();
  if (admins.length === 0) return;
  const subject = '【月次提出】' + staff.name + ' が ' + yearMonth + ' の勤怠を提出しました';
  const body = staff.name + 'さんが ' + yearMonth + ' の勤怠を提出しました。管理画面で確認してください。';
  admins.forEach(email => safeSendEmail_(email, subject, body));
}

function notifyStaffMonthlyReviewed_(staffId, yearMonth, status, rejectionReason) {
  const staffSheet = getOrCreateSheet(SHEETS.STAFF_MASTER);
  const staff = sheetToObjects(staffSheet).find(s => String(s.staff_id) === String(staffId));
  if (!staff || !staff.email) return;
  const subject = '【月次勤怠】' + yearMonth + ' が ' + (status === 'approved' ? '確定' : '差し戻し') + ' されました';
  let body = staff.name + 'さん\n\n' + yearMonth + ' の勤怠が ' + (status === 'approved' ? '確定' : '差し戻し') + ' されました。\n';
  if (status === 'rejected' && rejectionReason) {
    body += '\n差戻理由: ' + rejectionReason + '\n再編集後に再提出してください。\n';
  }
  safeSendEmail_(staff.email, subject, body);
}

const APPLICATION_TYPE_LABELS = {
  late_arrival: '遅刻',
  early_leave: '早退',
  overtime: '残業',
  absence: '欠勤',
  extra_work: 'シフト外勤務',
  shift_change: '時刻変更',
  break_deviation: '休憩相違'
};

function applicationTypeLabel_(type) {
  return APPLICATION_TYPE_LABELS[type] || type;
}

// ============================================================
// 月初の提出期限リマインドメール（出勤簿・希望休）
// ============================================================

/**
 * 在籍スタッフ全員に、その月の提出期限を案内するメールを送る。
 *  - 出勤簿: 前月分を当月 7 日までに提出（前月に出勤の記録があり、まだ提出していない人だけ。給与が確定した後は送らない）
 *  - 希望休: 翌々月分を当月 7 日までに提出
 * 毎月 1 日のトリガーから呼ばれる想定だが、メニューから手動実行も可能。
 * 戻り値: { sent: number, skipped: number }
 */
function sendMonthlyDeadlineReminders_() {
  const now = new Date();
  const curYm = Utilities.formatDate(now, scriptTimeZone_(), 'yyyy-MM');
  const ymMatch = curYm.match(/^(\d{4})-(\d{2})$/);
  const curYear = parseInt(ymMatch[1], 10);
  const curMonth = parseInt(ymMatch[2], 10);

  const prevYm = previousYearMonth_(curYm); // 出勤簿の対象（前月）
  // 希望休の対象（翌々月）: shiftRequestDeadline_(対象月) が当月 7 日になる対象月
  let nnY = curYear;
  let nnM = curMonth + 2;
  while (nnM > 12) { nnM -= 12; nnY += 1; }
  const shiftTargetYm = nnY + '-' + String(nnM).padStart(2, '0');

  const deadlineDay = MONTHLY_SUBMISSION_DEADLINE_DAY;
  const attendanceDeadline = curYm + '-' + String(deadlineDay).padStart(2, '0');
  const shiftDeadline = shiftRequestDeadline_(shiftTargetYm); // = 当月 7 日

  const staffSheet = getOrCreateSheet(SHEETS.STAFF_MASTER);
  const staffList = sheetToObjects(staffSheet).filter(function (s) {
    return s.status !== 'inactive' && !!s.email;
  });

  const subject = '【提出期限のお知らせ】出勤簿・希望休（' + curMonth + '月）';
  const submissions = readSheetRows_(SHEETS.SUBMISSIONS);
  let sent = 0;
  let skipped = 0;
  staffList.forEach(function (staff) {
    const submission = getBestSubmissionRecord_(staff.staff_id, prevYm, submissions);
    const submitted = !!submission && (submission.status === 'submitted' || submission.status === 'approved');
    const toSubmit = !submitted && hasAttendanceInMonth_(staff.staff_id, prevYm) && !payrollLockError_(staff.staff_id, prevYm);
    const body = staff.name + 'さん\n\n'
      + 'いつもお疲れさまです。\n今月の提出期限をお知らせします。\n\n'
      + (!toSubmit ? '' : '■ 出勤簿（' + prevYm + ' 分）\n'
        + '　提出期限: ' + attendanceDeadline + ' まで\n\n')
      + '■ 希望休（' + shiftTargetYm + ' 分）\n'
      + '　提出期限: ' + shiftDeadline + ' まで\n\n'
      + 'お時間あるときに、アプリからご提出いただけますと幸いです。';
    const ok = safeSendEmail_(staff.email, subject, body);
    if (ok) sent++; else skipped++;
  });

  Logger.log('sendMonthlyDeadlineReminders_: sent=' + sent + ' skipped=' + skipped);
  return { sent: sent, skipped: skipped };
}

/**
 * 毎月 1 日 8 時台に sendMonthlyDeadlineReminders_ を実行する
 * 時刻ベーストリガーを登録する（重複登録は防止）。
 */
function installMonthlyReminderTrigger_() {
  const handler = 'monthlyDeadlineReminderTrigger';
  const existing = ScriptApp.getProjectTriggers();
  for (let i = 0; i < existing.length; i++) {
    if (existing[i].getHandlerFunction() === handler) {
      ScriptApp.deleteTrigger(existing[i]); // 重複を避けるため一旦削除して作り直す
    }
  }
  ScriptApp.newTrigger(handler)
    .timeBased()
    .onMonthDay(1)
    .atHour(8)
    .create();
  return true;
}

// トリガーから呼ばれるエントリポイント
function monthlyDeadlineReminderTrigger() {
  try {
    sendMonthlyDeadlineReminders_();
  } catch (e) {
    Logger.log('monthlyDeadlineReminderTrigger failed: ' + (e && e.message ? e.message : e));
  }
}

// ============================================================
// 出勤簿シート（出勤簿_氏名_年月）の自動再生成（約 10 分ごと・変更分のみ）
//
//   以前は打刻・保存のたびに同期で作り直しており、大量の書式操作が応答時間に
//   乗って「打刻が遅い」主因になっていた。出勤簿シートは表示・社労士提出用の
//   派生データで、アプリの画面は元データ（勤怠_YYYYMM）を直接読むため、
//   作り直しを打刻から切り離しても画面の表示には影響しない。
//
//   仕組み:
//   1. 勤怠を書き換えたリクエストは markAttendanceLogDirty_ で
//      「スタッフ × 年月 の作り直しが必要」とスクリプトプロパティに記録する。
//      （記録は 1 件 1 キー。同時に複数のリクエストが記録しても取りこぼさない）
//   2. 10 分ごとのトリガー attendanceLogRebuildTrigger が、記録のある分だけ作り直す。
//      作り直す前に記録を消す（作り直し中に新しい変更があれば記録が再作成され、
//      次の回で再度作り直される）。失敗したら記録を戻して次の回に再試行する。
//   3. 安全網として 1 日 1 回（深夜 2 時以降の最初の回）、過去 1 年の全員分を作り直す
//      （スプレッドシートやシフト表を直接編集した場合などの反映用）。
//      出勤簿の様式（ATTENDANCE_LOG_LAYOUT）が変わったときは、過去の月もすべて作り直す。
//   4. トリガーは初回の記録時に自動で 1 つだけ設置する。設置できなかった場合は
//      そのリクエストの中で従来どおり同期で作り直す（出勤簿が古いまま残らないように）。
// ============================================================

const ATTENDANCE_LOG_DIRTY_PREFIX = 'LOGDIRTY|';
const ATTENDANCE_LOG_TRIGGER_HANDLER = 'attendanceLogRebuildTrigger';
const ATTENDANCE_LOG_TRIGGER_MINUTES = 10;
const ATTENDANCE_LOG_TRIGGER_CACHE_KEY = 'attlogtrigger:ok:v1';
const ATTENDANCE_LOG_FULL_REFRESH_PROP = 'LOG_FULL_REFRESH_DATE';
const ATTENDANCE_LOG_FULL_REFRESH_HOUR = 2; // 深夜 2 時以降の最初の回で 1 日 1 回
// 出勤簿シートの様式の版。列や計算を変えたら増やす（過去の月の出勤簿も、次の回で作り直される）
const ATTENDANCE_LOG_LAYOUT = '2';
const ATTENDANCE_LOG_LAYOUT_PROP = 'LOG_LAYOUT';
// 1 回のトリガー実行の時間上限（GAS の 6 分制限より十分短く）。残りは次の回へ回す。
const ATTENDANCE_LOG_TRIGGER_BUDGET_MS = 4 * 60 * 1000;

/**
 * 出勤簿シートの作り直しが必要なことを記録する（勤怠を書き換えた直後に呼ぶ）。
 * 書き込みを確定させてから記録するので、トリガーが古いデータで作り直すことはない。
 * 記録やトリガー設置に失敗した場合は、その場で同期で作り直す（従来どおりの動作）。
 * withDataLock_ の中で呼ぶと、ロックを外した後に実行する。
 *  isAttendance: 打刻・勤怠を変えたとき true。前に勤めていた月の出勤簿は、その月の勤怠を直したときだけ作り直す（isPastEmploymentLog_）
 */
function markAttendanceLogDirty_(staffId, yearMonth, isAttendance) {
  if (!staffId || !yearMonth) return;
  if (LOG_DIRTY_QUEUE_) {
    LOG_DIRTY_QUEUE_.push([staffId, yearMonth, isAttendance]);
    return;
  }
  let months = [yearMonth];
  try {
    // 月初の週の残業（週 44 時間超）は前月の勤怠も使って決まるので、翌月の勤怠があれば翌月分も作り直す
    const next = addMonthsLegal_(yearMonth + '-01', 1).slice(0, 7);
    if (getSpreadsheet().getSheetByName(attendanceSheetName_(Number(next.slice(0, 4)), Number(next.slice(5))))) months.push(next);
    const staff = yearMonth >= todayYmd_().slice(0, 7) ? null
      : readSheetRows_(SHEETS.STAFF_MASTER).find(function (s) { return String(s.staff_id) === String(staffId); });
    if (staff) months = months.filter(function (ym) { return (isAttendance && ym === yearMonth) || !isPastEmploymentLog_(staff, ym); });
  } catch (e) {
    Logger.log('markAttendanceLogDirty_: ' + (e && e.message ? e.message : e)); // 調べられなければ、そのまま作り直す
  }
  if (!months.length) return;
  try {
    // このリクエストで行った書き込みを確定させてから記録する
    SpreadsheetApp.flush();
    const props = PropertiesService.getScriptProperties();
    months.forEach(function (ym) {
      props.setProperty(ATTENDANCE_LOG_DIRTY_PREFIX + staffId + '|' + ym, String(Date.now()));
    });
    if (ensureAttendanceLogTrigger_()) return;
  } catch (e) {
    Logger.log('markAttendanceLogDirty_ failed: ' + (e && e.message ? e.message : e));
  }
  // フォールバック: トリガーを使えない場合は従来どおり同期で作り直す
  months.forEach(function (ym) {
    try {
      rebuildAttendanceLogSheet_(staffId, ym);
    } catch (e2) {
      Logger.log('rebuildAttendanceLogSheet failed (fallback): ' + (e2 && e2.message ? e2.message : e2));
    }
  });
}

/**
 * 10 分ごとのトリガーが設置済みであることを保証する。設置済みなら true。
 * 毎回トリガー一覧を取得すると遅いため、確認できたら 6 時間は CacheService に記録して省略する。
 */
function ensureAttendanceLogTrigger_() {
  const cache = CacheService.getScriptCache();
  try {
    if (cache.get(ATTENDANCE_LOG_TRIGGER_CACHE_KEY) === '1') return true;
  } catch (e) { /* キャッシュが使えない場合は下で確認する */ }

  const remember = function () {
    try { cache.put(ATTENDANCE_LOG_TRIGGER_CACHE_KEY, '1', 6 * 60 * 60); } catch (e) { /* ignore */ }
    return true;
  };
  if (hasAttendanceLogTrigger_()) return remember();

  // 未設置のときだけロックを取って設置する（同時に複数のリクエストが設置して
  // 重複しないように）。設置済みの確認ではロックを取らないので、作り直し処理が
  // ロックを持っていても打刻が待たされることはない。
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return false;
  try {
    if (!hasAttendanceLogTrigger_()) {
      ScriptApp.newTrigger(ATTENDANCE_LOG_TRIGGER_HANDLER)
        .timeBased()
        .everyMinutes(ATTENDANCE_LOG_TRIGGER_MINUTES)
        .create();
    }
    return remember();
  } finally {
    try { lock.releaseLock(); } catch (e) { /* ignore */ }
  }
}

function hasAttendanceLogTrigger_() {
  const triggers = ScriptApp.getProjectTriggers();
  for (let i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === ATTENDANCE_LOG_TRIGGER_HANDLER) return true;
  }
  return false;
}

/**
 * 10 分ごとのトリガーから呼ばれる。作り直しが必要と記録された分だけ出勤簿シートを作り直す。
 */
function attendanceLogRebuildTrigger() {
  // 有給の付与日・時効の日が来ていれば反映する（1 日 1 回。下のロックを取る前に行う）
  try {
    ensurePaidLeaveGrantsCurrent_();
  } catch (e) {
    Logger.log('attendanceLogRebuildTrigger: paid leave grants failed: ' + (e && e.message ? e.message : e));
  }
  // シフト表の「有給」を有給の記録に反映する（10 分ごと）
  try {
    ensureShiftPaidLeaveSynced_(true);
  } catch (e) {
    Logger.log('attendanceLogRebuildTrigger: shift paid leave sync failed: ' + (e && e.message ? e.message : e));
  }
  const lock = LockService.getScriptLock();
  // 「出勤簿を再生成（今すぐ）」などが実行中なら、今回は何もせず次の回に任せる
  if (!lock.tryLock(1000)) return;
  const startedAt = Date.now();
  let rebuilt = 0;
  try {
    queueDailyAttendanceLogRefresh_();
    const props = PropertiesService.getScriptProperties();
    const all = props.getProperties();
    const keys = Object.keys(all).filter(function (k) { return k.indexOf(ATTENDANCE_LOG_DIRTY_PREFIX) === 0; });
    for (let i = 0; i < keys.length; i++) {
      if (Date.now() - startedAt > ATTENDANCE_LOG_TRIGGER_BUDGET_MS) break; // 残りは次の回
      const key = keys[i];
      const parts = key.split('|'); // [prefix, staffId, yearMonth]
      if (parts.length !== 3) { props.deleteProperty(key); continue; }
      // 作り直す前に記録を消す（作り直し中に新しい変更があれば記録が再作成される）
      props.deleteProperty(key);
      try {
        rebuildAttendanceLogSheet_(parts[1], parts[2]);
        rebuilt++;
      } catch (e) {
        // 失敗したら記録を戻して次の回に再試行する
        props.setProperty(key, String(Date.now()));
        Logger.log('attendanceLogRebuildTrigger: rebuild failed for ' + parts[1] + '/' + parts[2] + ': ' + (e && e.message ? e.message : e));
      }
    }
    if (rebuilt > 0) Logger.log('attendanceLogRebuildTrigger: rebuilt ' + rebuilt + ' sheet(s)');
  } catch (e) {
    Logger.log('attendanceLogRebuildTrigger failed: ' + (e && e.message ? e.message : e));
  } finally {
    try { lock.releaseLock(); } catch (e) { /* ignore */ }
  }
}

/**
 * 安全網: 1 日 1 回（深夜 2 時以降の最初の回）、過去 1 年の全員分を「作り直しが必要」として記録する。
 * スプレッドシートやシフト表を直接編集した場合などの反映用。様式が変わったときは、勤怠のあるすべての月。
 */
function queueDailyAttendanceLogRefresh_() {
  const today = todayYmd_();
  const hour = parseInt(Utilities.formatDate(new Date(), scriptTimeZone_(), 'H'), 10);
  const props = PropertiesService.getScriptProperties();
  const layoutChanged = props.getProperty(ATTENDANCE_LOG_LAYOUT_PROP) !== ATTENDANCE_LOG_LAYOUT;
  const daily = hour >= ATTENDANCE_LOG_FULL_REFRESH_HOUR && props.getProperty(ATTENDANCE_LOG_FULL_REFRESH_PROP) !== today;
  if (!layoutChanged && !daily) return;

  const oldest = (Number(today.slice(0, 4)) - 1) + today.slice(4, 7);
  const staff = readSheetRows_(SHEETS.STAFF_MASTER).filter(function (s) { return s.staff_id; });
  attendanceMonths_().filter(function (ym) { return layoutChanged || ym >= oldest; }).forEach(function (ym) {
    staff.forEach(function (s) {
      if (!isPastEmploymentLog_(s, ym)) props.setProperty(ATTENDANCE_LOG_DIRTY_PREFIX + s.staff_id + '|' + ym, String(Date.now()));
    });
  });
  props.setProperty(ATTENDANCE_LOG_LAYOUT_PROP, ATTENDANCE_LOG_LAYOUT);
  if (daily) props.setProperty(ATTENDANCE_LOG_FULL_REFRESH_PROP, today);
}

/**
 * 入社日の月より前の、すでにある出勤簿シートか。退職した人がまた入社したときの、前に勤めていた月の記録なので、
 * 全員分をまとめて作り直すときは、そのまま残す（その月の打刻・勤怠を変えたときは作り直す）。
 */
function isPastEmploymentLog_(staff, yearMonth) {
  return toYmdString_(staff.hire_date).slice(0, 7) > yearMonth
    && !!getSpreadsheet().getSheetByName(attendanceLogSheetName_(staff.name, yearMonth));
}

/** 勤怠シートのある月（'YYYY-MM'）。 */
function attendanceMonths_() {
  return getSpreadsheet().getSheets()
    .map(function (s) { return s.getName().match(/^勤怠_(\d{4})(\d{2})$/); })
    .filter(Boolean)
    .map(function (m) { return m[1] + '-' + m[2]; });
}

// メニュー: 出勤簿の自動更新（10 分ごと）トリガーを手動で設置する。
// 通常は最初の打刻時に自動で設置されるので、操作は不要。動作確認・再設置用。
function menuInstallAttendanceLogTrigger() {
  const ui = SpreadsheetApp.getUi();
  try {
    try { CacheService.getScriptCache().remove(ATTENDANCE_LOG_TRIGGER_CACHE_KEY); } catch (e) { /* ignore */ }
    const ok = ensureAttendanceLogTrigger_();
    if (!ok) throw new Error('他の処理が実行中のため設置できませんでした。少し待ってからもう一度お試しください。');
    ui.alert('出勤簿の自動更新を設定しました',
      '打刻や出勤簿の修正があったスタッフの出勤簿シートを、約 ' + ATTENDANCE_LOG_TRIGGER_MINUTES + ' 分ごとに自動で最新化します。\n\n' +
      '（すぐに反映したい場合は「出勤簿を再生成（今すぐ）」をご利用ください）',
      ui.ButtonSet.OK);
  } catch (e) {
    ui.alert('設定に失敗しました', String(e && e.message ? e.message : e), ui.ButtonSet.OK);
  }
}

// メニュー: 月初リマインドトリガーを登録
function menuInstallMonthlyReminder() {
  const ui = SpreadsheetApp.getUi();
  try {
    installMonthlyReminderTrigger_();
    ui.alert('提出期限リマインド設定',
      '毎月 1 日 朝 8 時台に、在籍スタッフ全員へ出勤簿・希望休の提出期限メールを送る設定を登録しました。',
      ui.ButtonSet.OK);
  } catch (e) {
    ui.alert('設定に失敗しました', String(e && e.message ? e.message : e), ui.ButtonSet.OK);
  }
}

// メニュー: 今すぐ提出期限リマインドメールを送る（テスト/手動用）
function menuSendDeadlineRemindersNow() {
  const ui = SpreadsheetApp.getUi();
  try {
    const res = sendMonthlyDeadlineReminders_();
    ui.alert('リマインドメール送信完了',
      '送信: ' + res.sent + ' 件 / スキップ: ' + res.skipped + ' 件',
      ui.ButtonSet.OK);
  } catch (e) {
    ui.alert('送信に失敗しました', String(e && e.message ? e.message : e), ui.ButtonSet.OK);
  }
}

// ============================================================
// Misc helpers
// ============================================================

function safeJsonParse_(s) {
  if (!s) return null;
  try { return JSON.parse(String(s)); } catch (e) { return null; }
}

/**
 * onOpen: スプレッドシート起動時にメニューを追加
 */
function onOpen() {
  const ui = SpreadsheetApp.getUi();
  ui.createMenu('勤怠管理')
    .addItem('コードのバージョンを確認', 'menuShowCodeVersion')
    .addItem('次の月のシフト表を作成（まだない月）', 'menuGenerateNextMonthShift')
    .addItem('出勤簿を再生成（今すぐ）', 'menuRebuildAttendanceLogs')
    .addItem('出勤簿の自動更新（約10分ごと）を設定', 'menuInstallAttendanceLogTrigger')
    .addItem('有給の自動付与を今すぐ反映', 'menuProcessPaidLeaveGrants')
    .addItem('シフト表の「有給」を今すぐ反映', 'menuSyncShiftPaidLeave')
    .addItem('シート構造を最新化（出勤簿再生成・JSON 解体・日本語化）', 'menuMigrateSheetNames')
    .addSeparator()
    .addItem('提出期限リマインドを毎月1日に自動送信する設定', 'menuInstallMonthlyReminder')
    .addItem('提出期限リマインドを今すぐ送信', 'menuSendDeadlineRemindersNow')
    .addSeparator()
    .addItem('最初の管理者を追加（管理者がいないときだけ）', 'menuAddFirstAdmin')
    .addItem('システム初期化', 'setupSystem')
    .addToUi();
}

/**
 * メニュー: いま Apps Script に反映されているコードのバージョンを表示する。
 * このダイアログに最新版（CODE_VERSION）が出れば、コードは正しく反映済み。
 * メニュー項目自体が出てこない場合は、コードを貼り付けて保存→ページ再読込が必要。
 */
function menuShowCodeVersion() {
  SpreadsheetApp.getUi().alert(
    'コードのバージョン',
    '現在反映されているコード: ' + CODE_VERSION +
    '\n\nこの表示が出ていれば、最新コードは正しく保存されています。' +
    '\n出勤簿シートは約 10 分ごとに自動で作り直されます（すぐに反映したいときは「出勤簿を再生成（今すぐ）」）。',
    SpreadsheetApp.getUi().ButtonSet.OK
  );
}

/**
 * メニュー: 出勤簿シートだけを再生成する（シート構造変更や移行は行わない軽量版）。
 * 全スタッフ × 全 勤怠_YYYYMM の組み合わせで再構築する。
 */
function menuRebuildAttendanceLogs() {
  const ui = SpreadsheetApp.getUi();
  try {
    const sheets = rebuildAllAttendanceLogs_();
    ui.alert('出勤簿を再生成しました', sheets.length + ' 枚のシートを生成/更新しました。\n（元の 勤怠_YYYYMM シートは非表示化されています）', ui.ButtonSet.OK);
  } catch (e) {
    ui.alert('再生成に失敗しました', String(e && e.message ? e.message : e), ui.ButtonSet.OK);
  }
}

/**
 * 旧英名シートを日本語名にリネームする移行ヘルパ。
 *  - 固定シート: スタッフマスター / 管理者 / 有給休暇 / 保険料率 / 標準報酬月額 /
 *               勤怠申請 / 月次提出 / 編集履歴 / 希望休申請
 *  - 月次シート: 勤怠_YYYYMM / 給与_YYYYMM / 税額_YYYYMM / 歩合_YYYYMM / シフト_YYYYMM
 *
 * すでに日本語名のシートが存在する場合はリネームしない（重複を作らない）。
 * Idempotent なので何度呼んでも安全。
 */
function migrateSheetNames() {
  const ss = getSpreadsheet();
  const renamed = [];

  // 固定シート
  Object.keys(LEGACY_SHEET_NAME_MAP).forEach(function (oldName) {
    const newName = LEGACY_SHEET_NAME_MAP[oldName];
    const oldSheet = ss.getSheetByName(oldName);
    const newSheet = ss.getSheetByName(newName);
    if (oldSheet && !newSheet) {
      try {
        oldSheet.setName(newName);
        renamed.push(oldName + ' → ' + newName);
      } catch (e) {
        Logger.log('rename failed: ' + oldName + ' → ' + newName + ' / ' + e.message);
      }
    }
  });

  // 月次シート（プレフィックスのマッピング）
  const monthlyPrefix = [
    ['attendance_', '勤怠_'],
    ['salary_', '給与_'],
    ['tax_manual_', '税額_'],
    ['incentive_', '歩合_'],
    ['shift_', 'シフト_'],
  ];
  const allSheets = ss.getSheets();
  for (let i = 0; i < allSheets.length; i++) {
    const s = allSheets[i];
    const name = s.getName();
    for (let j = 0; j < monthlyPrefix.length; j++) {
      const oldP = monthlyPrefix[j][0];
      const newP = monthlyPrefix[j][1];
      if (name.indexOf(oldP) === 0) {
        const suffix = name.slice(oldP.length);
        if (/^\d{6}$/.test(suffix)) {
          const newName = newP + suffix;
          if (!ss.getSheetByName(newName)) {
            try {
              s.setName(newName);
              renamed.push(name + ' → ' + newName);
            } catch (e) {
              Logger.log('monthly rename failed: ' + name + ' / ' + e.message);
            }
          }
          break;
        }
      }
    }
  }

  // 全シートのヘッダー行も日本語化（idempotent）
  const headerMigrated = [];
  const allAfterRename = ss.getSheets();
  for (let i = 0; i < allAfterRename.length; i++) {
    const s = allAfterRename[i];
    if (migrateHeaderRow_(s)) {
      headerMigrated.push(s.getName());
    }
  }

  // 希望休申請シートを行ベース形式に変換（1 行 = 1 日）。idempotent。
  const shiftRequestRebuilt = ensureShiftRequestsRowBased_(ss.getSheetByName(SHEETS.SHIFT_REQUESTS));
  // 勤怠申請シートの details_json を個別列へ展開。idempotent。
  const applicationsFlattened = ensureApplicationsFlatColumns_();
  // 編集履歴の field 列を日本語に
  const historyLocalized = localizeAttendanceHistoryFields_();
  const enumLocalized = localizeExistingEnumValues_();
  // 出勤簿（1 スタッフ×1 月）ビューシートを再構築し、元の月次シートを非表示化
  const attendanceLogs = rebuildAllAttendanceLogs_();

  return {
    success: true,
    renamed: renamed,
    headerMigrated: headerMigrated,
    shiftRequestRebuilt: shiftRequestRebuilt,
    applicationsFlattened: applicationsFlattened,
    historyLocalized: historyLocalized,
    enumLocalized: enumLocalized,
    attendanceLogs: attendanceLogs,
  };
}

/**
 * 勤怠申請シートを「details_json 1 列」から「予定開始/予定終了/...」の
 * 個別列に展開する移行ヘルパ。idempotent。
 * - details_json / details_summary 列が残っていれば削除
 * - 必要な新スキーマ列を追加
 * - 既存行の JSON を解体して各列へ書き戻し
 */
function ensureApplicationsFlatColumns_() {
  const ss = getSpreadsheet();
  const sheet = ss.getSheetByName(SHEETS.APPLICATIONS);
  if (!sheet) return { converted: false, rowsConverted: 0 };
  const lastCol = sheet.getLastColumn();
  if (lastCol < 1) return { converted: false, rowsConverted: 0 };
  const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  const djIdx = findHeaderIndex_(headers, 'details_json');
  const dsIdx = findHeaderIndex_(headers, 'details_summary');
  // 既に新スキーマ（details_json 列なし）の場合は何もしない
  if (djIdx === -1 && dsIdx === -1) return { converted: false, rowsConverted: 0 };

  // 旧データを読み込み（行→オブジェクト）
  const lastRow = sheet.getLastRow();
  const oldRows = (lastRow >= 2) ? sheet.getRange(2, 1, lastRow - 1, lastCol).getValues() : [];
  const idIdx = findHeaderIndex_(headers, 'id');
  const sIdx = findHeaderIndex_(headers, 'staff_id');
  const snIdx = findHeaderIndex_(headers, 'staff_name');
  const dIdx = findHeaderIndex_(headers, 'date');
  const tIdx = findHeaderIndex_(headers, 'type');
  const rIdx = findHeaderIndex_(headers, 'reason');
  const stIdx = findHeaderIndex_(headers, 'status');
  const subIdx = findHeaderIndex_(headers, 'submitted_at');
  const ratIdx = findHeaderIndex_(headers, 'reviewed_at');
  const rbyIdx = findHeaderIndex_(headers, 'reviewed_by');
  const rjIdx = findHeaderIndex_(headers, 'rejection_reason');

  const newSchema = [
    'id', 'staff_id', 'staff_name', 'date', 'type', 'reason',
    'reason_type', 'planned_start', 'planned_end', 'actual_start', 'actual_end',
    'planned_break_min', 'actual_break_min', 'overtime_min',
    'status', 'submitted_at', 'reviewed_at', 'reviewed_by', 'rejection_reason'
  ];

  const records = oldRows.map(function (row) {
    const details = safeJsonParse_(row[djIdx]) || {};
    return {
      id: idIdx !== -1 ? row[idIdx] : '',
      staff_id: sIdx !== -1 ? row[sIdx] : '',
      staff_name: snIdx !== -1 ? row[snIdx] : '',
      date: dIdx !== -1 ? formatDateOnly_(row[dIdx]) : '',
      type: tIdx !== -1 ? row[tIdx] : '',
      reason: rIdx !== -1 ? row[rIdx] : '',
      reason_type: details.reasonType ? localizeEnumValue_(details.reasonType) : '',
      planned_start: details.plannedStart || '',
      planned_end: details.plannedEnd || '',
      actual_start: details.actualStart || '',
      actual_end: details.actualEnd || '',
      planned_break_min: (details.plannedBreak !== undefined && details.plannedBreak !== null) ? Number(details.plannedBreak) : '',
      actual_break_min: (details.actualBreak !== undefined && details.actualBreak !== null) ? Number(details.actualBreak) : '',
      overtime_min: (details.overtimeMinutes !== undefined && details.overtimeMinutes !== null) ? Number(details.overtimeMinutes) : '',
      status: stIdx !== -1 ? row[stIdx] : '',
      submitted_at: subIdx !== -1 ? row[subIdx] : '',
      reviewed_at: ratIdx !== -1 ? row[ratIdx] : '',
      reviewed_by: rbyIdx !== -1 ? row[rbyIdx] : '',
      rejection_reason: rjIdx !== -1 ? row[rjIdx] : '',
    };
  });

  // 書き込み用の全データ（ヘッダー + データ）をメモリ上で完全に組み立てる。
  // ここまでで例外が出れば「クリアする前に」止まるため、シート内容は無傷で保たれる。
  const headersRow = localizeHeaders_(newSchema);
  const valuesRows = records.map(function (r) {
    return newSchema.map(function (key) {
      if (ENUM_COLUMNS[key]) return localizeEnumValue_(r[key]);
      return r[key] != null ? r[key] : '';
    });
  });

  // 列数を先に確保
  if (sheet.getMaxColumns() < newSchema.length) {
    sheet.insertColumnsAfter(sheet.getMaxColumns(), newSchema.length - sheet.getMaxColumns());
  }
  // クリア → 書込（できるだけ短時間で）
  sheet.getRange(1, 1, Math.max(1, lastRow), Math.max(lastCol, newSchema.length)).clearContent();
  const allRows = [headersRow].concat(valuesRows);
  sheet.getRange(1, 1, allRows.length, newSchema.length).setValues(allRows);
  return { converted: true, rowsConverted: records.length };
}

/**
 * 編集履歴シートの「フィールド」列に英語キー (clock_in 等) が残っていれば
 * 日本語ラベルに置き換える。idempotent。
 */
function localizeAttendanceHistoryFields_() {
  const ss = getSpreadsheet();
  const sheet = ss.getSheetByName(SHEETS.ATTENDANCE_HISTORY);
  if (!sheet) return { converted: 0 };
  const lastCol = sheet.getLastColumn();
  const lastRow = sheet.getLastRow();
  if (lastCol < 1 || lastRow < 2) return { converted: 0 };
  const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  const fIdx = findHeaderIndex_(headers, 'field');
  if (fIdx === -1) return { converted: 0 };
  const range = sheet.getRange(2, fIdx + 1, lastRow - 1, 1);
  const values = range.getValues();
  let converted = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i][0];
    if (typeof v !== 'string' || !v) continue;
    const ja = HEADER_LABELS[v];
    if (ja && v !== ja) {
      values[i][0] = ja;
      converted++;
    }
  }
  if (converted > 0) range.setValues(values);
  return { converted: converted };
}

// =====================================================================
// 出勤簿（per-staff × per-month）ビューシート
// =====================================================================
// 1 スタッフ × 1 月で 1 枚のシートを生成し、日次の勤怠を表示する（社労士への提出にも使う）。
// 元データは 勤怠_YYYYMM・シフト表・申請・有給（変更しない）。
// 残業・深夜・備考は給与計算（Payroll.gs）と同じ関数で決めるので、給与と食い違わない。
// シート名: 出勤簿_<氏名>_<YYYY-MM>
// =====================================================================

function attendanceLogSheetName_(name, yearMonth) {
  const safe = String(name || '').replace(/[\/\\?*\[\]:]/g, '_');
  return '出勤簿_' + safe + '_' + yearMonth;
}

/**
 * 出勤簿シートに書く値を組み立てる（書き込みはしない）。
 * 戻り値: { meta: 1 行目, days: 日ごとの行, sum: 合計の行, notes: 表の下に書く説明,
 *           empty: 日ごとに「何も書くことがない」か, hasData: 1 日でも記録があるか }
 */
function buildAttendanceLog_(src, staff) {
  const settings = src.settings;
  const variableHours = !!settings && settings.variableHours;
  const allDays = buildWorkDays_(src, staff);
  classifyWorkDays_(allDays, variableHours);

  // 時間は「1 日 = 1」の数値で書き、[h]:mm の書式で表示する
  //（「176:00」のような文字列で書くと、シートが時刻に変えて 24 時間で繰り返してしまうため）
  const fraction = function (minutes) { return minutes / 1440; };
  const total = { days: 0, leave: 0, absence: 0, am: 0, pm: 0, work: 0, overtime: 0, legalHoliday: 0, night: 0, planned: 0 };
  const empty = [];
  const rows = allDays.filter(function (d) { return d.inMonth; }).map(function (d) {
    const j = judgeWorkDay_(d);
    const spans = d.clockIn && d.clockOut && !d.timeError ? workSpans_(d.clockIn, d.clockOut, d.breakMinutes) : [];
    // 午前・午後に分けられない日（休憩が出勤の 4 時間後からに収まらない日も）は、休憩を引いた時間をそのまま書く
    const am = spans.length === 1 ? d.workMinutes : (spans[0] ? spans[0][1] - spans[0][0] : 0);
    const pm = spans[1] ? spans[1][1] - spans[1][0] : 0;
    const legalHoliday = d.legalHoliday ? d.workMinutes : 0;
    const notes = j.notes.slice();
    if (j.extra > 0) notes.push('所定外' + j.extra + '分');
    if (d.clockOut && d.clockOut < d.clockIn && !d.timeError) notes.push('退勤は翌日');
    if (d.remarks) notes.push('「' + d.remarks + '」');
    j.issues.filter(isError_).forEach(function (x) { notes.push('要確認: ' + x.text); });

    total.days += d.workMinutes > 0 ? 1 : 0;
    total.leave += d.employed && d.paidLeave ? 1 : 0;
    total.absence += j.absence > 0 ? 1 : 0;
    total.am += am;
    total.pm += pm;
    total.work += d.workMinutes;
    total.overtime += d.overtime;
    total.legalHoliday += legalHoliday;
    total.night += d.nightMinutes;
    total.planned += j.planned;
    empty.push(!d.clockIn && !d.clockOut && !d.workMinutes && !notes.length);
    return [
      shortDate_(d.date), ['日', '月', '火', '水', '木', '金', '土'][d.weekday],
      spans[0] ? formatMinutesToHHMM_(spans[0][0]) : d.clockIn, spans[0] ? formatMinutesToHHMM_(spans[0][1]) : '', fraction(am),
      spans[1] ? formatMinutesToHHMM_(spans[1][0]) : '', spans[1] ? formatMinutesToHHMM_(spans[1][1]) : (spans[0] ? '' : d.clockOut), fraction(pm),
      fraction(d.workMinutes), fraction(d.workMinutes - d.overtime - legalHoliday), fraction(d.overtime), fraction(d.nightMinutes),
      notes.join('・'),
    ];
  });

  const hasShift = src.shifts.some(function (s) {
    return String(s.staffId) === String(staff.staff_id) && s.date.slice(0, 7) === src.ym;
  });
  return {
    meta: ['年', src.year, '月', src.month, '氏名', staff.name, '所定労働時間', hasShift ? fraction(total.planned) : 'シフト未登録',
      '有給', total.leave + '日', '欠勤', total.absence + '日', ''],
    days: rows,
    sum: ['合計', total.days + '日', '', '', fraction(total.am), '', '', fraction(total.pm),
      fraction(total.work), fraction(total.work - total.overtime - total.legalHoliday), fraction(total.overtime), fraction(total.night),
      total.legalHoliday ? '法定休日労働 ' + formatMinutesAsHHMM_(total.legalHoliday) : ''],
    notes: [
      '残業時間は、' + (variableHours
        ? '1 か月単位の変形労働時間制で、シフトで決めた時間・週・月の上限を超えた時間です。'
        : '1 日 8 時間、または週 ' + WEEKLY_HOURS + ' 時間（日曜始まり）を超えた時間です。'),
      '1 行目の所定労働時間は、シフト表の勤務時間（休憩を除く）と有給の日の合計です' + (variableHours ? '。' : '（1 日 8 時間・週 ' + WEEKLY_HOURS + ' 時間まで）。')
        + '休憩の時刻は記録していないため、出勤の 4 時間後から取ったものとして表示しています。',
      'このシートは勤怠の記録から自動で作り直されます。ここに直接書いた内容は消えます。',
    ],
    empty: empty,
    hasData: empty.some(function (x) { return !x; }),
  };
}

function formatMinutesAsHHMM_(mins) {
  return Math.floor(mins / 60) + ':' + pad2_(mins % 60);
}

/**
 * 出勤簿シートを 1 枚（staffId × yearMonth）作り直す。既存シートがあれば中身をクリアして書き直す。
 * 記録が 1 日もない月と、まだ始まっていない月は、新しくシートを作らない。
 * sourceOpt: loadPayrollSource_ の結果（同じ月を続けて作るときに渡すと、読み直さない）。
 */
function rebuildAttendanceLogSheet_(staffId, yearMonth, sourceOpt) {
  const m = String(yearMonth || '').match(/^(\d{4})-(\d{2})$/);
  if (!staffId || !m) return null;

  // ──── Phase 1: 読込 & メモリ上で全データを構築（書き込み前に完成させる）────
  const src = sourceOpt || loadPayrollSource_(Number(m[1]), Number(m[2]));
  const staff = src.staff.find(function (s) { return String(s.staff_id) === String(staffId); });
  if (!staff) return null;
  const log = buildAttendanceLog_(src, staff);
  const COL_TOTAL = log.sum.length;
  const HEADER_ROWS = 3; // メタ + グループ見出し + サブ見出し
  const DATA_START = HEADER_ROWS + 1; // 4
  const dataValues = log.days;
  const sumRow = DATA_START + dataValues.length;
  const totalRows = sumRow; // 集計行を含む最終行（この下に説明を書く）

  // ──── Phase 2: シート取得 / クリア / 書込（一括 setValues で原子性を高める）────
  const ss = getSpreadsheet();
  const sheetName = attendanceLogSheetName_(staff.name, yearMonth);
  let sheet = ss.getSheetByName(sheetName);
  const isNew = !sheet;
  if (isNew && (!log.hasData || yearMonth > src.today.slice(0, 7))) return null;
  if (isNew) sheet = ss.insertSheet(sheetName);

  try {
    // 既存セル/書式/Merge を完全リセット。
    // 重要: 旧コードが文字列 "208:00" 等を書いた際に Sheets が自動付与した期間書式
    //       （[h]:mm:ss など）がセルに残ると、後から setNumberFormat('[h]:mm') をかけても
    //       上書きされず 24h ロールオーバー表示（67:44→19:44）が直らないことがある。
    //       clearContents だけでなく clearFormats も明示的に呼んで残留書式を確実に消す。
    if (!isNew) {
      try { sheet.getRange(1, 1, Math.max(1, sheet.getMaxRows()), Math.max(1, sheet.getMaxColumns())).breakApart(); } catch (e) { /* ignore */ }
      try { sheet.clearContents(); } catch (e) { /* ignore */ }
      try { sheet.clearFormats(); } catch (e) { /* ignore */ }
      sheet.clear();
    }
    // シートの大きさを、使う分と少しの余裕にそろえる（新しいシートは 1000 行 × 26 列で作られ、
    // 使わないセルも、スプレッドシート全体の上限 1,000 万セルに数えられるため）
    const maxRows = totalRows + log.notes.length + 2;
    const maxColumns = COL_TOTAL + 1;
    const extraRows = sheet.getMaxRows() - maxRows;
    const extraColumns = sheet.getMaxColumns() - maxColumns;
    if (extraRows > 0) sheet.deleteRows(maxRows + 1, extraRows);
    if (extraRows < 0) sheet.insertRowsAfter(sheet.getMaxRows(), -extraRows);
    if (extraColumns > 0) sheet.deleteColumns(maxColumns + 1, extraColumns);
    if (extraColumns < 0) sheet.insertColumnsAfter(sheet.getMaxColumns(), -extraColumns);

    // 行 2: グループ見出し
    const groupHeader = ['', '', '勤怠時間入力', '', '', '', '', '', '総労働時間', '所定労働時間', '残業時間', '深夜時間', '備考'];
    // 行 3: サブ見出し
    const subHeader = ['日付', '曜日', '午前', '', '', '午後', '', '', '', '', '', '', ''];
    const allValues = [log.meta, groupHeader, subHeader].concat(dataValues).concat([log.sum]);

    // ── 数値書式 ──
    // 時間量セル（24h を超え得る所要時間）は [h]:mm でフォーマット、それ以外は文字列扱い。
    // 「176:00」のような文字列を直接 setValues すると Sheets が時刻型に自動変換して
    // 24h でロールオーバー（→ "8:00" 等）してしまうため、値は数値（= 分/1440）で書き込み、
    // セル書式で [h]:mm 表示させる方式に統一した。
    const FMT_HHMM = '[h]:mm';
    const FMT_TEXT = '@';
    // 1-indexed の "所要時間列"（午前-時間, 午後-時間, 総労働時間, 所定労働時間, 残業時間, 深夜時間）
    const DURATION_COLS_DATA = [5, 8, 9, 10, 11, 12];
    const DURATION_COLS_SUM = [5, 8, 9, 10, 11, 12];
    function makeFormatRow_(durationCols) {
      const r = new Array(COL_TOTAL).fill(FMT_TEXT);
      durationCols.forEach(function (c) { r[c - 1] = FMT_HHMM; });
      return r;
    }
    const formats = [];
    // メタ行: H 列（所定労働時間）のみ [h]:mm
    formats.push(makeFormatRow_([8]));
    // ヘッダー 2 行はすべて文字列
    formats.push(new Array(COL_TOTAL).fill(FMT_TEXT));
    formats.push(new Array(COL_TOTAL).fill(FMT_TEXT));
    // 日次データ行: 所要時間列のみ [h]:mm
    for (let i = 0; i < dataValues.length; i++) {
      formats.push(makeFormatRow_(DURATION_COLS_DATA));
    }
    // 集計行
    formats.push(makeFormatRow_(DURATION_COLS_SUM));

    // 書式を先に確定 → 値を書き込み（順序を逆にすると Sheets の自動型推論が先行する）
    sheet.getRange(1, 1, allValues.length, COL_TOTAL).setNumberFormats(formats);
    sheet.getRange(1, 1, allValues.length, COL_TOTAL).setValues(allValues);
    // 二重防御: setValues 後にも所要時間列へ [h]:mm を再適用する。
    // 既存シートの書式残留や Sheets の自動再推論で h:mm（24h ロールオーバー）に
    // 戻ってしまうケースを確実に防ぐ。各 1 列ぶんを縦に [h]:mm で固定。
    DURATION_COLS_DATA.forEach(function (c) {
      sheet.getRange(1, c, allValues.length, 1).setNumberFormat(FMT_HHMM);
    });

    // ── 書式 ──
    // メタ行: ラベル太字
    sheet.getRange(1, 1).setFontWeight('bold');
    sheet.getRange(1, 3).setFontWeight('bold');
    sheet.getRange(1, 5).setFontWeight('bold');
    sheet.getRange(1, 7).setFontWeight('bold');
    sheet.getRange(1, 1, 1, COL_TOTAL).setBackground('#fef7e0');

    // ヘッダー 2 行
    sheet.getRange(2, 1, 2, COL_TOTAL)
      .setFontWeight('bold').setHorizontalAlignment('center').setBackground('#e8f0fe').setVerticalAlignment('middle');
    // merge
    try { sheet.getRange(2, 3, 1, 6).merge(); } catch (e) { /* ignore */ }
    try { sheet.getRange(3, 3, 1, 3).merge(); } catch (e) { /* ignore */ }
    try { sheet.getRange(3, 6, 1, 3).merge(); } catch (e) { /* ignore */ }
    // 「総労働時間/所定/残業/深夜/備考」のラベルは 2 行ぶん縦結合した方が読みやすい
    for (let c = 9; c <= COL_TOTAL; c++) {
      try { sheet.getRange(2, c, 2, 1).merge(); } catch (e) { /* ignore */ }
    }
    // 「日付」「曜日」のラベルも 2 行縦結合
    try { sheet.getRange(2, 1, 2, 1).merge(); } catch (e) { /* ignore */ }
    try { sheet.getRange(2, 2, 2, 1).merge(); } catch (e) { /* ignore */ }

    // データ行のアラインメント
    // ※ 数値書式は上の setNumberFormats で 1 回にまとめて適用済みなので
    //   ここで '@' をかけ直さない（所要時間列の [h]:mm を上書きしてしまうため）
    if (dataValues.length > 0) {
      const dataRange = sheet.getRange(DATA_START, 1, dataValues.length, COL_TOTAL);
      dataRange.setHorizontalAlignment('center').setVerticalAlignment('middle');
    }

    // 集計行（数値書式は setNumberFormats で適用済み）
    sheet.getRange(sumRow, 1, 1, COL_TOTAL)
      .setFontWeight('bold').setBackground('#fff7e6').setHorizontalAlignment('center');

    // 何も記録がない日はグレー、確認が必要な日の備考は赤にする（土日の色付けは行わない）
    sheet.getRange(DATA_START, 1, dataValues.length, COL_TOTAL).setFontColors(dataValues.map(function (row, i) {
      return row.map(function (value, c) {
        if (log.empty[i]) return '#bbbbbb';
        return c === COL_TOTAL - 1 && value.indexOf('要確認') !== -1 ? '#c5221f' : null;
      });
    }));
    sheet.getRange(DATA_START, COL_TOTAL, dataValues.length + 1, 1).setHorizontalAlignment('left').setWrap(true);

    // 表の下の説明（固定した 2 列をまたぐ結合はできないので、3 列目から書く）
    log.notes.forEach(function (text, i) {
      sheet.getRange(sumRow + 1 + i, 3, 1, COL_TOTAL - 2).merge().setWrap(true).setFontColor('#5f6368').setValue(text);
    });

    // 枠線
    sheet.getRange(2, 1, totalRows - 1, COL_TOTAL)
      .setBorder(true, true, true, true, true, true, '#cccccc', SpreadsheetApp.BorderStyle.SOLID);

    // 列幅
    // メタ行で staff.name が表示される col 6 を広めに確保
    sheet.setColumnWidth(1, 56);
    sheet.setColumnWidth(2, 42);
    sheet.setColumnWidth(3, 70); sheet.setColumnWidth(4, 70); sheet.setColumnWidth(5, 60);
    sheet.setColumnWidth(6, 110); sheet.setColumnWidth(7, 70); sheet.setColumnWidth(8, 60);
    sheet.setColumnWidth(9, 80); sheet.setColumnWidth(10, 90); sheet.setColumnWidth(11, 80); sheet.setColumnWidth(12, 80);
    sheet.setColumnWidth(13, 300);
    // メタ行のセルは折返し有効化（長い氏名・所定労働時間でも収まるように）
    try { sheet.getRange(1, 1, 1, COL_TOTAL).setWrap(true); } catch (e) { /* ignore */ }

    // 行高
    try {
      sheet.setRowHeight(1, 28);
      sheet.setRowHeight(2, 26);
      sheet.setRowHeight(3, 26);
      sheet.setRowHeight(sumRow, 28);
    } catch (e) { /* ignore */ }

    // ヘッダー 3 行を固定
    try { sheet.setFrozenRows(HEADER_ROWS); } catch (e) { /* ignore */ }
    // 日付・曜日列を固定
    try { sheet.setFrozenColumns(2); } catch (e) { /* ignore */ }

    // タブ色（出勤簿シートと元データを視覚的に区別）
    try { sheet.setTabColor('#4285f4'); } catch (e) { /* ignore */ }

    // ── 最終防御: 所要時間列の [h]:mm を「最後に」もう一度確定 ──
    // 上の装飾処理（merge / border 等）で書式が触られても、ここで必ず [h]:mm に戻す。
    // これが当関数で所要時間列に対する最後の書式操作になるよう、return 直前に置く。
    DURATION_COLS_DATA.forEach(function (c) {
      sheet.getRange(1, c, allValues.length, 1).setNumberFormat(FMT_HHMM);
    });
    SpreadsheetApp.flush();

  } catch (e) {
    // 書込中に致命エラーが出てもユーザーには「失敗を明示」して中間状態を残さないようログに残す
    Logger.log('rebuildAttendanceLogSheet_ failed for ' + staffId + '/' + yearMonth + ': ' + (e && e.message ? e.message : e));
    throw e;
  }

  return sheet;
}

function parseHHMMToMinutes_(hhmm) {
  if (!hhmm) return 0;
  const m = String(hhmm).match(/^(\d{1,2}):(\d{2})/);
  if (!m) return 0;
  return Number(m[1]) * 60 + Number(m[2]);
}

function formatMinutesToHHMM_(mins) {
  if (mins == null || isNaN(Number(mins))) return '';
  let total = Math.round(Number(mins));
  // 翌日跨ぎは 24h を超えうるので mod する
  total = ((total % (24 * 60)) + 24 * 60) % (24 * 60);
  const h = Math.floor(total / 60);
  const mi = total % 60;
  return String(h).padStart(2, '0') + ':' + String(mi).padStart(2, '0');
}

/** 時刻のセルや文字を 'HH:mm'（日本時間）にする。読めなければ、書いてある文字のまま返す。 */
function formatTimeOnly_(v) {
  if (!v) return '';
  // 「2026-05-02T01:00:00.000Z」（世界標準時の文字）は、中の「01:00」を読まずに、日本時間に直す
  const at = typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:?\d{2})$/.test(v.trim()) ? new Date(v.trim()) : v;
  if (at instanceof Date) {
    // スクリプトのタイムゾーン (既定 Asia/Tokyo) で 'HH:mm' を取得する。
    // 単純な getHours() は実行環境次第で UTC ベースになり時刻がズレる。
    try { return Utilities.formatDate(at, scriptTimeZone_(), 'HH:mm'); } catch (e) { /* fall through */ }
  }
  const m = String(v).match(/(\d{1,2}):(\d{2})/);
  return m ? (String(Number(m[1])).padStart(2, '0') + ':' + m[2]) : String(v);
}

/**
 * 全スタッフ × 勤怠のある全月の出勤簿シートを作り直す（メニューから実行）。
 * 戻り値: 作成/更新したシート名の配列
 */
function rebuildAllAttendanceLogs_() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30 * 1000)) throw new Error('ほかの処理が実行中です。少し待ってからもう一度お試しください。');
  try {
    const built = [];
    attendanceMonths_().forEach(function (ym) {
      const src = loadPayrollSource_(Number(ym.slice(0, 4)), Number(ym.slice(5)));
      src.staff.forEach(function (staff) {
        try {
          if (isPastEmploymentLog_(staff, ym)) return;
          const out = rebuildAttendanceLogSheet_(staff.staff_id, ym, src);
          if (out) built.push(out.getName());
        } catch (e) {
          Logger.log('rebuildAttendanceLog failed for ' + staff.staff_id + '/' + ym + ': ' + (e && e.message));
        }
      });
      // 元データの 勤怠_YYYYMM シートを非表示にする
      try { getSpreadsheet().getSheetByName('勤怠_' + ym.replace('-', '')).hideSheet(); } catch (e) { /* ignore */ }
    });
    return built;
  } finally {
    try { lock.releaseLock(); } catch (e) { /* ignore */ }
  }
}

/**
 * 既存シートの enum 列に英語が残っていれば日本語ラベルに置き換える。idempotent。
 * 戻り値: { sheetName: rowCount, ... } 更新が発生したシートのみ含む。
 */
function localizeExistingEnumValues_() {
  const ss = getSpreadsheet();
  const sheets = ss.getSheets();
  const updated = {};
  for (let s = 0; s < sheets.length; s++) {
    const sheet = sheets[s];
    const lastCol = sheet.getLastColumn();
    const lastRow = sheet.getLastRow();
    if (lastCol < 1 || lastRow < 2) continue;
    const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
    // 各 enum 列について置換
    Object.keys(ENUM_COLUMNS).forEach(function (key) {
      const idx = findHeaderIndex_(headers, key);
      if (idx === -1) return;
      const col = idx + 1;
      const values = sheet.getRange(2, col, lastRow - 1, 1).getValues();
      let changed = 0;
      for (let i = 0; i < values.length; i++) {
        const v = values[i][0];
        if (typeof v !== 'string' || !v) continue;
        if (ENUM_LABEL_MAP[v]) {
          values[i][0] = ENUM_LABEL_MAP[v];
          changed++;
        }
      }
      if (changed > 0) {
        sheet.getRange(2, col, values.length, 1).setValues(values);
        const name = sheet.getName();
        updated[name] = (updated[name] || 0) + changed;
      }
    });
  }
  return updated;
}

/**
 * 1行目のヘッダー値を日本語ラベルに置き換える。idempotent。
 * 既に日本語または未登録の値はそのまま残す。
 */
function migrateHeaderRow_(sheet) {
  if (!sheet) return false;
  const lastCol = sheet.getLastColumn();
  if (!lastCol || lastCol < 1) return false;
  let row;
  try {
    row = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  } catch (e) {
    return false;
  }
  let changed = false;
  const updated = row.map(function (v) {
    if (typeof v !== 'string') return v;
    const ja = HEADER_LABELS[v];
    if (ja && ja !== v) {
      changed = true;
      return ja;
    }
    return v;
  });
  if (changed) {
    try {
      sheet.getRange(1, 1, 1, updated.length).setValues([updated]);
    } catch (e) {
      Logger.log('migrateHeaderRow_ setValues failed: ' + (e && e.message));
      return false;
    }
  }
  return changed;
}

function menuMigrateSheetNames() {
  const ui = SpreadsheetApp.getUi();
  const res = ui.alert(
    'シート名を日本語に移行',
    '英語名で作成された既存シート（staff_master, attendance_YYYYMM 等）を日本語名にリネームし、\n各シートのカラムヘッダーも日本語ラベルに置き換えます。\n\n実行しますか？',
    ui.ButtonSet.YES_NO
  );
  if (res !== ui.Button.YES) return;
  const result = migrateSheetNames();
  const lines = [];
  if (result.renamed && result.renamed.length > 0) {
    lines.push('【シート名の変更】');
    lines.push.apply(lines, result.renamed);
  }
  if (result.headerMigrated && result.headerMigrated.length > 0) {
    if (lines.length > 0) lines.push('');
    lines.push('【ヘッダー行の日本語化】');
    lines.push.apply(lines, result.headerMigrated);
  }
  if (result.shiftRequestRebuilt && result.shiftRequestRebuilt.converted) {
    if (lines.length > 0) lines.push('');
    lines.push('【希望休申請シート】');
    lines.push('JSON 形式 → 1 行 1 日の行ベースに変換: ' + result.shiftRequestRebuilt.rowsCreated + '行を生成');
  }
  if (result.applicationsFlattened && result.applicationsFlattened.converted) {
    if (lines.length > 0) lines.push('');
    lines.push('【勤怠申請シート】');
    lines.push('詳細(JSON) → 個別列に展開: ' + result.applicationsFlattened.rowsConverted + '行を変換');
  }
  if (result.historyLocalized && result.historyLocalized.converted > 0) {
    if (lines.length > 0) lines.push('');
    lines.push('【編集履歴シート】');
    lines.push('フィールド名 (clock_in 等) を日本語化: ' + result.historyLocalized.converted + '行');
  }
  if (result.attendanceLogs && result.attendanceLogs.length > 0) {
    if (lines.length > 0) lines.push('');
    lines.push('【出勤簿シート】');
    lines.push('1 スタッフ×1 月の出勤簿を ' + result.attendanceLogs.length + ' 枚生成（元の 勤怠_YYYYMM は非表示化）');
  }
  if (result.enumLocalized) {
    const sheetsUpdated = Object.keys(result.enumLocalized);
    if (sheetsUpdated.length > 0) {
      if (lines.length > 0) lines.push('');
      lines.push('【選択値（種別/ステータス等）を日本語に変換】');
      sheetsUpdated.forEach(function (n) {
        lines.push('  ' + n + ': ' + result.enumLocalized[n] + '件');
      });
    }
  }
  if (lines.length > 0) {
    ui.alert('移行完了', lines.join('\n'), ui.ButtonSet.OK);
  } else {
    ui.alert('移行不要', '対象の旧名/旧ヘッダーはありませんでした。', ui.ButtonSet.OK);
  }
}

function menuGenerateNextMonthShift() {
  const result = generateShiftTemplate();
  SpreadsheetApp.getUi().alert(result.success ? result.sheetName + ' を作成しました' : result.message);
}

// ============================================================
// Shift request (希望シフト申請) handlers
// ============================================================

/**
 * 対象月の提出期限 (YYYY-MM-DD) を返す。対象月の2ヶ月前の7日。
 * 例: '2026-07' → '2026-05-07'
 */
function shiftRequestDeadline_(targetYearMonth) {
  const m = String(targetYearMonth || '').match(/^(\d{4})-(\d{1,2})$/);
  if (!m) return '';
  const y = parseInt(m[1], 10);
  const month = parseInt(m[2], 10);
  let dY = y;
  let dM = month - 2;
  while (dM < 1) {
    dM += 12;
    dY -= 1;
  }
  return dY + '-' + String(dM).padStart(2, '0') + '-07';
}

/**
 * 今日（ローカルタイムゾーン）が `targetYearMonth` の期限以前か。
 */
function isShiftRequestOpen_(targetYearMonth) {
  const deadline = shiftRequestDeadline_(targetYearMonth);
  if (!deadline) return false;
  const today = Utilities.formatDate(new Date(), scriptTimeZone_(), 'yyyy-MM-dd');
  return today <= deadline;
}

/**
 * 旧形式 ([{date, kind, startTime, endTime}]) → 新形式 ([{date, status}]) に変換。
 * - kind === 'off' のみ status='pending' で取り込み
 * - 新形式（status を持つ要素）はそのまま返す
 */
function normalizeOffDays_(parsed) {
  if (!Array.isArray(parsed)) return [];
  const result = [];
  for (let i = 0; i < parsed.length; i++) {
    const d = parsed[i];
    if (!d || !d.date) continue;
    if (typeof d.status === 'string') {
      // 新形式
      result.push({
        date: String(d.date),
        status: d.status,
        reviewedAt: d.reviewedAt || undefined,
        reviewedBy: d.reviewedBy || undefined,
        rejectionReason: d.rejectionReason || undefined,
      });
    } else if (d.kind === 'off') {
      // 旧形式の off → pending として取り込む
      result.push({ date: String(d.date), status: 'pending' });
    }
    // kind='none'/'time' は破棄
  }
  return result;
}


/**
 * スタッフが希望休を提出。同一 (staff_id × target_year_month) は行ベースでマージ。
 * 各「希望日」は 1 行ずつ保存される。
 *
 * body: { staffId, targetYearMonth, offDays: [{date, status?}], remarks? }
 */
/**
 * 希望休（と有給）の提出。
 * body.paidLeaveDates（配列）があれば、対象月の有給の申請も同じリクエストでまとめて反映する
 * （古い画面から送られた場合は配列が無いので、有給には触れない）。
 * body.seenPending（画面を開いたときに承認待ちだった日。pendingShiftRequestDates_ と同じ形）があれば、変わっていないかを確かめる。
 * 有給の残日数が足りないなど、確認で問題があれば何も書き込まずにエラーを返す。
 */
function handleSubmitShiftRequest(body) {
  // 有給も送られてくる場合に備えて、付与日が来ていれば先に反映する（ロックの外で行う）
  if (body && Array.isArray(body.paidLeaveDates)) ensurePaidLeaveGrantsCurrent_();
  const result = withDataLock_(function () { return submitShiftRequestCore_(body); });
  // メールの送信を待つ間、ほかの人の打刻を止めないように、ロックを外した後に送る
  if (result.success) notifyAdminsShiftRequestSubmitted_(body);
  return result;
}

function submitShiftRequestCore_(body) {
  const staffId = body && body.staffId ? String(body.staffId) : '';
  const targetYearMonth = body && body.targetYearMonth ? String(body.targetYearMonth) : '';
  const incoming = body && Array.isArray(body.offDays) ? body.offDays : (body && Array.isArray(body.days) ? body.days : null);
  const remarks = body && body.remarks ? String(body.remarks) : '';

  if (!staffId || !targetYearMonth || !incoming) {
    return { success: false, error: '必須項目が入力されていません' };
  }
  if (!/^\d{4}-\d{2}$/.test(targetYearMonth)) {
    return { success: false, error: '対象月の形式が不正です（YYYY-MM）' };
  }
  // 不正値での DoS / タイムアウト対策（1 ヶ月の希望休は最大 31 日）
  if (incoming.length > 31) {
    return { success: false, error: '希望休の日数が多すぎます（最大 31 日）' };
  }
  // 月の範囲チェック
  const ymMatch = targetYearMonth.match(/^(\d{4})-(\d{1,2})$/);
  if (ymMatch) {
    const mm = parseInt(ymMatch[2], 10);
    if (!(mm >= 1 && mm <= 12)) {
      return { success: false, error: '対象月の月番号が不正です' };
    }
  }
  if (!isShiftRequestOpen_(targetYearMonth)) {
    const deadline = shiftRequestDeadline_(targetYearMonth);
    return { success: false, error: '提出期限を過ぎています（期限: ' + deadline + '）' };
  }
  const dates = incoming.map(function (d) { return d && d.date; }).concat(Array.isArray(body.paidLeaveDates) ? body.paidLeaveDates : []);
  if (dates.some(function (d) { return !d || toYmdString_(d) !== d || d.slice(0, 7) !== targetYearMonth; })) {
    return { success: false, error: '対象の月にない日付が入っています。画面を読み込み直してから、もう一度選んでください（直らないときは、管理者に連絡してください）' };
  }

  const staffSheet = getOrCreateSheet(SHEETS.STAFF_MASTER);
  const staff = sheetToObjects(staffSheet).find(s => s.staff_id === staffId);
  if (!staff) return { success: false, error: 'スタッフが見つかりません' };

  // 別の端末から出した希望を、開いたままの画面の内容で取り下げないように、画面を開いたときの承認待ちと比べる
  const seen = body.seenPending || {};
  const waiting = pendingShiftRequestDates_(staffId, targetYearMonth);
  const changed = ['offDays', 'paidLeave'].some(function (key) {
    if (!Array.isArray(seen[key])) return false; // 古い画面や、読み込めなかった分は確かめない
    const before = seen[key].filter(function (d) {
      return String(d).slice(0, 7) === targetYearMonth && (key === 'paidLeave' || waiting.paidLeave.indexOf(d) === -1);
    });
    return before.some(function (d) { return waiting[key].indexOf(d) === -1; }) || waiting[key].some(function (d) { return before.indexOf(d) === -1; });
  });
  if (changed) {
    return { success: false, error: 'この月の希望は、画面を開いた後に変わっています。画面を読み込み直してから、もう一度送信してください' };
  }

  // 有給（希望休の画面から選ばれた日）。まず確認だけ行い、問題があれば何も書き込まない。
  let paidPlan = null;
  if (body && Array.isArray(body.paidLeaveDates)) {
    if (body.paidLeaveDates.length > 31) {
      return { success: false, error: '有給の日数が多すぎます（最大 31 日）' };
    }
    paidPlan = planPaidLeaveSync_(staff, targetYearMonth, body.paidLeaveDates);
    if (!paidPlan.ok) return { success: false, error: paidPlan.error };
  }

  const sheet = getOrCreateSheet(SHEETS.SHIFT_REQUESTS);
  ensureShiftRequestsRowBased_(sheet);
  const data = sheet.getDataRange().getValues();
  const headers = (data && data[0]) ? data[0] : [];

  // 既存行のうち、同一 (staff_id, target_year_month) のものを収集
  const sIdx = findHeaderIndex_(headers, 'staff_id');
  const ymIdx = findHeaderIndex_(headers, 'target_year_month');
  const dIdx = findHeaderIndex_(headers, 'date');
  const stIdx = findHeaderIndex_(headers, 'status');
  if (sIdx === -1 || ymIdx === -1 || dIdx === -1 || stIdx === -1) {
    return { success: false, error: '希望休申請シートの構造が不正です。setupSystem() を実行してください' };
  }

  // 既存日 → 行情報
  const existingByDate = {};
  for (let i = 1; i < data.length; i++) {
    const rowYm = formatYearMonthValue_(data[i][ymIdx]);
    if (data[i][sIdx] !== staffId || rowYm !== targetYearMonth) continue;
    const dateKey = formatDateOnly_(data[i][dIdx]);
    if (!dateKey) continue;
    const rawStatus = data[i][stIdx];
    const enStatus = REVERSE_ENUM_LABEL_MAP[rawStatus] || rawStatus;
    existingByDate[dateKey] = { rowIndex: i + 1, status: enStatus };
  }

  // 受信側を希望休のみに正規化（kind='off' or status を持つ要素のみ採用）
  // 有給として選ばれた日は希望休には含めない（同じ日が両方になるのを防ぐ）
  const incomingOff = normalizeOffDays_(incoming).filter(function (d) {
    return !(paidPlan && paidPlan.desired[d.date]);
  });
  const newDateSet = {};
  for (let k = 0; k < incomingOff.length; k++) newDateSet[incomingOff[k].date] = true;
  if (paidPlan) {
    const conflict = paidPlan.toAppend.filter(function (d) { // 前から承認待ちの有給は、そのまま残す
      return existingByDate[d] && existingByDate[d].status === 'approved';
    });
    if (conflict.length > 0) {
      return { success: false, error: '承認済みの希望休の日は有給にできません: ' + conflict.join(', ') };
    }
  }

  const now = new Date().toISOString();
  const note = textCell_(remarks);
  const withdrawn = []; // 承認待ちで、今回の希望に無い日（取り下げ）の行
  const updates = []; // 今ある行の書き換え
  Object.keys(existingByDate).forEach(function (dateKey) {
    const e = existingByDate[dateKey];
    const isWanted = !!newDateSet[dateKey];
    let values = null;
    if (e.status === 'approved') {
      values = { remarks: note }; // 承認済みの日はそのまま。備考だけを反映する
    } else if (isDeclined_(e.status)) {
      // 却下・取消の日をもう一度希望したときだけ、承認待ちに戻す
      if (isWanted) values = { status: 'pending', rejection_reason: '', reviewed_at: '', reviewed_by: '', submitted_at: now, remarks: note };
    } else if (isWanted) {
      values = { submitted_at: now, remarks: note };
    } else {
      withdrawn.push(e.rowIndex);
    }
    if (values) updates.push({ rowIndex: e.rowIndex, values: values });
  });
  const added = incomingOff.filter(function (d) { return !existingByDate[d.date]; }).map(function (d) {
    return {
      id: 'SR' + Date.now() + Math.random().toString(36).slice(2, 6),
      staff_id: staffId, staff_name: textCell_(staff.name), target_year_month: targetYearMonth, date: d.date,
      status: 'pending', submitted_at: now, remarks: note,
    };
  });

  // 備考は希望休の行に書く。書く行がなく、却下・取消の日の行にも同じ備考がなければ、消えてしまうので断る
  const isNoteKept = updates.length || added.length || Object.keys(existingByDate).some(function (dateKey) {
    const e = existingByDate[dateKey];
    return isDeclined_(e.status) && String(data[e.rowIndex - 1][findHeaderIndex_(headers, 'remarks')]) === remarks;
  });
  if (remarks.trim() && !isNoteKept) {
    return { success: false, error: '希望休の日がないと、備考は残りません。希望休の日を選ぶか、備考を消してから送信してください（伝えたいことは、管理者に直接伝えてください）' };
  }

  // 希望休と有給は、全部書けたときだけ残す（片方だけが変わらないように）
  const table = { sheet: sheet, headers: headers };
  let paidResult = null;
  writeAllOrNothing_('希望', function (undo) {
    // 取り下げた日の行を、下から消す（行の番号がずれないように）
    withdrawn.sort(function (a, b) { return b - a; }).forEach(function (i) { deleteRowWithUndo_(sheet, i, data[i - 1], undo); });
    updates.forEach(function (u) {
      const gone = withdrawn.filter(function (i) { return i < u.rowIndex; }).length; // 上の行を消した分だけ、番号が小さくなっている
      updateRowWithUndo_(table, { rowIndex: u.rowIndex - gone, raw: data[u.rowIndex - 1] }, u.values, undo);
    });
    undo(function () { deleteTableRows_(table, function (r) { return added.some(function (a) { return a.id === r.id; }); }); });
    appendRows_(sheet, added.map(function (a) { return toTableRow_(table, a); }));
    if (paidPlan) paidResult = applyPaidLeaveSync_(staff, paidPlan, undo);
  });

  return { success: true, data: { id: 'SR-' + staffId + '-' + targetYearMonth, paidLeave: paidResult } };
}

/**
 * その月の、承認待ちの希望休の日（offDays）と有給の日（paidLeave）。両方を申請している日は、有給に入れる。
 * 状態が空の行は、画面に出すときと同じく、承認待ちとみなす。
 */
function pendingShiftRequestDates_(staffId, yearMonth) {
  const inMonth = function (d, i, all) { return d.slice(0, 7) === yearMonth && all.indexOf(d) === i; };
  const paidLeave = readPaidLeaveRows_().rows.filter(function (r) { return r.staffId === staffId && r.status === 'pending'; })
    .map(function (r) { return r.date; }).filter(inMonth);
  const offDays = readSheetRows_(SHEETS.SHIFT_REQUESTS).filter(function (r) {
    return r.staff_id === staffId && isWaiting_(r) && formatYearMonthValue_(r.target_year_month) === yearMonth;
  }).map(function (r) { return formatDateOnly_(r.date); }).filter(inMonth)
    .filter(function (d) { return paidLeave.indexOf(d) === -1; });
  return { offDays: offDays, paidLeave: paidLeave };
}

/** 希望休・有給の希望が届いたことを、管理者へメールで知らせる（承認待ちの件数のみ伝える）。 */
function notifyAdminsShiftRequestSubmitted_(body) {
  try {
    const admins = getAdminEmails_();
    if (admins.length === 0) return;
    const staff = readSheetRows_(SHEETS.STAFF_MASTER).find(function (s) { return s.staff_id === String(body.staffId); });
    const waiting = pendingShiftRequestDates_(String(body.staffId), body.targetYearMonth);
    const subject = '【希望休 申請】' + staff.name + ' から ' + body.targetYearMonth + ' 分の希望が届きました';
    const bodyText = staff.name + 'さんから ' + body.targetYearMonth + ' 分の希望休が提出されました。\n\n'
      + '未承認の希望休: ' + waiting.offDays.length + '日\n'
      + (Array.isArray(body.paidLeaveDates) ? '未承認の有給: ' + waiting.paidLeave.length + '日\n' : '')
      + (body.remarks ? '\n備考: ' + body.remarks + '\n' : '')
      + '\n管理画面（希望シフト）で承認/却下を行ってください。';
    admins.forEach(function (email) { safeSendEmail_(email, subject, bodyText); });
  } catch (e) {
    Logger.log('notify shift request failed: ' + (e && e.message));
  }
}

/**
 * 希望休 申請の一覧を返す。
 * 内部の行ベース格納を (staff × month) でグループ化して、従来の
 * { id, staffId, ..., offDays: [...] } 形式で返す（API 互換）。
 * params: { staffId?, targetYearMonth? }
 */
function handleListShiftRequests(params) {
  const sheet = getOrCreateSheet(SHEETS.SHIFT_REQUESTS);
  ensureShiftRequestsRowBased_(sheet);
  const data = sheetToObjects(sheet);
  const { staffId, targetYearMonth } = params || {};
  let filtered = data;
  if (staffId) filtered = filtered.filter(function (r) { return r.staff_id === staffId; });
  if (targetYearMonth) {
    const target = formatYearMonthValue_(targetYearMonth);
    filtered = filtered.filter(function (r) { return formatYearMonthValue_(r.target_year_month) === target; });
  }

  // (staff × month) でグループ化
  const groups = {};
  filtered.forEach(function (r) {
    const ym = formatYearMonthValue_(r.target_year_month);
    const key = r.staff_id + '|' + ym;
    if (!groups[key]) {
      groups[key] = {
        id: 'SR-' + r.staff_id + '-' + ym,
        staffId: r.staff_id,
        staffName: r.staff_name || '',
        targetYearMonth: ym,
        offDays: [],
        remarks: '',
        submittedAt: '',
      };
    }
    const dateKey = formatDateOnly_(r.date);
    if (!dateKey) return;
    groups[key].offDays.push({
      date: dateKey,
      status: reviewStatusOf_(r),
      reviewedAt: toIsoString_(r.reviewed_at) || undefined,
      reviewedBy: r.reviewed_by || undefined,
      rejectionReason: r.rejection_reason || undefined,
    });
    // 却下・取消の行には、その後に送った備考を書かないので、ほかの行があるときは、ほかの行の備考を出す
    const isOld = isDeclined_(r.status) && filtered.some(function (o) {
      return !isDeclined_(o.status) && o.staff_id === r.staff_id && formatYearMonthValue_(o.target_year_month) === ym;
    });
    if (r.remarks && !groups[key].remarks && !isOld) groups[key].remarks = r.remarks;
    const submitted = toIsoString_(r.submitted_at);
    if (submitted && submitted > (groups[key].submittedAt || '')) {
      groups[key].submittedAt = submitted;
    }
  });

  // 日付昇順にソート
  Object.keys(groups).forEach(function (k) {
    groups[k].offDays.sort(function (a, b) { return a.date < b.date ? -1 : 1; });
  });

  return { success: true, data: Object.keys(groups).map(function (k) { return groups[k]; }) };
}

/**
 * 管理者が希望休の1日を承認/却下する。
 * body: { id?, staffId?, targetYearMonth?, date, status, seenStatus?, rejectionReason?, reviewedBy? }
 * id は 'SR-<staffId>-<yearMonth>' 形式（後方互換）。staffId/targetYearMonth を
 * 明示指定するパスを優先。
 */
function handleReviewShiftRequestDay(body) {
  let staffId = body && body.staffId ? String(body.staffId) : '';
  let targetYearMonth = body && body.targetYearMonth ? String(body.targetYearMonth) : '';
  const date = body && body.date ? String(body.date) : '';
  const status = body && body.status ? String(body.status) : '';
  const rejectionReason = body && body.rejectionReason ? String(body.rejectionReason) : '';
  const reviewedBy = body && body.reviewedBy ? String(body.reviewedBy) : '';

  if ((!staffId || !targetYearMonth) && body && body.id) {
    // 後方互換: id = 'SR-<staffId>-<yearMonth>' を分解
    const m = String(body.id).match(/^SR-(.+?)-(\d{4}-\d{1,2})$/);
    if (m) {
      staffId = staffId || m[1];
      targetYearMonth = targetYearMonth || m[2];
    }
  }

  if (!staffId || !targetYearMonth || !date || (status !== 'approved' && status !== 'rejected')) {
    return { success: false, error: '必須項目が不正です' };
  }
  if (status === 'rejected' && !rejectionReason) {
    return { success: false, error: '却下理由は必須です' };
  }

  // スタッフが同時に出し直すと行が消えて、行の番号がずれるので、行を探してから書くまでをロックの中で行う
  const result = withDataLock_(function () {
    const sheet = getOrCreateSheet(SHEETS.SHIFT_REQUESTS);
    ensureShiftRequestsRowBased_(sheet);
    const data = sheet.getDataRange().getValues();
    const headers = (data && data[0]) ? data[0] : [];
    const sIdx = findHeaderIndex_(headers, 'staff_id');
    const ymIdx = findHeaderIndex_(headers, 'target_year_month');
    const dIdx = findHeaderIndex_(headers, 'date');
    if (sIdx === -1 || ymIdx === -1 || dIdx === -1) {
      return { success: false, error: '希望休申請シートの構造が不正です' };
    }
    const found = data.map(function (row, i) { return i; }).filter(function (i) {
      return i > 0 && data[i][sIdx] === staffId && formatYearMonthValue_(data[i][ymIdx]) === targetYearMonth && formatDateOnly_(data[i][dIdx]) === date;
    });
    if (!found.length) {
      return { success: false, error: '対象日が見つかりません。スタッフが取り下げた可能性があります。画面を読み込み直してください' };
    }
    const statusOf = function (i) { return reviewStatusOf_(rowToObject_(headers, data[i])); };
    // 同じ日の行が 2 つあるとき（前の版で二重に送信された分）は、まだ審査していない行を先に審査する
    const index = found.find(function (i) { return statusOf(i) === 'pending'; }) || found[0];
    const changed = seenStatusError_(body, statusOf(index));
    if (changed) return { success: false, error: changed };

    setRowValuesByColumnNames_(sheet, index + 1, headers, data[index], {
      status: status,
      reviewed_at: new Date().toISOString(),
      reviewed_by: reviewedBy,
      rejection_reason: status === 'rejected' ? textCell_(rejectionReason) : '',
    });
    return { success: true };
  });
  if (!result.success) return result;

  // スタッフへメール通知
  try {
    const staffSheet = getOrCreateSheet(SHEETS.STAFF_MASTER);
    const staff = sheetToObjects(staffSheet).find(function (s) { return s.staff_id === staffId; });
    if (staff && staff.email) {
      const verb = status === 'approved' ? '承認' : '却下';
      const subject = '【希望休】' + date + ' の希望が ' + verb + ' されました';
      let bodyText = staff.name + 'さん\n\n' + date + ' の希望休が ' + verb + ' されました。\n';
      if (status === 'rejected') bodyText += '\n却下理由: ' + rejectionReason + '\n';
      safeSendEmail_(staff.email, subject, bodyText);
    }
  } catch (e) {
    Logger.log('notify review shift day failed: ' + (e && e.message));
  }

  return result;
}

/**
 * 旧 (JSON) 形式のままになっている 希望休申請 シートを、新しい行ベース形式に
 * 変換する。1 行に複数日を JSON で持っていた行を、1 日 = 1 行に展開する。
 * idempotent: 既に行ベースなら何もしない。
 * 戻り値: { converted: bool, rowsCreated: number }
 */
function ensureShiftRequestsRowBased_(sheet) {
  if (!sheet) return { converted: false, rowsCreated: 0 };
  const lastCol = sheet.getLastColumn();
  if (lastCol < 1) return { converted: false, rowsCreated: 0 };
  const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  const djIdx = findHeaderIndex_(headers, 'days_json');
  // days_json 列が無ければ既に新形式
  if (djIdx === -1) return { converted: false, rowsCreated: 0 };

  const lastRow = sheet.getLastRow();
  let oldRows = [];
  if (lastRow >= 2) {
    oldRows = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
  }
  const sIdx = findHeaderIndex_(headers, 'staff_id');
  const snIdx = findHeaderIndex_(headers, 'staff_name');
  const ymIdx = findHeaderIndex_(headers, 'target_year_month');
  const rmIdx = findHeaderIndex_(headers, 'remarks');
  const subIdx = findHeaderIndex_(headers, 'submitted_at');

  // 各既存行を 1 日 = 1 行へ展開
  const newRecords = [];
  oldRows.forEach(function (row) {
    const days = normalizeOffDays_(safeJsonParse_(row[djIdx]));
    if (!days || days.length === 0) return;
    const staffId = sIdx !== -1 ? String(row[sIdx] || '') : '';
    const staffName = snIdx !== -1 ? String(row[snIdx] || '') : '';
    const ym = ymIdx !== -1 ? formatYearMonthValue_(row[ymIdx]) : '';
    const remarks = rmIdx !== -1 ? String(row[rmIdx] || '') : '';
    const submittedAt = subIdx !== -1 ? toIsoString_(row[subIdx]) : '';
    days.forEach(function (d) {
      newRecords.push({
        id: 'SR' + Date.now() + Math.random().toString(36).slice(2, 6),
        staff_id: staffId,
        staff_name: staffName,
        target_year_month: ym,
        date: d.date,
        status: d.status || 'pending',
        rejection_reason: d.rejectionReason || '',
        reviewed_at: d.reviewedAt || '',
        reviewed_by: d.reviewedBy || '',
        submitted_at: submittedAt,
        remarks: remarks,
      });
    });
  });

  // 新スキーマ
  const newSchema = ['id', 'staff_id', 'staff_name', 'target_year_month', 'date',
    'status', 'rejection_reason', 'reviewed_at', 'reviewed_by', 'submitted_at', 'remarks'];
  const newLabels = localizeHeaders_(newSchema);

  // 書込全データをメモリで構築（ここまでで失敗すれば既存シートは無傷）
  const valuesRows = newRecords.map(function (r) {
    return newSchema.map(function (key) {
      if (ENUM_COLUMNS[key]) return localizeEnumValue_(r[key]);
      return r[key] != null ? r[key] : '';
    });
  });

  // 列数を先に確保
  if (sheet.getMaxColumns() < newSchema.length) {
    sheet.insertColumnsAfter(sheet.getMaxColumns(), newSchema.length - sheet.getMaxColumns());
  }
  // 全行を一気にクリア → ヘッダー + データを 1 回の setValues で確定
  sheet.getRange(1, 1, Math.max(1, lastRow), Math.max(lastCol, newSchema.length)).clearContent();
  const allRows = [newLabels].concat(valuesRows);
  sheet.getRange(1, 1, allRows.length, newSchema.length).setValues(allRows);

  return { converted: true, rowsCreated: newRecords.length };
}

/**
 * KATEstageLASH 勤怠管理システム - Google Apps Script Backend
 *
 * Setup Instructions:
 * 1. Create a new Google Spreadsheet
 * 2. Go to Extensions > Apps Script
 * 3. Copy this code into the Apps Script editor
 * 4. Set up the SPREADSHEET_ID constant below
 * 5. Run setupSystem() function once to initialize all sheets
 * 6. Deploy as Web App (Execute as: Me, Who has access: Anyone)
 */

// Configuration
const SPREADSHEET_ID = '1cQJf5tgTwRIpNUU-rtQMeSCn9DKti4qyzTm-1j2DXC0'; // KintaiKanri spreadsheet
const WEEKLY_HOURS = 44; // Beauty industry special measure

// このコードのバージョン。Apps Script に最新コードが反映されているかを
// メニュー「コードのバージョンを確認」で確認するための目印。
const CODE_VERSION = '2026-12-22.1 (給与計算を作り直し: 残業は 1 日 8 時間超・週 44 時間超、令和 8 年度の保険料率、確定と給与明細 / 給与と管理者の操作はサーバーでもログインを確認 / 勤怠の休憩・実働はサーバーで計算し、修正の履歴を残す / 出勤簿に備考（有給・欠勤・遅刻など）を表示 / 有給の自動付与・シフト表の「有給」の自動登録・年 5 日の有給のお知らせ)';

// 月次出勤簿の提出ルール
// - 提出期限: 毎月 7 日（前月分の出勤簿）
// - 打刻ブロック開始日: 毎月 4 日（この日以降、前月未提出だと打刻不可）
const MONTHLY_SUBMISSION_DEADLINE_DAY = 7;
const MONTHLY_SUBMISSION_BLOCK_DAY = 4;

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
// sheetToObjects が読込時に日本語→英語へ正規化し、setCellByColumnName_/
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
  return -1;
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
 * 管理者が 1 人もいないときだけ使える。2 人目からは、アプリの「スタッフ管理」で追加する。
 */
function menuAddFirstAdmin() {
  const ui = SpreadsheetApp.getUi();
  if (readSheetRows_(SHEETS.ADMINS).some(function (a) { return a.email; })) {
    ui.alert('管理者はすでに登録されています。追加・変更は、アプリの「スタッフ管理」から行ってください');
    return;
  }
  const answer = ui.prompt('最初の管理者', 'ログインに使うメールアドレスを入力してください', ui.ButtonSet.OK_CANCEL);
  if (answer.getSelectedButton() !== ui.Button.OK) return;
  const email = answer.getResponseText().trim();
  const password = Utilities.getUuid().slice(0, 13);
  const result = handleCreateAdmin({ name: '管理者', email: email, password: password });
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

// ヘッダー行を安全に取得する（空シートや getLastColumn=0 を許容）。
// getRange(1,1,1,0) は GAS で例外になるため、必ず lastCol>=1 を担保してから呼ぶ。
function getHeaderRow_(sheet) {
  if (!sheet) return [];
  const lastCol = sheet.getLastColumn();
  if (!lastCol || lastCol < 1) return [];
  try {
    return sheet.getRange(1, 1, 1, lastCol).getValues()[0] || [];
  } catch (e) {
    Logger.log('getHeaderRow_ failed: ' + (e && e.message));
    return [];
  }
}

// ヘッダー名から列番号(1-indexed)を取得。見つからなければ -1。
// 英語キーで呼ばれた場合でも、日本語ラベルが書かれているシートで正しく解決する。
function getColumnIndex_(headers, columnName) {
  const idx = findHeaderIndex_(headers, columnName);
  return idx === -1 ? -1 : idx + 1;
}

// ヘッダー名で列に値を書き込む防御的ラッパ。列が存在しなければ no-op + ログ。
// これにより headers.indexOf('xxx') + 1 が 0 になって getRange(row, 0) が
// 例外を起こす事故を防ぐ。
function setCellByColumnName_(sheet, rowIndex, headers, columnName, value) {
  const col = getColumnIndex_(headers, columnName);
  if (col < 1) {
    Logger.log('setCellByColumnName_: column "' + columnName + '" not found in sheet ' + (sheet && sheet.getName ? sheet.getName() : '?'));
    return false;
  }
  if (!rowIndex || rowIndex < 1) {
    Logger.log('setCellByColumnName_: invalid rowIndex=' + rowIndex);
    return false;
  }
  try {
    // enum 列なら日本語ラベルに変換してから書き込む
    const finalValue = ENUM_COLUMNS[columnName] ? localizeEnumValue_(value) : value;
    sheet.getRange(rowIndex, col).setValue(finalValue);
    return true;
  } catch (e) {
    Logger.log('setCellByColumnName_ failed col=' + columnName + ': ' + (e && e.message));
    return false;
  }
}

// ヘッダー名でセルを読む防御的ラッパ。列が無ければ undefined。
function getCellByColumnName_(sheet, rowIndex, headers, columnName) {
  const col = getColumnIndex_(headers, columnName);
  if (col < 1 || !rowIndex || rowIndex < 1) return undefined;
  try {
    return sheet.getRange(rowIndex, col).getValue();
  } catch (e) {
    Logger.log('getCellByColumnName_ failed col=' + columnName + ': ' + (e && e.message));
    return undefined;
  }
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
  if (!sheet) {
    sheet = ss.insertSheet(primaryName);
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
  // 初回: (String, String) 版で U_1
  let buffer;
  try {
    buffer = Utilities.computeHmacSha256Signature(passwordStr, saltStr);
  } catch (e) {
    Logger.log('hashPassword first HMAC failed: ' + (e && e.message));
    return '';
  }
  if (!buffer || !buffer.length) return '';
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
    try {
      buffer = Utilities.computeHmacSha256Signature(buffer, saltBytes);
    } catch (e) {
      Logger.log('hashPassword iter HMAC failed at i=' + i + ': ' + (e && e.message));
      break;
    }
    if (!buffer || !buffer.length) break;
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

// Convert sheet data to array of objects
function sheetToObjects(sheet) {
  if (!sheet) return [];
  const data = sheet.getDataRange().getValues();
  if (!data || data.length <= 1) return [];

  const headers = data[0] || [];
  // ヘッダー行が完全に空なら（=シート初期化失敗）空配列を返す
  if (!headers.length || headers.every(h => h === '' || h == null)) return [];
  return data.slice(1).map(row => rowToObject_(headers, row));
}

// シートの 1 行（値の配列）を、英語キーのオブジェクトに変換する。
// sheetToObjects と同じ変換規則。シートを読み直さずに、手元の行データから
// 同じ形のオブジェクトを作りたい場合（打刻直後の応答など）にも使う。
function rowToObject_(headers, row) {
  const obj = {};
  headers.forEach((header, index) => {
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
        obj[key] = normalizeEnumValueFromCell_(key, cellVal);
      });
    }
  });
  return obj;
}

// 【高速化】1 行の複数の列を、1 回の setValues でまとめて書き込む。
// 以前は setCellByColumnName_ で 1 セルずつ書いていたため、1 行で 9 回、
// 1 か月分の保存では数百回の書き込みが発生して保存が非常に遅かった。
//  - values: { 英語キー: 値 }。列はヘッダー名で解決する（列順が変わっても安全）。
//  - currentRow: その行の現在の値（getValues で読んだ配列）。書き込み範囲は
//    「対象列の最左〜最右」の連続範囲で、間に挟まる対象外の列は現在値をそのまま書き戻す。
//  - enum 列は setCellByColumnName_ と同様に日本語ラベルへ変換して書き込む。
// 戻り値: 書き込み後の行の値（currentRow のコピーに変更を反映したもの）。
function setRowValuesByColumnNames_(sheet, rowIndex, headers, currentRow, values) {
  const nextRow = (currentRow || []).slice();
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
    if (minIdx === -1 || idx < minIdx) minIdx = idx;
    if (idx > maxIdx) maxIdx = idx;
  });
  if (minIdx === -1 || !rowIndex || rowIndex < 1) return nextRow;
  sheet.getRange(rowIndex, minIdx + 1, 1, maxIdx - minIdx + 1)
    .setValues([nextRow.slice(minIdx, maxIdx + 1)]);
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
    const session = readToken_(body.token);
    delete body.token;
    const hasBody = Object.keys(body).length > 0;

    const needsAdmin = ADMIN_ACTIONS.indexOf(path) !== -1 || body.editorRole === 'admin'
      || (LIST_ACTIONS.indexOf(path) !== -1 && !params.staffId);
    if ((needsAdmin && !(session && session.admin)) || (path === 'payroll/payslip' && !session)) {
      output.setContent(JSON.stringify({
        success: false,
        loginRequired: true,
        error: 'ログインの有効期限が切れました。もう一度ログインしてください'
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
        result = handleUpdateAdmin(body);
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

function signToken_(text) {
  const props = PropertiesService.getScriptProperties();
  let secret = props.getProperty('SESSION_SECRET');
  if (!secret) {
    secret = Utilities.getUuid() + Utilities.getUuid();
    props.setProperty('SESSION_SECRET', secret);
  }
  return Utilities.base64Encode(Utilities.computeHmacSha256Signature(text, secret));
}

/** トークンを作る。有効期間は画面（AuthContext.tsx）と同じで、管理者 8 時間・スタッフ 24 時間。 */
function issueToken_(id, name, isAdmin) {
  const expires = Date.now() + (isAdmin ? 8 : 24) * 60 * 60 * 1000;
  const text = [expires, isAdmin ? 'admin' : 'staff', encodeURIComponent(id), encodeURIComponent(name)].join('|');
  return text + '|' + signToken_(text);
}

/** トークンが正しく、期限内なら { admin, id, name }。それ以外は null。 */
function readToken_(token) {
  const text = String(token || '');
  const end = text.lastIndexOf('|');
  if (end === -1 || text.slice(end + 1) !== signToken_(text.slice(0, end))) return null;
  const p = text.slice(0, end).split('|');
  if (Number(p[0]) < Date.now()) return null;
  return { admin: p[1] === 'admin', id: decodeURIComponent(p[2]), name: decodeURIComponent(p[3]) };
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
    const expected = hashPassword(password, staff.password_salt);
    if (expected !== staff.password_hash) {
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
      token: issueToken_(staff.staff_id, staff.name, false)
    };
  }

  // 2) Try admin
  const adminSheet = getOrCreateSheet(SHEETS.ADMINS);
  const adminData = sheetToObjects(adminSheet);
  const admin = adminData.find(a => String(a.email || '').trim().toLowerCase() === normalizedEmail);

  if (admin) {
    const expected = hashPassword(password, admin.password_salt);
    if (expected !== admin.password_hash) {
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
      token: issueToken_(admin.admin_id, admin.name, true)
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
 *   - 既定値0: monthly_salary, transportation, paid_leave_balance, birth_date
 *   - 給与・誕生日・有給日数は管理者画面から後で設定する想定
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

  // 簡易バリデーション
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { success: false, error: 'メールアドレスの形式が正しくありません' };
  }
  if (password.length < 8) {
    return { success: false, error: 'パスワードは8文字以上で設定してください' };
  }

  // 既存登録チェック（staff_master）
  const staffSheet = getOrCreateSheet(SHEETS.STAFF_MASTER);
  const staffData = sheetToObjects(staffSheet);
  if (staffData.find(function (s) { return String(s.email || '').toLowerCase() === email; })) {
    return { success: false, error: 'このメールアドレスは既に登録されています' };
  }
  if (isNameTaken_(staffData, name)) return { success: false, error: NAME_TAKEN_ERROR };

  // 既存登録チェック（admins）— 衝突を避ける
  const adminSheet = getOrCreateSheet(SHEETS.ADMINS);
  const adminData = sheetToObjects(adminSheet);
  if (adminData.find(function (a) { return String(a.email || '').toLowerCase() === email; })) {
    return { success: false, error: 'このメールアドレスは既に登録されています' };
  }

  // 作成
  const staffId = newStaffId_(staffData);
  const salt = generateSalt();
  const hash = hashPassword(password, salt);
  const today = Utilities.formatDate(new Date(), scriptTimeZone_(), 'yyyy-MM-dd');

  // 有給の記録を先に書く（途中で失敗しても、登録だけが残って付与がずれることがないように）
  startPaidLeave_(readPaidLeaveGrantRows_(), { staff_id: staffId, name: name }, today, [], 0, today);
  // ヘッダー: staff_id, email, password_hash, password_salt, name,
  //          monthly_salary, transportation, hire_date, paid_leave_balance, status, birth_date
  staffSheet.appendRow([
    staffId, email, hash, salt, name,
    0, 0, today, 0, localizeEnumValue_('active'), ''
  ]);

  return {
    success: true,
    isAdmin: false,
    staffInfo: {
      staffId: staffId,
      email: email,
      name: name,
      status: 'active'
    },
    token: issueToken_(staffId, name, false)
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
  // date 列は文字列で書き込んでいるが、Sheets が Date 型に自動変換する場合があるため両対応。
  let rowIndex = -1;
  const data = sheet.getDataRange().getValues();
  const headers = (data && data[0]) ? data[0] : [];

  for (let i = 1; i < data.length; i++) {
    const rowDate = formatDateOnly_(data[i][0]);
    if (rowDate === dateStr && data[i][1] === staffId) {
      rowIndex = i + 1;
      break;
    }
  }

  // Date オブジェクトとして書き込み、シート側で HH:mm 形式に表示させる。
  // toISOString() の UTC-Z 文字列はスプレッドシート上で読みづらいため。
  const timeValue = now;

  // Column index reference (1-based) for new schema (no GPS):
  // 1=date, 2=staff_id, 3=name, 4=clock_in, 5=clock_out, 6=clock_out_type,
  // 7=break_minutes, 8=break_minutes_is_manual, 9=work_minutes,
  // 10=late_minutes, 11=early_leave_minutes,
  // 12=is_holiday, 13=remarks, 14=source
  //
  // 【高速化】以前は判定のたびに getRange().getValue() でセルを 1 つずつ読み、
  // 書き込みも 1 セルずつ行っていた（読み書きが交互になると毎回シートとの往復が
  // 発生して遅い）。判定は直前に読んだ data を使い、書き込みは 1 回にまとめる。
  // 判定内容・書き込む値は以前と同じ。
  let finalRow; // 書き込み後のこの行の値（応答の組み立てに使う）

  if (rowIndex === -1) {
    // Create new record
    const newRow = [
      dateStr, staffId, staff.name,
      '', '', '',           // clock_in, clock_out, clock_out_type
      0, false,              // break_minutes, break_minutes_is_manual
      0, 0, 0,               // work_minutes, late_minutes, early_leave_minutes
      false, '',             // is_holiday, remarks
      localizeEnumValue_('punch')  // source
    ];

    if (type === 'clock_in') {
      newRow[3] = timeValue;
    } else {
      return {
        success: false,
        error: '今日の出勤打刻が記録されていません。日付をまたいだ退勤は、出勤簿の画面で前の日の行に入力してください',
      };
    }

    sheet.appendRow(newRow);
    rowIndex = sheet.getLastRow();
    finalRow = newRow;
  } else {
    const row = data[rowIndex - 1].slice();
    if (type === 'clock_in') {
      // 同日2回目以降の出勤打刻はブロック（誤操作防止）。
      const existingClockIn = row[3];
      if (existingClockIn) {
        return { success: false, error: '本日は既に出勤打刻されています' };
      }
      sheet.getRange(rowIndex, 4).setValue(timeValue);
      row[3] = timeValue;
    } else if (type === 'clock_out') {
      const existingClockIn = row[3];
      if (!existingClockIn) {
        return { success: false, error: '出勤打刻が記録されていません' };
      }
      const existingClockOut = row[4];
      if (existingClockOut) {
        return { success: false, error: '本日は既に退勤打刻されています' };
      }
      row[4] = timeValue;
      row[5] = localizeEnumValue_('normal');

      const elapsedMinutes = minutesBetween_(formatTimeOnly_(existingClockIn), formatTimeOnly_(now));
      if (row[7] !== true) row[6] = computeLegalBreakMinutes_(elapsedMinutes);
      row[8] = Math.max(0, elapsedMinutes - safeNumber_(row[6], 0));
      // 退勤(5列目)〜実労働分(9列目)を 1 回で書き込む。間の「休憩手動」(8列目)は
      // 読んだ値をそのまま書き戻す。休憩・実労働は算出できた場合だけ値が変わる。
      while (row.length < 9) row.push('');
      sheet.getRange(rowIndex, 5, 1, 5).setValues([row.slice(4, 9)]);
    }
    finalRow = row;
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
  markAttendanceLogDirty_(staffId, yearMonth);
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

  const sheet = getAttendanceSheet(year, month);
  const data = sheetToObjects(sheet);
  const todayRecord = data.find(r => formatDateOnly_(r.date) === targetDate && r.staff_id === staffId);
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
      return {
        date: formatDateOnly_(r.date),
        staffId: r.staff_id,
        name: r.name,
        clockIn: toIsoString_(r.clock_in),
        clockOut: toIsoString_(r.clock_out),
        breakMinutes: entry.breakMinutes,
        breakMinutesIsManual: entry.breakMinutesIsManual,
        workMinutes: attendanceFacts_(r).workMinutes,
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
 *   counts: 承認待ちの件数。取得に失敗した項目は null
 */
function handleGetDashboardSummary() {
  // 有給の付与・シフト表の「有給」を先に反映する（件数や残日数に反映された状態で返す）
  runPaidLeaveAutoJobs_();
  const staffRes = handleGetStaffList();
  const staff = staffRes && staffRes.success ? staffRes.data : [];

  // 今日の勤怠: buildTodayAttendance_ と同じ「今日」判定・同じ行の選び方（最初に一致した行）
  const todayStr = Utilities.formatDate(new Date(), scriptTimeZone_(), 'yyyy-MM-dd');
  const parts = todayStr.split('-');
  const rows = sheetToObjects(getAttendanceSheet(Number(parts[0]), Number(parts[1])));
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
    data: {
      staffId: staff.staff_id,
      email: staff.email,
      name: staff.name,
      monthlySalary: safeNumber_(staff.monthly_salary, 0),
      transportation: safeNumber_(staff.transportation, 0),
      // 数字・'未加入'・''（未登録）のどれか
      standardMonthly: staff.standard_monthly || '',
      employmentEnrollment: staff.employment_enrollment || '',
      retireDate: toYmdString_(staff.retire_date),
      // 月給・交通費・標準報酬月額を途中で変えたときの、前の額（古い順）
      payHistory: readSheetRows_(SHEETS.PAY_HISTORY)
        .filter(function (h) { return String(h.staff_id) === String(staffId); })
        .map(function (h) {
          return {
            untilMonth: formatYearMonthValue_(h.until_month),
            monthlySalary: safeNumber_(h.monthly_salary, 0),
            transportation: safeNumber_(h.transportation, 0),
            standardMonthly: h.standard_monthly || '',
          };
        })
        .sort(function (a, b) { return a.untilMonth < b.untilMonth ? -1 : 1; }),
      // シートの日付セルはそのまま返すと「2026-01-13T15:00:00.000Z」（UTC）になり、
      // 画面で 1 日前に見えたり、入力欄に表示されなかったりするため 'YYYY-MM-DD' にそろえる
      hireDate: toYmdString_(staff.hire_date) || (staff.hire_date ? String(staff.hire_date) : ''),
      paidLeaveBalance: safeNumber_(staff.paid_leave_balance, 0),
      // 有給の付与の記録が、入社日と合っていない（スプレッドシートで入社日を直接書き換えたとき）
      leaveNeedsRecount: paidLeaveNeedsRecount_(staff, readPaidLeaveGrantRows_().rows),
      status: staff.status,
      birthDate: toYmdString_(staff.birth_date) || (staff.birth_date ? String(staff.birth_date) : '')
    }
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
    if (isNameTaken_(staffData, name, staffId)) throw new Error(NAME_TAKEN_ERROR);
    return name;
  });
  read('email', 'email', function (value) {
    const email = String(value).trim().toLowerCase();
    if (!email) throw new Error('メールアドレスを入力してください');
    if (staffData.some(function (s) { return String(s.staff_id) !== staffId && String(s.email || '').trim().toLowerCase() === email; })) {
      throw new Error('このメールアドレスは既に登録されています');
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
  if (body.password) {
    values.password_salt = generateSalt();
    values.password_hash = hashPassword(String(body.password), values.password_salt);
  }

  const next = Object.assign({}, current, values);
  const retired = toYmdString_(next.retire_date);
  if (retired && retired < toYmdString_(next.hire_date)) throw new Error('退職日が、入社日より前になっています');
  if (next.status === 'inactive' && !retired) throw new Error('「退職」にするときは、退職日を入力してください');
  if (current.status === 'inactive' && next.status === 'active' && retired && retired < todayYmd_()) {
    throw new Error('在籍中に戻すときは、退職日を空にしてください（退職日より後の給与が計算されないため）');
  }
  return values;
}

/** 有給残日数の入力（1 日単位）。数え直した残日数がマイナスのとき（付与日より前に取ったとき）だけ、その値まで認める。 */
function leaveBalanceInput_(value, recounted) {
  const n = Number(value);
  if (!(n % 1 === 0 && n >= Math.min(0, recounted || 0) && n <= 100)) throw new Error('有給残日数は、0 以上の整数で入力してください');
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
    const recount = recountPaidLeave_(hireDate, [], today);
    const check = recount.grants.length ? paidLeaveCheck_(body, hireDate, recount, [], balance) : null;
    if (check) return check;
    // 有給の記録を先に書く（途中で失敗しても、登録だけが残って付与がずれることがないように）
    startPaidLeave_(readPaidLeaveGrantRows_(), values, hireDate, recount.grants, balance, today);
    table.sheet.appendRow(toTableRow_(table, values));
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

  // 有給残日数: 画面を開いた後に自動付与・承認で変わっていたら、古い値で上書きせずに知らせる
  const balance = safeNumber_(current.paid_leave_balance, 0);
  const isGiven = function (value) { return value !== undefined && value !== null && value !== ''; };
  const nextBalance = isGiven(body.paidLeaveBalance) ? Number(body.paidLeaveBalance) : balance;
  if (isGiven(body.paidLeaveBalance) && isGiven(body.paidLeaveBalanceBefore) && Number(body.paidLeaveBalanceBefore) !== balance) {
    return {
      success: false,
      error: '有給残日数が、画面を開いた後に付与や承認で変わっています（現在 ' + balance + ' 日）。画面を開き直してから、もう一度変更してください',
    };
  }

  // 入社日を直したときと、退職した人を在籍に戻したときは、有給を入社日から数え直し、残日数を確かめてもらう
  const today = todayYmd_();
  const hireDate = toYmdString_(values.hire_date !== undefined ? values.hire_date : current.hire_date);
  const recounts = !!hireDate && (values.hire_date !== undefined || (current.status === 'inactive' && values.status === 'active'));
  const ledger = readPaidLeaveGrantRows_();
  const mine = ledger.rows.filter(function (r) { return r.staffId === String(current.staff_id); });
  const recount = recounts && recountPaidLeave_(hireDate, readPaidLeaveRows_().rows.filter(function (r) {
    return r.staffId === String(current.staff_id) && r.status === 'approved';
  }).map(function (r) { return r.date; }), today);
  const check = recounts ? paidLeaveCheck_(body, hireDate, recount, mine, balance) : null;
  if (check) return check;
  if (nextBalance !== balance) values.paid_leave_balance = leaveBalanceInput_(nextBalance, recount && recount.balance);

  // 月給・交通費・標準報酬月額: 何月分の給与から変えるかを決めて、それまでの額を残す。
  // 未登録だったものを初めて登録するときは、前の月の計算にも同じ額を使う
  const before = payTermsFor_([], current, '');
  const next = payTermsFor_([], Object.assign({}, current, values), '');
  const changesRegistered = (before.monthlySalary > 0
      && (before.monthlySalary !== next.monthlySalary || before.transportation !== next.transportation))
    || (before.standardMonthly !== '' && before.standardMonthly !== next.standardMonthly);
  if (changesRegistered) {
    const fromMonth = formatYearMonthValue_(body.payFromMonth);
    if (!fromMonth) return { success: false, error: '月給・交通費・標準報酬月額を、何月分の給与から変えるかを選んでください' };
    recordPayTermsChange_(current, next, fromMonth, session.name);
  }

  setRowValuesByColumnNames_(table.sheet, index + 2, table.headers, rows[index + 1], values);

  if (recounts && body.leaveCheckedFor === hireDate) {
    startPaidLeave_(ledger, Object.assign({}, current, values), hireDate, recount.grants, nextBalance, today);
  } else if (nextBalance !== balance) {
    appendPaidLeaveGrantEntries_(ledger, [{
      id: generateId(),
      staff_id: current.staff_id,
      name: String(values.name || current.name),
      kind: 'adjust',
      target_date: today,
      days: nextBalance - balance,
      balance_after: nextBalance,
      recorded_at: new Date().toISOString(),
      remarks: '管理者が有給残日数を ' + balance + ' 日 → ' + nextBalance + ' 日に変更',
    }]);
  }
  // 入社日・在籍状況が変わったら、有給の付与予定が変わるので、今日の処理をやり直す
  const changed = function (key) { return values[key] !== undefined && values[key] !== current[key]; };
  if (changed('status') || (values.hire_date !== undefined && values.hire_date !== toYmdString_(current.hire_date))) {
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

/** 同じデータを書き換える処理（有給・打刻・出勤簿・申請・給与の確定）を、1 つずつ順番に実行する。 */
function withDataLock_(fn) {
  const lock = LockService.getUserLock();
  if (!lock.tryLock(10000)) {
    return { success: false, error: 'ほかの操作と重なりました。少し待ってからもう一度お試しください' };
  }
  try {
    return fn();
  } finally {
    releaseDataLock_(lock);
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
 */
function seenStatusError_(body, status) {
  const seen = body && body.seenStatus ? String(body.seenStatus) : '';
  return !seen || seen === status ? '' : '画面を開いた後に「' + localizeEnumValue_(status) + '」に変わっています。画面を読み込み直してください';
}

/** 有給休暇シートの全行を読む（取得日は 'YYYY-MM-DD'、状態は英語キーに正規化）。 */
function readPaidLeaveRows_() {
  const sheet = getOrCreateSheet(SHEETS.PAID_LEAVE);
  const values = sheet.getDataRange().getValues();
  const headers = (values && values[0]) ? values[0] : [];
  const rows = [];
  for (let i = 1; i < values.length; i++) {
    const o = rowToObject_(headers, values[i]);
    if (!o.id && !o.staff_id) continue;
    rows.push({
      rowIndex: i + 1,
      id: String(o.id || ''),
      staffId: String(o.staff_id || ''),
      date: formatDateOnly_(o.leave_date),
      status: o.status || 'pending',
      remarks: String(o.remarks || ''),
      approvedDate: toYmdString_(o.approved_date),
    });
  }
  return { sheet: sheet, headers: headers, rows: rows };
}

/**
 * 有給休暇シートに申請を 1 行追加する（列は見出し名で合わせる）。
 * opts（任意）: { status: 'approved', approvedDate, remarks } — 管理者が登録する場合に使う。
 * 省略時は従来どおり承認待ち。
 */
function appendPaidLeaveRow_(ctx, staff, leaveDate, requestedAt, opts) {
  const headers = ctx.headers && ctx.headers.length ? ctx.headers : getHeaderRow_(ctx.sheet);
  const width = Math.max(headers.length, 8);
  const row = new Array(width).fill('');
  const o = opts || {};
  const values = {
    id: generateId(),
    staff_id: staff.staff_id,
    name: staff.name,
    request_date: requestedAt,
    leave_date: leaveDate,
    status: localizeEnumValue_(o.status || 'pending'),
    approved_date: o.approvedDate || '',
    remarks: o.remarks || '',
  };
  // 見出しが見つからない場合は従来の列順（id, staff_id, name, request_date, leave_date, status, approved_date, remarks）
  const fallbackOrder = ['id', 'staff_id', 'name', 'request_date', 'leave_date', 'status', 'approved_date', 'remarks'];
  fallbackOrder.forEach(function (key, i) {
    const idx = findHeaderIndex_(headers, key);
    row[idx === -1 ? i : idx] = values[key];
  });
  ctx.sheet.appendRow(row);
  return values.id;
}

/** スタッフの有給の状況（残日数・承認待ち・あと何日申請できるか）。 */
function paidLeaveAvailability_(staff, rows) {
  const balance = safeNumber_(staff.paid_leave_balance, 0);
  const pending = rows.filter(function (r) { return r.staffId === String(staff.staff_id) && r.status === 'pending'; }).length;
  return { balance: balance, pending: pending, available: balance - pending };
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
  const balance = safeNumber_(staff.paid_leave_balance, 0);
  const pending = history.filter(h => (h.status || 'pending') === 'pending').length;

  // 次の付与（日付・日数）と、年 5 日のお知らせ。取得に失敗しても残日数の表示は妨げない
  let nextGrant = null;
  let notice = null;
  try {
    const today = todayYmd_();
    const ledger = readPaidLeaveGrantRows_().rows.filter(function (r) { return r.staffId === staffId; });
    nextGrant = nextPaidLeaveGrant_(staff, ledger, today);
    const mine = history.map(function (h) {
      return { date: formatDateOnly_(h.leave_date), status: h.status || 'pending' };
    });
    notice = paidLeaveStaffNotice_(ledger, mine, today);
  } catch (e) {
    Logger.log('handleGetPaidLeaveBalance: nextGrant/notice failed: ' + (e && e.message ? e.message : e));
  }

  return {
    success: true,
    data: {
      balance: balance,
      pending: pending,
      available: balance - pending,
      nextGrant: nextGrant,
      notice: notice,
      history: history.map(h => ({
        id: h.id,
        staffId: h.staff_id,
        name: h.name,
        requestDate: h.request_date,
        // シートが日付型に変換している場合があるため 'YYYY-MM-DD' に揃える
        leaveDate: formatDateOnly_(h.leave_date) || h.leave_date,
        status: h.status,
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
    const av = paidLeaveAvailability_(staff, ctx.rows);
    if (av.available < 1) {
      return {
        success: false,
        // スタッフには有給の日数を見せない（管理者の指示）
        error: '有給の日数が足りないため申請できません。管理者に相談してください。',
      };
    }
    const requestId = appendPaidLeaveRow_(ctx, staff, leaveDate, new Date().toISOString());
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
 */
function planPaidLeaveSync_(staff, targetYearMonth, requestedDates) {
  const staffId = String(staff.staff_id);
  const prefix = targetYearMonth + '-';
  const desired = {};
  for (let i = 0; i < requestedDates.length; i++) {
    const d = String(requestedDates[i] || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || d.indexOf(prefix) !== 0) {
      return { ok: false, error: '有給の日付が対象月の範囲外です: ' + requestedDates[i] };
    }
    desired[d] = true;
  }

  const ctx = readPaidLeaveRows_();
  const mine = ctx.rows.filter(function (r) { return r.staffId === staffId; });
  const inMonth = function (r) { return r.date.indexOf(prefix) === 0; };
  const activeByDate = {};
  mine.filter(inMonth).forEach(function (r) {
    if (r.status === 'approved' || (r.status === 'pending' && !activeByDate[r.date])) activeByDate[r.date] = r;
  });

  const toAppend = Object.keys(desired).filter(function (d) { return !activeByDate[d]; }).sort();
  const toDelete = mine.filter(inMonth)
    .filter(function (r) { return r.status === 'pending' && !desired[r.date]; })
    .map(function (r) { return r.rowIndex; });

  const balance = safeNumber_(staff.paid_leave_balance, 0);
  const pendingOther = mine.filter(function (r) { return r.status === 'pending' && !inMonth(r); }).length;
  const pendingInMonthNow = mine.filter(function (r) { return r.status === 'pending' && inMonth(r); }).length;
  const pendingInMonthAfter = Object.keys(desired).filter(function (d) {
    return !(activeByDate[d] && activeByDate[d].status === 'approved');
  }).length;
  const limit = balance - pendingOther;
  if (pendingInMonthAfter > Math.max(limit, pendingInMonthNow)) {
    return {
      ok: false,
      // スタッフには有給の日数を見せない（管理者の指示）
      error: '有給の日数が足りないため、選んだ日をすべては申請できません。管理者に相談してください。',
    };
  }
  return { ok: true, ctx: ctx, desired: desired, toAppend: toAppend, toDelete: toDelete, pendingInMonthAfter: pendingInMonthAfter };
}

/** planPaidLeaveSync_ の計画を書き込む（追加 → 削除の順。削除は下の行から）。 */
function applyPaidLeaveSync_(staff, plan) {
  const now = new Date().toISOString();
  plan.toAppend.forEach(function (d) { appendPaidLeaveRow_(plan.ctx, staff, d, now); });
  plan.toDelete.slice().sort(function (a, b) { return b - a; }).forEach(function (rowIndex) {
    try { plan.ctx.sheet.deleteRow(rowIndex); } catch (e) { Logger.log('paid leave deleteRow failed: ' + (e && e.message)); }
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
      status: l.status,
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
 *  - reason（任意）は備考に書く（却下理由など）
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
    const remarks = reason === null ? {} : { remarks: textCell_(reason) };
    if (leave.status === status) {
      if (reason !== null) updatePaidLeaveRow_(ctx, leave, remarks);
      return { success: true, data: { unchanged: true } };
    }

    const staffSheet = getOrCreateSheet(SHEETS.STAFF_MASTER);
    const staffRows = sheetToObjects(staffSheet);
    const staffIndex = staffRows.findIndex(function (s) { return String(s.staff_id) === leave.staffId; });
    if (staffIndex === -1) return { success: false, error: 'スタッフが見つかりません' };
    const staff = staffRows[staffIndex];
    const balance = safeNumber_(staff.paid_leave_balance, 0);
    if (status === 'approved') {
      if (ctx.rows.some(function (r) { return r.staffId === leave.staffId && r.date === leave.date && r.status === 'approved'; })) {
        return { success: false, error: 'この日はすでに有給（承認済み）として登録されています' };
      }
      if (balance < 1) return { success: false, error: '有給の残り日数が足りません（残り ' + balance + ' 日）' };
    }
    const problem = status === 'approved' ? paidLeaveDayProblem_(staff, leave.date) : payrollLockError_(leave.staffId, leave.date.slice(0, 7));
    if (problem) return { success: false, error: problem };

    updatePaidLeaveRow_(ctx, leave, Object.assign({
      status: status,
      approved_date: status === 'approved' ? new Date().toISOString() : '',
    }, remarks));
    const delta = (status === 'approved' ? -1 : 0) + (leave.status === 'approved' ? 1 : 0);
    if (delta !== 0) {
      setCellByColumnName_(staffSheet, staffIndex + 2, getHeaderRow_(staffSheet), 'paid_leave_balance', balance + delta);
      markAttendanceLogDirty_(leave.staffId, leave.date.slice(0, 7));
    }
    return { success: true };
  });
}

/** 有給休暇シートの 1 行を書き換える（row は readPaidLeaveRows_ の 1 件）。 */
function updatePaidLeaveRow_(ctx, row, values) {
  Object.keys(values).forEach(function (key) { setCellByColumnName_(ctx.sheet, row.rowIndex, ctx.headers, key, values[key]); });
}

/** その日を有給にできない理由。なければ空文字。 */
function paidLeaveDayProblem_(staff, ymd) {
  const hired = toYmdString_(staff.hire_date);
  const retired = toYmdString_(staff.retire_date);
  if ((hired && ymd < hired) || (retired && ymd > retired)) return '入社日より前、または退職日より後の日は、有給にできません';
  const worked = readSheetRows_(attendanceSheetName_(Number(ymd.slice(0, 4)), Number(ymd.slice(5, 7)))).some(function (r) {
    return String(r.staff_id) === String(staff.staff_id) && formatDateOnly_(r.date) === ymd && (r.clock_in || attendanceFacts_(r).workMinutes > 0);
  });
  if (worked) return 'この日は出勤の記録があるため、有給にできません（出勤の記録が間違いなら、先に出勤簿を直してください）';
  return payrollLockError_(staff.staff_id, ymd.slice(0, 7));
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
//   - 処理は 1 日 1 回（その日の最初の読み込み、または 10 分ごとのトリガー）。何度呼んでも結果は同じ。
//   - この仕組みを入れる前から登録されているスタッフは、まだ有効期限内の過去の付与分も一度だけ付与する。
//     これ以降に登録されたスタッフには「開始」の記録を付け、登録日より後の付与だけを自動で足す
//     （登録時の残日数に、それより前の付与分が含まれているため）。
//   - 入社日を登録・変更したときと、退職した人を在籍に戻したときは、入社日から数え直した付与と残日数を
//     管理者に見せ、残日数を確かめてもらってから、記録を作り直す（recountPaidLeave_ / startPaidLeave_）。
//   - スプレッドシートで入社日を直接書き換えると、記録と付与日が合わなくなる。その間は自動の付与と時効を止め、
//     有給休暇の画面で知らせる（paidLeaveRecordMatches_）。
//   - 管理者がスタッフ管理で残日数を変えた場合は「調整」として記録する。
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
 * 日付の値を 'YYYY-MM-DD' にそろえる。読めない値は ''。
 *  - Date（シートの日付セル）→ スクリプトのタイムゾーンの日付
 *  - 'YYYY-MM-DD' / 'YYYY/M/D'
 *  - 時刻付き（'2026-01-13T15:00:00.000Z' など）→ 日時として読み、スクリプトのタイムゾーンの日付
 */
function toYmdString_(value) {
  if (value === null || value === undefined || value === '') return '';
  if (value instanceof Date) {
    if (isNaN(value.getTime())) return '';
    return Utilities.formatDate(value, scriptTimeZone_(), 'yyyy-MM-dd');
  }
  const s = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) {
    const dt = new Date(s);
    return isNaN(dt.getTime()) ? '' : Utilities.formatDate(dt, scriptTimeZone_(), 'yyyy-MM-dd');
  }
  const m = s.match(/^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})$/);
  if (!m) return '';
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > daysInMonth_(y, mo)) return '';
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
  const first = values && values[0] ? values[0] : [];
  const headers = first.some(function (h) { return h !== '' && h != null; })
    ? first
    : localizeHeaders_(PAID_LEAVE_GRANT_HEADERS);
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
    });
  }
  return { sheet: sheet, headers: headers, rows: rows };
}

/** 有給付与履歴シートに記録を追加する（entry は英語キーのオブジェクト）。 */
function appendPaidLeaveGrantEntries_(ctx, entries) {
  if (!entries || !entries.length) return;
  const headers = ctx.headers;
  const width = Math.max(headers.length, PAID_LEAVE_GRANT_HEADERS.length);
  entries.forEach(function (e) {
    const row = new Array(width).fill('');
    PAID_LEAVE_GRANT_HEADERS.forEach(function (key, i) {
      const idx = findHeaderIndex_(headers, key);
      let v = e[key];
      if (key === 'kind') v = PAID_LEAVE_GRANT_KIND_LABELS[v] || v;
      row[idx === -1 ? i : idx] = (v === undefined || v === null) ? '' : v;
    });
    ctx.sheet.appendRow(row);
  });
}

/**
 * 入社日から、今日までの有給を数え直す。使った日（承認済みの有給。これからの予定も含む）は、
 * その日に使えるいちばん古い付与分から引く。入社日より前の有給（前に勤めていたときの分）は数えない。
 * 戻り値: { grants: まだ有効な付与 [{ grantNo, date, days }], used: 使った日数, uncovered: 使える付与がない日, balance: 残日数 }
 */
function recountPaidLeave_(hireYmd, leaveDates, todayYmd) {
  const grants = [];
  for (let n = 1; hireYmd && n <= 100; n++) {
    const date = paidLeaveGrantDate_(hireYmd, n);
    if (date > todayYmd) break;
    grants.push({ grantNo: n, date: date, days: paidLeaveGrantDays_(n), left: paidLeaveGrantDays_(n) });
  }
  const used = leaveDates.filter(function (d) { return d >= hireYmd; }).sort();
  const uncovered = used.filter(function (d) {
    const grant = grants.find(function (g) { return g.left > 0 && g.date <= d && d < paidLeaveLapseDate_(g.date); });
    if (grant) grant.left--;
    return !grant;
  });
  const valid = grants.filter(function (g) { return todayYmd < paidLeaveLapseDate_(g.date); });
  return {
    grants: valid,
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
function paidLeaveRecordMatches_(hireYmd, ledger, todayYmd) {
  const record = paidLeaveRecord_(ledger);
  const isWrong = Object.keys(record.grantDates).some(function (n) {
    return record.grantDates[n] !== paidLeaveGrantDate_(hireYmd, Number(n));
  });
  return !isWrong && recountPaidLeave_(hireYmd, [], todayYmd).grants.every(function (g) {
    return record.grantDates[g.grantNo] || g.date > record.startDate;
  });
}

/**
 * 入社日から数え直した結果が今の記録と違うときに、管理者に残日数を確かめてもらうための応答を返す。
 * 確かめ済み（leaveCheckedFor に、見せた入社日が入っている）か、違いがなければ null。
 */
function paidLeaveCheck_(body, hireYmd, recount, ledger, balance) {
  const recorded = paidLeaveRecord_(ledger).grantDates;
  const isSame = recount.balance === balance
    && recount.grants.every(function (g) { return recorded[g.grantNo] === g.date; })
    && Object.keys(recorded).every(function (n) { return recorded[n] === paidLeaveGrantDate_(hireYmd, Number(n)); });
  if (isSame || body.leaveCheckedFor === hireYmd) return null;

  const jp = function (ymd) { return ymd.replace(/^(\d+)-0?(\d+)-0?(\d+)$/, '$1年$2月$3日'); };
  const adjusted = ledger.reduce(function (sum, r) { return r.kind === 'adjust' ? sum + r.days : sum; }, 0);
  const lines = recount.grants.map(function (g) {
    return '・付与: ' + jp(g.date) + 'に ' + g.days + ' 日（' + jp(paidLeaveExpiresOn_(g.date)) + 'まで）';
  });
  if (!lines.length) lines.push('・付与: まだありません（最初の付与は' + jp(paidLeaveGrantDate_(hireYmd, 1)) + '）');
  lines.push('・このアプリに記録のある有給（予定も含む）: ' + recount.used + ' 日');
  lines.push('・残日数: ' + recount.balance + ' 日（いまの値は ' + balance + ' 日）');
  if (recount.uncovered.length) {
    lines.push('・付与日より前か、残りがない日の有給: ' + recount.uncovered.map(jp).join('、') + '（入社日が正しいか確かめてください）');
  }
  if (adjusted) lines.push('・手で直した ' + (adjusted > 0 ? '+' : '') + adjusted + ' 日は、この残日数に入っていません');
  return {
    success: false,
    error: '入社日 ' + jp(hireYmd) + ' から有給を数え直しました。\n' + lines.join('\n')
      + '\nこのアプリに記録のない有給（登録する前に取った分など）があれば、その日数を引いて「有給休暇残日数」を直してください。よければ、もう一度保存してください。',
    leaveCheck: { hireDate: hireYmd, balance: recount.balance },
  };
}

/**
 * 有給の記録を、今日の残日数（balance）から始め直す。前の記録は「取消」にして残し、「開始」と、
 * まだ有効な付与（残日数に含まれている分。時効と年 5 日の計算に使う）を書く。
 */
function startPaidLeave_(ctx, staff, hireYmd, grants, balance, todayYmd) {
  ctx.rows.filter(function (r) { return r.staffId === String(staff.staff_id); }).forEach(function (r) {
    setCellByColumnName_(ctx.sheet, r.rowIndex, ctx.headers, 'kind', PAID_LEAVE_VOID_LABEL);
    setCellByColumnName_(ctx.sheet, r.rowIndex, ctx.headers, 'remarks',
      '取り消した記録（もとは「' + PAID_LEAVE_GRANT_KIND_LABELS[r.kind] + '」）。' + todayYmd + ' に入社日 ' + hireYmd + ' から数え直したため。' + r.remarks);
  });
  const recordedAt = new Date().toISOString();
  const entry = function (values) {
    return Object.assign({ id: generateId(), staff_id: staff.staff_id, name: staff.name || '', recorded_at: recordedAt }, values);
  };
  appendPaidLeaveGrantEntries_(ctx, grants.map(function (g) {
    return entry({
      kind: 'grant', target_date: g.date, days: g.days, grant_no: g.grantNo,
      service_length: paidLeaveServiceLabel_(g.grantNo), expires_on: paidLeaveExpiresOn_(g.date),
      remarks: '入社 ' + hireYmd + ' から数えた付与。「開始」の残日数に含まれている',
    });
  }).concat(entry({
    kind: 'start', target_date: todayYmd, days: 0, balance_after: balance,
    remarks: '今日の残日数 ' + balance + ' 日（今日までの付与分を含む）。明日からの付与は、入社日をもとに自動で足す',
  })));
}

/**
 * 1 人分の付与・時効を、今日の時点まで計算する（シートには書かない）。
 *  staff:  スタッフマスターの 1 行（英語キー）
 *  ledger: このスタッフの付与履歴（readPaidLeaveGrantRows_ の rows）
 *  leaveDates: このスタッフの承認済みの有給の日
 * 戻り値: { entries: 追加する記録, balance: 処理後の残日数, startBalance: 処理前の残日数 }
 */
function planPaidLeaveGrantsForStaff_(staff, ledger, todayYmd, leaveDates) {
  const startBalance = safeNumber_(staff.paid_leave_balance, 0);
  const result = { entries: [], balance: startBalance, startBalance: startBalance };
  const hire = toYmdString_(staff.hire_date);
  if (!hire || hire > todayYmd || !paidLeaveRecordMatches_(hire, ledger, todayYmd)) return result;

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
  const positiveAdjusts = ledger.filter(function (r) { return r.kind === 'adjust' && r.days > 0 && r.date; });

  // 今日までに来た付与のうち、まだ足していないもの
  const events = [];
  for (let n = 1; n <= 100; n++) {
    const gd = paidLeaveGrantDate_(hire, n);
    if (gd > todayYmd) break;
    if (grants[n]) continue;
    if (baseline) {
      if (gd <= baseline) continue; // 登録日までの分は、登録時の残日数に含まれている
    } else if (paidLeaveLapseDate_(gd) <= todayYmd) {
      continue; // 既に有効期限が過ぎた昔の付与は足さない
    }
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
    // 時効: 古い付与分から先に使ったとみなし、この付与分の残りを消す。
    // 残日数のうち、これより新しい付与分（と、それ以降に管理者が足した分）を除いた部分がこの付与分の残り。
    let newer = 0;
    Object.keys(grants).forEach(function (k) {
      const o = grants[k];
      if (o.grantNo > g.grantNo && o.active && !o.lapsed && o.date <= ev.date) newer += o.days;
    });
    positiveAdjusts.forEach(function (a) {
      if (a.date > g.date && a.date <= ev.date) newer += a.days;
    });
    // 期限より後の日の有給は、新しい付与分から使う（残日数からはすでに引いてあるので足し戻して数える）
    const later = leaveDates.filter(function (d) { return d >= ev.date; }).length;
    const remaining = Math.min(g.days, Math.max(0, balance + later - newer));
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
      remarks: remaining > 0
        ? g.date + ' 付与分のうち、使わなかった ' + remaining + ' 日が時効により消滅'
        : g.date + ' 付与分は使い切り（消滅する日数なし）',
    });
  });
  result.balance = balance;
  return result;
}

/**
 * 全スタッフ（退職者を除く）の付与・時効を今日の時点まで反映する。
 * 呼ぶ側でロックを取ること（ensurePaidLeaveGrantsCurrent_ / menuProcessPaidLeaveGrants）。
 * 戻り値: { changes: [{ staffId, name, entries }] }
 */
function processPaidLeaveGrants_(todayYmd) {
  const today = todayYmd || todayYmd_();
  const staffSheet = getOrCreateSheet(SHEETS.STAFF_MASTER);
  const staffValues = staffSheet.getDataRange().getValues();
  const staffHeaders = staffValues && staffValues[0] ? staffValues[0] : [];
  const ledgerCtx = readPaidLeaveGrantRows_();
  const leaves = readPaidLeaveRows_().rows.filter(function (r) { return r.status === 'approved'; });
  const changes = [];
  for (let i = 1; i < staffValues.length; i++) {
    const s = rowToObject_(staffHeaders, staffValues[i]);
    if (!s.staff_id || s.status === 'inactive') continue;
    const sid = String(s.staff_id);
    const mine = ledgerCtx.rows.filter(function (r) { return r.staffId === sid; });
    const leaveDates = leaves.filter(function (r) { return r.staffId === sid; }).map(function (r) { return r.date; });
    const plan = planPaidLeaveGrantsForStaff_(s, mine, today, leaveDates);
    if (!plan.entries.length) continue;
    // 記録 → 残日数の順に書く（記録があれば同じ付与を二度足さない）
    appendPaidLeaveGrantEntries_(ledgerCtx, plan.entries);
    const delta = plan.balance - plan.startBalance;
    if (delta !== 0) {
      // 計算の間に残日数が変わっていても取りこぼさないよう、書く直前の値に差分を足す
      const fresh = safeNumber_(getCellByColumnName_(staffSheet, i + 1, staffHeaders, 'paid_leave_balance'), 0);
      setCellByColumnName_(staffSheet, i + 1, staffHeaders, 'paid_leave_balance', fresh + delta);
    }
    changes.push({ staffId: sid, name: s.name || '', entries: plan.entries });
  }
  if (changes.length) SpreadsheetApp.flush();
  return { changes: changes };
}

/**
 * 付与日・時効の日が来ていれば反映する（1 日 1 回だけ実際に処理する）。
 * 他のロックの中から呼ばないこと（同じロックを二重に取らないため）。
 * 処理できなかった場合（ほかの処理が実行中など）は何もしない（次の読み込みで行う）。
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
    return null;
  } finally {
    try { scriptLock.releaseLock(); } catch (e) { /* ignore */ }
  }
}

/** 入社日・在籍状況の変更後に、今日の処理をやり直せるようにする。 */
function invalidatePaidLeaveGrantMarker_() {
  try { PropertiesService.getScriptProperties().deleteProperty(PAID_LEAVE_GRANT_DONE_PROP); } catch (e) { /* ignore */ }
  try { CacheService.getScriptCache().remove(PAID_LEAVE_GRANT_CACHE_PREFIX + todayYmd_()); } catch (e) { /* ignore */ }
}

/** 付与の記録が入社日と合っていないため、数え直しが必要か（それまで自動の付与と時効は止まる）。 */
function paidLeaveNeedsRecount_(staff, ledgerRows) {
  const hire = toYmdString_(staff.hire_date);
  return !!hire && !paidLeaveRecordMatches_(hire, ledgerRows.filter(function (r) { return r.staffId === String(staff.staff_id); }), todayYmd_());
}

/** 次の付与（まだ来ていない最初の付与日と日数）。入社日が無ければ null。 */
function nextPaidLeaveGrant_(staff, ledger, todayYmd) {
  const hire = toYmdString_(staff && staff.hire_date);
  if (!hire) return null;
  const granted = {};
  (ledger || []).forEach(function (r) {
    if (r.kind === 'grant' && r.grantNo > 0) granted[r.grantNo] = true;
  });
  for (let n = 1; n <= 100; n++) {
    const gd = paidLeaveGrantDate_(hire, n);
    if (gd <= todayYmd || granted[n]) continue;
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
    if (status === 'rejected') continue; // 却下の記録は残す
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
 *  - 残日数から 1 日引く。残日数（ほかの承認待ちを除く）が 1 日未満ならエラー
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
    const staffSheet = getOrCreateSheet(SHEETS.STAFF_MASTER);
    const staffRowIndex = findRowIndex(staffSheet, 'staff_id', staffId);
    if (staffRowIndex === -1) {
      return { success: false, error: 'スタッフが見つかりません' };
    }
    const staffHeaders = getHeaderRow_(staffSheet);
    const name = String(getCellByColumnName_(staffSheet, staffRowIndex, staffHeaders, 'name') || '');
    const balance = safeNumber_(getCellByColumnName_(staffSheet, staffRowIndex, staffHeaders, 'paid_leave_balance'), 0);

    const ctx = readPaidLeaveRows_();
    const mine = ctx.rows.filter(function (r) { return r.staffId === staffId; });
    if (mine.some(function (r) { return r.date === leaveDate && r.status === 'approved'; })) {
      return { success: false, error: 'この日はすでに有給（承認済み）として登録されています' };
    }
    const problem = paidLeaveDayProblem_(sheetToObjects(staffSheet)[staffRowIndex - 2], leaveDate);
    if (problem) return { success: false, error: problem };
    const pendingSame = mine.filter(function (r) { return r.date === leaveDate && r.status === 'pending'; })[0] || null;
    const pendingOther = mine.filter(function (r) { return r.status === 'pending' && r !== pendingSame; }).length;
    if (balance - pendingOther < 1) {
      return {
        success: false,
        error: '有給の残り日数が足りません（残り ' + balance + ' 日'
          + (pendingOther ? '・ほかの承認待ち ' + pendingOther + ' 日' : '') + '）',
      };
    }

    const nowIso = new Date().toISOString();
    const remark = '管理者が登録' + (note ? '：' + note : '');
    let requestId;
    if (pendingSame) {
      setCellByColumnName_(ctx.sheet, pendingSame.rowIndex, ctx.headers, 'status', 'approved');
      setCellByColumnName_(ctx.sheet, pendingSame.rowIndex, ctx.headers, 'approved_date', nowIso);
      setCellByColumnName_(ctx.sheet, pendingSame.rowIndex, ctx.headers, 'remarks', remark);
      requestId = pendingSame.id;
    } else {
      requestId = appendPaidLeaveRow_(ctx, { staff_id: staffId, name: name }, leaveDate, nowIso, {
        status: 'approved',
        approvedDate: nowIso,
        remarks: remark,
      });
    }
    setCellByColumnName_(staffSheet, staffRowIndex, staffHeaders, 'paid_leave_balance', balance - 1);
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
        balance: balance - 1,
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
    const balance = safeNumber_(s.paid_leave_balance, 0);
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
      pending: pending,
      available: balance - pending,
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
 *   extra    シフト表から登録した有給なのに、シフト表が「有給」ではない日（セルを空にしたとき。自動では取り消さない）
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
//     残日数を 1 日戻す。セルが空・列が無い（見出しが氏名と一致しない）場合は取り消さず、「有給休暇」画面で知らせる。
//     シートが無い月は何もしない。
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

/**
 * シフト表の「有給」を有給の記録に反映する（登録・取り消し）。呼ぶ側でロックを取ること。
 * 戻り値: { registered: [], cancelled: [], skipped: [] }（各要素 { staffId, name, date, reason? }）
 */
function syncShiftPaidLeave_(todayYmd) {
  const today = todayYmd || todayYmd_();
  const staffSheet = getOrCreateSheet(SHEETS.STAFF_MASTER);
  const staffValues = staffSheet.getDataRange().getValues();
  const staffHeaders = staffValues && staffValues[0] ? staffValues[0] : [];
  const staffById = {};
  const nameToId = {};
  for (let i = 1; i < staffValues.length; i++) {
    const s = rowToObject_(staffHeaders, staffValues[i]);
    if (!s.staff_id || s.status === 'inactive') continue;
    const sid = String(s.staff_id);
    staffById[sid] = { row: s, rowIndex: i + 1, name: String(s.name || ''), balance: safeNumber_(s.paid_leave_balance, 0), delta: 0 };
    if (s.name) nameToId[nameKey_(s.name)] = sid;
  }

  const win = collectShiftWindow_(nameToId, today);
  const ctx = readPaidLeaveRows_();
  const result = { registered: [], cancelled: [], skipped: [], repaired: [] };
  const nowIso = new Date().toISOString();

  // 0) 年を取り違えて登録した有給を直す（シフト表の日付セルの年がシートの年と違っていた不具合の後始末）。
  //    シフト表から登録した有給は、登録した日の前月〜3 か月先の日のはず。そこから外れていて、
  //    年を 1 つずらすと範囲に入り、その日がシフト表で「有給」なら、日付の年だけを直す
  //    （残日数はすでに 1 日引いてあるので変えない）。同じ日の希望休は取り消す。
  ctx.rows.forEach(function (r) {
    if (r.status !== 'approved' || r.remarks.indexOf(SHIFT_PAID_LEAVE_MARK) !== 0) return;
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
      setCellByColumnName_(ctx.sheet, r.rowIndex, ctx.headers, 'leave_date', fixed);
      setCellByColumnName_(ctx.sheet, r.rowIndex, ctx.headers, 'remarks', note);
      try {
        removeShiftRequestOffDays_(r.staffId, fixed);
      } catch (e) {
        Logger.log('syncShiftPaidLeave_: remove off day failed: ' + (e && e.message ? e.message : e));
      }
      const st = staffById[r.staffId];
      result.repaired.push({ staffId: r.staffId, name: st ? st.name : '', from: r.date, date: fixed });
      r.date = fixed;
      r.remarks = note;
      return true;
    });
  });

  const recordsByKey = {};
  const pendingCount = {};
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
    if (!sh || sh.isPaidLeave || sh.isTentative || payrollLockError_(r.staffId, r.date.slice(0, 7))) return;
    setCellByColumnName_(ctx.sheet, r.rowIndex, ctx.headers, 'status', 'rejected');
    setCellByColumnName_(ctx.sheet, r.rowIndex, ctx.headers, 'approved_date', '');
    setCellByColumnName_(ctx.sheet, r.rowIndex, ctx.headers, 'remarks',
      SHIFT_PAID_LEAVE_CANCEL_MARK + '（' + String(sh.rawCell || '') + '）');
    r.status = 'rejected';
    st.delta += 1;
    result.cancelled.push({ staffId: r.staffId, name: st.name, date: r.date });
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
    if (!pendingSame && recs.some(function (r) { return r.status === 'rejected' && r.remarks.indexOf(SHIFT_PAID_LEAVE_CANCEL_MARK) !== 0; })) {
      result.skipped.push({ staffId: sh.staffId, name: st.name, date: sh.date, reason: 'rejected' });
      return;
    }
    const problem = paidLeaveDayProblem_(st.row, sh.date);
    if (problem) {
      result.skipped.push({ staffId: sh.staffId, name: st.name, date: sh.date, reason: problem });
      return;
    }
    const pendingOther = (pendingCount[sh.staffId] || 0) - (pendingSame ? 1 : 0);
    if (st.balance + st.delta - pendingOther < 1) {
      result.skipped.push({ staffId: sh.staffId, name: st.name, date: sh.date, reason: 'balance' });
      return;
    }
    if (pendingSame) {
      setCellByColumnName_(ctx.sheet, pendingSame.rowIndex, ctx.headers, 'status', 'approved');
      setCellByColumnName_(ctx.sheet, pendingSame.rowIndex, ctx.headers, 'approved_date', nowIso);
      setCellByColumnName_(ctx.sheet, pendingSame.rowIndex, ctx.headers, 'remarks', SHIFT_PAID_LEAVE_MARK + '（承認待ちの申請を承認）');
      pendingSame.status = 'approved';
      pendingCount[sh.staffId] -= 1;
    } else {
      appendPaidLeaveRow_(ctx, { staff_id: sh.staffId, name: st.name }, sh.date, nowIso, {
        status: 'approved',
        approvedDate: nowIso,
        remarks: SHIFT_PAID_LEAVE_MARK,
      });
    }
    st.delta -= 1;
    try {
      removeShiftRequestOffDays_(sh.staffId, sh.date);
    } catch (e) {
      Logger.log('syncShiftPaidLeave_: remove off day failed: ' + (e && e.message ? e.message : e));
    }
    result.registered.push({ staffId: sh.staffId, name: st.name, date: sh.date });
  });

  // 3) 残日数を反映（書く直前の値に差分を足す）
  Object.keys(staffById).forEach(function (sid) {
    const st = staffById[sid];
    if (!st.delta) return;
    const fresh = safeNumber_(getCellByColumnName_(staffSheet, st.rowIndex, staffHeaders, 'paid_leave_balance'), 0);
    setCellByColumnName_(staffSheet, st.rowIndex, staffHeaders, 'paid_leave_balance', fresh + st.delta);
  });
  if (result.registered.length || result.cancelled.length || result.repaired.length) SpreadsheetApp.flush();
  return result;
}

/**
 * シフト表の「有給」を反映する（force でなければ 10 分に 1 回まで）。
 * 他のロックの中から呼ばないこと。ほかの処理が実行中なら何もしない（次の機会に行う）。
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
    return null;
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
    const reasonLabel = { rejected: '取り消し・却下済みのため', balance: '残日数が足りないため' };
    const lines = []
      .concat(res.registered.map(function (x) { return '登録: ' + x.name + ' ' + x.date; }))
      .concat(res.cancelled.map(function (x) { return '取り消し: ' + x.name + ' ' + x.date; }))
      .concat((res.repaired || []).map(function (x) { return '日付の年を修正: ' + x.name + ' ' + x.from + ' → ' + x.date; }))
      .concat(res.skipped.map(function (x) { return '登録しなかった: ' + x.name + ' ' + x.date + '（' + (reasonLabel[x.reason] || x.reason) + '）'; }));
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
    const lines = [];
    summary.changes.forEach(function (c) {
      c.entries.forEach(function (e) {
        if (e.kind === 'grant') lines.push(c.name + ': ' + e.target_date + ' に ' + e.days + ' 日を付与（勤続' + e.service_length + '）');
        if (e.kind === 'lapse') lines.push(c.name + ': ' + e.target_date + ' に ' + (-e.days) + ' 日が時効で消滅');
      });
    });
    ui.alert('有給の自動付与',
      lines.length ? lines.join('\n') + '\n\n「有給付与履歴」シートに記録しました。' : '新しく付与・消滅する分はありませんでした（反映済みです）。',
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
    const before = body.rows[n].before ? attendanceEntryFromInput_(body.rows[n].before) : null;
    if (before && (!isSameWork_(before, old) || before.remarks !== old.remarks.trim())) {
      return { success: false, error: shortDate_(date) + ' の勤怠が、画面を開いた後に変わっています。画面を読み込み直してから、もう一度入力してください' };
    }
    const sameWork = isSameWork_(old, next);
    if (sameWork && old.remarks.trim() === next.remarks) continue;
    const error = attendanceInputError_(next, date);
    if (error) return { success: false, error: shortDate_(date) + ': ' + error };

    changes.push({
      date: date,
      index: index,
      values: {
        clock_in: attendanceTimeCell_(date, next.clockIn),
        clock_out: attendanceTimeCell_(next.clockOut < next.clockIn ? nextDate_(date) : date, next.clockOut),
        clock_out_type: next.clockOut ? 'normal' : '',
        break_minutes: next.breakMinutes,
        break_minutes_is_manual: next.breakMinutesIsManual,
        work_minutes: next.clockIn && next.clockOut ? minutesBetween_(next.clockIn, next.clockOut) - next.breakMinutes : 0,
        late_minutes: 0,
        early_leave_minutes: 0,
        is_holiday: false,
        remarks: textCell_(next.remarks),
        source: sameWork && current ? current.source : 'manual',
      },
    });
    // 初めての入力は「手動」の印だけで分かるので、値を変えた・消したときと、管理者の修正を履歴に残す
    [['clock_in', old.clockIn, next.clockIn], ['clock_out', old.clockOut, next.clockOut],
      ['break_minutes', String(old.breakMinutes), String(next.breakMinutes)], ['remarks', old.remarks, next.remarks],
    ].forEach(function (x) {
      if (x[1] === x[2] || (!byAdmin && !old.clockIn && !old.clockOut)) return;
      history.push([
        date, staffId, HEADER_LABELS[x[0]], textCell_(x[1]), textCell_(x[2]), editedAt, editor,
        localizeEnumValue_(byAdmin ? 'admin' : 'staff'), textCell_(String(body.reason || '')),
      ]);
    });
  }

  const newRows = [];
  changes.forEach(function (c) {
    if (c.index) {
      setRowValuesByColumnNames_(sheet, c.index + 1, headers, values[c.index], c.values);
    } else {
      newRows.push(toTableRow_({ headers: headers }, Object.assign({ date: c.date, staff_id: staffId, name: staff.name }, c.values)));
    }
  });
  appendRows_(sheet, newRows);
  appendRows_(getOrCreateSheet(SHEETS.ATTENDANCE_HISTORY), history);
  if (changes.length) markAttendanceLogDirty_(staffId, yearMonth);
  return { success: true, data: { saved: changes.length } };
}

/** 勤怠シートの出勤・退勤に書く日時。 */
function attendanceTimeCell_(ymd, hhmm) {
  return hhmm ? new Date(ymd + 'T' + hhmm + ':00') : '';
}

// ============================================================
// Shift parser & handlers
// ============================================================

/**
 * シフトセル文字列をパース。
 *  - "9:00-18:00" → { isOff:false, startTime, endTime }
 *  - "休"          → { isOff:true }
 *  - 末尾 "(仮)"   → tentative:true
 */
/** シフト表のセルが「有給」を表すか（有給・有休・有給休暇・年休。空白は無視）。 */
function isPaidLeaveShiftText_(text) {
  const t = String(text == null ? '' : text).replace(/[\s　]/g, '');
  return t === '有給' || t === '有休' || t === '有給休暇' || t === '年休';
}

function parseShiftCell_(cellValue) {
  if (cellValue == null) return { defined: false, isTentative: false, isOff: false };
  let raw;
  if (cellValue instanceof Date) {
    raw = String(cellValue);
  } else {
    raw = String(cellValue);
  }
  raw = raw.trim();
  if (!raw) return { defined: false, isTentative: false, isOff: false };

  // 半角・全角の "(仮)" 両対応
  const tentative = /[\(（]仮[\)）]/.test(raw);
  const cleaned = raw.replace(/[\(（]仮[\)）]/g, '').trim();

  if (cleaned === '休' || cleaned === '×' || cleaned === '-' || cleaned === 'OFF' || cleaned === 'off') {
    return { defined: true, isOff: true, isTentative: tentative, rawCell: raw };
  }
  // 有給（勤務しない日なので休みとして扱い、表示は「有給」にする）。
  // 有給の記録への反映（残日数を減らす）は syncShiftPaidLeave_ が行う。
  if (isPaidLeaveShiftText_(cleaned)) {
    return { defined: true, isOff: true, isPaidLeave: true, isTentative: tentative, rawCell: raw };
  }

  // 全角コロン・全角ハイフン・全角数字を半角に正規化
  const normalized = cleaned
    .replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
    .replace(/[:：]/g, ':')
    .replace(/[~〜ー―—–-]/g, '-');

  const m = normalized.match(/^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/);
  if (m) {
    const startTime = String(m[1]).padStart(2, '0') + ':' + m[2];
    const endTime = String(m[3]).padStart(2, '0') + ':' + m[4];
    return { defined: true, isOff: false, isTentative: tentative, startTime, endTime, rawCell: raw };
  }

  return { defined: true, isOff: false, isTentative: tentative, parseError: raw, rawCell: raw };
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
 * 月次のシフトシート（shift_YYYYMM）から全スタッフ × 全日付分の Shift[] を返す。
 * 別の月の日付の行は使わず、数（skippedRows）だけを返す。前の月のシートを複製して作っている途中に、
 * 前の月の「有給」などを読み取って、有給を登録したり取り消したりしないため。
 */
function readShiftSheet_(year, month, nameToIdOpt) {
  const ss = getSpreadsheet();
  // 新名 (シフト_YYYYMM) を優先。無ければ旧名 (shift_YYYYMM) もフォールバックで参照する。
  const name = shiftSheetName(year, month);
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    const legacy = 'shift_' + year + String(month).padStart(2, '0');
    sheet = ss.getSheetByName(legacy);
  }
  if (!sheet) return { exists: false, shifts: [], skippedRows: 0 };

  const data = sheet.getDataRange().getValues();
  if (data.length < 2) return { exists: true, shifts: [], skippedRows: 0 };

  const headers = data[0].map(h => h == null ? '' : String(h).trim());
  // column 0 = 日付, column 1 = 曜日, column 2..N = staff names
  const staffCols = [];
  for (let c = 2; c < headers.length; c++) {
    if (headers[c]) staffCols.push({ name: headers[c], col: c });
  }

  // スタッフ名 → staff_id（呼び出し側で作ってあれば使い回す）
  const nameToId = nameToIdOpt || staffIdsByName_(readSheetRows_(SHEETS.STAFF_MASTER));

  const shifts = [];
  let skippedRows = 0;
  for (let r = 1; r < data.length; r++) {
    const dateRaw = data[r][0];
    if (!dateRaw) continue;
    const dateStr = formatDateValue_(dateRaw, year, month);
    if (!dateStr) continue;
    if (dateStr.slice(0, 7) !== year + '-' + pad2_(month)) {
      skippedRows++;
      continue;
    }

    staffCols.forEach(sc => {
      const parsed = parseShiftCell_(data[r][sc.col]);
      if (!parsed.defined) return;
      const staffId = nameToId[nameKey_(sc.name)];
      shifts.push({
        staffId: staffId || '',
        staffName: sc.name,
        date: dateStr,
        startTime: parsed.startTime,
        endTime: parsed.endTime,
        isOff: parsed.isOff,
        isPaidLeave: parsed.isPaidLeave === true,
        isTentative: parsed.isTentative,
        parseError: parsed.parseError,
        rawCell: parsed.rawCell
      });
    });
  }

  return { exists: true, shifts: shifts, skippedRows: skippedRows };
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

/** GET shifts/staff-month?staffId=&year=&month= → 当該スタッフの月次シフト */
function handleGetStaffMonthShifts(params) {
  const { staffId } = params;
  const year = parseInt(params.year, 10);
  const month = parseInt(params.month, 10);
  if (!staffId || !year || !month || month < 1 || month > 12) return { success: false, error: '必須パラメータが不正または不足しています' };
  const result = readShiftSheet_(year, month);
  // 承認済みの有給の日は、シフト表に「有給」と書いていなくても有給として返す（欠勤の申請を求めないため）
  const prefix = year + '-' + pad2_(month) + '-';
  const leaves = readSheetRows_(SHEETS.PAID_LEAVE).filter(function (r) {
    return r.staff_id === staffId && r.status === 'approved' && formatDateOnly_(r.leave_date).indexOf(prefix) === 0;
  }).map(function (r) {
    return { staffId: staffId, staffName: r.name, date: formatDateOnly_(r.leave_date), isOff: true, isPaidLeave: true, isTentative: false, rawCell: '有給' };
  });
  const shifts = result.shifts.filter(function (s) {
    return s.staffId === staffId && !leaves.some(function (l) { return l.date === s.date; });
  });
  return { success: true, data: { exists: result.exists, shifts: shifts.concat(leaves) } };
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

function createApplicationCore_(body, staff) {
  const staffId = staff.staff_id;
  const { type, reason, details } = body;
  const date = toYmdString_(body.date);
  if (!date || !APPLICATION_TYPE_LABELS[type] || !reason) {
    return { success: false, error: '必須項目が入力されていません' };
  }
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
  if (same.some(function (a) { return a.status === 'pending'; })) {
    return { success: false, error: '同じ申請がすでに承認待ちで存在します。承認/却下されるまでお待ちください。' };
  }
  if (same.some(function (a) { return a.status === 'approved'; })) {
    return { success: false, error: '同じ申請がすでに承認されています。' };
  }

  const id = 'AP' + Date.now() + Math.random().toString(36).slice(2, 6);
  const now = new Date().toISOString();
  const detailsObj = details || {};
  const colCount = Math.max(sheetHeaders.length, 13);
  const newRow = new Array(colCount).fill('');
  const setByKey = function (key, v) {
    const i = findHeaderIndex_(sheetHeaders, key);
    if (i !== -1 && i < newRow.length) newRow[i] = v;
  };
  setByKey('id', id);
  setByKey('staff_id', staffId);
  setByKey('staff_name', staff.name);
  setByKey('date', date);
  setByKey('type', localizeEnumValue_(type));
  setByKey('reason', textCell_(String(reason)));
  // details の各フィールドを列ごとに展開（旧 details_json は廃止）
  setByKey('reason_type', detailsObj.reasonType ? localizeEnumValue_(detailsObj.reasonType) : '');
  setByKey('planned_start', detailsObj.plannedStart || '');
  setByKey('planned_end', detailsObj.plannedEnd || '');
  setByKey('actual_start', detailsObj.actualStart || '');
  setByKey('actual_end', detailsObj.actualEnd || '');
  setByKey('planned_break_min', (detailsObj.plannedBreak !== undefined && detailsObj.plannedBreak !== null) ? Number(detailsObj.plannedBreak) : '');
  setByKey('actual_break_min', (detailsObj.actualBreak !== undefined && detailsObj.actualBreak !== null) ? Number(detailsObj.actualBreak) : '');
  setByKey('overtime_min', (detailsObj.overtimeMinutes !== undefined && detailsObj.overtimeMinutes !== null) ? Number(detailsObj.overtimeMinutes) : '');
  setByKey('status', localizeEnumValue_('pending'));
  setByKey('submitted_at', now);
  sheet.appendRow(newRow);
  // 次回 list/読込で確実に新行が見えるよう Spreadsheet 書込キャッシュを強制フラッシュ
  try { SpreadsheetApp.flush(); } catch (e) { /* ignore */ }

  return { success: true, data: { id } };
}

function handleListApplications(params) {
  const sheet = getOrCreateSheet(SHEETS.APPLICATIONS);
  const data = sheetToObjects(sheet);
  const { staffId, status, yearMonth } = params;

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
  return reviewApplication_(body.id, 'approved', '', session);
}

function handleRejectApplication(body, session) {
  const reason = String(body.rejectionReason || '').trim();
  if (!reason) return { success: false, error: '却下の理由を入力してください' };
  return reviewApplication_(body.id, 'rejected', reason, session);
}

/** 申請を承認・却下する。承認済みを却下に変えること（承認の取り消し）もできる。 */
function reviewApplication_(id, status, rejectionReason, session) {
  let reviewed = null;
  const result = withDataLock_(function () {
    const sheet = getOrCreateSheet(SHEETS.APPLICATIONS);
    const values = sheet.getDataRange().getValues();
    const index = values.findIndex(function (row, i) { return i > 0 && !!id && rowToObject_(values[0], row).id === id; });
    if (index === -1) return { success: false, error: '申請が見つかりません' };
    const app = rowToObject_(values[0], values[index]);
    if (app.status === status) return { success: true };
    const date = formatDateOnly_(app.date);
    const locked = payrollLockError_(app.staff_id, date.slice(0, 7));
    if (locked) return { success: false, error: locked };
    setRowValuesByColumnNames_(sheet, index + 1, values[0], values[index], {
      status: status,
      reviewed_at: new Date().toISOString(),
      reviewed_by: session.name,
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
    const newRank = SUBMISSION_STATUS_ORDER[r.status] || 0;
    const oldRank = SUBMISSION_STATUS_ORDER[best.status] || 0;
    if (newRank > oldRank) best = r;
  }
  return best;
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
 * - 前月に出勤の記録があり、出勤簿が未提出・差戻しの間: 提出のお知らせを出す（alertActive。期限を過ぎても出し続ける）
 * - 未提出でも打刻はできる（clockBlocked は常に false）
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
  const alertActive = !prevSubmitted && hasPrevAttendance;
  // 【撤去】未提出による打刻ブロックは廃止。clockBlocked は常に false を返す。
  // 提出のリマインドは alertActive（非ブロックの通知）のみで行う。
  const clockBlocked = false;

  return {
    today: Utilities.formatDate(d, scriptTimeZone_(), 'yyyy-MM-dd'),
    dayOfMonth: dayOfMonth,
    currentYearMonth: curYm,
    prevYearMonth: prevYm,
    prevStatus: prevStatus,
    hasPrevAttendance: hasPrevAttendance,
    deadlineDay: MONTHLY_SUBMISSION_DEADLINE_DAY,
    blockDay: MONTHLY_SUBMISSION_BLOCK_DAY,
    deadlineDate: deadlineDate,
    alertActive: alertActive,
    clockBlocked: clockBlocked,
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
        staff_id: staff.staff_id, staff_name: staff.name, year_month: yearMonth,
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
  const days = buildWorkDays_(src, staff).filter(function (d) { return d.inMonth && d.employed; });
  const absent = function (d) {
    return d.applications.some(function (a) { return a.type === 'absence' && a.status === 'approved'; });
  };
  if (!days.some(function (d) { return d.workMinutes > 0 || d.paidLeave || absent(d); })) return '出勤の記録が 1 日もありません';
  const noRecord = function (d) { return d.planned && !d.clockIn && !d.clockOut && !d.paidLeave && !absent(d); };
  const checks = [
    ['審査待ちの申請があります。管理者の承認後に提出してください', function (d) {
      return d.applications.some(function (a) { return a.status === 'pending'; });
    }],
    ['出勤か退勤の時刻が入っていません', function (d) { return !d.clockIn !== !d.clockOut; }],
    ['出勤・退勤・休憩の時刻を確認してください', function (d) { return !!d.timeError; }],
    ['有給の日に出勤の記録があります', function (d) { return d.paidLeave && d.workMinutes > 0; }],
    ['シフトでは出勤の日ですが、記録がありません。出勤した日は時刻を入れ、休んだ日は「欠勤」を申請してください。'
      + 'シフトが変わった日は、管理者にシフト表を直してもらってください', function (d) { return d.date <= src.today && noRecord(d); }],
    ['まだ終わっていない勤務の予定があります', function (d) { return d.date > src.today && noRecord(d); }],
  ];
  for (let i = 0; i < checks.length; i++) {
    const dates = days.filter(checks[i][1]).map(function (d) { return shortDate_(d.date); });
    if (dates.length) return checks[i][0] + ': ' + dates.join('、');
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
  const STATUS_ORDER = SUBMISSION_STATUS_ORDER;
  const dedupedMap = {};
  for (let i = 0; i < data.length; i++) {
    const r = data[i];
    if (!r.staff_id) continue;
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
    const newRank = STATUS_ORDER[r.status] || 0;
    const oldRank = STATUS_ORDER[existing.status] || 0;
    if (newRank > oldRank) dedupedMap[key] = r;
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

/** 提出された出勤簿を承認・差戻しする。承認済みを差し戻すこともできる（給与の確定前まで）。 */
function reviewSubmission_(body, status, rejectionReason, session) {
  const staffId = String(body.staffId || '');
  const yearMonth = formatYearMonthValue_(body.yearMonth);
  if (!staffId || !yearMonth) return { success: false, error: '必須パラメータが指定されていません' };
  const result = withDataLock_(function () {
    const current = getSubmissionStatus_(staffId, yearMonth);
    if (current === status) return { success: true };
    if (current !== 'submitted' && !(current === 'approved' && status === 'rejected')) {
      return { success: false, error: 'この月の出勤簿は提出されていません。画面を読み込み直してください' };
    }
    const locked = payrollLockError_(staffId, yearMonth);
    if (locked) return { success: false, error: locked };
    const waiting = readSheetRows_(SHEETS.APPLICATIONS).filter(function (a) {
      return String(a.staff_id) === staffId && a.status === 'pending' && formatDateOnly_(a.date).slice(0, 7) === yearMonth;
    });
    if (status === 'approved' && waiting.length) {
      return { success: false, error: '承認待ちの申請が ' + waiting.length + ' 件あります。先に「勤怠申請」を承認または却下してください' };
    }
    const updated = updateSubmissionRows_(staffId, yearMonth, {
      status: status,
      reviewed_at: new Date().toISOString(),
      reviewed_by: session.name,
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

  const expected = hashPassword(oldPassword, ctx.user.password_salt);
  if (expected !== ctx.user.password_hash) {
    return { success: false, error: '現在のパスワードが正しくありません' };
  }

  const newSalt = generateSalt();
  const newHash = hashPassword(newPassword, newSalt);
  const sheet = ctx.sheet;
  const headers = getHeaderRow_(sheet);
  setCellByColumnName_(sheet, ctx.rowIndex, headers, 'password_hash', newHash);
  setCellByColumnName_(sheet, ctx.rowIndex, headers, 'password_salt', newSalt);

  return { success: true };
}

function findUserByEmail_(email) {
  const staffSheet = getOrCreateSheet(SHEETS.STAFF_MASTER);
  const staffData = sheetToObjects(staffSheet);
  for (let i = 0; i < staffData.length; i++) {
    if (String(staffData[i].email || '').toLowerCase() === email) {
      return { user: staffData[i], sheet: staffSheet, rowIndex: i + 2, kind: 'staff' };
    }
  }
  const adminSheet = getOrCreateSheet(SHEETS.ADMINS);
  const adminData = sheetToObjects(adminSheet);
  for (let i = 0; i < adminData.length; i++) {
    if (String(adminData[i].email || '').toLowerCase() === email) {
      return { user: adminData[i], sheet: adminSheet, rowIndex: i + 2, kind: 'admin' };
    }
  }
  return null;
}

function handleListAdmins() {
  const sheet = getOrCreateSheet(SHEETS.ADMINS);
  const data = sheetToObjects(sheet);
  return {
    success: true,
    data: data.map(a => ({ adminId: a.admin_id, email: a.email, name: a.name }))
  };
}

function handleCreateAdmin(body) {
  const { name, email, password } = body;
  if (!name || !email || !password) return { success: false, error: '必須項目が入力されていません' };

  const normalized = String(email).trim().toLowerCase();
  const sheet = getOrCreateSheet(SHEETS.ADMINS);
  if (sheetToObjects(sheet).find(a => String(a.email || '').toLowerCase() === normalized)) {
    return { success: false, error: 'このメールアドレスは既に登録されています' };
  }

  if (readSheetRows_(SHEETS.STAFF_MASTER).some(function (s) { return String(s.email || '').trim().toLowerCase() === normalized; })) {
    return { success: false, error: 'このメールアドレスはスタッフとして登録されています。管理者には別のメールアドレスを使ってください' };
  }

  const adminId = 'A' + String(Date.now()).slice(-6);
  const salt = generateSalt();
  const hash = hashPassword(password, salt);
  sheet.appendRow([adminId, normalized, hash, salt, name, new Date().toISOString()]);
  return { success: true, data: { adminId } };
}

function handleUpdateAdmin(body) {
  const { adminId, name, email, password } = body;
  if (!adminId) return { success: false, error: '管理者IDが指定されていません' };
  const sheet = getOrCreateSheet(SHEETS.ADMINS);
  const rowIndex = findRowIndex(sheet, 'admin_id', adminId);
  if (rowIndex === -1) return { success: false, error: '管理者が見つかりません' };

  const headers = getHeaderRow_(sheet);
  if (name) setCellByColumnName_(sheet, rowIndex, headers, 'name', name);
  if (email) setCellByColumnName_(sheet, rowIndex, headers, 'email', String(email).trim().toLowerCase());
  if (password) {
    const salt = generateSalt();
    const hash = hashPassword(password, salt);
    setCellByColumnName_(sheet, rowIndex, headers, 'password_hash', hash);
    setCellByColumnName_(sheet, rowIndex, headers, 'password_salt', salt);
  }
  return { success: true };
}

function handleDeleteAdmin(body) {
  const { adminId } = body;
  if (!adminId) return { success: false, error: '管理者IDが指定されていません' };
  const sheet = getOrCreateSheet(SHEETS.ADMINS);
  const rowIndex = findRowIndex(sheet, 'admin_id', adminId);
  if (rowIndex === -1) return { success: false, error: '管理者が見つかりません' };
  if (sheetToObjects(sheet).filter(function (a) { return a.admin_id; }).length <= 1) {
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
 *  - 出勤簿: 前月分を当月 7 日までに提出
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
    const body = staff.name + 'さん\n\n'
      + 'いつもお疲れさまです。\n今月の提出期限をお知らせします。\n\n'
      + (submitted ? '' : '■ 出勤簿（' + prevYm + ' 分）\n'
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
//   3. 安全網として 1 日 1 回（深夜 2 時以降の最初の回）、当月・前月の全員分を作り直す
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
 */
function markAttendanceLogDirty_(staffId, yearMonth) {
  if (!staffId || !yearMonth) return;
  // 月初の週の残業（週 44 時間超）は前月の勤怠も使って決まるので、翌月の勤怠があれば翌月分も作り直す
  const next = addMonthsLegal_(yearMonth + '-01', 1).slice(0, 7);
  const nextExists = !!getSpreadsheet().getSheetByName(attendanceSheetName_(Number(next.slice(0, 4)), Number(next.slice(5))));
  const months = nextExists ? [yearMonth, next] : [yearMonth];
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
      props.setProperty(ATTENDANCE_LOG_DIRTY_PREFIX + s.staff_id + '|' + ym, String(Date.now()));
    });
  });
  props.setProperty(ATTENDANCE_LOG_LAYOUT_PROP, ATTENDANCE_LOG_LAYOUT);
  if (daily) props.setProperty(ATTENDANCE_LOG_FULL_REFRESH_PROP, today);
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
  const dailyMinutes = settings ? settings.dailyMinutes : DAILY_LIMIT_MINUTES;
  const variableHours = !!settings && settings.variableHours;
  const allDays = buildWorkDays_(src, staff);
  classifyWorkDays_(allDays, dailyMinutes, variableHours);

  // 時間は「1 日 = 1」の数値で書き、[h]:mm の書式で表示する
  //（「176:00」のような文字列で書くと、シートが時刻に変えて 24 時間で繰り返してしまうため）
  const fraction = function (minutes) { return minutes / 1440; };
  const total = { days: 0, leave: 0, absence: 0, am: 0, pm: 0, work: 0, overtime: 0, legalHoliday: 0, night: 0, planned: 0 };
  const empty = [];
  const rows = allDays.filter(function (d) { return d.inMonth; }).map(function (d) {
    const j = judgeWorkDay_(d, dailyMinutes);
    const spans = d.clockIn && d.clockOut && !d.timeError ? workSpans_(d.clockIn, d.clockOut, d.breakMinutes) : [];
    const am = spans[0] ? spans[0][1] - spans[0][0] : 0;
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
    if (sheet.getMaxColumns() < COL_TOTAL) {
      sheet.insertColumnsAfter(sheet.getMaxColumns(), COL_TOTAL - sheet.getMaxColumns());
    }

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

function formatTimeOnly_(v) {
  if (!v) return '';
  if (v instanceof Date) {
    // スクリプトのタイムゾーン (既定 Asia/Tokyo) で 'HH:mm' を取得する。
    // 単純な v.getHours() は実行環境次第で UTC ベースになり時刻がズレる。
    try { return Utilities.formatDate(v, scriptTimeZone_(), 'HH:mm'); } catch (e) { /* fall through */ }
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
 * 有給の残日数が足りないなど、確認で問題があれば何も書き込まずにエラーを返す。
 */
function handleSubmitShiftRequest(body) {
  // 有給も送られてくる場合に備えて、付与日が来ていれば先に反映する（ロックの外で行う）
  if (body && Array.isArray(body.paidLeaveDates)) ensurePaidLeaveGrantsCurrent_();
  return withDataLock_(function () { return submitShiftRequestCore_(body); });
}

function submitShiftRequestCore_(body) {
  const staffId = body && body.staffId ? String(body.staffId) : '';
  const targetYearMonth = body && body.targetYearMonth ? String(body.targetYearMonth) : '';
  const incoming = body && Array.isArray(body.offDays) ? body.offDays : (body && Array.isArray(body.days) ? body.days : null);
  const remarks = body && body.remarks ? String(body.remarks) : '';

  if (!staffId || !targetYearMonth || !incoming) {
    return { success: false, error: '必須項目が入力されていません' };
  }
  if (!/^\d{4}-\d{1,2}$/.test(targetYearMonth)) {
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

  const staffSheet = getOrCreateSheet(SHEETS.STAFF_MASTER);
  const staff = sheetToObjects(staffSheet).find(s => s.staff_id === staffId);
  if (!staff) return { success: false, error: 'スタッフが見つかりません' };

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
    const conflict = Object.keys(paidPlan.desired).filter(function (d) {
      return existingByDate[d] && existingByDate[d].status === 'approved';
    });
    if (conflict.length > 0) {
      return { success: false, error: '承認済みの希望休の日は有給にできません: ' + conflict.join(', ') };
    }
  }

  // 削除対象（pending かつ新セットに無い）の行 index を集める（後で逆順削除）
  const toDelete = [];
  Object.keys(existingByDate).forEach(function (dateKey) {
    const e = existingByDate[dateKey];
    if (e.status === 'approved') return; // 保持
    if (e.status === 'rejected') return; // 保持（再申請で個別に再活性化）
    if (!newDateSet[dateKey]) {
      // pending かつ新セットに無い → 取り下げ
      toDelete.push(e.rowIndex);
    }
  });

  // 既存 rejected で新セットに含まれる日 → pending に戻す（reviewedAt/By/理由をクリア）
  const now = new Date().toISOString();
  Object.keys(existingByDate).forEach(function (dateKey) {
    const e = existingByDate[dateKey];
    if (e.status !== 'rejected' || !newDateSet[dateKey]) return;
    setCellByColumnName_(sheet, e.rowIndex, headers, 'status', 'pending');
    setCellByColumnName_(sheet, e.rowIndex, headers, 'rejection_reason', '');
    setCellByColumnName_(sheet, e.rowIndex, headers, 'reviewed_at', '');
    setCellByColumnName_(sheet, e.rowIndex, headers, 'reviewed_by', '');
    setCellByColumnName_(sheet, e.rowIndex, headers, 'submitted_at', now);
    setCellByColumnName_(sheet, e.rowIndex, headers, 'remarks', remarks);
  });

  // 既存 pending かつ新セットにある日 → 備考のみ更新（status はそのまま）
  Object.keys(existingByDate).forEach(function (dateKey) {
    const e = existingByDate[dateKey];
    if (e.status !== 'pending' || !newDateSet[dateKey]) return;
    setCellByColumnName_(sheet, e.rowIndex, headers, 'remarks', remarks);
    setCellByColumnName_(sheet, e.rowIndex, headers, 'submitted_at', now);
  });

  // 既存 approved 行にも備考を反映する。
  // 承認済みのみ／新規追加なしのケースでは上記どの分岐にも該当せず、
  // remarks の書き込み先が存在しないまま備考がサイレントに破棄されていた。
  Object.keys(existingByDate).forEach(function (dateKey) {
    const e = existingByDate[dateKey];
    if (e.status !== 'approved') return;
    setCellByColumnName_(sheet, e.rowIndex, headers, 'remarks', remarks);
  });

  // 新規日（既存に無い日）を行追加
  const dataHeaders = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  const colCount = Math.max(dataHeaders.length, 11);
  for (let k = 0; k < incomingOff.length; k++) {
    const d = incomingOff[k];
    if (existingByDate[d.date]) continue;
    const newRow = new Array(colCount).fill('');
    const rowId = 'SR' + Date.now() + Math.random().toString(36).slice(2, 6);
    const setByKey = function (key, v) {
      const i = findHeaderIndex_(dataHeaders, key);
      if (i === -1 || i >= newRow.length) return;
      newRow[i] = ENUM_COLUMNS[key] ? localizeEnumValue_(v) : v;
    };
    setByKey('id', rowId);
    setByKey('staff_id', staffId);
    setByKey('staff_name', staff.name);
    setByKey('target_year_month', targetYearMonth);
    setByKey('date', d.date);
    setByKey('status', 'pending');
    setByKey('rejection_reason', '');
    setByKey('reviewed_at', '');
    setByKey('reviewed_by', '');
    setByKey('submitted_at', now);
    setByKey('remarks', remarks);
    sheet.appendRow(newRow);
  }

  // 取り下げ行を逆順で削除（行 index がズレないように）
  toDelete.sort(function (a, b) { return b - a; });
  toDelete.forEach(function (rowIndex) {
    try { sheet.deleteRow(rowIndex); } catch (e) { Logger.log('deleteRow failed: ' + (e && e.message)); }
  });

  // 有給の申請（追加・取り下げ）を反映
  const paidResult = paidPlan ? applyPaidLeaveSync_(staff, paidPlan) : null;

  // 管理者へメール通知（pending 件数のみ伝える）
  try {
    const admins = getAdminEmails_();
    if (admins.length > 0) {
      const pendingCount = countShiftRequestPendingDays_(staffId, targetYearMonth);
      const subject = '【希望休 申請】' + staff.name + ' から ' + targetYearMonth + ' 分の希望が届きました';
      const bodyText = staff.name + 'さんから ' + targetYearMonth + ' 分の希望休が提出されました。\n\n'
        + '未承認の希望休: ' + pendingCount + '日\n'
        + (paidPlan ? '未承認の有給: ' + paidPlan.pendingInMonthAfter + '日\n' : '')
        + (remarks ? '\n備考: ' + remarks + '\n' : '')
        + '\n管理画面（希望シフト）で承認/却下を行ってください。';
      admins.forEach(function (email) { safeSendEmail_(email, subject, bodyText); });
    }
  } catch (e) {
    Logger.log('notify shift request failed: ' + (e && e.message));
  }

  return { success: true, data: { id: 'SR-' + staffId + '-' + targetYearMonth, paidLeave: paidResult } };
}

// (staff × month) の pending 件数を数える
function countShiftRequestPendingDays_(staffId, targetYearMonth) {
  const sheet = getOrCreateSheet(SHEETS.SHIFT_REQUESTS);
  const rows = sheetToObjects(sheet);
  return rows.filter(function (r) {
    return r.staff_id === staffId
      && formatYearMonthValue_(r.target_year_month) === targetYearMonth
      && r.status === 'pending';
  }).length;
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
      status: r.status || 'pending',
      reviewedAt: toIsoString_(r.reviewed_at) || undefined,
      reviewedBy: r.reviewed_by || undefined,
      rejectionReason: r.rejection_reason || undefined,
    });
    if (r.remarks && !groups[key].remarks) groups[key].remarks = r.remarks;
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
 * body: { id?, staffId?, targetYearMonth?, date, status, rejectionReason?, reviewedBy? }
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
  let rowIndex = -1;
  for (let i = 1; i < data.length; i++) {
    if (data[i][sIdx] !== staffId) continue;
    if (formatYearMonthValue_(data[i][ymIdx]) !== targetYearMonth) continue;
    if (formatDateOnly_(data[i][dIdx]) !== date) continue;
    rowIndex = i + 1;
    break;
  }
  if (rowIndex === -1) return { success: false, error: '対象日が見つかりません' };

  setCellByColumnName_(sheet, rowIndex, headers, 'status', status);
  setCellByColumnName_(sheet, rowIndex, headers, 'reviewed_at', new Date().toISOString());
  setCellByColumnName_(sheet, rowIndex, headers, 'reviewed_by', reviewedBy);
  setCellByColumnName_(sheet, rowIndex, headers, 'rejection_reason', status === 'rejected' ? rejectionReason : '');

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

  return { success: true };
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

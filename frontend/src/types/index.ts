// ============================================================
// Staff / Admin (auth changed: email + password)
// ============================================================

export interface Staff {
  staffId: string;
  email: string;
  name: string;
  monthlySalary: number;
  transportation: number;
  hireDate: string;
  retireDate: string;
  paidLeaveBalance: number | null; // シートのセルが数字になっていなければ null
  paidLeaveBalanceText?: string;   // そのときの、セルの内容（「15日」など。何も入っていなければ 空欄）
  status: 'active' | 'inactive';
  birthDate: string;
  // 社会保険の標準報酬月額。加入していない人は '未加入'、まだ登録していなければ ''
  standardMonthly: number | typeof NOT_ENROLLED | '';
  // 雇用保険。加入していない人だけ '未加入'
  employmentEnrollment: typeof NOT_ENROLLED | '';
  // 月給・交通費・標準報酬月額・雇用保険を変えたときの、変える前の内容（古い順）
  payHistory: PayHistoryEntry[];
  // 有給の付与の記録が入社日と合っていない（スプレッドシートで入社日を直接書き換えたとき）か、残日数が数字になっていない
  leaveNeedsRecount?: boolean;
}

// 標準報酬月額・雇用保険の「加入していない」印（サーバーと同じ文字）
export const NOT_ENROLLED = '未加入';

export interface PayHistoryEntry {
  untilMonth: string; // この月の分の給与まで 'YYYY-MM'
  monthlySalary: number;
  transportation: number;
  standardMonthly: number | typeof NOT_ENROLLED | '';
  employmentEnrollment: typeof NOT_ENROLLED | '';
}

export interface StaffInfo {
  staffId: string;
  email: string;
  name: string;
  status: 'active' | 'inactive';
}

export interface Admin {
  adminId: string;
  email: string;
  name: string;
}

export interface AdminInfo {
  adminId: string;
  email: string;
  name: string;
}

// ============================================================
// Clock types (no GPS, no break buttons)
// ============================================================

export type ClockType =
  | 'clock_in'
  | 'clock_out';

export type WorkStatus = 'not_started' | 'working' | 'finished';

export type AttendanceSource = 'punch' | 'manual';

export interface ClockRecord {
  type: ClockType;
  time: string;
}

// ============================================================
// Attendance record (no GPS)
// ============================================================

export interface AttendanceRecord {
  date: string;
  staffId: string;
  name: string;
  clockIn?: string;
  clockOut?: string;
  breakMinutes: number;
  breakMinutesIsManual?: boolean;
  breakIsUnreadable?: boolean; // シートに「なし」のような文字があり、休憩の分数を読み取れない（breakMinutes は 0 になる）
  workMinutes: number;
  remarks?: string;
  source?: AttendanceSource;
}

export interface TodayAttendance {
  status: WorkStatus;
  records: ClockRecord[];
  // シートの今日の行。画面では、出勤簿で手で直した休憩を知るためだけに使う（デモには無い）
  currentRecord?: { break_minutes?: number | string; break_minutes_is_manual?: boolean | string } | null;
}

// ============================================================
// Shift (read-only from spreadsheet)
// ============================================================

export interface Shift {
  staffId: string;
  staffName: string;
  date: string;
  startTime?: string; // HH:MM
  endTime?: string;   // HH:MM
  isOff: boolean;
  // シフト表に「有給」と書かれた日（isOff も true）。残日数は「有給休暇」の登録で減る
  isPaidLeave?: boolean;
  // 有給の申請が承認待ちの日（shifts/staff-month だけ。シフト表に書いてある日にだけ付く）
  paidLeavePending?: boolean;
  isTentative: boolean;
  parseError?: string;
  rawCell?: string;
}

// ============================================================
// Shift diff (actual vs scheduled)
// ============================================================

export type ShiftDiffKind =
  | 'late_arrival'
  | 'early_leave'
  | 'overtime'
  | 'absence'
  | 'extra_work'
  | 'shift_change'
  | 'break_deviation';

export interface ShiftDiffDetails {
  plannedStart?: string;
  plannedEnd?: string;
  actualStart?: string;
  actualEnd?: string;
  overtimeMinutes?: number;
  plannedBreak?: number;
  actualBreak?: number;
  // 遅刻/早退 申請時にのみ使用。会社都合は給与控除しない。
  reasonType?: 'company' | 'personal';
}

export interface ShiftDiff {
  date: string;
  kinds: ShiftDiffKind[];
  details: ShiftDiffDetails;
  hasIssue: boolean;
}

// ============================================================
// Application (申請ワークフロー)
// ============================================================

export type ApplicationType = ShiftDiffKind;
// cancelled は、管理者がスプレッドシートに「取消」と書いた行（アプリからは書かない）
export type ApplicationStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

export interface Application {
  id: string;
  staffId: string;
  staffName: string;
  date: string;
  type: ApplicationType;
  reason: string;
  details: ShiftDiffDetails;
  status: ApplicationStatus;
  submittedAt: string;
  reviewedAt?: string;
  reviewedBy?: string;
  rejectionReason?: string;
}

// ============================================================
// Shift request (希望休 申請)
// 対象月の2ヶ月前の7日が提出期限（例: 7月分は5/7まで）
// 仕様: スタッフは「希望休」のみを日単位で申請。管理者が日単位で承認/却下可能。
// ============================================================

export type ShiftRequestDayStatus = 'pending' | 'approved' | 'rejected' | 'cancelled'; // cancelled は、管理者がシートに「取消」と書いた行

export interface ShiftRequestOffDay {
  date: string;             // YYYY-MM-DD
  status: ShiftRequestDayStatus;
  reviewedAt?: string;
  reviewedBy?: string;      // 承認/却下した管理者ID
  rejectionReason?: string;
}

export interface ShiftRequest {
  id: string;
  staffId: string;
  staffName: string;
  targetYearMonth: string;        // 'YYYY-MM'
  offDays: ShiftRequestOffDay[];  // 希望休として申請された日（status付き）
  remarks?: string;
  submittedAt: string;
}

// 画面が読み込んだとき、その月で承認待ちだった日。送信のときに一緒に送る。
// サーバーの今の内容と違えば（別の端末から出した分など）、上書きせずに断られる
export interface ShiftRequestSeenPending {
  offDays: string[];    // 希望休（YYYY-MM-DD）
  paidLeave?: string[]; // 有給（YYYY-MM-DD）。有給の情報を読み込めなかったときは送らない
}

// ============================================================
// Monthly submission
// ============================================================

export type SubmissionStatus = 'draft' | 'submitted' | 'approved' | 'rejected';

export interface MonthlySubmission {
  staffId: string;
  staffName: string;
  yearMonth: string; // 'YYYY-MM'
  status: SubmissionStatus;
  submittedAt?: string;
  reviewedAt?: string;
  reviewedBy?: string;
  remarks?: string;
  rejectionReason?: string;
}

// 前月の出勤簿の提出状況（打刻画面のお知らせに使う。打刻は止めない）
export interface ClockGate {
  today: string;             // 'YYYY-MM-DD'
  dayOfMonth: number;
  currentYearMonth: string;  // 'YYYY-MM'
  prevYearMonth: string;     // 'YYYY-MM'（出勤簿の対象＝前月）
  prevStatus: SubmissionStatus;
  hasPrevAttendance: boolean;
  deadlineDate: string;      // 'YYYY-MM-07'
  alertActive: boolean;      // 前月の出勤があるのに未提出（差戻しを含む）
  // 「年5日の有給を取りましょう」のお知らせ（打刻画面の取得 clock-gate にだけ入る。対象でなければ null）
  paidLeaveNotice?: PaidLeaveNotice | null;
}

// スタッフ向けの「年5日の有給を取りましょう」のお知らせ。
// 10日以上付与された期間で、承認済みの有給（予定を含む）が5日に届かず、期限の6か月前を過ぎたときだけ届く。
// スタッフには有給の残日数などは見せないため、期限と「あと何日」だけ。
export interface PaidLeaveNotice {
  deadline: string;   // 期限 'YYYY-MM-DD'（付与日から1年の最後の日）
  remaining: number;  // 5日のうち、まだ取っていない日数
  required: number;   // 5
}

// 管理者ダッシュボードのまとめ取得（GAS: dashboard/summary）
export interface DashboardSummary {
  staff: StaffInfo[];
  today: Record<string, TodayAttendance>;
  counts: {
    // 取得に失敗した項目は null
    pendingApplications: number | null;
    pendingSubmissions: number | null;
    pendingPaidLeave: number | null;
    pendingShiftRequests: number | null;
    paidLeaveRecount?: number | null; // 有給の数え直しが必要な在籍者の人数（承認待ちではない）
  };
}

// ============================================================
// Paid leave (unchanged)
// ============================================================

export type PaidLeaveStatus = 'pending' | 'approved' | 'rejected' | 'cancelled'; // cancelled は、管理者がシートに「取消」と書いた行

export interface PaidLeaveRequest {
  id: string;
  staffId: string;
  name: string;
  requestDate: string;
  leaveDate: string;
  status: PaidLeaveStatus;
  approvedDate?: string;
  remarks?: string;
}

export interface PaidLeaveBalance {
  pending?: number;             // 承認待ちの日数（全期間）
  notice?: PaidLeaveNotice | null;       // 年5日のお知らせ（対象でなければ null）
  history: PaidLeaveRequest[];
}

// 次の有給の付与（入社日をもとに法定どおり自動で付与される）
export interface PaidLeaveNextGrant {
  date: string;           // 付与日 YYYY-MM-DD
  days: number;           // 付与日数
  serviceLength: string;  // その時点の勤続期間（例: 1年6ヶ月）
}

// 有給付与履歴の種類: 付与 / 時効による消滅 / 登録時の開始 / 管理者の調整
export type PaidLeaveLedgerKind = 'grant' | 'lapse' | 'start' | 'adjust';

export interface PaidLeaveLedgerEntry {
  kind: PaidLeaveLedgerKind;
  date: string;              // 付与日・消滅日・開始日・調整日
  days: number;              // 増えた日数（消滅・減らす調整はマイナス）
  grantNo?: number;          // 何回目の付与か（付与・消滅）
  serviceLength?: string;    // 勤続期間（付与・消滅）
  expiresOn?: string;        // 有効期限（付与のみ。この日まで使える）
  balanceAfter?: number | null; // 処理後の残日数
  remarks?: string;
}

// 年 5 日の取得義務（10 日以上付与された方。付与日から 1 年の期間）
export interface PaidLeaveObligation {
  periodStart: string;
  periodEnd: string;
  taken: number;     // 期間内の承認済みの有給（これからの予定を含む）
  required: number;  // 5
}

// 管理者の「有給休暇」画面用（スタッフごと）
export interface PaidLeaveOverviewItem {
  staffId: string;
  name: string;
  hireDate: string;
  balance: number | null;          // シートのセルが数字になっていなければ null
  balanceText?: string;            // そのときの、セルの内容（「15日」など。何も入っていなければ 空欄）
  pending: number;
  available: number;
  nextGrant: PaidLeaveNextGrant | null;
  obligation: PaidLeaveObligation | null;
  ledger: PaidLeaveLedgerEntry[];  // 新しい順
  // シフト表で「有給」なのに、有給の登録（承認済み・承認待ち）が無い日（前月〜3か月先）
  shiftPaidLeaveUnregistered?: string[];
  // シフト表から登録した有給なのに、いまのシフト表は有給ではない日
  paidLeaveNotInShift?: string[];
  // 付与の記録が入社日と合っていないか、残日数が数字になっていないため、自動の付与が止まっている
  needsRecount?: boolean;
}

// 管理者による有給の登録の結果
export interface PaidLeaveRegisterResult {
  requestId: string;
  balance: number;           // 登録後の残日数
  convertedPending: boolean; // 同じ日の承認待ちの申請を承認済みにした
  removedOffDays: number;    // 取り消した同じ日の希望休の数
}

// ============================================================
// 給与（計算はすべてサーバーで行い、画面は結果を表示するだけ。金額は円、時間は分）
// ============================================================

// 給与明細の金額
export interface PayrollAmounts {
  baseSalary: number;
  overtimePay: number;
  extraPay: number;
  nightPay: number;
  holidayPay: number;
  incentive: number;
  incentivePremium: number;
  transportation: number;
  absenceDeduction: number;
  lateEarlyDeduction: number;
  grossPay: number;
  healthInsurance: number;
  childSupport: number;
  nursingInsurance: number;
  pension: number;
  employmentInsurance: number;
  incomeTax: number;
  residentTax: number;
  yearEndAdjustment: number; // ＋は追加の徴収、−は還付
  totalDeduction: number;
  netPay: number;
  taxableAmount: number;     // 所得税を税額表で調べるときの「社会保険料等控除後の給与等の金額」
  standardMonthly: number;
  hourlyRate: number;
}

// 給与明細 1 人分。月給などの登録が足りず計算できないときは、金額が入らない
export interface PayrollSlip extends Partial<PayrollAmounts> {
  staffId: string;
  name: string;
  workDays: number;
  paidLeaveDays: number;
  absenceDays: number;
  workMinutes: number;
  overtimeMinutes: number;       // 法律の時間（1 日 8 時間・週 44 時間）を超えた分
  overtimeInPlanMinutes: number; // そのうち所定労働時間の中の分（割増の 25% だけを払う）
  overtime60Minutes: number;     // そのうち月 60 時間を超えた分
  extraMinutes: number;          // 所定を超え、法律の時間の中の分（割増なし）
  nightMinutes: number;
  legalHolidayMinutes: number;
  lateEarlyMinutes: number;
  incentiveDetail: string;
  // 確定した明細だけに入る
  payDate?: string;
  rateMonth?: string;
}

// error があると確定できない。warning は確認してから確定できる
export interface PayrollIssue {
  level: 'error' | 'warning';
  message: string;
}

export interface PayrollIncentive {
  name: string;
  amount: number | null; // null は、シートの金額を読み取れないとき
}

export interface PayrollItem {
  slip: PayrollSlip;
  finalized: boolean;
  issues: PayrollIssue[];
  inputs: {
    entered: boolean; // 所得税・住民税を入力したか
    incomeTax: number;
    residentTax: number;
    yearEndAdjustment: number;
    incentives: PayrollIncentive[];
  };
  days: { date: string; note: string }[]; // 残業・控除・有給などがあった日
}

export interface PayrollMonth {
  yearMonth: string;
  payDate: string; // 支払日の候補（翌月 25 日）
  issues: PayrollIssue[];
  items: PayrollItem[];
}

// 給与計算の決まり（適用開始月ごと）
export interface PayrollSettings {
  effectiveMonth: string;
  annualHolidays: number;
  dailyMinutes: number;
  variableHours: boolean;
  prorationMethod: 'calendar' | 'hours' | '';
}

// 保険料率（本人負担分の %。適用開始月ごと）
export interface PayrollRates {
  effectiveMonth: string;
  health: number;
  childSupport: number;
  nursing: number;
  pension: number;
  employment: number;
}

// ============================================================
// API responses
// ============================================================

export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: string;
  message?: string;
  // スタッフの保存で、入社日から有給を数え直した結果を確かめる必要があるとき（説明は error に入る）
  leaveCheck?: { hireDate: string; balance: number };
}

export interface AuthResponse {
  success: boolean;
  isAdmin?: boolean;
  staffInfo?: StaffInfo;
  adminInfo?: AdminInfo;
  token?: string;
  error?: string;
}

// ============================================================
// Bulk attendance row (used in /attendance edit table)
// ============================================================

export interface BulkAttendanceRow {
  date: string;
  clockIn: string;
  clockOut: string;
  breakMinutes: number;
  breakMinutesIsManual?: boolean;
  remarks: string;
}

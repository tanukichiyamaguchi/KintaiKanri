import type {
  ApiResponse,
  AuthResponse,
  StaffInfo,
  AdminInfo,
  Staff,
  TodayAttendance,
  AttendanceRecord,
  ClockType,
  PaidLeaveRequest,
  PaidLeaveStatus,
  PaidLeaveBalance,
  PaidLeaveOverviewItem,
  PaidLeaveLedgerEntry,
  PaidLeaveRegisterResult,
  PaidLeaveNotice,
  PayrollIncentive,
  PayrollItem,
  PayrollMonth,
  PayrollRates,
  PayrollSettings,
  PayrollSlip,
  BulkAttendanceRow,
  Shift,
  ShiftRequestSeenPending,
  Application,
  ApplicationType,
  ApplicationStatus,
  MonthlySubmission,
  SubmissionStatus,
  ClockGate,
  DashboardSummary,
} from '../types';
import { invalidateForMutation } from './cache';
import { endSession, getSession, renewToken } from './session';
import { demoPayroll } from './demoPayroll';
import { computeWorkMinutes } from '../utils/breakCalculator';
import {
  addDaysYmd,
  addMonthsLegal,
  isYmd,
  nextPaidLeaveGrant,
  paidLeaveExpiresOn,
  paidLeaveGrantDate,
  paidLeaveGrantDays,
  paidLeaveServiceLabel,
} from '../utils/paidLeaveGrant';

export { readCache, writeCache, clearCache, invalidateCache, localDateKey } from './cache';

// Base URL for the Google Apps Script Web App
const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || '';

// Demo mode は **明示指定された場合のみ** 有効。
// 旧実装は !API_BASE_URL でも自動的に DEMO_MODE=true としていたが、
// その結果「環境変数の設定忘れで本番ビルドが無言でデモモード化し、
// 打刻はメモリ上の mockTodayRecords にだけ push されてリロードで消える」
// という致命的な事故が起きていた（=「打刻できない」と見える症状の主犯）。
const DEMO_MODE = import.meta.env.VITE_DEMO_MODE === 'true';
// API_BASE_URL も DEMO_MODE も指定されていない＝設定ミスの状態。
// UI 側で目立つ警告バナーを出し、API 呼び出しは明示エラーで失敗させる。
export const MISCONFIGURED_NO_API_BASE_URL = !API_BASE_URL && !DEMO_MODE;
export const IS_DEMO_MODE = DEMO_MODE;

// --- Helper: format date as YYYY-MM-DD in local timezone ---
function fmtDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function fmtTime(h: number, m: number): string {
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

// --- Mock data for demo mode ---
const mockStaff: StaffInfo[] = [
  { staffId: 'S001', email: 'sato@example.com', name: '佐藤 花子', status: 'active' },
  { staffId: 'S002', email: 'tanaka@example.com', name: '田中 太郎', status: 'active' },
  { staffId: 'S003', email: 'yamada@example.com', name: '山田 次郎', status: 'active' },
];

type DemoStaff = Staff & { paidLeaveBalance: number };

const mockStaffDetails: DemoStaff[] = [
  {
    staffId: 'S001',
    email: 'sato@example.com',
    name: '佐藤 花子',
    monthlySalary: 250000,
    transportation: 15000,
    standardMonthly: 260000,
    employmentEnrollment: '',
    payHistory: [],
    hireDate: '2022-04-01',
    retireDate: '',
    paidLeaveBalance: 12,
    status: 'active',
    birthDate: '1990-05-15',
  },
  {
    staffId: 'S002',
    email: 'tanaka@example.com',
    name: '田中 太郎',
    monthlySalary: 230000,
    transportation: 12000,
    standardMonthly: 240000,
    employmentEnrollment: '',
    payHistory: [],
    hireDate: '2023-01-15',
    retireDate: '',
    paidLeaveBalance: 10,
    status: 'active',
    birthDate: '1988-03-22',
  },
  {
    staffId: 'S003',
    email: 'yamada@example.com',
    name: '山田 次郎',
    monthlySalary: 220000,
    transportation: 10000,
    standardMonthly: 240000,
    employmentEnrollment: '',
    payHistory: [],
    hireDate: '2023-06-01',
    retireDate: '',
    paidLeaveBalance: 8,
    status: 'active',
    birthDate: '1995-11-08',
  },
];

const mockAdmin: AdminInfo = {
  adminId: 'A001',
  email: 'admin@example.com',
  name: 'システム管理者',
};

const mockAdmins: AdminInfo[] = [mockAdmin];

// In-memory storage for demo mode
const mockTodayRecords: Record<string, TodayAttendance> = {};
const mockPaidLeaveRequests: PaidLeaveRequest[] = [];
const mockApplications: Application[] = [];
const mockSubmissions: MonthlySubmission[] = [];
const mockShifts: Record<string, Shift[]> = {};
const mockShiftRequests: import('../types').ShiftRequest[] = [];
// Key: "staffId-YYYY-MM", stores bulk-entered attendance
const mockBulkAttendance: Record<string, AttendanceRecord[]> = {};

// --- デモのシフト（今月だけ）: 日曜は休み、田中さんは今日より後の最初の平日が「有給」 ---
// 出勤簿の打刻（デモ）と食い違いが出ないよう、勤務日の時間は入れない（シフト未登録のまま）。
function ensureDemoShifts(year: number, month: number): void {
  const key = `${year}-${month}`;
  if (mockShifts[key]) return;
  const today = new Date();
  if (year !== today.getFullYear() || month !== today.getMonth() + 1) return;
  const shifts: Shift[] = [];
  const lastDay = new Date(year, month, 0).getDate();
  let paidDone = false;
  for (let d = 1; d <= lastDay; d++) {
    const date = new Date(year, month - 1, d);
    const dateStr = fmtDate(date);
    mockStaffDetails.forEach(s => {
      if (date.getDay() === 0) {
        shifts.push({ staffId: s.staffId, staffName: s.name, date: dateStr, isOff: true, isTentative: false, rawCell: '休' });
      } else if (s.staffId === 'S002' && !paidDone && date > today) {
        shifts.push({ staffId: s.staffId, staffName: s.name, date: dateStr, isOff: true, isPaidLeave: true, isTentative: false, rawCell: '有給' });
        paidDone = true;
      }
    });
  }
  mockShifts[key] = shifts;
}

// --- デモ: 年5日の有給のお知らせ（サーバーの paidLeaveStaffNotice_ と同じ決まり） ---
// 10日以上付与された期間で、承認済みの有給（予定を含む）が5日に届かず、期限の6か月前を過ぎたら出す。
function demoPaidLeaveNotice(staffId: string): PaidLeaveNotice | null {
  const s = mockStaffDetails.find(x => x.staffId === staffId);
  if (!s || !isYmd(s.hireDate)) return null;
  const today = fmtDate(new Date());
  let start: string | null = null;
  for (let n = 1; n <= 100; n++) {
    const date = paidLeaveGrantDate(s.hireDate, n);
    if (date > today) break;
    if (paidLeaveGrantDays(n) < 10) continue;
    if (addDaysYmd(addMonthsLegal(date, 12), -1) >= today) start = date;
  }
  if (!start) return null;
  const from = start;
  const end = addDaysYmd(addMonthsLegal(from, 12), -1);
  const taken = mockPaidLeaveRequests.filter(r => r.staffId === staffId && r.status === 'approved' && r.leaveDate >= from && r.leaveDate <= end).length;
  if (taken >= 5) return null;
  if (today < addMonthsLegal(end, -6)) return null;
  return { deadline: end, remaining: 5 - taken, required: 5 };
}

// --- デモ: シフト表の「有給」を有給の記録に反映（サーバーの syncShiftPaidLeave_ と同じ決まりの登録部分） ---
function demoSyncShiftPaidLeave(): void {
  const now = new Date();
  for (let k = -1; k <= 3; k++) {
    const dt = new Date(now.getFullYear(), now.getMonth() + k, 1);
    ensureDemoShifts(dt.getFullYear(), dt.getMonth() + 1);
    (mockShifts[`${dt.getFullYear()}-${dt.getMonth() + 1}`] || []).forEach(sh => {
      if (!sh.isPaidLeave || sh.isTentative) return;
      const staff = mockStaffDetails.find(s => s.staffId === sh.staffId && s.status === 'active');
      if (!staff) return;
      const recs = mockPaidLeaveRequests.filter(r => r.staffId === sh.staffId && r.leaveDate === sh.date);
      if (recs.some(r => r.status === 'approved')) return;
      const pendingSame = recs.find(r => r.status === 'pending');
      if (!pendingSame && recs.some(r => r.status === 'rejected')) return; // 取り消し・却下済みは登録しない
      const pendingOther = mockPaidLeaveRequests.filter(r => r.staffId === sh.staffId && r.status === 'pending' && r !== pendingSame).length;
      if (staff.paidLeaveBalance - pendingOther < 1) return; // 残日数不足
      const at = new Date().toISOString();
      if (pendingSame) {
        pendingSame.status = 'approved';
        pendingSame.approvedDate = at;
        pendingSame.remarks = 'シフト表から登録（承認待ちの申請を承認）';
      } else {
        mockPaidLeaveRequests.push({
          id: 'PL' + Date.now() + Math.random().toString(36).slice(2, 6),
          staffId: sh.staffId, name: staff.name, requestDate: at, leaveDate: sh.date,
          status: 'approved', approvedDate: at, remarks: 'シフト表から登録',
        });
      }
      staff.paidLeaveBalance -= 1;
      mockShiftRequests.forEach(sr => {
        if (sr.staffId === sh.staffId) sr.offDays = sr.offDays.filter(d => !(d.date === sh.date && d.status !== 'rejected'));
      });
    });
  }
}

// --- Generate mock monthly attendance ---
function generateMockAttendance(staffId: string, year: number, month: number): AttendanceRecord[] {
  const staff = mockStaffDetails.find(s => s.staffId === staffId);
  if (!staff) return [];

  const records: AttendanceRecord[] = [];
  const daysInMonth = new Date(year, month, 0).getDate();
  const today = new Date();

  for (let day = 1; day <= daysInMonth; day++) {
    const date = new Date(year, month - 1, day);
    if (date > today) continue;

    const dateStr = fmtDate(date);
    const dow = date.getDay();

    // Sunday is off
    if (dow === 0) continue;

    // Seed-based "random" variation per staff+date
    const seed = staffId.charCodeAt(staffId.length - 1) + day;
    const clockInH = 10;
    const clockInM = (seed * 7) % 10; // 0-9 min late
    const clockOutH = 19;
    const clockOutM = (seed * 3) % 15; // 0-14 min overtime

    const clockIn = `${dateStr}T${fmtTime(clockInH, clockInM)}:00`;
    const clockOut = `${dateStr}T${fmtTime(clockOutH, clockOutM)}:00`;
    const breakMinutes = 60;
    const workMinutes = (clockOutH * 60 + clockOutM) - (clockInH * 60 + clockInM) - breakMinutes;

    records.push({
      date: dateStr,
      staffId,
      name: staff.name,
      clockIn,
      clockOut,
      breakMinutes,
      workMinutes,
    });
  }

  return records;
}

// 出勤簿で保存した内容があれば、それを使う
function demoAttendance(staffId: string, year: number, month: number): AttendanceRecord[] {
  return mockBulkAttendance[`${staffId}-${year}-${month}`] ?? generateMockAttendance(staffId, year, month);
}

// 今日の打刻。サーバーと同じく、日付が変わったら前の日の打刻は使わない
function demoToday(staffId: string): TodayAttendance {
  const today = fmtDate(new Date());
  if (!mockTodayRecords[staffId]?.records.every(r => fmtDate(new Date(r.time)) === today)) {
    mockTodayRecords[staffId] = { status: 'not_started', records: [] };
  }
  return mockTodayRecords[staffId];
}

// GAS API
//   - 書き込みと、管理者の操作・給与: POST。ログインの印（token）は本文に入れる（URL に載せると履歴やログに残るため）
//   - それ以外の読み取り: GET
//   - Content-Type を text/plain にして、CORS のプリフライトを発生させない
async function apiRequest<T>(
  action: string,
  body?: Record<string, unknown>,
  queryParams?: Record<string, string>
): Promise<ApiResponse<T>> {
  const response = await apiRequestRaw<T>(action, body, queryParams);
  // 更新系（body あり）が成功したら、関係する画面の保存内容（キャッシュ）を消す。
  // 古い内容が次の画面で一瞬表示されて混乱しないようにするため。
  if (body && response.success) invalidateForMutation(action);
  return response;
}

async function apiRequestRaw<T>(
  action: string,
  body?: Record<string, unknown>,
  queryParams?: Record<string, string>
): Promise<ApiResponse<T>> {
  if (DEMO_MODE) {
    return handleDemoRequest<T>(action, body, queryParams);
  }

  if (MISCONFIGURED_NO_API_BASE_URL) {
    // 設定ミス。デモモードに無言で落とすのではなく、明示エラーで失敗させる。
    // UI 側で警告バナーも出るので、原因が一目でわかる。
    return {
      success: false,
      error: 'サーバー接続先（VITE_API_BASE_URL）が設定されていません。管理者にお問い合わせください。',
    };
  }

  try {
    const url = new URL(API_BASE_URL);
    url.searchParams.set('action', action);
    Object.entries(queryParams ?? {}).forEach(([key, value]) => {
      url.searchParams.set(key, value);
    });

    const session = getSession();
    const payload = session && (session.isAdmin || body) ? { ...body, token: session.token } : body;
    // 返事が来ないまま画面が止まらないよう、打ち切る（管理者の操作は長くかかることがあるので、サーバーの上限の 6 分を過ぎるまで待つ）
    const signal = AbortSignal.timeout?.(session?.isAdmin ? 400_000 : 90_000);
    const response = await fetch(url.toString(), payload
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify(payload),
          redirect: 'follow',
          signal,
        }
      : { method: 'GET', headers: { 'Accept': 'application/json' }, redirect: 'follow', signal });

    const data = await response.json();
    if (data.success) return { success: true, data: data.data || data };
    // サーバー側でログインの期限が切れていたら、ログイン画面に戻す（その間に入り直していれば何もしない）
    if (data.loginRequired && session && session === getSession()) endSession(true);
    return { success: false, error: data.error || 'エラーが発生しました', leaveCheck: data.leaveCheck };
  } catch {
    return { success: false, error: 'サーバーと通信できませんでした。通信状況を確認して、もう一度お試しください' };
  }
}

// Demo mode request handler
async function handleDemoRequest<T>(
  action: string,
  body?: Record<string, unknown>,
  queryParams?: Record<string, string>
): Promise<ApiResponse<T>> {
  await new Promise(resolve => setTimeout(resolve, 300));

  // --- Auth (email + password) ---
  if (action === 'auth' || action === 'admin-auth') {
    const email = String(body?.email || '').trim().toLowerCase();
    const password = String(body?.password || '');
    if (!email || !password) {
      return { success: false, error: 'メールアドレスとパスワードを入力してください' };
    }

    // Demo: admin email / staff email
    if (email === mockAdmin.email && password.length >= 4) {
      return {
        success: true,
        data: {
          success: true,
          isAdmin: true,
          adminInfo: mockAdmin,
          token: 'admin-token-' + Date.now()
        } as unknown as T,
      };
    }
    const staff = mockStaff.find(s => s.email === email);
    if (staff && password.length >= 4) {
      return {
        success: true,
        data: {
          success: true,
          isAdmin: false,
          staffInfo: staff,
          token: 'staff-token-' + Date.now()
        } as unknown as T,
      };
    }
    return { success: false, error: 'メールアドレスまたはパスワードが正しくありません' };
  }

  // --- Self-registration (staff only) ---
  if (action === 'auth/register') {
    const name = String(body?.name || '').trim();
    const email = String(body?.email || '').trim().toLowerCase();
    const password = String(body?.password || '');

    if (!name || !email || !password) {
      return { success: false, error: '氏名・メールアドレス・パスワードをすべて入力してください' };
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return { success: false, error: 'メールアドレスの形式が正しくありません' };
    }
    if (password.length < 8) {
      return { success: false, error: 'パスワードは8文字以上で設定してください' };
    }
    if (mockStaff.find(s => s.email === email) || email === mockAdmin.email) {
      return { success: false, error: 'このメールアドレスは既に登録されています' };
    }

    const staffId = 'S' + String(Date.now()).slice(-6);
    const today = new Date();
    const newStaffInfo: StaffInfo = { staffId, email, name, status: 'active' };
    mockStaff.push(newStaffInfo);
    mockStaffDetails.push({
      staffId, email, name,
      monthlySalary: 0, transportation: 0, standardMonthly: '', employmentEnrollment: '', payHistory: [],
      hireDate: fmtDate(today), retireDate: '',
      paidLeaveBalance: 0, status: 'active', birthDate: '',
    });

    return {
      success: true,
      data: {
        success: true,
        isAdmin: false,
        staffInfo: newStaffInfo,
        token: 'staff-token-' + Date.now(),
      } as unknown as T,
    };
  }

  // --- Staff ---
  if (action === 'staff' && !body) {
    return { success: true, data: mockStaff as unknown as T };
  }

  if (action === 'staff/detail') {
    const staff = mockStaffDetails.find(s => s.staffId === queryParams?.staffId);
    if (staff) return { success: true, data: staff as unknown as T };
    return { success: false, error: 'スタッフが見つかりません' };
  }

  if (action === 'staff' && body) {
    const newStaffId = 'S' + String(Date.now()).slice(-6);
    const newStaff: DemoStaff = {
      staffId: newStaffId,
      email: (body.email as string) || '',
      name: body.name as string,
      monthlySalary: Number(body.monthlySalary) || 0,
      transportation: Number(body.transportation) || 0,
      standardMonthly: (body.standardMonthly as Staff['standardMonthly']) || '',
      employmentEnrollment: (body.employmentEnrollment as Staff['employmentEnrollment']) || '',
      payHistory: [],
      hireDate: (body.hireDate as string) || '',
      retireDate: '',
      birthDate: (body.birthDate as string) || '',
      paidLeaveBalance: Number(body.paidLeaveBalance) || 0,
      status: 'active',
    };
    mockStaffDetails.push(newStaff);
    mockStaff.push({ staffId: newStaffId, email: newStaff.email, name: newStaff.name, status: 'active' });
    return { success: true, data: { staffId: newStaffId } as unknown as T };
  }

  if (action === 'staff/update') {
    const staffId = body?.staffId as string;
    const idx = mockStaffDetails.findIndex(s => s.staffId === staffId);
    if (idx !== -1) {
      // サーバーと同じ: 画面を開いた後に有給残日数が変わっていたら上書きしない
      const { paidLeaveBalanceBefore, payFromMonth, ...fields } = (body || {}) as Record<string, unknown>;
      delete fields.before;
      const before = mockStaffDetails[idx];
      const current = before.paidLeaveBalance;
      if (fields.paidLeaveBalance !== undefined && paidLeaveBalanceBefore !== undefined && Number(paidLeaveBalanceBefore) !== current) {
        return {
          success: false,
          error: `有給残日数が、画面を開いた後に付与や承認で変わっています（現在 ${current} 日）。画面を開き直してから、もう一度変更してください`,
        };
      }
      if (fields.paidLeaveBalance !== undefined) fields.paidLeaveBalance = Number(fields.paidLeaveBalance);
      mockStaffDetails[idx] = { ...before, ...fields, staffId } as DemoStaff;
      if (payFromMonth) {
        const [y, m] = String(payFromMonth).split('-').map(Number);
        mockStaffDetails[idx].payHistory = [...before.payHistory, {
          untilMonth: fmtDate(new Date(y, m - 2, 1)).slice(0, 7),
          monthlySalary: before.monthlySalary,
          transportation: before.transportation,
          standardMonthly: before.standardMonthly,
          employmentEnrollment: before.employmentEnrollment,
        }];
      }
      const listIdx = mockStaff.findIndex(s => s.staffId === staffId);
      if (listIdx !== -1) {
        if (body?.name) mockStaff[listIdx].name = body.name as string;
        if (body?.email) mockStaff[listIdx].email = String(body.email).toLowerCase();
        if (body?.status) mockStaff[listIdx].status = body.status as 'active' | 'inactive';
      }
      return { success: true, data: undefined as unknown as T };
    }
    return { success: false, error: 'スタッフが見つかりません' };
  }

  // --- Clock (no GPS, no break buttons) ---
  if (action === 'clock') {
    const staffId = body?.staffId as string;
    const type = body?.type as ClockType;
    const now = new Date();
    const timestamp = now.toISOString();

    const record = demoToday(staffId);
    record.records.push({ type, time: timestamp });

    switch (type) {
      case 'clock_in': record.status = 'working'; break;
      case 'clock_out': record.status = 'finished'; break;
    }

    return { success: true, data: { success: true, record } as unknown as T };
  }

  // --- Attendance ---
  if (action === 'attendance/today') {
    const staffId = queryParams?.staffId || '';
    return { success: true, data: demoToday(staffId) as unknown as T };
  }

  if (action === 'attendance' && !body) {
    const staffId = queryParams?.staffId || '';
    const year = Number(queryParams?.year);
    const month = Number(queryParams?.month);
    return { success: true, data: demoAttendance(staffId, year, month) as unknown as T };
  }

  // --- Paid Leave ---
  if (action === 'paid-leave/balance') {
    demoSyncShiftPaidLeave();
    const staffId = queryParams?.staffId || '';
    const history = mockPaidLeaveRequests.filter(r => r.staffId === staffId);
    const pending = history.filter(r => r.status === 'pending').length;
    return { success: true, data: { pending, notice: demoPaidLeaveNotice(staffId), history } as unknown as T };
  }

  if (action === 'paid-leave/request') {
    const staffId = body?.staffId as string;
    const leaveDate = String(body?.leaveDate || '').slice(0, 10);
    const staff = mockStaffDetails.find(s => s.staffId === staffId);
    const mine = mockPaidLeaveRequests.filter(r => r.staffId === staffId);
    // サーバーと同じ確認: 同じ日の二重申請・残日数（承認待ちを含む）
    if (mine.some(r => r.leaveDate === leaveDate && (r.status === 'pending' || r.status === 'approved'))) {
      return { success: false, error: 'この日はすでに有給を申請しています' };
    }
    const pending = mine.filter(r => r.status === 'pending').length;
    const balance = staff?.paidLeaveBalance || 0;
    if (balance - pending < 1) {
      return { success: false, error: '有給の日数が足りないため申請できません。管理者に相談してください。' };
    }
    const requestId = 'PL' + Date.now() + Math.random().toString(36).slice(2, 6);
    mockPaidLeaveRequests.push({
      id: requestId,
      staffId,
      name: staff?.name || '',
      requestDate: fmtDate(new Date()),
      leaveDate,
      status: 'pending',
    });
    return { success: true, data: { requestId } as unknown as T };
  }

  if (action === 'paid-leave/all') {
    return { success: true, data: mockPaidLeaveRequests as unknown as T };
  }

  if (action === 'paid-leave/update') {
    // サーバーと同じ: 同じ状態への変更は何もしない / 承認で残日数 −1 / 承認済みを却下で +1
    const requestId = body?.requestId as string;
    const status = body?.status as 'approved' | 'rejected';
    const reason = body?.reason !== undefined ? String(body.reason) : undefined;
    const req = mockPaidLeaveRequests.find(r => r.id === requestId);
    if (!req) return { success: false, error: '申請が見つかりません（取り下げられた可能性があります）' };
    const prev = req.status;
    if (reason !== undefined) req.remarks = reason;
    if (prev === status) return { success: true, data: undefined as unknown as T };
    req.status = status;
    const change = status === 'approved' ? -1 : prev === 'approved' ? 1 : 0;
    req.approvedDate = status === 'approved' ? new Date().toISOString() : undefined;
    const staff = mockStaffDetails.find(s => s.staffId === req.staffId);
    if (!staff || !change) return { success: true, data: undefined as unknown as T };
    staff.paidLeaveBalance += change;
    return { success: true, data: { balance: staff.paidLeaveBalance } as unknown as T };
  }

  if (action === 'paid-leave/overview') {
    demoSyncShiftPaidLeave();
    // サーバー（handleGetPaidLeaveOverview）と同じ形。デモでは付与履歴を入社日から作る
    const today = fmtDate(new Date());
    const items: PaidLeaveOverviewItem[] = mockStaffDetails
      .filter(s => s.status === 'active')
      .map(s => {
        const mine = mockPaidLeaveRequests.filter(r => r.staffId === s.staffId);
        const pending = mine.filter(r => r.status === 'pending').length;
        const ledger: PaidLeaveLedgerEntry[] = [];
        if (isYmd(s.hireDate)) {
          for (let n = 1; n <= 100; n++) {
            const date = paidLeaveGrantDate(s.hireDate, n);
            if (date > today) break;
            if (addMonthsLegal(date, 24) <= today) continue; // 有効期限が過ぎたもの
            ledger.unshift({
              kind: 'grant',
              date,
              days: paidLeaveGrantDays(n),
              grantNo: n,
              serviceLength: paidLeaveServiceLabel(n),
              expiresOn: paidLeaveExpiresOn(date),
              balanceAfter: null,
              remarks: `法定の付与（入社 ${s.hireDate}）`,
            });
          }
        }
        const current = ledger.find(e => e.kind === 'grant' && e.days >= 10 && addDaysYmd(addMonthsLegal(e.date, 12), -1) >= today);
        const obligation = current
          ? {
              periodStart: current.date,
              periodEnd: addDaysYmd(addMonthsLegal(current.date, 12), -1),
              taken: mine.filter(r => r.status === 'approved' && r.leaveDate >= current.date && r.leaveDate <= addDaysYmd(addMonthsLegal(current.date, 12), -1)).length,
              required: 5,
            }
          : null;
        // サーバーと同じ: シフト表で「有給」なのに登録（承認済み・承認待ち）が無い日（前月〜3か月先）
        const registered = new Set(mine.filter(r => r.status === 'approved' || r.status === 'pending').map(r => r.leaveDate));
        const now = new Date();
        const shiftPaidLeaveUnregistered: string[] = [];
        for (let k = -1; k <= 3; k++) {
          const dt = new Date(now.getFullYear(), now.getMonth() + k, 1);
          ensureDemoShifts(dt.getFullYear(), dt.getMonth() + 1);
          (mockShifts[`${dt.getFullYear()}-${dt.getMonth() + 1}`] || []).forEach(sh => {
            if (sh.staffId === s.staffId && sh.isPaidLeave && !sh.isTentative && !registered.has(sh.date)) {
              shiftPaidLeaveUnregistered.push(sh.date);
            }
          });
        }
        shiftPaidLeaveUnregistered.sort();
        return {
          staffId: s.staffId,
          name: s.name,
          hireDate: s.hireDate,
          balance: s.paidLeaveBalance,
          pending,
          available: s.paidLeaveBalance - pending,
          nextGrant: nextPaidLeaveGrant(s.hireDate, today),
          obligation,
          ledger,
          shiftPaidLeaveUnregistered,
        };
      });
    return { success: true, data: items as unknown as T };
  }

  if (action === 'paid-leave/register') {
    // サーバー（handleRegisterPaidLeaveByAdmin）と同じ確認・反映
    const staffId = String(body?.staffId || '');
    const leaveDate = String(body?.leaveDate || '').trim();
    const note = body?.remarks ? String(body.remarks).trim().slice(0, 200) : '';
    if (!staffId || !leaveDate) return { success: false, error: 'スタッフと日付を指定してください' };
    if (!isYmd(leaveDate)) return { success: false, error: '日付の形式が正しくありません' };
    const staff = mockStaffDetails.find(s => s.staffId === staffId);
    if (!staff) return { success: false, error: 'スタッフが見つかりません' };
    const mine = mockPaidLeaveRequests.filter(r => r.staffId === staffId);
    if (mine.some(r => r.leaveDate === leaveDate && r.status === 'approved')) {
      return { success: false, error: 'この日はすでに有給（承認済み）として登録されています' };
    }
    const pendingSame = mine.find(r => r.leaveDate === leaveDate && r.status === 'pending') || null;
    const pendingOther = mine.filter(r => r.status === 'pending' && r !== pendingSame).length;
    if (staff.paidLeaveBalance - pendingOther < 1) {
      return {
        success: false,
        error: `有給の残り日数が足りません（残り ${staff.paidLeaveBalance} 日${pendingOther ? `・ほかの承認待ち ${pendingOther} 日` : ''}）`,
      };
    }
    const now = new Date().toISOString();
    const remarks = `管理者が登録${note ? `：${note}` : ''}`;
    let requestId: string;
    if (pendingSame) {
      pendingSame.status = 'approved';
      pendingSame.approvedDate = now;
      pendingSame.remarks = remarks;
      requestId = pendingSame.id;
    } else {
      requestId = 'PL' + Date.now() + Math.random().toString(36).slice(2, 6);
      mockPaidLeaveRequests.push({ id: requestId, staffId, name: staff.name, requestDate: now, leaveDate, status: 'approved', approvedDate: now, remarks });
    }
    staff.paidLeaveBalance -= 1;
    let removedOffDays = 0;
    mockShiftRequests.forEach(sr => {
      if (sr.staffId !== staffId) return;
      const before = sr.offDays.length;
      sr.offDays = sr.offDays.filter(d => !(d.date === leaveDate && d.status !== 'rejected'));
      removedOffDays += before - sr.offDays.length;
    });
    const result: PaidLeaveRegisterResult = { requestId, balance: staff.paidLeaveBalance, convertedPending: !!pendingSame, removedOffDays };
    return { success: true, data: result as unknown as T };
  }

  // --- 給与 ---
  if (action.startsWith('payroll/')) {
    return demoPayroll(action, body ?? {}) as ApiResponse<T>;
  }

  // --- Bulk Attendance ---
  if (action === 'attendance/bulk-save') {
    const staffId = body?.staffId as string;
    const year = Number(body?.year);
    const month = Number(body?.month);
    const rows = body?.rows as unknown as BulkAttendanceRow[];
    const staff = mockStaffDetails.find(s => s.staffId === staffId);
    if (!staff || !rows) return { success: false, error: 'データが不正です' };

    // サーバーと同じ: 送られた日だけを入れ替える
    const changed: AttendanceRecord[] = rows.map(row => ({
      date: row.date,
      staffId,
      name: staff.name,
      clockIn: row.clockIn ? `${row.date}T${row.clockIn}:00` : undefined,
      clockOut: row.clockOut ? `${row.date}T${row.clockOut}:00` : undefined,
      breakMinutes: row.breakMinutes,
      breakMinutesIsManual: row.breakMinutesIsManual,
      workMinutes: computeWorkMinutes(row.clockIn, row.clockOut, row.breakMinutes),
      remarks: row.remarks || undefined,
    }));
    mockBulkAttendance[`${staffId}-${year}-${month}`] = [
      ...demoAttendance(staffId, year, month).filter(r => !rows.some(row => row.date === r.date)),
      ...changed,
    ].sort((x, y) => (x.date < y.date ? -1 : 1));
    return { success: true, data: { saved: changed.length } as unknown as T };
  }

  if (action === 'attendance/bulk-get') {
    const staffId = queryParams?.staffId || '';
    const year = Number(queryParams?.year);
    const month = Number(queryParams?.month);
    return { success: true, data: demoAttendance(staffId, year, month) as unknown as T };
  }

  // --- Applications ---
  if (action === 'applications/create') {
    const id = 'AP' + Date.now() + Math.random().toString(36).slice(2, 6);
    const staffId = String(body?.staffId || '');
    const staff = mockStaff.find(s => s.staffId === staffId);
    const app: Application = {
      id,
      staffId,
      staffName: staff?.name || '',
      date: String(body?.date || ''),
      type: body?.type as ApplicationType,
      reason: String(body?.reason || ''),
      details: (body?.details as Application['details']) || {},
      status: 'pending',
      submittedAt: new Date().toISOString(),
    };
    mockApplications.push(app);
    return { success: true, data: { id } as unknown as T };
  }

  if (action === 'applications/list') {
    const staffId = queryParams?.staffId;
    const status = queryParams?.status as ApplicationStatus | undefined;
    const yearMonth = queryParams?.yearMonth;
    let filtered: Application[] = mockApplications;
    if (staffId) filtered = filtered.filter(r => r.staffId === staffId);
    if (status) filtered = filtered.filter(r => r.status === status);
    if (yearMonth) filtered = filtered.filter(r => r.date.startsWith(yearMonth));
    return { success: true, data: filtered as unknown as T };
  }

  if (action === 'applications/approve') {
    const id = String(body?.id || '');
    const app = mockApplications.find(a => a.id === id);
    if (app) {
      app.status = 'approved';
      app.reviewedAt = new Date().toISOString();
      app.reviewedBy = mockAdmin.name;
    }
    return { success: true, data: undefined as unknown as T };
  }

  if (action === 'applications/reject') {
    const id = String(body?.id || '');
    const app = mockApplications.find(a => a.id === id);
    if (app) {
      app.status = 'rejected';
      app.reviewedAt = new Date().toISOString();
      app.reviewedBy = mockAdmin.name;
      app.rejectionReason = String(body?.rejectionReason || '');
    }
    return { success: true, data: undefined as unknown as T };
  }

  // --- Submissions ---
  if (action === 'submissions/submit') {
    const staffId = String(body?.staffId || '');
    const yearMonth = String(body?.yearMonth || '');
    const remarks = body?.remarks as string | undefined;
    // Group by (date, type) and only consider the most recent application per group.
    // This way a re-submitted (newer) approved app supersedes an older rejected one.
    const monthApps = mockApplications.filter(
      a => a.staffId === staffId && a.date.startsWith(yearMonth)
    );
    const latestByKey = new Map<string, Application>();
    monthApps.forEach(a => {
      const key = `${a.date}|${a.type}`;
      const cur = latestByKey.get(key);
      if (!cur || cur.submittedAt < a.submittedAt) {
        latestByKey.set(key, a);
      }
    });
    // 審査待ち(pending)のみブロック。却下(rejected)・取消(cancelled)は解決済みなので通す
    // （GAS handleSubmitMonthly と同じロジック。却下申請での提出デッドロックを防ぐ）
    const blocked = [...latestByKey.values()].filter(a => a.status === 'pending');
    const waitingLeave = mockPaidLeaveRequests.filter(r => r.staffId === staffId && r.status === 'pending' && r.leaveDate.startsWith(yearMonth));
    const waiting = blocked.length + waitingLeave.length;
    if (waiting > 0) {
      return {
        success: false,
        error: '審査待ちの申請が' + waiting + '件あります。管理者の承認後に再度提出してください。'
      };
    }
    const staff = mockStaff.find(s => s.staffId === staffId);
    const existing = mockSubmissions.find(s => s.staffId === staffId && s.yearMonth === yearMonth);
    const now = new Date().toISOString();
    if (existing) {
      existing.status = 'submitted';
      existing.submittedAt = now;
      existing.remarks = remarks;
      existing.rejectionReason = undefined;
    } else {
      mockSubmissions.push({
        staffId,
        staffName: staff?.name || '',
        yearMonth,
        status: 'submitted',
        submittedAt: now,
        remarks,
      });
    }
    return { success: true, data: undefined as unknown as T };
  }

  if (action === 'submissions/status') {
    const staffId = queryParams?.staffId || '';
    const yearMonth = queryParams?.yearMonth || '';
    const sub = mockSubmissions.find(s => s.staffId === staffId && s.yearMonth === yearMonth);
    return {
      success: true,
      data: (sub || { staffId, staffName: '', yearMonth, status: 'draft' as SubmissionStatus }) as unknown as T,
    };
  }

  if (action === 'submissions/clock-gate') {
    const staffId = queryParams?.staffId || '';
    const now = new Date();
    const dayOfMonth = now.getDate();
    const curYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const prevYm = `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}`;
    const prevSub = mockSubmissions.find(s => s.staffId === staffId && s.yearMonth === prevYm);
    const prevStatus = (prevSub?.status || 'draft') as SubmissionStatus;
    // デモではモックに前月勤怠があるか不明なので、提出済み以外は「実績あり」とみなす
    const hasPrevAttendance = !(prevStatus === 'submitted' || prevStatus === 'approved');
    const prevSubmitted = prevStatus === 'submitted' || prevStatus === 'approved';
    const gate: ClockGate = {
      today: `${curYm}-${String(dayOfMonth).padStart(2, '0')}`,
      dayOfMonth,
      currentYearMonth: curYm,
      prevYearMonth: prevYm,
      prevStatus,
      hasPrevAttendance,
      deadlineDate: `${curYm}-07`,
      alertActive: !prevSubmitted && hasPrevAttendance,
      paidLeaveNotice: demoPaidLeaveNotice(staffId),
    };
    return { success: true, data: gate as unknown as T };
  }

  if (action === 'submissions/list') {
    const yearMonth = queryParams?.yearMonth;
    const status = queryParams?.status as SubmissionStatus | undefined;
    let filtered = mockSubmissions;
    if (!status) {
      // サーバーと同じ: 出勤したのに提出していない人も「未提出」として入れる（デモは先月分だけ）
      const now = new Date();
      const prevYm = fmtDate(new Date(now.getFullYear(), now.getMonth() - 1, 1)).slice(0, 7);
      filtered = [...mockSubmissions, ...mockStaff
        .filter(s => s.status === 'active' && !mockSubmissions.some(x => x.staffId === s.staffId && x.yearMonth === prevYm))
        .map(s => ({ staffId: s.staffId, staffName: s.name, yearMonth: prevYm, status: 'draft' as const }))];
    }
    if (yearMonth) filtered = filtered.filter(s => s.yearMonth === yearMonth);
    if (status) filtered = filtered.filter(s => s.status === status);
    return { success: true, data: filtered as unknown as T };
  }

  if (action === 'submissions/approve') {
    const staffId = String(body?.staffId || '');
    const yearMonth = String(body?.yearMonth || '');
    const sub = mockSubmissions.find(s => s.staffId === staffId && s.yearMonth === yearMonth);
    if (sub) {
      sub.status = 'approved';
      sub.reviewedAt = new Date().toISOString();
      sub.reviewedBy = mockAdmin.name;
    }
    return { success: true, data: undefined as unknown as T };
  }

  if (action === 'submissions/reject') {
    const staffId = String(body?.staffId || '');
    const yearMonth = String(body?.yearMonth || '');
    const sub = mockSubmissions.find(s => s.staffId === staffId && s.yearMonth === yearMonth);
    if (sub) {
      sub.status = 'rejected';
      sub.reviewedAt = new Date().toISOString();
      sub.reviewedBy = mockAdmin.name;
      sub.rejectionReason = String(body?.rejectionReason || '');
    }
    return { success: true, data: undefined as unknown as T };
  }

  // --- Shifts ---
  if (action === 'shifts/staff-month' || action === 'shifts/monthly') {
    const staffId = queryParams?.staffId;
    const year = queryParams?.year;
    const month = queryParams?.month;
    ensureDemoShifts(Number(year), Number(month));
    const key = `${year}-${month}`;
    const all = mockShifts[key] || [];
    // サーバーと同じ: 1 人分のときだけ、有給の申請が承認待ちの日に印を付ける
    const isLeavePending = (s: Shift) => mockPaidLeaveRequests.some(r => r.staffId === s.staffId && r.leaveDate === s.date && r.status === 'pending');
    const filtered = staffId
      ? all.filter(s => s.staffId === staffId).map(s => isLeavePending(s) ? { ...s, paidLeavePending: true } : s)
      : all;
    return {
      success: true,
      data: { exists: !!mockShifts[key], shifts: filtered } as unknown as T,
    };
  }

  // --- Password ---
  if (action === 'password/change') {
    return { success: true, data: undefined as unknown as T };
  }

  // --- Admins (manager UI) ---
  if (action === 'admins' && !body) {
    return { success: true, data: [...mockAdmins] as unknown as T };
  }
  if (action === 'admins' && body) {
    const newAdmin: AdminInfo = {
      adminId: 'A' + String(Date.now()).slice(-6),
      email: String(body.email || '').toLowerCase(),
      name: String(body.name || ''),
    };
    mockAdmins.push(newAdmin);
    return { success: true, data: { adminId: newAdmin.adminId } as unknown as T };
  }
  if (action === 'admins/update') {
    const adminId = String(body?.adminId || '');
    const idx = mockAdmins.findIndex(a => a.adminId === adminId);
    if (idx !== -1) {
      if (body?.name) mockAdmins[idx].name = String(body.name);
      if (body?.email) mockAdmins[idx].email = String(body.email).toLowerCase();
    }
    return { success: true, data: undefined as unknown as T };
  }
  if (action === 'admins/delete') {
    const adminId = String(body?.adminId || '');
    const idx = mockAdmins.findIndex(a => a.adminId === adminId);
    if (idx !== -1) mockAdmins.splice(idx, 1);
    return { success: true, data: undefined as unknown as T };
  }

  // --- 管理者のホーム ---
  if (action === 'dashboard/summary') {
    demoSyncShiftPaidLeave();
    const summary: DashboardSummary = {
      staff: mockStaff,
      today: mockTodayRecords,
      counts: {
        pendingApplications: mockApplications.filter(a => a.status === 'pending').length,
        pendingSubmissions: mockSubmissions.filter(s => s.status === 'submitted').length,
        pendingPaidLeave: mockPaidLeaveRequests.filter(r => r.status === 'pending').length,
        pendingShiftRequests: mockShiftRequests.filter(r => r.offDays.some(d => d.status === 'pending')).length,
        paidLeaveRecount: 0,
      },
    };
    return { success: true, data: summary as unknown as T };
  }

  // --- Shift Requests ---
  if (action === 'shift-requests/submit') {
    const staffId = String(body?.staffId || '');
    const targetYearMonth = String(body?.targetYearMonth || '');
    const paidLeaveDates = Array.isArray(body?.paidLeaveDates) ? (body!.paidLeaveDates as string[]).map(d => String(d).slice(0, 10)) : null;
    const paidSet = new Set(paidLeaveDates || []);
    // 有給にした日は希望休に含めない（サーバーと同じ）
    const incomingOffDays = (Array.isArray(body?.offDays)
      ? (body!.offDays as import('../types').ShiftRequestOffDay[])
      : []).filter(d => !paidSet.has(d.date));
    const remarks = body?.remarks ? String(body.remarks) : undefined;
    const staff = mockStaff.find(s => s.staffId === staffId);
    const id = 'SR' + Date.now() + Math.random().toString(36).slice(2, 6);

    const existingIdx = mockShiftRequests.findIndex(
      r => r.staffId === staffId && r.targetYearMonth === targetYearMonth
    );
    const existingOffDays = existingIdx !== -1 ? mockShiftRequests[existingIdx].offDays : [];

    // サーバーと同じ: 画面を開いた後に、承認待ちの日が変わっていたら上書きしない
    const seenPending = body?.seenPending as ShiftRequestSeenPending | undefined;
    const pendingOff = existingOffDays.filter(d => d.status === 'pending').map(d => d.date);
    const pendingPaid = mockPaidLeaveRequests
      .filter(r => r.staffId === staffId && r.status === 'pending' && r.leaveDate.startsWith(`${targetYearMonth}-`))
      .map(r => r.leaveDate);
    const isChanged = (before: string[] | undefined, now: string[]) => !!before && [...before].sort().join() !== now.sort().join();
    if (isChanged(seenPending?.offDays, pendingOff) || isChanged(seenPending?.paidLeave, pendingPaid)) {
      return { success: false, error: 'この月の希望は、画面を開いた後に変わっています。画面を読み込み直してから、もう一度送信してください' };
    }

    // 有給: サーバー（planPaidLeaveSync_）と同じ確認をしてから反映する
    let paidResult: { added: number; withdrawn: number } | null = null;
    if (paidLeaveDates) {
      if (paidLeaveDates.some(d => !d.startsWith(`${targetYearMonth}-`))) {
        return { success: false, error: '有給の日付が対象月の範囲外です' };
      }
      const conflict = paidLeaveDates.filter(d => existingOffDays.some(o => o.date === d && o.status === 'approved'));
      if (conflict.length) return { success: false, error: `承認済みの希望休の日は有給にできません: ${conflict.join(', ')}` };
      const detail = mockStaffDetails.find(s => s.staffId === staffId);
      const balance = detail?.paidLeaveBalance || 0;
      const mine = mockPaidLeaveRequests.filter(r => r.staffId === staffId);
      const inMonth = (r: PaidLeaveRequest) => r.leaveDate.startsWith(`${targetYearMonth}-`);
      const approvedInMonth = new Set(mine.filter(r => r.status === 'approved' && inMonth(r)).map(r => r.leaveDate));
      const pendingInMonth = mine.filter(r => r.status === 'pending' && inMonth(r));
      const pendingOther = mine.filter(r => r.status === 'pending' && !inMonth(r)).length;
      const after = [...paidSet].filter(d => !approvedInMonth.has(d)).length;
      const limit = balance - pendingOther;
      if (after > Math.max(limit, pendingInMonth.length)) {
        return { success: false, error: '有給の日数が足りないため、選んだ日をすべては申請できません。管理者に相談してください。' };
      }
      const activeDates = new Set([...approvedInMonth, ...pendingInMonth.map(r => r.leaveDate)]);
      const toAdd = [...paidSet].filter(d => !activeDates.has(d)).sort();
      const toWithdraw = pendingInMonth.filter(r => !paidSet.has(r.leaveDate));
      toWithdraw.forEach(r => mockPaidLeaveRequests.splice(mockPaidLeaveRequests.indexOf(r), 1));
      toAdd.forEach(d => mockPaidLeaveRequests.push({
        id: 'PL' + Date.now() + Math.random().toString(36).slice(2, 6),
        staffId,
        name: staff?.name || '',
        requestDate: new Date().toISOString(),
        leaveDate: d,
        status: 'pending',
      }));
      paidResult = { added: toAdd.length, withdrawn: toWithdraw.length };
    }

    // マージ（GAS handleSubmitShiftRequest と同一仕様）:
    //  - approved: 常に保持
    //  - rejected かつ新セットに含まれる（＝再選択=再申請）: pending に戻す
    //  - rejected かつ新セットに無い: 却下のまま保持
    //  - pending: 新セットの有無で残すかどうか決める
    // 旧実装は rejected を無条件に保持していたため、却下日を再選択しても
    // pending化されず「再申請がサイレントに失敗する」不具合があった。
    const newDateSet = new Set(incomingOffDays.map(d => d.date));
    const merged: import('../types').ShiftRequestOffDay[] = [];
    const seen = new Set<string>();
    for (const e of existingOffDays) {
      if (e.status === 'approved') {
        merged.push(e);
        seen.add(e.date);
      } else if (e.status === 'rejected') {
        if (newDateSet.has(e.date)) {
          merged.push({ date: e.date, status: 'pending' });
        } else {
          merged.push(e);
        }
        seen.add(e.date);
      } else if (newDateSet.has(e.date)) {
        merged.push(e);
        seen.add(e.date);
      }
    }
    for (const d of newDateSet) {
      if (!seen.has(d)) merged.push({ date: d, status: 'pending' });
    }
    merged.sort((a, b) => (a.date < b.date ? -1 : 1));

    const record: import('../types').ShiftRequest = {
      id: existingIdx !== -1 ? mockShiftRequests[existingIdx].id : id,
      staffId,
      staffName: staff?.name || '',
      targetYearMonth,
      offDays: merged,
      remarks,
      submittedAt: new Date().toISOString(),
    };
    if (existingIdx !== -1) {
      mockShiftRequests[existingIdx] = record;
    } else {
      mockShiftRequests.push(record);
    }
    return { success: true, data: { id: record.id, paidLeave: paidResult } as unknown as T };
  }

  if (action === 'shift-requests/list') {
    const staffId = queryParams?.staffId;
    const targetYearMonth = queryParams?.targetYearMonth;
    let filtered: import('../types').ShiftRequest[] = mockShiftRequests;
    if (staffId) filtered = filtered.filter(r => r.staffId === staffId);
    if (targetYearMonth) filtered = filtered.filter(r => r.targetYearMonth === targetYearMonth);
    return { success: true, data: filtered as unknown as T };
  }

  if (action === 'shift-requests/review-day') {
    const reqId = String(body?.id || '');
    const staffIdParam = body?.staffId ? String(body.staffId) : '';
    const targetYearMonth = body?.targetYearMonth ? String(body.targetYearMonth) : '';
    const date = String(body?.date || '');
    const status = String(body?.status || '') as 'approved' | 'rejected';
    const rejectionReason = body?.rejectionReason ? String(body.rejectionReason) : undefined;
    const reviewedBy = body?.reviewedBy ? String(body.reviewedBy) : undefined;
    // staffId + targetYearMonth で特定（行ベース格納の代理）
    const req = mockShiftRequests.find(r =>
      (staffIdParam && targetYearMonth)
        ? (r.staffId === staffIdParam && r.targetYearMonth === targetYearMonth)
        : r.id === reqId
    );
    if (!req) return { success: false, error: '希望シフト申請が見つかりません' };
    const day = req.offDays.find(d => d.date === date);
    if (!day) return { success: false, error: '対象日が見つかりません' };
    day.status = status;
    day.reviewedAt = new Date().toISOString();
    day.reviewedBy = reviewedBy;
    day.rejectionReason = status === 'rejected' ? rejectionReason : undefined;
    return { success: true, data: undefined as unknown as T };
  }

  return { success: false, error: 'Unknown endpoint: ' + action };
}

// Authentication API (email + password)
export const authApi = {
  login: (email: string, password: string): Promise<ApiResponse<AuthResponse>> =>
    apiRequest('auth', { email, password }),

  // 後方互換: 統合ログインに収束しているため login を呼ぶだけ
  adminLogin: (email: string, password: string): Promise<ApiResponse<AuthResponse>> =>
    apiRequest('auth', { email, password }),

  // スタッフのセルフ登録。成功時は staffInfo + token を含む AuthResponse を返す
  // ので、呼び出し側で auto-login と同じフローに繋げる。
  register: (params: {
    name: string;
    email: string;
    password: string;
  }): Promise<ApiResponse<AuthResponse>> =>
    apiRequest('auth/register', params as unknown as Record<string, unknown>),
};

// Staff API
export const staffApi = {
  getList: (): Promise<ApiResponse<StaffInfo[]>> =>
    apiRequest('staff'),

  getDetails: (staffId: string): Promise<ApiResponse<Staff>> =>
    apiRequest('staff/detail', undefined, { staffId }),

  // leaveCheckedFor・leaveCheckedBalance: 入社日から数え直した有給の残日数を確かめてもらったときの、入社日と残日数
  // （ApiResponse の leaveCheck を見せた後に送る。保存するまでに数え直した結果が変わっていたら、もう一度 leaveCheck が返る）
  create: (
    staff: Partial<Staff> & { password: string; leaveCheckedFor?: string; leaveCheckedBalance?: number }
  ): Promise<ApiResponse<{ staffId: string }>> =>
    apiRequest('staff', staff as unknown as Record<string, unknown>),

  // paidLeaveBalanceBefore: 画面を開いたときの有給残日数。サーバーの値と違えば（付与・承認で変わっていれば）
  // 上書きせずにエラーにする。有給残日数を変えないときは paidLeaveBalance を送らないこと。
  // before: 変えた項目の、画面を開いたときの値。ほかの画面で変わっていれば、保存されずエラーになる
  // payFromMonth: 月給・交通費・標準報酬月額・雇用保険を、何月分の給与から変えるか（'YYYY-MM'）。
  update: (
    staffId: string,
    data: Partial<Staff> & {
      password?: string;
      before?: Partial<Staff>;
      paidLeaveBalanceBefore?: number | null;
      payFromMonth?: string;
      leaveCheckedFor?: string;
      leaveCheckedBalance?: number;
    }
  ): Promise<ApiResponse<void>> =>
    apiRequest('staff/update', { staffId, ...data } as unknown as Record<string, unknown>),
};

// Attendance API (no GPS)
export const attendanceApi = {
  // 打刻。レスポンスには打刻直後の today（今日の勤怠）と gate（提出ゲート）が
  // 同梱されるため、呼び出し側は getToday / clockGate を追加で叩かなくてよい
  // （1タップあたりの往復を 3 → 1 に削減）。
  clock: (
    staffId: string,
    type: ClockType
  ): Promise<ApiResponse<{ success: boolean; today?: TodayAttendance; gate?: ClockGate }>> => {
    return apiRequest('clock', { staffId, type, timestamp: new Date().toISOString() });
  },

  getToday: (staffId: string): Promise<ApiResponse<TodayAttendance>> =>
    apiRequest('attendance/today', undefined, { staffId }),

  getMonthly: (
    staffId: string,
    year: number,
    month: number
  ): Promise<ApiResponse<AttendanceRecord[]>> =>
    apiRequest('attendance', undefined, {
      staffId,
      year: String(year),
      month: String(month),
    }),
};

// 承認・却下では、画面に出ていた状態（seenStatus）も送る。ほかの画面で変わっていれば、
// サーバーは保存せずにエラーにする（知らないうちに変わった内容を、古い画面から承認・却下しないように）。

// Paid leave API
export const paidLeaveApi = {
  getBalance: (staffId: string): Promise<ApiResponse<PaidLeaveBalance>> =>
    apiRequest('paid-leave/balance', undefined, { staffId }),

  request: (staffId: string, leaveDate: string): Promise<ApiResponse<{ requestId: string }>> =>
    apiRequest('paid-leave/request', { staffId, leaveDate }),

  // reason: 却下理由など（任意）。備考に保存される。
  // 承認したときと、承認済みを取り消したときは、その後の残日数（balance）が返る
  updateStatus: (
    requestId: string,
    status: 'approved' | 'rejected',
    seenStatus: PaidLeaveStatus,
    reason?: string
  ): Promise<ApiResponse<{ balance?: number }>> =>
    apiRequest('paid-leave/update', { requestId, status, seenStatus, ...(reason !== undefined && { reason }) }),

  getAll: (): Promise<ApiResponse<PaidLeaveRequest[]>> =>
    apiRequest('paid-leave/all'),

  // 管理者: スタッフごとの残日数・次の付与・年 5 日の取得状況・付与履歴
  overview: (): Promise<ApiResponse<PaidLeaveOverviewItem[]>> =>
    apiRequest('paid-leave/overview'),

  // 管理者: 有給を承認済みとして登録する（過去の日・提出期限を過ぎた月も可）。同じ日の希望休は取り消される
  register: (staffId: string, leaveDate: string, remarks?: string): Promise<ApiResponse<PaidLeaveRegisterResult>> =>
    apiRequest('paid-leave/register', remarks ? { staffId, leaveDate, remarks } : { staffId, leaveDate }),
};

// 給与 API（管理者。payslip だけは本人も見られる）
export const payrollApi = {
  month: (year: number, month: number): Promise<ApiResponse<PayrollMonth>> =>
    apiRequest('payroll/month', { year, month }),

  // netPay には画面で見た差引支給額を送る。サーバーで計算し直した額と違えば、誰も確定しない
  finalize: (
    year: number,
    month: number,
    payDate: string,
    staff: { staffId: string; netPay: number }[]
  ): Promise<ApiResponse<{ finalized: number }>> =>
    apiRequest('payroll/finalize', { year, month, payDate, staff }),

  // netPay には画面で見た差引支給額を送る。確定した内容がほかの画面で変わっていれば、取り消さない
  reopen: (year: number, month: number, staffId: string, netPay?: number): Promise<ApiResponse<void>> =>
    apiRequest('payroll/reopen', { year, month, staffId, netPay }),

  // before には、画面を開いたときの inputs を送る。ほかの画面で変わっていれば、保存されずエラーになる
  saveIncentives: (
    year: number,
    month: number,
    staffId: string,
    before: PayrollItem['inputs'],
    incentives: PayrollIncentive[]
  ): Promise<ApiResponse<void>> =>
    apiRequest('payroll/inputs', { year, month, staffId, before, incentives }),

  // taxableAmount: 税額を調べたときの「社会保険料を引いた後の額」。後で変わると、画面で知らせる
  saveTax: (
    year: number,
    month: number,
    staffId: string,
    before: PayrollItem['inputs'],
    tax: { incomeTax: number; residentTax: number; yearEndAdjustment: number; taxableAmount?: number }
  ): Promise<ApiResponse<void>> =>
    apiRequest('payroll/inputs', { year, month, staffId, before, ...tax }),

  settings: (): Promise<ApiResponse<{ settings: PayrollSettings[]; rates: PayrollRates[] }>> =>
    apiRequest('payroll/settings', {}),

  // before には、欄に入れたときの登録の一覧を送る。ほかの画面で変わっていれば、保存されずエラーになる
  saveSettings: (settings: PayrollSettings, before: PayrollSettings[]): Promise<ApiResponse<void>> =>
    apiRequest('payroll/settings/save', { ...settings, before }),

  saveRates: (rates: PayrollRates, before: PayrollRates[]): Promise<ApiResponse<void>> =>
    apiRequest('payroll/rates/save', { ...rates, before }),

  // 確定した給与明細。まだなければ slip は null
  payslip: (year: number, month: number): Promise<ApiResponse<{ slip: PayrollSlip | null }>> =>
    apiRequest('payroll/payslip', { year, month }),
};

// Bulk Attendance API
export const bulkAttendanceApi = {
  // 変えた日だけを送る。before は画面を開いたときの内容で、今の内容と違えば（ほかの端末で変わっていれば）
  // 何も保存されずエラーになる
  save: (params: {
    staffId: string;
    year: number;
    month: number;
    rows: (BulkAttendanceRow & { before: BulkAttendanceRow })[];
    editorRole?: 'admin';
    reason?: string;
  }): Promise<ApiResponse<{ saved: number }>> =>
    apiRequest('attendance/bulk-save', { ...params }),

  get: (
    staffId: string,
    year: number,
    month: number
  ): Promise<ApiResponse<AttendanceRecord[]>> =>
    apiRequest('attendance/bulk-get', undefined, {
      staffId,
      year: String(year),
      month: String(month),
    }),
};

// Applications API
export const applicationApi = {
  create: (params: {
    staffId: string;
    date: string;
    type: ApplicationType;
    reason: string;
    details?: Application['details'];
  }): Promise<ApiResponse<{ id: string }>> =>
    apiRequest('applications/create', params as unknown as Record<string, unknown>),

  list: (params?: {
    staffId?: string;
    status?: ApplicationStatus;
    yearMonth?: string;
  }): Promise<ApiResponse<Application[]>> =>
    apiRequest('applications/list', undefined, {
      ...(params?.staffId ? { staffId: params.staffId } : {}),
      ...(params?.status ? { status: params.status } : {}),
      ...(params?.yearMonth ? { yearMonth: params.yearMonth } : {}),
    }),

  approve: (id: string, seenStatus: ApplicationStatus): Promise<ApiResponse<void>> =>
    apiRequest('applications/approve', { id, seenStatus }),

  reject: (id: string, seenStatus: ApplicationStatus, rejectionReason: string): Promise<ApiResponse<void>> =>
    apiRequest('applications/reject', { id, seenStatus, rejectionReason }),
};

// Monthly Submission API
export const submissionApi = {
  submit: (staffId: string, yearMonth: string, remarks?: string): Promise<ApiResponse<void>> =>
    apiRequest('submissions/submit', { staffId, yearMonth, remarks }),

  getStatus: (staffId: string, yearMonth: string): Promise<ApiResponse<MonthlySubmission>> =>
    apiRequest('submissions/status', undefined, { staffId, yearMonth }),

  // 打刻ゲート / 提出期限アラートの状態を取得
  clockGate: (staffId: string): Promise<ApiResponse<ClockGate>> =>
    apiRequest('submissions/clock-gate', undefined, { staffId }),

  list: (params?: {
    yearMonth?: string;
    status?: SubmissionStatus;
  }): Promise<ApiResponse<MonthlySubmission[]>> =>
    apiRequest('submissions/list', undefined, {
      ...(params?.yearMonth ? { yearMonth: params.yearMonth } : {}),
      ...(params?.status ? { status: params.status } : {}),
    }),

  approve: (staffId: string, yearMonth: string, seenStatus: SubmissionStatus): Promise<ApiResponse<void>> =>
    apiRequest('submissions/approve', { staffId, yearMonth, seenStatus }),

  reject: (
    staffId: string,
    yearMonth: string,
    seenStatus: SubmissionStatus,
    rejectionReason: string
  ): Promise<ApiResponse<void>> =>
    apiRequest('submissions/reject', { staffId, yearMonth, seenStatus, rejectionReason }),
};

// Shifts API
export const shiftApi = {
  getStaffMonth: (
    staffId: string,
    year: number,
    month: number
  ): Promise<ApiResponse<{ exists: boolean; shifts: Shift[]; outsideDates?: string[] }>> =>
    apiRequest('shifts/staff-month', undefined, {
      staffId,
      year: String(year),
      month: String(month),
    }),

  getMonthly: (year: number, month: number): Promise<ApiResponse<{ exists: boolean; shifts: Shift[] }>> =>
    apiRequest('shifts/monthly', undefined, {
      year: String(year),
      month: String(month),
    }),
};

// Password API
export const passwordApi = {
  change: (email: string, oldPassword: string, newPassword: string): Promise<ApiResponse<void>> =>
    apiRequest('password/change', { email, oldPassword, newPassword }),
};

// Shift request API (希望休 申請)
export const shiftRequestApi = {
  // スタッフが提出。target_year_month は 'YYYY-MM'。offDays は希望休として申請する日のリスト。
  // paidLeaveDates: 同じ月に有給として申請する日（YYYY-MM-DD）。指定すると有給の申請も同時に反映される
  // （新しく選んだ日は承認待ちで追加、外した承認待ちの日は取り下げ）。残日数が足りなければ何も保存されない。
  // seenPending: 画面が読み込んだときに承認待ちだった日。サーバーの今の内容と違えば何も保存されない。
  submit: (params: {
    staffId: string;
    targetYearMonth: string;
    offDays: import('../types').ShiftRequestOffDay[];
    paidLeaveDates?: string[];
    seenPending?: ShiftRequestSeenPending;
    remarks?: string;
  }): Promise<ApiResponse<{ id: string; paidLeave?: { added: number; withdrawn: number } | null }>> =>
    apiRequest('shift-requests/submit', params as unknown as Record<string, unknown>),

  // 管理者が一覧取得（または該当スタッフのみ）。
  list: (params?: {
    staffId?: string;
    targetYearMonth?: string;
  }): Promise<ApiResponse<import('../types').ShiftRequest[]>> =>
    apiRequest('shift-requests/list', undefined, {
      ...(params?.staffId ? { staffId: params.staffId } : {}),
      ...(params?.targetYearMonth ? { targetYearMonth: params.targetYearMonth } : {}),
    }),

  // 管理者が日単位で承認/却下。
  // 行ベース格納のため staffId + targetYearMonth + date で行を特定する。
  // id ('SR-<staffId>-<yearMonth>' 形式) も後方互換のため送る。
  reviewDay: (params: {
    id: string;
    staffId: string;
    targetYearMonth: string;
    date: string;
    status: 'approved' | 'rejected';
    seenStatus: import('../types').ShiftRequestDayStatus;
    rejectionReason?: string;
    reviewedBy?: string;
  }): Promise<ApiResponse<void>> =>
    apiRequest('shift-requests/review-day', params as unknown as Record<string, unknown>),
};

// Admin management API (for super admin / setup)
export const adminApi = {
  list: (): Promise<ApiResponse<AdminInfo[]>> =>
    apiRequest('admins'),

  create: (params: { name: string; email: string; password: string }): Promise<ApiResponse<{ adminId: string }>> =>
    apiRequest('admins', params as unknown as Record<string, unknown>),

  update: async (params: {
    adminId: string;
    name?: string;
    email?: string;
    password?: string;
  }): Promise<ApiResponse<{ token?: string }>> => {
    const response = await apiRequest<{ token?: string }>('admins/update', params as unknown as Record<string, unknown>);
    // 自分のパスワードを変えると、それまでの印は使えなくなる。返ってきた新しい印に入れ替えて、そのまま使えるようにする
    if (response.data?.token) renewToken(response.data.token);
    return response;
  },

  delete: (adminId: string): Promise<ApiResponse<void>> =>
    apiRequest('admins/delete', { adminId }),
};

// 管理者ダッシュボードのまとめ取得（スタッフ一覧・今日の勤怠・承認待ちの件数を 1 回で受け取る）
export const dashboardApi = {
  summary: (): Promise<ApiResponse<DashboardSummary>> => apiRequest('dashboard/summary'),
};

export default {
  dashboard: dashboardApi,
  auth: authApi,
  staff: staffApi,
  attendance: attendanceApi,
  bulkAttendance: bulkAttendanceApi,
  application: applicationApi,
  submission: submissionApi,
  shift: shiftApi,
  paidLeave: paidLeaveApi,
  payroll: payrollApi,
  password: passwordApi,
  adminMgmt: adminApi,
};

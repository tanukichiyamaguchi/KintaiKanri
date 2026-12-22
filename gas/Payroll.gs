/**
 * 給与計算（月末締め・翌月 25 日払い）。
 *
 *   loadPayrollSource_    必要なシートを 1 回ずつ読む（読むだけで、シートは作らない）
 *   buildWorkDays_        1 日ごとに、予定（シフト表）・実績（勤怠）・申請・有給をそろえる
 *   classifyWorkDays_     所定労働時間・残業（1 日 8 時間超・週 44 時間超）・法定休日労働に分ける
 *   judgeWorkDay_         予定と実績を比べて、控除・手当の対象になる時間と備考を決める
 *   calculatePayroll_     1 人分の時間と金額、確認が必要なことをまとめる
 *
 * 画面で見るだけなら保存しない。「確定」したときだけ 給与_YYYYMM シートに書く。
 * 出勤簿シートの残業時間・備考も同じ関数の結果なので、給与と食い違わない。
 *
 * 決まりやデータが足りないところは推測で確定させない。issues の error にして、解消するまで確定できない。
 * 金額は整数のまま計算し、最後に 1 回だけ 1 円未満を処理する（小数の誤差を防ぐため）。
 */

// 支払日。月末締めで、翌月のこの日に支払う（確定するときに変えられる）。
const PAYROLL_PAY_DAY = 25;
// 法定労働時間（1 日）。週 44 時間の特例（WEEKLY_HOURS）でも 1 日は 8 時間のまま。
const DAILY_LIMIT_MINUTES = 8 * 60;
// 1 か月の時間外労働がこれを超えた分は、割増率が 25% から 50% になる
const OVERTIME_60H_MINUTES = 60 * 60;
// 予定との差がこの分数以内なら申請は不要（画面の shiftDiff.ts と同じ）
const LATE_EARLY_GRACE_MINUTES = 10;
// 公共交通機関の通勤手当のうち、所得税がかからない月額の上限
const NON_TAXABLE_COMMUTE_MAX = 150000;

// 健康保険の標準報酬月額（1〜50 等級）
const STANDARD_MONTHLY_GRADES = [
  58000, 68000, 78000, 88000, 98000, 104000, 110000, 118000, 126000, 134000,
  142000, 150000, 160000, 170000, 180000, 190000, 200000, 220000, 240000, 260000,
  280000, 300000, 320000, 340000, 360000, 380000, 410000, 440000, 470000, 500000,
  530000, 560000, 590000, 620000, 650000, 680000, 710000, 750000, 790000, 830000,
  880000, 930000, 980000, 1030000, 1090000, 1150000, 1210000, 1270000, 1330000, 1390000,
];
// 厚生年金はこの範囲に収める（上限は 2027 年 9 月から段階的に上がる予定。上がったら直す）
const PENSION_STANDARD_MIN = 88000;
const PENSION_STANDARD_MAX = 650000;
// スタッフマスターの「標準報酬月額」「雇用保険」に書く、加入していない印
const NOT_ENROLLED = '未加入';

// 協会けんぽ（東京支部）・一般の事業の、本人負担の料率（%）。新しい順。
// 「保険料率」シートに同じ月の行があれば、そちらを使う。
// 出典（2026 年 12 月に確認）:
//   健康保険 9.85%・介護保険 1.62%（令和 8 年 3 月分から）: 協会けんぽ 令和 8 年度の保険料率（東京）。半分が本人負担
//   子ども・子育て支援金 0.23%（令和 8 年 4 月分から）: 厚生労働省・こども家庭庁。半分が本人負担
//   厚生年金 18.3%: 日本年金機構。半分が本人負担
//   雇用保険 5.5/1000（令和 7 年度）・5/1000（令和 8 年度）: 厚生労働省。労働者負担分
const OFFICIAL_INSURANCE_RATES = [
  { effectiveMonth: '2026-04', health: 4.925, childSupport: 0.115, nursing: 0.81, pension: 9.15, employment: 0.5 },
  { effectiveMonth: '2026-03', health: 4.925, childSupport: 0, nursing: 0.81, pension: 9.15, employment: 0.55 },
];

const PAYROLL_SETTING_HEADERS = [
  'effective_month', 'annual_holidays', 'daily_work_minutes', 'variable_hours', 'proration_method',
  'updated_at', 'updated_by',
];
const INSURANCE_RATE_HEADERS = [
  'effective_date', 'health_insurance_rate', 'nursing_insurance_rate', 'pension_rate',
  'employment_insurance_rate', 'updated_at', 'updated_by', 'child_support_rate',
];
const PAY_HISTORY_HEADERS = [
  'staff_id', 'name', 'until_month', 'monthly_salary', 'transportation', 'standard_monthly',
  'updated_at', 'updated_by',
];
const TAX_HEADERS = ['staff_id', 'name', 'income_tax', 'resident_tax', 'updated_at', 'year_end_adjustment', 'taxable_amount'];
const INCENTIVE_HEADERS = ['staff_id', 'name', 'item_name', 'amount', 'remarks'];
const SALARY_HEADERS = [
  'staff_id', 'name', 'status', 'pay_date',
  'work_days', 'paid_leave_days', 'absence_days', 'work_minutes',
  'overtime_minutes', 'overtime_in_plan_minutes', 'overtime_60_minutes',
  'extra_minutes', 'night_minutes', 'legal_holiday_minutes', 'late_early_minutes',
  'base_salary', 'overtime_pay', 'extra_pay', 'night_pay', 'holiday_pay',
  'incentive', 'incentive_detail', 'incentive_premium', 'transportation',
  'absence_deduction', 'late_early_deduction', 'gross_pay',
  'health_insurance', 'child_support', 'nursing_insurance', 'pension', 'employment_insurance',
  'income_tax', 'resident_tax', 'year_end_adjustment', 'total_deduction', 'net_pay',
  'taxable_amount', 'standard_monthly', 'hourly_rate', 'rate_month',
  'finalized_at', 'finalized_by', 'remarks',
];

// ============================================================
// 1 円未満の処理（引数は整数の「分子 ÷ 分母」）
// ============================================================

/** 手当: 50 銭未満は切り捨て、50 銭以上は切り上げ。 */
function roundPay_(numerator, denominator) {
  const rest = numerator % denominator;
  return (numerator - rest) / denominator + (rest * 2 >= denominator ? 1 : 0);
}

/** 給与から引く保険料: 50 銭以下は切り捨て、50 銭を超えたら切り上げ。 */
function roundPremium_(numerator, denominator) {
  const rest = numerator % denominator;
  return (numerator - rest) / denominator + (rest * 2 > denominator ? 1 : 0);
}

/** 欠勤・遅刻・早退の控除: 引きすぎにならないよう切り捨て。 */
function floorYen_(numerator, denominator) {
  return (numerator - numerator % denominator) / denominator;
}

/** 標準報酬月額・賃金に、% の料率（小数第 3 位まで）の合計を掛けた本人負担額。 */
function premiumOf_(base, rates) {
  const rate = rates.reduce(function (sum, r) { return sum + Math.round(r * 1000); }, 0);
  return roundPremium_(base * rate, 100 * 1000);
}

/** 12345 → '12,345' */
function formatYen_(amount) {
  return String(amount).replace(/\B(?=(\d{3})+$)/g, ',');
}

// ============================================================
// 1 日の勤怠
// ============================================================

/** 'HH:mm' どうしの差（分）。終わりが早ければ翌日とみなす。 */
function minutesBetween_(start, end) {
  const diff = parseHHMMToMinutes_(end) - parseHHMMToMinutes_(start);
  return diff < 0 ? diff + 24 * 60 : diff;
}

/**
 * 出勤簿の「午前」「午後」に出す時間帯（分）。日をまたぐ場合は 24 時間を足した値になる。
 * 休憩の時刻は記録していないので、出勤の 4 時間後から取ったものとして表示する。
 */
function workSpans_(clockIn, clockOut, breakMinutes) {
  const start = parseHHMMToMinutes_(clockIn);
  const end = start + minutesBetween_(clockIn, clockOut);
  const breakStart = start + 4 * 60;
  const breakEnd = breakStart + breakMinutes;
  if (breakMinutes > 0 && breakEnd < end) return [[start, breakStart], [breakEnd, end]];
  return [[start, end]];
}

/**
 * 勤怠シートの 1 行から、時刻・休憩・実働・深夜（22 時〜翌 5 時）の分数を求める。
 * 時刻に誤りがあれば timeError に理由を入れ、実働は 0 にする。
 */
function attendanceFacts_(row) {
  const entry = attendanceEntryFromRow_(row);
  const clockIn = entry.clockIn;
  const clockOut = entry.clockOut;
  const breakMinutes = entry.breakMinutes;
  // シートの「休憩分」（読めない値は NaN）。計算に使う休憩と違うときに知らせる
  const cell = row && row.break_minutes !== undefined ? row.break_minutes : '';
  const sheetBreak = cell === '' ? '' : (cell instanceof Date ? NaN : Number(cell));
  const facts = {
    clockIn: clockIn, clockOut: clockOut, breakMinutes: breakMinutes, sheetBreak: sheetBreak,
    workMinutes: 0, nightMinutes: 0, timeError: '',
  };
  const readable = function (t) { return !t || /^([01]\d|2[0-3]):[0-5]\d$/.test(t); };
  if (!readable(clockIn) || !readable(clockOut)) {
    facts.timeError = '出勤か退勤の時刻を読み取れません';
  } else if (clockIn && clockOut && clockOut < clockIn && clockOut > LATEST_NEXT_DAY_CLOCK_OUT) {
    facts.timeError = '退勤が出勤より前の時刻です';
  } else if (entry.breakMinutesIsManual && isNaN(sheetBreak)) {
    facts.timeError = '休憩の分数を読み取れません';
  } else if (clockIn && clockOut) {
    const start = parseHHMMToMinutes_(clockIn);
    const end = start + minutesBetween_(clockIn, clockOut);
    facts.workMinutes = Math.max(0, end - start - breakMinutes);
    if (!facts.workMinutes) facts.timeError = '出勤・退勤・休憩から、勤務時間を計算できません';
    // 休憩の時刻が分からないので、深夜からは休憩を引かない（深夜手当を少なく払わないため）
    const night = [[0, 5 * 60], [22 * 60, 29 * 60]].reduce(function (sum, zone) {
      return sum + Math.max(0, Math.min(end, zone[1]) - Math.max(start, zone[0]));
    }, 0);
    facts.nightMinutes = Math.min(facts.workMinutes, night);
  } else if (!clockIn && !clockOut) {
    // 時刻がなく実労働分だけ入っている行（シートに直接入力した場合）
    facts.workMinutes = Math.max(0, safeNumber_(row && row.work_minutes, 0));
  }
  return facts;
}

// ============================================================
// 予定・実績・申請を 1 日ごとにそろえる
// ============================================================

/** シートがあれば読む。なければ空（読むだけでシートを作らない）。 */
function readSheetRows_(name) {
  return sheetToObjects(getSpreadsheet().getSheetByName(name));
}

/** 適用開始月が対象月以前で、いちばん新しいもの。rows は新しい順。 */
function pickByMonth_(rows, ym) {
  return rows.find(function (r) { return r.effectiveMonth <= ym; }) || null;
}

/** 対象月の時間を集計するのに必要なシートを読む。 */
function loadPayrollSource_(year, month) {
  const ym = year + '-' + pad2_(month);
  const prev = previousYearMonth_(ym).split('-').map(Number);
  const staff = readSheetRows_(SHEETS.STAFF_MASTER).filter(function (s) { return s.staff_id; });
  const nameToId = staffIdsByName_(staff);
  const shift = readShiftSheet_(year, month, nameToId);
  const settings = pickByMonth_(readPayrollSettings_(), ym);
  const settingsError = settings
    ? payrollSettingsError_(settings)
    : '年間休日数などの「給与計算の決まり」が登録されていないため、金額を計算できません（設定）';
  return {
    year: year,
    month: month,
    ym: ym,
    lastDate: ym + '-' + pad2_(daysInMonth_(year, month)),
    today: todayYmd_(),
    staff: staff,
    // 月初の週は前月から続いているので、週 44 時間の判定に前月の勤怠とシフトも使う
    attendance: readSheetRows_(attendanceSheetName_(prev[0], prev[1])).concat(readSheetRows_(attendanceSheetName_(year, month))),
    shiftExists: shift.exists,
    shiftSkippedRows: shift.skippedRows,
    shifts: readShiftSheet_(prev[0], prev[1], nameToId).shifts.filter(function (s) { return s.staffId; }).concat(shift.shifts),
    applications: readSheetRows_(SHEETS.APPLICATIONS),
    leaves: readSheetRows_(SHEETS.PAID_LEAVE),
    settings: settingsError ? null : settings,
    settingsError: settingsError,
  };
}

/** 月初の週の日曜日から月末まで、1 日ずつの予定・実績・申請・有給（inMonth が false の日は前月）。 */
function buildWorkDays_(src, staff) {
  const byDate = function (rows, key) {
    const map = {};
    rows.forEach(function (r) {
      if (String(r.staff_id) !== String(staff.staff_id)) return;
      const date = formatDateOnly_(r[key]);
      (map[date] = map[date] || []).push(r);
    });
    return map;
  };
  const attendance = byDate(src.attendance, 'date');
  const applications = byDate(src.applications, 'date');
  const leaves = byDate(src.leaves, 'leave_date');
  const shifts = {};
  src.shifts.forEach(function (s) {
    if (String(s.staffId) === String(staff.staff_id)) shifts[s.date] = s;
  });
  const hired = toYmdString_(staff.hire_date);
  const retired = toYmdString_(staff.retire_date);

  const days = [];
  for (let n = 1 - new Date(src.year, src.month - 1, 1).getDay(); n <= daysInMonth_(src.year, src.month); n++) {
    const d = new Date(src.year, src.month - 1, n);
    const date = Utilities.formatDate(d, scriptTimeZone_(), 'yyyy-MM-dd');
    const rows = attendance[date] || [];
    const shift = shifts[date] || null;
    const readable = !!shift && !shift.isTentative && !shift.parseError;
    const elapsed = readable && !shift.isOff ? minutesBetween_(shift.startTime, shift.endTime) : 0;
    const leaveStatuses = (leaves[date] || []).map(function (r) { return r.status; });
    days.push(Object.assign(attendanceFacts_(rows[0]), {
      date: date,
      weekday: d.getDay(),
      inMonth: n >= 1,
      past: date < src.today,
      employed: !(hired && date < hired) && !(retired && date > retired),
      duplicated: rows.length > 1,
      remarks: attendanceEntryFromRow_(rows[0]).remarks.trim(),
      shift: shift,
      shiftExists: src.shiftExists,
      shiftReadable: readable,
      // 予定の休憩は、打刻のときと同じ法定の休憩とみなす
      planned: elapsed > 0
        ? { start: shift.startTime, end: shift.endTime, minutes: elapsed - computeLegalBreakMinutes_(elapsed) }
        : null,
      applications: applications[date] || [],
      paidLeave: leaveStatuses.indexOf('approved') !== -1,
      paidLeavePending: leaveStatuses.indexOf('pending') !== -1,
    }));
  }
  return days;
}

// ============================================================
// 残業・法定休日労働の判定
// ============================================================

/**
 * 1 日ごとの時間外労働（overtime）・法定休日労働（legalHoliday）・所定労働時間（contract）を決める。
 *  - 法定休日: 曜日を決めていない前提で、日曜〜土曜の 7 日すべて働いた週の土曜（最後の日）だけを扱う
 *    （就業規則で法定休日の曜日を決めている場合には対応していない）
 *  - 時間外（通常）: 1 日 8 時間を超えた分 + 週 44 時間を超えた分
 *  - 時間外（1 か月単位の変形労働時間制）: シフトで決めた時間（8 時間・週 44 時間より長い日・週はその時間）を
 *    超えた分 + 月の総枠（44 時間 × 日数 ÷ 7）を超えた分
 *  - 所定: シフトの時間。有給の日は 1 日の所定労働時間。法律の上限（8 時間・週 44 時間、変形なら月の総枠）を
 *    超えるシフトは、上限までを所定とみなす（超えた分は基本給に含まれず、残業になる）
 * days は buildWorkDays_ の結果（日曜始まり）。
 */
function classifyWorkDays_(days, dailyMinutes, variableHours) {
  let workedInWeek = 0;
  days.forEach(function (d) {
    if (d.weekday === 0) workedInWeek = 0;
    if (d.workMinutes > 0) workedInWeek++;
    d.legalHoliday = d.weekday === 6 && workedInWeek === 7;
    const limit = variableHours && d.planned ? Math.max(DAILY_LIMIT_MINUTES, d.planned.minutes) : DAILY_LIMIT_MINUTES;
    d.overtime = d.legalHoliday ? 0 : Math.max(0, d.workMinutes - limit);
  });

  // 上限を超えて積み上がった分を、超えた日の時間外に足す
  const addExcess = function (group, limit) {
    let total = 0;
    group.forEach(function (d) {
      if (d.legalHoliday) return;
      const before = total;
      total += d.workMinutes - d.overtime;
      d.overtime += Math.max(0, total - limit) - Math.max(0, before - limit);
    });
  };
  const weekly = WEEKLY_HOURS * 60;
  const weeks = [];
  days.forEach(function (d) {
    // 変形労働時間制は暦月ごとに区切るので、月初の週に前月の日を含めない
    if (variableHours && !d.inMonth) return;
    if (!weeks.length || d.weekday === 0) weeks.push([]);
    weeks[weeks.length - 1].push(d);
  });
  weeks.forEach(function (week) {
    const planned = week.reduce(function (sum, d) { return sum + (d.planned ? d.planned.minutes : 0); }, 0);
    addExcess(week, variableHours ? Math.max(Math.floor(weekly * week.length / 7), planned) : weekly);
  });
  const month = days.filter(function (d) { return d.inMonth; });
  const monthly = Math.floor(weekly * month.length / 7);
  if (variableHours) addExcess(month, monthly);

  days.forEach(function (d) {
    if (!d.employed || d.legalHoliday) d.contract = 0;
    else if (d.paidLeave) d.contract = dailyMinutes;
    else if (d.planned) d.contract = variableHours ? d.planned.minutes : Math.min(d.planned.minutes, DAILY_LIMIT_MINUTES);
    // シフトが分からない日は、残業でない時間をすべて所定とみなす
    else d.contract = d.shiftReadable ? 0 : d.workMinutes - d.overtime;
  });
  (variableHours ? [month] : weeks).forEach(function (group) {
    let rest = variableHours ? monthly : weekly;
    group.forEach(function (d) {
      d.contract = Math.min(d.contract, rest);
      rest -= d.contract;
    });
  });
}

// ============================================================
// 予定と実績を比べる
// ============================================================

/**
 * 1 日分の判定。給与計算と出勤簿の備考の両方で使う（classifyWorkDays_ を通した後に呼ぶ）。
 *   planned    所定労働時間
 *   extra      所定を超えたが、時間外（割増）にはならない分。割増なしの時給を払う
 *   inPlan     時間外のうち、所定の時間の中の分（ほかの日の出勤で週 44 時間を超えた場合など）。
 *              通常の賃金は基本給に含まれているので、割増の部分だけを払う
 *   absence    給与から引く欠勤の分
 *   lateEarly  給与から引く遅刻・早退の分。承認済みの個人都合だけで、働かなかった時間を超えない
 *   notes      出勤簿の備考に出す文
 *   issues     確認が必要なこと
 */
function judgeWorkDay_(d, dailyMinutes) {
  const r = { planned: d.contract, extra: 0, inPlan: 0, absence: 0, lateEarly: 0, notes: [], issues: [] };
  const issue = function (level, text, detail) { r.issues.push({ level: level, text: text, detail: detail || '' }); };
  const approved = function (type) {
    return d.applications.find(function (a) { return a.type === type && a.status === 'approved'; });
  };
  const worked = d.workMinutes > 0;

  if (!d.employed) {
    if (worked) issue('error', '入社日より前、または退職日より後に出勤の記録があります');
    return r;
  }
  if (d.duplicated) issue('error', '同じ日の勤怠が 2 行以上あります');
  if (d.timeError) issue('error', d.timeError);
  if (d.past && !d.clockIn !== !d.clockOut) issue('error', '出勤か退勤の時刻が入っていません');
  if (d.paidLeavePending || d.applications.some(function (a) { return a.status === 'pending'; })) {
    issue('error', '承認待ちの申請があります');
  }
  if (d.paidLeave) {
    r.notes.push('有給');
    if (worked) issue('error', '有給の日に出勤の記録があります');
    if (d.shiftExists && !d.planned && !(d.shift && d.shift.isPaidLeave)) {
      issue('warning', '有給の日が、シフト表では有給にも出勤の日にもなっていません（もともと休みの日には、有給は使えません）',
        d.shift ? d.shift.rawCell : '記入なし');
    }
    return r;
  }
  if (d.shift && d.shift.isPaidLeave) issue('error', 'シフト表は有給ですが、有給が登録されていません');

  if (!worked) {
    if (approved('absence')) {
      r.absence = d.shiftReadable ? r.planned : dailyMinutes;
      r.notes.push('欠勤');
    } else if (d.planned && d.past && !d.clockIn && !d.clockOut) {
      issue('error', 'シフトでは出勤の日ですが、出勤の記録も申請もありません');
    } else if (d.shift && !d.shiftReadable && d.past) {
      issue('warning', 'シフト表が仮のままか、書き方を読み取れません（欠勤かどうかを確認できません）');
    }
    return r;
  }

  if (approved('absence')) issue('error', '欠勤が承認された日に、出勤の記録があります');
  const different = d.applications.find(function (a) {
    if (a.status !== 'approved') return false;
    const start = formatTimeOnly_(a.actual_start);
    const end = formatTimeOnly_(a.actual_end);
    return (start && start !== d.clockIn) || (end && end !== d.clockOut);
  });
  if (different) {
    issue('warning', '承認した申請の時刻と、勤怠の時刻が違います',
      '申請 ' + formatTimeOnly_(different.actual_start) + '〜' + formatTimeOnly_(different.actual_end)
        + '・勤怠 ' + d.clockIn + '〜' + d.clockOut);
  }
  if (d.clockIn && d.sheetBreak !== '' && d.sheetBreak !== d.breakMinutes) {
    issue('warning', '勤怠シートの休憩が、自動の休憩と違います（自動のほうで計算しています。実際の休憩が違うときは、出勤簿の画面で直してください）',
      'シート ' + (isNaN(d.sheetBreak) ? '読み取れない値' : d.sheetBreak + '分') + '・自動 ' + d.breakMinutes + '分');
  }
  const legalBreak = d.workMinutes > 8 * 60 ? 60 : (d.workMinutes > 6 * 60 ? 45 : 0);
  if (d.clockIn && d.breakMinutes < legalBreak) {
    issue('warning', '休憩が法律の時間（6 時間を超えたら 45 分、8 時間を超えたら 60 分）より短い日があります', d.breakMinutes + '分');
  }

  if (d.legalHoliday) r.notes.push('法定休日労働');
  if (approved('shift_change')) r.notes.push('時刻変更');
  if (d.shiftReadable && d.shift.isOff) r.notes.push('シフト外勤務');
  const beyond = Math.max(0, d.workMinutes - r.planned);
  if (!d.legalHoliday) {
    r.extra = Math.max(0, beyond - d.overtime);
    r.inPlan = Math.max(0, d.overtime - beyond);
  }
  const overShift = d.planned ? d.workMinutes - d.planned.minutes : beyond;
  if (overShift > 0 && !approved('overtime') && !approved('extra_work') && !approved('shift_change')) {
    issue('warning', '残業・シフト外勤務の申請が承認されていません（働いた時間なので、手当は計算に入れています）', overShift + '分');
  }

  if (d.planned && d.clockIn && d.clockOut) {
    const late = parseHHMMToMinutes_(d.clockIn) - parseHHMMToMinutes_(d.planned.start);
    const early = minutesBetween_(d.planned.start, d.planned.end) - late - minutesBetween_(d.clockIn, d.clockOut);
    const minutes = { personal: 0, company: 0 };
    [['late_arrival', '遅刻', late], ['early_leave', '早退', early]].forEach(function (x) {
      const application = approved(x[0]);
      if (x[2] <= 0 || !application) return;
      r.notes.push(x[1] + x[2] + '分（' + (localizeEnumValue_(application.reason_type) || '理由区分なし') + '）');
      if (minutes[application.reason_type] !== undefined) minutes[application.reason_type] += x[2];
    });
    const shortage = Math.max(0, r.planned - d.workMinutes);
    r.lateEarly = Math.min(minutes.personal, Math.max(0, shortage - minutes.company));
    if (r.lateEarly > 0) r.notes.push('控除' + r.lateEarly + '分');
    const unexplained = shortage - minutes.company - r.lateEarly;
    if (unexplained > LATE_EARLY_GRACE_MINUTES) {
      issue('warning', '予定より短い勤務があります（個人都合の遅刻・早退として承認されていないため、控除していません）', unexplained + '分');
    }
  }
  return r;
}

/** 日ごとの確認事項を、同じ内容ごとにまとめて日付を並べる。 */
function groupDayIssues_(days, judged) {
  const groups = [];
  judged.forEach(function (j, i) {
    j.issues.forEach(function (x) {
      let group = groups.find(function (g) { return g.text === x.text; });
      if (!group) groups.push(group = { level: x.level, text: x.text, dates: [] });
      group.dates.push(shortDate_(days[i].date) + (x.detail ? '（' + x.detail + '）' : ''));
    });
  });
  return groups.map(function (g) { return { level: g.level, message: g.text + ': ' + g.dates.join('、') }; });
}

/** '2026-11-04' → '11/4' */
function shortDate_(ymd) {
  const p = ymd.split('-').map(Number);
  return p[1] + '/' + p[2];
}

// ============================================================
// 金額の計算
// ============================================================

/**
 * 1 か月分の金額を計算する。
 *   time      時間の集計（分）
 *   person    { monthlySalary, transportation, standardMonthly, socialInsured, nursing, employmentInsured, employedDays }
 *   settings  給与計算の決まり。rates: 保険料率。input: 税額・歩合
 *   monthDays その月の日数
 */
function calculatePay_(time, person, settings, rates, input, monthDays) {
  // 1 時間あたりの賃金 = 月給 ÷ 1 か月平均所定労働時間（= 年間の所定労働時間 ÷ 12）
  const yearMinutes = (365 - settings.annualHolidays) * settings.dailyMinutes;
  const wage = function (weightedMinutes, round) {
    return round(person.monthlySalary * 12 * weightedMinutes, yearMinutes * 100);
  };
  let baseSalary = person.monthlySalary;
  if (person.employedDays < monthDays) {
    baseSalary = settings.prorationMethod === 'calendar'
      ? roundPay_(person.monthlySalary * person.employedDays, monthDays)
      : Math.min(person.monthlySalary, wage(time.plannedMinutes * 100, roundPay_));
  }
  const pay = {
    baseSalary: baseSalary,
    // 125%。所定の時間の中の分は割増の 25% だけ。月 60 時間を超えた分は、さらに 25%
    overtimePay: wage(
      (time.overtimeMinutes - time.overtimeInPlanMinutes) * 125 + time.overtimeInPlanMinutes * 25 + time.overtime60Minutes * 25,
      roundPay_),
    extraPay: wage(time.extraMinutes * 100, roundPay_),
    nightPay: wage(time.nightMinutes * 25, roundPay_),
    holidayPay: wage(time.legalHolidayMinutes * 135, roundPay_),
    incentive: input.incentive,
    // 歩合の割増 = 歩合 ÷ その月の総労働時間 × 割増の時間 × 割増率（割増の部分だけ）
    incentivePremium: time.workMinutes > 0
      ? roundPay_(
        input.incentive * (time.overtimeMinutes * 25 + time.overtime60Minutes * 25 + time.legalHolidayMinutes * 35 + time.nightMinutes * 25),
        time.workMinutes * 100)
      : 0,
    transportation: person.transportation,
  };
  pay.absenceDeduction = Math.min(baseSalary, wage(time.absenceMinutes * 100, floorYen_));
  pay.lateEarlyDeduction = Math.min(baseSalary - pay.absenceDeduction, wage(time.lateEarlyMinutes * 100, floorYen_));
  pay.grossPay = pay.baseSalary + pay.overtimePay + pay.extraPay + pay.nightPay + pay.holidayPay
    + pay.incentive + pay.incentivePremium + pay.transportation - pay.absenceDeduction - pay.lateEarlyDeduction;

  // 健康保険・支援金・介護保険は、率を合計して掛けた額が天引きの総額（1 円未満の処理は 1 回）。内訳は差で出す
  const standard = person.socialInsured ? person.standardMonthly : 0;
  const healthAndSupport = premiumOf_(standard, [rates.health, rates.childSupport]);
  pay.healthInsurance = premiumOf_(standard, [rates.health]);
  pay.childSupport = healthAndSupport - pay.healthInsurance;
  pay.nursingInsurance = person.nursing
    ? premiumOf_(standard, [rates.health, rates.childSupport, rates.nursing]) - healthAndSupport
    : 0;
  pay.pension = person.socialInsured
    ? premiumOf_(Math.min(Math.max(standard, PENSION_STANDARD_MIN), PENSION_STANDARD_MAX), [rates.pension])
    : 0;
  pay.employmentInsurance = person.employmentInsured ? premiumOf_(pay.grossPay, [rates.employment]) : 0;
  const insurance = pay.healthInsurance + pay.childSupport + pay.nursingInsurance + pay.pension + pay.employmentInsurance;

  pay.incomeTax = input.incomeTax;
  pay.residentTax = input.residentTax;
  pay.yearEndAdjustment = input.yearEndAdjustment;
  pay.totalDeduction = insurance + pay.incomeTax + pay.residentTax + pay.yearEndAdjustment;
  pay.netPay = pay.grossPay - pay.totalDeduction;
  // 源泉徴収税額表で所得税を調べるときに使う「社会保険料等控除後の給与等の金額」
  pay.taxableAmount = Math.max(0, pay.grossPay - Math.min(pay.transportation, NON_TAXABLE_COMMUTE_MAX) - insurance);
  pay.standardMonthly = standard;
  pay.hourlyRate = Math.round(person.monthlySalary * 12 * 60 * 100 / yearMinutes) / 100;
  return pay;
}

/** 誕生日の前日（法律上その年齢になる日）が属する月 'YYYY-MM'。 */
function monthReachingAge_(birthDate, age) {
  const p = birthDate.split('-').map(Number);
  return Utilities.formatDate(new Date(p[0] + age, p[1] - 1, p[2] - 1), scriptTimeZone_(), 'yyyy-MM');
}

/**
 * 対象月の月給・交通費・標準報酬月額。あとから変えた分は「給与条件の履歴」に残る古い額を使う。
 * 履歴を残したときにまだ未登録だった項目は、その後に登録した額を使う。
 */
function payTermsFor_(history, staff, ym) {
  const terms = history
    .filter(function (h) { return String(h.staff_id) === String(staff.staff_id) && formatYearMonthValue_(h.until_month) >= ym; })
    .sort(function (a, b) { return formatYearMonthValue_(a.until_month) < formatYearMonthValue_(b.until_month) ? -1 : 1; })
    .concat([staff]);
  const withSalary = terms.find(function (t) { return safeNumber_(t.monthly_salary, 0) > 0; }) || staff;
  const withStandard = terms.find(function (t) { return !!t.standard_monthly; });
  return {
    monthlySalary: safeNumber_(withSalary.monthly_salary, 0),
    transportation: safeNumber_(withSalary.transportation, 0),
    standardMonthly: withStandard ? withStandard.standard_monthly : '',
  };
}

/**
 * 1 人・1 か月分の税額と歩合。シートに直接書くこともあるので、読めない金額は 0 円とせず problems で知らせる。
 * values は画面に返す形（保存するときに、画面を開いた後に変わっていないかを比べるのにも使う）。
 */
function payrollInputsOf_(src, staffId) {
  const isMine = function (r) { return String(r.staff_id) === String(staffId); };
  const problems = [];
  const taxes = src.taxes.filter(isMine);
  const tax = taxes[0] || {};
  const taxEntered = isWholeYen_(tax.income_tax) && isWholeYen_(tax.resident_tax)
    && (!tax.year_end_adjustment || isWholeYen_(tax.year_end_adjustment));
  if (!taxEntered) problems.push('所得税・住民税が入力されていません');
  if (taxes.length > 1) problems.push(taxSheetName_(src.year, src.month) + ' に、同じ人の行が 2 行以上あります。税額を入力し直してください');
  const incentives = src.incentives.filter(isMine).map(function (r) {
    if (!isWholeYen_(r.amount)) problems.push('歩合の金額が、円単位の数字ではありません: ' + r.item_name);
    return { name: String(r.item_name || '歩合'), amount: safeNumber_(r.amount, 0) };
  });
  return {
    problems: problems,
    // 税額を調べたときの「社会保険料を引いた後の額」
    taxedAmount: tax.taxable_amount,
    values: {
      entered: taxEntered,
      incentives: incentives,
      incomeTax: safeNumber_(tax.income_tax, 0),
      residentTax: safeNumber_(tax.resident_tax, 0),
      yearEndAdjustment: safeNumber_(tax.year_end_adjustment, 0),
      incentive: incentives.reduce(function (sum, x) { return sum + x.amount; }, 0),
    },
  };
}

/** 1 人・1 か月分の給与。金額を出せないときは、slip に時間の集計だけが入る。 */
function calculatePayroll_(src, staff) {
  const issues = [];
  const error = function (message) { issues.push({ level: 'error', message: message }); };
  const warning = function (message) { issues.push({ level: 'warning', message: message }); };
  const sumOf = function (list, value) { return list.reduce(function (sum, x) { return sum + value(x); }, 0); };
  const countOf = function (list, test) { return list.filter(test).length; };

  // --- 時間の集計 ---
  const settings = src.settings;
  const variableHours = !!settings && settings.variableHours;
  const dailyMinutes = settings ? settings.dailyMinutes : DAILY_LIMIT_MINUTES;
  const allDays = buildWorkDays_(src, staff);
  classifyWorkDays_(allDays, dailyMinutes, variableHours);
  const days = allDays.filter(function (d) { return d.inMonth; });
  const judged = days.map(function (d) { return judgeWorkDay_(d, dailyMinutes); });
  const time = {
    workDays: countOf(days, function (d) { return d.workMinutes > 0; }),
    paidLeaveDays: countOf(days, function (d) { return d.employed && d.paidLeave; }),
    absenceDays: countOf(judged, function (j) { return j.absence > 0; }),
    workMinutes: sumOf(days, function (d) { return d.workMinutes; }),
    overtimeMinutes: sumOf(days, function (d) { return d.overtime; }),
    nightMinutes: sumOf(days, function (d) { return d.nightMinutes; }),
    legalHolidayMinutes: sumOf(days, function (d) { return d.legalHoliday ? d.workMinutes : 0; }),
    overtimeInPlanMinutes: sumOf(judged, function (j) { return j.inPlan; }),
    extraMinutes: sumOf(judged, function (j) { return j.extra; }),
    lateEarlyMinutes: sumOf(judged, function (j) { return j.lateEarly; }),
    absenceMinutes: sumOf(judged, function (j) { return j.absence; }),
    plannedMinutes: sumOf(judged, function (j) { return j.planned; }),
  };
  time.overtime60Minutes = Math.max(0, time.overtimeMinutes - OVERTIME_60H_MINUTES);

  // --- 計算に必要な登録がそろっているか ---
  const terms = payTermsFor_(src.payHistory, staff, src.ym);
  const hired = toYmdString_(staff.hire_date);
  const birthDate = toYmdString_(staff.birth_date);
  const hasSalary = terms.monthlySalary > 0 && isWholeYen_(terms.monthlySalary);
  if (!hasSalary) error('月給が登録されていません（スタッフ管理）');
  if (staff.transportation && !isWholeYen_(staff.transportation)) error('交通費が、円単位の数字ではありません（スタッフ管理）');
  if (!hired) error('入社日が登録されていません（スタッフ管理）');
  if (staff.status !== 'active' && !toYmdString_(staff.retire_date)) error('退職日が登録されていません（スタッフ管理）');

  // 社会保険料は、月の末日に在籍していれば 1 か月分かかる
  const employedDays = countOf(days, function (d) { return d.employed; });
  const atMonthEnd = days[days.length - 1].employed;
  const enrolled = terms.standardMonthly !== NOT_ENROLLED;
  const socialInsured = enrolled && atMonthEnd;
  let standardMonthly = safeNumber_(terms.standardMonthly, 0);
  if (socialInsured) {
    if (STANDARD_MONTHLY_GRADES.indexOf(standardMonthly) === -1) {
      // 決まった額が分からないので、月給と交通費から見込んだ額で試算する
      const monthly = terms.monthlySalary + terms.transportation;
      standardMonthly = STANDARD_MONTHLY_GRADES.reduce(function (best, g) {
        return Math.abs(g - monthly) <= Math.abs(best - monthly) ? g : best;
      });
      error('標準報酬月額が登録されていません（スタッフ管理）'
        + (hasSalary ? '。仮に ' + formatYen_(standardMonthly) + ' 円として社会保険料を計算しています' : ''));
    }
    if (!birthDate) error('生年月日が登録されていないため、介護保険料がかかるか判定できません（スタッフ管理）');
    else if (src.ym >= monthReachingAge_(birthDate, 70)) error('70 歳以上の人の社会保険料は、自動計算に対応していません');
  } else if (enrolled && hired.slice(0, 7) === src.ym) {
    error('同じ月に入社・退職した人の社会保険料は、自動計算に対応していません');
  }

  // --- 勤怠・申請・税額が確認できているか ---
  const submission = getBestSubmissionRecord_(staff.staff_id, src.ym, src.submissions);
  if (!submission || submission.status === 'draft') warning('出勤簿が提出されていません');
  else if (submission.status !== 'approved') error('出勤簿がまだ承認されていません（申請の承認）');
  if (!time.workDays && !time.paidLeaveDays) error('出勤も有給も 1 日もありません');
  const noShift = days.filter(function (d) { return d.employed && d.workMinutes > 0 && !d.shiftReadable; });
  if (src.shiftExists && noShift.length) {
    warning('シフト表から予定を読み取れない日の出勤があります（遅刻・早退・シフト外勤務を確認できません）: '
      + noShift.map(function (d) { return shortDate_(d.date); }).join('、'));
  }
  const longShift = days.filter(function (d) { return d.planned && d.workMinutes > 0 && d.planned.minutes > DAILY_LIMIT_MINUTES; });
  if (!variableHours && longShift.length) {
    warning('1 日 8 時間を超えるシフトがあります。変形労働時間制が「なし」の設定なので、8 時間を超えた分を残業として計算しています: '
      + longShift.map(function (d) { return shortDate_(d.date); }).join('、'));
  }
  if (variableHours && time.plannedMinutes > Math.floor(WEEKLY_HOURS * 60 * days.length / 7)) {
    warning('シフトの合計が、変形労働時間制の上限（週 44 時間 × 日数 ÷ 7）を超えています');
  }
  if (time.nightMinutes) {
    warning('深夜（22 時〜翌 5 時）の勤務があります。休憩の時刻を記録していないため、深夜手当は休憩を引かずに計算しています');
  }
  if (time.absenceDays) warning('欠勤 ' + time.absenceDays + ' 日分を基本給から引いています。会社の都合で休ませた日なら、引けません');

  const entered = payrollInputsOf_(src, staff.staff_id);
  entered.problems.forEach(error);
  const input = entered.values;

  // --- 金額 ---
  const slip = Object.assign({ staffId: String(staff.staff_id), name: String(staff.name) }, time, {
    incentiveDetail: input.incentives.map(function (x) { return x.name + ' ' + formatYen_(x.amount) + '円'; }).join('、'),
  });
  if (settings && src.rates && hasSalary && employedDays > 0) {
    if (employedDays < days.length) {
      if (!settings.prorationMethod) error('月の途中の入社・退職ですが、日割りの方法が決まっていません（設定）');
      else if (settings.prorationMethod === 'hours' && !time.plannedMinutes) error('シフトがないため、基本給を日割りできません');
      else warning('月の途中の入社・退職のため、基本給を日割りしています（交通費は日割りしていません）');
    }
    Object.assign(slip, calculatePay_(time, {
      monthlySalary: terms.monthlySalary,
      transportation: terms.transportation,
      standardMonthly: standardMonthly,
      socialInsured: socialInsured,
      nursing: !!birthDate && src.ym >= monthReachingAge_(birthDate, 40) && src.ym < monthReachingAge_(birthDate, 65),
      employmentInsured: staff.employment_enrollment !== NOT_ENROLLED,
      employedDays: employedDays,
    }, settings, src.rates, input, days.length));
    if (slip.netPay < 0) error('差引支給額がマイナスです');
    if (typeof entered.taxedAmount === 'number' && entered.taxedAmount !== slip.taxableAmount) {
      warning('所得税を入力した後に、社会保険料を引いた後の額が ' + formatYen_(entered.taxedAmount) + ' 円から '
        + formatYen_(slip.taxableAmount) + ' 円に変わっています。所得税の額を確認してください');
    }
  }

  return {
    slip: slip,
    issues: issues.concat(groupDayIssues_(days, judged)),
    inputs: input,
    // 計算に影響した日（残業・控除・有給など）
    days: days.map(function (d, i) {
      const notes = judged[i].notes.slice();
      if (d.overtime > 0) notes.push('残業' + d.overtime + '分');
      if (judged[i].extra > 0) notes.push('所定外' + judged[i].extra + '分');
      return { date: d.date, note: notes.join('・') };
    }).filter(function (x) { return x.note; }),
  };
}

// ============================================================
// シートの読み書き
// ============================================================

/** シートの 1 行目に無い列を右端に足して、見出しの配列を返す。 */
function ensureColumns_(sheet, keys) {
  const headers = getHeaderRow_(sheet);
  const missing = keys.filter(function (k) { return findHeaderIndex_(headers, k) === -1; });
  if (!missing.length) return headers;
  const labels = localizeHeaders_(missing);
  const lack = headers.length + labels.length - sheet.getMaxColumns();
  if (lack > 0) sheet.insertColumnsAfter(sheet.getMaxColumns(), lack);
  sheet.getRange(1, headers.length + 1, 1, labels.length).setValues([labels]);
  return headers.concat(labels);
}

/** シートを開く。なければ見出しつきで作り、足りない列があれば足す。 */
function openTable_(name, keys) {
  const ss = getSpreadsheet();
  const sheet = ss.getSheetByName(name) || ss.insertSheet(name);
  return { sheet: sheet, headers: ensureColumns_(sheet, keys) };
}

/** { 英語キー: 値 } を、見出しの順に並べた 1 行の配列にする。 */
function toTableRow_(table, values) {
  return setRowValuesByColumnNames_(table.sheet, 0, table.headers, table.headers.map(function () { return ''; }), values);
}

/** 条件に合う行があれば上書き、なければ追加する。 */
function saveTableRow_(table, matches, values) {
  const rows = table.sheet.getDataRange().getValues();
  const index = rows.findIndex(function (row, i) { return i > 0 && matches(rowToObject_(table.headers, row)); });
  if (index > 0) setRowValuesByColumnNames_(table.sheet, index + 1, table.headers, rows[index], values);
  else table.sheet.appendRow(toTableRow_(table, values));
}

/** 条件に合う行をすべて消す。 */
function deleteTableRows_(table, matches) {
  const rows = table.sheet.getDataRange().getValues();
  for (let i = rows.length - 1; i > 0; i--) {
    if (matches(rowToObject_(table.headers, rows[i]))) table.sheet.deleteRow(i + 1);
  }
}

function newestFirst_(rows) {
  return rows.sort(function (a, b) { return a.effectiveMonth < b.effectiveMonth ? 1 : -1; });
}

/** 「給与設定」シート（新しい順）。 */
function readPayrollSettings_() {
  return newestFirst_(readSheetRows_(SHEETS.PAYROLL_SETTINGS).map(function (r) {
    return {
      effectiveMonth: formatYearMonthValue_(r.effective_month),
      annualHolidays: safeNumber_(r.annual_holidays, 0),
      dailyMinutes: safeNumber_(r.daily_work_minutes, 0),
      variableHours: { 'あり': true, 'なし': false }[r.variable_hours],
      prorationMethod: { '暦日数': 'calendar', '所定労働時間': 'hours' }[r.proration_method] || '',
    };
  }).filter(function (r) { return r.effectiveMonth; }));
}

/** 「給与計算の決まり」の誤り。なければ ''。 */
function payrollSettingsError_(s) {
  const holidays = s.annualHolidays;
  const minutes = s.dailyMinutes;
  if (holidays % 1 !== 0 || holidays < 52 || holidays > 200) return '年間休日数は、52〜200 日で入力してください';
  if (minutes % 1 !== 0 || minutes < 60 || minutes > 600) return '1 日の所定労働時間は、1〜10 時間で入力してください';
  if (typeof s.variableHours !== 'boolean') return '変形労働時間制の「あり」「なし」を選んでください';
  if (!s.variableHours && minutes > DAILY_LIMIT_MINUTES) return '1 日 8 時間を超える所定労働時間は、変形労働時間制のときだけ設定できます';
  // 年間の所定労働時間の上限 = 週 44 時間 × 365 日 ÷ 7 日
  if ((365 - holidays) * minutes > WEEKLY_HOURS * 60 * 365 / 7) {
    return '所定労働時間が、法律の上限（平均して週 44 時間）を超えます。年間休日数と 1 日の時間を確認してください';
  }
  return '';
}

/** 保険料率（新しい順）。同じ月の行がシートにあれば、OFFICIAL_INSURANCE_RATES より優先する。 */
function readInsuranceRates_() {
  const saved = readSheetRows_(SHEETS.INSURANCE_RATES).map(function (r) {
    return {
      effectiveMonth: formatYearMonthValue_(r.effective_date),
      health: safeNumber_(r.health_insurance_rate, 0),
      childSupport: safeNumber_(r.child_support_rate, 0),
      nursing: safeNumber_(r.nursing_insurance_rate, 0),
      pension: safeNumber_(r.pension_rate, 0),
      employment: safeNumber_(r.employment_insurance_rate, 0),
    };
  }).filter(function (r) { return r.effectiveMonth; });
  const months = saved.map(function (r) { return r.effectiveMonth; });
  return newestFirst_(saved.concat(OFFICIAL_INSURANCE_RATES.filter(function (r) {
    return months.indexOf(r.effectiveMonth) === -1;
  })));
}

/**
 * 対象月の保険料率。料率は毎年 3 月分（健康保険・介護保険）と 4 月分（雇用保険・支援金）で変わるので、
 * 直近の改定月以降に登録された率がなければ null を返す（古い率のまま計算しないため）。
 */
function insuranceRatesFor_(ym) {
  const year = Number(ym.slice(0, 4));
  const month = Number(ym.slice(5));
  const revised = month >= 4 ? year + '-04' : (month === 3 ? year + '-03' : (year - 1) + '-04');
  const rates = pickByMonth_(readInsuranceRates_(), ym);
  return rates && rates.effectiveMonth >= revised ? rates : null;
}

/** 保険料率の誤り。なければ ''。会社負担分も合わせた率（約 2 倍）の入力や、打ち間違いを防ぐ。 */
function insuranceRatesError_(rates) {
  const limits = [
    ['health', '健康保険', 4, 6], ['childSupport', '子ども・子育て支援金', 0, 0.5], ['nursing', '介護保険', 0.5, 1.5],
    ['pension', '厚生年金', 9, 9.5], ['employment', '雇用保険', 0.2, 0.8],
  ];
  const wrong = limits.find(function (x) {
    const rate = rates[x[0]];
    return typeof rate !== 'number' || !(rate >= x[2] && rate <= x[3]) || Math.abs(rate * 1000 - Math.round(rate * 1000)) > 1e-6;
  });
  return wrong ? wrong[1] + 'は、本人負担分の率を ' + wrong[2] + '〜' + wrong[3] + ' %（小数第 3 位まで）で入力してください' : '';
}

/** 給与計算に使うもの（時間の集計に必要なもの + 月給の履歴・料率・税額・歩合・確定済みの給与）。 */
function loadPayrollMonth_(body) {
  const year = Number(body.year);
  const month = Number(body.month);
  if (!(year >= 2020 && year <= 2100 && month >= 1 && month <= 12)) throw new Error('年月が不正です');
  const src = loadPayrollSource_(year, month);
  const rates = insuranceRatesFor_(src.ym);
  const ratesError = rates
    ? insuranceRatesError_(rates)
    : 'この月の保険料率が登録されていないため、金額を計算できません（設定）';
  return Object.assign(src, {
    payHistory: readSheetRows_(SHEETS.PAY_HISTORY),
    submissions: readSheetRows_(SHEETS.SUBMISSIONS),
    rates: ratesError ? null : rates,
    ratesError: ratesError,
    taxes: readSheetRows_(taxSheetName_(year, month)),
    incentives: readSheetRows_(incentiveSheetName_(year, month)),
    finalized: finalizedRows_(year, month),
  });
}

/** 確定済みの行。なければ undefined。 */
function finalizedRowOf_(src, staffId) {
  return src.finalized.find(function (r) { return String(r.staff_id) === String(staffId); });
}

/** その人・その月の給与が確定済みか。 */
function isPayrollFinalized_(staffId, year, month) {
  return !!finalizedRowOf_({ finalized: finalizedRows_(year, month) }, staffId);
}

function finalizedRows_(year, month) {
  return readSheetRows_(salarySheetName_(year, month)).filter(function (r) { return r.status === 'finalized'; });
}

/** その月の給与計算の対象者: 在籍していた人（退職日が未登録の退職者は、勤怠がある月だけ）と、確定済みの人。 */
function payrollStaff_(src) {
  return src.staff.filter(function (s) {
    if (finalizedRowOf_(src, s.staff_id)) return true;
    const hired = toYmdString_(s.hire_date);
    const retired = toYmdString_(s.retire_date);
    if (hired > src.lastDate) return false;
    if (retired) return retired >= src.ym + '-01';
    return s.status === 'active' || src.attendance.some(function (a) {
      return String(a.staff_id) === String(s.staff_id) && formatDateOnly_(a.date).slice(0, 7) === src.ym;
    });
  });
}

/** 全員に関わる確認事項。 */
function payrollMonthIssues_(src) {
  const issues = [];
  if (src.lastDate >= src.today) issues.push({ level: 'error', message: 'この月はまだ終わっていません。今日までの勤怠での試算です' });
  if (src.settingsError) issues.push({ level: 'error', message: '給与計算の決まり: ' + src.settingsError });
  if (src.ratesError) issues.push({ level: 'error', message: '保険料率: ' + src.ratesError });
  // 歩合はシートに直接入力することもある。だれの分か分からない行を、黙って無視しない
  const strangers = src.incentives.filter(function (r) {
    return !src.staff.some(function (s) { return String(s.staff_id) === String(r.staff_id); });
  });
  if (strangers.length) {
    issues.push({
      level: 'error',
      message: incentiveSheetName_(src.year, src.month) + ' に、スタッフIDが一致しない行があります（IDを直すか、行を消してください）: '
        + strangers.map(function (r) { return r.name || r.staff_id || r.item_name; }).join('、'),
    });
  }
  if (!src.shiftExists) {
    issues.push({ level: 'warning', message: shiftSheetName(src.year, src.month) + ' がないため、欠勤・遅刻・早退・シフト外勤務を確認できません' });
  }
  if (src.shiftSkippedRows) {
    issues.push({
      level: 'warning',
      message: shiftSheetName(src.year, src.month) + ' に、別の月の日付が ' + src.shiftSkippedRows + ' 行あります（使っていません）。A 列の日付を直してください',
    });
  }
  const unknown = src.shifts.filter(function (s) { return !s.staffId; }).map(function (s) { return s.staffName; });
  if (unknown.length) {
    const names = unknown.filter(function (n, i) { return unknown.indexOf(n) === i; });
    issues.push({ level: 'warning', message: 'シフト表の名前が、スタッフの氏名と一致しません: ' + names.join('、') });
  }
  return issues;
}

/** 円単位の数字か（文字や小数ではないか）。 */
function isWholeYen_(value) {
  return typeof value === 'number' && value % 1 === 0;
}

function isError_(issue) {
  return issue.level === 'error';
}

function camelKey_(key) {
  return key.replace(/_([a-z0-9])/g, function (_, c) { return c.toUpperCase(); });
}

/** 給与シートの 1 行 → 画面に渡す明細。 */
function payslipFromRow_(row) {
  const slip = {};
  SALARY_HEADERS.forEach(function (key) {
    slip[camelKey_(key)] = key === 'pay_date' ? toYmdString_(row[key]) : row[key];
  });
  return slip;
}

// ============================================================
// API（管理者のログインは handleRequest で確認済み。session はログイン中の人）
// ============================================================

/** 給与計算の画面: その月の全員分。確定済みの人は、確定した内容を返す。何も保存しない。 */
function handleGetPayroll(body) {
  const src = loadPayrollMonth_(body);
  const items = payrollStaff_(src).map(function (staff) {
    const result = calculatePayroll_(src, staff);
    const row = finalizedRowOf_(src, staff.staff_id);
    if (!row) return Object.assign(result, { finalized: false });
    const slip = payslipFromRow_(row);
    const now = result.slip;
    const changed = SALARY_HEADERS.some(function (key) {
      return typeof row[key] === 'number' && row[key] !== now[camelKey_(key)];
    });
    return Object.assign(result, {
      finalized: true,
      slip: slip,
      issues: changed ? [{
        level: 'warning',
        message: '確定した後に、勤怠・月給・税額などが変わっています。今計算すると差引支給額は'
          + (now.netPay === undefined ? '計算できません' : ' ' + formatYen_(now.netPay) + ' 円です'),
      }] : [],
    });
  });
  return {
    success: true,
    data: {
      yearMonth: src.ym,
      payDate: Utilities.formatDate(new Date(src.year, src.month, PAYROLL_PAY_DAY), scriptTimeZone_(), 'yyyy-MM-dd'),
      issues: payrollMonthIssues_(src),
      items: items,
    },
  };
}

/**
 * 給与を確定する。body: { year, month, payDate, staff: [{ staffId, netPay }] }
 * サーバーで計算し直し、画面で見た差引支給額と違えば確定しない。1 人でも確定できなければ、だれも確定しない。
 */
function handleFinalizePayroll(body, session) {
  // 有給の承認などと同時に動かないよう、同じロックの中で行う
  return withDataLock_(function () {
    const src = loadPayrollMonth_(body);
    const targets = Array.isArray(body.staff) ? body.staff : [];
    const payDate = toYmdString_(body.payDate);
    if (!targets.length || !payDate) return { success: false, error: '確定する人と支払日を指定してください' };
    const monthError = payrollMonthIssues_(src).find(isError_);
    if (monthError) return { success: false, error: monthError.message };

    const slips = [];
    for (let i = 0; i < targets.length; i++) {
      const id = String(targets[i].staffId);
      const staff = payrollStaff_(src).find(function (s) { return String(s.staff_id) === id; });
      if (!staff) return { success: false, error: 'この月の給与計算の対象でない人が含まれています' };
      if (finalizedRowOf_(src, id)) return { success: false, error: staff.name + ' さんは、すでに確定しています' };
      const result = calculatePayroll_(src, staff);
      const found = result.issues.find(isError_);
      if (found) return { success: false, error: staff.name + ' さんを確定できません。' + found.message };
      if (result.slip.netPay !== Number(targets[i].netPay)) {
        return { success: false, error: staff.name + ' さんの計算結果が、画面を開いた後に変わりました。読み込み直して確認してください' };
      }
      slips.push(Object.assign(result.slip, {
        status: 'finalized',
        payDate: payDate,
        rateMonth: src.rates.effectiveMonth.replace('-', '年') + '月分から',
        finalizedAt: new Date().toISOString(),
        finalizedBy: session.name,
        remarks: '',
      }));
    }

    const table = openTable_(salarySheetName_(src.year, src.month), SALARY_HEADERS);
    const rows = slips.map(function (slip) {
      const values = {};
      SALARY_HEADERS.forEach(function (key) { values[key] = slip[camelKey_(key)]; });
      return toTableRow_(table, values);
    });
    appendRows_(table.sheet, rows);
    SpreadsheetApp.flush();
    return { success: true, data: { finalized: rows.length } };
  });
}

/** 確定を取り消す。確定した内容は「確定取消」として給与シートに残る。body: { year, month, staffId } */
function handleReopenPayroll(body, session) {
  return withDataLock_(function () {
    const sheet = getSpreadsheet().getSheetByName(salarySheetName_(Number(body.year), Number(body.month)));
    const rows = sheet ? sheet.getDataRange().getValues() : [];
    const index = rows.findIndex(function (row, i) {
      const r = i > 0 ? rowToObject_(rows[0], row) : {};
      return r.status === 'finalized' && String(r.staff_id) === String(body.staffId);
    });
    if (index === -1) return { success: false, error: '確定済みの給与が見つかりません' };
    setRowValuesByColumnNames_(sheet, index + 1, rows[0], rows[index], {
      status: 'reopened',
      remarks: Utilities.formatDate(new Date(), scriptTimeZone_(), 'yyyy/MM/dd HH:mm') + ' に ' + session.name + ' が確定を取り消し',
    });
    return { success: true };
  });
}

/** 入力された金額を整数で返す。不正なら例外（handleRequest がそのままエラーとして返す）。 */
function yenInput_(value, label, allowMinus) {
  const n = Number(value);
  if (value === '' || value === null || value === undefined || n % 1 !== 0 || (n < 0 && !allowMinus) || Math.abs(n) > 9999999) {
    throw new Error(label + 'は、1 円単位の数字で入力してください');
  }
  return n;
}

/**
 * その月の税額・年末調整か、歩合を保存する（送られたほうだけ。歩合は送られた内容に置き換える）。
 * 所得税は歩合を足した後の額で決まるので、画面では歩合 → 税額の順に入力する。
 * body: { year, month, staffId, before, incentives: [{ name, amount }] }
 *    または { year, month, staffId, before, incomeTax, residentTax, yearEndAdjustment, taxableAmount }
 *    before は画面を開いたときの内容（payroll/month の inputs）。ほかの画面で変わっていれば保存しない
 */
function handleSavePayrollInputs(body) {
  return withDataLock_(function () {
    const src = loadPayrollMonth_(body);
    const isMine = function (r) { return String(r.staff_id) === String(body.staffId); };
    const staff = src.staff.find(isMine);
    if (!staff) return { success: false, error: 'スタッフが見つかりません' };
    if (finalizedRowOf_(src, body.staffId)) {
      return { success: false, error: 'この月の給与は確定済みです。直すときは、先に確定を取り消してください' };
    }
    if (JSON.stringify(body.before) !== JSON.stringify(payrollInputsOf_(src, body.staffId).values)) {
      return { success: false, error: '税額か歩合が、画面を開いた後に変わりました。画面を開き直して、今の内容を確かめてください' };
    }
    const tax = body.incomeTax === undefined ? null : {
      staff_id: staff.staff_id,
      name: staff.name,
      income_tax: yenInput_(body.incomeTax, '所得税'),
      resident_tax: yenInput_(body.residentTax, '住民税'),
      year_end_adjustment: yenInput_(body.yearEndAdjustment, '年末調整の過不足', true),
      // 税額を調べたときの「社会保険料を引いた後の額」。後で変わったら、所得税の確認を促す
      taxable_amount: Number(body.taxableAmount) || '',
      updated_at: new Date().toISOString(),
    };
    const incentives = Array.isArray(body.incentives) && body.incentives.map(function (x) {
      const name = String(x.name || '').trim();
      if (!name) throw new Error('歩合の項目名を入力してください');
      return { staff_id: staff.staff_id, name: staff.name, item_name: name, amount: yenInput_(x.amount, name), remarks: '' };
    });

    // その人の行を入れ替える（シートに 2 行以上あっても、保存した内容だけが残る）
    const replaceRows = function (sheetName, headers, rows) {
      const table = openTable_(sheetName, headers);
      deleteTableRows_(table, isMine);
      rows.forEach(function (row) { table.sheet.appendRow(toTableRow_(table, row)); });
    };
    if (tax) replaceRows(taxSheetName_(src.year, src.month), TAX_HEADERS, [tax]);
    if (incentives && (incentives.length || src.incentives.some(isMine))) {
      replaceRows(incentiveSheetName_(src.year, src.month), INCENTIVE_HEADERS, incentives);
    }
    return { success: true };
  });
}

/** 設定画面: 給与計算の決まりと保険料率。 */
function handleGetPayrollSettings() {
  return { success: true, data: { settings: readPayrollSettings_(), rates: readInsuranceRates_() } };
}

/** 給与計算の決まりを保存する（同じ適用開始月があれば上書き）。 */
function handleSavePayrollSettings(body, session) {
  const effectiveMonth = formatYearMonthValue_(body.effectiveMonth);
  const holidays = Number(body.annualHolidays);
  const minutes = Number(body.dailyMinutes);
  if (!effectiveMonth) return { success: false, error: '適用開始月を選んでください' };
  const error = payrollSettingsError_({ annualHolidays: holidays, dailyMinutes: minutes, variableHours: body.variableHours });
  if (error) return { success: false, error: error };
  saveTableRow_(openTable_(SHEETS.PAYROLL_SETTINGS, PAYROLL_SETTING_HEADERS), function (r) {
    return formatYearMonthValue_(r.effective_month) === effectiveMonth;
  }, {
    effective_month: effectiveMonth,
    annual_holidays: holidays,
    daily_work_minutes: minutes,
    variable_hours: body.variableHours ? 'あり' : 'なし',
    proration_method: { calendar: '暦日数', hours: '所定労働時間' }[body.prorationMethod] || '',
    updated_at: new Date().toISOString(),
    updated_by: session.name,
  });
  return { success: true };
}

/** 保険料率を保存する（同じ適用開始月があれば上書き）。率はすべて本人負担分（%）。 */
function handleSaveInsuranceRates(body, session) {
  const effectiveMonth = formatYearMonthValue_(body.effectiveMonth);
  if (!effectiveMonth) return { success: false, error: '適用開始月を選んでください' };
  const error = insuranceRatesError_(body);
  if (error) return { success: false, error: error };
  saveTableRow_(openTable_(SHEETS.INSURANCE_RATES, INSURANCE_RATE_HEADERS), function (r) {
    return formatYearMonthValue_(r.effective_date) === effectiveMonth;
  }, {
    effective_date: effectiveMonth,
    health_insurance_rate: body.health,
    child_support_rate: body.childSupport,
    nursing_insurance_rate: body.nursing,
    pension_rate: body.pension,
    employment_insurance_rate: body.employment,
    updated_at: new Date().toISOString(),
    updated_by: session.name,
  });
  return { success: true };
}

/** 確定した給与明細。スタッフは自分の分だけ見られる。まだ確定していなければ slip は null。 */
function handleGetPayslip(body, session) {
  const staffId = session.admin ? String(body.staffId) : session.id;
  const row = finalizedRowOf_({ finalized: finalizedRows_(Number(body.year), Number(body.month)) }, staffId);
  return { success: true, data: { slip: row ? payslipFromRow_(row) : null } };
}

/**
 * 月給・交通費・標準報酬月額を fromMonth 分から変えるときに、それまでの額を「給与条件の履歴」に残す。
 * これより前の月を計算するときは、履歴の額が使われる。
 *   staff  変更前のスタッフマスターの行。next: 変更後の { monthlySalary, transportation, standardMonthly }
 */
function recordPayTermsChange_(staff, next, fromMonth, updatedBy) {
  const until = previousYearMonth_(fromMonth);
  const before = payTermsFor_(readSheetRows_(SHEETS.PAY_HISTORY), staff, until);
  const table = openTable_(SHEETS.PAY_HISTORY, PAY_HISTORY_HEADERS);
  // fromMonth 以降は新しい額になるので、その範囲の履歴は消す
  deleteTableRows_(table, function (r) {
    return String(r.staff_id) === String(staff.staff_id) && formatYearMonthValue_(r.until_month) >= until;
  });
  const same = before.monthlySalary === next.monthlySalary && before.transportation === next.transportation
    && before.standardMonthly === next.standardMonthly;
  if (same) return;
  table.sheet.appendRow(toTableRow_(table, {
    staff_id: staff.staff_id,
    name: staff.name,
    until_month: until,
    monthly_salary: before.monthlySalary,
    transportation: before.transportation,
    standard_monthly: before.standardMonthly,
    updated_at: new Date().toISOString(),
    updated_by: updatedBy,
  }));
}

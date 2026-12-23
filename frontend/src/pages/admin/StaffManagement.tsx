import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { CheckCircle2, Eye, EyeOff, KeyRound, Pencil, Plus, Trash2, type LucideIcon } from 'lucide-react';
import { adminApi, staffApi } from '../../api';
import { NOT_ENROLLED, type AdminInfo, type Staff, type StaffInfo } from '../../types';
import { useFetch } from '../../hooks/useFetch';
import { useSave } from '../../hooks/useSave';
import { FetchError, Field, Header, Loading, Modal, ModalButtons, MonthSelect, Notice, Segmented } from '../../components/common';
import { formatCurrency, parseYen, STANDARD_MONTHLY_GRADES } from '../../utils/calculations';
import { formatYearMonth } from '../../utils/yearMonth';

type Dialog =
  | { kind: 'staff'; staff?: StaffInfo } // staff がなければ新規登録
  | { kind: 'password'; staff: StaffInfo }
  | { kind: 'admin'; admin?: AdminInfo }; // admin がなければ追加

const STATUS_LABEL = { active: '在籍中', inactive: '退職' } as const;

const passwordProblem = (password: string) => (password.length < 8 ? 'パスワードは8文字以上で設定してください' : '');

export function StaffManagement() {
  const staff = useFetch(staffApi.getList);
  const admins = useFetch(adminApi.list);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [toast, setToast] = useState('');
  // 保存するたびに増やし、一覧の月給などを取り直す
  const [savedCount, setSavedCount] = useState(0);
  const { error: deleteError, save } = useSave();

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(''), 2800);
    return () => clearTimeout(timer);
  }, [toast]);

  const reload = () => {
    setSavedCount(n => n + 1);
    staff.reload();
    admins.reload();
  };
  const onDone = (text: string) => {
    setDialog(null);
    setToast(text);
    reload();
  };
  const dialogProps = {
    onClose: (hasFailed = false) => {
      setDialog(null);
      if (hasFailed) reload();
    },
    onDone,
  };

  const deleteAdmin = async (admin: AdminInfo) => {
    if (!confirm(`管理者「${admin.name}」を削除してもよろしいですか？`)) return;
    const res = await save(() => adminApi.delete(admin.adminId));
    if (res.success) onDone('管理者を削除しました');
    else reload(); // 削除はできていて、返事だけが届かなかったのかもしれないため、取り直す
  };

  // 在籍中の人を先に出す
  const staffList = [...(staff.data ?? [])].sort((a, b) => Number(a.status !== 'active') - Number(b.status !== 'active'));

  return (
    <div className="page">
      <Header
        title="スタッフ"
        actions={
          <button type="button" onClick={() => setDialog({ kind: 'staff' })} disabled={!staff.data} className="btn btn-plain min-w-11" aria-label="スタッフを追加">
            <Plus className="!h-[22px] !w-[22px] sm:!h-[18px] sm:!w-[18px]" strokeWidth={2.2} aria-hidden="true" />
            <span className="hidden sm:inline">スタッフを追加</span>
          </button>
        }
      />

      <main className="page-content">
        <section className="section">
          <h2 className="section-header">スタッフ一覧</h2>
          {staff.error && <FetchError error={staff.error} onRetry={staff.reload} />}
          {!staff.data && !staff.error && <ListLoading />}
          {staff.data && (
            <div className="list-group">
              {staffList.length === 0 && <p className="list-row t-body text-label-2">スタッフが登録されていません</p>}
              {staffList.map(s => (
                <StaffRow
                  key={`${s.staffId}-${savedCount}`}
                  staff={s}
                  onEdit={() => setDialog({ kind: 'staff', staff: s })}
                  onResetPassword={() => setDialog({ kind: 'password', staff: s })}
                />
              ))}
            </div>
          )}
        </section>

        <section className="section">
          <h2 className="section-header">管理者アカウント</h2>
          {deleteError && <Notice type="error" className="mb-3">{deleteError}</Notice>}
          {admins.error && <FetchError error={admins.error} onRetry={admins.reload} />}
          {!admins.data && !admins.error && <ListLoading />}
          {admins.data && (
            <div className="list-group">
              {admins.data.map(admin => (
                <div key={admin.adminId} className="list-row">
                  <div className="list-row-title">
                    <p className="t-body truncate">{admin.name}</p>
                    <p className="t-footnote text-label-2 truncate">{admin.email}</p>
                  </div>
                  <div className="-mr-3 flex flex-shrink-0 items-center">
                    <IconButton Icon={Pencil} label={`管理者「${admin.name}」を編集`} onClick={() => setDialog({ kind: 'admin', admin })} />
                    <IconButton Icon={Trash2} label={`管理者「${admin.name}」を削除`} onClick={() => deleteAdmin(admin)} danger />
                  </div>
                </div>
              ))}
              <button type="button" onClick={() => setDialog({ kind: 'admin' })} className="list-row text-tint">
                <Plus className="h-5 w-5 flex-shrink-0" strokeWidth={2.2} aria-hidden="true" />
                <span className="t-body">管理者を追加</span>
              </button>
            </div>
          )}
        </section>
      </main>

      {/* 完了のお知らせ（iPhone ではタブバーの上、PC では左側メニューを除いた中央に出す） */}
      <div
        className="pointer-events-none fixed inset-x-0 bottom-[calc(var(--tabbar-height)+var(--safe-bottom)+12px)] z-50 flex justify-center px-4 lg:bottom-6 lg:pl-[280px]"
        role="status"
        aria-live="polite"
      >
        {toast && (
          <div
            className="material-bar flex items-center gap-2 rounded-full px-4 py-2.5 animate-fade-in"
            style={{ boxShadow: 'var(--ios-shadow-raised), 0 0 0 0.5px var(--ios-separator)' }}
          >
            <CheckCircle2 className="h-[18px] w-[18px] flex-shrink-0 text-success" aria-hidden="true" />
            <span className="t-subhead font-medium">{toast}</span>
          </div>
        )}
      </div>

      {dialog?.kind === 'staff' && <StaffModal staff={dialog.staff} {...dialogProps} />}
      {dialog?.kind === 'password' && <PasswordModal staff={dialog.staff} {...dialogProps} />}
      {dialog?.kind === 'admin' && <AdminModal admin={dialog.admin} {...dialogProps} />}
    </div>
  );
}

function StaffRow({ staff, onEdit, onResetPassword }: { staff: StaffInfo; onEdit: () => void; onResetPassword: () => void }) {
  const { staffId, name, email, status } = staff;
  const { data, error } = useFetch(useMemo(() => () => staffApi.getDetails(staffId), [staffId]));
  return (
    <div className="list-row">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="t-body min-w-0 truncate">{name}</span>
          <span className={`pill flex-shrink-0 ${status === 'active' ? 'pill-success' : 'pill-neutral'}`}>{STATUS_LABEL[status] ?? status}</span>
          {/* 操作（見た目は 1 行目の高さに収め、押せる範囲は 44 × 44 のまま） */}
          <div className="-my-2.5 -mr-3 ml-auto flex flex-shrink-0 items-center">
            <IconButton Icon={KeyRound} label={`${name}さんのパスワードをリセット`} onClick={onResetPassword} />
            <IconButton Icon={Pencil} label={`${name}さんを編集`} onClick={onEdit} />
          </div>
        </div>
        <p className="t-footnote text-label-2 truncate">{email || '-'}</p>
        <p className="t-footnote text-label-2 tabular flex flex-wrap gap-x-3">
          {data ? (
            <>
              <span>月給 {data.monthlySalary ? formatCurrency(data.monthlySalary) : '未登録'}</span>
              <span>入社日 {data.hireDate || '未登録'}</span>
              {data.retireDate && <span>退職日 {data.retireDate}</span>}
            </>
          ) : (
            <span>{error ? `月給・入社日を取得できませんでした（${error}）` : '読み込み中...'}</span>
          )}
        </p>
      </div>
    </div>
  );
}

interface DialogProps {
  /** hasFailed: 保存に失敗した後に閉じた。通信が切れて返事だけが届かず、保存できていることもあるので、一覧を取り直す */
  onClose: (hasFailed?: boolean) => void;
  /** 保存できた。text は画面に出すお知らせ */
  onDone: (text: string) => void;
}

/** スタッフの登録・編集。一覧を開いた後に変わっているかもしれないので、編集の前に最新の内容を取り直す。 */
function StaffModal({ staff, onClose, onDone }: DialogProps & { staff?: StaffInfo }) {
  const staffId = staff?.staffId;
  const { data, error, reload } = useFetch(useMemo(() => (staffId ? () => staffApi.getDetails(staffId) : null), [staffId]));
  const saving = useSave();
  const close = () => onClose(!!saving.error);
  return (
    <Modal isOpen onClose={close} busy={saving.isSaving} title={staff ? 'スタッフ編集' : '新規スタッフ登録'} size="lg">
      {staff && !data ? (
        error ? <FetchError error={error} onRetry={reload} /> : <Loading message="読み込み中..." />
      ) : (
        <StaffForm staff={data} saving={saving} onClose={close} onDone={onDone} />
      )}
    </Modal>
  );
}

interface FormValues {
  name: string;
  email: string;
  monthlySalary: string;
  transportation: string;
  standardMonthly: string;
  employmentEnrollment: Staff['employmentEnrollment'];
  hireDate: string;
  birthDate: string;
  status: Staff['status'];
  retireDate: string;
  paidLeaveBalance: string;
}

const toFormValues = (staff?: Staff): FormValues => ({
  name: staff?.name ?? '',
  email: staff?.email ?? '',
  monthlySalary: staff?.monthlySalary ? String(staff.monthlySalary) : '', // 0 円は未登録
  transportation: String(staff?.transportation ?? ''),
  standardMonthly: String(staff?.standardMonthly ?? ''),
  employmentEnrollment: staff?.employmentEnrollment ?? '',
  hireDate: staff?.hireDate ?? '',
  birthDate: staff?.birthDate ?? '',
  status: staff?.status ?? 'active',
  retireDate: staff?.retireDate ?? '',
  paidLeaveBalance: String(staff ? staff.paidLeaveBalance ?? '' : 0), // 数字になっていなければ、空欄にして入れ直してもらう
});

function StaffForm({ staff, saving, onClose, onDone }: DialogProps & { staff?: Staff; saving: ReturnType<typeof useSave> }) {
  const [initial] = useState(() => toFormValues(staff));
  const [values, setValues] = useState(initial);
  const [password, setPassword] = useState('');
  const [payFromMonth, setPayFromMonth] = useState('');
  // 入社日から数え直した有給の残日数を、保存する前に確かめてもらう（beforeText: 確かめてもらう前の、残日数の欄の値）
  const [leaveCheck, setLeaveCheck] = useState<{ hireDate: string; message: string; balanceText: string; beforeText: string } | null>(null);
  const { isSaving, error, setError, save } = saving;

  const set = <K extends keyof FormValues>(key: K, value: FormValues[K]) => setValues(prev => ({ ...prev, [key]: value }));
  const isChanged = (key: keyof FormValues) => values[key].trim() !== initial[key];
  // 入社日・退職日・在籍状況を変え直したら、確かめ直す。残日数の欄も、確かめる前の値に戻す
  // （確かめた残日数から手で直した数字も、変え直す前の日付をもとにしているので残さない）
  const setLeaveBasis = (change: Partial<Pick<FormValues, 'hireDate' | 'retireDate' | 'status'>>) => {
    setValues(prev => ({
      ...prev,
      ...change,
      ...(leaveCheck && { paidLeaveBalance: leaveCheck.beforeText }),
    }));
    setLeaveCheck(null);
  };
  // すでに登録してある内容を変えるときは、前の月の給与の計算が変わらないよう、何月分から変えるかも決める
  const changesPay = !!staff && (
    (staff.monthlySalary > 0 && (isChanged('monthlySalary') || isChanged('transportation') || isChanged('employmentEnrollment')))
    || (staff.standardMonthly !== '' && isChanged('standardMonthly'))
  );

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!values.name.trim() || !values.email.trim()) return setError('氏名とメールアドレスを入力してください');
    if (!staff && passwordProblem(password)) return setError(passwordProblem(password));
    if (!staff && !values.transportation.trim()) return setError('交通費を入力してください（なければ 0）');
    if (changesPay && !payFromMonth) return setError('変えた内容を、何月分の給与から使うかを選んでください');

    // 変えた項目だけを送る（ほかの画面で変わった内容を、古い値で上書きしないように）
    const fields: Parameters<typeof staffApi.update>[1] = {};
    for (const key of ['name', 'email', 'employmentEnrollment', 'hireDate', 'birthDate', 'status', 'retireDate'] as const) {
      if (isChanged(key)) Object.assign(fields, { [key]: values[key].trim() });
    }
    if (staff?.leaveNeedsRecount) fields.hireDate = values.hireDate;
    const numbers = { monthlySalary: '月給', transportation: '交通費' } as const;
    for (const key of ['monthlySalary', 'transportation'] as const) {
      if (!isChanged(key)) continue;
      const value = parseYen(values[key]);
      if (value === null) return setError(`${numbers[key]}を数字で入力してください`);
      fields[key] = value;
    }
    if (isChanged('paidLeaveBalance') || leaveCheck || (staff?.paidLeaveBalance === null && !values.hireDate)) {
      // 数え直した結果がマイナスのときだけ、その値のまま保存できる
      const text = values.paidLeaveBalance.trim();
      const value = text === leaveCheck?.balanceText ? Number(text) : parseYen(text);
      if (value === null) return setError('有給残日数を数字で入力してください');
      fields.paidLeaveBalance = value;
    }
    if (leaveCheck) Object.assign(fields, { leaveCheckedFor: leaveCheck.hireDate, leaveCheckedBalance: Number(leaveCheck.balanceText) });
    if (isChanged('standardMonthly')) {
      const value = values.standardMonthly;
      fields.standardMonthly = value === '' || value === NOT_ENROLLED ? value : Number(value);
    }
    if (staff && fields.paidLeaveBalance !== undefined) fields.paidLeaveBalanceBefore = staff.paidLeaveBalance;
    if (changesPay) fields.payFromMonth = payFromMonth;
    if (staff && Object.keys(fields).length === 0) return onClose();
    // 画面を開いたときの値も送る（ほかの画面で変わっていれば、上書きされずエラーになる）
    if (staff) fields.before = Object.fromEntries(Object.entries(staff).filter(([key]) => key in fields));

    const res = await save<unknown>(() => (staff ? staffApi.update(staff.staffId, fields) : staffApi.create({ ...fields, password })));
    if (res.success) return onDone(staff ? 'スタッフ情報を更新しました' : 'スタッフを登録しました');
    if (res.leaveCheck) {
      const balanceText = String(res.leaveCheck.balance);
      const beforeText = leaveCheck?.beforeText ?? values.paidLeaveBalance;
      setError('');
      setLeaveCheck({ hireDate: res.leaveCheck.hireDate, message: res.error ?? '', balanceText, beforeText });
      // 確かめてもらう前に、管理者がもう直してある残日数は、そのまま使う
      if (values.paidLeaveBalance !== beforeText || !isChanged('paidLeaveBalance')) set('paidLeaveBalance', balanceText);
    }
  };

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-4">
      <Field
        label="氏名"
        hint={staff && isChanged('name') && 'シフト表の見出しも、過去の月の分まで同じ名前に直してください（シフトを名前で読み取っているため）。古い氏名の出勤簿シートは更新されません。'}
      >
        <input value={values.name} onChange={e => set('name', e.target.value)} className="input" placeholder="山田 太郎" />
      </Field>
      <Field label="メールアドレス（ログインに使います）">
        <input type="email" value={values.email} onChange={e => set('email', e.target.value)} className="input" placeholder="staff@example.com" autoComplete="off" />
      </Field>
      {!staff && <PasswordField label="初期パスワード" value={password} onChange={setPassword} />}

      <div className="grid grid-cols-2 gap-3">
        <Field label="月給（円）" hint={!values.monthlySalary && '登録するまで、給与を確定できません。'}>
          <input value={values.monthlySalary} onChange={e => set('monthlySalary', e.target.value)} inputMode="numeric" className="input tabular" />
        </Field>
        <Field label="交通費（月額・円）">
          <input value={values.transportation} onChange={e => set('transportation', e.target.value)} inputMode="numeric" className="input tabular" />
        </Field>
      </div>
      <Field label="標準報酬月額（健康保険・厚生年金）" hint="年金事務所から届く「標準報酬決定通知書」の額を選びます。">
        <select value={values.standardMonthly} onChange={e => set('standardMonthly', e.target.value)} className="input tabular">
          <option value="">未登録</option>
          <option value={NOT_ENROLLED}>加入していない</option>
          {STANDARD_MONTHLY_GRADES.map(grade => (
            <option key={grade} value={grade}>{formatCurrency(grade)}</option>
          ))}
        </select>
      </Field>
      <Segmented
        label="雇用保険"
        options={[{ value: '', label: '加入している' }, { value: NOT_ENROLLED, label: '加入していない' }]}
        value={values.employmentEnrollment}
        onChange={value => set('employmentEnrollment', value)}
      />
      {changesPay && (
        <Field
          label="変えた内容を、何月分の給与から使うか"
          hint="それより前の月は、変える前の内容で計算します。確定した月の明細は変わりません。その月の確定を取り消して計算し直すか、差額を次の月で精算してください。"
        >
          <MonthSelect value={payFromMonth} onChange={setPayFromMonth} past={24} future={12} />
        </Field>
      )}
      {!!staff?.payHistory.length && (
        <div className="tile t-footnote tabular">
          <p className="font-semibold">これまでの内容</p>
          {staff.payHistory.map(h => (
            <p key={h.untilMonth}>
              {formatYearMonth(h.untilMonth)}分まで: 月給 {formatCurrency(h.monthlySalary)}・交通費 {formatCurrency(h.transportation)}・標準報酬月額{' '}
              {typeof h.standardMonthly === 'number' ? formatCurrency(h.standardMonthly) : h.standardMonthly || '未登録'}
              {h.employmentEnrollment === NOT_ENROLLED && '・雇用保険 未加入'}
            </p>
          ))}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3">
        <Field label="入社日">
          <input type="date" value={values.hireDate} onChange={e => setLeaveBasis({ hireDate: e.target.value })} className="input" />
        </Field>
        <Field label="生年月日">
          <input type="date" value={values.birthDate} onChange={e => set('birthDate', e.target.value)} className="input" />
        </Field>
      </div>
      {staff?.leaveNeedsRecount && !leaveCheck && (
        <Notice type="warning">
          {staff.paidLeaveBalance === null
            ? `有給残日数が数字になっていません。いまの値は${staff.paidLeaveBalanceText}です。`
            : '入社日と、有給の付与の記録が合っていません。'}
          {values.hireDate ? '保存するときに、入社日から有給を数え直します。' : '下の「有給休暇残日数」に、正しい日数を入れてください。'}
        </Notice>
      )}

      {staff && (
        <>
          <div>
            <Segmented
              label="在籍状況"
              options={(['active', 'inactive'] as const).map(value => ({ value, label: STATUS_LABEL[value] }))}
              value={values.status}
              onChange={value => setLeaveBasis({ status: value })}
            />
            <p className="mt-1.5 px-1 t-footnote text-label-2">
              退職する人は、最後の月の給与を確定するまでは「在籍中」のまま、退職日だけを入れてください（「退職」にすると本人がログインできなくなり、有給も登録できません）。
            </p>
          </div>
          <Field label="退職日" hint="退職が決まったら、先に入れておけます（最後の月の給与の計算に使います）。勤怠と給与の記録を残すため、スタッフの削除はできません。">
            <input type="date" value={values.retireDate} onChange={e => setLeaveBasis({ retireDate: e.target.value })} className="input" />
          </Field>
          {staff.status === 'inactive' && values.status === 'active' && (
            <Notice type="warning">
              辞めてから入り直した人は、入社日を入り直した日に直してください（直さないと、いなかった間の有給も付与されます）。
              前に勤めていた月の給与は、直す前に確定してください（直した後は計算できません）。
            </Notice>
          )}
        </>
      )}

      <Field
        label="有給休暇残日数"
        hint={staff
          ? '入社日をもとに、6ヶ月で10日・以降1年ごとに法定の日数が自動で付与されます。ここで変更すると「調整」として記録されます。'
          : '入社日をもとに、6ヶ月で10日・以降1年ごとに法定の日数が自動で付与されます。すでに付与日が過ぎている人は、保存するときに残日数を確かめます。'}
      >
        <input value={values.paidLeaveBalance} onChange={e => set('paidLeaveBalance', e.target.value)} inputMode="numeric" className="input tabular" />
      </Field>

      {leaveCheck && (
        <Notice type="warning">
          {/* 保存を押した後のエラーでは、保存できたか分からないこともある（返事だけが届かないとき） */}
          {!error && <p className="font-semibold">まだ保存していません</p>}
          <p className="whitespace-pre-line">{leaveCheck.message}</p>
        </Notice>
      )}
      {error && <Notice type="error">{error}</Notice>}
      <ModalButtons isSaving={isSaving} onClose={onClose} label={leaveCheck ? 'この残日数で保存' : '保存'} />
    </form>
  );
}

function PasswordModal({ staff, onClose, onDone }: DialogProps & { staff: StaffInfo }) {
  const [password, setPassword] = useState('');
  const { isSaving, error, setError, save } = useSave();

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (passwordProblem(password)) return setError(passwordProblem(password));
    const res = await save(() => staffApi.update(staff.staffId, { password }));
    if (res.success) onDone('パスワードを更新しました');
  };
  const close = () => onClose(!!error);

  return (
    <Modal isOpen onClose={close} busy={isSaving} title="パスワードリセット" size="md">
      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        <div className="tile">
          <p className="t-subhead text-label-2">対象スタッフ: <span className="font-semibold text-label">{staff.name}</span></p>
          <p className="t-footnote text-label-2 mt-0.5 break-all">{staff.email}</p>
        </div>
        <PasswordField label="新しいパスワード" value={password} onChange={setPassword} />
        {error && <Notice type="error">{error}</Notice>}
        <ModalButtons isSaving={isSaving} onClose={close} label="パスワードを更新" />
      </form>
    </Modal>
  );
}

function AdminModal({ admin, onClose, onDone }: DialogProps & { admin?: AdminInfo }) {
  const [name, setName] = useState(admin?.name ?? '');
  const [email, setEmail] = useState(admin?.email ?? '');
  const [password, setPassword] = useState('');
  const { isSaving, error, setError, save } = useSave();

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !email.trim()) return setError('氏名とメールアドレスを入力してください');
    if ((!admin || password) && passwordProblem(password)) return setError(passwordProblem(password));
    const fields = { name: name.trim(), email: email.trim() };
    const res = await save<unknown>(() =>
      admin
        ? adminApi.update({ adminId: admin.adminId, ...fields, ...(password && { password }) })
        : adminApi.create({ ...fields, password })
    );
    if (res.success) onDone(admin ? '管理者情報を更新しました' : '管理者を追加しました');
  };
  const close = () => onClose(!!error);

  return (
    <Modal isOpen onClose={close} busy={isSaving} title={admin ? '管理者編集' : '新規管理者登録'} size="md">
      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        <Field label="氏名">
          <input value={name} onChange={e => setName(e.target.value)} className="input" placeholder="管理 太郎" />
        </Field>
        <Field label="メールアドレス（ログインに使います）">
          <input type="email" value={email} onChange={e => setEmail(e.target.value)} className="input" placeholder="admin@example.com" autoComplete="off" />
        </Field>
        <PasswordField label={admin ? 'パスワード（変更する場合のみ）' : '初期パスワード'} value={password} onChange={setPassword} />
        {error && <Notice type="error">{error}</Notice>}
        <ModalButtons isSaving={isSaving} onClose={close} />
      </form>
    </Modal>
  );
}

/** パスワードの入力欄（表示・非表示の切り替えつき）。 */
function PasswordField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const id = useId();
  const [isVisible, setIsVisible] = useState(false);
  const Icon = isVisible ? EyeOff : Eye;
  return (
    <div>
      <label htmlFor={id} className="label">{label}</label>
      <div className="relative">
        <input
          id={id}
          type={isVisible ? 'text' : 'password'}
          value={value}
          onChange={e => onChange(e.target.value)}
          className="input pr-12"
          placeholder="8文字以上"
          autoComplete="new-password"
        />
        <button
          type="button"
          onClick={() => setIsVisible(v => !v)}
          className="absolute inset-y-0 right-0 grid w-12 place-items-center rounded-r-[10px] text-label-3 active:opacity-60"
          aria-label={isVisible ? 'パスワードを隠す' : 'パスワードを表示'}
        >
          <Icon className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

/** 行の右端に並べる、アイコンだけのボタン（押せる範囲は 44 × 44）。 */
function IconButton({ Icon, label, onClick, danger }: { Icon: LucideIcon; label: string; onClick: () => void; danger?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`grid h-11 w-11 flex-shrink-0 place-items-center rounded-full transition-colors hover:bg-fill active:opacity-60 ${danger ? 'text-danger' : 'text-tint'}`}
      aria-label={label}
      title={label}
    >
      <Icon className="h-5 w-5" aria-hidden="true" />
    </button>
  );
}

function ListLoading() {
  return (
    <div className="card">
      <Loading message="読み込み中..." />
    </div>
  );
}

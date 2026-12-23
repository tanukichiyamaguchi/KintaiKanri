import type { StaffInfo } from '../../types';

interface StaffSelectProps {
  id: string;
  staffList: StaffInfo[];
  value: string;
  onChange: (staffId: string) => void;
  disabled?: boolean;
}

/** 管理者がスタッフを 1 人選ぶ欄。退職した人も、最後の月の勤怠を直せるように選べる。 */
export function StaffSelect({ id, staffList, value, onChange, disabled = false }: StaffSelectProps) {
  const options = (status: StaffInfo['status']) =>
    staffList.filter(s => s.status === status).map(s => <option key={s.staffId} value={s.staffId}>{s.name}</option>);
  const inactive = options('inactive');
  return (
    <>
      <label htmlFor={id} className="label">スタッフ</label>
      <select id={id} value={value} onChange={e => onChange(e.target.value)} disabled={disabled} className="input">
        <option value="" disabled>選んでください</option>
        {options('active')}
        {inactive.length > 0 && <optgroup label="退職・利用停止">{inactive}</optgroup>}
      </select>
    </>
  );
}

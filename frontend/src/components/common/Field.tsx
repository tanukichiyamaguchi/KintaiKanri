import type { ReactNode } from 'react';

interface FieldProps {
  label: string;
  hint?: ReactNode;
  /** 入力欄を 1 つだけ入れる */
  children: ReactNode;
}

/** 入力欄の見出しと補足。 */
export function Field({ label, hint, children }: FieldProps) {
  return (
    <div className="min-w-0">
      <label className="block">
        <span className="label">{label}</span>
        {children}
      </label>
      {hint && <p className="mt-1.5 px-1 t-footnote text-label-2">{hint}</p>}
    </div>
  );
}

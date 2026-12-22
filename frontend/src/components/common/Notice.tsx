import type { ReactNode } from 'react';
import { AlertCircle, AlertTriangle, CheckCircle, Info } from 'lucide-react';

const STYLES = {
  success: { className: 'callout-success', Icon: CheckCircle, role: 'status' },
  error: { className: 'callout-danger', Icon: AlertCircle, role: 'alert' },
  warning: { className: 'callout-warning', Icon: AlertTriangle, role: undefined },
  info: { className: 'callout-tint', Icon: Info, role: undefined },
};

interface NoticeProps {
  type: keyof typeof STYLES;
  className?: string;
  children: ReactNode;
}

/** ページ内のお知らせ（保存の結果・エラー・注意・説明）。 */
export function Notice({ type, className = '', children }: NoticeProps) {
  const { className: color, Icon, role } = STYLES[type];
  return (
    <div className={`callout ${color} ${className}`} role={role}>
      <Icon aria-hidden="true" />
      <div className="min-w-0 flex-1 break-words">{children}</div>
    </div>
  );
}

import { Spinner } from './Loading';

interface ModalButtonsProps {
  isSaving: boolean;
  onClose: () => void;
  label?: string;
  danger?: boolean;
}

/** 入力する窓の下の、キャンセル・保存ボタン。 */
export function ModalButtons({ isSaving, onClose, label = '保存', danger = false }: ModalButtonsProps) {
  return (
    <div className="mt-6 grid grid-cols-2 gap-3">
      <button type="button" onClick={onClose} disabled={isSaving} className="btn btn-gray">キャンセル</button>
      <button type="submit" disabled={isSaving} className={`btn ${danger ? 'btn-danger' : 'btn-filled'}`}>
        {isSaving && <Spinner size={18} className="!text-current" />}
        {label}
      </button>
    </div>
  );
}

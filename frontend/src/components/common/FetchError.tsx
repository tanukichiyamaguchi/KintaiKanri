import { Notice } from './Notice';

/** データを取得できなかったときの、理由と「もう一度読み込む」ボタン。 */
export function FetchError({ error, onRetry, className }: { error: string; onRetry: () => void; className?: string }) {
  return (
    <Notice type="error" className={className}>
      <p>{error}</p>
      <button type="button" onClick={onRetry} className="btn btn-gray btn-sm mt-2">もう一度読み込む</button>
    </Notice>
  );
}

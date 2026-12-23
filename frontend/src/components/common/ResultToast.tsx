import { useEffect, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { FetchError } from './FetchError';
import { Notice } from './Notice';

export interface ResultMessage {
  type: 'success' | 'error';
  text: string;
}

interface ResultToastProps {
  message: ResultMessage | null;
  setMessage: (message: null) => void;
  /** 一覧を取り直せなかった理由。取り直すまで承認・却下を押せないので、一覧のどこを見ていても気づけるように出す */
  reloadError?: string;
  onReload: () => void;
}

/**
 * 承認・保存などの結果の知らせ。画面の下に重ねて出す（一覧の上に出すと、出たり消えたりするたびにボタンの位置がずれ、
 * 続けて押したときに別の人・別の日のボタンを押してしまううえ、下のほうを見ている人には見えないため）。
 * 成功は 5 秒で消え、エラーは閉じるまで残る。
 */
export function ResultToast({ message, setMessage, reloadError, onReload }: ResultToastProps) {
  useEffect(() => {
    if (message?.type !== 'success') return;
    const timer = setTimeout(() => setMessage(null), 5000);
    return () => clearTimeout(timer);
  }, [message, setMessage]);

  return (
    <>
      {/* ページの末尾のボタンが知らせに隠れたままにならないように、上へ送れる余白を取っておく
          （知らせが消えるときに画面が動いて押し間違えないよう、いつも置く） */}
      <div className="h-28" aria-hidden="true" />
      <div className="pointer-events-none fixed inset-x-0 bottom-[calc(var(--tabbar-height)+var(--safe-bottom)+12px)] z-50 flex flex-col items-center gap-2 px-4 lg:bottom-6 lg:pl-[280px]">
        {message && (
          <Toast>
            <Notice type={message.type}>
              <div className="flex items-start gap-2">
                <p className="min-w-0 flex-1 font-medium">{message.text}</p>
                {message.type === 'error' && (
                  <button type="button" onClick={() => setMessage(null)} className="-my-3 -mr-3.5 grid h-11 w-11 flex-shrink-0 place-items-center text-label-3 active:opacity-60" aria-label="知らせを消す">
                    <X className="h-4 w-4" strokeWidth={2.6} aria-hidden="true" />
                  </button>
                )}
              </div>
            </Notice>
          </Toast>
        )}
        {reloadError && (
          <Toast>
            <FetchError error={`最新の内容を取得できませんでした。${reloadError}`} onRetry={onReload} />
          </Toast>
        )}
      </div>
    </>
  );
}

function Toast({ children }: { children: ReactNode }) {
  return (
    <div className="pointer-events-auto max-w-[720px] rounded-[12px] bg-elevated animate-fade-in" style={{ boxShadow: 'var(--ios-shadow-raised), 0 0 0 0.5px var(--ios-separator)' }}>
      {children}
    </div>
  );
}

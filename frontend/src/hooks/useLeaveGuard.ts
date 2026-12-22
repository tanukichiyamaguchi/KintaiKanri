import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';

/** 保存していない入力を捨ててよいか、本人に確かめる。 */
export function confirmDiscard(): boolean {
  return window.confirm('保存していない入力があります。保存せずに移動しますか？');
}

// 保存していない入力がある画面の、履歴の中の位置（React Router が履歴に入れる通し番号 idx）。なければ null
let guardedPosition: number | null = null;

/** 保存していない入力があれば確かめる。ログアウトなど、リンクではない操作で画面を離れる前に使う。 */
export function canLeave(): boolean {
  return guardedPosition === null || confirmDiscard();
}

// ブラウザの「戻る」「進む」は止められないので、やめるときは React Router に伝えずに、元の位置へ戻す。
// 登録した順に呼ばれるので、React Router より先に受け取れるよう、画面を作る前（このファイルの読み込み時）に登録する
window.addEventListener('popstate', e => {
  if (guardedPosition === null) return;
  const moved = (e.state?.idx ?? 0) - guardedPosition;
  if (!moved || confirmDiscard()) return;
  e.stopImmediatePropagation();
  window.history.go(-moved);
});

/**
 * 保存していない入力があるまま画面を離れるときは、確かめる。
 * 効くのは、アプリの中のリンク・ブラウザの「戻る」「進む」・読み込み直しと、タブを閉じる操作。
 */
export function useLeaveGuard(hasUnsavedChanges: boolean): void {
  const { key } = useLocation(); // 履歴の位置が変わったら、guardedPosition を取り直す

  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const onLinkClick = (e: MouseEvent) => {
      if ((e.target as Element).closest?.('a[href]') && !confirmDiscard()) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    const onUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    guardedPosition = window.history.state?.idx ?? 0;
    document.addEventListener('click', onLinkClick, true);
    window.addEventListener('beforeunload', onUnload);
    return () => {
      guardedPosition = null;
      document.removeEventListener('click', onLinkClick, true);
      window.removeEventListener('beforeunload', onUnload);
    };
  }, [hasUnsavedChanges, key]);
}

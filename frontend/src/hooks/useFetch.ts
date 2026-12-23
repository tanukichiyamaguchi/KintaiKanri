import { useCallback, useEffect, useState } from 'react';
import type { ApiResponse } from '../types';

/**
 * サーバーからデータを取得する。load（useCallback で作る）が変わるたびに取得し、前の取得の結果は捨てる
 * （月やスタッフを素早く切り替えたときに、別の月の内容で上書きされないように）。load が null の間は取得しない。
 *   data       取得できた内容。取り直している間と、取り直しに失敗したときは、前の内容のまま
 *   error      直近の取得に失敗した理由
 *   isLoading  取得しているところか
 *   isFresh    data が最新か。false の間は、その内容をもとに編集・保存させないこと
 *   reload()   取り直す
 */
export function useFetch<T>(load: (() => Promise<ApiResponse<T>>) | null) {
  const [count, setCount] = useState(0);
  const [result, setResult] = useState<{ load: unknown; count: number; data?: T; error?: string } | null>(null);

  useEffect(() => {
    if (!load) return;
    let active = true;
    load().then(res => {
      if (!active) return;
      setResult(prev => ({
        load,
        count,
        data: res.success ? res.data : prev?.load === load ? prev.data : undefined,
        error: res.success ? undefined : res.error || 'データを取得できませんでした',
      }));
    });
    return () => {
      active = false;
    };
  }, [load, count]);

  const reload = useCallback(() => setCount(n => n + 1), []);
  const current = load && result?.load === load ? result : null;
  const isLoading = !!load && current?.count !== count;
  return {
    data: current?.data,
    error: current?.error,
    isLoading,
    isFresh: !!current && !isLoading && !current.error,
    reload,
  };
}

/** 画面に戻ってきたときと、intervalMs ごとに取り直す（画面を見ていない間は取り直さない）。 */
export function useAutoReload(reload: () => void, intervalMs?: number) {
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'visible') reload();
    };
    const timer = intervalMs ? setInterval(refresh, intervalMs) : undefined;
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [reload, intervalMs]);
}

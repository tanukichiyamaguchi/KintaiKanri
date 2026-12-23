import { useState } from 'react';
import type { ApiResponse } from '../types';

/** 保存などの操作。終わるまで isSaving が true になり（二重に押させない）、失敗した理由は error に入る。 */
export function useSave() {
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');

  const save = async <T,>(request: () => Promise<ApiResponse<T>>): Promise<ApiResponse<T>> => {
    setError('');
    setIsSaving(true);
    const res = await request();
    setIsSaving(false);
    if (!res.success) setError(res.error || '保存できませんでした');
    return res;
  };

  return { isSaving, error, setError, save };
}

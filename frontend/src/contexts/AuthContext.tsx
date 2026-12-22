import { createContext, Fragment, useContext, useCallback, useEffect, useSyncExternalStore, type ReactNode } from 'react';
import type { StaffInfo, AdminInfo, AuthResponse, ApiResponse } from '../types';
import { authApi } from '../api';
import {
  checkSessionExpiry,
  endSession,
  getSession,
  isSessionExpired,
  startSession,
  subscribeSession,
} from '../api/session';

interface AuthContextType {
  isAuthenticated: boolean;
  isAdmin: boolean;
  staff: StaffInfo | null;
  admin: AdminInfo | null;
  /** 有効期限が切れて自動でログアウトした（ログイン画面で理由を知らせる） */
  sessionExpired: boolean;
  login: (email: string, password: string) => Promise<{ success: boolean; error?: string; isAdmin?: boolean }>;
  register: (params: {
    name: string;
    email: string;
    password: string;
  }) => Promise<{ success: boolean; error?: string }>;
  logout: () => void;
  isLoading: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const HOUR_MS = 60 * 60 * 1000;

/** ログイン・新規登録の応答を受けて、ログインした状態にする。 */
function enter(response: ApiResponse<AuthResponse>, failure: string): { success: boolean; error?: string; isAdmin?: boolean } {
  const data = response.data;
  if (!response.success || !data?.success) {
    return { success: false, error: response.error || data?.error || failure };
  }
  const isAdmin = !!data.isAdmin;
  startSession({
    isAdmin,
    staff: data.staffInfo ?? null,
    admin: data.adminInfo ?? null,
    token: data.token || '',
    // サーバーの有効期限と同じ（管理者は 8 時間、スタッフは 24 時間）
    expiry: Date.now() + (isAdmin ? 8 : 24) * HOUR_MS,
  });
  return { success: true, isAdmin };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const session = useSyncExternalStore(subscribeSession, getSession);
  const sessionExpired = useSyncExternalStore(subscribeSession, isSessionExpired);

  // 期限が切れたまま入力を始めないよう、管理者がアプリに戻ってきたときに確かめる
  // （閉じるときに確かめると、次に開いたときに理由を知らせられない）
  // スタッフは確かめない（入力中の出勤簿が消え、翌朝の打刻もできなくなるため）。給与明細はサーバーが期限を確かめる
  useEffect(() => {
    const check = () => {
      if (document.visibilityState === 'visible' && getSession()?.isAdmin) checkSessionExpiry();
    };
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    return () => {
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
    };
  }, []);

  const login = useCallback(
    async (email: string, password: string) =>
      enter(await authApi.login(email.trim().toLowerCase(), password), 'ログインに失敗しました'),
    []
  );

  const register = useCallback(
    async (params: { name: string; email: string; password: string }) =>
      enter(
        await authApi.register({
          name: params.name.trim(),
          email: params.email.trim().toLowerCase(),
          password: params.password,
        }),
        '登録に失敗しました'
      ),
    []
  );

  const logout = useCallback(() => endSession(), []);

  const value: AuthContextType = {
    isAuthenticated: !!session?.staff || !!session?.admin,
    isAdmin: session?.isAdmin ?? false,
    staff: session?.staff ?? null,
    admin: session?.admin ?? null,
    sessionExpired,
    login,
    register,
    logout,
    isLoading: false,
  };

  return (
    <AuthContext.Provider value={value}>
      {/* 使う人が変わったら画面を作り直す（別のタブで違う人がログインしたとき、前の人の入力をその人の分として保存しないように） */}
      <Fragment key={session?.staff?.staffId ?? session?.admin?.adminId}>{children}</Fragment>
    </AuthContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth(): AuthContextType {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}

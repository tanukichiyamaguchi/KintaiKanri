import type { AdminInfo, StaffInfo } from '../types';
import { clearCache } from './cache';

/**
 * ログインの情報を 1 か所で持つ（この端末の localStorage にも保存する）。
 * token は「この人がログインしている」という印。管理者の操作と給与明細は、サーバーがこの印を確かめる。
 */
export interface Session {
  isAdmin: boolean;
  staff: StaffInfo | null;
  admin: AdminInfo | null;
  token: string;
  expiry: number; // ミリ秒
}

const STORAGE_KEY = 'kintai_auth';

let session: Session | null = null;
// 有効期限が切れて自動でログアウトしたか（ログイン画面で理由を知らせる）
let expired = false;
const listeners = new Set<() => void>();

try {
  session = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
} catch {
  // 読めなければ、ログインしていないものとして始める
}
checkSessionExpiry();

// 別のタブでログイン・ログアウトしたら、このタブも合わせる（全部消されたときは key が null）
window.addEventListener('storage', e => {
  if (e.key !== STORAGE_KEY && e.key !== null) return;
  const isExpired = e.newValue === 'null';
  // スタッフは入力の途中かもしれないので、別のタブで期限が切れただけなら、このタブはそのまま使ってもらう
  if (isExpired && session && !session.isAdmin) return;
  let next: Session | null = null;
  try {
    next = JSON.parse(e.newValue || 'null');
  } catch {
    // 読めなければ、ログアウトしたものとして扱う
  }
  apply(next, isExpired);
});

function apply(next: Session | null, isExpired: boolean): void {
  session = next;
  expired = isExpired;
  clearCache(); // この端末を次に使う人に、前の人の画面データを見せない
  listeners.forEach(listener => listener());
}

function change(next: Session | null, isExpired: boolean): void {
  try {
    // 期限が切れたときは、消さずに 'null' を残す（別のタブが、ログアウトと見分けられるように）
    if (next || isExpired) localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // 保存できない端末でも、開いている間は使える
  }
  apply(next, isExpired);
}

export function startSession(next: Session): void {
  change(next, false);
}

/** ログインしたまま、印だけを新しいものに入れ替える（自分のパスワードを変えたとき）。 */
export function renewToken(token: string): void {
  if (session) change({ ...session, token }, false);
}

export function endSession(isExpired = false): void {
  change(null, isExpired);
}

export function checkSessionExpiry(): void {
  if (session && !(session.expiry > Date.now())) endSession(true);
}

export function getSession(): Session | null {
  return session;
}

export function isSessionExpired(): boolean {
  return expired;
}

export function subscribeSession(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

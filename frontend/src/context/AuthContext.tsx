import {
  createContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { AuthUser, LoginResponse } from "../types/auth";
import { getSessionStore, tokenExpiry } from "../utils/session-store";
import { AUTH_STORAGE_KEYS } from "../utils/auth-storage";

export interface AuthContextValue {
  user: AuthUser | null;
  accessToken: string | null;
  refreshToken: string | null;
  isAuthenticated: boolean;
  login: (data: LoginResponse) => void;
  updateUser: (
    data: Pick<AuthUser, "fullName" | "phone" | "avatarUrl">,
  ) => void;
  logout: () => void;
}
// eslint-disable-next-line react-refresh/only-export-components
export const AuthContext = createContext<AuthContextValue | undefined>(
  undefined,
);

export function AuthProvider({ children }: { children: ReactNode }) {
  const store = getSessionStore();
  const session = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  );
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (
        event.storageArea === localStorage &&
        (event.key === null ||
          Object.values(AUTH_STORAGE_KEYS).some((k) => k === event.key))
      )
        store.synchronize();
    };
    window.addEventListener("storage", sync);
    window.addEventListener("focus", store.checkExpiry);
    return () => {
      window.removeEventListener("storage", sync);
      window.removeEventListener("focus", store.checkExpiry);
    };
  }, [store]);
  useEffect(() => {
    if (!session.accessToken) return;
    const delay = Math.max(
      0,
      (tokenExpiry(session.accessToken) ?? 0) - Date.now(),
    );
    const timer = window.setTimeout(
      store.checkExpiry,
      Math.min(delay, 2147483647),
    );
    return () => window.clearTimeout(timer);
  }, [store, session.accessToken, session.revision]);
  const value = useMemo<AuthContextValue>(
    () => ({
      user: session.user,
      accessToken: session.accessToken,
      refreshToken: session.refreshToken,
      isAuthenticated: Boolean(session.user && session.accessToken),
      login: store.login,
      logout: store.logout,
      updateUser: store.updateUser,
    }),
    [session, store],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

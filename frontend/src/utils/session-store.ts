import type { AuthUser, LoginResponse } from "../types/auth";
import { AUTH_STORAGE_KEYS } from "./auth-storage.ts";

export interface Session {
  user: AuthUser | null;
  accessToken: string | null;
  refreshToken: string | null;
  revision: number;
}
const empty = (revision: number): Session => ({
  user: null,
  accessToken: null,
  refreshToken: null,
  revision,
});

// Local parsing is only an expiry/shape check. JWT authenticity remains server-side.
export function tokenExpiry(token: string): number | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3 || parts.some((p) => !/^[A-Za-z0-9_-]+$/.test(p)))
      return null;
    const decode = (part: string) =>
      JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/")));
    const header = decode(parts[0]);
    const payload = decode(parts[1]);
    if (
      header.alg !== "HS256" ||
      typeof payload.sub !== "string" ||
      !payload.sub ||
      typeof payload.exp !== "number" ||
      !Number.isFinite(payload.exp)
    )
      return null;
    return payload.exp * 1000;
  } catch {
    return null;
  }
}

export function createSessionStore(
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">,
  now = Date.now,
) {
  const listeners = new Set<() => void>();
  function clearStorage() {
    Object.values(AUTH_STORAGE_KEYS).forEach((k) => storage.removeItem(k));
  }
  function restore(revision: number): Session {
    try {
      const token = storage.getItem(AUTH_STORAGE_KEYS.accessToken);
      const raw = storage.getItem(AUTH_STORAGE_KEYS.user);
      const user = raw ? JSON.parse(raw) : null;
      if (
        !token ||
        !user ||
        typeof user.userId !== "string" ||
        !["CUSTOMER", "SELLER", "ADMIN"].includes(user.role) ||
        user.isActive !== true ||
        (tokenExpiry(token) ?? 0) <= now()
      ) {
        clearStorage();
        return empty(revision);
      }
      const payload = JSON.parse(
        atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")),
      );
      if (payload.sub !== user.userId) {
        clearStorage();
        return empty(revision);
      }
      return {
        user,
        accessToken: token,
        refreshToken: storage.getItem(AUTH_STORAGE_KEYS.refreshToken),
        revision,
      };
    } catch {
      clearStorage();
      return empty(revision);
    }
  }
  let current = restore(0);
  const notify = () => listeners.forEach((listener) => listener());
  const store = {
    getSnapshot: () => current,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    login(data: LoginResponse) {
      storage.setItem(AUTH_STORAGE_KEYS.user, JSON.stringify(data.user));
      storage.setItem(AUTH_STORAGE_KEYS.accessToken, data.accessToken);
      storage.setItem(AUTH_STORAGE_KEYS.refreshToken, data.refreshToken);
      current = restore(current.revision + 1);
      notify();
    },
    logout() {
      if (
        !current.accessToken &&
        !storage.getItem(AUTH_STORAGE_KEYS.accessToken)
      )
        return;
      clearStorage();
      current = empty(current.revision + 1);
      notify();
    },
    expire(revision: number, token: string) {
      if (
        revision === current.revision &&
        token === current.accessToken &&
        token === storage.getItem(AUTH_STORAGE_KEYS.accessToken)
      )
        store.logout();
    },
    updateUser(data: Pick<AuthUser, "fullName" | "phone" | "avatarUrl">) {
      if (!current.user) return;
      const user = { ...current.user, ...data };
      storage.setItem(AUTH_STORAGE_KEYS.user, JSON.stringify(user));
      current = { ...current, user };
      notify();
    },
    synchronize() {
      current = restore(current.revision + 1);
      notify();
    },
    checkExpiry() {
      const { revision, accessToken } = current;
      if (accessToken && (tokenExpiry(accessToken) ?? 0) <= now())
        store.expire(revision, accessToken);
    },
  };
  return store;
}
export type SessionStore = ReturnType<typeof createSessionStore>;
let browserStore: SessionStore | undefined;
export function getSessionStore(): SessionStore {
  return (browserStore ??= createSessionStore(localStorage));
}

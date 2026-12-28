import { describe, it, expect, vi } from "vitest";
import axios, { AxiosError } from "axios";
import { createSessionStore } from "../src/utils/session-store";
import { AUTH_STORAGE_KEYS as keys } from "../src/utils/auth-storage";
import { installSessionInterceptors } from "../src/api/session-interceptors";

const now = 1700000000000;
const user = {
  userId: "41",
  role: "CUSTOMER",
  isActive: true,
  fullName: "Test",
  email: "test@example.invalid",
  phone: null,
  avatarUrl: null,
} as const;
const jwt = (exp = now / 1000 + 3600) =>
  [
    btoa(JSON.stringify({ alg: "HS256", typ: "JWT" })),
    btoa(JSON.stringify({ sub: "41", exp })),
    "signature",
  ]
    .map((p) => p.replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_"))
    .join(".");
function fixture(token: string | null = jwt()) {
  const values = new Map<string, string>();
  if (token) {
    values.set(keys.accessToken, token);
    values.set(keys.user, JSON.stringify(user));
    values.set(keys.refreshToken, "refresh");
  }
  const storage = {
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => {
      values.set(k, v);
    },
    removeItem: (k: string) => {
      values.delete(k);
    },
  };
  const store = createSessionStore(storage, () => now);
  const api = axios.create();
  const dispose = installSessionInterceptors(api, store);
  const reject = (status?: number) => {
    api.defaults.adapter = async (config) => {
      throw new AxiosError(
        "request failed",
        undefined,
        config,
        undefined,
        status
          ? { status, data: {}, headers: {}, statusText: "", config }
          : undefined,
      );
    };
  };
  return { store, api, dispose, storage, values, reject };
}

describe("session initialization and synchronization", () => {
  it("restores a valid session", () => {
    const f = fixture();
    expect(f.store.getSnapshot().user).toEqual(user);
    expect(f.store.getSnapshot().accessToken).toBe(jwt());
  });
  it.each([jwt(now / 1000), "invalid", "a.b.c", jwt(NaN)])(
    "clears expired/malformed token %s and all auth state",
    (token) => {
      const f = fixture(token);
      expect(f.values.size).toBe(0);
      expect(f.store.getSnapshot().user).toBeNull();
    },
  );
  it("synchronizes login, profile updates and logout with subscribers and storage", () => {
    const f = fixture(null);
    const listener = vi.fn();
    const unsubscribe = f.store.subscribe(listener);
    f.store.login({ user, accessToken: jwt(), refreshToken: "new" });
    f.store.updateUser({ fullName: "Updated", phone: null, avatarUrl: null });
    expect(JSON.parse(f.storage.getItem(keys.user)!)).toEqual(
      f.store.getSnapshot().user,
    );
    expect(f.store.getSnapshot().refreshToken).toBe("new");
    f.store.logout();
    f.store.logout();
    expect(listener).toHaveBeenCalledTimes(3);
    expect(f.values.size).toBe(0);
    unsubscribe();
  });
  it("clears malformed stored user and detects external logout", () => {
    const f = fixture();
    f.storage.setItem(keys.user, "{}");
    f.store.synchronize();
    expect(f.store.getSnapshot().accessToken).toBeNull();
    f.store.login({ user, accessToken: jwt(), refreshToken: "new" });
    f.storage.removeItem(keys.accessToken);
    f.store.synchronize();
    expect(f.store.getSnapshot().user).toBeNull();
  });
  it("expires an idle session when checked against the clock", () => {
    let clock = now;
    const f = fixture();
    const store = createSessionStore(f.storage, () => clock);
    clock += 3600001;
    store.checkExpiry();
    expect(store.getSnapshot().user).toBeNull();
  });
});

describe("Axios session failures", () => {
  it("clears authenticated 401 once for concurrent failures", async () => {
    const f = fixture();
    const listener = vi.fn();
    f.store.subscribe(listener);
    f.reject(401);
    await Promise.allSettled([f.api.get("/cart"), f.api.post("/checkout", {})]);
    expect(f.values.size).toBe(0);
    expect(listener).toHaveBeenCalledTimes(1);
  });
  it("does not invalidate a newer session even when re-login returns the same JWT", async () => {
    const f = fixture();
    let fail!: () => void;
    let started!: () => void;
    const ready = new Promise<void>((r) => {
      started = r;
    });
    f.api.defaults.adapter = (config) =>
      new Promise((_resolve, reject) => {
        fail = () =>
          reject(
            new AxiosError("old", undefined, config, undefined, {
              status: 401,
              data: {},
              headers: {},
              statusText: "",
              config,
            }),
          );
        started();
      });
    const request = f.api.get("/cart").catch(() => {});
    await ready;
    f.store.login({ user, accessToken: jwt(), refreshToken: "new" });
    fail();
    await request;
    expect(f.store.getSnapshot().user).toEqual(user);
    expect(f.storage.getItem(keys.refreshToken)).toBe("new");
  });
  it.each([
    "/auth/login",
    "/auth/register/customer",
    "/auth/register/seller",
    "/auth/refresh",
  ])("does not logout on %s failure", async (path) => {
    const f = fixture();
    f.reject(401);
    await expect(f.api.post(path)).rejects.toThrow();
    expect(f.store.getSnapshot().user).toEqual(user);
  });
  it.each([
    "/products",
    "/products/1",
    "/categories",
    "/shops",
    "/shops/1",
    "/products/1/reviews",
    "/recommendations/similar/1",
  ])("keeps session on public %s failure and omits bearer", async (path) => {
    const f = fixture();
    f.api.defaults.adapter = async (config) => {
      expect(config.headers.Authorization).toBeUndefined();
      throw new AxiosError("public", undefined, config, undefined, {
        status: 401,
        data: {},
        headers: {},
        statusText: "",
        config,
      });
    };
    await expect(f.api.get(path)).rejects.toThrow();
    expect(f.store.getSnapshot().user).toEqual(user);
  });
  it.each([403, 500, undefined])(
    "preserves session on status/network %s",
    async (status) => {
      const f = fixture();
      f.reject(status);
      await expect(f.api.get("/cart")).rejects.toThrow();
      expect(f.store.getSnapshot().user).toEqual(user);
    },
  );
  it("does not accumulate interceptors when disposed and reinstalled", async () => {
    const f = fixture();
    f.dispose();
    const dispose = installSessionInterceptors(f.api, f.store);
    const listener = vi.fn();
    f.store.subscribe(listener);
    f.reject(401);
    await f.api.get("/cart").catch(() => {});
    expect(listener).toHaveBeenCalledTimes(1);
    dispose();
  });
});

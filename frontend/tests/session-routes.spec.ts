import { describe, it, expect, vi } from "vitest";
import * as React from "react";
import { renderToString } from "react-dom/server";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { AuthProvider, AuthContext } from "../src/context/AuthContext";
import { ProtectedRoute } from "../src/routes/ProtectedRoute";
import { GuestRoute } from "../src/routes/GuestRoute";
import { RoleRoute } from "../src/routes/RoleRoute";
import { getSessionStore } from "../src/utils/session-store";
vi.stubGlobal("React", React);
const values = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => values.get(k) ?? null,
  setItem: (k: string, v: string) => values.set(k, v),
  removeItem: (k: string) => values.delete(k),
});
const store = getSessionStore();
const data = {
  user: {
    userId: "41",
    role: "CUSTOMER",
    isActive: true,
    fullName: "Test",
    email: "test@example.invalid",
    phone: null,
    avatarUrl: null,
  },
  accessToken: [
    btoa(JSON.stringify({ alg: "HS256" })),
    btoa(
      JSON.stringify({ sub: "41", exp: Math.floor(Date.now() / 1000) + 3600 }),
    ),
    "signature",
  ]
    .map((p) => p.replace(/=/g, ""))
    .join("."),
  refreshToken: "refresh",
} as const;
const h = React.createElement;
function probe() {
  const ctx = React.useContext(AuthContext)!;
  return h("span", null, ctx.isAuthenticated ? ctx.user!.userId : "signed-out");
}
function route(path: string, guard: React.ReactElement, label: string) {
  return renderToString(
    h(
      AuthProvider,
      null,
      h(
        MemoryRouter,
        { initialEntries: [path] },
        h(
          Routes,
          null,
          h(
            Route,
            { element: guard },
            h(Route, { path, element: h("span", null, label) }),
          ),
        ),
      ),
    ),
  );
}
describe("AuthContext and existing route guards", () => {
  it("reflects shared storage login/logout in AuthContext", () => {
    store.logout();
    expect(renderToString(h(AuthProvider, null, h(probe)))).toContain(
      "signed-out",
    );
    store.login(data);
    expect(renderToString(h(AuthProvider, null, h(probe)))).toContain("41");
    store.logout();
    expect(renderToString(h(AuthProvider, null, h(probe)))).toContain(
      "signed-out",
    );
  });
  it("hides protected content after session invalidation", () => {
    store.login(data);
    expect(route("/checkout", h(ProtectedRoute), "checkout-content")).toContain(
      "checkout-content",
    );
    const s = store.getSnapshot();
    store.expire(s.revision, s.accessToken!);
    expect(
      route("/checkout", h(ProtectedRoute), "checkout-content"),
    ).not.toContain("checkout-content");
  });
  it("keeps login accessible after logout and does not expose role-protected pages", () => {
    store.logout();
    expect(route("/login", h(GuestRoute), "login-form")).toContain(
      "login-form",
    );
    store.login(data);
    expect(
      route(
        "/admin",
        h(RoleRoute, { allowedRoles: ["ADMIN"] }),
        "admin-content",
      ),
    ).not.toContain("admin-content");
    expect(store.getSnapshot().user?.role).toBe("CUSTOMER");
    store.logout();
  });
});

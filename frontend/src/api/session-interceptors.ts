import type { AxiosInstance, InternalAxiosRequestConfig } from "axios";
import type { SessionStore } from "../utils/session-store";

function isPublic(config: InternalAxiosRequestConfig): boolean {
  const path = (config.url ?? "").split("?")[0].replace(/\/$/, "");
  if (
    /^\/auth\/(login|refresh|register\/customer|register\/seller)$/.test(path)
  )
    return true;
  return (
    (config.method ?? "get").toLowerCase() === "get" &&
    (/^\/(products|categories|shops)$/.test(path) ||
      /^\/(products|shops)\/[1-9]\d*$/.test(path) ||
      /^\/products\/[1-9]\d*\/reviews$/.test(path) ||
      /^\/recommendations\/similar\/[1-9]\d*$/.test(path))
  );
}

export function installSessionInterceptors(
  api: AxiosInstance,
  store: SessionStore,
) {
  const requests = new WeakMap<object, { revision: number; token: string }>();
  const requestId = api.interceptors.request.use((config) => {
    if (isPublic(config)) return config;
    store.checkExpiry();
    const session = store.getSnapshot();
    if (session.accessToken) {
      config.headers.Authorization = "Bearer " + session.accessToken;
      requests.set(config, {
        revision: session.revision,
        token: session.accessToken,
      });
    }
    return config;
  });
  const responseId = api.interceptors.response.use(
    (response) => response,
    (error) => {
      const sent = error.config && requests.get(error.config);
      if (error.response?.status === 401 && sent)
        store.expire(sent.revision, sent.token);
      return Promise.reject(error);
    },
  );
  return () => {
    api.interceptors.request.eject(requestId);
    api.interceptors.response.eject(responseId);
  };
}

import axios from "axios";
import { getSessionStore } from "../utils/session-store";
import { installSessionInterceptors } from "./session-interceptors";

export const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL,
  headers: { "Content-Type": "application/json" },
});
const dispose = installSessionInterceptors(api, getSessionStore());
if (import.meta.hot) import.meta.hot.dispose(dispose);

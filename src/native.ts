import { invoke, isTauri } from "@tauri-apps/api/core";
import type { Store } from "../core/sync";

export const native = isTauri();
export const phone = /Android/i.test(navigator.userAgent);
export const deviceName = phone ? "phone" : "laptop";

const enc = (p: string) => encodeURIComponent(p);
const tauriStore: Store = {
  list: () => invoke("files_list"),
  read: async (path) => new Uint8Array(await invoke<ArrayBuffer>("file_read", { path })),
  write: (path, data) => invoke("file_write", data, { headers: { path: enc(path) } }),
  remove: (path) => invoke("file_remove", { path }),
};

// Used only by `npm run dev` in a plain browser, so the UI can be worked on without the native app.
const mem = new Map<string, { data: Uint8Array; mtime: number }>();
export const memStore: Store = {
  list: async () => [...mem].map(([path, f]) => ({ path, mtime: f.mtime, size: f.data.length })),
  read: async (p) => { const f = mem.get(p); if (!f) throw new Error("No such file"); return f.data; },
  write: async (p, data) => { mem.set(p, { data, mtime: Date.now() + Math.random() }); },
  remove: async (p) => { mem.delete(p); },
};
export const store = native ? tauriStore : memStore;

const fake = new Map<string, string>();
export const secret = native ? {
  get: (name: string) => invoke<string | null>("secret_get", { name }),
  set: (name: string, value: string) => invoke<void>("secret_set", { name, value }),
  del: (name: string) => invoke<void>("secret_delete", { name }),
} : {
  get: async (n: string) => fake.get(n) ?? null,
  set: async (n: string, v: string) => void fake.set(n, v),
  del: async (n: string) => void fake.delete(n),
};
export const savedState = {
  get: () => (native ? invoke<string | null>("state_get") : Promise.resolve(null)),
  set: (text: string) => (native ? invoke<void>("state_set", { text }) : Promise.resolve()),
};

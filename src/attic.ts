import { useSyncExternalStore } from "react";
import { type Commit, CLAUDE, Repo, blobSha, bytes, utf8 } from "../core/github";
import { MAX_FILE, convertNotion, openExport } from "../core/notion";
import { type Meta, childDir, claudeTab, freePath, isPage, parsePage, plain, safePath, titleOf, writePage } from "../core/page";
import { type SyncState, emptyState, merge, sync, undo } from "../core/sync";
import { type Todo, editTodo, formatTodo, parseTodos, rollRepeats } from "../core/todo";
import { deviceName, savedState, secret, store } from "./native";

export type Page = { path: string; meta: Meta; body: string; title: string; mtime: number; size: number; todos: Todo[] };
type Status = { state: "idle" | "syncing" | "offline" | "error"; message?: string; at?: number };

export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export function when(iso: string): string {
  const days = Math.round((Date.parse(iso) - Date.parse(today())) / 864e5);
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days === -1) return "Yesterday";
  const d = new Date(`${iso}T00:00`);
  return isNaN(+d) ? iso : d.toLocaleDateString(undefined, { weekday: days > 0 && days < 7 ? "long" : undefined, ...(days > 0 && days < 7 ? {} : { day: "numeric", month: "short", year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric" }) });
}

class Attic {
  pages = new Map<string, Page>(); // every .md file, including Claude tabs and trash
  pins: string[] = [];
  status: Status = { state: "idle" };
  repo?: Repo;
  private state: SyncState & { repo?: string } = emptyState();
  private version = 0;
  private listeners = new Set<() => void>();
  private queue: Promise<unknown> = Promise.resolve();
  private timer?: ReturnType<typeof setTimeout>;
  private running?: Promise<void>;

  subscribe = (f: () => void) => { this.listeners.add(f); return () => void this.listeners.delete(f); };
  snapshot = () => this.version;
  private changed() { this.version++; this.listeners.forEach((f) => f()); }

  /** Runs file changes one at a time, so two of them can't cross. */
  private do<T>(f: () => Promise<T>): Promise<T> {
    const p = this.queue.then(f, f);
    this.queue = p.catch(() => {});
    return p;
  }

  async start() {
    try { this.state = { ...emptyState(), ...JSON.parse((await savedState.get()) ?? "{}") }; } catch { /* rebuilt by the next sync */ }
    const [name, token] = await Promise.all([secret.get("repo"), secret.get("token")]);
    if (name && token) this.repo = new Repo(name, token);
    await this.load();
    if (this.repo) void this.syncNow();
    setInterval(() => { if (!document.hidden) void this.syncNow(); }, 30_000);
    addEventListener("focus", () => void this.syncNow());
    addEventListener("online", () => void this.syncNow());
    document.addEventListener("visibilitychange", () => void this.syncNow());
  }

  async connect(name: string, token: string) {
    const repo = new Repo(name.trim().replace(/^https:\/\/github\.com\//, "").replace(/(\.git)?\/?$/, ""), token.trim());
    await repo.check();
    if (this.state.repo && this.state.repo !== repo.name && (await store.list()).length)
      throw new Error(`This device already holds notes from ${this.state.repo}. Move or delete them before connecting another repo.`);
    await secret.set("repo", repo.name);
    await secret.set("token", token.trim());
    this.repo = repo;
    this.state.repo = repo.name;
    this.changed();
    await this.syncNow();
  }
  async signOut() {
    for (const s of ["token", "repo", "password"]) await secret.del(s);
    location.reload();
  }

  /** Reads files that changed on disk, whoever changed them. */
  private async load() {
    const seen = new Set<string>();
    let dirty = false;
    for (const f of await store.list()) {
      seen.add(f.path);
      const old = this.pages.get(f.path);
      if (f.path === "pins.json") { this.pins = await this.readPins(); continue; }
      if (!f.path.endsWith(".md") || (old && old.mtime === f.mtime && old.size === f.size)) continue;
      const text = await store.read(f.path).then(utf8).catch(() => null);
      if (text === null) continue; // not valid text: leave the file alone
      const { meta, body } = parsePage(text);
      this.pages.set(f.path, { path: f.path, meta, body, title: titleOf(f.path, meta), mtime: f.mtime, size: f.size, todos: parseTodos(body) });
      dirty = true;
    }
    for (const p of this.pages.keys()) if (!seen.has(p)) { this.pages.delete(p); dirty = true; }
    if (dirty) this.changed();
  }
  private readPins = async (): Promise<string[]> => {
    try { const p = JSON.parse(utf8(await store.read("pins.json"))); return Array.isArray(p) ? p.filter((x) => typeof x === "string") : []; }
    catch { return []; }
  };

  syncSoon() { clearTimeout(this.timer); this.timer = setTimeout(() => void this.syncNow(), 3000); }
  syncNow(): Promise<void> {
    this.running ??= this.syncOnce().finally(() => { this.running = undefined; });
    return this.running;
  }
  private async syncOnce() {
    try {
      await this.do(() => this.load());
      if (!this.repo) return;
      this.status = { ...this.status, state: "syncing" }; this.changed();
      const pulled = await sync(store, this.repo, this.state, deviceName, (f) => this.do(f));
      await savedState.set(JSON.stringify(this.state));
      if (pulled.length) await this.do(() => this.load());
      this.status = { state: "idle", at: Date.now() };
    } catch (e) {
      this.status = { ...this.status, state: navigator.onLine && !(e instanceof TypeError) ? "error" : "offline", message: e instanceof Error ? e.message : String(e) };
    }
    this.changed();
  }

  private async put(path: string, text: string) {
    if (!safePath(path)) throw new Error("That page name can't be used.");
    await store.write(path, bytes(text));
  }
  private readText = (path: string) => store.read(path).then(utf8, () => "");

  /** Saves an edited body. `was` is the text the edit started from, so a change that arrived meanwhile is merged, not lost. */
  saveBody(path: string, body: string, was: string) {
    return this.do(async () => {
      const now = parsePage(await this.readText(path));
      const next = now.body === was ? body : merge(body, was, now.body, "mine").text;
      await this.put(path, writePage(now.meta, rollRepeats(next, today())));
      await this.load(); this.syncSoon();
    });
  }
  saveMeta(path: string, patch: Meta) {
    return this.do(async () => {
      const now = parsePage(await this.readText(path));
      await this.put(path, writePage({ ...now.meta, ...patch }, now.body));
      await this.load(); this.syncSoon();
    });
  }
  changeTodo(path: string, t: Todo, change: Partial<Todo>) {
    return this.do(async () => {
      const now = parsePage(await this.readText(path));
      const body = editTodo(now.body, t, change, today());
      if (body !== null) await this.put(path, writePage(now.meta, body));
      await this.load(); this.syncSoon();
    });
  }
  addTodo(path: string, t: Partial<Todo> & { text: string }) {
    return this.do(async () => {
      const now = parsePage(await this.readText(path));
      const meta = path === "inbox/to-dos.md" && !now.meta.title ? { title: "To-dos" } : now.meta;
      const body = now.body.trimEnd(), last = body.split("\n").at(-1) ?? "";
      const gap = !body ? "" : /^\s*[-*+] \[/.test(last) ? "\n" : "\n\n";
      await this.put(path, writePage(meta, `${body}${gap}${formatTodo({ done: false, ...t })}\n`));
      await this.load(); this.syncSoon();
    });
  }
  create(dir: string, title: string, meta: Meta = {}, body = "") {
    return this.do(async () => {
      const path = freePath(dir, title, (p) => this.pages.has(p));
      await this.put(path, writePage({ ...meta, title }, body));
      await this.load(); this.syncSoon();
      return path;
    });
  }

  /** Moves a page with its Claude tab and subpages, and fixes links that point at them. */
  move(path: string, dir: string) {
    return this.do(async () => {
      if (dir === childDir(path) || dir.startsWith(childDir(path))) throw new Error("A page can't go inside itself.");
      const all = (await store.list()).map((f) => f.path);
      const page = this.pages.get(path)!;
      const to = freePath(dir, page.title, (p) => all.includes(p) || all.some((x) => x.startsWith(childDir(p))));
      const map = new Map<string, string>([[path, to]]);
      if (all.includes(claudeTab(path))) map.set(claudeTab(path), claudeTab(to));
      for (const p of all) if (p.startsWith(childDir(path))) map.set(p, childDir(to) + p.slice(childDir(path).length));
      // Copy first and delete last, so a crash leaves a duplicate instead of a hole.
      for (const [a, b] of map) await store.write(b, await store.read(a));
      if (!to.startsWith("trash/")) for (const p of all.filter((p) => p.endsWith(".md"))) {
        const file = map.get(p) ?? p, text = await this.readText(file);
        const next = text.replace(/\]\(<?\/([^)>\s]+)>?\)/g, (m, x) => (map.has(x) ? `](/${map.get(x)})` : m));
        if (next !== text) await store.write(file, bytes(next));
      }
      for (const a of map.keys()) await store.remove(a);
      if (this.pins.some((p) => map.has(p))) await this.writePins(this.pins.map((p) => map.get(p) ?? p));
      await this.load(); this.syncSoon();
      return to;
    });
  }
  async trash(path: string) {
    await this.saveMeta(path, { from: path.slice(0, path.lastIndexOf("/") + 1) });
    if (this.pins.includes(path)) await this.togglePin(path);
    return this.move(path, "trash/");
  }
  async restore(path: string) {
    const from = String(this.pages.get(path)?.meta.from ?? "notes/");
    const to = await this.move(path, /^(projects|notes|inbox)\//.test(from) && from.endsWith("/") ? from : "notes/");
    await this.saveMeta(to, { from: undefined });
    return to;
  }
  emptyTrash() {
    return this.do(async () => {
      for (const f of await store.list()) if (f.path.startsWith("trash/")) await store.remove(f.path);
      await this.load(); this.syncSoon();
    });
  }

  private async writePins(p: string[]) { this.pins = p; await store.write("pins.json", bytes(JSON.stringify(p, null, 2) + "\n")); this.changed(); }
  togglePin(path: string) {
    return this.do(async () => {
      await this.writePins(this.pins.includes(path) ? this.pins.filter((p) => p !== path) : [...this.pins, path]);
      this.syncSoon();
    });
  }

  /** Saves an image (shrunk) or PDF and returns its link. */
  async addFile(file: File): Promise<string> {
    let data = new Uint8Array(await file.arrayBuffer()), ext = "";
    if (file.type === "application/pdf") ext = "pdf";
    else if (file.type === "image/gif") ext = "gif"; // shrinking would freeze it
    else if (file.type.startsWith("image/")) {
      const img = await createImageBitmap(file);
      const k = Math.min(1, 2000 / Math.max(img.width, img.height));
      const c = new OffscreenCanvas(Math.round(img.width * k), Math.round(img.height * k));
      c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
      const small = await c.convertToBlob({ type: "image/webp", quality: 0.85 });
      data = new Uint8Array(await small.arrayBuffer()); ext = small.type.split("/")[1];
    } else throw new Error("Only images and PDFs are stored here. Put other files in Google Drive and paste the link.");
    if (data.length > MAX_FILE) throw new Error("That's over 10 MB. Put it in Google Drive and paste the link.");
    const path = `files/${(await blobSha(data)).slice(0, 16)}.${ext}`;
    await store.write(path, data);
    this.syncSoon();
    return `/${path}`;
  }

  async importNotion(zip: File) {
    const { files, skipped } = await convertNotion(openExport(new Uint8Array(await zip.arrayBuffer())));
    return this.do(async () => {
      const have = new Set((await store.list()).map((f) => f.path));
      let added = 0;
      for (const [path, data] of files) {
        if (!safePath(path)) { skipped.push(`${path} (name not allowed)`); continue; }
        if (have.has(path)) { if (!path.startsWith("files/")) skipped.push(`${path} (already here, left as it was)`); continue; }
        await store.write(path, data);
        if (path.endsWith(".md")) added++;
      }
      await this.load(); this.syncSoon();
      return { added, skipped };
    });
  }

  claudeEdits(): Promise<Commit[]> { return this.repo ? this.repo.commits({ author: CLAUDE.email, count: 50 }) : Promise.resolve([]); }
  async undoEdit(c: Commit) {
    await this.syncNow();
    const stuck = await this.do(() => undo(store, this.repo!, c));
    await this.syncNow();
    return stuck;
  }

  // Lookups
  list = (dir: string) => [...this.pages.values()].filter((p) => isPage(p.path) && p.path.startsWith(dir));
  children = (dir: string) => this.list(dir).filter((p) => !p.path.slice(dir.length).includes("/")).sort((a, b) => a.title.localeCompare(b.title));
  live = () => [...this.pages.values()].filter((p) => p.path !== "README.md" && !p.path.startsWith("trash/"));
  todos = () => this.live().filter((p) => isPage(p.path)).flatMap((p) => p.todos.map((t) => ({ ...t, page: p })));
  search(q: string) {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    return this.live().flatMap((p) => {
      const title = p.title.toLowerCase(), all = `${title}\n${Object.values(p.meta).join(" ")}\n${p.body}`.toLowerCase();
      if (!words.every((w) => all.includes(w))) return [];
      const text = plain(p.body), at = text.toLowerCase().indexOf(words[0]);
      const snippet = at < 0 ? "" : text.slice(Math.max(0, at - 30), at + 90).trim();
      return [{ page: p, snippet, score: (title.startsWith(q.toLowerCase()) ? 4 : 0) + (words.every((w) => title.includes(w)) ? 2 : 0) }];
    }).sort((a, b) => b.score - a.score || b.page.mtime - a.page.mtime).slice(0, 40);
  }
}
export const attic = new Attic();
export function useAttic() { useSyncExternalStore(attic.subscribe, attic.snapshot); return attic; }

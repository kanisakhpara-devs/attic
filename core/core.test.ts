import { beforeEach, expect, test } from "vitest";
import { CLAUDE, MovedError, type Changes, type Commit, type Repo, type Tree, blobSha, bytes, utf8 } from "./github";
import { appendLog, freePath, parsePage, plain, safePath, setSummary, slug, writePage } from "./page";
import { type Store, emptyState, sync, undo } from "./sync";
import { editTodo, findMarks, nextDue, parseTodos, rollRepeats } from "./todo";

class MemStore implements Store {
  files = new Map<string, { data: Uint8Array; mtime: number }>();
  clock = 1000;
  put(p: string, s: string, mtime = ++this.clock) { this.files.set(p, { data: bytes(s), mtime }); }
  text = (p: string) => (this.files.has(p) ? utf8(this.files.get(p)!.data) : undefined);
  async list() { return [...this.files].map(([path, f]) => ({ path, mtime: f.mtime, size: f.data.length })); }
  async read(p: string) { const f = this.files.get(p); if (!f) throw new Error("missing"); return f.data; }
  async write(p: string, d: Uint8Array) { this.files.set(p, { data: d, mtime: ++this.clock }); }
  async remove(p: string) { this.files.delete(p); }
}
class FakeRepo {
  blobs = new Map<string, Uint8Array>(); log: (Commit & { tree: Tree })[] = []; beforeCommit?: () => Promise<void>;
  head = async () => this.log.at(-1)?.sha ?? null;
  start = async (t: string) => this.add(new Map([["README.md", bytes(t)]]), "me", 0);
  tree = async (sha: string) => ({ ...this.log.find((c) => c.sha === sha)!.tree });
  blob = async (sha: string) => this.blobs.get(sha)!;
  commits = async ({ path }: { path?: string }) => [...this.log].reverse()
    .filter((c) => !path || c.tree[path] !== this.log.find((x) => x.sha === c.parent)?.tree[path]).slice(0, 1);
  async commit(parent: string, steps: { changes: Changes; message: string }[]) {
    const hook = this.beforeCommit; this.beforeCommit = undefined; await hook?.();
    if ((await this.head()) !== parent) throw new MovedError();
    let sha = parent;
    for (const s of steps) sha = await this.add(s.changes, "me", Date.now(), s.message);
    return sha;
  }
  async add(ch: Changes, author: string, date: number, message = "") {
    const prev = this.log.at(-1), tree = { ...prev?.tree };
    for (const [p, d] of ch) if (d) { const s = await blobSha(d); this.blobs.set(s, d); tree[p] = s; } else delete tree[p];
    const sha = `c${this.log.length}`;
    this.log.push({ sha, parent: prev?.sha, date: new Date(date).toISOString(), author, message, tree });
    return sha;
  }
  edit = (p: string, s: string | null, author = "me", date = 0) => this.add(new Map([[p, s === null ? null : bytes(s)]]), author, date);
  text = (p: string) => { const s = this.log.at(-1)!.tree[p]; return s && utf8(this.blobs.get(s)!); };
}
let a: MemStore, b: MemStore, repo: FakeRepo, sa = emptyState(), sb = emptyState();
const goA = () => sync(a, repo as unknown as Repo, sa, "laptop");
const goB = () => sync(b, repo as unknown as Repo, sb, "phone");
beforeEach(() => { a = new MemStore(); b = new MemStore(); repo = new FakeRepo(); sa = emptyState(); sb = emptyState(); });

test("edits and deletes travel between devices", async () => {
  a.put("notes/x.md", "one"); await goA(); await goB();
  expect(b.text("notes/x.md")).toBe("one");
  b.put("notes/x.md", "two"); await goB(); await goA();
  expect(a.text("notes/x.md")).toBe("two");
  a.files.delete("notes/x.md"); await goA(); await goB();
  expect(b.text("notes/x.md")).toBeUndefined();
});
test("different parts of a page merge", async () => {
  a.put("p.md", "1\n2\n3\n4\n5"); await goA(); await goB();
  a.put("p.md", "A\n2\n3\n4\n5"); b.put("p.md", "1\n2\n3\n4\nB"); await goA(); await goB(); await goA();
  expect(a.text("p.md")).toBe("A\n2\n3\n4\nB"); expect(b.text("p.md")).toBe("A\n2\n3\n4\nB");
});
test("Kanishq beats Claude on a clash, even when Claude is newer", async () => {
  a.put("p.md", "old"); await goA();
  await repo.edit("p.md", "claude", CLAUDE.name, 9e12); a.put("p.md", "mine"); await goA();
  expect(a.text("p.md")).toBe("mine"); expect(repo.text("p.md")).toBe("mine");
});
test("newest device wins and the older text stays in history", async () => {
  a.put("p.md", "old"); await goA();
  await repo.edit("p.md", "phone, newer", "me", 9e12); a.put("p.md", "laptop, older"); await goA();
  expect(a.text("p.md")).toBe("phone, newer"); expect(repo.text("p.md")).toBe("phone, newer");
  const kept = await Promise.all(repo.log.map((c) => c.tree["p.md"] && utf8(repo.blobs.get(c.tree["p.md"])!)));
  expect(kept).toContain("laptop, older");
});
test("an edit beats a delete, both ways", async () => {
  a.put("p.md", "v1"); a.put("q.md", "v1"); await goA();
  a.files.delete("p.md"); await repo.edit("p.md", "v2");
  a.put("q.md", "v2"); await repo.edit("q.md", null); await goA();
  expect(a.text("p.md")).toBe("v2"); expect(repo.text("q.md")).toBe("v2");
});
test("a wiped folder is restored, never pushed as deletes", async () => {
  a.put("p.md", "keep"); await goA(); a.files.clear(); await goA();
  expect(a.text("p.md")).toBe("keep"); expect(repo.text("p.md")).toBe("keep");
});
test("retries when the repo moves mid-sync", async () => {
  a.put("p.md", "p"); await goA(); a.put("q.md", "q");
  repo.beforeCommit = async () => { await repo.edit("r.md", "r"); }; await goA();
  expect(repo.text("q.md")).toBe("q"); expect(a.text("r.md")).toBe("r");
});
test("typing during a sync is not overwritten", async () => {
  a.put("p.md", "1\n2\n3"); await goA(); await repo.edit("p.md", "1\n2\nremote");
  const read = a.read.bind(a); let n = 0;
  a.read = async (p) => { if (p === "p.md" && ++n === 1) a.put(p, "typed\n2\n3"); return read(p); };
  await goA(); expect(a.text("p.md")).toBe("typed\n2\n3");
  await goA(); expect(a.text("p.md")).toBe("typed\n2\nremote"); expect(repo.text("p.md")).toBe("typed\n2\nremote");
});
test("undo reverts Claude and keeps later edits", async () => {
  a.put("p.md", "1\n2\n3\n4\n5"); await goA();
  await repo.edit("p.md", "claude\n2\n3\n4\n5", CLAUDE.name); const c = repo.log.at(-1)!; await goA();
  a.put("p.md", "claude\n2\n3\n4\nmine");
  expect(await undo(a, repo as unknown as Repo, c)).toEqual([]); expect(a.text("p.md")).toBe("1\n2\n3\n4\nmine");
  a.put("p.md", "rewritten"); expect(await undo(a, repo as unknown as Repo, c)).toEqual(["p.md"]);
  expect(a.text("p.md")).toBe("rewritten");
});
test("to-dos parse, edit and repeat", () => {
  const body = "- [ ] Water plants ⏫ 🔁 every week 📅 2026-12-20\n  - [x] fill can\n- [x] done\n```\n- [ ] code\n```";
  const t = parseTodos(body);
  expect(t.map((x) => x.text)).toEqual(["Water plants", "fill can", "done"]);
  expect(t[0]).toMatchObject({ priority: "high", repeat: "week", due: "2026-12-20", done: false });
  const ticked = editTodo(body, t[0], { done: true }, "2026-12-29")!;
  expect(ticked.split("\n").slice(0, 4)).toEqual([
    "- [ ] Water plants ⏫ 🔁 every week 📅 2027-01-03", "  - [ ] fill can", "- [x] Water plants ⏫ 📅 2026-12-20", "  - [x] fill can"]);
  expect(rollRepeats(ticked, "2026-12-29")).toBe(ticked);
  expect(editTodo("changed", t[0], { done: true }, "2026-12-29")).toBeNull();
  expect(nextDue("2027-01-31", "month", "2027-01-31")).toBe("2027-02-28");
  expect(nextDue("2027-01-01", "weekday", "2027-01-01")).toBe("2027-01-04");
});
test("marks are found in place, and previews lose the symbols", () => {
  const t = "Print ⏫ 🔁 every week 📅 2026-12-29 now";
  expect(findMarks(t).map((m) => t.slice(m.from, m.to))).toEqual(["📅 2026-12-29", "🔁 every week", "⏫"]);
  expect(findMarks(t)[2].priority).toBe("high"); expect(findMarks("Plain 2026-12-29")).toEqual([]);
  expect(plain("## Plan\n\n- [ ] Print **it** ⏫ 📅 2026-12-29\n\n| Part | Count |\n| --- | --- |\n| Motor | 2 |\n\nSee [Tests](/projects/a.md), snake_case - ok"))
    .toBe("Plan Print it 2026-12-29 Part Count Motor 2 See Tests, snake_case - ok");
});
test("pages, paths and Claude's log", () => {
  const p = writePage({ title: "A: b", deadline: "2027-01-01" }, "hi\n");
  expect(parsePage(p)).toEqual({ meta: { title: "A: b", deadline: "2027-01-01" }, body: "hi\n" });
  expect(parsePage("---\n: [bad\n---\nx").body).toContain("bad");
  expect(slug("Con")).toBe("page-con"); expect(freePath("notes/", "Hi!", (x) => x === "notes/hi.md")).toBe("notes/hi-2.md");
  for (const bad of ["../x.md", "/x.md", "a//b.md", "C:\\x", ".git/config", "a/ .md/", "a:b.md"]) expect(safePath(bad)).toBe(false);
  expect(safePath(`projects/${"a-long-page-name/".repeat(60)}x.md`)).toBe(true); expect(safePath("a/".repeat(1200) + "x.md")).toBe(false);
  let log = appendLog("", "first", "2026-12-29"); log = appendLog(log, "second", "2026-12-30"); log = setSummary(log, "Short.");
  expect(log).toBe("## Summary\nShort.\n\n## Log\n- 2026-12-29: first\n- 2026-12-30: second\n");
});
test("the real GitHub client works against its API, and refuses public repos", async () => {
  const { FakeGitHub } = await import("./github.fake"), { Repo: Real } = await import("./github");
  const gh = new FakeGitHub(), real = new Real("me/data", "t", gh.fetch), s = emptyState();
  a.put("notes/x.md", "hello"); a.files.set("files/p.png", { data: new Uint8Array([0, 255, 1]), mtime: 1 });
  await sync(a, real, s, "laptop"); await sync(b, real, sb, "phone");
  expect(b.text("notes/x.md")).toBe("hello"); expect([...(await b.read("files/p.png"))]).toEqual([0, 255, 1]); expect(b.text("README.md")).toContain("Attic data");
  gh.isPrivate = false; await expect(real.check()).rejects.toThrow("public");
});

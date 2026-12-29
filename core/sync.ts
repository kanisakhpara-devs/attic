import { diff3Merge } from "node-diff3";
import { type Changes, type Commit, CLAUDE, MovedError, type Repo, type Tree, blobSha, bytes, isText, utf8 } from "./github";
import { safePath } from "./page";

export type FileInfo = { path: string; mtime: number; size: number };
export interface Store {
  list(): Promise<FileInfo[]>;
  read(path: string): Promise<Uint8Array>;
  write(path: string, data: Uint8Array): Promise<void>;
  remove(path: string): Promise<void>;
}
export type SyncState = { commit?: string; base: Tree; seen: Record<string, { mtime: number; size: number; sha: string }> };
export const emptyState = (): SyncState => ({ base: {}, seen: {} });

export const README = `# Attic data

Written by the Attic app and by Claude. Pages are markdown files.

- \`projects/\`, \`notes/\`, \`inbox/\`: pages. \`x.md\` is a page, \`x/\` holds its subpages.
- \`x.claude.md\`: Claude's notes for \`x.md\`, with a Summary and a Log. Only add to the Log, never rewrite it.
- \`claude/general.md\`: Claude's notes that belong to no page.
- \`files/\`: images and small files. \`trash/\`: deleted pages.
- To-dos: \`- [ ] Text ⏫ 🔁 every week 📅 2027-01-04\` (⏫ high, 🔼 medium, 🔽 low).
- Claude's commits use the author name "Claude", so Attic can list and undo them.
`;

/** Three-way merge. Parts only one side changed are combined; where both changed, the winner's part is kept. */
export function merge(mine: string, base: string, theirs: string, winner: "mine" | "theirs"): { text: string; clash: boolean } {
  let clash = false;
  const out: string[] = [];
  for (const r of diff3Merge(mine.split("\n"), base.split("\n"), theirs.split("\n"), { excludeFalseConflicts: true })) {
    if (r.ok) out.push(...r.ok);
    else if (r.conflict) { clash = true; out.push(...(winner === "mine" ? r.conflict.a : r.conflict.b)); }
  }
  return { text: out.join("\n"), clash };
}

async function scan(store: Store, state: SyncState) {
  const files = new Map<string, FileInfo>();
  const shas: Tree = {};
  for (const f of await store.list()) {
    if (!safePath(f.path)) continue;
    const s = state.seen[f.path];
    const sha = s && s.mtime === f.mtime && s.size === f.size ? s.sha : await blobSha(await store.read(f.path));
    state.seen[f.path] = { mtime: f.mtime, size: f.size, sha };
    files.set(f.path, f);
    shas[f.path] = sha;
  }
  for (const p of Object.keys(state.seen)) if (!files.has(p)) delete state.seen[p];
  return { files, shas };
}

/** Brings the local folder and the repo together. Returns the paths that changed locally. */
export async function sync(store: Store, repo: Repo, state: SyncState, device: string,
  lock: <T>(f: () => Promise<T>) => Promise<T> = (f) => f()): Promise<string[]> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const head = (await repo.head()) ?? (await repo.start(README));
    const remote = head === state.commit ? { ...state.base }
      : Object.fromEntries(Object.entries(await repo.tree(head)).filter(([p]) => safePath(p)));
    const { files, shas: local } = await scan(store, state);
    // An empty folder means lost data, not "delete everything". Download it all again.
    const base = files.size === 0 ? {} : state.base;

    const push: Changes = new Map(), losers: Changes = new Map(), pull: Changes = new Map();
    for (const path of new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(remote)])) {
      const l = local[path], b = base[path], r = remote[path];
      if (l === r) continue;
      if (l === b) { pull.set(path, r ? await repo.blob(r) : null); continue; }
      if (r === b) { push.set(path, l ? await store.read(path) : null); continue; }
      if (!l) { pull.set(path, await repo.blob(r)); continue; } // an edit beats a delete
      const mine = await store.read(path);
      if (!r) { push.set(path, mine); continue; }

      const theirs = await repo.blob(r);
      const [last] = await repo.commits({ path });
      // Kanishq beats Claude. Between two of Kanishq's own devices, the newest edit wins.
      const winner = !last || last.author === CLAUDE.name || files.get(path)!.mtime >= Date.parse(last.date) ? "mine" : "theirs";
      let result = winner === "mine" ? mine : theirs, clash = true;
      if (isText(path)) {
        const m = merge(utf8(mine), b ? utf8(await repo.blob(b)) : "", utf8(theirs), winner);
        result = bytes(m.text); clash = m.clash;
      }
      if (clash && winner === "theirs") losers.set(path, mine); // goes into history before being replaced
      push.set(path, result);
      pull.set(path, result);
    }

    let commit = head;
    if (push.size) {
      const steps = [{ changes: push, message: `Sync from ${device}` }];
      if (losers.size) steps.unshift({ changes: losers, message: `Older version from ${device}, kept in history` });
      try { commit = await repo.commit(head, steps); }
      catch (e) { if (e instanceof MovedError) continue; throw e; }
    }

    const next: Tree = { ...remote };
    for (const [p, data] of push) if (data) next[p] = await blobSha(data); else delete next[p];
    const changed: string[] = [];
    for (const [path, data] of pull) await lock(async () => {
      // If the file was edited while we were syncing, leave it: the next sync merges it.
      const now = await store.read(path).then(blobSha, () => undefined);
      if (now !== local[path]) { if (base[path]) next[path] = base[path]; else delete next[path]; return; }
      if (data) await store.write(path, data); else if (now) await store.remove(path);
      changed.push(path);
    });
    // Skipped files have an old base, so forget the commit to compare against the real repo next time.
    state.commit = changed.length === pull.size ? commit : undefined;
    state.base = next;
    return changed;
  }
  throw new Error("The repo kept changing while syncing. It will try again shortly.");
}

/** Undoes one of Claude's commits without touching later edits. Returns the files it could not undo. */
export async function undo(store: Store, repo: Repo, c: Commit): Promise<string[]> {
  if (!c.parent) return ["the first save"];
  const [before, after] = await Promise.all([repo.tree(c.parent), repo.tree(c.sha)]);
  const stuck: string[] = [];
  for (const path of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (before[path] === after[path] || !safePath(path)) continue;
    const now = await store.read(path).catch(() => undefined);
    const nowSha = now && (await blobSha(now));
    if (nowSha === before[path]) continue;
    if (nowSha === after[path]) {
      if (before[path]) await store.write(path, await repo.blob(before[path])); else await store.remove(path);
    } else if (now && before[path] && after[path] && isText(path)) {
      const m = merge(utf8(now), utf8(await repo.blob(after[path])), utf8(await repo.blob(before[path])), "mine");
      if (m.clash) stuck.push(path); else await store.write(path, bytes(m.text));
    } else stuck.push(path);
  }
  return stuck;
}

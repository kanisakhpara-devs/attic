export type Changes = Map<string, Uint8Array | null>; // null deletes the file
export type Edits = Map<string, Uint8Array | null | { sha: string }>; // { sha } reuses a file already in the repo
export type Tree = Record<string, string>; // path -> git blob sha
export type Commit = { sha: string; parent?: string; date: string; author: string; message: string };
export const CLAUDE = { name: "Claude", email: "claude@attic.invalid" };

export class MovedError extends Error {}
export class GitHubError extends Error { constructor(public status: number, message: string) { super(message); } }

export const utf8 = (b: Uint8Array) => new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(b);
export const bytes = (s: string) => new TextEncoder().encode(s);
export const isText = (p: string) => /\.(md|json|txt|csv)$/.test(p);

export async function blobSha(b: Uint8Array): Promise<string> {
  const head = bytes(`blob ${b.length}\0`);
  const all = new Uint8Array(head.length + b.length);
  all.set(head); all.set(b, head.length);
  return [...new Uint8Array(await crypto.subtle.digest("SHA-1", all))].map((x) => x.toString(16).padStart(2, "0")).join("");
}
function toBase64(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
const fromBase64 = (s: string) => Uint8Array.from(atob(s.replace(/\s/g, "")), (c) => c.charCodeAt(0));

export class Repo {
  constructor(public name: string, private token: string, private http: typeof fetch = (...a) => fetch(...a)) {
    if (!/^[\w.-]+\/[\w.-]+$/.test(name)) throw new Error("The repo should look like username/repo-name.");
  }

  private async call(method: string, path: string, body?: unknown): Promise<any> {
    const r = await this.http(`https://api.github.com${path}`, {
      method, cache: "no-store",
      headers: {
        authorization: `Bearer ${this.token}`, accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28", "user-agent": "attic",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!r.ok) {
      const msg = await r.json().then((j: any) => j.message, () => r.statusText);
      throw new GitHubError(r.status, `GitHub said: ${msg} (${r.status})`);
    }
    return r.status === 204 ? null : r.json();
  }
  private at = (p: string) => `/repos/${this.name}${p}`;

  /** Refuses public repos, so notes can't be published by accident. */
  async check(): Promise<void> {
    const r = await this.call("GET", this.at(""));
    if (!r.private) throw new Error("That repo is public. Attic only uses private repos.");
  }

  async head(): Promise<string | null> {
    try { return (await this.call("GET", this.at("/git/ref/heads/main"))).object.sha; }
    catch (e) { if (e instanceof GitHubError && (e.status === 409 || e.status === 404)) return null; throw e; }
  }

  /** GitHub can't take normal commits in an empty repo, so the first file goes in this way. */
  async start(readme: string): Promise<string> {
    const r = await this.call("PUT", this.at("/contents/README.md"),
      { message: "Start Attic", content: toBase64(bytes(readme)), branch: "main" });
    return r.commit.sha;
  }

  async tree(commit: string): Promise<Tree> {
    const r = await this.call("GET", this.at(`/git/trees/${commit}?recursive=1`));
    if (r.truncated) throw new Error("The repo has too many files for GitHub to list at once."); // never sync from a partial list
    return Object.fromEntries(r.tree.filter((e: any) => e.type === "blob").map((e: any) => [e.path, e.sha]));
  }

  async blob(sha: string): Promise<Uint8Array> {
    return fromBase64((await this.call("GET", this.at(`/git/blobs/${sha}`))).content);
  }

  /** Reads many text files with few requests. */
  async texts(shas: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const [owner, name] = this.name.split("/");
    for (let i = 0; i < shas.length; i += 100) {
      const part = shas.slice(i, i + 100);
      const q = part.map((s, n) => `b${n}: object(oid: "${s}") { ... on Blob { text isTruncated } }`).join("\n");
      const r = await this.call("POST", "/graphql", {
        query: `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${q} } }`,
        variables: { owner, name },
      });
      if (!r.data?.repository) throw new Error(`GitHub said: ${r.errors?.[0]?.message ?? "no data"}`);
      for (const [n, sha] of part.entries()) {
        const b = r.data.repository[`b${n}`];
        out.set(sha, b && !b.isTruncated && b.text != null ? b.text : utf8(await this.blob(sha)));
      }
    }
    return out;
  }

  /** When each path last changed, as of a commit. */
  async edited(commit: string, paths: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>(), [owner, name] = this.name.split("/");
    for (let i = 0; i < paths.length; i += 50) {
      const part = paths.slice(i, i + 50);
      const q = part.map((p, n) => `h${n}: history(first: 1, path: ${JSON.stringify(p)}) { nodes { committedDate } }`).join("\n");
      const r = await this.call("POST", "/graphql", {
        query: `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { object(oid: "${commit}") { ... on Commit { ${q} } } } }`,
        variables: { owner, name },
      });
      const found = r.data?.repository?.object;
      if (!found) throw new Error(`GitHub said: ${r.errors?.[0]?.message ?? "no data"}`);
      part.forEach((p, n) => { const d = found[`h${n}`]?.nodes[0]?.committedDate; if (d) out.set(p, d); });
    }
    return out;
  }

  /** Commits on top of `parent`. Throws MovedError if someone else got there first. Never force-pushes. */
  async commit(parent: string, steps: { changes: Edits; message: string }[], author?: typeof CLAUDE): Promise<string> {
    let at = parent;
    for (const { changes, message } of steps) {
      const tree = [];
      for (const [path, data] of changes) {
        const entry = { path, mode: "100644", type: "blob" };
        if (!data) tree.push({ ...entry, sha: null });
        else if ("sha" in data) tree.push({ ...entry, sha: data.sha });
        else if (isText(path)) tree.push({ ...entry, content: utf8(data) });
        else tree.push({ ...entry, sha: (await this.call("POST", this.at("/git/blobs"), { content: toBase64(data), encoding: "base64" })).sha });
      }
      const base = (await this.call("GET", this.at(`/git/commits/${at}`))).tree.sha;
      const t = await this.call("POST", this.at("/git/trees"), { base_tree: base, tree });
      at = (await this.call("POST", this.at("/git/commits"), { message, tree: t.sha, parents: [at], author })).sha;
    }
    try { await this.call("PATCH", this.at("/git/refs/heads/main"), { sha: at, force: false }); }
    catch (e) { if (e instanceof GitHubError && (e.status === 422 || e.status === 409)) throw new MovedError(); throw e; }
    return at;
  }

  async commits(opts: { path?: string; author?: string; count?: number } = {}): Promise<Commit[]> {
    const q = new URLSearchParams({ sha: "main", per_page: String(opts.count ?? 1) });
    if (opts.path) q.set("path", opts.path);
    if (opts.author) q.set("author", opts.author);
    return (await this.call("GET", this.at(`/commits?${q}`))).map((c: any) => ({
      sha: c.sha, parent: c.parents[0]?.sha, date: c.commit.author.date, author: c.commit.author.name, message: c.commit.message,
    }));
  }
}

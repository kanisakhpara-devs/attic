import { type Tree, blobSha, bytes, utf8 } from "./github";

/** A small stand-in for GitHub's API, for tests. */
export class FakeGitHub {
  blobs = new Map<string, Uint8Array>();
  trees = new Map<string, Tree>();
  commits = new Map<string, { tree: string; parent?: string; author: { name: string; date: string }; message: string }>();
  main?: string;
  isPrivate = true;
  beforeMove?: () => Promise<void>;
  private n = 0;

  private async keep(b: Uint8Array) { const s = await blobSha(b); this.blobs.set(s, b); return s; }
  private newTree(t: Tree) { const id = `t${++this.n}`; this.trees.set(id, t); return id; }
  private newCommit(tree: string, parent: string | undefined, message: string, author = "me") {
    const id = `c${++this.n}`;
    this.commits.set(id, { tree, parent, message, author: { name: author, date: new Date().toISOString() } });
    return id;
  }
  files = () => (this.main ? this.trees.get(this.commits.get(this.main)!.tree)! : {});
  text = (p: string) => { const s = this.files()[p]; return s ? utf8(this.blobs.get(s)!) : undefined; };
  async edit(path: string, text: string) {
    this.main = this.newCommit(this.newTree({ ...this.files(), [path]: await this.keep(bytes(text)) }), this.main, "outside edit");
  }

  fetch = (async (url: string, init: RequestInit) => {
    const { pathname, searchParams } = new URL(url), body = init.body ? JSON.parse(String(init.body)) : {};
    const ok = (j: unknown) => Response.json(j), no = (status: number) => Response.json({ message: "no" }, { status });
    const p = pathname.replace(/^\/repos\/[^/]+\/[^/]+/, ""), id = p.split("/").at(-1)!;
    const at = `${init.method} ${p}`;
    if (at === "GET ") return ok({ private: this.isPrivate });
    if (at === "GET /git/ref/heads/main") return this.main ? ok({ object: { sha: this.main } }) : no(409);
    if (at.startsWith("PUT /contents/")) { await this.edit(id, utf8(Uint8Array.from(atob(body.content), (c) => c.charCodeAt(0)))); return ok({ commit: { sha: this.main } }); }
    if (at.startsWith("GET /git/trees/")) return ok({ tree: Object.entries(this.trees.get(this.commits.get(id)?.tree ?? id)!).map(([path, sha]) => ({ path, sha, type: "blob" })) });
    if (at.startsWith("GET /git/blobs/")) return ok({ content: btoa(String.fromCharCode(...this.blobs.get(id)!)) });
    if (at === "POST /git/blobs") return ok({ sha: await this.keep(Uint8Array.from(atob(body.content), (c) => c.charCodeAt(0))) });
    if (at.startsWith("GET /git/commits/")) return ok({ tree: { sha: this.commits.get(id)!.tree } });
    if (at === "POST /git/trees") {
      const t = { ...this.trees.get(body.base_tree)! };
      for (const e of body.tree) if (e.content !== undefined) t[e.path] = await this.keep(bytes(e.content)); else if (e.sha === null) { if (!t[e.path]) return no(422); delete t[e.path]; } else t[e.path] = e.sha;
      return ok({ sha: this.newTree(t) });
    }
    if (at === "POST /git/commits") return ok({ sha: this.newCommit(body.tree, body.parents[0], body.message, body.author?.name) });
    if (at === "PATCH /git/refs/heads/main") {
      const hook = this.beforeMove; this.beforeMove = undefined; await hook?.();
      if (body.force !== false || this.commits.get(body.sha)!.parent !== this.main) return no(422);
      this.main = body.sha; return ok({});
    }
    if (at === "GET /commits") return ok([...this.commits].reverse().slice(0, Number(searchParams.get("per_page"))).map(([sha, c]) => ({ sha, parents: c.parent ? [{ sha: c.parent }] : [], commit: c })));
    if (at === "POST /graphql") {
      const repository: Record<string, unknown> = {}, object: Record<string, unknown> = {};
      for (const [, k, path] of body.query.matchAll(/(h\d+): history\(first: 1, path: "([^"]+)"\)/g)) {
        const at = (c?: string) => c && this.trees.get(this.commits.get(c)!.tree)![path];
        let c = /object\(oid: "(\w+)"\) \{ \.\.\. on Commit/.exec(body.query)![1];
        while (this.commits.get(c)!.parent && at(c) === at(this.commits.get(c)!.parent)) c = this.commits.get(c)!.parent!;
        object[k] = { nodes: [{ committedDate: this.commits.get(c)!.author.date }] }; repository.object = object;
      }
      for (const [, k, sha] of body.query.matchAll(/(b\d+): object\(oid: "(\w+)"\)/g)) repository[k] = { text: utf8(this.blobs.get(sha)!), isTruncated: false };
      return ok({ data: { repository } });
    }
    return no(404);
  }) as unknown as typeof fetch;
}

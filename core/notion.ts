import { unzipSync } from "fflate";
import { blobSha, bytes, utf8 } from "./github";
import { type Meta, STATUSES, freePath, slug, writePage } from "./page";

export const MAX_FILE = 10 * 1024 * 1024;
const ID = / ?([0-9a-f]{32})(?=(\.\w+)?$)/;
const strip = (s: string) => s.replace(ID, "");
const FIELDS: Record<string, keyof Meta> = { status: "status", area: "area", deadline: "deadline", "next step": "next", with: "with" };

/** Opens an export zip. Notion often puts more zips inside. */
export function openExport(zip: Uint8Array): Map<string, Uint8Array> {
  const out = new Map<string, Uint8Array>();
  for (const [name, data] of Object.entries(unzipSync(zip))) {
    if (name.endsWith("/")) continue;
    if (/\.zip$/i.test(name)) for (const [n, d] of openExport(data)) out.set(n, d);
    else out.set(name.replace(/\\/g, "/"), data);
  }
  return out;
}

function isoDate(s: string): string | undefined {
  const t = /^[A-Z][a-z]+ \d{1,2}, \d{4}/.exec(s)?.[0] ?? /^\d{4}-\d{2}-\d{2}/.exec(s)?.[0];
  const d = t ? new Date(`${t} UTC`) : undefined;
  return d && !isNaN(+d) ? d.toISOString().slice(0, 10) : undefined;
}

/** Turns a Notion "Markdown & CSV" export into Attic files. */
export async function convertNotion(entries: Map<string, Uint8Array>): Promise<{ files: Map<string, Uint8Array>; skipped: string[] }> {
  const files = new Map<string, Uint8Array>(), skipped: string[] = [], moved = new Map<string, string>();
  const names = [...entries.keys()].sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b));
  const dirs = new Map<string, string>(); // Notion folder -> Attic folder
  const taken = new Set<string>();

  const folder = (dir: string): string => {
    if (!dir) return "notes/";
    if (!dirs.has(dir)) {
      const cut = dir.lastIndexOf("/"), name = strip(dir.slice(cut + 1)), parent = folder(dir.slice(0, Math.max(cut, 0)));
      // The Projects database becomes Attic's Projects. Wrapper folders from the zip itself add nothing.
      const top = /^projects$/i.test(name) ? "projects/" : /^(Export-|Private & Shared$)/.test(name) ? parent : `${parent}${slug(name)}/`;
      dirs.set(dir, top);
    }
    return dirs.get(dir)!;
  };
  const split = (n: string) => { const i = n.lastIndexOf("/"); return [n.slice(0, Math.max(i, 0)), n.slice(i + 1)]; };

  for (const n of names) {
    const [dir, file] = split(n);
    if (file.endsWith(".md")) {
      const p = freePath(folder(dir), strip(file.slice(0, -3)), (x) => taken.has(x));
      taken.add(p); moved.set(n, p);
      dirs.set(n.slice(0, -3), p.replace(/\.md$/, "/"));                 // folder named with the id
      if (!dirs.has(strip(n.slice(0, -3)))) dirs.set(strip(n.slice(0, -3)), p.replace(/\.md$/, "/")); // or without it
    } else if (!file.endsWith(".csv")) {
      const data = entries.get(n)!;
      if (data.length > MAX_FILE) { skipped.push(`${n} (over 10 MB, keep it in Google Drive)`); continue; }
      const p = `files/${(await blobSha(data)).slice(0, 16)}.${(file.split(".").pop() ?? "bin").toLowerCase().replace(/[^a-z0-9]/g, "") || "bin"}`;
      moved.set(n, p); files.set(p, data);
    }
  }
  // Databases export as a table plus one page per row. The rows carry everything, so the table becomes a list of links.
  for (const n of names.filter((n) => n.endsWith(".csv") && !n.endsWith("_all.csv"))) {
    const [dir, file] = split(n), title = strip(file.slice(0, -4)), home = dirs.get(n.slice(0, -4)) ?? dirs.get(strip(n.slice(0, -4)));
    if (home === "projects/") { moved.set(n, ""); continue; }
    const rows = names.filter((m) => m.endsWith(".md") && home && moved.get(m)!.startsWith(home) && !moved.get(m)!.slice(home.length).includes("/"));
    const p = home && !taken.has(home.replace(/\/$/, ".md")) ? home.replace(/\/$/, ".md") : freePath(folder(dir), title, (x) => taken.has(x));
    taken.add(p); moved.set(n, p);
    const body = rows.length ? rows.map((m) => `- [${strip(split(m)[1].slice(0, -3))}](</${moved.get(m)}>)`).join("\n") + "\n"
      : "```csv\n" + utf8(entries.get(n)!).replace(/^\uFEFF/, "").trimEnd() + "\n```\n";
    files.set(p, bytes(writePage({ title }, body)));
  }

  for (const n of names.filter((n) => n.endsWith(".md"))) {
    const [dir, file] = split(n), path = moved.get(n)!;
    let text = utf8(entries.get(n)!).replace(/\r\n/g, "\n");
    const meta: Meta = { title: strip(file.slice(0, -3)) };
    const h1 = /^# (.*)\n+/.exec(text);
    if (h1) { meta.title = h1[1].trim() || meta.title; text = text.slice(h1[0].length); }
    if (path.startsWith("projects/") && !path.slice(9).includes("/")) {
      const head = /^((?:[^\n:]{1,40}: [^\n]*\n)+)(?:\n|$)/.exec(text);
      if (head) {
        const rest = head[1].trimEnd().split("\n").filter((l) => {
          const [, k, v] = /^([^:]+): (.*)$/.exec(l)!, key = FIELDS[k.toLowerCase()];
          const value = key === "deadline" ? isoDate(v) : v.trim();
          if (!key || !value || (key === "status" && !STATUSES.includes(value))) return true;
          meta[key] = value; return false;
        });
        text = `${rest.length ? `${rest.join("\n")}\n\n` : ""}${text.slice(head[0].length).trimStart()}`;
      }
      meta.status ||= "Idea";
    }
    text = text.replace(/\]\(([^)\s]+)\)/g, (whole, url: string) => {
      if (/^[a-z]+:/i.test(url)) return whole;
      let rel: string;
      try { rel = decodeURIComponent(url); } catch { return whole; }
      const parts = dir ? dir.split("/") : [];
      for (const s of rel.split("/")) if (s === "..") parts.pop(); else if (s !== ".") parts.push(s);
      const to = moved.get(parts.join("/"));
      return to ? `](</${to}>)` : whole;
    });
    files.set(path, bytes(writePage(meta, text)));
  }
  return { files, skipped };
}

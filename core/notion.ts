import { unzipSync } from "fflate";
import { blobSha, bytes, utf8 } from "./github";
import { type Meta, STATUSES, freePath, slug, writePage } from "./page";
import { formatTodo } from "./todo";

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

/** Splits an exported page into its title, the properties of a database row, and the rest. */
function openPage(data: Uint8Array) {
  let text = utf8(data).replace(/\r\n/g, "\n");
  const h1 = /^# (.*)\n+/.exec(text);
  if (h1) text = text.slice(h1[0].length);
  const head = /^((?:[^\n:]{1,40}: [^\n]*\n)+)(?:\n|$)/.exec(text.endsWith("\n") ? text : `${text}\n`);
  const props = head ? head[1].trimEnd().split("\n").map((l) => /^([^:]+): (.*)$/.exec(l)!.slice(1) as [string, string]) : [];
  return { title: h1?.[1].trim(), text, props, rest: head ? text.slice(head[0].length).trimStart() : text };
}
const DONE = /^done$/i, DUE = /^(due|due date|deadline|date)$/i;

/** Turns a Notion "Markdown & CSV" export into Attic files. */
export async function convertNotion(entries: Map<string, Uint8Array>): Promise<{ files: Map<string, Uint8Array>; skipped: string[] }> {
  const files = new Map<string, Uint8Array>(), skipped: string[] = [], moved = new Map<string, string>();
  const names = [...entries.keys()].sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b));
  const dirs = new Map<string, string>(); // Notion folder -> Attic folder
  const taken = new Set<string>(), asTodo = new Set<string>();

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

  // A database is a table, often with a page of the same name that only links to it.
  const tables = new Map<string, string>(); // name without the extension -> csv
  for (const n of names) if (n.endsWith("_all.csv")) tables.set(n.slice(0, -8), n);
  for (const n of names) if (n.endsWith(".csv") && !n.endsWith("_all.csv")) tables.set(n.slice(0, -4), n);
  const isTable = (n: string) => n.endsWith(".md") && tables.has(n.slice(0, -3));

  for (const n of names) {
    const [dir, file] = split(n);
    if (isTable(n)) continue;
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
  // Databases become a list of links to their rows, which carry everything. A folder left without a page of its own gets one too.
  const folders = new Set(names.filter((n) => n.endsWith(".md")).map((n) => split(n)[0]).filter((d) => d && !/(^|\/)(Export-[^/]*|Private & Shared)$/.test(d)));
  const lists = [...tables.keys()];
  for (const d of folders) if (!lists.some((t) => t === d || strip(t) === strip(d))) lists.push(d);
  for (const base of lists) {
    const csv = tables.get(base), [dir, last] = split(base), title = strip(last), home = dirs.get(base) ?? dirs.get(strip(base));
    const from = [csv, `${base}.csv`, `${base}_all.csv`, `${base}.md`].filter((x) => x !== undefined);
    if (home === "projects/" || (!csv && home && taken.has(home.replace(/\/$/, ".md")))) continue;
    const rows = names.filter((m) => m.endsWith(".md") && home && moved.get(m)?.startsWith(home) && !moved.get(m)!.slice(home.length).includes("/"));
    const table = csv ? utf8(entries.get(csv)!).replace(/^\uFEFF/, "").trim() : "";
    if (!rows.length && !table.includes("\n")) { skipped.push(`${title} (an empty table)`); continue; }
    const p = home && !taken.has(home.replace(/\/$/, ".md")) ? home.replace(/\/$/, ".md") : freePath(folder(dir), title, (x) => taken.has(x));
    taken.add(p); for (const x of from) if (!moved.has(x) || isTable(x)) moved.set(x, p);
    // A database with a Done tick is a to-do list. Rows that hold nothing else become plain to-dos without a page.
    const open = rows.map((m) => ({ m, ...openPage(entries.get(m)!) }));
    if (open.length && open.every((o) => o.props.some(([k, v]) => DONE.test(k) && /^(yes|no)$/i.test(v)))) {
      const lines = open.map(({ m, title: t, props, rest }) => {
        const due = props.find(([k]) => DUE.test(k)), name = t || strip(split(m)[1].slice(0, -3));
        const more = rest.trim() || props.some(([k, v]) => v.trim() && !DONE.test(k) && !(DUE.test(k) && isoDate(v))) || names.some((x) => moved.get(x)?.startsWith(moved.get(m)!.replace(/\.md$/, "/")));
        const text = more ? `[${name}](</${moved.get(m)}>)` : name;
        if (!more) { moved.set(m, p); asTodo.add(m); }
        return formatTodo({ text, done: props.some(([k, v]) => DONE.test(k) && /^yes$/i.test(v)), due: due && isoDate(due[1]) });
      });
      files.set(p, bytes(writePage({ title }, `${lines.join("\n")}\n`)));
      continue;
    }
    const body = rows.length ? open.map((o) => `- [${o.title || strip(split(o.m)[1].slice(0, -3))}](</${moved.get(o.m)}>)`).join("\n") + "\n" : `\`\`\`csv\n${table}\n\`\`\`\n`;
    files.set(p, bytes(writePage({ title }, body)));
  }

  for (const n of names.filter((n) => n.endsWith(".md") && !asTodo.has(n) && !isTable(n))) {
    const [dir, file] = split(n), path = moved.get(n)!;
    const page = openPage(entries.get(n)!), meta: Meta = { title: page.title || strip(file.slice(0, -3)) };
    let text = page.text;
    if (path.startsWith("projects/") && !path.slice(9).includes("/")) {
      if (page.props.length) {
        const rest = page.props.filter(([k, v]) => {
          const key = FIELDS[k.toLowerCase()];
          const value = key === "deadline" ? isoDate(v) : v.trim();
          if (!key || !value || (key === "status" && !STATUSES.includes(value))) return true;
          meta[key] = value; return false;
        }).map((l) => l.join(": "));
        text = `${rest.length ? `${rest.join("\n")}\n\n` : ""}${page.rest}`;
      }
      meta.status ||= "Idea";
    }
    text = text.replace(/<aside>\n+([\s\S]*?)\n+<\/aside>/g, (_, x: string) => x.split("\n").map((l) => `> ${l}`.trimEnd()).join("\n")); // Notion's callouts
    // Notion cuts long file names, which can leave one bracket open, so a page link runs to its .md
    text = text.replace(/\]\(((?:(?!\]\()\S)*?\.(?:md|csv)(?=\))|(?:[^()\s]|\([^()\s]*\))+)\)/g, (whole, url: string) => {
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

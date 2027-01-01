import { parse, stringify } from "yaml";

// A page is a markdown file. "x.md" is the page, "x.claude.md" its Claude tab, "x/" its subpages.
export type Meta = Record<string, unknown> & {
  title?: string; icon?: string; status?: string; area?: string;
  deadline?: string; next?: string; with?: string;
};
export const STATUSES = ["Idea", "Planning", "Building", "Ongoing", "Paused", "Done"];
/** A project with no status, or one Attic doesn't know, counts as an idea. */
export const statusOf = (m: Meta) => (STATUSES.includes(m.status ?? "") ? m.status! : "Idea");
export const isIdea = (m: Meta) => statusOf(m) === "Idea";
export const isWorking = (m: Meta) => !["Idea", "Done"].includes(statusOf(m));
export const CLAUDE_GENERAL = "claude/general.md";

const FRONT = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;

export function parsePage(text: string): { meta: Meta; body: string } {
  const m = FRONT.exec(text);
  if (!m) return { meta: {}, body: text };
  try {
    const meta = parse(m[1], { schema: "failsafe" });
    if (meta && typeof meta === "object" && !Array.isArray(meta))
      return { meta, body: text.slice(m[0].length).replace(/^\r?\n/, "") };
  } catch { /* broken header: show the raw file so nothing is hidden or lost */ }
  return { meta: {}, body: text };
}

export function writePage(meta: Meta, body: string): string {
  const clean = Object.fromEntries(Object.entries(meta).filter(([, v]) => v !== "" && v != null));
  return Object.keys(clean).length ? `---\n${stringify(clean, { lineWidth: 0 })}---\n\n${body}` : body;
}

export const isPage = (p: string) => p.endsWith(".md") && !p.endsWith(".claude.md") && p !== "README.md" && !p.startsWith("claude/");
export const claudeTab = (p: string) => p.replace(/(\.claude)?\.md$/, ".claude.md");
export const childDir = (p: string) => p.replace(/\.md$/, "/");
export const titleOf = (path: string, meta: Meta) =>
  String(meta.title || (path === CLAUDE_GENERAL ? "Claude's notes" : "") || path.split("/").pop()!.replace(/(\.claude)?\.md$/, ""));

/** The words of a page without its markdown symbols, for search previews. */
export const plain = (md: string) => md
  .replace(/^\s*(`{3,}|~{3,}).*$/gm, "").replace(/^\s*\|?[\s:|-]*-{3}[\s:|-]*$/gm, "")
  .replace(/^\s*(#{1,6}|>|[-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/gm, "")
  .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\*\*|__|~~|`/g, "").replace(/\s*\|\s*/g, " ")
  .replace(/\s*(⏫|🔼|🔽|🔁|📅)/gu, "").replace(/\s+/g, " ").trim();

export function slug(title: string): string {
  const s = title.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  return !s || /^(con|prn|aux|nul|com\d|lpt\d)$/.test(s) ? `page-${s || "untitled"}` : s;
}
export function freePath(dir: string, title: string, taken: (p: string) => boolean): string {
  const s = slug(title);
  for (let n = 1; ; n++) {
    const p = `${dir}${s}${n > 1 ? `-${n}` : ""}.md`;
    if (!taken(p)) return p;
  }
}

// Paths come from GitHub and from Claude, so check them before they touch a disk.
export const safePath = (p: string) =>
  p.length < 2000 && // Android and GitHub stop at 4096 bytes
  !/[\\:*?"<>|\u0000-\u001f]/.test(p) &&
  p.split("/").every((s) => s !== "" && !s.startsWith(".") && !/[. ]$/.test(s));

/** Adds a dated entry to the Log of a Claude tab. Existing entries are never touched. */
export function appendLog(text: string, entry: string, date: string): string {
  const line = `- ${date}: ${entry.trim().replace(/\r?\n/g, "\n  ")}`;
  const base = text.trimEnd() || "## Summary\n\n## Log";
  return `${/^## Log\s*$/m.test(base) ? base : `${base}\n\n## Log`}\n${line}\n`;
}
/** Replaces only the Summary section, leaving the Log alone. */
export function setSummary(text: string, summary: string): string {
  const at = text.search(/^## Log\s*$/m);
  const log = at < 0 ? `${text.trim() ? `## Log\n${text.trim()}` : "## Log"}\n` : text.slice(at);
  return `## Summary\n${summary.trim().replace(/^## Log\s*$/gm, "### Log")}\n\n${log}`;
}

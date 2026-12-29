// To-dos are plain markdown checkboxes. Details use the same marks as Obsidian Tasks:
//   - [ ] Buy wire ⏫ 🔁 every week 📅 2027-01-04
export type Priority = "high" | "medium" | "low";
export type Repeat = "day" | "weekday" | "week" | "month";
export type Todo = {
  line: number; raw: string; depth: number; done: boolean;
  text: string; due?: string; priority?: Priority; repeat?: Repeat;
};
const ITEM = /^(\s*)([-*+]|\d+[.)]) \[([ xX])\] (.*)$/;
const MARK: Record<Priority, string> = { high: "⏫", medium: "🔼", low: "🔽" };
const DUE = /\s*📅\s*(\d{4}-\d{2}-\d{2})/u;
const REP = /\s*🔁\s*every (day|weekday|week|month)\b/u;
const PRI = /\s*(⏫|🔼|🔽)/u;

/** Where the first date, repeat and priority marks sit in a to-do's text, so the editor can show them as labels. */
export function findMarks(text: string): { from: number; to: number; due?: string; repeat?: string; priority?: Priority }[] {
  return [DUE, REP, PRI].flatMap((re, i) => {
    const m = re.exec(text);
    if (!m) return [];
    const to = m.index + m[0].length, from = to - m[0].trimStart().length;
    return [{ from, to, ...(i === 0 ? { due: m[1] } : i === 1 ? { repeat: m[1] } : { priority: (Object.keys(MARK) as Priority[]).find((k) => MARK[k] === m[1]) }) }];
  });
}

export function parseTodos(body: string): Todo[] {
  const out: Todo[] = [];
  let fence = "";
  body.split("\n").forEach((raw, line) => {
    const f = /^\s*(```+|~~~+)/.exec(raw)?.[1];
    if (f) { if (!fence) fence = f; else if (f.startsWith(fence)) fence = ""; return; }
    const m = !fence && ITEM.exec(raw.replace(/\r$/, ""));
    if (!m) return;
    const rest = m[4];
    const mark = PRI.exec(rest)?.[1];
    out.push({
      line, raw, depth: m[1].length, done: m[3] !== " ",
      text: rest.replace(DUE, "").replace(REP, "").replace(PRI, "").trim(),
      due: DUE.exec(rest)?.[1],
      repeat: REP.exec(rest)?.[1] as Repeat | undefined,
      priority: (Object.keys(MARK) as Priority[]).find((k) => MARK[k] === mark),
    });
  });
  return out;
}

export function formatTodo(t: Pick<Todo, "text" | "done" | "due" | "priority" | "repeat">, indent = 0): string {
  return `${" ".repeat(indent)}- [${t.done ? "x" : " "}] ${t.text.replace(/\s*\n\s*/g, " ")}` +
    (t.priority ? ` ${MARK[t.priority]}` : "") + (t.repeat ? ` 🔁 every ${t.repeat}` : "") + (t.due ? ` 📅 ${t.due}` : "");
}

export function nextDue(due: string | undefined, repeat: Repeat, today: string): string {
  const start = due ?? today;
  const [y, m, d] = start.split("-").map(Number);
  for (let n = 1; ; n++) {
    let date: Date;
    if (repeat === "month") {
      const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
      date = new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))); // the 31st becomes the 30th or 28th
    } else date = new Date(Date.UTC(y, m - 1, d + n * (repeat === "week" ? 7 : 1)));
    if (repeat === "weekday" && [0, 6].includes(date.getUTCDay())) continue;
    const iso = date.toISOString().slice(0, 10);
    if (iso > today) return iso;
  }
}

/** Ticked repeating to-dos become done, with a fresh copy above. Safe to run on every save. */
export function rollRepeats(body: string, today: string): string {
  const lines = body.split("\n");
  const todos = parseTodos(body);
  for (const t of todos.filter((t) => t.done && t.repeat).reverse()) {
    let end = t.line + 1;
    while (end < lines.length && lines[end].trim() && /^\s*/.exec(lines[end])![0].length > t.depth) end++;
    const kids = lines.slice(t.line + 1, end).map((l) => l.replace(/^(\s*(?:[-*+]|\d+[.)]) )\[[xX]\]/, "$1[ ]"));
    const fresh = formatTodo({ ...t, done: false, due: nextDue(t.due, t.repeat!, today) }, t.depth);
    lines.splice(t.line, 1, fresh, ...kids, formatTodo({ ...t, repeat: undefined }, t.depth));
  }
  return lines.join("\n");
}

/** Replaces one to-do line. Returns null if the page changed underneath, so the wrong line is never edited. */
export function editTodo(body: string, t: Todo, change: Partial<Todo>, today: string): string | null {
  const lines = body.split("\n");
  if (lines[t.line] !== t.raw) return null;
  lines[t.line] = formatTodo({ ...t, ...change }, t.depth);
  return rollRepeats(lines.join("\n"), today);
}

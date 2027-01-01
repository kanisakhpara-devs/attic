import { useEffect, useState } from "react";
import type { Commit } from "../core/github";
import { CLAUDE_GENERAL, type Meta, STATUSES, childDir, claudeTab, isIdea, isPage, isWorking, statusOf } from "../core/page";
import type { Priority, Repeat, Todo } from "../core/todo";
import type { Nav, Target } from "./App";
import { type Page, attic, today, useAttic, when } from "./attic";
import { Editor } from "./Editor";
import { Icon } from "./Icon";
import { Loft } from "./Loft";
import { setPassword } from "./lock";
import { ACCENTS, AREAS, type Theme, applyLook, look, tape } from "./look";
import { where } from "./Palette";

type Common = {
  nav: Nav; run: <T>(p: Promise<T>) => Promise<T | undefined>; notify: (m: string) => void;
  create: (dir: string, meta?: Meta) => Promise<void>; pickPage: () => Promise<Page | null>;
};
const isProject = (p: string) => /^projects\/[^/]+\.md$/.test(p);

const ago = (ms: number) => {
  const m = Math.round((Date.now() - ms) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

// ---------- To-dos

type Item = Todo & { page: Page };
function TodoRow({ t, nav, run, showPage }: { t: Item; nav: Nav; run: Common["run"]; showPage: boolean }) {
  const [edit, setEdit] = useState(false);
  const set = (c: Partial<Todo>) => void run(attic.changeTodo(t.page.path, t, c));
  return (
    <li className="todo" style={{ paddingInlineStart: showPage ? 0 : Math.min(t.depth, 8) * 10 }}>
      <input type="checkbox" checked={t.done} aria-label={t.text} onChange={() => set({ done: !t.done })} />
      <div>
        <button className="text" aria-expanded={edit} onClick={() => setEdit(!edit)}>{t.text || "Untitled"}</button>
        <small>
          {t.due && <span className={`chip${!t.done && t.due < today() ? " late" : ""}`}>{when(t.due)}</span>}
          {t.priority && <span className={`chip pri ${t.priority}`}>{t.priority}</span>}
          {t.repeat && <span className="chip">every {t.repeat}</span>}
          {showPage && <button onClick={(e) => nav({ view: "page", path: t.page.path }, e.ctrlKey)}>{t.page.title}</button>}
        </small>
        {edit && <TodoForm t={t} label="Save" submit={(c) => { set(c); setEdit(false); }} />}
      </div>
    </li>
  );
}
function TodoForm({ t, label, submit, pages }: { t?: Todo; label: string; submit: (c: Partial<Todo> & { text: string }, page: string) => void; pages?: boolean }) {
  return (
    <form className="todo-form" onSubmit={(e) => {
      e.preventDefault();
      const d = new FormData(e.currentTarget), text = String(d.get("text")).trim();
      if (!text) return;
      submit({ text, due: String(d.get("due")) || undefined, priority: (String(d.get("priority")) || undefined) as Priority | undefined, repeat: (String(d.get("repeat")) || undefined) as Repeat | undefined }, String(d.get("page") ?? ""));
      if (!t) e.currentTarget.reset();
    }}>
      <input name="text" aria-label="To-do" placeholder="Add a to-do" defaultValue={t?.text} required />
      <input name="due" type="date" aria-label="Due date" defaultValue={t?.due} />
      <select name="priority" aria-label="Priority" defaultValue={t?.priority ?? ""}><option value="">No priority</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option></select>
      <select name="repeat" aria-label="Repeat" defaultValue={t?.repeat ?? ""}><option value="">Doesn't repeat</option><option value="day">Every day</option><option value="weekday">Every weekday</option><option value="week">Every week</option><option value="month">Every month</option></select>
      {pages && <select name="page" aria-label="Page"><option value="inbox/to-dos.md">Inbox</option>{attic.children("projects/").map((p) => <option key={p.path} value={p.path}>{p.title}</option>)}</select>}
      <button className="primary">{label}</button>
    </form>
  );
}
const rank = { high: 0, medium: 1, low: 3 };
const byDue = (a: Item, b: Item) => (a.due ?? "9999").localeCompare(b.due ?? "9999") || (a.priority ? rank[a.priority] : 2) - (b.priority ? rank[b.priority] : 2);

export function Todos({ nav, run }: Common) {
  const a = useAttic(), [by, setBy] = useState<"due" | "page">("due"), [done, setDone] = useState(false), [limit, setLimit] = useState(200);
  const all = a.todos().filter((t) => t.done === done), t0 = today();
  const week = new Date(Date.parse(t0) + 7 * 864e5).toISOString().slice(0, 10);
  const groups: [string, Item[]][] = done ? [["Done", all]] : by === "page"
    ? [...Map.groupBy(all, (t) => t.page)].map(([p, l]) => [p.title, l] as [string, Item[]]).sort((x, y) => x[0].localeCompare(y[0]))
    : (["Late", "Today", "Next 7 days", "Later", "No date"].map((name) => [name, all.filter((t) => name === (!t.due ? "No date" : t.due < t0 ? "Late" : t.due === t0 ? "Today" : t.due <= week ? "Next 7 days" : "Later")).sort(byDue)]) as [string, Item[]][]);
  let left = limit;
  return (
    <section className="view">
      <header><h1>To-dos</h1><div className="switch" role="group" aria-label="Show">
        <button aria-pressed={!done && by === "due"} onClick={() => { setDone(false); setBy("due"); }}>By date</button>
        <button aria-pressed={!done && by === "page"} onClick={() => { setDone(false); setBy("page"); }}>By page</button>
        <button aria-pressed={done} onClick={() => setDone(true)}>Done</button></div></header>
      <TodoForm label="Add" pages submit={(t, page) => void run(attic.addTodo(page, t))} />
      {groups.filter(([, l]) => l.length).map(([name, l]) => {
        const show = l.slice(0, Math.max(0, left)); left -= l.length;
        return show.length ? <section key={name}><h2>{name}</h2><ul className="todos">{show.map((t) => <TodoRow key={`${t.page.path}:${t.line}:${t.raw}`} t={t} nav={nav} run={run} showPage={by === "due" || done} />)}</ul></section> : null;
      })}
      {left < 0 && <button onClick={() => setLimit(limit + 200)}>Show more</button>}
      {!all.length && <p className="empty">{done ? "Nothing ticked off yet." : "Nothing to do. Suspicious."}</p>}
    </section>
  );
}

// ---------- Today

export function Today({ nav, run }: Common) {
  const a = useAttic();
  const soon = new Date(Date.parse(today()) + 3 * 864e5).toISOString().slice(0, 10);
  const due = a.todos().filter((t) => !t.done && t.due && t.due <= soon).sort(byDue);
  const active = a.children("projects/").filter((p) => ["Planning", "Building", "Ongoing"].includes(p.meta.status ?? ""))
    .sort((x, y) => (x.meta.deadline ?? "9999").localeCompare(y.meta.deadline ?? "9999"));
  const late = due.filter((t) => t.due! < today()).length, now = due.filter((t) => t.due === today()).length;
  const count = [late && `${late} late`, now && `${now} due today`].filter(Boolean).join(", ") || "Nothing due today";
  const recent = a.live().filter((p) => isPage(p.path)).sort((x, y) => y.mtime - x.mtime).slice(0, 8);
  return (
    <section className="view">
      <Loft title={new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })} line={count}>
        {active.length ? <><ul className="boxes">{active.slice(0, 6).map((p) => (
          <li key={p.path} style={{ "--tape": tape(p.meta.area) } as React.CSSProperties}><button onClick={(e) => nav({ view: "page", path: p.path }, e.ctrlKey)}>
            <b>{p.title}</b>{p.meta.next && <span>{p.meta.next}</span>}<small>{p.meta.deadline ? `Due ${when(p.meta.deadline)}` : p.meta.status}</small></button></li>))}</ul>
          {active.length > 6 && <button className="more" onClick={() => nav({ view: "projects" })}>{active.length - 6} more in Projects</button>}</>
          : <p>Projects marked Planning, Building or Ongoing get a box up here.</p>}
      </Loft>
      <section><h2>Due soon</h2>{due.length ? <ul className="todos">{due.map((t) => <TodoRow key={`${t.page.path}:${t.line}:${t.raw}`} t={t} nav={nav} run={run} showPage />)}</ul> : <p className="empty">Nothing due for the next three days. Go outside.</p>}</section>
      <section><h2>Recently edited</h2><PageRows pages={recent} nav={nav} /></section>
    </section>
  );
}
const PageRows = ({ pages, nav }: { pages: Page[]; nav: Nav }) => (
  <ul className="rows">{pages.map((p) => <li key={p.path}><button onClick={(e) => nav({ view: "page", path: p.path }, e.ctrlKey)}><span>{p.title}</span><small>{where(p)}</small><small className="end">{ago(p.mtime)}</small></button></li>)}</ul>
);

// ---------- Projects

export function Projects({ nav, run, create, only }: Common & { only: "projects" | "working" | "ideas" }) {
  const a = useAttic();
  const [asBoard, setBoard] = useState(localStorage.getItem("projects") === "board"), board = asBoard && only !== "ideas"; // one status needs no board
  const shown = { projects: () => true, working: isWorking, ideas: isIdea }[only], statuses = only === "working" ? STATUSES.filter((s) => isWorking({ status: s })) : STATUSES;
  const [sort, setSort] = useState<{ key: string; up: boolean }>({ key: "status", up: true });
  const [over, setOver] = useState("");
  const pick = (b: boolean) => { setBoard(b); localStorage.setItem("projects", b ? "board" : "table"); };
  const val = (p: Page) => sort.key === "title" ? p.title.toLowerCase() : sort.key === "status" ? String(STATUSES.indexOf(p.meta.status ?? "Idea")) : String(p.meta[sort.key] ?? "\uffff").toLowerCase();
  const pages = a.children("projects/").filter((p) => shown(p.meta)).sort((x, y) => val(x).localeCompare(val(y)) * (sort.up ? 1 : -1));
  const status = (p: Page) => statusOf(p.meta);
  const cols: [string, string][] = [["title", "Name"], ["status", "Status"], ["area", "Area"], ["deadline", "Deadline"], ["next", "Next step"], ["with", "With"]];
  return (
    <section className="view wide">
      <header><h1>{{ projects: "Projects", working: "Working on", ideas: "Project ideas" }[only]}</h1>{only !== "ideas" && <div className="switch" role="group" aria-label="Layout"><button aria-pressed={!board} onClick={() => pick(false)}>Table</button><button aria-pressed={board} onClick={() => pick(true)}>Board</button></div>}
        <button className="primary" onClick={() => void create("projects/", { status: only === "working" ? "Planning" : "Idea" })}>{only === "ideas" ? "New idea" : "New project"}</button></header>
      {!pages.length ? <p className="empty">{only === "ideas" ? "No ideas waiting. Add one before you forget it." : "No boxes up here yet. Start a project and it gets one."}</p> : board ? (
        <div className="board">{statuses.map((s) => (
          <section key={s} data-over={over === s || undefined} onDragOver={(e) => { e.preventDefault(); setOver(s); }} onDragLeave={() => setOver("")}
            onDrop={(e) => { setOver(""); const p = e.dataTransfer.getData("text/attic"); if (isProject(p)) void run(attic.saveMeta(p, { status: s })); }}>
            <h2>{s}</h2>
            <ul>{pages.filter((p) => status(p) === s).map((p) => (
              <li key={p.path} draggable onDragStart={(e) => e.dataTransfer.setData("text/attic", p.path)}>
                <button onClick={(e) => nav({ view: "page", path: p.path }, e.ctrlKey)}><span><Icon n="box" color={tape(p.meta.area)} />{p.title}</span><small>{[p.meta.area, p.meta.deadline && when(p.meta.deadline)].filter(Boolean).join(", ")}</small></button>
              </li>))}</ul>
          </section>))}</div>
      ) : (
        <div className="scroll"><table><thead><tr>{cols.map(([k, n]) => <th key={k} aria-sort={sort.key === k ? (sort.up ? "ascending" : "descending") : undefined}><button onClick={() => setSort({ key: k, up: sort.key === k ? !sort.up : true })}>{n}{sort.key === k && (sort.up ? " ↑" : " ↓")}</button></th>)}</tr></thead>
          <tbody>{pages.map((p) => <tr key={p.path}><td><button onClick={(e) => nav({ view: "page", path: p.path }, e.ctrlKey)}><Icon n="box" color={tape(p.meta.area)} />{p.title}</button></td>
            <td><select aria-label={`Status of ${p.title}`} value={status(p)} onChange={(e) => void run(attic.saveMeta(p.path, { status: e.target.value }))}>{STATUSES.map((s) => <option key={s}>{s}</option>)}</select></td>
            <td>{p.meta.area}</td><td>{p.meta.deadline && when(p.meta.deadline)}</td><td>{p.meta.next}</td><td>{p.meta.with}</td></tr>)}</tbody></table></div>
      )}
    </section>
  );
}

// ---------- One page

const Field = ({ page, k, label, run, type = "text", list }: { page: Page; k: keyof Meta & string; label: string; run: Common["run"]; type?: string; list?: string }) => (
  <label><span>{label}</span><input key={String(page.meta[k])} type={type} list={list} placeholder="Empty" data-empty={!page.meta[k] || undefined} defaultValue={String(page.meta[k] ?? "")}
    onBlur={(e) => e.target.value !== String(page.meta[k] ?? "") && void run(attic.saveMeta(page.path, { [k]: e.target.value }))}
    onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} /></label>
);

export function PageView({ path, claude, solo, nav, run, create, pickPage, notify, replace }: Common & { path: string; claude?: boolean; solo?: boolean; replace?: (t: Target) => void }) {
  const a = useAttic(), page = a.pages.get(path), [moving, setMoving] = useState(false);
  const file = claude && !solo ? claudeTab(path) : path;
  const open = (p: string, newTab: boolean) => { if (a.pages.has(p)) nav({ view: "page", path: p }, newTab); else notify("That page was moved or deleted."); };
  if (!page && !solo) return <section className="view"><p className="empty">This page isn't here. It may have been moved or deleted, or it hasn't synced to this device yet.</p></section>;
  const kids = a.children(childDir(path));
  const up = path.split("/").slice(0, -1).map((_, i, s) => `${s.slice(0, i + 1).join("/")}.md`).map((p) => a.pages.get(p)).filter((p) => !!p);
  const inTrash = path.startsWith("trash/");
  return (
    <article className="view page">
      {solo ? <header><h1>Claude's notes</h1></header> : page && <>
        <header>
          <p className="crumbs"><button onClick={() => nav(inTrash ? { view: "trash" } : { view: path.split("/")[0] as "notes" })}>{inTrash ? "Trash" : where(page) === "Project" ? "Projects" : where(page) === "Note" ? "Notes" : "Inbox"}</button>
            {up.map((p) => <button key={p.path} onClick={() => nav({ view: "page", path: p.path })}>{p.title}</button>)}</p>
          <div className="tools">
            {inTrash ? <button onClick={() => void run(attic.restore(path)).then((p) => p && replace?.({ view: "page", path: p }))}><Icon n="back" />Restore</button> : <>
              <button className="icon" aria-label="Pin" aria-pressed={a.pins.includes(path)} onClick={() => void run(attic.togglePin(path))}><Icon n="pin" /></button>
              <button className="icon" aria-label="New subpage" title="New subpage" onClick={() => void create(childDir(path))}><Icon n="plus" /></button>
              <button className="icon" aria-label="Open in file viewer" title="Open in file viewer" onClick={() => nav({ view: "files", dir: childDir(path) })}><Icon n="files" /></button>
              <button className="icon" aria-label="Move" title="Move" aria-expanded={moving} onClick={() => setMoving(!moving)}><Icon n="move" /></button>
              <button className="icon" aria-label="Move to trash" title="Move to trash" onClick={() => void run(attic.trash(path)).then(() => replace?.({ view: "today" }))}><Icon n="trash" /></button></>}
          </div>
        </header>
        {moving && <form className="move" onSubmit={(e) => { e.preventDefault(); const d = String(new FormData(e.currentTarget).get("to"));
          void run(attic.move(path, d)).then(async (p) => { setMoving(false); if (!p) return; if (isProject(p) && !page.meta.status) await run(attic.saveMeta(p, { status: "Idea" })); replace?.({ view: "page", path: p }); }); }}>
          <label>Move to<select name="to"><option value="projects/">Projects</option><option value="notes/">Notes</option><option value="inbox/">Inbox</option>
            {a.live().filter((p) => isPage(p.path) && p.path !== path && !p.path.startsWith(childDir(path)) && !p.path.startsWith("inbox/")).sort((x, y) => x.title.localeCompare(y.title)).map((p) => <option key={p.path} value={childDir(p.path)}>Inside {p.title}</option>)}</select></label>
          <button className="primary">Move</button></form>}
        <input key={page.title} className="title" aria-label="Title" defaultValue={page.title === "Untitled" ? "" : page.title} placeholder="Untitled" autoFocus={page.title === "Untitled"}
          onBlur={(e) => { const t = e.target.value.trim(); if (t && t !== page.title) void run(attic.saveMeta(path, { title: t })); }} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
        {isProject(path) && <div className="fields">
          <label><span>Status</span><select value={page.meta.status ?? "Idea"} onChange={(e) => void run(attic.saveMeta(path, { status: e.target.value }))}>{STATUSES.map((s) => <option key={s}>{s}</option>)}</select></label>
          <Field {...{ page, run }} k="area" label="Area" list="areas" /><datalist id="areas">{Object.keys(AREAS).map((x) => <option key={x} value={x} />)}</datalist>
          <Field {...{ page, run }} k="deadline" label="Deadline" type="date" /><Field {...{ page, run }} k="with" label="With" /><Field {...{ page, run }} k="next" label="Next step" />
        </div>}
        <div className="switch" role="group" aria-label="Side of the page"><button aria-pressed={!claude} onClick={() => replace?.({ view: "page", path })}>Page</button><button aria-pressed={!!claude} onClick={() => replace?.({ view: "page", path, claude: true })}>Claude's notes</button></div>
      </>}
      <Editor key={file} path={file} body={a.pages.get(file)?.body ?? ""} label={claude ? "Claude's notes" : page?.title ?? "Page"} onOpen={open} onError={notify} pickPage={pickPage} />
      {!claude && kids.length > 0 && <section><h2>Subpages</h2><PageRows pages={kids} nav={nav} /></section>}
    </article>
  );
}

const ROOTS: Record<string, string> = { projects: "Projects", notes: "Notes", inbox: "Inbox", claude: "Claude", trash: "Trash" };

/** Walks the real folders one level at a time, so it works however deep the subpages go. */
export function Files({ dir, nav, create }: Common & { dir: string }) {
  const a = useAttic(), rows = new Map<string, { page?: Page; claude?: boolean; inside: number }>();
  if (!dir) for (const r of Object.keys(ROOTS)) rows.set(r, { inside: 0 });
  for (const p of a.pages.values()) {
    if (!p.path.startsWith(dir) || p.path === "README.md") continue;
    const rest = p.path.slice(dir.length), cut = rest.indexOf("/"), notes = p.path.endsWith(".claude.md");
    const name = cut < 0 ? rest.replace(/(\.claude)?\.md$/, "") : rest.slice(0, cut), row = rows.get(name) ?? { inside: 0 };
    if (cut >= 0) { if (!notes) row.inside++; } else if (notes) row.claude = true; else row.page = p;
    rows.set(name, row);
  }
  const parts = dir.split("/").filter(Boolean), at = (n: number) => `${parts.slice(0, n + 1).join("/")}/`;
  const nameOf = (d: string) => ROOTS[d.slice(0, -1)] ?? a.pages.get(d.replace(/\/$/, ".md"))?.title ?? d.split("/").at(-2)!;
  const list = dir ? [...rows].sort(([x, r], [y, s]) => (r.page?.title ?? x).localeCompare(s.page?.title ?? y, undefined, { numeric: true })) : [...rows];
  const canAdd = /^(projects|notes|inbox)\//.test(dir), open = (p: Page, e: React.MouseEvent) => nav(p.path === CLAUDE_GENERAL ? { view: "claude" } : { view: "page", path: p.path }, e.ctrlKey);
  return (
    <section className="view files">
      <header><h1>{dir ? nameOf(dir) : "File viewer"}</h1>
        {parts.length > 1 && a.pages.has(dir.replace(/\/$/, ".md")) && <button onClick={(e) => open(a.pages.get(dir.replace(/\/$/, ".md"))!, e)}>Open page</button>}
        {canAdd && <button className="primary" onClick={() => void create(dir, dir === "projects/" ? { status: "Idea" } : undefined)}>{parts.length > 1 ? "New subpage" : "New page"}</button>}</header>
      <p className="crumbs">{[<button key="" onClick={() => nav({ view: "files", dir: "" })}>Attic</button>, ...parts.map((_, n) => <button key={at(n)} aria-current={n === parts.length - 1 ? "location" : undefined} onClick={() => nav({ view: "files", dir: at(n) })}>{nameOf(at(n))}</button>)]}</p>
      {list.length ? <ul className="rows">{list.map(([name, { page, claude, inside }]) => {
        const into = () => nav({ view: "files", dir: `${dir}${name}/` }), folder = !page || inside > 0;
        return <li key={name}>
          <button className="name" onClick={(e) => (page ? open(page, e) : into())}><Icon n={folder ? "files" : "page"} /><span>{page?.title ?? ROOTS[dir + name] ?? name}<small>{name}{page ? ".md" : "/"}</small></span></button>
          {claude && <button className="chip" onClick={(e) => nav({ view: "page", path: `${dir}${name}.md`, claude: true }, e.ctrlKey)}>Claude's notes</button>}
          {page && <small className="end">{ago(page.mtime)}</small>}
          {(folder || canAdd) && <button className="into" aria-label={`Look inside ${page?.title ?? ROOTS[dir + name] ?? name}`} onClick={into}>{inside > 0 ? inside : ""}<Icon n="chevron" /></button>}
        </li>;
      })}</ul> : <p className="empty">{canAdd ? "Nothing inside yet. Add a subpage, and that one can hold its own too." : "Nothing in here."}</p>}
    </section>
  );
}

export function ListView({ dir, title, nav, create }: Common & { dir: string; title: string }) {
  const pages = useAttic().children(dir).sort((x, y) => y.mtime - x.mtime);
  return (
    <section className="view"><header><h1>{title}</h1><button className="primary" onClick={() => void create(dir)}>New note</button></header>
      {pages.length ? <PageRows pages={pages} nav={nav} /> : <p className="empty">{dir === "inbox/" ? "All clear. Quick notes land here until you move them somewhere." : "No notes yet."}</p>}</section>
  );
}

// ---------- Claude's activity, trash, settings

export function Activity({ run, notify }: Common) {
  const [list, setList] = useState<Commit[]>(), [error, setError] = useState(""), [busy, setBusy] = useState("");
  useEffect(() => { attic.claudeEdits().then(setList, (e) => setError(e instanceof Error ? e.message : String(e))); }, []);
  return (
    <section className="view"><header><h1>Claude's activity</h1></header>
      {error ? <p role="alert" className="bad">{error}</p> : !list ? <p className="empty">Loading</p> : !list.length ? <p className="empty">Claude hasn't touched anything yet.</p> : (
        <ul className="rows still">{list.map((c) => <li key={c.sha}><span>{c.message.split("\n")[0]}</span><small className="end">{ago(Date.parse(c.date))}</small>
          <button disabled={!!busy} onClick={() => { setBusy(c.sha); void run(attic.undoEdit(c)).then((stuck) => { setBusy(""); if (stuck) notify(stuck.length ? `Couldn't undo ${stuck.join(", ")}, because it was edited since.` : "Undone."); }); }}>{busy === c.sha ? "Undoing" : "Undo"}</button></li>)}</ul>)}
    </section>
  );
}

export function Trash({ nav, run }: Common) {
  const pages = useAttic().children("trash/"), [sure, setSure] = useState(false);
  return (
    <section className="view"><header><h1>Trash</h1>{pages.length > 0 && (sure ? <><button onClick={() => setSure(false)}>Keep them</button><button className="danger" onClick={() => { setSure(false); void run(attic.emptyTrash()); }}>Delete {pages.length} for good</button></> : <button onClick={() => setSure(true)}>Empty trash</button>)}</header>
      {pages.length ? <PageRows pages={pages} nav={nav} /> : <p className="empty">Nothing thrown out. Deleted pages wait here until you empty it.</p>}</section>
  );
}

export function Settings({ run, notify }: Common) {
  const a = useAttic(), [l, setL] = useState(look()), [report, setReport] = useState<{ added: number; skipped: string[] }>(), [busy, setBusy] = useState(false);
  const set = (c: Partial<typeof l>) => { applyLook(c); setL(look()); };
  return (
    <section className="view settings"><header><h1>Settings</h1></header>
      <section><h2>Look</h2>
        <div className="switch" role="group" aria-label="Theme">{(["system", "light", "dark"] as Theme[]).map((t) => <button key={t} aria-pressed={l.theme === t} onClick={() => set({ theme: t })}>{{ system: "Match device", light: "Light", dark: "Dark" }[t]}</button>)}</div>
        <div className="swatches" role="group" aria-label="Accent colour">{Object.entries(ACCENTS).map(([n, [x, y]]) => <button key={n} aria-label={n} title={n} aria-pressed={l.accent === n} style={{ background: `light-dark(${x}, ${y})` }} onClick={() => set({ accent: n })} />)}</div></section>
      <section><h2>Import from Notion</h2><p>In Notion, export your workspace as Markdown &amp; CSV with private pages and folders for subpages turned on, then choose the zip here. Pages you already have are left alone.</p>
        <label className="button">{busy ? "Importing" : "Choose the zip"}<input type="file" accept=".zip,application/zip" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (!f) return; setBusy(true); void run(attic.importNotion(f)).then((r) => { setBusy(false); if (r) setReport(r); }); }} /></label>
        {report && <div role="status"><p>Added {report.added} pages.</p>{report.skipped.length > 0 && <details><summary>{report.skipped.length} skipped</summary><ul>{report.skipped.map((s) => <li key={s}>{s}</li>)}</ul></details>}</div>}</section>
      <section><h2>App password</h2><form className="inline" onSubmit={(e) => { e.preventDefault(); const f = e.currentTarget, p = String(new FormData(f).get("p")); void run(setPassword(p).then(() => { f.reset(); notify("Password changed."); })); }}>
        <input name="p" type="password" minLength={4} required aria-label="New password" placeholder="New password" autoComplete="new-password" /><button>Change</button></form></section>
      <section><h2>GitHub</h2><p>{a.repo ? `Connected to ${a.repo.name}.` : "Not connected."} {a.status.at && `Last synced ${ago(a.status.at)}.`}</p>
        {a.repo && <button onClick={() => void attic.signOut()}>Sign out on this device</button>}</section>
    </section>
  );
}

import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useState } from "react";
import { CLAUDE_GENERAL, childDir, isIdea, isPage, isWorking, statusOf } from "../core/page";
import { type Page, attic, useAttic } from "./attic";
import { Icon } from "./Icon";
import { tape } from "./look";
import { Palette } from "./Palette";
import { Connect, Unlock } from "./Setup";
import { native, secret } from "./native";
import { Activity, Files, ListView, PageView, Projects, Settings, Today, Todos, Trash } from "./views";

export type Target = { view: "today" | "projects" | "working" | "ideas" | "todos" | "inbox" | "notes" | "claude" | "activity" | "trash" | "settings" } | { view: "files"; dir: string } | { view: "page"; path: string; claude?: boolean };
export type Nav = (t: Target, newTab?: boolean) => void;
type Tabs = { tabs: Target[]; at: number };
const NAMES = { today: "Today", projects: "Projects", working: "Working on", ideas: "Project ideas", todos: "To-dos", inbox: "Inbox", notes: "Notes", claude: "Claude's notes", activity: "Claude's activity", trash: "Trash", settings: "Settings", files: "File viewer" };
const same = (a: Target, b: Target) => a.view === b.view && (a.view !== "page" || a.path === (b as { path: string }).path);

export function App() {
  const [gate, setGate] = useState<"loading" | "connect" | "locked" | "open">("loading");
  const [error, setError] = useState("");
  useEffect(() => {
    void (async () => {
      try {
        await attic.start();
        if (!native) await (await import("./demo")).fill();
        setGate(!native ? "open" : !attic.repo ? "connect" : (await secret.get("password")) ? "locked" : "connect");
      } catch (e) { setError(String(e)); }
    })();
  }, []);
  useEffect(() => {
    if (gate !== "open" || !native) return;
    let left = 0;
    const hidden = () => { if (document.hidden) left = Date.now(); else if (left && Date.now() - left > 5 * 60_000) setGate("locked"); };
    document.addEventListener("visibilitychange", hidden);
    const off = listen("lock", () => setGate("locked"));
    return () => { document.removeEventListener("visibilitychange", hidden); void off.then((f) => f()); };
  }, [gate]);
  useEffect(() => { if (native) { const off = listen("quick-saved", () => void attic.syncNow()); return () => void off.then((f) => f()); } }, []);

  if (error) return <main className="gate"><h1>Attic couldn't start</h1><p role="alert">{error}</p></main>;
  if (gate === "loading") return null;
  if (gate === "connect") return <Connect done={() => setGate("open")} />;
  if (gate === "locked") return <Unlock done={() => setGate("open")} />;
  return <Shell lock={() => setGate("locked")} />;
}

function Shell({ lock }: { lock: () => void }) {
  const a = useAttic();
  const [{ tabs, at }, setTabs] = useState<Tabs>(() => {
    try { const t = JSON.parse(localStorage.getItem("tabs")!) as Tabs; if (t.tabs[t.at]) return { tabs: t.tabs, at: 0 }; } catch { /* first run */ }
    return { tabs: [{ view: "today" }], at: 0 };
  });
  const [drawer, setDrawer] = useState(false), [notice, setNotice] = useState("");
  const [palette, setPalette] = useState<{ pick?: (p: Page | null) => void } | null>(null);
  const [folded, setFolded] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem("folded")!) ?? ["working", "ideas"]; } catch { return ["working", "ideas"]; } });
  const fold = (id: string) => ({
    "aria-expanded": !folded.includes(id), "aria-label": `Show or hide ${NAMES[id as "working"]}`, className: "icon twist",
    onClick: () => { const next = folded.includes(id) ? folded.filter((x) => x !== id) : [...folded, id]; setFolded(next); localStorage.setItem("folded", JSON.stringify(next)); },
  });
  const now = tabs[at];

  // Every move goes through browser history, so the back button works on the phone too.
  const go = useCallback((next: Tabs, replace = false) => {
    setTabs(next); setDrawer(false);
    localStorage.setItem("tabs", JSON.stringify(next));
    history[replace ? "replaceState" : "pushState"](next, "");
  }, []);
  useEffect(() => {
    history.replaceState({ tabs, at }, "");
    const back = (e: PopStateEvent) => { if (e.state?.tabs) setTabs(e.state); };
    addEventListener("popstate", back); return () => removeEventListener("popstate", back);
  }, []);
  const nav: Nav = useCallback((t, newTab) => {
    setPalette(null);
    if (newTab) return go({ tabs: [...tabs, t], at: tabs.length });
    if (same(t, now) && JSON.stringify(t) === JSON.stringify(now)) return setDrawer(false);
    go({ tabs: tabs.map((x, i) => (i === at ? t : x)), at });
  }, [tabs, at, now, go]);
  const close = (i: number) => {
    const rest = tabs.filter((_, n) => n !== i);
    go({ tabs: rest.length ? rest : [{ view: "today" }], at: Math.max(0, Math.min(i < at ? at - 1 : at, rest.length - 1)) });
  };
  const run = useCallback(<T,>(p: Promise<T>) => p.catch((e) => { setNotice(e instanceof Error ? e.message : String(e)); return undefined; }), []);
  const create = useCallback(async (dir: string, meta = {}) => {
    const path = await run(attic.create(dir, "Untitled", meta));
    if (path) nav({ view: "page", path });
  }, [nav, run]);
  const pickPage = useCallback(() => new Promise<Page | null>((done) => setPalette({ pick: (p) => { setPalette(null); done(p); } })), []);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === "k") setPalette((p) => (p ? null : {}));
      else if (k === "t") go({ tabs: [...tabs, { view: "today" }], at: tabs.length });
      else if (k === "w") close(at);
      else if (k === "n") void create("inbox/");
      else if (k === "tab") go({ tabs, at: (at + (e.shiftKey ? tabs.length - 1 : 1)) % tabs.length });
      else return;
      e.preventDefault(); e.stopPropagation();
    };
    addEventListener("keydown", key, true); return () => removeEventListener("keydown", key, true);
  });
  useEffect(() => { if (!notice) return; const t = setTimeout(() => setNotice(""), 8000); return () => clearTimeout(t); }, [notice]);

  const label = (t: Target) => (t.view === "page" ? a.pages.get(t.path)?.title ?? "Missing page" : NAMES[t.view]);
  const link = (t: Target) => ({
    "aria-current": same(t, now) ? ("page" as const) : undefined,
    onClick: (e: React.MouseEvent) => nav(t, e.ctrlKey || e.metaKey),
    onAuxClick: (e: React.MouseEvent) => { if (e.button === 1) nav(t, true); },
  });
  const common = { nav, run, create, pickPage, notify: setNotice };
  const s = a.status;

  return (
    <div className={`shell${drawer ? " drawer" : ""}`}>
      <nav className="side" aria-label="Attic">
        <button className="find" onClick={() => setPalette({})}><Icon n="search" />Search<kbd>Ctrl K</kbd></button>
        <ul>
          {(["today", "todos", "inbox"] as const).map((v) => {
            const n = v === "inbox" ? a.children("inbox/").length : 0;
            return <li key={v}><button {...link({ view: v })}><Icon n={v} />{NAMES[v]}{n > 0 && <span className="count">{n}</span>}</button></li>;
          })}
        </ul>
        {a.pins.some((p) => a.pages.has(p)) && <><h2>Pinned</h2><ul>
          {a.pins.map((p) => a.pages.get(p)).filter((p) => !!p).map((p) => <li key={p.path}><button {...link({ view: "page", path: p.path })}><Icon n="pin" />{p.title}</button></li>)}
        </ul></>}
        <h2><button {...link({ view: "projects" })}>Projects</button><button {...fold("projects")}><Icon n="chevron" /></button><button className="icon" aria-label="New project" onClick={() => void create("projects/", { status: "Idea" })}><Icon n="plus" /></button></h2>
        {!folded.includes("projects") && <ul>{([["working", isWorking], ["ideas", isIdea]] as const).map(([v, test]) => {
          const n = a.children("projects/").filter((p) => test(p.meta)).length;
          return <li key={v}><div className="branch"><button {...link({ view: v })}><Icon n={v} />{NAMES[v]}<span className="count">{n}</span></button>
            {n > 0 && <button {...fold(v)}><Icon n="chevron" /></button>}</div>
            {!folded.includes(v) && <Tree dir="projects/" link={link} hide={(p) => !test(p.meta)} />}</li>;
        })}</ul>}
        <h2><button {...link({ view: "notes" })}>Notes</button><button {...fold("notes")}><Icon n="chevron" /></button><button className="icon" aria-label="New note" onClick={() => void create("notes/")}><Icon n="plus" /></button></h2>
        {!folded.includes("notes") && <Tree dir="notes/" link={link} />}
        <h2>Claude</h2>
        <ul>{(["claude", "activity"] as const).map((v) => <li key={v}><button {...link({ view: v })}><Icon n={v} />{NAMES[v]}</button></li>)}</ul>
        <ul className="foot">
          <li><button {...link({ view: "files", dir: "" })}><Icon n="files" />{NAMES.files}</button></li>
          {(["trash", "settings"] as const).map((v) => <li key={v}><button {...link({ view: v })}><Icon n={v} />{NAMES[v]}</button></li>)}
          {native && <li><button onClick={lock}><Icon n="lock" />Lock</button></li>}
          <li><button className={`sync ${s.state}`} onClick={() => void a.syncNow()} title={s.message}>
            <Icon n="sync" />{!a.repo ? "Not connected" : { idle: "Synced", syncing: "Syncing", offline: "Offline, saved here", error: "Sync problem" }[s.state]}</button></li>
        </ul>
      </nav>
      <button className="scrim" aria-label="Close menu" tabIndex={drawer ? 0 : -1} onClick={() => setDrawer(false)} />
      <div className="main">
        <header className="top">
          <button className="icon menu" aria-label="Menu" aria-expanded={drawer} onClick={() => setDrawer(true)}><Icon n="menu" /></button>
          <div className="tabs" role="tablist" aria-label="Open pages">
            {tabs.map((t, i) => (
              <div key={i} className="tab" data-on={i === at || undefined}>
                <button role="tab" aria-selected={i === at} onClick={() => i !== at && go({ tabs, at: i })} onAuxClick={(e) => e.button === 1 && close(i)}>{label(t)}</button>
                {tabs.length > 1 && <button className="icon" aria-label={`Close ${label(t)}`} onClick={() => close(i)}><Icon n="close" /></button>}
              </div>
            ))}
            <button className="icon" aria-label="New tab" onClick={() => go({ tabs: [...tabs, { view: "today" }], at: tabs.length })}><Icon n="plus" /></button>
          </div>
          <button className="icon menu" aria-label="Search" onClick={() => setPalette({})}><Icon n="search" /></button>
        </header>
        {s.state === "error" && <p className="banner" role="alert">Sync problem: {s.message} Your notes are safe on this device.</p>}
        <main key={now.view === "page" ? now.path : now.view === "files" ? `files/${now.dir}` : now.view}>
          {now.view === "page" ? <PageView {...common} path={now.path} claude={now.claude} replace={(t) => go({ tabs: tabs.map((x, i) => (i === at ? t : x)), at }, true)} />
            : now.view === "today" ? <Today {...common} />
            : now.view === "projects" || now.view === "working" || now.view === "ideas" ? <Projects {...common} only={now.view} />
            : now.view === "todos" ? <Todos {...common} />
            : now.view === "claude" ? <PageView {...common} path={CLAUDE_GENERAL} claude solo />
            : now.view === "activity" ? <Activity {...common} />
            : now.view === "files" ? <Files {...common} dir={now.dir} />
            : now.view === "trash" ? <Trash {...common} />
            : now.view === "settings" ? <Settings {...common} />
            : <ListView {...common} dir={now.view === "inbox" ? "inbox/" : "notes/"} title={NAMES[now.view]} />}
        </main>
      </div>
      {palette && <Palette pick={palette.pick} close={() => { palette.pick?.(null); setPalette(null); }}
        open={(p, newTab) => nav(isPage(p.path) ? { view: "page", path: p.path } : p.path === CLAUDE_GENERAL ? { view: "claude" } : { view: "page", path: p.path.replace(".claude.md", ".md"), claude: true }, newTab)} />}
      {notice && <div className="notice" role="alert">{notice}<button className="icon" aria-label="Dismiss" onClick={() => setNotice("")}><Icon n="close" /></button></div>}
    </div>
  );
}

function Tree({ dir, link, hide }: { dir: string; link: (t: Target) => object; hide?: (p: Page) => boolean }) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const paused = (p: Page) => dir === "projects/" && statusOf(p.meta) === "Paused";
  const pages = attic.children(dir).filter((p) => !hide?.(p)).sort((x, y) => +paused(x) - +paused(y)); // paused ones last
  if (!pages.length) return null;
  return (
    <ul>{pages.map((p) => {
      const kids = attic.children(childDir(p.path)).length > 0, on = open.has(p.path);
      return <li key={p.path}><div className="branch">
        <button {...link({ view: "page", path: p.path })} {...(attic.pins.includes(p.path) && { "aria-current": undefined })}>{p.path.startsWith("projects/") && !p.path.slice(9).includes("/") ? <Icon n="box" color={tape(p.meta.area)} /> : <Icon n="page" />}{p.title}{paused(p) && <span className="count">Paused</span>}</button>
        {kids && <button className="icon twist" aria-expanded={on} aria-label={`Subpages of ${p.title}`} onClick={() => setOpen((o) => { const n = new Set(o); if (!n.delete(p.path)) n.add(p.path); return n; })}><Icon n="chevron" /></button>}</div>
        {kids && on && <Tree dir={childDir(p.path)} link={link} />}</li>;
    })}</ul>
  );
}

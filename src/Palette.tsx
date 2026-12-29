import { useEffect, useRef, useState } from "react";
import { isPage } from "../core/page";
import { type Page, useAttic } from "./attic";

export const where = (p: Page) => ({ projects: "Project", notes: "Note", inbox: "Inbox", claude: "Claude's notes" })[p.path.split("/")[0]] ?? "";

/** Jump to a page, search every word, or pick a page to link to. */
export function Palette({ pick, open, close }: { pick?: (p: Page) => void; open: (p: Page, newTab: boolean) => void; close: () => void }) {
  const a = useAttic(), [q, setQ] = useState(""), [at, setAt] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null), done = useRef(false);
  useEffect(() => { const d = dialog.current!; d.showModal(); return () => d.close(); }, []);
  const hits = (q.trim() ? a.search(q) : a.live().sort((x, y) => y.mtime - x.mtime).slice(0, 12).map((page) => ({ page, snippet: "" })))
    .filter((h) => !pick || isPage(h.page.path));
  const choose = (p: Page, newTab = false) => { done.current = true; if (pick) pick(p); else open(p, newTab); };
  return (
    <dialog ref={dialog} className="palette" aria-label={pick ? "Link to a page" : "Search"} onClose={() => { if (!done.current) close(); }}
      onCancel={(e) => { e.preventDefault(); close(); }} onClick={(e) => e.target === dialog.current && close()}>
      <input autoFocus role="combobox" aria-expanded aria-controls="hits" aria-activedescendant={hits[at] ? `hit-${at}` : undefined}
        placeholder={pick ? "Which page?" : "Search every page"} value={q} onChange={(e) => { setQ(e.target.value); setAt(0); }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") setAt((n) => Math.min(n + 1, hits.length - 1));
          else if (e.key === "ArrowUp") setAt((n) => Math.max(n - 1, 0));
          else if (e.key === "Enter" && hits[at]) choose(hits[at].page, e.ctrlKey);
          else return;
          e.preventDefault();
        }} />
      <ul id="hits" role="listbox">
        {hits.map((h, i) => (
          <li key={h.page.path} id={`hit-${i}`} role="option" aria-selected={i === at} ref={(el) => { if (i === at) el?.scrollIntoView({ block: "nearest" }); }} onClick={(e) => choose(h.page, e.ctrlKey)}>
            <span>{(h.page.path.endsWith(".claude.md") && a.pages.get(h.page.path.replace(".claude.md", ".md"))?.title) || h.page.title}</span><small>{h.page.path.endsWith(".claude.md") ? "Claude's notes" : where(h.page)}</small>{h.snippet && <p>{h.snippet}</p>}
          </li>
        ))}
      </ul>
      {!hits.length && <p className="empty">Looked in every box. No page has those words.</p>}
    </dialog>
  );
}

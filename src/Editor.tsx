import { Crepe } from "@milkdown/crepe";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { $prose, insert } from "@milkdown/kit/utils";
import { Plugin } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet } from "@milkdown/kit/prose/view";
import type { Ctx } from "@milkdown/kit/ctx";
import { commandsCtx } from "@milkdown/kit/core";
import { clearTextInCurrentBlockCommand } from "@milkdown/kit/preset/commonmark";
import "@milkdown/crepe/theme/common/style.css";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useEffect, useRef } from "react";
import { findMarks } from "../core/todo";
import { attic, today, when } from "./attic";
import { native, phone, store } from "./native";

const LINK = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.700-5.700l-1 1M14 10a4 4 0 0 0-5.700 0l-3 3a4 4 0 0 0 5.700 5.700l1-1"/></svg>';
const CAL = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M8 3v4M16 3v4"/></svg>';
const CLIP = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M19 11l-7.500 7.500a4 4 0 0 1-6-6L13 5a2.700 2.700 0 0 1 4 4l-7.500 7.500a1.300 1.300 0 0 1-2-2L14 8"/></svg>';

// Code colours that follow light and dark by themselves.
const CODE = [
  EditorView.theme({ ".cm-cursor": { borderLeftColor: "var(--ink)" }, "&.cm-focused .cm-activeLine, &.cm-focused .cm-activeLineGutter": { backgroundColor: "var(--hover)" }, ".cm-gutters": { color: "var(--soft)" } }),
  syntaxHighlighting(HighlightStyle.define([
    { tag: [tags.keyword, tags.operatorKeyword, tags.modifier], color: "light-dark(#8a3f86, #d79bd3)" },
    { tag: [tags.string, tags.regexp, tags.inserted], color: "light-dark(#2c7a4b, #7cc99a)" },
    { tag: [tags.number, tags.bool, tags.null, tags.atom], color: "light-dark(#a34a0c, #f0a266)" },
    { tag: [tags.typeName, tags.className, tags.tagName, tags.function(tags.variableName), tags.attributeName], color: "light-dark(#2563b8, #7fb0f5)" },
    { tag: [tags.comment, tags.meta], color: "var(--soft)", fontStyle: "italic" },
    { tag: tags.deleted, color: "var(--bad)" },
  ])),
];

/** Shows a to-do's date, repeat and priority as labels. The text itself is untouched, and comes back when the cursor reaches it. */
const labels = $prose(() => new Plugin({ props: { decorations({ doc, selection }) {
  const out: Decoration[] = [];
  doc.descendants((item, at) => {
    if (item.type.name !== "list_item" || item.attrs.checked == null) return;
    item.forEach((block, i) => block.isTextblock && block.forEach((text, j) => {
      for (const m of text.isText ? findMarks(text.text!) : []) {
        const start = at + 2 + i + j, from = start + m.from, to = start + m.to;
        if (selection.from <= to && selection.to >= from) continue;
        const late = m.due && !item.attrs.checked && m.due < today();
        out.push(Decoration.inline(from, to, { class: `mark${late ? " late" : ""}${m.priority ? ` pri ${m.priority}` : ""}`, "data-label": m.due ? when(m.due) : m.repeat ? `every ${m.repeat}` : m.priority![0].toUpperCase() + m.priority!.slice(1) }));
      }
    }));
  });
  return DecorationSet.create(doc, out);
} } }));

const images = new Map<string, string>();
async function imageUrl(url: string): Promise<string> {
  if (!url.startsWith("/files/")) return url;
  if (!images.has(url)) {
    const type = `image/${url.split(".").pop() === "jpg" ? "jpeg" : url.split(".").pop() === "svg" ? "svg+xml" : url.split(".").pop()}`;
    try { images.set(url, URL.createObjectURL(new Blob([(await store.read(url.slice(1))) as BlobPart], { type }))); }
    catch { return ""; } // not synced to this device yet
  }
  return images.get(url)!;
}

type Props = {
  path: string; body: string; label: string;
  onOpen: (path: string, newTab: boolean) => void; onError: (m: string) => void;
  pickPage: () => Promise<{ path: string; title: string } | null>;
};

export function Editor(props: Props) {
  const host = useRef<HTMLDivElement>(null), latest = useRef(props), api = useRef<{ receive: (body: string) => void }>(null);
  latest.current = props;

  useEffect(() => {
    const { path, body, label } = latest.current;
    let was = body;                 // the text on disk that this editor's content is based on
    let pending: string | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined, ready = false, dead = false;

    const fail = (e: unknown) => latest.current.onError(e instanceof Error ? e.message : String(e));
    const save = async () => {
      clearTimeout(timer);
      if (pending === null) return;
      const next = pending, from = was;
      pending = null; was = next;
      try { await attic.saveBody(path, next, from); }
      catch (e) { was = from; pending ??= next; fail(e); }
    };
    const upload = (f: File) => attic.addFile(f).catch((e) => { fail(e); throw e; });
    const later = (ctx: Ctx, get: () => Promise<string | null>) => {
      ctx.get(commandsCtx).call(clearTextInCurrentBlockCommand.key); // removes the "/..." that opened the menu
      void get().then((md) => { if (md && !dead) insert(md, true)(ctx); }, fail);
    };

    const crepe = new Crepe({
      root: host.current, defaultValue: body, preserveSource: true, ariaLabel: label,
      features: { [Crepe.Feature.Latex]: false },
      featureConfigs: {
        [Crepe.Feature.CodeMirror]: { theme: CODE },
        [Crepe.Feature.Placeholder]: { text: "Write, or press / for more", mode: "doc" },
        [Crepe.Feature.ImageBlock]: { onUpload: upload, proxyDomURL: imageUrl },
        [Crepe.Feature.BlockEdit]: {
          buildMenu: (b) => b.addGroup("attic", "Attic")
            .addItem("page-link", { label: "Link to a page", icon: LINK, onRun: (ctx: Ctx) => later(ctx, async () => {
              const p = await latest.current.pickPage();
              return p && `[${p.title.replace(/([\\[\]])/g, "\\$1")}](/${p.path})`;
            }) })
            .addItem("due", { label: "Due date", icon: CAL, onRun: (ctx: Ctx) => later(ctx, () => new Promise((done) => {
              const i = Object.assign(document.createElement("input"), { type: "date" });
              i.className = "offscreen"; document.body.append(i);
              const end = () => { i.remove(); done(i.value ? `📅 ${i.value}` : null); };
              i.onchange = end; i.onblur = () => setTimeout(end, 200); i.focus(); i.showPicker?.();
            })) })
            .addItem("pdf", { label: "Attach a PDF", icon: CLIP, onRun: (ctx: Ctx) => later(ctx, () => new Promise((done, bad) => {
              const i = Object.assign(document.createElement("input"), { type: "file", accept: "application/pdf" });
              i.oncancel = () => done(null);
              i.onchange = () => { const f = i.files?.[0]; if (!f) return done(null); attic.addFile(f).then((u) => done(`[${f.name.replace(/([\\[\]])/g, "\\$1")}](${u})`), bad); };
              i.click();
            })) }),
        },
      },
    });
    crepe.editor.use(labels);
    crepe.on((l) => l.markdownUpdated((_, md) => {
      if (!ready || md === was) return;
      pending = md;
      clearTimeout(timer); timer = setTimeout(() => void save(), 500);
    }));
    const created = crepe.create().then(() => { ready = true; }).catch(fail);

    api.current = {
      receive: (next) => {
        if (next === was || pending !== null || !ready) return; // unsaved typing is merged by saveBody instead
        was = next;
        crepe.setMarkdown(next, { addToHistory: false, deferWhileComposing: true });
      },
    };
    const flush = () => void save();
    addEventListener("blur", flush); document.addEventListener("visibilitychange", flush);
    return () => {
      dead = true; api.current = null; flush();
      removeEventListener("blur", flush); document.removeEventListener("visibilitychange", flush);
      void created.then(() => crepe.destroy());
    };
  }, [props.path]);

  useEffect(() => api.current?.receive(props.body), [props.body]);

  function click(e: React.MouseEvent) {
    const a = (e.target as Element).closest?.("a[href]");
    if (!a) return;
    e.preventDefault(); e.stopPropagation();
    const href = decodeURI(a.getAttribute("href")!);
    if (/^\/.+\.md$/.test(href)) latest.current.onOpen(href.slice(1), e.ctrlKey || e.button === 1);
    else if (href.startsWith("/files/")) void openFile(href).catch((x) => props.onError(String(x)));
    else if (/^(https?|mailto):/i.test(href)) { if (native) void openUrl(href); else window.open(href, "_blank", "noopener"); }
  }
  return <div className="editor" ref={host} onClickCapture={click} onAuxClickCapture={click} />;
}

/** Shows a stored PDF through the browser engine, without handing it to another program. */
async function openFile(href: string) {
  if (phone) throw new Error("PDFs open on the laptop for now.");
  const data = await store.read(href.slice(1));
  const url = URL.createObjectURL(new Blob([data as BlobPart], { type: "application/pdf" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: href.split("/").pop() });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

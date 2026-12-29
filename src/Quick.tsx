import { emit } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useRef, useState } from "react";
import { bytes } from "../core/github";
import { writePage } from "../core/page";
import { store } from "./native";

/** The small window behind Ctrl+Alt+N. It can only add to the inbox, so it works while Attic is locked. */
export function Quick() {
  const [text, setText] = useState(""), [error, setError] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  const hide = () => getCurrentWindow().hide();
  async function save() {
    if (!text.trim()) return hide();
    const [first, ...rest] = text.trim().split("\n");
    const long = first.length > 80;
    try {
      await store.write(`inbox/quick-${Date.now()}.md`, bytes(writePage({ title: long ? `${first.slice(0, 77)}...` : first }, `${long ? text.trim() : rest.join("\n").trim()}\n`)));
      setText(""); setError("");
      await emit("quick-saved"); await hide();
    } catch (e) { setError(String(e)); box.current?.focus(); }
  }
  return (
    <form className="quick" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <textarea ref={box} autoFocus aria-label="Quick note" placeholder="Quick note. The first line is the title." value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Escape") void hide(); if (e.key === "Enter" && e.ctrlKey) void save(); }} />
      <footer><span role="alert">{error || "Ctrl+Enter saves, Esc closes"}</span><button className="primary">Save to inbox</button></footer>
    </form>
  );
}

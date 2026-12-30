import { InMemoryTransport } from "@modelcontextprotocol/server";
import { beforeEach, expect, test } from "vitest";
import { FakeGitHub } from "../../core/github.fake";
import { Repo } from "../../core/github";
import { createServer } from "./tools";

let gh: FakeGitHub, call: (name: string, args?: object) => Promise<{ text: string; isError?: boolean }>;
beforeEach(async () => {
  gh = new FakeGitHub();
  await gh.edit("projects/robot.md", "---\ntitle: Robot\nstatus: Idea\n---\n\nHas wheels.\n\n- [ ] Buy motors 🔁 every week 📅 2026-12-28\n");
  await gh.edit("projects/robot/parts.md", "Parts\n");
  const [mine, theirs] = InMemoryTransport.createLinkedPair();
  await createServer(new Repo("me/data", "token", gh.fetch), () => "2026-12-29").connect(theirs);
  let id = 0;
  const waiting = new Map<number, (r: any) => void>();
  mine.onmessage = (m: any) => waiting.get(m.id)?.(m);
  await mine.start();
  const rpc = (method: string, params: object) => new Promise<any>((done) => { waiting.set(++id, done); void mine.send({ jsonrpc: "2.0", id, method, params } as never); });
  await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
  await mine.send({ jsonrpc: "2.0", method: "notifications/initialized" } as never);
  call = async (name, args = {}) => { const r = await rpc("tools/call", { name, arguments: args }); return { text: r.result?.content[0].text ?? r.error.message, isError: !!r.error || r.result?.isError }; };
});

test("finds and reads", async () => {
  expect((await call("attic_overview")).text).toBe("projects/robot.md | Robot | Idea, edited 2026-12-29\nprojects/robot/parts.md | parts | edited 2026-12-29");
  expect((await call("attic_search", { query: "wheels has" })).text).toContain("projects/robot.md");
  expect((await call("attic_read", { paths: ["projects/robot.md", "nope.md"] })).text).toMatch(/Has wheels[\s\S]*no such page/);
  expect((await call("attic_todos")).text).toMatch(/^2-\w+ \| projects\/robot\.md \| Buy motors \| due 2026-12-28 \| every week$/);
});
test("notes only ever add to the log, and commit as Claude", async () => {
  await call("attic_note", { path: "projects/robot.md", entry: "Chose big wheels.", summary: "Wheeled robot." });
  await call("attic_note", { path: "projects/robot.md", entry: "Chose blue." });
  expect(gh.text("projects/robot.claude.md")).toBe("## Summary\nWheeled robot.\n\n## Log\n- 2026-12-29: Chose big wheels.\n- 2026-12-29: Chose blue.\n");
  expect(gh.commits.get(gh.main!)!.author.name).toBe("Claude");
  await call("attic_note", { entry: "Likes short answers." });
  expect(gh.text("claude/general.md")).toContain("Likes short answers.");
});
test("creates, edits and updates", async () => {
  expect((await call("attic_create", { title: "Robot", section: "projects", deadline: "2027-02-01" })).text).toBe("Created projects/robot-2.md.");
  expect(gh.text("projects/robot-2.md")).toContain("status: Idea");
  expect((await call("attic_edit", { path: "projects/robot.md", old_text: "Has wheels.", new_text: "Has $& legs." })).isError).toBeFalsy();
  expect(gh.text("projects/robot.md")).toContain("title: Robot\nstatus: Idea\n---\n\nHas $& legs.");
  expect((await call("attic_edit", { path: "projects/robot.md", old_text: "zebra", new_text: "" })).isError).toBe(true);
  await call("attic_set_fields", { path: "projects/robot.md", status: "Building" });
  expect(gh.text("projects/robot.md")).toContain("status: Building");
  expect((await call("attic_set_fields", { path: "projects/robot.md", status: "Nonsense" })).isError).toBe(true);
  await call("attic_add_todo", { text: "Call", due: "2027-01-01" });
  expect(gh.text("inbox/to-dos.md")).toBe("---\ntitle: To-dos\n---\n\n- [ ] Call 📅 2027-01-01\n");
  await call("attic_update_todo", { path: "projects/robot.md", text: "Buy motors", done: true });
  expect(gh.text("projects/robot.md")).toContain("- [ ] Buy motors 🔁 every week 📅 2027-01-04\n- [x] Buy motors 📅 2026-12-28");
});
test("trash takes the whole page along", async () => {
  await call("attic_note", { path: "projects/robot.md", entry: "x" });
  await call("attic_trash", { path: "projects/robot.md" });
  expect(Object.keys(gh.files()).sort()).toEqual(["trash/robot.claude.md", "trash/robot.md", "trash/robot/parts.md"]);
  expect(gh.text("trash/robot.md")).toContain("from: projects/");
});
test("restore puts a trashed page back whole", async () => {
  await call("attic_note", { path: "projects/robot.md", entry: "x" });
  const before = { ...gh.files() };
  await call("attic_trash", { path: "projects/robot.md" });
  expect((await call("attic_restore")).text).toBe("trash/robot.md");
  expect((await call("attic_restore", { path: "projects/robot.md" })).isError).toBe(true);
  expect((await call("attic_restore", { path: "trash/robot.md" })).text).toBe("Restored to projects/robot.md.");
  expect(gh.files()).toEqual(before);
  await gh.edit("trash/odd.md", "---\ntitle: Odd\nfrom: ../../x/\n---\n\nhi\n");
  expect((await call("attic_restore", { path: "trash/odd.md" })).text).toBe("Restored to notes/odd.md.");
});
test("twin to-dos are told apart by id, even after lines move", async () => {
  await gh.edit("notes/school.md", "- [ ] Finish homework 📅 2027-01-01\n- [ ] Finish homework 📅 2027-01-02\n");
  const id = /(\S+) \| notes\/school\.md \| Finish homework \| due 2027-01-02/.exec((await call("attic_todos")).text)![1];
  expect((await call("attic_update_todo", { path: "notes/school.md", text: "Finish homework", done: true })).isError).toBe(true);
  await gh.edit("notes/school.md", `New line\n\n${gh.text("notes/school.md")}`);
  expect((await call("attic_update_todo", { path: "notes/school.md", id, done: true })).text).toContain("- [x] Finish homework 📅 2027-01-02");
  expect(gh.text("notes/school.md")).toBe("New line\n\n- [ ] Finish homework 📅 2027-01-01\n- [x] Finish homework 📅 2027-01-02\n");
  expect((await call("attic_update_todo", { path: "notes/school.md", id, done: true })).isError).toBe(true);
  expect((await call("attic_update_todo", { path: "notes/school.md", done: true })).isError).toBe(true);
});
test("search shows the match, and edits show the result", async () => {
  await gh.edit("notes/long.md", `---\ntitle: Long\n---\n\nIntro.\n\n${"filler ".repeat(200)}\n\nBefore.\nThe zebra is here.\nAfter.\n\n${"pad ".repeat(200)}quokka ${"pad ".repeat(200)}\n`);
  expect((await call("attic_search", { query: "zebra" })).text).toBe("notes/long.md | Long\n  Before.\n  The zebra is here.\n  After.");
  const far = (await call("attic_search", { query: "quokka" })).text;
  expect(far).toContain("quokka"); expect(far.length).toBeLessThan(400);
  expect((await call("attic_search", { query: "idea" })).text).toContain("status: Idea");
  expect((await call("attic_edit", { path: "notes/long.md", old_text: "zebra", new_text: "lion" })).text)
    .toBe("Edited notes/long.md. That part now reads:\nBefore.\nThe lion is here.\nAfter.");
  expect((await call("attic_set_fields", { path: "projects/robot.md", status: "Building" })).text).toContain("status: Building");
});
test("a change made at the same moment is kept", async () => {
  gh.beforeMove = () => gh.edit("projects/robot.md", "Edited in the app.\n");
  await call("attic_edit", { path: "projects/robot.md", old_text: "", new_text: "Added by Claude." });
  expect(gh.text("projects/robot.md")).toBe("Edited in the app.\n\nAdded by Claude.\n");
});
test("stays inside the notes", async () => {
  for (const path of ["README.md", "../x.md", ".github/workflows/x.md", "pins.json"])
    expect((await call("attic_edit", { path, old_text: "", new_text: "x" })).isError, path).toBe(true);
});

import { zipSync } from "fflate";
import { expect, test } from "vitest";
import { bytes, utf8 } from "./github";
import { convertNotion, openExport } from "./notion";
import { parsePage } from "./page";

const id = "a".repeat(32), id2 = "b".repeat(32), id3 = "c".repeat(32);
test("a Notion export becomes Attic pages", async () => {
  const inner = zipSync({
    [`Projects ${id}.csv`]: bytes("Name,Status\nMP3,Planning"),
    [`Projects ${id}/MP3 ${id2}.md`]: bytes(`# MP3 player\n\nStatus: Planning\nDeadline: March 1, 2027\nNext step: buy parts\nColour: red\n\nBody ![x](MP3/pic.png) and [notes](../My%20notes%20${id3}.md)\n`),
    [`Projects ${id}/MP3/pic.png`]: new Uint8Array([1, 2, 3]),
    [`Projects ${id}/MP3/Parts ${id}.md`]: bytes("# Parts\n\n- [ ] solder"),
    [`My notes ${id3}.md`]: bytes("# My notes\n\nHello [web](https://x.com)"),
    [`Books ${id}.csv`]: bytes("Name\nDune"),
    [`Books ${id}/Dune ${id2}.md`]: bytes("# Dune\n\nRating: 5"),
  });
  const { files, skipped } = await convertNotion(openExport(zipSync({ "Export-1-Part-1.zip": inner })));
  const text = (p: string) => utf8(files.get(p)!);
  expect(skipped).toEqual([]);
  const mp3 = parsePage(text("projects/mp3.md"));
  expect(mp3.meta).toEqual({ title: "MP3 player", status: "Planning", deadline: "2027-03-01", next: "buy parts" });
  expect(mp3.body).toMatch(/^Colour: red\n\nBody !\[x\]\(<\/files\/\w+\.png>\) and \[notes\]\(<\/notes\/my-notes\.md>\)\n$/);
  expect(text("projects/mp3/parts.md")).toContain("solder");
  expect(text("notes/my-notes.md")).toContain("https://x.com");
  expect(text("notes/books.md")).toContain("[Dune](</notes/books/dune.md>)");
  expect(text("notes/books/dune.md")).toContain("Rating: 5");
});
test("a database with a Done tick becomes real to-dos", async () => {
  const { files } = await convertNotion(new Map(Object.entries({
    [`Tasks ${id}.csv`]: bytes("Name,Done,Due Date\n"),
    [`Tasks ${id}/Buy glue ${id2}.md`]: bytes("# Buy glue\n\nDone: No\nDue Date: January 4, 2027\n"),
    [`Tasks ${id}/Order parts ${id3}.md`]: bytes("# Order parts\n\nDone: Yes"),
    [`Tasks ${id}/Patent ${id}.md`]: bytes("# Patent\n\nDone: No\n\nCall the office.\n"),
    [`Home ${id}.md`]: bytes(`# Home\n\n[glue](Tasks%20${id}/Buy%20glue%20${id2}.md)\n`),
  })));
  const text = (p: string) => utf8(files.get(p)!);
  expect(text("notes/tasks.md")).toBe("---\ntitle: Tasks\n---\n\n- [ ] Buy glue 📅 2027-01-04\n- [x] Order parts\n- [ ] [Patent](</notes/tasks/patent.md>)\n");
  expect([...files.keys()].sort()).toEqual(["notes/home.md", "notes/tasks.md", "notes/tasks/patent.md"]);
  expect(text("notes/tasks/patent.md")).toContain("Call the office.");
  expect(text("notes/home.md")).toContain("(</notes/tasks.md>)");
});
test("the layout of a real workspace export", async () => {
  const e = "Export-1/";
  const { files, skipped } = await convertNotion(new Map(Object.entries({
    [`${e}Projects ${id}.md`]: bytes(`# Projects\n\n[Projects](Projects%20${id}_all.csv)\n`),
    [`${e}Projects ${id}_all.csv`]: bytes("Name,Status\nMusic (DIY),Building\n"),
    [`${e}Projects/Music (DIY) ${id2}.md`]: bytes("# Music (DIY)\n\nStatus: Building\n\n<aside>\n🎯\n\nLoud.\n\n</aside>\n"),
    [`${e}Projects/Music (DIY)/Parts (cut ${id3}.md`]: bytes(`# Parts\n\nWire. [up](../Music%20(DIY)%20${id2}.md) [me](Parts%20(cut%20${id3}.md), [w](https://x.com/a_(b))\n`),
    [`${e}Clubs ${id}.md`]: bytes(`# Clubs\n\n[Clubs](Clubs%20${id}_all.csv)\n\nsort: \nName: ascending\n`),
    [`${e}Clubs ${id}_all.csv`]: bytes("Name\nTalk: calm\n"),
    [`${e}Clubs/Talk calm ${id2}.md`]: bytes(`# Talk: calm\n\nSee [music](../Projects/Music%20(DIY)%20${id2}.md) and [all](../Clubs%20${id}.md).\n`),
    [`${e}Empty ${id}.md`]: bytes("# Empty\n"), [`${e}Empty ${id}_all.csv`]: bytes("\uFEFFName,Date\n"),
    [`${e}Meetings ${id}.md`]: bytes("# Meetings\n"), [`${e}Meetings ${id}_all.csv`]: bytes("Name,Date\n,May 1\n"),
    [`${e}To Do/Buy glue ${id2}.md`]: bytes("# Buy glue\n\nDone: No\n"),
  })));
  const text = (p: string) => utf8(files.get(p)!);
  expect([...files.keys()].sort()).toEqual(["notes/clubs.md", "notes/clubs/talk-calm.md", "notes/meetings.md", "notes/to-do.md", "projects/music-diy.md", "projects/music-diy/parts-cut.md"]);
  expect(skipped).toEqual(["Empty (an empty table)"]);
  expect(text("notes/clubs.md")).toContain("- [Talk: calm](</notes/clubs/talk-calm.md>)");
  expect(text("notes/clubs/talk-calm.md")).toContain("[music](</projects/music-diy.md>) and [all](</notes/clubs.md>)");
  expect(text("projects/music-diy/parts-cut.md")).toContain("[up](</projects/music-diy.md>) [me](</projects/music-diy/parts-cut.md>), [w](https://x.com/a_(b))");
  expect(text("notes/meetings.md")).toContain("May 1");
  expect(text("notes/to-do.md")).toContain("- [ ] Buy glue");
  expect(text("projects/music-diy.md")).toBe("---\ntitle: Music (DIY)\nstatus: Building\n---\n\n> 🎯\n>\n> Loud.\n");
});

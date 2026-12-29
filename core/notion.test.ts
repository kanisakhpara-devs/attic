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

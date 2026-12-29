import { bytes } from "../core/github";
import { attic } from "./attic";
import { store } from "./native";

/** Sample pages for `npm run dev` in a browser. Never part of the real app. */
export async function fill() {
  if (!import.meta.env.DEV) return;
  const day = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  const files: Record<string, string> = {
    "projects/line-follower.md": `---\ntitle: Line follower\nstatus: Building\narea: Robotics\ndeadline: "${day(9)}"\nnext: Tune the sensor threshold\n---\n\nA small robot that follows tape.\n\n## Plan\n\n- [x] Order motors\n- [ ] Print the chassis ⏫ 📅 ${day(0)}\n  - [ ] Check the wheel gap\n- [ ] Clean the track 🔁 every week 📅 ${day(-1)}\n\n| Part | Count |\n| --- | --- |\n| Motor | 2 |\n| Sensor | 5 |\n\n\`\`\`python\nspeed = 0.4 if on_line() else 0.1\n\`\`\`\n\nSee [Sensor tests](/projects/line-follower/sensor-tests.md).\n`,
    "projects/line-follower.claude.md": `## Summary\nTwo motors, five sensors. Threshold still needs tuning.\n\n## Log\n- ${day(-2)}: Chose five sensors so the robot can see corners early.\n`,
    "projects/line-follower/sensor-tests.md": "---\ntitle: Sensor tests\n---\n\nWhite reads 40, tape reads 720.\n",
    "projects/plant-monitor.md": "---\ntitle: Plant monitor\nstatus: Idea\narea: Hardware\n---\n\nTells you when to water.\n",
    "projects/recipe-site.md": `---\ntitle: Recipe site\nstatus: Planning\narea: Software\ndeadline: "${day(30)}"\n---\n\n- [ ] Pick five recipes 🔼 📅 ${day(4)}\n`,
    "notes/book-list.md": "---\ntitle: Book list\n---\n\n- [ ] Return library books 📅 " + day(2) + "\n",
    "inbox/quick-1.md": "---\ntitle: Ask about the workshop hours\n---\n\n",
    "claude/general.md": "## Summary\nPrefers short answers.\n\n## Log\n",
    "pins.json": '["projects/line-follower.md"]',
  };
  for (const [p, t] of Object.entries(files)) await store.write(p, bytes(t));
  Object.assign(window, { attic });
  await attic.syncNow();
}

import { useAttic } from "./attic";

// The room follows the real time of day: [starts at hour, sky, wall].
const SKIES = { dawn: ["#f3b79b", "#4a4a6e"], day: ["#8cc5ee", "#34587c"], dusk: ["#ea8c5c", "#443a5e"], night: ["#0d1730", "#22334f"] };
export const skyAt = (h: number): keyof typeof SKIES => (h < 5 || h >= 19 ? "night" : h < 7 ? "dawn" : h < 17 ? "day" : "dusk");

/** The attic window. The sun crosses it from 5:00 to 19:00, then the moon does. */
export function Pane({ hour }: { hour: number }) {
  const sky = skyAt(hour), night = sky === "night", [air] = SKIES[sky];
  const t = night ? ((hour + 5) % 24) / 10 : (hour - 5) / 14;
  const x = 14 + 72 * t, y = 78 - 52 * Math.sin(Math.PI * t);
  return (
    <svg className="pane" viewBox="0 0 100 100" aria-hidden="true">
      <rect x="3" y="3" width="94" height="94" rx="6" fill={air} />
      {night && <g fill="#f3ead8">{[[20, 24, 1.3], [37, 60, 1], [66, 18, 1.1], [82, 44, 1.4], [74, 74, 1], [26, 80, 1.1]].map(([a, b, r]) => <circle key={a} cx={a} cy={b} r={r} />)}</g>}
      <circle cx={x} cy={y} r="10" fill={night ? "#f3ead8" : sky === "day" ? "#ffe9a8" : "#ffd27a"} />
      {night && <circle cx={x + 5} cy={y - 3} r="9" fill={air} />}
      <path d="M50 4v92M4 50h92" stroke="#f3ead8" strokeWidth="4" />
      <rect x="3" y="3" width="94" height="94" rx="6" fill="none" stroke="#f3ead8" strokeWidth="6" />
    </svg>
  );
}

export function Loft({ title, line, children }: { title: string; line: string; children: React.ReactNode }) {
  useAttic(); // redraws with every sync check, which keeps the sky moving
  const d = new Date(), hour = d.getHours() + d.getMinutes() / 60, [air, wall] = SKIES[skyAt(hour)];
  return (
    <section className="loft" style={{ "--wall": wall, "--air": air } as React.CSSProperties}>
      <svg className="roof" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 101V92L66 8L100 52V101z" fill={wall} /><path d="M-1.500 94L66 7L101.500 53" fill="none" vectorEffect="non-scaling-stroke" />
      </svg>
      <Pane hour={hour} />
      <div className="room"><h1>{title}</h1><p>{line}</p>{children}</div>
    </section>
  );
}

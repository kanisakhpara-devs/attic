// Theme and accent are per device, so they stay out of the repo.
export const ACCENTS: Record<string, [light: string, dark: string]> = {
  Blue: ["#2563b8", "#7fb0f5"], Green: ["#2c7a4b", "#7cc99a"], Orange: ["#b4530f", "#f0a266"],
  Plum: ["#8a3f86", "#d79bd3"], Slate: ["#4b5563", "#aab4c2"],
};
// The tape on a project's box.
export const AREAS: Record<string, string> = {
  Hardware: "#d9822b", Software: "#3f83d6", Robotics: "#d6526b", Business: "#3a9a6b", Writing: "#9a6bd0", School: "#c39a1c",
};
export const tape = (area?: string) => AREAS[area ?? ""] ?? "#8391a3";
export type Theme = "system" | "light" | "dark";
export const look = () => ({
  theme: (localStorage.getItem("theme") ?? "system") as Theme,
  accent: localStorage.getItem("accent") ?? "Blue",
});
export function applyLook(change: Partial<ReturnType<typeof look>> = {}) {
  for (const [k, v] of Object.entries(change)) localStorage.setItem(k, v);
  const { theme, accent } = look(), [light, dark] = ACCENTS[accent] ?? ACCENTS.Blue;
  const root = document.documentElement;
  root.style.colorScheme = theme === "system" ? "light dark" : theme;
  root.style.setProperty("--accent", `light-dark(${light}, ${dark})`);
}

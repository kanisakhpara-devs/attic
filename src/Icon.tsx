const D: Record<string, string> = {
  working: "M14 5a4.500 4.500 0 0 0-5.500 6L4 15.500L8.500 20L13 15.500a4.500 4.500 0 0 0 6-5.500l-3 2.500l-3-1.500l-1.500-3z", ideas: "M9 17h6M10 20h4M8.500 14a5.500 5.500 0 1 1 7 0c-.7.600-1 1.500-1 3h-5c0-1.500-.3-2.400-1-3",
  files: "M4 6h5l2 2h9v11H4zM4 11h16",
  box: "M4 8l8-4l8 4v8.500l-8 4l-8-4zM4 8l8 4l8-4M12 12v8.500M8 6l8 4v3.500",
  search: "M11 5a6 6 0 1 0 0 12a6 6 0 0 0 0-12M15.500 15.500L20 20", today: "M12 4v2M12 18v2M4 12h2M18 12h2M6.500 6.500l1.300 1.300M16.200 16.200l1.300 1.300M6.500 17.500l1.300-1.300M16.200 7.800l1.300-1.300M12 9a3 3 0 1 0 0 6a3 3 0 0 0 0-6",
  todos: "M5 12.500l4.500 4.500L19 7.500", inbox: "M4 13l2.500-8h11L20 13v6H4zM4 13h5a3 3 0 0 0 6 0h5", page: "M7 4h7l4 4v12H7zM14 4v4h4", pin: "M9 4h6l-1 6l3 3H7l3-3zM12 13v7",
  plus: "M12 5v14M5 12h14", close: "M7 7l10 10M17 7L7 17", menu: "M4 7h16M4 12h16M4 17h16", chevron: "M10 7l5 5l-5 5", claude: "M5 5h14v11h-8l-4 4v-4H5z", activity: "M4 12h4l3-7l3 14l2-7h4",
  trash: "M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13", settings: "M4 8h9M17 8h3M4 16h3M11 16h9M15 6v4M9 14v4", lock: "M6 11h12v9H6zM9 11V8a3 3 0 0 1 6 0v3", sync: "M19 8a8 8 0 0 0-14 1M5 5v4h4M5 16a8 8 0 0 0 14-1M19 19v-4h-4",
  move: "M4 7h6l2 2h8v10H4zM10 14h6M14 12l2 2l-2 2", back: "M9 6L4 11l5 5M4 11h10a5 5 0 0 1 0 10h-2",
};
export const Icon = ({ n, color }: { n: string; color?: string }) => (
  <svg className="i" style={{ color }} viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d={D[n]} /></svg>
);

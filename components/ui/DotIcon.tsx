// Dot-grid icons, drawn by hand on a 7 x 7 grid. "#" is a lit dot, "." is a faint dot.
// Original artwork for StockSaathi. They use the current text colour, so they follow light and dark mode.

const GRID = {
  home: [
    "...#...",
    "..###..",
    ".#####.",
    "#######",
    ".##.##.",
    ".##.##.",
    ".##.##.",
  ],
  sell: [
    "..###..",
    ".#...#.",
    "#..#..#",
    "#.###.#",
    "#..#..#",
    ".#...#.",
    "..###..",
  ],
  reorder: [
    ".......",
    "#.#####",
    ".......",
    "#.#####",
    ".......",
    "#.#####",
    ".......",
  ],
  stock: [
    "#######",
    "#.....#",
    "#######",
    "#.###.#",
    "#.###.#",
    "#.....#",
    "#######",
  ],
  alert: [
    "...#...",
    "..#.#..",
    "..#.#..",
    ".#.#.#.",
    ".#.#.#.",
    "#.....#",
    "#######",
  ],
  check: [
    ".......",
    "......#",
    ".....#.",
    "#...#..",
    ".#.#...",
    "..#....",
    ".......",
  ],
  share: [
    "...#...",
    "..###..",
    ".#.#.#.",
    "...#...",
    "...#...",
    "#..#..#",
    "#######",
  ],
  back: [
    "....#..",
    "...#...",
    "..#....",
    ".#.....",
    "..#....",
    "...#...",
    "....#..",
  ],
  next: [
    "..#....",
    "...#...",
    "....#..",
    ".....#.",
    "....#..",
    "...#...",
    "..#....",
  ],
  layers: [
    "...#...",
    "..###..",
    ".#####.",
    "#######",
    ".#####.",
    "..###..",
    "...#...",
  ],
  plus: [
    ".......",
    "...#...",
    "...#...",
    ".#####.",
    "...#...",
    "...#...",
    ".......",
  ],
  minus: [
    ".......",
    ".......",
    ".......",
    ".#####.",
    ".......",
    ".......",
    ".......",
  ],
  deliver: [
    "...#...",
    "...#...",
    ".#.#.#.",
    "..###..",
    "...#...",
    "#.....#",
    "#######",
  ],
  grid: [
    ".......",
    ".##.##.",
    ".##.##.",
    ".......",
    ".##.##.",
    ".##.##.",
    ".......",
  ],
  chart: [
    ".......",
    ".....#.",
    ".....#.",
    "...#.#.",
    ".#.#.#.",
    ".#.#.#.",
    "#######",
  ],
  timer: [
    "..###..",
    ".#...#.",
    "#..#..#",
    "#..##.#",
    "#.....#",
    ".#...#.",
    "..###..",
  ],
  people: [
    "..###..",
    "..#.#..",
    "..###..",
    "...#...",
    ".#####.",
    "#..#..#",
    "#..#..#",
  ],
  calendar: [
    "#.....#",
    "#######",
    "#.....#",
    "#.#.#.#",
    "#.....#",
    "#.#.#.#",
    "#######",
  ],
  ai: [
    "...#...",
    "...#...",
    "..###..",
    "#######",
    "..###..",
    "...#...",
    "...#...",
  ],
  edit: [
    ".....##",
    "....###",
    "...###.",
    "..###..",
    ".###...",
    "###....",
    "##.....",
  ],
} as const;

export type DotIconName = keyof typeof GRID;

// Each icon is two lines of "points": a zero-length stroke with a round end is a dot as wide as the stroke.
// Far smaller than 49 circles, both in the page's HTML and in the browser. Worked out once per icon.
const PATHS = Object.fromEntries(Object.entries(GRID).map(([name, rows]) => {
  let lit = "", faint = "";
  rows.forEach((row, y) => [...row].forEach((c, x) => {
    const point = `M${x * 2 + 1} ${y * 2 + 1}h0`;
    if (c === "#") lit += point;
    else faint += point;
  }));
  return [name, { lit, faint }];
})) as Record<DotIconName, { lit: string; faint: string }>;

export default function DotIcon({ name, size = 24, className, label }: { name: DotIconName; size?: number; className?: string; label?: string }) {
  const { lit, faint } = PATHS[name];
  return (
    <svg viewBox="0 0 14 14" width={size} height={size} fill="none" stroke="currentColor" strokeLinecap="round" className={className} role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true} focusable="false">
      <path d={faint} strokeWidth={0.56} opacity={0.35} />
      <path d={lit} strokeWidth={1.64} />
    </svg>
  );
}

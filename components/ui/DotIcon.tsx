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

/** One dot as a path: two half circles. */
const dot = (x: number, y: number, r: number) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;

// Worked out once: for every icon, the lit dots and the faint dots.
const PATHS = Object.fromEntries(Object.entries(GRID).map(([name, rows]) => {
  let lit = "", faint = "";
  rows.forEach((row, y) => [...row].forEach((c, x) => {
    if (c === "#") lit += dot(x * 2 + 1, y * 2 + 1, 0.82);
    else faint += dot(x * 2 + 1, y * 2 + 1, 0.28);
  }));
  return [name, { lit, faint }];
})) as Record<DotIconName, { lit: string; faint: string }>;

export default function DotIcon({ name, size = 24, className, label }: { name: DotIconName; size?: number; className?: string; label?: string }) {
  const { lit, faint } = PATHS[name];
  return (
    <svg viewBox="0 0 14 14" width={size} height={size} fill="currentColor" className={className} role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true} focusable="false">
      <path d={faint} opacity={0.35} />
      <path d={lit} />
    </svg>
  );
}

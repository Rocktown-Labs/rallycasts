/** Mini bracket diagrams for the format cards: flat strokes, no gradients. */

export const SingleEliminationDiagram = ({ active }: { active: boolean }) => (
  <svg
    aria-hidden="true"
    className={active ? "text-primary" : "text-muted-foreground"}
    fill="none"
    height="56"
    viewBox="0 0 200 56"
    width="100%"
  >
    <g stroke="currentColor" strokeLinecap="round" strokeWidth="1.5">
      <rect height="10" rx="2" width="44" x="8" y="6" />
      <rect height="10" rx="2" width="44" x="8" y="22" />
      <rect height="10" rx="2" width="44" x="8" y="40" />
      <path d="M52 11h10v16H52M62 19h12" />
      <path d="M52 45h22" />
      <rect height="10" rx="2" width="44" x="74" y="14" />
      <rect height="10" rx="2" width="44" x="74" y="40" />
      <path d="M118 19h10v26h-10M128 32h12" />
    </g>
    <rect
      className="fill-primary/15"
      height="14"
      rx="3"
      stroke="currentColor"
      strokeWidth="1.5"
      width="50"
      x="140"
      y="25"
    />
    <text
      className="fill-current font-mono"
      fontSize="8"
      textAnchor="middle"
      x="165"
      y="35"
    >
      FINAL
    </text>
  </svg>
);

export const RoundRobinDiagram = ({ active }: { active: boolean }) => {
  const cells = Array.from({ length: 16 }, (_, index) => ({
    column: index % 4,
    filled: [1, 4, 6, 9, 11, 14].includes(index),
    row: Math.floor(index / 4),
  }));
  return (
    <svg
      aria-hidden="true"
      className={active ? "text-primary" : "text-muted-foreground"}
      fill="none"
      height="56"
      viewBox="0 0 200 56"
      width="100%"
    >
      {cells.map(({ column, filled, row }) => (
        <rect
          className={filled ? "fill-current" : "fill-current opacity-25"}
          height="9"
          key={`${row}-${column}`}
          rx="2"
          width="30"
          x={38 + column * 32}
          y={6 + row * 12}
        />
      ))}
    </svg>
  );
};

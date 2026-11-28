/** Single source of truth for colours and type used by canvas drawing (CSS mirrors these as variables). */
export const theme = {
  bg: "#0b1210",
  text: "#f2f5f3",
  textDim: "#8aa39a",
  ball: "#5ff2d2",
  ballGlow: "rgba(95, 242, 210, 0.6)",
  gold: "#f5c542",
  good: "#3ddc84",
  warn: "#f5c542",
  bad: "#ff5b5b",
  font: "'Inter', system-ui, -apple-system, sans-serif",
  fontMono: "'JetBrains Mono', ui-monospace, Menlo, monospace",
} as const;

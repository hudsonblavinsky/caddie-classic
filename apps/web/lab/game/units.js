// Human-friendly units. Game math is in inches and seconds.

/** 27.4 → "2 ft 3 in"; 7 → "7 in"; 0 → "0 in" */
export function feetInches(inches) {
  if (!Number.isFinite(inches)) return "—";
  const total = Math.max(0, Math.round(inches));
  const ft = Math.floor(total / 12);
  const inch = total % 12;
  if (ft === 0) return `${inch} in`;
  if (inch === 0) return `${ft} ft`;
  return `${ft} ft ${inch} in`;
}

/** inches/second → "4.8 ft/s" */
export function feetPerSecond(ips) {
  if (!Number.isFinite(ips)) return "—";
  return `${(ips / 12).toFixed(1)} ft/s`;
}

export const feetToInches = (ft) => ft * 12;

/** Compact form for the scorecard: 22 → "1′ 10″", 7 → "7″", 24 → "2′". */
export function feetInchesShort(inches) {
  if (!Number.isFinite(inches)) return "—";
  const total = Math.max(0, Math.round(inches));
  const ft = Math.floor(total / 12);
  const inch = total % 12;
  if (ft === 0) return `${inch}″`;
  if (inch === 0) return `${ft}′`;
  return `${ft}′ ${inch}″`;
}

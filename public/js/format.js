export function formatCents(cents) {
  const rounded = Math.round(Number(cents));
  const safe = Number.isFinite(rounded) ? rounded : 0;
  const sign = safe < 0 ? "-" : "";
  const abs = Math.abs(safe);
  const euros = Math.floor(abs / 100);
  const remainder = abs % 100;
  return `${sign}${euros}.${String(remainder).padStart(2, "0")} €`;
}

// Number and duration formatting shared by the CLI and the ns.format shim.
const SUFFIXES = ["", "k", "m", "b", "t", "q", "Q", "s", "S", "o", "n"];

export function formatNumber(n: number, fractionalDigits = 3, suffixStart = 1000): string {
  if (!Number.isFinite(n)) return n > 0 ? "∞" : n < 0 ? "-∞" : "NaN";
  const abs = Math.abs(n);
  if (abs < suffixStart) {
    return n.toLocaleString("en-US", { maximumFractionDigits: fractionalDigits, minimumFractionDigits: 0 });
  }
  let tier = Math.floor(Math.log10(abs) / 3);
  if (tier >= SUFFIXES.length) return n.toExponential(fractionalDigits);
  let scaled = n / 1000 ** tier;
  if (Math.abs(Number(scaled.toFixed(fractionalDigits))) >= 1000 && tier + 1 < SUFFIXES.length) {
    tier++;
    scaled = n / 1000 ** tier;
  }
  return scaled.toFixed(fractionalDigits) + SUFFIXES[tier];
}

export function formatShort(n: number): string {
  return formatNumber(n, Math.abs(n) >= 1000 ? 2 : Number.isInteger(n) ? 0 : 2);
}

export function formatMoney(n: number): string {
  return (n < 0 ? "-$" : "$") + formatShort(Math.abs(n));
}

export function formatPercent(n: number, digits = 1): string {
  return `${(n * 100).toFixed(digits)}%`;
}

/** Compact duration like 3h02m or 41.2s, for game-time readouts. */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms)) return "never";
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(s < 10 ? 1 : 0)}s`;
  const totalMin = Math.floor(s / 60);
  if (totalMin < 60) return `${totalMin}m${String(Math.floor(s % 60)).padStart(2, "0")}s`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h < 48) return `${h}h${String(m).padStart(2, "0")}m`;
  return `${Math.floor(h / 24)}d${String(h % 24).padStart(2, "0")}h`;
}

/** The game's ns.format.time style: "1 hour 2 minutes 3 seconds". */
export function formatTimeLong(ms: number, showMs = false): string {
  let seconds = ms / 1000;
  const parts: string[] = [];
  const units: [string, number][] = [["day", 86400], ["hour", 3600], ["minute", 60]];
  for (const [name, size] of units) {
    if (seconds >= size) {
      const v = Math.floor(seconds / size);
      seconds -= v * size;
      parts.push(`${v} ${name}${v === 1 ? "" : "s"}`);
    }
  }
  const sec = showMs ? seconds.toFixed(3) : String(Math.floor(seconds));
  parts.push(`${sec} second${sec === "1" ? "" : "s"}`);
  return parts.join(" ");
}

/** Parse "24h", "90m", "1d12h", "3600s", "5000ms" or a bare number of seconds into ms. */
export function parseDuration(text: string): number {
  const t = text.trim();
  if (/^\d+(\.\d+)?$/.test(t)) return Number(t) * 1000;
  const re = /(\d+(?:\.\d+)?)(ms|d|h|m|s)/g;
  let total = 0;
  let consumed = 0;
  for (const m of t.matchAll(re)) {
    const v = Number(m[1]);
    const unit = m[2];
    total += v * { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }[unit as "ms"];
    consumed += m[0].length;
  }
  if (consumed !== t.length || consumed === 0) throw new Error(`Invalid duration "${text}" (try 24h, 90m, 1d12h)`);
  return total;
}

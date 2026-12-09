// --until conditions such as "territory>=1", "members>=12", "respect>=1e9". Any one being true stops the run.
export type Metric = "territory" | "members" | "respect" | "money" | "rep" | "power" | "wanted" | "income";
export interface Condition {
  metric: Metric;
  op: ">=" | "<=" | ">" | "<" | "=";
  value: number;
  text: string;
}
const METRICS: Metric[] = ["territory", "members", "respect", "money", "rep", "power", "wanted", "income"];

export function parseConditions(text: string | undefined): Condition[] {
  if (!text) return [];
  return text.split(",").map((part) => {
    const m = part.trim().match(/^([a-z]+)\s*(>=|<=|>|<|=)\s*([0-9.e+%-]+)$/i);
    if (!m || !METRICS.includes(m[1] as Metric)) {
      throw new Error(`Invalid --until condition "${part}". Use e.g. territory>=1, members>=12 (metrics: ${METRICS.join(", ")})`);
    }
    let value = Number(m[3].replace("%", ""));
    if (m[3].endsWith("%")) value /= 100;
    if (isNaN(value)) throw new Error(`Invalid number in --until condition "${part}"`);
    return { metric: m[1] as Metric, op: m[2] as Condition["op"], value, text: part.trim() };
  });
}

export function checkCondition(c: Condition, values: Record<Metric, number>): boolean {
  const v = values[c.metric];
  switch (c.op) {
    case ">=": return v >= c.value - 1e-12;
    case "<=": return v <= c.value + 1e-12;
    case ">": return v > c.value;
    case "<": return v < c.value;
    case "=": return Math.abs(v - c.value) < 1e-9;
  }
}

// Only used to build equipment description strings.
export function formatPercent(n: number, digits = 2): string {
  return `${(n * 100).toFixed(digits)}%`;
}
export const FormatsHaveChanged = { subscribe: (_fn: () => void) => () => {} };
export const FormatsNeedToChange = { emit: () => {}, subscribe: (_fn: () => void) => () => {} };

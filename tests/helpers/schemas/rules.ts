/** Returns true if `path` equals `prefix` or is nested beneath `prefix` (via `.` or `[]`). */
export function matchesPathPrefix(path: string, prefix: string): boolean {
  return (
    path === prefix ||
    path.startsWith(`${prefix}.`) ||
    path.startsWith(`${prefix}[]`)
  );
}

/** Reports any declared rule keys that were never exercised during verification. */
export function collectStaleRuleErrors(
  rules: Record<string, string>,
  used: ReadonlySet<string>,
  label: string,
): string[] {
  const stale: string[] = [];
  for (const key of Object.keys(rules)) {
    if (!used.has(key)) {
      stale.push(`Stale ${label} rule: '${key}'`);
    }
  }
  return stale;
}

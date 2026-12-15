export function readSkillPolicy(config: Record<string, unknown>): Record<string, unknown> {
  const value = config.skill_policy ?? config.skillPolicy;
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function skillListText(value: unknown): string {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string").join(", ")
    : "";
}

export function updateSkillPolicy(
  existing: Record<string, unknown>,
  enabled: boolean,
  allowMode: string,
  allowed: string,
  denied: string
): Record<string, unknown> {
  const list = (value: string): string[] => [
    ...new Set(
      value
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean)
    ),
  ];
  const policy: Record<string, unknown> = { ...existing, enabled };
  if (allowMode === "all") delete policy.allow;
  else policy.allow = list(allowed);
  const deny = list(denied);
  if (deny.length) policy.deny = deny;
  else delete policy.deny;
  return policy;
}

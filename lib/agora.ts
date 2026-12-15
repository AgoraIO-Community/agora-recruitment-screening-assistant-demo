export const TOKEN_LIFETIME_SECONDS = 600;

// RTM identities are shared across channels in the same Agora project.
export const AGENT_UID_MIN = 10_000_000;
export const AGENT_UID_LIMIT = 0x8000_0000;

export function isAgentUid(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[1-9]\d*$/.test(value) &&
    Number(value) >= AGENT_UID_MIN &&
    Number(value) < AGENT_UID_LIMIT
  );
}

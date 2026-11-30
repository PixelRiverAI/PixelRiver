// Is a person present? A leaf module (no imports), so the status line and the gates read it without loading service code.

/**
 * Why no human is present, or null: `PIXELRIVER_UNATTENDED=1` (an unattended run: CI, automation) or `CI=true`.
 */
export function unattendedReason(env: Record<string, string | undefined> = process.env): string | null {
  if (env?.PIXELRIVER_UNATTENDED === '1') return 'PIXELRIVER_UNATTENDED=1';
  if (env?.CI === 'true') return 'CI=true';
  return null;
}

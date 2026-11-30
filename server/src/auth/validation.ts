export function objectBody(body: unknown): Record<string, unknown> | null {
  return typeof body === 'object' && body !== null && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : null;
}

export function normalizedName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const name = value.trim();
  return name && Array.from(name).length <= 80 && !/[\u0000-\u001f\u007f]/.test(name) ? name : null;
}

export function normalizedEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  return email.length <= 254 &&
    !/[\u0000-\u001f\u007f]/.test(email) &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    ? email
    : null;
}

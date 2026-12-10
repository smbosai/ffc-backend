// Practice sessions are kept apart from the staff token.
export const PRACTICE_KEY = "ffc-practice-token";

export async function practiceApi<T>(path: string, init: RequestInit = {}): Promise<{ status: number; data: T }> {
  const res = await fetch(`/api/v1/practice${path}`, {
    ...init,
    headers: { "content-type": "application/json", authorization: `Bearer ${localStorage.getItem(PRACTICE_KEY) ?? ""}`, ...init.headers },
  });
  return { status: res.status, data: (await res.json().catch(() => ({}))) as T };
}

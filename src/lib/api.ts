// In-memory Admin PIN Bearer token (never persisted in localStorage/sessionStorage)
let adminToken = '';


export function setAdminToken(token: string): void {
  adminToken = token;
}

export function clearAdminToken(): void {
  adminToken = '';
}

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function apiFetch<T = unknown>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };

  if (adminToken) {
    headers.Authorization = `Bearer ${adminToken}`;
  }

  let res: Response;
  try {
    res = await fetch(path, { ...options, headers });
  } catch {
    throw new ApiError('Could not reach the server. Please check your connection and try again.', 0);
  }

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json')
    ? await res.json().catch(() => ({}))
    : null;

  if (!res.ok) {
    const errMsg =
      (data && typeof data === 'object' && 'error' in data && String((data as { error: unknown }).error)) ||
      'Something went wrong. Please try again.';
    const code =
      data && typeof data === 'object' && 'code' in data
        ? String((data as { code: unknown }).code)
        : undefined;
    if (res.status === 401 && code === 'PIN_REQUIRED') {
      window.dispatchEvent(new CustomEvent('deskwa:pin-required'));
    }
    throw new ApiError(errMsg, res.status, code);
  }

  return (data ?? {}) as T;
}

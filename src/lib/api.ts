export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function parseResponseData(res: Response): Promise<unknown> {
  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) return Promise.resolve(null);
  return res.json().catch(() => ({}));
}

function throwApiError(res: Response, data: unknown): never {
  const isObject = data !== null && typeof data === 'object';
  const errMsg =
    (isObject && 'error' in data && String((data as { error: unknown }).error)) ||
    'Something went wrong. Please try again.';
  const code = isObject && 'code' in data ? String((data as { code: unknown }).code) : undefined;
  if (res.status === 401 && code === 'PIN_REQUIRED') {
    window.dispatchEvent(new CustomEvent('deskwa:pin-required'));
  }
  throw new ApiError(errMsg, res.status, code);
}

export async function apiFetch<T = unknown>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };

  let res: Response;
  try {
    res = await fetch(path, { ...options, headers, credentials: 'same-origin' });
  } catch {
    throw new ApiError('Could not reach the server. Please check your connection and try again.', 0);
  }

  const data = await parseResponseData(res);
  if (!res.ok) throwApiError(res, data);
  return (data ?? {}) as T;
}

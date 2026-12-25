type ResponseLike =
  | { json: () => Promise<unknown>; ok: boolean; status: number; statusText: string }
  | Response;

export class ApiError extends Error {
  code?: string;
  status: number;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

export async function readApiJson<T = unknown>(
  request: Promise<unknown>
): Promise<T> {
  const response = (await request) as ResponseLike;

  if (!response.ok) {
    let message =
      response.statusText || `Request failed with status ${response.status}`;
    let code: string | undefined;

    try {
      const body = (await response.json()) as {
        code?: string;
        error?: string;
        message?: string;
      };
      if (typeof body?.message === "string" && body.message.trim().length > 0) {
        message = body.message;
      } else if (
        typeof body?.error === "string" &&
        body.error.trim().length > 0
      ) {
        message = body.error;
      }
      if (typeof body?.code === "string" && body.code.trim().length > 0) {
        code = body.code;
      }
    } catch {
      // Ignore non-JSON error responses and fall back to statusText.
    }

    throw new ApiError(message, response.status, code);
  }

  return (await response.json()) as T;
}

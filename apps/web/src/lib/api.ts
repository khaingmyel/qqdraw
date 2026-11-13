import type { BoardListItem, BoardMeta } from "@qqdraw/shared";

/**
 * Server Components and Server Actions talk to the API directly (localhost in
 * dev, an internal hostname in production), so they use the private URL.
 */
const serverBase = process.env.API_URL ?? "http://localhost:3001";

/**
 * Browser code uses the public URL. `NEXT_PUBLIC_*` values are inlined at
 * build time — set them in the root `.env` (`.env.example`).
 */
export const publicApiBase =
  process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function request<T>(
  base: string,
  path: string,
  init?: RequestInit,
): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body) headers.set("content-type", "application/json");

  const response = await fetch(`${base}${path}`, { ...init, headers });

  if (!response.ok) {
    let message = `Request failed with status ${response.status}`;
    try {
      const body = (await response.json()) as {
        error?: string;
        property?: string;
        message?: string;
        summary?: string;
      };

      if (body?.error) {
        message = body.error;
      } else if (body?.message || body?.summary) {
        // Elysia validation errors look like { property: "/title", message: "…" }
        const field = body.property?.replace(/^\//, "");
        message = [field, body.message ?? body.summary]
          .filter(Boolean)
          .join(": ");
      }
    } catch {
      // Non-JSON error body; keep the status-based message.
    }
    throw new ApiError(message, response.status);
  }

  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

function createClient(base: string) {
  return {
    async listBoards(): Promise<BoardListItem[]> {
      return request<BoardListItem[]>(base, "/api/boards");
    },

    async getBoard(id: string): Promise<BoardMeta | null> {
      try {
        return await request<BoardMeta>(base, `/api/boards/${id}`);
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
      }
    },

    async createBoard(title?: string): Promise<BoardMeta> {
      return request<BoardMeta>(base, "/api/boards", {
        method: "POST",
        body: JSON.stringify({ title }),
      });
    },

    async renameBoard(id: string, title: string): Promise<BoardMeta> {
      return request<BoardMeta>(base, `/api/boards/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ title }),
      });
    },

    async deleteBoard(id: string): Promise<void> {
      await request<{ ok: true }>(base, `/api/boards/${id}`, {
        method: "DELETE",
      });
    },
  };
}

export const serverApi = createClient(serverBase);
export const clientApi = createClient(publicApiBase);

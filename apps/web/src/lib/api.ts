import type {
  AccountUser,
  AddMemberResult,
  AdminAnalytics,
  AdminBoardListItem,
  AdminMeResponse,
  AdminPage,
  AdminSettingsResponse,
  AdminStats,
  AdminUserListItem,
  BoardBan,
  BoardListItem,
  BoardMember,
  BoardMeta,
  BoardVisibility,
  CreateAdminInput,
  InviteInfo,
  MeResponse,
  PendingInvite,
  PlatformAdmin,
  PlatformSettings,
  RecognitionRequest,
  RecognitionResponse,
} from "@qqdraw/shared";

/**
 * The API client.
 *
 * Two callers, two ways of being authenticated:
 *
 * - the browser sends the session cookie implicitly (`credentials: "include"`),
 *   which is what makes sign-in, sign-out and board writes work from a client
 *   component;
 * - Server Components and Actions run on the server, where there is no cookie
 *   jar — they forward the incoming request's `cookie` header instead. That is
 *   `serverApi()` in `server-api.ts`, which builds on `createClient` below.
 */

export const serverBase = process.env.API_URL ?? "http://localhost:3001";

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

export async function request<T>(
  base: string,
  path: string,
  init?: RequestInit,
  defaultHeaders?: HeadersInit,
): Promise<T> {
  const headers = new Headers(defaultHeaders);
  new Headers(init?.headers).forEach((value, key) => headers.set(key, value));
  if (init?.body) headers.set("content-type", "application/json");

  const response = await fetch(`${base}${path}`, {
    ...init,
    headers,
    // Harmless on the server, required from the browser: without it the
    // session cookie is dropped on the localhost:3000 → :3001 hop.
    credentials: "include",
  });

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

/** Query string for the paginated administrator lists. */
function adminQueryString(options: {
  query?: string;
  page?: number;
  pageSize?: number;
  visibility?: BoardVisibility;
}): string {
  const params = new URLSearchParams();
  const query = options.query?.trim();
  if (query) params.set("q", query);
  if (options.page !== undefined && options.page > 1) {
    params.set("page", String(options.page));
  }
  if (options.pageSize !== undefined) {
    params.set("pageSize", String(options.pageSize));
  }
  if (options.visibility) params.set("visibility", options.visibility);

  const queryString = params.toString();
  return queryString ? `?${queryString}` : "";
}

export function createClient(base: string, defaultHeaders?: HeadersInit) {
  const call = <T>(path: string, init?: RequestInit): Promise<T> =>
    request<T>(base, path, init, defaultHeaders);
  return {
    async me(): Promise<MeResponse> {
      return call<MeResponse>("/api/auth/me");
    },

    async signInDev(input: { email: string; name?: string }): Promise<{
      user: AccountUser;
    }> {
      return call<{ user: AccountUser }>("/api/auth/dev", {
        method: "POST",
        body: JSON.stringify(input),
      });
    },

    async googleOneTap(credential: string): Promise<{ user: AccountUser }> {
      return call<{ user: AccountUser }>("/api/auth/google/one-tap", {
        method: "POST",
        body: JSON.stringify({ credential }),
      });
    },

    async signOut(): Promise<void> {
      await call<{ ok: true }>("/api/auth/sign-out", { method: "POST" });
    },

    async signOutEverywhere(): Promise<void> {
      await call<{ ok: true }>("/api/account/sign-out-everywhere", {
        method: "POST",
      });
    },

    async deleteAccount(): Promise<void> {
      await call<{ ok: true }>("/api/account", { method: "DELETE" });
    },

    async listBoards(): Promise<BoardListItem[]> {
      return call<BoardListItem[]>("/api/boards");
    },

    async getBoard(id: string): Promise<BoardMeta | null> {
      try {
        return await call<BoardMeta>(`/api/boards/${id}`);
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
      }
    },

    async createBoard(
      title?: string,
      visibility?: BoardVisibility,
    ): Promise<BoardMeta> {
      return call<BoardMeta>("/api/boards", {
        method: "POST",
        body: JSON.stringify({ title, visibility }),
      });
    },

    async updateBoard(
      id: string,
      patch: { title?: string; visibility?: BoardVisibility },
    ): Promise<BoardMeta> {
      return call<BoardMeta>(`/api/boards/${id}`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
    },

    async deleteBoard(id: string): Promise<void> {
      await call<{ ok: true }>(`/api/boards/${id}`, { method: "DELETE" });
    },

    /**
     * Turns a crop of selected strokes into board content.
     *
     * Server-side by design: the answer is elements built by the same builder the
     * agent uses, so this tab learns no second element vocabulary.
     */
    async recognize(
      boardId: string,
      input: RecognitionRequest,
    ): Promise<RecognitionResponse> {
      return call<RecognitionResponse>(`/api/boards/${boardId}/recognize`, {
        method: "POST",
        body: JSON.stringify(input),
      });
    },

    async listBoardMembers(id: string): Promise<BoardMember[]> {
      return call<BoardMember[]>(`/api/boards/${id}/members`);
    },

    async inviteBoardMember(
      id: string,
      email: string,
    ): Promise<AddMemberResult> {
      return call<AddMemberResult>(`/api/boards/${id}/members`, {
        method: "POST",
        body: JSON.stringify({ email }),
      });
    },

    async listBoardInvites(id: string): Promise<PendingInvite[]> {
      return call<PendingInvite[]>(`/api/boards/${id}/invites`);
    },

    async revokeBoardInvite(id: string, inviteId: string): Promise<void> {
      await call<{ ok: true }>(`/api/boards/${id}/invites/${inviteId}`, {
        method: "DELETE",
      });
    },

    async listBoardBans(id: string): Promise<BoardBan[]> {
      return call<BoardBan[]>(`/api/boards/${id}/bans`);
    },

    async unbanBoardUser(id: string, userId: string): Promise<void> {
      await call<{ ok: true }>(`/api/boards/${id}/bans/${userId}`, {
        method: "DELETE",
      });
    },

    async getInvite(token: string): Promise<InviteInfo | null> {
      try {
        return await call<InviteInfo>(`/api/invites/${token}`);
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
      }
    },

    async acceptInvite(token: string): Promise<{ boardId: string }> {
      return call<{ boardId: string }>(`/api/invites/${token}/accept`, {
        method: "POST",
      });
    },

    async removeBoardMember(id: string, userId: string): Promise<void> {
      await call<{ ok: true }>(`/api/boards/${id}/members/${userId}`, {
        method: "DELETE",
      });
    },

    /** A disconnect, not a revocation: the membership stays. */
    async kickBoardUser(id: string, userId: string): Promise<void> {
      await call<{ ok: true }>(`/api/boards/${id}/kick`, {
        method: "POST",
        body: JSON.stringify({ userId }),
      });
    },

    /** Revokes access and drops the membership row. */
    async banBoardUser(id: string, userId: string): Promise<void> {
      await call<{ ok: true }>(`/api/boards/${id}/bans`, {
        method: "POST",
        body: JSON.stringify({ userId }),
      });
    },

    // --- Platform administration ---------------------------------------
    // A separate door (`/api/admin`) with its own cookie; using a board
    // session here authenticates as nobody, which is the point.

    async adminMe(): Promise<AdminMeResponse> {
      return call<AdminMeResponse>("/api/admin/auth/me");
    },

    async adminSignIn(input: {
      username: string;
      password: string;
    }): Promise<{ admin: PlatformAdmin }> {
      return call<{ admin: PlatformAdmin }>("/api/admin/auth/sign-in", {
        method: "POST",
        body: JSON.stringify(input),
      });
    },

    async adminSignOut(): Promise<void> {
      await call<{ ok: true }>("/api/admin/auth/sign-out", { method: "POST" });
    },

    async adminStats(): Promise<AdminStats> {
      return call<AdminStats>("/api/admin/stats");
    },

    async adminAnalytics(
      options: { from?: string; to?: string } = {},
    ): Promise<AdminAnalytics> {
      const params = new URLSearchParams();
      if (options.from) params.set("from", options.from);
      if (options.to) params.set("to", options.to);

      const query = params.toString();
      return call<AdminAnalytics>(
        `/api/admin/analytics${query ? `?${query}` : ""}`,
      );
    },

    async listAdminUsers(options: {
      query?: string;
      page?: number;
      pageSize?: number;
    } = {}): Promise<AdminPage<AdminUserListItem>> {
      return call<AdminPage<AdminUserListItem>>(
        `/api/admin/users${adminQueryString(options)}`,
      );
    },

    async deleteAdminUser(id: string): Promise<void> {
      await call<{ ok: true }>(`/api/admin/users/${id}`, { method: "DELETE" });
    },

    async listAdminBoards(options: {
      query?: string;
      page?: number;
      pageSize?: number;
      visibility?: BoardVisibility;
    } = {}): Promise<AdminPage<AdminBoardListItem>> {
      return call<AdminPage<AdminBoardListItem>>(
        `/api/admin/boards${adminQueryString(options)}`,
      );
    },

    async setAdminBoardVisibility(
      id: string,
      visibility: BoardVisibility,
    ): Promise<BoardMeta> {
      return call<BoardMeta>(`/api/admin/boards/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ visibility }),
      });
    },

    async deleteAdminBoard(id: string): Promise<void> {
      await call<{ ok: true }>(`/api/admin/boards/${id}`, { method: "DELETE" });
    },

    async listAdmins(): Promise<PlatformAdmin[]> {
      return call<PlatformAdmin[]>("/api/admin/admins");
    },

    async createAdmin(input: CreateAdminInput): Promise<PlatformAdmin> {
      return call<PlatformAdmin>("/api/admin/admins", {
        method: "POST",
        body: JSON.stringify(input),
      });
    },

    async deleteAdmin(id: string): Promise<void> {
      await call<{ ok: true }>(`/api/admin/admins/${id}`, { method: "DELETE" });
    },

    async adminSettings(): Promise<AdminSettingsResponse> {
      return call<AdminSettingsResponse>("/api/admin/settings");
    },

    async updateAdminSettings(patch: {
      aiEnabled?: boolean;
      aiAccess?: "everyone" | "whitelist";
      defaultBoardVisibility?: BoardVisibility;
      maxBoardsPerAccount?: number;
      /** `null` clears the administrator's value, returning to the deployment default. */
      agentAsksPerHour?: number | null;
    }): Promise<PlatformSettings> {
      return call<PlatformSettings>("/api/admin/settings", {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
    },

    async addAiWhitelist(email: string): Promise<void> {
      await call<{ ok: true }>("/api/admin/settings/ai/whitelist", {
        method: "POST",
        body: JSON.stringify({ email }),
      });
    },

    async removeAiWhitelist(userId: string): Promise<void> {
      await call<{ ok: true }>(
        `/api/admin/settings/ai/whitelist/${userId}`,
        { method: "DELETE" },
      );
    },
  };
}

export const clientApi = createClient(publicApiBase);

/**
 * Where the browser goes to download the account export.
 *
 * A navigation rather than a fetch: the API answers with `Content-Disposition`,
 * so the browser's own download handling names and saves the file.
 */
export function accountExportUrl(base: string = publicApiBase): string {
  return `${base}/api/account/export`;
}

/**
 * Where the browser goes to start Google sign-in.
 *
 * A top-level navigation, not a fetch: the API answers with a redirect to
 * Google, Google redirects back to the API, and the API finally sends the
 * browser to the gallery with a session cookie. Nothing about that flow can be
 * done from script, which is the point.
 */
export function googleSignInUrl(
  base: string = publicApiBase,
  next?: string,
): string {
  const url = new URL(`${base}/api/auth/google`);
  // The API stores this in the short-lived OAuth cookie and redirects back to it
  // after the exchange; it only accepts a relative path on this origin.
  if (next) url.searchParams.set("next", next);
  return url.toString();
}

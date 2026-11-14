"use client";

import type {
  AiAccess,
  AiWhitelistEntry,
  BoardVisibility,
  PlatformSettings,
} from "@qqdraw/shared";
import { MAX_AGENT_ASKS_PER_HOUR } from "@qqdraw/shared";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { ApiError, clientApi } from "@/lib/api";
import { formatRelativeTime } from "@/lib/format";

/**
 * The settings form.
 *
 * Two kinds of edit, deliberately different: the platform switches are held in
 * local state until **Save**, while the allow-list adds and removes immediately
 * (each row is a fact, not a draft). The sidebar and the board both read the
 * same tables, so a saved switch applies on the next ask; `router.refresh()`
 * pulls the new values through the server components.
 */

type Option<T extends string> = { value: T; label: string };

const AI_ACCESS_OPTIONS: readonly Option<AiAccess>[] = [
  { value: "everyone", label: "Everyone" },
  { value: "whitelist", label: "Only whitelisted" },
];

const VISIBILITY_OPTIONS: readonly Option<BoardVisibility>[] = [
  { value: "public", label: "Public" },
  { value: "private", label: "Private" },
];

function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative h-5 w-9 rounded-full transition-colors ${
        checked ? "bg-ink" : "bg-surface-active"
      }`}
    >
      <span
        className={`absolute top-[3px] left-[3px] size-3.5 rounded-full bg-surface transition-transform ${
          checked ? "translate-x-[19px]" : "translate-x-0"
        }`}
      />
    </button>
  );
}

function Segmented<T extends string>({
  value,
  options,
  onChange,
  disabled = false,
}: {
  value: T;
  options: readonly Option<T>[];
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  return (
    <div
      className={`inline-flex items-center gap-0.5 rounded-[5px] border border-line bg-surface-subtle p-0.5 ${
        disabled ? "opacity-50" : ""
      }`}
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            disabled={disabled}
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={`rounded-[3px] px-2.5 py-1 text-[11px] whitespace-nowrap transition-colors ${
              active
                ? "bg-surface text-ink shadow-card"
                : "text-secondary hover:text-ink"
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

function Row({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 border-b border-line py-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="max-w-md">
        <p className="text-[13px] font-medium">{title}</p>
        <p className="mt-1 text-[11px] leading-relaxed text-secondary">
          {description}
        </p>
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

export function SettingsPanel({
  settings,
  whitelist,
  agentAsksPerHourDefault,
}: {
  settings: PlatformSettings;
  whitelist: AiWhitelistEntry[];
  /** What `AGENT_ASKS_PER_HOUR` says here — the budget when the field is blank. */
  agentAsksPerHourDefault: number;
}) {
  const router = useRouter();

  const [aiEnabled, setAiEnabled] = useState(settings.aiEnabled);
  const [aiAccess, setAiAccess] = useState<AiAccess>(settings.aiAccess);
  const [visibility, setVisibility] = useState<BoardVisibility>(
    settings.defaultBoardVisibility,
  );
  const [maxBoards, setMaxBoards] = useState(
    String(settings.maxBoardsPerAccount),
  );
  /**
   * Held as text, not a number: an empty field means "use the deployment
   * default", and a number input that coerces to 0 on empty would silently
   * become a budget of zero the moment someone cleared it.
   */
  const [asksPerHour, setAsksPerHour] = useState(
    settings.agentAsksPerHour === null ? "" : String(settings.agentAsksPerHour),
  );

  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const [email, setEmail] = useState("");
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);

  function touch(): void {
    setSaved(false);
    setError(null);
  }

  async function save(): Promise<void> {
    const parsed = Number(maxBoards);
    if (!Number.isInteger(parsed) || parsed < 0) {
      setError("Boards per account must be 0 or a positive whole number");
      setSaved(false);
      return;
    }

    const asksText = asksPerHour.trim();
    let asks: number | null = null;
    if (asksText !== "") {
      const value = Number(asksText);
      if (
        !Number.isInteger(value) ||
        value < 1 ||
        value > MAX_AGENT_ASKS_PER_HOUR
      ) {
        setError(
          `Turns per hour must be a whole number from 1 to ${MAX_AGENT_ASKS_PER_HOUR}, or blank for the deployment default`,
        );
        setSaved(false);
        return;
      }
      asks = value;
    }

    setPending(true);
    setError(null);
    setSaved(false);

    try {
      await clientApi.updateAdminSettings({
        aiEnabled,
        aiAccess,
        defaultBoardVisibility: visibility,
        maxBoardsPerAccount: parsed,
        // `null` is sent, not omitted: clearing the field has to clear the
        // stored value, or a deployment default could never be restored from
        // here once someone typed a number.
        agentAsksPerHour: asks,
      });
      setSaved(true);
      router.refresh();
    } catch (cause) {
      setError(
        cause instanceof ApiError ? cause.message : "Could not save the settings",
      );
    } finally {
      setPending(false);
    }
  }

  async function addAccount(): Promise<void> {
    const value = email.trim();
    if (value === "") return;

    setAdding(true);
    setAddError(null);

    try {
      await clientApi.addAiWhitelist(value);
      setEmail("");
      router.refresh();
    } catch (cause) {
      setAddError(
        cause instanceof ApiError
          ? cause.message
          : "Could not add the account",
      );
    } finally {
      setAdding(false);
    }
  }

  async function removeAccount(userId: string): Promise<void> {
    setRemovingId(userId);
    setAddError(null);

    try {
      await clientApi.removeAiWhitelist(userId);
      router.refresh();
    } catch (cause) {
      setAddError(
        cause instanceof ApiError
          ? cause.message
          : "Could not remove the account",
      );
    } finally {
      setRemovingId(null);
    }
  }

  return (
    <div className="mt-8 max-w-3xl">
      <section>
        <h2 className="text-[11px] font-medium tracking-[0.08em] text-secondary uppercase">
          Artificial intelligence
        </h2>
        <p className="mt-1 font-mono text-[11px] tabular-nums text-muted">
          {aiEnabled ? "enabled" : "off"}
        </p>

        <div className="mt-3 border-t border-line">
          <Row
            title="The agent"
            description="Turning this off removes the ask panel from every board and refuses every turn, whatever the allow-list says."
          >
            <Toggle
              checked={aiEnabled}
              label="Enable the agent"
              onChange={(next) => {
                setAiEnabled(next);
                touch();
              }}
            />
          </Row>

          <Row
            title="Who may use it"
            description="Everyone can ask while signed in, or only the accounts on the allow-list below. Guests always have to sign in."
          >
            <Segmented
              value={aiAccess}
              options={AI_ACCESS_OPTIONS}
              disabled={!aiEnabled}
              onChange={(next) => {
                setAiAccess(next);
                touch();
              }}
            />
          </Row>

          <Row
            title="Turns per hour"
            description={`How many requests one account may start each hour. A turn costs money and seconds, so the budget follows the account rather than the board. Accounts on the allow-list are exempt, so under “Only whitelisted” this number never applies. Blank uses this deployment's default of ${agentAsksPerHourDefault}.`}
          >
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={1}
                max={MAX_AGENT_ASKS_PER_HOUR}
                inputMode="numeric"
                value={asksPerHour}
                placeholder={String(agentAsksPerHourDefault)}
                aria-label="Turns per hour"
                onChange={(event) => {
                  setAsksPerHour(event.target.value);
                  touch();
                }}
                className="h-8 w-24 rounded-control border border-line bg-surface-subtle px-2.5 text-sm tabular-nums outline-none placeholder:text-muted focus-visible:bg-surface"
              />
              {asksPerHour.trim() !== "" ? (
                <button
                  type="button"
                  onClick={() => {
                    setAsksPerHour("");
                    touch();
                  }}
                  className="text-[11px] text-secondary underline-offset-2 hover:text-ink hover:underline"
                >
                  use default
                </button>
              ) : (
                <span className="font-mono text-[11px] tabular-nums text-muted">
                  default
                </span>
              )}
            </div>
          </Row>

          <div className="border-b border-line py-4">
            <p className="text-[13px] font-medium">Allow-list</p>
            <p className="mt-1 text-[11px] leading-relaxed text-secondary">
              Listed accounts are never throttled: they get unlimited turns, and
              under “Only whitelisted” they are also the only ones let in. The
              account must have signed in once, so it has an email address to
              match.
            </p>

            <form
              onSubmit={(event) => {
                event.preventDefault();
                void addAccount();
              }}
              className="mt-3 flex flex-wrap items-center gap-1.5"
            >
              <input
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="account@example.com"
                aria-label="Account email to allow"
                className="h-8 w-64 rounded-control border border-line bg-surface-subtle px-2.5 text-sm outline-none placeholder:text-muted focus-visible:bg-surface"
              />
              <button
                type="submit"
                disabled={adding || email.trim() === ""}
                className="h-8 rounded-control border border-line px-3 text-[11px] text-secondary transition-colors hover:border-line-strong hover:text-ink disabled:opacity-60"
              >
                {adding ? "Adding…" : "Add account"}
              </button>
            </form>

            {addError ? (
              <p role="alert" className="mt-2 text-[11px] text-secondary">
                {addError}
              </p>
            ) : null}

            {whitelist.length === 0 ? (
              <p className="mt-3 border-t border-line pt-3 text-[11px] text-muted">
                No accounts on the allow-list.
              </p>
            ) : (
              <ul className="mt-3 border-t border-line">
                {whitelist.map((entry) => (
                  <li
                    key={entry.userId}
                    className="flex items-center justify-between gap-3 border-b border-line py-2"
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-[13px]">
                        {entry.name}
                      </span>
                      <span className="block truncate font-mono text-[11px] text-muted">
                        {entry.email}
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-3">
                      <span className="rounded-control border border-line px-1.5 py-0.5 font-mono text-[10px] text-secondary">
                        unlimited
                      </span>
                      <span className="font-mono text-[10px] text-muted">
                        {formatRelativeTime(entry.addedAt)}
                      </span>
                      <button
                        type="button"
                        disabled={removingId === entry.userId}
                        onClick={() => void removeAccount(entry.userId)}
                        className="h-6 rounded-control border border-line px-2 text-[11px] text-secondary transition-colors hover:border-line-strong hover:text-ink disabled:opacity-60"
                      >
                        {removingId === entry.userId ? "Removing…" : "Remove"}
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </section>

      <section className="mt-8">
        <h2 className="text-[11px] font-medium tracking-[0.08em] text-secondary uppercase">
          Boards
        </h2>

        <div className="mt-3 border-t border-line">
          <Row
            title="Default visibility"
            description="Applied when someone creates a board without choosing one."
          >
            <Segmented
              value={visibility}
              options={VISIBILITY_OPTIONS}
              onChange={(next) => {
                setVisibility(next);
                touch();
              }}
            />
          </Row>

          <Row
            title="Boards per account"
            description="0 means unlimited. Checked when a board is created, so it applies to new boards only."
          >
            <input
              type="number"
              min={0}
              step={1}
              value={maxBoards}
              onChange={(event) => {
                setMaxBoards(event.target.value);
                touch();
              }}
              aria-label="Maximum boards per account"
              className="h-8 w-24 rounded-control border border-line bg-surface-subtle px-2.5 text-right font-mono text-sm tabular-nums outline-none focus-visible:bg-surface"
            />
          </Row>
        </div>
      </section>

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => void save()}
          disabled={pending}
          className="h-8 rounded-control bg-ink px-4 text-xs font-medium text-surface transition-opacity hover:opacity-90 disabled:opacity-60"
        >
          {pending ? "Saving…" : "Save settings"}
        </button>
        {saved ? (
          <p role="status" className="text-[11px] text-secondary">
            Saved.
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="text-[11px] text-secondary">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}

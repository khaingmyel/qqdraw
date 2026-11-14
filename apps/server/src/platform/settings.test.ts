import { describe, expect, test } from "bun:test";
import type { PlatformSettings } from "@qqdraw/shared";
import { capabilityFrom } from "./settings";

const BASE: PlatformSettings = {
  aiEnabled: true,
  aiAccess: "everyone",
  defaultBoardVisibility: "public",
  maxBoardsPerAccount: 0,
  agentAsksPerHour: null,
  updatedAt: new Date(0).toISOString(),
};

describe("capabilityFrom", () => {
  test("lets any signed-in account in when access is everyone", () => {
    const capability = capabilityFrom(BASE, "alice", false);

    expect(capability.allowed).toBe(true);
    expect(capability.reason).toBeNull();
  });

  test("refuses an unlisted account when access is the allow-list", () => {
    const capability = capabilityFrom(
      { ...BASE, aiAccess: "whitelist" },
      "alice",
      false,
    );

    expect(capability.allowed).toBe(false);
    expect(capability.reason).toBe("not-whitelisted");
  });

  test("lets a listed account in when access is the allow-list", () => {
    const capability = capabilityFrom(
      { ...BASE, aiAccess: "whitelist" },
      "alice",
      true,
    );

    expect(capability.allowed).toBe(true);
    expect(capability.reason).toBeNull();
  });

  test("a listed account is unlimited even when everyone may ask", () => {
    // The list is not only a door: listing under `everyone` is an administrator
    // saying "this account is trusted", so it must not be throttled either.
    const capability = capabilityFrom(BASE, "alice", true);

    expect(capability.allowed).toBe(true);
    expect(capability.unlimitedTurns).toBe(true);
  });

  test("an unlisted account under everyone is allowed but still budgeted", () => {
    const capability = capabilityFrom(BASE, "alice", false);

    expect(capability.allowed).toBe(true);
    expect(capability.unlimitedTurns).toBe(false);
  });

  test("a refusal is never unlimited", () => {
    const off = capabilityFrom({ ...BASE, aiEnabled: false }, "alice", true);
    const unlisted = capabilityFrom(
      { ...BASE, aiAccess: "whitelist" },
      "alice",
      false,
    );
    const guest = capabilityFrom(BASE, null, false);

    for (const capability of [off, unlisted, guest]) {
      expect(capability.allowed).toBe(false);
      expect(capability.unlimitedTurns).toBe(false);
    }
  });

  test("a guest is told to sign in rather than treated as unlisted", () => {
    const capability = capabilityFrom({ ...BASE, aiAccess: "whitelist" }, null, false);

    expect(capability.enabled).toBe(true);
    expect(capability.reason).toBe("sign-in");
  });

  test("the platform switch beats the allow-list", () => {
    const capability = capabilityFrom({ ...BASE, aiEnabled: false }, "alice", true);

    expect(capability.enabled).toBe(false);
    expect(capability.allowed).toBe(false);
    expect(capability.reason).toBe("off");
  });
});

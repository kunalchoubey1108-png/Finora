import { afterEach, describe, expect, it, vi } from "vitest";
import { getCallStatus, liveCallsEnabled, startCall } from "../lib/calleClient";

const call = { toPhone: "+919876543210", goal: "test goal" };
const TOKEN = JSON.stringify({ token: { access_token: "test-token" } });

function setEnv(env: { live?: string; token?: string; allowed?: string }) {
  vi.stubEnv("ENABLE_LIVE_CALLS", env.live ?? "");
  vi.stubEnv("CALLE_TOKEN_CACHE_JSON", env.token ?? "");
  vi.stubEnv("CALLE_ALLOWED_NUMBERS", env.allowed ?? "");
}

afterEach(() => vi.unstubAllEnvs());

describe("demo mode (default)", () => {
  it("is on when nothing is configured", () => {
    setEnv({});
    expect(liveCallsEnabled()).toBe(false);
  });

  it("simulates a call instead of dialling", async () => {
    setEnv({});
    const run = await startCall(call);
    expect(run.status).toBe("simulated");
    expect(run.run_id.startsWith("demo-")).toBe(true);
  });

  it("still rejects malformed phone numbers", async () => {
    setEnv({});
    await expect(startCall({ ...call, toPhone: "12345" })).rejects.toThrow(/international format/);
  });

  it("returns a simulated status for demo run ids", async () => {
    setEnv({});
    const status = await getCallStatus("demo-abc");
    expect(status.status).toBe("simulated");
  });

  it("refuses to look up real run ids while live calling is off", async () => {
    setEnv({});
    await expect(getCallStatus("run_real_123")).rejects.toThrow(/disabled/);
  });
});

describe("going live", () => {
  it("needs both the opt-in flag and a token", () => {
    setEnv({ live: "true" });
    expect(liveCallsEnabled()).toBe(false);
    setEnv({ token: TOKEN });
    expect(liveCallsEnabled()).toBe(false);
    setEnv({ live: "true", token: TOKEN });
    expect(liveCallsEnabled()).toBe(true);
  });

  it("only accepts the exact value 'true' for the flag", () => {
    setEnv({ live: "1", token: TOKEN });
    expect(liveCallsEnabled()).toBe(false);
  });

  it("rejects numbers that are not on the allow list", async () => {
    setEnv({ live: "true", token: TOKEN, allowed: "+911111111111" });
    await expect(startCall(call)).rejects.toThrow(/allowed list/);
  });

  it("rejects every number when the allow list is empty", async () => {
    setEnv({ live: "true", token: TOKEN, allowed: "" });
    await expect(startCall(call)).rejects.toThrow(/allowed list/);
  });
});

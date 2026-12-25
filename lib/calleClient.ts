/**
 * Production-safe wrapper around the bundled CALL-E CLI.
 *
 * Vercel functions do not have access to a developer's global `calle` binary
 * or home-directory token cache. The CLI is installed as an application
 * dependency and its token cache is reconstructed in the function's writable
 * temporary directory from the encrypted CALLE_TOKEN_CACHE_JSON secret.
 */
import { createHash, randomUUID } from "crypto";
import { mkdirSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { runCli } from "@call-e/cli/lib/cli.js";

const DEFAULT_CALLE_SERVER_URL =
  "https://seleven-mcp-sg.airudder.com/mcp/openagent_oauth";
const CALLE_ENV = {
  CALLE_SOURCE: "skills_sh",
  CALLE_INTEGRATION: "skills_sh_skill",
  CALLE_INTEGRATION_VERSION: "0.1.0",
};

export type CallePlan = {
  plan_id: string;
  status: string;
  to_phone: string;
  goal: string;
  language?: string;
  region?: string;
  [key: string]: unknown;
};

export type CalleRun = {
  run_id: string;
  plan_id: string;
  status: string;
  result?: {
    summary?: string;
    transcript?: string;
    outcome?: string;
    sentiment_score?: number;
    [key: string]: unknown;
  };
  next_action?: {
    action: string;
    instruction: string;
    required_user_input?: { key: string; label: string; reason: string }[];
  };
  [key: string]: unknown;
};

export type CalleStatus = {
  run_id: string;
  status: string;
  result?: CalleRun["result"];
  [key: string]: unknown;
};

// ─── Live-call safety ────────────────────────────────────────────────────────
// The public demo must never dial a real phone. Live calling needs an explicit
// opt-in (ENABLE_LIVE_CALLS=true plus a CALL-E token) AND the destination must
// be on CALLE_ALLOWED_NUMBERS. Otherwise calls are simulated.
const DEMO_PREFIX = "demo-";
const E164 = /^\+[1-9]\d{7,14}$/;

export function liveCallsEnabled(): boolean {
  return process.env.ENABLE_LIVE_CALLS === "true" && !!process.env.CALLE_TOKEN_CACHE_JSON;
}

function allowedNumbers(): string[] {
  return (process.env.CALLE_ALLOWED_NUMBERS ?? "")
    .split(",")
    .map((n) => n.trim())
    .filter(Boolean);
}

function assertValidPhone(toPhone: string) {
  if (!E164.test(toPhone)) {
    throw new Error("Phone number must be in international format, for example +919876543210.");
  }
}

function assertLiveCallAllowed(toPhone: string) {
  assertValidPhone(toPhone);
  if (!allowedNumbers().includes(toPhone)) {
    throw new Error("This number is not on the allowed list for live calls.");
  }
}

function simulateRun(): CalleRun {
  const id = randomUUID();
  return { run_id: `${DEMO_PREFIX}${id}`, plan_id: `${DEMO_PREFIX}plan-${id}`, status: "simulated" };
}

function prepareTokenCache() {
  const rawTokenCache = process.env.CALLE_TOKEN_CACHE_JSON;
  if (!rawTokenCache) {
    throw new Error(
      "CALL-E is not configured. Add CALLE_TOKEN_CACHE_JSON to the deployment environment before placing live calls.",
    );
  }

  let tokenCache: unknown;
  try {
    tokenCache = JSON.parse(rawTokenCache);
  } catch {
    throw new Error("CALLE_TOKEN_CACHE_JSON must contain valid JSON from CALL-E's token cache.");
  }

  if (
    !tokenCache ||
    typeof tokenCache !== "object" ||
    !("token" in tokenCache) ||
    !tokenCache.token ||
    typeof tokenCache.token !== "object" ||
    !("access_token" in tokenCache.token) ||
    typeof tokenCache.token.access_token !== "string" ||
    !tokenCache.token.access_token
  ) {
    throw new Error("CALLE_TOKEN_CACHE_JSON does not contain a usable CALL-E access token.");
  }

  const serverUrl = process.env.CALLE_SERVER_URL || DEFAULT_CALLE_SERVER_URL;
  const cacheRoot = join(tmpdir(), "calle-mcp", "cli");
  const serverHash = createHash("md5").update(serverUrl, "utf8").digest("hex");
  const cacheDirectory = join(cacheRoot, serverHash);
  mkdirSync(cacheDirectory, { recursive: true, mode: 0o700 });
  writeFileSync(join(cacheDirectory, "token.json"), JSON.stringify(tokenCache), {
    encoding: "utf8",
    mode: 0o600,
  });

  return { cacheRoot, serverUrl };
}

async function runCalle(args: string[]) {
  const { cacheRoot, serverUrl } = prepareTokenCache();
  let stdout = "";
  let stderr = "";
  const exitCode = await runCli(
    [...args, "--cache-root", cacheRoot, "--server-url", serverUrl],
    {
      env: { ...process.env, ...CALLE_ENV },
      stdout: (text: string) => { stdout += text; },
      stderr: (text: string) => { stderr += text; },
    },
  );
  if (exitCode !== 0) {
    throw new Error(stderr.trim() || "CALL-E did not complete the request.");
  }
  return JSON.parse(stdout) as Record<string, unknown>;
}

export async function planCall(params: {
  toPhone: string;
  goal: string;
  language?: string;
  region?: string;
}): Promise<CallePlan> {
  if (!liveCallsEnabled()) throw new Error("Live calling is disabled on this deployment.");
  assertLiveCallAllowed(params.toPhone);
  const args = ["call", "plan", "--to-phone", params.toPhone, "--goal", params.goal, "--json"];
  if (params.language) args.push("--language", params.language);
  if (params.region) args.push("--region", params.region);
  return runCalle(args) as Promise<CallePlan>;
}

export async function runCall(planId: string, confirmToken: string): Promise<CalleRun> {
  if (!liveCallsEnabled()) throw new Error("Live calling is disabled on this deployment.");
  return runCalle([
    "call",
    "run",
    "--plan-id",
    planId,
    "--confirm-token",
    confirmToken,
    "--json",
  ]) as Promise<CalleRun>;
}

export async function getCallStatus(runId: string): Promise<CalleStatus> {
  if (runId.startsWith(DEMO_PREFIX)) {
    return {
      run_id: runId,
      status: "simulated",
      result: {
        summary: "Simulated call. Demo mode is on, so no real call was placed.",
        outcome: "simulated",
      },
    };
  }
  if (!liveCallsEnabled()) throw new Error("Live calling is disabled on this deployment.");
  return runCalle(["call", "status", "--run-id", runId, "--json"]) as Promise<CalleStatus>;
}

export async function startCall(params: {
  toPhone: string;
  goal: string;
  language?: string;
  region?: string;
}): Promise<CalleRun> {
  if (!liveCallsEnabled()) {
    assertValidPhone(params.toPhone);
    return simulateRun();
  }
  assertLiveCallAllowed(params.toPhone);
  const args = ["call", "start", "--to-phone", params.toPhone, "--goal", params.goal, "--json"];
  if (params.language) args.push("--language", params.language);
  if (params.region) args.push("--region", params.region);
  return runCalle(args) as Promise<CalleRun>;
}

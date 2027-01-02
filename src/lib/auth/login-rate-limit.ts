import crypto from "crypto";
import { clientIp } from "@/lib/client-ip";
import { deleteCached, incrementCounter } from "@/lib/utils/if-cache";

const WINDOW_SECONDS = 15 * 60;
const CLIENT_LIMIT = 10; // attempts on one account from one IP per window
const ACCOUNT_LIMIT = 50; // attempts on one account from all IPs per window

// Attempts are counted in the database so the limits hold across serverless
// instances. Hashing keeps emails and IP addresses out of the cache table.
function attemptKeys(email: string, request: Request) {
  const hash = (value: string) =>
    crypto.createHash("sha256").update(value).digest("hex");
  return {
    client: `rate:login:client:${hash(`${clientIp(request)} ${email}`)}`,
    account: `rate:login:account:${hash(email)}`,
  };
}

/** Counts a login attempt and reports whether it is over the limits. */
export async function isLoginRateLimited(email: string, request: Request) {
  const keys = attemptKeys(email, request);
  try {
    const clientAttempts = await incrementCounter(keys.client, WINDOW_SECONDS);
    // Checked first, so a single client can't use up the account's limit and
    // lock the pilot out everywhere.
    if (clientAttempts > CLIENT_LIMIT) return true;

    const accountAttempts = await incrementCounter(keys.account, WINDOW_SECONDS);
    return accountAttempts > ACCOUNT_LIMIT;
  } catch {
    // The cache already logged it. A broken counter must not keep everyone out.
    return false;
  }
}

/** Forgets earlier attempts once the pilot has shown who they are. */
export async function clearLoginAttempts(email: string, request: Request) {
  const keys = attemptKeys(email, request);
  try {
    await Promise.all([deleteCached(keys.client), deleteCached(keys.account)]);
  } catch {
    // The cache already logged it, and the counters expire with their window.
  }
}

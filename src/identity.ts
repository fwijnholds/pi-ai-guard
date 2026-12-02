import { execFileSync } from "node:child_process";
import { hostname, userInfo } from "node:os";

export interface UserDetails {
  email: string;
  os_username?: string;
  hostname?: string;
  client_platform?: string;
  client_version?: string;
}

export interface IdentityOptions {
  configuredEmail?: string;
  piVersion?: string;
  extensionVersion: string;
  /** Injectable for tests. */
  gitEmail?: () => string | undefined;
}

export function gitGlobalEmail(): string | undefined {
  try {
    const out = execFileSync("git", ["config", "--global", "user.email"], {
      encoding: "utf8",
      timeout: 2000,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return out || undefined;
  } catch {
    return undefined;
  }
}

function safe<T>(fn: () => T): T | undefined {
  try {
    return fn();
  } catch {
    return undefined;
  }
}

/** Resolve user_details. Returns undefined email when none could be determined. */
export function resolveIdentity(opts: IdentityOptions): Omit<UserDetails, "email"> & { email: string | undefined } {
  const email = opts.configuredEmail || (opts.gitEmail ?? gitGlobalEmail)();
  const parts = [opts.piVersion ? `pi/${opts.piVersion}` : undefined, `island-guard/${opts.extensionVersion}`];
  return {
    email,
    os_username: safe(() => userInfo().username),
    hostname: safe(() => hostname()),
    client_platform: process.platform,
    client_version: parts.filter(Boolean).join(" "),
  };
}

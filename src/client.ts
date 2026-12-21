/**
 * Minimal IPWho.org API client for the AI SDK tools.
 *
 * Contract: https://api.ipwho.org (openapi.yaml, https://www.ipwho.org/docs).
 * The API key is sent in the X-API-Key header, never in the URL, and is never
 * echoed back in errors.
 */

export const DEFAULT_API_BASE = "https://api.ipwho.org";
export const USER_AGENT = "ipwho-ai-sdk/0.1.0 (+https://github.com/lavrox/ipwho-ai-sdk)";

/** Max IPs per bulk call. A safety cap chosen by this package, not an API limit. */
export const MAX_BULK_IPS = 100;

/** The groups of fields the API can return, usable in the `get` parameter. */
export const FIELD_GROUPS = ["geoLocation", "timezone", "flag", "currency", "connection", "security"] as const;
export type FieldGroup = (typeof FIELD_GROUPS)[number];

const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

/** True for a syntactically valid IPv4 or IPv6 address (no ports, no CIDR, no zone IDs). */
export function isIpAddress(value: string): boolean {
  if (IPV4.test(value)) return true;
  if (!value.includes(":") || !/^[0-9A-Fa-f:.]+$/.test(value)) return false;
  try {
    new URL(`http://[${value}]/`);
    return true;
  } catch {
    return false;
  }
}

export interface IpwhoConfig {
  /** Your IPWho.org API key. Defaults to the IPWHO_API_KEY environment variable. */
  apiKey?: string;
  /** Override the API base URL. Defaults to https://api.ipwho.org. */
  apiBase?: string;
  /** Request timeout in milliseconds. Defaults to 15000. */
  timeoutMs?: number;
  /** A custom fetch implementation (for tests or proxies). */
  fetch?: typeof fetch;
}

export class IpwhoError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "IpwhoError";
    this.status = status;
  }
}

/** Remove the `userAgent` block: it describes the HTTP client that made the request, not the IP. */
function trim(data: unknown): unknown {
  if (data && typeof data === "object" && !Array.isArray(data)) {
    const { userAgent: _ignored, ...rest } = data as Record<string, unknown>;
    return rest;
  }
  return data;
}

export async function ipwhoRequest(config: IpwhoConfig, path: string): Promise<unknown> {
  const apiKey = config.apiKey ?? (typeof process !== "undefined" ? process.env?.IPWHO_API_KEY : undefined);
  if (!apiKey) {
    throw new IpwhoError("IPWHO_API_KEY is required. Set it in the environment or pass { apiKey } when creating the tool.", 0);
  }
  const base = (config.apiBase ?? DEFAULT_API_BASE).replace(/\/+$/, "");
  const doFetch = config.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));

  let res: Response;
  try {
    res = await doFetch(`${base}${path}`, {
      method: "GET",
      headers: { "X-API-Key": apiKey, Accept: "application/json", "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(config.timeoutMs ?? 15_000),
    });
  } catch (err) {
    const reason = err instanceof Error && err.name === "TimeoutError" ? "timed out" : "failed (network error)";
    throw new IpwhoError(`The request to the IPWho.org API ${reason}. Try again shortly.`, 0);
  }

  const text = await res.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    /* non-JSON body: keep the text */
  }
  const failed = !res.ok || (isObject(body) && body.success === false);
  if (failed) throw new IpwhoError(describeError(res.status, body), res.status);
  return body;
}

export async function lookupIp(config: IpwhoConfig, ip: string, fields?: readonly FieldGroup[]): Promise<unknown> {
  if (!isIpAddress(ip)) throw new IpwhoError(`"${clip(ip)}" is not a valid IPv4 or IPv6 address.`, 400);
  const qs = fields && fields.length ? `?get=${encodeURIComponent(fields.join(","))}` : "";
  const body = await ipwhoRequest(config, `/ip/${encodeURIComponent(ip)}${qs}`);
  return trim(isObject(body) ? body.data : body);
}

export async function lookupBulk(config: IpwhoConfig, ips: readonly string[]): Promise<unknown[]> {
  if (ips.length === 0) throw new IpwhoError("Provide at least one IP address.", 400);
  if (ips.length > MAX_BULK_IPS) {
    throw new IpwhoError(`Too many IPs: ${ips.length}. Up to ${MAX_BULK_IPS} per call; split the list.`, 400);
  }
  const bad = ips.filter((ip) => !isIpAddress(ip));
  if (bad.length) {
    throw new IpwhoError(
      `Not valid IP addresses: ${bad.slice(0, 5).map(clip).join(", ")}${bad.length > 5 ? ` (+${bad.length - 5} more)` : ""}.`,
      400,
    );
  }
  const body = await ipwhoRequest(config, `/bulk/${ips.map(encodeURIComponent).join(",")}`);
  const rows = isObject(body) && isObject(body.data) ? body.data.responseArray : undefined;
  if (!Array.isArray(rows)) throw new IpwhoError("The IPWho.org API returned an unexpected bulk response.", 502);
  return rows.map(trim);
}

function describeError(status: number, body: unknown): string {
  const code = isObject(body) ? String(body.error ?? body.message ?? "") : "";
  const detail = code ? ` (${clip(code)})` : "";
  switch (status) {
    case 401:
    case 403:
      return code === "missing_api_key"
        ? "No IPWho.org API key was sent. Set IPWHO_API_KEY and try again."
        : `IPWho.org rejected the API key${detail}. Check the key in your IPWho.org dashboard.`;
    case 404:
      return `IPWho.org could not look up that address${detail}. It may be invalid or in a reserved range.`;
    case 429:
      return `Your IPWho.org plan's rate limit or quota was reached${detail}. Wait, or upgrade the plan.`;
    default:
      return status >= 500
        ? `The IPWho.org API returned a server error (HTTP ${status})${detail}. Try again shortly.`
        : `The IPWho.org API returned HTTP ${status}${detail}.`;
  }
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function clip(s: string): string {
  return s.length > 60 ? `${s.slice(0, 57)}...` : s;
}

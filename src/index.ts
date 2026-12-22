import { tool, type Tool } from "ai";
import { z } from "zod";
import { FIELD_GROUPS, MAX_BULK_IPS, lookupBulk, lookupIp, type FieldGroup, type IpwhoConfig } from "./client.js";

export { IpwhoError, isIpAddress, MAX_BULK_IPS, FIELD_GROUPS } from "./client.js";
export type { IpwhoConfig, FieldGroup } from "./client.js";

/**
 * Look up one IPv4 or IPv6 address: location, time zone, currency and the network that owns it.
 * Reads the key from IPWHO_API_KEY unless you pass `{ apiKey }`.
 */
export function ipwhoLookup(config: IpwhoConfig = {}): Tool<{ ip: string; fields?: FieldGroup[] | undefined }, unknown> {
  return tool({
    description:
      "Look up an IPv4 or IPv6 address with IPWho.org. Returns where it is (continent, country, region, city, postal code, latitude and longitude), its time zone, local currency and country flag, and the network behind it (ASN, ISP, organisation, domain, connection type), plus basic VPN and Tor flags. Use it when you have an IP address and need to know where or what it is. Fields can be null when unknown.",
    inputSchema: z.object({
      ip: z.string().min(2).max(45).describe("The IPv4 or IPv6 address to look up, for example 76.102.11.203"),
      fields: z
        .array(z.enum(FIELD_GROUPS))
        .optional()
        .describe("Optional: return only these groups of fields. Leave out to get everything."),
    }),
    execute: async ({ ip, fields }, { abortSignal }) => lookupIp(config, ip.trim(), fields, abortSignal),
  });
}

/**
 * Look up several addresses in one request (up to 100 per call).
 */
export function ipwhoBulkLookup(config: IpwhoConfig = {}): Tool<{ ips: string[] }, unknown[]> {
  return tool({
    description: `Look up several IPv4 or IPv6 addresses at once with IPWho.org (up to ${MAX_BULK_IPS} per call). Returns one result per address; match them up by the ip field. Each result has a success flag: when it is true the result has the same fields as a single lookup; when it is false (for example a private or reserved address, or the plan quota ran out part way) it has a message or error instead of data, so check each one. Use it instead of repeated single lookups when you have a list.`,
    inputSchema: z.object({
      ips: z
        .array(z.string().min(2).max(45))
        .min(1)
        .max(MAX_BULK_IPS)
        .describe("The IPv4 or IPv6 addresses to look up"),
    }),
    execute: async ({ ips }, { abortSignal }) => lookupBulk(config, ips.map((ip) => ip.trim()), abortSignal),
  });
}

/** Both tools, ready to pass as `tools` to generateText or streamText. */
export function ipwhoTools(config: IpwhoConfig = {}): { ipwhoLookup: ReturnType<typeof ipwhoLookup>; ipwhoBulkLookup: ReturnType<typeof ipwhoBulkLookup> } {
  return {
    ipwhoLookup: ipwhoLookup(config),
    ipwhoBulkLookup: ipwhoBulkLookup(config),
  };
}

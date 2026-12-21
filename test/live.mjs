// Live check against https://api.ipwho.org. Needs IPWHO_API_KEY in the environment. Never prints the key.
import { ipwhoLookup, ipwhoBulkLookup } from "../dist/index.js";
if (!process.env.IPWHO_API_KEY) { console.error("Set IPWHO_API_KEY"); process.exit(2); }
const run = (t, input) => t.execute(input, { toolCallId: "live", messages: [] });
const one = await run(ipwhoLookup(), { ip: "76.102.11.203" });
console.log("single:", one.ip, one.geoLocation.city, one.geoLocation.countryCode, one.connection.asn_number, one.connection.connection_type, "userAgent dropped:", one.userAgent === undefined);
const sub = await run(ipwhoLookup(), { ip: "76.102.11.203", fields: ["geoLocation", "currency"] });
console.log("fields:", Object.keys(sub).join(","));
const v6 = await run(ipwhoLookup(), { ip: "2001:4860:4860::8888" });
console.log("ipv6:", v6.ip, v6.connection?.asn_org);
const bulk = await run(ipwhoBulkLookup(), { ips: ["76.102.11.203", "1.1.1.1"] });
console.log("bulk:", bulk.length, bulk.map((r) => r.ip).join(","));
try { await run(ipwhoLookup(), { ip: "10.0.0.1" }); console.log("private ip: returned ok"); } catch (e) { console.log("private ip error:", e.message); }
try { await run(ipwhoLookup({ apiKey: "sk.invalid-test" }), { ip: "1.1.1.1" }); } catch (e) { console.log("bad key error:", e.status, e.message); }

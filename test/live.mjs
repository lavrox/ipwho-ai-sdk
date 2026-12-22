// Live check against https://api.ipwho.org. Needs IPWHO_API_KEY in the environment. Never prints the key.
import assert from "node:assert/strict";
import { ipwhoLookup, ipwhoBulkLookup } from "../dist/index.js";
if (!process.env.IPWHO_API_KEY) { console.error("Set IPWHO_API_KEY"); process.exit(2); }
const run = (t, input) => t.execute(input, { toolCallId: "live", messages: [] });
const one = await run(ipwhoLookup(), { ip: "76.102.11.203" });
assert.equal(one.ip, "76.102.11.203"); assert.equal(one.geoLocation.countryCode, "US"); assert.equal(one.connection.asn_number, 7922); assert.equal(one.userAgent, undefined);
console.log("single:", one.ip, one.geoLocation.city, one.geoLocation.countryCode, one.connection.asn_number, one.connection.connection_type, "userAgent dropped:", one.userAgent === undefined);
const sub = await run(ipwhoLookup(), { ip: "76.102.11.203", fields: ["geoLocation", "currency"] });
assert.deepEqual(Object.keys(sub).sort(), ["currency", "geoLocation"]);
console.log("fields:", Object.keys(sub).join(","));
const v6 = await run(ipwhoLookup(), { ip: "2001:4860:4860::8888" });
assert.equal(v6.ip, "2001:4860:4860::8888");
console.log("ipv6:", v6.ip, v6.connection?.asn_org);
const bulk = await run(ipwhoBulkLookup(), { ips: ["76.102.11.203", "1.1.1.1", "10.0.0.1"] });
assert.equal(bulk.length, 3); assert.equal(bulk[0].success, true); assert.equal(bulk[2].success, false); assert.ok(bulk[2].message);
console.log("bulk:", bulk.length, bulk.map((r) => r.ip).join(","));
await assert.rejects(run(ipwhoLookup(), { ip: "10.0.0.1" }), (e) => { console.log("private ip error:", e.message); return e.status === 404; });
await assert.rejects(run(ipwhoLookup({ apiKey: "sk.invalid-test" }), { ip: "1.1.1.1" }), (e) => { console.log("bad key error:", e.status, e.message); return e.status === 401 && !e.message.includes("sk.invalid-test"); });
console.log("live checks passed");

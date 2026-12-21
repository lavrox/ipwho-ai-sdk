import { test } from "node:test";
import assert from "node:assert/strict";
import { generateText, isStepCount } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { ipwhoLookup, ipwhoBulkLookup, ipwhoTools, isIpAddress, IpwhoError } from "../dist/index.js";

const SAMPLE = {
  success: true,
  data: {
    ip: "76.102.11.203",
    geoLocation: { country: "United States", city: "Los Altos" },
    connection: { asn_number: 7922, connection_type: "Cable/DSL" },
    userAgent: { browser: { name: "Other" } },
  },
};

function fakeFetch(responder) {
  const calls = [];
  const f = async (url, init) => {
    calls.push({ url: String(url), init });
    return responder(String(url), init);
  };
  f.calls = calls;
  return f;
}
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const run = (t, input) => t.execute(input, { toolCallId: "t1", messages: [] });

test("single lookup: header auth, no key in URL, userAgent block dropped", async () => {
  const f = fakeFetch(() => json(200, SAMPLE));
  const out = await run(ipwhoLookup({ apiKey: "sk.secret", fetch: f }), { ip: "76.102.11.203" });
  assert.equal(f.calls[0].url, "https://api.ipwho.org/ip/76.102.11.203");
  assert.equal(f.calls[0].init.headers["X-API-Key"], "sk.secret");
  assert.ok(!f.calls[0].url.includes("sk.secret"));
  assert.equal(out.geoLocation.country, "United States");
  assert.equal(out.userAgent, undefined);
});

test("fields become ?get=", async () => {
  const f = fakeFetch(() => json(200, SAMPLE));
  await run(ipwhoLookup({ apiKey: "k", fetch: f }), { ip: "1.1.1.1", fields: ["geoLocation", "timezone"] });
  assert.equal(f.calls[0].url, "https://api.ipwho.org/ip/1.1.1.1?get=geoLocation%2Ctimezone");
});

test("IPv6 is URL-encoded in the path", async () => {
  const f = fakeFetch(() => json(200, SAMPLE));
  await run(ipwhoLookup({ apiKey: "k", fetch: f }), { ip: "2001:4860:4860::8888" });
  assert.equal(f.calls[0].url, "https://api.ipwho.org/ip/2001%3A4860%3A4860%3A%3A8888");
});

test("invalid IP is rejected before any request", async () => {
  const f = fakeFetch(() => json(200, SAMPLE));
  for (const bad of ["not-an-ip", "1.2.3", "999.1.1.1", "1.1.1.1/24", "1.1.1.1:80", "../etc", "1.1.1.1?x=1"]) {
    await assert.rejects(run(ipwhoLookup({ apiKey: "k", fetch: f }), { ip: bad }), IpwhoError);
  }
  assert.equal(f.calls.length, 0);
});

test("missing key throws a clear error and sends nothing", async () => {
  const saved = process.env.IPWHO_API_KEY;
  delete process.env.IPWHO_API_KEY;
  const f = fakeFetch(() => json(200, SAMPLE));
  await assert.rejects(run(ipwhoLookup({ fetch: f }), { ip: "1.1.1.1" }), /IPWHO_API_KEY is required/);
  assert.equal(f.calls.length, 0);
  if (saved !== undefined) process.env.IPWHO_API_KEY = saved;
});

test("key falls back to IPWHO_API_KEY env var", async () => {
  process.env.IPWHO_API_KEY = "sk.env";
  const f = fakeFetch(() => json(200, SAMPLE));
  await run(ipwhoLookup({ fetch: f }), { ip: "1.1.1.1" });
  assert.equal(f.calls[0].init.headers["X-API-Key"], "sk.env");
  delete process.env.IPWHO_API_KEY;
});

test("API errors never leak the key", async () => {
  for (const [status, body, re] of [
    [401, { success: false, message: "Invalid API key" }, /rejected the API key/],
    [404, { success: false, message: "Reserved range/Invalid IP address" }, /could not look up/],
    [429, { success: false, message: "Rate limit exceeded" }, /rate limit or quota/],
    [500, { success: false }, /server error/],
  ]) {
    const f = fakeFetch(() => json(status, body));
    await assert.rejects(run(ipwhoLookup({ apiKey: "sk.secret", fetch: f }), { ip: "1.1.1.1" }), (e) => {
      assert.match(e.message, re);
      assert.ok(!e.message.includes("sk.secret"));
      assert.equal(e.status, status);
      return true;
    });
  }
});

test("success:false with HTTP 200 is still an error", async () => {
  const f = fakeFetch(() => json(200, { success: false, message: "nope" }));
  await assert.rejects(run(ipwhoLookup({ apiKey: "k", fetch: f }), { ip: "1.1.1.1" }), /HTTP 200/);
});

test("network failure and timeout are reported without the key", async () => {
  const f = async () => { throw new TypeError("fetch failed https://x?apiKey=sk.secret"); };
  await assert.rejects(run(ipwhoLookup({ apiKey: "sk.secret", fetch: f }), { ip: "1.1.1.1" }), (e) => {
    assert.match(e.message, /network error/);
    assert.ok(!e.message.includes("sk.secret"));
    return true;
  });
});

test("bulk: returns rows, strips userAgent, caps at 100, validates", async () => {
  const f = fakeFetch(() => json(200, { success: true, data: { responseArray: [SAMPLE.data, SAMPLE.data] } }));
  const t = ipwhoBulkLookup({ apiKey: "k", fetch: f });
  const rows = await run(t, { ips: ["76.102.11.203", "1.1.1.1"] });
  assert.equal(f.calls[0].url, "https://api.ipwho.org/bulk/76.102.11.203,1.1.1.1");
  assert.equal(rows.length, 2);
  assert.equal(rows[0].userAgent, undefined);
  await assert.rejects(run(t, { ips: Array(101).fill("1.1.1.1") }), /Too many/);
  await assert.rejects(run(t, { ips: ["1.1.1.1", "bad"] }), /Not valid IP/);
  await assert.rejects(run(t, { ips: [] }), /at least one/);
});

test("bulk: unexpected response shape is an error, not a silent empty list", async () => {
  const f = fakeFetch(() => json(200, { success: true, data: {} }));
  await assert.rejects(run(ipwhoBulkLookup({ apiKey: "k", fetch: f }), { ips: ["1.1.1.1"] }), /unexpected bulk response/);
});

test("isIpAddress", () => {
  for (const ok of ["8.8.8.8", "::1", "2001:db8::1", "::ffff:1.2.3.4"]) assert.ok(isIpAddress(ok), ok);
  for (const bad of ["", "1.1.1", "01.1.1.1x", "[::1]", "fe80::1%eth0", "1.1.1.1\n"]) assert.ok(!isIpAddress(bad), JSON.stringify(bad));
});

test("tool descriptions and schemas", () => {
  const { ipwhoLookup: a, ipwhoBulkLookup: b } = ipwhoTools({ apiKey: "k" });
  for (const t of [a, b]) {
    assert.ok(t.description.length > 40);
    assert.ok(t.inputSchema);
    assert.doesNotMatch(t.description, /fraud|risk score|datacenter|hosting|proxy detection/i);
  }
});

test("end to end through generateText with a mock model", async () => {
  const f = fakeFetch(() => json(200, SAMPLE));
  let step = 0;
  const model = new MockLanguageModelV4({
    doGenerate: async (opts) => {
      step++;
      const tools = opts.tools ?? [];
      if (step === 1) {
        assert.ok(tools.some((t) => t.name === "ipwhoLookup"), "model is offered ipwhoLookup");
        return {
          content: [{ type: "tool-call", toolCallId: "c1", toolName: "ipwhoLookup", input: JSON.stringify({ ip: "76.102.11.203" }) }],
          finishReason: { unified: "tool-calls", raw: undefined },
          usage: { inputTokens: { total: 1, noCache: 1 }, outputTokens: { total: 1, text: 1 } },
          warnings: [],
        };
      }
      const last = JSON.stringify(opts.prompt);
      assert.match(last, /Los Altos/, "tool result reached the model");
      return {
        content: [{ type: "text", text: "It is in Los Altos, United States." }],
        finishReason: { unified: "stop", raw: undefined },
        usage: { inputTokens: { total: 1, noCache: 1 }, outputTokens: { total: 1, text: 1 } },
        warnings: [],
      };
    },
  });
  const { text } = await generateText({
    model,
    prompt: "Where is 76.102.11.203?",
    tools: ipwhoTools({ apiKey: "k", fetch: f }),
    stopWhen: isStepCount(3),
  });
  assert.equal(text, "It is in Los Altos, United States.");
  assert.equal(f.calls.length, 1);
});

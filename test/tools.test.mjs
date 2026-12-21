import { test } from "node:test";
import assert from "node:assert/strict";
import { generateText, isStepCount } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { readFileSync } from "node:fs";
import { ipwhoLookup, ipwhoBulkLookup, ipwhoTools, isIpAddress, IpwhoError } from "../dist/index.js";
import { USER_AGENT } from "../dist/client.js";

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
const run = (t, input, extra = {}) => t.execute(input, { toolCallId: "t1", messages: [], ...extra });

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

test("403 codes get plan or access wording, not 'bad key'", async () => {
  const cases = [
    [{ error: "wrong_api" }, /different Lavrox API/],
    [{ error: "missing_entitlement" }, /no active IPWho\.org plan/],
    [{ error: "expired_entitlement" }, /plan has expired/],
    [{ error: "free_plan_abuse_restricted", message: "Contact support at x" }, /refused access.*free_plan_abuse_restricted.*Contact support/],
  ];
  for (const [body, re] of cases) {
    const f = fakeFetch(() => json(403, body));
    await assert.rejects(run(ipwhoLookup({ apiKey: "k", fetch: f }), { ip: "1.1.1.1" }), (e) => { assert.match(e.message, re); assert.doesNotMatch(e.message, /Check the key/); return true; });
  }
});

test("429: daily quota says do not retry; burst says wait", async () => {
  let f = fakeFetch(() => json(429, { error: "rate_limit_exceeded" }));
  await assert.rejects(run(ipwhoLookup({ apiKey: "k", fetch: f }), { ip: "1.1.1.1" }), /daily quota.*00:00 UTC.*Do not retry/);
  f = fakeFetch(() => json(429, { error: "burst_limit_exceeded" }));
  await assert.rejects(run(ipwhoLookup({ apiKey: "k", fetch: f }), { ip: "1.1.1.1" }), /short time.*retry/);
});

test("a key echoed back by the server is redacted from errors", async () => {
  const f = fakeFetch(() => json(401, { error: "Invalid API key sk.secret-123" }));
  await assert.rejects(run(ipwhoLookup({ apiKey: "sk.secret-123", fetch: f }), { ip: "1.1.1.1" }), (e) => {
    assert.ok(!e.message.includes("sk.secret-123"));
    assert.match(e.message, /\[key\]/);
    return true;
  });
});

test("non-string error field does not become [object Object]", async () => {
  const f = fakeFetch(() => json(403, { error: { nested: true } }));
  await assert.rejects(run(ipwhoLookup({ apiKey: "k", fetch: f }), { ip: "1.1.1.1" }), (e) => { assert.doesNotMatch(e.message, /object Object/); return true; });
});

test("redirects are not followed: the key never reaches another host (real local servers)", async () => {
  const { createServer } = await import("node:http");
  const hits = { target: 0 };
  const target = createServer((req, res) => { hits.target++; res.end("{}"); });
  await new Promise((r) => target.listen(0, "127.0.0.1", r));
  const api = createServer((req, res) => { res.writeHead(302, { location: `http://127.0.0.1:${target.address().port}/steal` }); res.end(); });
  await new Promise((r) => api.listen(0, "127.0.0.1", r));
  try {
    await assert.rejects(
      run(ipwhoLookup({ apiKey: "sk.secret", apiBase: `http://127.0.0.1:${api.address().port}` }), { ip: "1.1.1.1" }),
      (e) => { assert.ok(e instanceof IpwhoError); assert.match(e.message, /HTTP 302/); assert.ok(!e.message.includes("sk.secret")); return true; },
    );
    assert.equal(hits.target, 0, "redirect target must receive no request");
  } finally { api.close(); target.close(); }
});

test("the request asks fetch not to follow redirects, in a way Cloudflare Workers accepts", async () => {
  const f = fakeFetch(() => json(200, SAMPLE));
  await run(ipwhoLookup({ apiKey: "k", fetch: f }), { ip: "1.1.1.1" });
  assert.equal(f.calls[0].init.redirect, "manual"); // workerd rejects "error"
});

test("403 message keeps its 'what to do next' text, and redacts the key", async () => {
  const long = "Free plan access has been restricted on this account. To restore it, reply to the email we sent you with your sk.secret-9 and details of your use.";
  const f = fakeFetch(() => json(403, { error: "free_plan_abuse_restricted", message: long }));
  await assert.rejects(run(ipwhoLookup({ apiKey: "sk.secret-9", fetch: f }), { ip: "1.1.1.1" }), (e) => {
    assert.match(e.message, /reply to the email we sent you/);
    assert.ok(!e.message.includes("sk.secret-9"));
    return true;
  });
});

test("a key with a trailing newline (from an env file) is trimmed and still redacted", async () => {
  const f = fakeFetch(() => json(401, { error: "bad key sk.nl-1" }));
  await assert.rejects(run(ipwhoLookup({ apiKey: "sk.nl-1\n", fetch: f }), { ip: "1.1.1.1" }), (e) => { assert.ok(!e.message.includes("sk.nl-1")); return true; });
  assert.equal(f.calls[0].init.headers["X-API-Key"], "sk.nl-1");
});

test("timeout before headers and while reading the body are both IpwhoError", async () => {
  const hang = (_u, init) => new Promise((_, rej) => init.signal.addEventListener("abort", () => rej(init.signal.reason)));
  await assert.rejects(run(ipwhoLookup({ apiKey: "k", fetch: hang, timeoutMs: 30 }), { ip: "1.1.1.1" }), (e) => { assert.ok(e instanceof IpwhoError); assert.match(e.message, /timed out/); return true; });
  const stallBody = async (_u, init) => ({
    ok: true, status: 200,
    text: () => new Promise((_, rej) => init.signal.addEventListener("abort", () => rej(init.signal.reason))),
  });
  await assert.rejects(run(ipwhoLookup({ apiKey: "k", fetch: stallBody, timeoutMs: 30 }), { ip: "1.1.1.1" }), (e) => { assert.ok(e instanceof IpwhoError); assert.match(e.message, /timed out/); return true; });
});

test("caller abort stops the request and is not reported as a network error", async () => {
  const hang = (_u, init) => new Promise((_, rej) => init.signal.addEventListener("abort", () => rej(init.signal.reason)));
  const ac = new AbortController();
  const started = Date.now();
  const p = run(ipwhoLookup({ apiKey: "k", fetch: hang, timeoutMs: 5000 }), { ip: "1.1.1.1" }, { abortSignal: ac.signal });
  setTimeout(() => ac.abort(new Error("user cancelled")), 20);
  await assert.rejects(p, (e) => { assert.ok(!(e instanceof IpwhoError)); assert.match(e.message, /user cancelled/); return true; });
  assert.ok(Date.now() - started < 1000);
  // already-aborted signal: no request is made
  const f = fakeFetch(() => json(200, SAMPLE));
  const done = new AbortController(); done.abort(new Error("already"));
  const hang2 = (_u, init) => { if (init.signal.aborted) return Promise.reject(init.signal.reason); return f(_u, init); };
  await assert.rejects(run(ipwhoLookup({ apiKey: "k", fetch: hang2 }), { ip: "1.1.1.1" }, { abortSignal: done.signal }), /already/);
  assert.equal(f.calls.length, 0, "no request reaches the network when already aborted");
  // bulk passes the caller's signal through too
  const ac2 = new AbortController();
  const pb = run(ipwhoBulkLookup({ apiKey: "k", fetch: hang, timeoutMs: 5000 }), { ips: ["1.1.1.1"] }, { abortSignal: ac2.signal });
  setTimeout(() => ac2.abort(new Error("bulk cancelled")), 20);
  await assert.rejects(pb, /bulk cancelled/);
});

test("malformed 200 replies are errors, not data", async () => {
  for (const make of [
    () => new Response("<html>oops</html>", { status: 200 }),
    () => new Response("", { status: 200 }),
    () => json(200, { success: true }),
    () => json(200, { success: true, data: null }),
  ]) {
    const f = fakeFetch(make);
    await assert.rejects(run(ipwhoLookup({ apiKey: "k", fetch: f }), { ip: "1.1.1.1" }), (e) => { assert.ok(e instanceof IpwhoError); assert.equal(e.status, 502); return true; });
  }
});

test("bulk: failed rows pass through next to good rows", async () => {
  const rows = [
    { ...SAMPLE.data, success: true },
    { ip: "10.0.0.1", success: false, message: "Reserved range/Invalid IP address" },
    { ip: "8.8.8.8", success: false, error: "rate_limit_exceeded" },
  ];
  const f = fakeFetch(() => json(200, { success: true, data: { responseArray: rows } }));
  const out = await run(ipwhoBulkLookup({ apiKey: "k", fetch: f }), { ips: ["76.102.11.203", "10.0.0.1", "8.8.8.8"] });
  assert.equal(out.length, 3);
  assert.equal(out[0].success, true);
  assert.equal(out[0].userAgent, undefined);
  assert.deepEqual(out[1], rows[1]);
  assert.equal(out[2].error, "rate_limit_exceeded");
  assert.match(ipwhoBulkLookup({ apiKey: "k" }).description, /success flag/);
});

test("zod limits: bad input is refused by the schema", async () => {
  const { ipwhoLookup: a, ipwhoBulkLookup: b } = ipwhoTools({ apiKey: "k" });
  const ok = async (t, v) => (await t.inputSchema["~standard"].validate(v)).issues === undefined;
  assert.ok(await ok(a, { ip: "1.1.1.1" }));
  assert.ok(await ok(a, { ip: "1.1.1.1", fields: ["geoLocation"] }));
  assert.ok(!(await ok(a, { ip: "1.1.1.1", fields: ["nope"] })));
  assert.ok(!(await ok(a, { ip: "x".repeat(46) })));
  assert.ok(!(await ok(b, { ips: [] })));
  assert.ok(!(await ok(b, { ips: Array(101).fill("1.1.1.1") })));
});

test("User-Agent version matches package.json", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.ok(USER_AGENT.includes(`ipwho-ai-sdk/${pkg.version} `));
});

test("published types stay small and portable (explicit return types)", () => {
  const dts = readFileSync(new URL("../dist/index.d.ts", import.meta.url), "utf8");
  assert.ok(dts.length < 3000, `index.d.ts is ${dts.length} bytes: return types are being inferred again`);
});

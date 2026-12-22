# @ipwho/ai-sdk

[IPWho.org](https://www.ipwho.org) IP geolocation tools for the [Vercel AI SDK](https://ai-sdk.dev). Give your agent two tools: look up one IPv4 or IPv6 address, or a list of them, and get back its location, time zone, currency and the network behind it.

## Install

```bash
npm install @ipwho/ai-sdk ai zod
```

Works with AI SDK 6 (Node 18 or later) and AI SDK 7 (Node 22 or later, as the AI SDK itself requires).

## Set up

Get an API key from the [free plan](https://www.ipwho.org/free-plan) (2,000 lookups a day, no card), then set it:

```bash
export IPWHO_API_KEY=your-key
```

The key is sent in the `X-API-Key` header, never in the URL, and redirects are refused so it can only go to the API host. You can also pass it in code with `ipwhoTools({ apiKey })`.

## Use

```ts
import { generateText, isStepCount } from 'ai';
import { ipwhoTools } from '@ipwho/ai-sdk';

const { text } = await generateText({
  model: 'anthropic/claude-sonnet-5.5',
  prompt: 'Where is 76.102.11.203, and which network does it belong to?',
  tools: ipwhoTools(),
  stopWhen: isStepCount(3),
});

console.log(text);
```

On AI SDK 6, import `stepCountIs` instead of `isStepCount`.

## Tools

| Tool | What it does |
| --- | --- |
| `ipwhoLookup` | Looks up one IPv4 or IPv6 address. Optional `fields` limits the reply to some groups: `geoLocation`, `timezone`, `flag`, `currency`, `connection`, `security`. |
| `ipwhoBulkLookup` | Looks up up to 100 addresses in one request and returns one result per address (match them up by the `ip` field). The 100 limit is set by this package. Each address counts as one lookup against your quota. |
| `ipwhoTools` | Both of the above, ready to pass as `tools`. |

You can also use each one alone: `tools: { ipwhoLookup: ipwhoLookup() }`.

## What comes back

The same fields the [IPWho.org API](https://www.ipwho.org/docs) returns, grouped as `geoLocation`, `timezone`, `flag`, `currency`, `connection` and `security`, with the API's own key names (for example `postal_Code`, `flag_Icon`, `asn_number`). Things to know:

- Fields can be `null` when the network database has no value, for example `city`, `region` or `connection_type`.
- `connection.connection_type` is `Cable/DSL`, `Cellular`, `Corporate`, `Satellite` or `null`. It does not say whether an address belongs to a data centre.
- The `userAgent` block is left out, because it describes the HTTP client that made the request, not the address.
- In a bulk lookup, check `success` on each result. An address can fail inside a successful call (for example a private address, or the daily quota running out part way). Such a result carries a `message` or an `error` code instead of data.

Errors (invalid address, missing or rejected key, no active plan, daily quota or burst limit reached, timeout) are thrown as `IpwhoError` with a plain message, so the AI SDK passes them to the model as a tool error. The message never contains your key. A call cancelled by your own abort signal is cancelled, not reported as an IPWho.org error.

## Options

```ts
ipwhoTools({
  apiKey: '...',      // default: process.env.IPWHO_API_KEY
  timeoutMs: 15000,   // default 15 seconds
});
```

## Links

- [IPWho.org](https://www.ipwho.org)
- [API documentation](https://www.ipwho.org/docs)
- [Source](https://github.com/lavrox/ipwho-integration-vercel-ai-sdk)

MIT licence.

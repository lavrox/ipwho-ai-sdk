# Contributing to @ipwho/ai-sdk

Notes for maintainers. To use the package, see the [README](README.md).

## Development

```bash
npm install
npm run typecheck        # tsc, no output
npm test                 # build, then the tests against a mock API and a mock model
npm run test:consumers   # packs the tarball; AI SDK 6 and 7, each with zod 3 and zod 4 (needs network for npm)
IPWHO_API_KEY=... npm run test:live   # live API checks (uses about 6 lookups; never commit or paste the key)
```

CI (`.github/workflows/ci.yml`) runs the first three on every pull request. It has no API key and makes no calls to api.ipwho.org.

## Publishing to npm

From a fresh clone of `main`: `npm ci && npm test && npm publish --access public`. `prepublishOnly` runs the tests again. Keep `version` in `package.json` in step with the `VERSION` constant in `src/client.ts` (a test checks the User-Agent against it).

## Layout

`src/client.ts` (API client: auth header, timeout, error mapping) · `src/index.ts` (the tool definitions) · `test/` (mock-API tests and `live.mjs`) · `scripts/check-consumers.sh` (AI SDK / zod version matrix).

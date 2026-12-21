#!/usr/bin/env bash
# Packs this package and installs it into scratch projects: AI SDK 6 and 7, each with zod 3 and zod 4.
# Each project runs a strict type check and a mock-model generateText that calls the tool.
set -euo pipefail
cd "$(dirname "$0")/.."
TGZ="$(npm pack --silent | tail -1)"; TGZ="$PWD/$TGZ"
trap 'rm -f "$TGZ"' EXIT
ROOT="$(mktemp -d "${TMPDIR:-/tmp}/ipwho-ai-sdk-consumers.XXXXXX")"
for AI in 6 7; do for ZOD in 3 4; do
  D="$ROOT/ai$AI-zod$ZOD"; mkdir -p "$D"; cd "$D"
  npm init -y >/dev/null
  npm i --silent --no-audit --no-fund "ai@$AI" "zod@$ZOD" typescript@5 @types/node@22 "$TGZ" >/dev/null 2>&1
  if [ "$AI" = 6 ]; then MOCK=MockLanguageModelV3; STOP='stepCountIs(3)'; STOPIMP=stepCountIs; else MOCK=MockLanguageModelV4; STOP='isStepCount(3)'; STOPIMP=isStepCount; fi
  cat > check.ts <<TS
import { generateText, $STOPIMP } from "ai";
import { $MOCK } from "ai/test";
import { ipwhoTools, ipwhoLookup } from "@ipwho/ai-sdk";
const f = async () => new Response(JSON.stringify({ success: true, data: { ip: "1.1.1.1", geoLocation: { city: "X" } } }), { status: 200 });
let n = 0;
const usage: any = { inputTokens: { total: 1, noCache: 1 }, outputTokens: { total: 1, text: 1 } };
const model: any = new $MOCK({ doGenerate: async (o: any): Promise<any> => { n++;
  if (n === 1) return { content: [{ type: "tool-call", toolCallId: "c", toolName: "ipwhoLookup", input: '{"ip":"1.1.1.1"}' }], finishReason: { unified: "tool-calls", raw: undefined }, usage, warnings: [] };
  return { content: [{ type: "text", text: JSON.stringify(o.prompt).includes('"city":"X"') ? "tool result seen" : "NO RESULT" }], finishReason: { unified: "stop", raw: undefined }, usage, warnings: [] }; } });
const r = await generateText({ model, prompt: "x", tools: { ...ipwhoTools({ apiKey: "k", fetch: f }), single: ipwhoLookup({ apiKey: "k" }) }, stopWhen: $STOP });
const tc = r.steps[0].toolCalls[0]; if (tc.toolName === "ipwhoLookup") { const ip: string = (tc.input as any).ip; void ip; }
console.log(r.text);
TS
  cat > tsconfig.json <<'J'
{"compilerOptions":{"target":"ES2022","module":"NodeNext","moduleResolution":"NodeNext","strict":true,"skipLibCheck":true,"noEmit":true,"types":["node"]},"include":["check.ts"]}
J
  npm pkg set type=module >/dev/null
  npx tsc -p tsconfig.json
  OUT="$(npx --yes tsx check.ts 2>/dev/null || node --experimental-strip-types check.ts)"
  [ "$OUT" = "tool result seen" ] || { echo "FAIL ai$AI zod$ZOD: $OUT"; exit 1; }
  echo "ok ai$AI zod$ZOD: types compile, tool call round-trips"
  cd - >/dev/null
done; done
rm -rf "$ROOT"

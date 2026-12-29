import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { HttpGateway, OmpGateway, createGateway, isLocalUrl } from "../../src/llm/gateway.ts";
import { ConfigSchema } from "../../src/core/config.ts";
import { ANALYZE_SYSTEM_PROMPT } from "../../src/llm/prompts.ts";
import { EgressBlockedError, OmpError } from "../../src/core/errors.ts";
import { withTempHome } from "../helpers/env.ts";

const command = [process.execPath, resolve("test/helpers/fake-omp.ts")];
const messages = [{ role: "system" as const, content: ANALYZE_SYSTEM_PROMPT }, { role: "user" as const, content: "Return recommendations." }];
async function fixture(mode: string, fn: (gateway: OmpGateway, log: string) => Promise<void>, timeoutMs = 3000): Promise<void> {
  await withTempHome(async home => {
    const previous = { mode: process.env.FAKE_OMP_MODE, log: process.env.FAKE_OMP_LOG };
    const log = join(home, "gateway.jsonl");
    process.env.FAKE_OMP_MODE = mode;
    process.env.FAKE_OMP_LOG = log;
    try { await fn(new OmpGateway({ command, model: "@smol", timeoutMs, literals: [] }), log); }
    finally {
      if (previous.mode === undefined) delete process.env.FAKE_OMP_MODE; else process.env.FAKE_OMP_MODE = previous.mode;
      if (previous.log === undefined) delete process.env.FAKE_OMP_LOG; else process.env.FAKE_OMP_LOG = previous.log;
    }
  });
}
test("gateway ready handshake and chat response decode", async () => {
  await fixture("ok", async gateway => {
    expect(await gateway.handshake()).toEqual({ version: "fake" });
    expect(await gateway.complete(messages, { maxTokens: 100 })).toEqual({ content: '{"recommendations":[]}', model: "fixture-model", finishReason: "stop", usage: { prompt_tokens: 12, completion_tokens: 8 } });
  });
});
test("gateway status errors preserve status without swallowing failure", async () => {
  await fixture("error500", async gateway => {
    try { await gateway.complete(messages); throw new Error("expected error"); }
    catch (error) { expect(error).toBeInstanceOf(OmpError); expect((error as OmpError).status).toBe(500); }
  });
});
test("gateway kills timed out process", async () => {
  await fixture("timeout", async gateway => { await expect(gateway.complete(messages)).rejects.toThrow("omp timed out after 0.3s"); }, 300);
});
test("max_tokens rejection retries exactly once without that field", async () => {
  await fixture("max_tokens_reject", async (gateway, log) => {
    await gateway.complete(messages, { maxTokens: 100 });
    const bodies = readFileSync(log, "utf8").trim().split("\n").map(line => JSON.parse(line) as { max_tokens?: number });
    expect(bodies.map(b => b.max_tokens)).toEqual([100, undefined]);
  });
});
test("egress rejection occurs before any omp process can receive a request", async () => {
  await fixture("ok", async (gateway, log) => {
    await expect(gateway.complete([{ role: "system", content: "not a static system prompt" }])).rejects.toBeInstanceOf(EgressBlockedError);
    expect(existsSync(log)).toBe(false);
  });
});

test("HttpGateway completes against OpenAI-compatible endpoints, retries max_tokens, and guards egress before fetch", async () => {
  const calls: { url: string; headers: RequestInit["headers"]; body?: string }[] = [];
  const fakeFetch = async (url: string, init?: RequestInit) => {
    calls.push({ url, headers: init?.headers, body: typeof init?.body === "string" ? init.body : undefined });
    if (url.endsWith("/models")) return Response.json({ data: [{ id: "qwen2.5:7b" }, { id: "llama3.2" }] });
    const parsed = JSON.parse(String(init?.body ?? "{}")) as { max_tokens?: number };
    if (parsed.max_tokens !== undefined) {
      return Response.json({ error: { message: "Unsupported parameter: max_tokens" } }, { status: 400 });
    }
    return Response.json({ model: "qwen2.5:7b", choices: [{ message: { content: '{"recommendations":[]}' }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 5 } });
  };

  const gateway = new HttpGateway({ baseUrl: "http://localhost:11434/v1/", model: "qwen2.5:7b", timeoutMs: 5000, literals: [], fetch: fakeFetch });
  expect(gateway.isLocal).toBe(true);
  expect(isLocalUrl("https://api.openai.com/v1")).toBe(false);
  expect(await gateway.handshake()).toEqual({ version: "openai-compatible (2 models)" });
  expect(await gateway.complete(messages, { maxTokens: 100 })).toEqual({
    content: '{"recommendations":[]}',
    model: "qwen2.5:7b",
    finishReason: "stop",
    usage: { prompt_tokens: 10, completion_tokens: 5 },
  });
  expect(calls.map(c => c.url)).toEqual([
    "http://localhost:11434/v1/models",
    "http://localhost:11434/v1/chat/completions",
    "http://localhost:11434/v1/chat/completions",
  ]);
  const callCount = calls.length;
  await expect(gateway.complete([{ role: "system", content: "untrusted system prompt" }])).rejects.toBeInstanceOf(EgressBlockedError);
  expect(calls.length).toBe(callCount);
});

test("HttpGateway reads API keys only from configured env vars and createGateway selects transport", async () => {
  const prev = process.env.GHOP_TEST_API_KEY;
  delete process.env.GHOP_TEST_API_KEY;
  try {
    const missing = new HttpGateway({ baseUrl: "https://api.example.com/v1", model: "gpt-4o-mini", timeoutMs: 3000, literals: [], apiKeyEnv: "GHOP_TEST_API_KEY", fetch: async () => new Response(null) });
    await expect(missing.handshake()).rejects.toThrow("GHOP_TEST_API_KEY");

    process.env.GHOP_TEST_API_KEY = "test-bearer-value";
    let authHeader: string | undefined;
    const ok = new HttpGateway({
      baseUrl: "https://api.example.com/v1", model: "gpt-4o-mini", timeoutMs: 3000, literals: [], apiKeyEnv: "GHOP_TEST_API_KEY",
      fetch: async (_url: string, init?: RequestInit) => {
        authHeader = (init?.headers as Record<string, string> | undefined)?.Authorization;
        return Response.json({ data: [] });
      },
    });
    await ok.handshake();
    expect(authHeader).toBe("Bearer test-bearer-value");

    const httpGw = createGateway(ConfigSchema.parse({ llm: { baseUrl: "http://127.0.0.1:11434/v1", model: "llama3.2" } }), []);
    expect(httpGw).toBeInstanceOf(HttpGateway);
    expect(httpGw.isLocal).toBe(true);
    const ompGw = createGateway(ConfigSchema.parse({}), []);
    expect(ompGw).toBeInstanceOf(OmpGateway);
  } finally {
    if (prev === undefined) delete process.env.GHOP_TEST_API_KEY;
    else process.env.GHOP_TEST_API_KEY = prev;
  }
});

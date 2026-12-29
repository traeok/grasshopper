import type { Config } from "../core/config.ts";
import { OmpError } from "../core/errors.ts";
import { assertOutboundSafe } from "../privacy/egress.ts";
import type { SensitiveLiteral } from "../privacy/literals.ts";
import { z } from "zod";

export interface ChatMessage { role: "system" | "user" | "assistant"; content: string }
export interface CompletionResult { content: string; model: string | null; finishReason: string | null; usage: { prompt_tokens?: number; completion_tokens?: number } | null }
export interface LlmGateway {
  readonly label: string;
  readonly isLocal: boolean;
  handshake(): Promise<{ version: string }>;
  complete(messages: ChatMessage[], opts?: { maxTokens?: number }): Promise<CompletionResult>;
}

let nextId = 0;
const ReplySchema = z.object({ id: z.string().nullable().optional(), status: z.number(), body: z.unknown() });
type GatewayReply = z.infer<typeof ReplySchema>;
const CompletionSchema = z.object({
  model: z.string().nullable().optional(),
  choices: z.array(z.object({ message: z.object({ content: z.union([z.string(), z.array(z.object({ type: z.string(), text: z.string().optional() }))]) }), finish_reason: z.string().nullable().optional() })).min(1),
  usage: z.object({ prompt_tokens: z.number().optional(), completion_tokens: z.number().optional() }).nullable().optional(),
});
const ErrorBodySchema = z.object({ error: z.union([z.string(), z.object({ message: z.string() })]) });

function extractErrorMessage(body: unknown, fallback: string): string {
  const parsed = ErrorBodySchema.safeParse(body);
  if (!parsed.success) return fallback;
  return typeof parsed.data.error === "string" ? parsed.data.error : parsed.data.error.message;
}

function decodeCompletion(body: unknown, provider: string): CompletionResult {
  const parsed = CompletionSchema.safeParse(body);
  if (!parsed.success) throw new OmpError(`${provider} returned no assistant text.`);
  const choice = parsed.data.choices[0]!;
  const content = choice.message.content;
  const text = typeof content === "string" ? content : content.filter(p => p.type === "text").map(p => p.text ?? "").join("");
  return { content: text, model: parsed.data.model ?? null, finishReason: choice.finish_reason ?? null, usage: parsed.data.usage ?? null };
}

export function isLocalUrl(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
  } catch {
    return false;
  }
}

export function describeLlmTarget(config: Config): { destination: string; isLocal: boolean } {
  if (config.llm.baseUrl) {
    return { destination: `${config.llm.baseUrl} (${config.llm.model})`, isLocal: isLocalUrl(config.llm.baseUrl) };
  }
  return { destination: `omp ${config.llm.model}`, isLocal: false };
}

export class OmpGateway implements LlmGateway {
  readonly label = "omp";
  readonly isLocal = false;
  constructor(private readonly opts: { command: string[]; model: string; timeoutMs: number; literals: SensitiveLiteral[] }) {}

  private async exchange(path: string, body?: unknown): Promise<{ version: string; reply: GatewayReply }> {
    let proc: Bun.Subprocess<"pipe", "pipe", "pipe">;
    try {
      proc = Bun.spawn([...this.opts.command, "auth-gateway", "stdio"], { stdin: "pipe", stdout: "pipe", stderr: "pipe", windowsHide: true, env: process.env });
    } catch {
      throw new OmpError("omp not found. Install it with `npm i -g @oh-my-pi/pi-coding-agent`, run `omp login`, or configure `llm.baseUrl` for an OpenAI-compatible endpoint.");
    }
    let stderr = "";
    const stderrTask = (async () => {
      const decoder = new TextDecoder();
      for await (const chunk of proc.stderr) if (stderr.length < 200) stderr += decoder.decode(chunk).slice(0, 200 - stderr.length);
    })().catch(() => {});
    const reader = proc.stdout.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let ended = false;
    const readLine = async (): Promise<string | null> => {
      while (true) {
        const newline = buffer.indexOf("\n");
        if (newline >= 0) { const line = buffer.slice(0, newline).replace(/\r$/, ""); buffer = buffer.slice(newline + 1); return line; }
        if (ended) { const line = buffer; buffer = ""; return line || null; }
        const chunk = await reader.read();
        ended = chunk.done;
        buffer += chunk.done ? decoder.decode() : decoder.decode(chunk.value, { stream: true });
      }
    };
    const terminate = () => {
      if (proc.exitCode !== null) return;
      if (process.platform === "win32") Bun.spawnSync(["taskkill", "/pid", String(proc.pid), "/T", "/F"], { stdout: "ignore", stderr: "ignore", windowsHide: true });
      else proc.kill();
    };
    const deadline = async <T>(work: Promise<T>, ms: number, startup = false): Promise<T> => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([work, new Promise<never>((_, reject) => {
          timer = setTimeout(() => { terminate(); reject(new OmpError(startup ? `omp did not start: ${stderr || "ready handshake timed out; omp with auth-gateway stdio is required (omp ≥ 18.4); run omp update"}` : `omp timed out after ${ms / 1000}s`)); }, ms);
        })]);
      } finally { clearTimeout(timer); }
    };
    try {
      const first = await deadline(readLine(), 30_000, true);
      let ready: { ready?: boolean; version?: string };
      try { ready = JSON.parse(first ?? "null"); } catch { throw new OmpError(`omp did not start: ${stderr || "invalid ready response; omp with auth-gateway stdio is required (omp ≥ 18.4); run omp update"}`); }
      if (!ready?.ready) throw new OmpError(`omp did not start: ${stderr || "omp with auth-gateway stdio is required (omp ≥ 18.4); run omp update"}`);
      const id = `ghop-${++nextId}`;
      proc.stdin.write(JSON.stringify({ id, path, ...(path === "/v1/models" ? { method: "GET" } : {}), ...(body === undefined ? {} : { body }) }) + "\n");
      proc.stdin.end();
      const reply = await deadline((async (): Promise<GatewayReply> => {
        while (true) {
          const line = await readLine();
          if (line === null) throw new OmpError("omp closed before returning a response.");
          let value: GatewayReply;
          try { value = ReplySchema.parse(JSON.parse(line)); } catch { throw new OmpError("omp returned invalid gateway JSON."); }
          if (value.id === id) {
            return value;
          }
        }
      })(), this.opts.timeoutMs);
      await deadline(proc.exited, this.opts.timeoutMs);
      return { version: ready.version ?? "unknown", reply };
    } finally {
      terminate();
      await reader.cancel().catch(() => {});
      reader.releaseLock();
      await stderrTask;
    }
  }

  async handshake(): Promise<{ version: string }> {
    const { version, reply } = await this.exchange("/v1/models");
    if (reply.status !== 200) throw new OmpError("omp model gateway handshake failed. Run `omp update` and `omp login`.", reply.status);
    return { version };
  }

  async complete(messages: ChatMessage[], opts: { maxTokens?: number } = {}): Promise<CompletionResult> {
    assertOutboundSafe(messages, { literals: this.opts.literals });
    for (let attempt = 0; attempt < 2; attempt++) {
      const { reply } = await this.exchange("/v1/chat/completions", { model: this.opts.model, messages, ...(attempt === 0 && opts.maxTokens !== undefined ? { max_tokens: opts.maxTokens } : {}) });
      if (reply.status !== 200) {
        const message = extractErrorMessage(reply.body, "Unknown gateway error");
        if (attempt === 0 && reply.status === 400 && /max_tokens/i.test(message)) continue;
        throw new OmpError(message, reply.status);
      }
      return decodeCompletion(reply.body, "omp");
    }
    throw new OmpError("omp rejected the completion request.");
  }
}

export class HttpGateway implements LlmGateway {
  readonly label: string;
  readonly isLocal: boolean;
  private readonly baseUrl: string;
  private readonly fetcher: (url: string, init?: RequestInit) => Promise<Response>;

  constructor(private readonly opts: {
    baseUrl: string;
    model: string;
    timeoutMs: number;
    literals: SensitiveLiteral[];
    apiKeyEnv?: string | null;
    fetch?: (url: string, init?: RequestInit) => Promise<Response>;
  }) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, "");
    this.label = this.baseUrl;
    this.isLocal = isLocalUrl(this.baseUrl);
    this.fetcher = opts.fetch ?? fetch;
  }

  private headers(): Record<string, string> {
    const headers: Record<string, string> = { "Content-Type": "application/json", Accept: "application/json" };
    if (this.opts.apiKeyEnv) {
      const key = process.env[this.opts.apiKeyEnv];
      if (!key) throw new OmpError(`Environment variable ${this.opts.apiKeyEnv} is not set for llm.baseUrl.`);
      headers.Authorization = `Bearer ${key}`;
    } else if (process.env.GHOP_API_KEY) {
      headers.Authorization = `Bearer ${process.env.GHOP_API_KEY}`;
    }
    return headers;
  }

  private async request(path: string, init: RequestInit, timeoutMs: number): Promise<{ status: number; body: unknown }> {
    let response: Response;
    try {
      response = await this.fetcher(`${this.baseUrl}${path}`, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    } catch (error) {
      if (error instanceof DOMException && error.name === "TimeoutError" || (error instanceof Error && error.name === "TimeoutError")) {
        throw new OmpError(`LLM endpoint timed out after ${timeoutMs / 1000}s`);
      }
      throw new OmpError(`Could not reach LLM endpoint ${this.baseUrl}. Check that the server is running and llm.baseUrl is correct.`);
    }
    let body: unknown = null;
    const raw = await response.text();
    if (raw) {
      try { body = JSON.parse(raw); } catch { body = raw; }
    }
    return { status: response.status, body };
  }

  async handshake(): Promise<{ version: string }> {
    const { status, body } = await this.request("/models", { method: "GET", headers: this.headers() }, Math.min(this.opts.timeoutMs, 15_000));
    if (status !== 200) throw new OmpError(extractErrorMessage(body, `LLM endpoint ${this.baseUrl}/models returned HTTP ${status}.`), status);
    const list = z.object({ data: z.array(z.unknown()) }).safeParse(body);
    return { version: list.success ? `openai-compatible (${list.data.data.length} models)` : "openai-compatible" };
  }

  async complete(messages: ChatMessage[], opts: { maxTokens?: number } = {}): Promise<CompletionResult> {
    assertOutboundSafe(messages, { literals: this.opts.literals });
    const headers = this.headers();
    for (let attempt = 0; attempt < 2; attempt++) {
      const payload = {
        model: this.opts.model,
        messages,
        ...(attempt === 0 && opts.maxTokens !== undefined ? { max_tokens: opts.maxTokens } : {}),
      };
      const { status, body } = await this.request("/chat/completions", { method: "POST", headers, body: JSON.stringify(payload) }, this.opts.timeoutMs);
      if (status !== 200) {
        const message = extractErrorMessage(body, `LLM endpoint returned HTTP ${status}`);
        if (attempt === 0 && status === 400 && /max_(?:completion_)?tokens/i.test(message)) continue;
        throw new OmpError(message, status);
      }
      return decodeCompletion(body, this.baseUrl);
    }
    throw new OmpError("LLM endpoint rejected the completion request.");
  }
}

export function createGateway(config: Config, literals: SensitiveLiteral[]): LlmGateway {
  if (config.llm.baseUrl) {
    return new HttpGateway({
      baseUrl: config.llm.baseUrl,
      model: config.llm.model,
      timeoutMs: config.llm.timeoutSec * 1000,
      literals,
      apiKeyEnv: config.llm.apiKeyEnv,
    });
  }
  return new OmpGateway({
    command: config.llm.command,
    model: config.llm.model,
    timeoutMs: config.llm.timeoutSec * 1000,
    literals,
  });
}

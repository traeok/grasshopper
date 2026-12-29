import { describe, expect, test } from "bun:test";
import { existsSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { dbFile } from "../../src/core/paths.ts";
import { getMeta } from "../../src/core/state.ts";
import { runAnalysis } from "../../src/llm/analyze.ts";
import { listRecs } from "../../src/recs/store.ts";
import { withTempHome } from "../helpers/env.ts";
import { leakCorpusText } from "../helpers/leak-corpus.ts";

async function cli(args: string[]) {
  const proc = Bun.spawn([process.execPath, resolve("src/cli.ts"), ...args], {
    env: { ...process.env, NO_COLOR: "1" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { stdout, stderr, code };
}

describe("ghop stats and local offline rules", () => {
  test("ghop stats renders a read-only local summary without creating DB state or needing consent", () => withTempHome(async () => {
    const fixture = resolve("test/fixtures/history/realistic-bash.txt");
    const result = await cli(["stats", "--shell", "bash", "--histfile", fixture]);
    expect(result.code).toBe(0);
    const out = stripVTControlCharacters(result.stdout);
    expect(out).toContain("grasshopper stats · bash");
    expect(out).toContain("Top Commands");
    expect(out).toContain("Alias Opportunities");
    expect(out).toContain("git status");
    expect(out).toContain("Safety Red Flags");
    expect(out).toContain("force-push");
    expect(out).toContain("Habit Signals");
    expect(out).toContain("historyGrep");
    expect(out).toContain("Recurring Typos");
    expect(out).toContain("gti → git");
    expect(existsSync(dbFile())).toBe(false);

    const jsonRes = await cli(["stats", "--shell", "bash", "--histfile", fixture, "--json"]);
    expect(jsonRes.code).toBe(0);
    const parsed = JSON.parse(jsonRes.stdout) as { stats: { entries: number }; profile: { topCommands: { c: string; n: number }[] } };
    expect(parsed.stats.entries).toBe(150);
    expect(parsed.profile.topCommands[0]?.c).toBe("git");
    expect(existsSync(dbFile())).toBe(false);
  }));

  test("ghop analyze --local produces grounded, deduplicated offline recommendations without consent or omp", () => withTempHome(async home => {
    const hist = join(home, "hist.txt");
    const realistic = await Bun.file(resolve("test/fixtures/history/realistic-bash.txt")).text();
    writeFileSync(hist, `${leakCorpusText()}\n${realistic}`);
    const first = await runAnalysis({ source: { shell: "bash", file: hist }, local: true });
    expect("added" in first).toBe(true);
    if (!("added" in first)) throw new Error("expected added");
    expect(first.added.length).toBeGreaterThanOrEqual(4);
    expect(first.added.every(rec => rec.evidence.length > 0)).toBe(true);
    expect(first.added.some(rec => rec.key === "local-force-with-lease")).toBe(true);
    expect(first.added.some(rec => rec.key === "local-reverse-history-search")).toBe(true);
    expect(first.added.some(rec => rec.key === "local-avoid-useless-cat")).toBe(true);
    // Consent and LLM analysis cadence remain untouched by offline local rules.
    expect(getMeta("consent")).toBeNull();
    expect(getMeta("lastAnalysisAt")).toBeNull();

    // Running again deduplicates via topic keys.
    const second = await runAnalysis({ source: { shell: "bash", file: hist }, local: true });
    expect("added" in second && second.added.length).toBe(0);
    expect(listRecs({}).length).toBe(first.added.length);
  }));

  test("ghop analyze --local CLI runs cleanly without omp installed", () => withTempHome(async home => {
    const hist = join(home, "hist.txt");
    writeFileSync(hist, [
      "git push --force origin main",
      "cat package.json | grep name",
      "cat package.json | grep version",
      ...Array(10).fill("docker compose up -d"),
    ].join("\n") + "\n");
    const result = await cli(["analyze", "--local", "--shell", "bash", "--histfile", hist]);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("Prefer --force-with-lease");
    expect(result.stdout).toContain("Pass files directly instead of piping cat");
    // Alias candidate should have a real, reviewable action ready for auto-apply.
    const aliasRec = listRecs({}).find(r => r.category === "alias");
    expect(aliasRec?.action).toEqual({ type: "alias", name: "dcud", command: "docker compose up -d" });
  }));
});

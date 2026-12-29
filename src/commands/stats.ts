import type { Command } from "commander";
import { withStateSnapshot } from "../core/db.ts";
import { resolveSource, type HistorySource } from "../history/source.ts";
import { prepareAnalysis, type PreparedAnalysis } from "../llm/analyze.ts";
import type { PseudonymMap } from "../privacy/pseudonyms.ts";
import { renderText, stripTerminalControls } from "../recs/pseudonyms.ts";
import { mark } from "../ui/art.ts";
import { bold, danger, dim, leaf, sprout, stem, teal, warn, wheat } from "../ui/style.ts";
import { renderUnknownCommands } from "../ui/unknown-commands.ts";

export interface StatsOptions {
  source?: string;
  shell?: string;
  histfile?: string;
  json?: boolean;
}

function bar(value: number, max: number, width = 18): string {
  if (max <= 0) return "";
  const filled = Math.max(1, Math.round((value / max) * width));
  return leaf("█".repeat(filled)) + dim("░".repeat(Math.max(0, width - filled)));
}

function resolveJson(value: unknown, map: PseudonymMap): unknown {
  if (typeof value === "string") return value.replace(/<([a-z]+)#\d+>/g, (placeholder: string) => map[placeholder]?.value ?? placeholder);
  if (Array.isArray(value)) return value.map(item => resolveJson(item, map));
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolveJson(v, map)]));
  }
  return value;
}

export function renderStats(source: HistorySource, prepared: PreparedAnalysis): string {
  const { profile, pseudonyms, stats } = prepared;
  const r = (text: string) => renderText(text, pseudonyms);
  const srcLabel = source.kind === "atuin" ? `Atuin / ${source.shell}` : source.shell;
  const droppedTotal = stats.entries - stats.kept;
  const span = profile.window.spanDays !== null ? ` · ${profile.window.spanDays}d span` : "";
  const lines: string[] = [
    `${mark()} ${leaf(bold("grasshopper stats"))} · ${teal(srcLabel)}`,
    dim(`   ${stats.entries} entries · ${stats.kept} kept · ${droppedTotal} scrubbed${span} · ${stats.payloadBytes}B profile`),
  ];

  // Top commands
  if (profile.topCommands.length > 0) {
    const top = profile.topCommands.slice(0, 8);
    const max = top[0]!.n;
    const width = Math.max(...top.map(c => c.c.length), 6);
    lines.push("", bold("Top Commands"));
    for (const item of top) {
      lines.push(`  ${item.c.padEnd(width)}  ${bar(item.n, max)}  ${wheat(String(item.n))}`);
    }
  }

  // Top subcommands
  if (profile.topSubcommands.length > 0) {
    const topSubs = profile.topSubcommands.slice(0, 6).map(s => `${sprout(s.c)} ${dim(`(${s.n})`)}`).join("  ");
    lines.push("", bold("Top Subcommands"), `  ${topSubs}`);
  }

  // Alias opportunities
  if (profile.aliasCandidates.length > 0) {
    lines.push("", bold("Alias Opportunities"));
    for (const cand of profile.aliasCandidates.slice(0, 5)) {
      const covered = cand.coveredBy ? warn(` (already aliased as ${r(cand.coveredBy)})`) : dim(` (~${cand.savedChars} chars saved)`);
      lines.push(`  ${stem("•")} ${r(cand.t)}  ${wheat(`${cand.n}×`)}${covered}`);
    }
  }

  // Alias adoption
  const usedAliases = profile.aliases.filter(a => a.used > 0 || a.fullFormUsed > 0);
  if (usedAliases.length > 0) {
    lines.push("", bold("Alias Adoption"));
    for (const alias of usedAliases.slice(0, 5)) {
      const expands = alias.expands ? dim(` = ${r(alias.expands)}`) : "";
      const warning = alias.fullFormUsed > alias.used && alias.fullFormUsed >= 3 ? warn(` · full form ${alias.fullFormUsed}×`) : dim(` · full form ${alias.fullFormUsed}×`);
      lines.push(`  ${stem("•")} ${r(alias.a)}${expands}  ${leaf(`used ${alias.used}×`)}${warning}`);
    }
  }

  // Recurring sequences
  if (profile.sequences.length > 0) {
    lines.push("", bold("Recurring Sequences"));
    for (const item of profile.sequences.slice(0, 5)) {
      lines.push(`  ${stem("•")} ${item.seq.map(r).join(dim(" → "))}  ${wheat(`${item.n}×`)}`);
    }
  }

  // Slow commands & retries (telemetry / Atuin)
  if (profile.slow.length > 0) {
    lines.push("", bold("Slowest Commands"));
    for (const item of profile.slow.slice(0, 5)) {
      lines.push(`  ${stem("•")} ${r(item.t)}  ${warn(`avg ${item.avgSec}s`)} ${dim(`(${item.n}×)`)}`);
    }
  }
  if (profile.retries.length > 0) {
    lines.push("", bold("Fail-Then-Retry Patterns"));
    for (const item of profile.retries.slice(0, 5)) {
      lines.push(`  ${stem("•")} ${r(item.from)} ${dim("→")} ${r(item.to)}  ${wheat(`${item.n}×`)} ${dim(`(${item.succeeded} succeeded)`)}`);
    }
  }

  // Signals & Red Flags
  const activeSignals = Object.entries(profile.signals).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  if (activeSignals.length > 0) {
    const summary = activeSignals.slice(0, 8).map(([name, n]) => `${name} ${wheat(`${n}×`)}`).join(" · ");
    lines.push("", bold("Habit Signals"), `  ${summary}`);
  }
  if (profile.redFlags.length > 0) {
    const summary = profile.redFlags.map(f => `${danger(f.kind)} ${dim(`(${f.n}×)`)}`).join(" · ");
    lines.push("", bold("Safety Red Flags"), `  ${summary}`);
  }

  // Typos
  if (profile.typos.length > 0) {
    const summary = profile.typos.slice(0, 6).map(t => `${warn(t.typed)} → ${leaf(t.meant)} ${dim(`(${t.n}×)`)}`).join(" · ");
    lines.push("", bold("Recurring Typos"), `  ${summary}`);
  }

  // Trends
  if (profile.trends.available) {
    const parts: string[] = [];
    if (profile.trends.rising.length) parts.push(`rising: ${profile.trends.rising.map(t => leaf(t.c)).join(", ")}`);
    if (profile.trends.falling.length) parts.push(`falling: ${profile.trends.falling.map(t => dim(t.c)).join(", ")}`);
    if (profile.trends.new.length) parts.push(`new: ${profile.trends.new.map(t => teal(t.c)).join(", ")}`);
    if (parts.length) lines.push("", bold("7d vs 28d Trends"), `  ${parts.join(" · ")}`);
  }

  // Unknown commands
  if (stats.unknownCommands.length > 0) {
    lines.push("", dim(stripTerminalControls(renderUnknownCommands(stats.unknownCommands))));
  }

  lines.push("", dim("Offline & zero-egress. Run `ghop analyze --local` for local recommendations, or `ghop analyze` for AI coaching."));
  return lines.join("\n");
}

export async function runStats(options: StatsOptions = {}): Promise<void> {
  await withStateSnapshot(async () => {
    const source = resolveSource({ ...options, persist: false });
    const prepared = await prepareAnalysis({ source, slots: 8 });
    if (options.json) {
      console.log(JSON.stringify({
        source,
        stats: prepared.stats,
        profile: resolveJson(prepared.profile, prepared.pseudonyms),
      }, null, 2));
    } else {
      console.log(renderStats(source, prepared));
    }
  });
}

export function register(program: Command): void {
  program.command("stats").description("Show a local, offline summary of your shell habits (zero egress)")
    .option("--shell <bash|zsh|powershell>")
    .option("--histfile <path>")
    .option("--source <shell|atuin>", "History source (default: automatic detection)")
    .option("--json", "Print locally rendered JSON")
    .action(async (options: StatsOptions) => { await runStats(options); });
}

import { INSTALL_MANAGERS, formatShellArgv } from "../apply/installers.ts";
import { renderAlias } from "../apply/shells.ts";
import { loadConfig } from "../core/config.ts";
import { GhopError } from "../core/errors.ts";
import { describeEvidence } from "../profile/evidence.ts";
import type { Profile } from "../profile/types.ts";
import type { PseudonymMap } from "../privacy/pseudonyms.ts";
import { depseudonymizeForShell, loadPseudonyms, renderText, stripTerminalControls } from "../recs/pseudonyms.ts";
import type { StoredRecommendation } from "../recs/store.ts";
import { mark } from "./art.ts";
import { bold, categoryColors, dim, leaf, sprout, stem, teal, warn, wheat } from "./style.ts";

const statusTags: Record<StoredRecommendation["status"], string> = {
  new: leaf("[new]"),
  accepted: teal("[accepted]"),
  implemented: sprout("[done]"),
  discarded: dim("[discarded]"),
};

export function renderRow(rec: StoredRecommendation, options: { showStatus?: boolean } = {}): string {
  const map = loadPseudonyms(rec.analysisId);
  const title = renderText(rec.title, map).replace(/[\n\t]/g, " ");
  const status = options.showStatus ? `  ${statusTags[rec.status]}` : "";
  return `  #${wheat(String(rec.id))}  ${categoryColors[rec.category](rec.category.padEnd(9))}  ${title}  ${dim(rec.impact)}${status}`;
}

export function renderCard(rec: StoredRecommendation, map: PseudonymMap, context?: { profile?: Profile | null; salt?: string }): string {
  const statusLine = rec.status === "discarded" && rec.discardReason ? `${rec.status} (${rec.discardReason})` : rec.status;
  const lines = [
    leaf(bold(`#${rec.id} ${renderText(rec.title, map)}`)),
    `${categoryColors[rec.category](rec.category)} · ${rec.impact} impact/${rec.effort} effort · ${statusLine}`,
    "",
    renderText(rec.summary, map),
    "",
    `Why: ${dim(renderText(rec.rationale, map))}`,
  ];
  if (context?.profile && context.salt && rec.evidence.length > 0) {
    const observed = describeEvidence(rec.evidence, context.profile, map, context.salt);
    if (observed.length > 0) {
      lines.push("", "Evidence:", ...observed.map(item => `  • ${renderText(item, map)}`));
    }
  }
  if (rec.steps.length > 0) {
    lines.push("", ...rec.steps.map((step, index) => `${index + 1}. ${renderText(step, map)}`));
  }
  if (rec.action) {
    const action = rec.action;
    const substitute = (text: string): string => {
      try { return stripTerminalControls(depseudonymizeForShell(text, map, rec.shell)); }
      catch (error) {
        if (!(error instanceof GhopError)) throw error;
        return renderText(text, map);
      }
    };
    let preview: string[];
    switch (action.type) {
      case "alias": {
        const command = substitute(action.command);
        const safeName = stripTerminalControls(action.name);
        preview = renderAlias(rec.shell, safeName, command);
        break;
      }
      case "snippet":
        preview = action.lines.map(substitute);
        break;
      case "install": {
        const argv = INSTALL_MANAGERS[action.manager].installArgv(action.id);
        preview = [formatShellArgv(argv, rec.shell, stripTerminalControls), ...action.initLines.map(substitute)];
        break;
      }
    }
    lines.push("", "Change:", ...preview.flatMap((line) => line.split("\n").map((part) => `${stem("│ ")}${part}`)));
  }
  if (rec.tool) {
    const tool = rec.tool;
    const details = [tool.name];
    if (tool.githubRepo) details.push(`github.com/${tool.githubRepo}`);
    if (tool.npmPackage) details.push(`npm ${tool.npmPackage}`);
    if (tool.wingetId) details.push(`winget ${tool.wingetId}`);
    if (tool.brewFormula) details.push(`brew ${tool.brewFormula}`);
    if (tool.cargoCrate) details.push(`cargo ${tool.cargoCrate}`);
    if (tool.pypiPackage) details.push(`pypi ${tool.pypiPackage}`);
    if (tool.scoopApp) details.push(`scoop ${tool.scoopApp}`);
    const badge = tool.verification.status === "verified"
      ? leaf(`✓ verified open source${tool.verification.license ? ` (${stripTerminalControls(tool.verification.license)})` : ""}`)
      : warn("? unverified");
    lines.push("", `${stripTerminalControls(details.join(" · "))} · ${badge}`);
  }
  if (Object.keys(map).length === 0) lines.push("", dim("(original values no longer available)"));
  return lines.join("\n");
}

/** total is the full pending-new count, including rows omitted by the caller. */
export function renderBanner(newRecs: StoredRecommendation[], total: number, lastError: string | null): string {
  const rows = newRecs.slice(0, loadConfig().daily.maxItems);
  const lines = [`${mark()} ${leaf(bold("grasshopper"))} · ${total} new recommendation${total === 1 ? "" : "s"}`, ...rows.map(rec => renderRow(rec))];
  const remaining = Math.max(0, total - rows.length);
  if (remaining > 0) lines.push(`   +${remaining} more`);
  const id = rows[0]?.id ?? "<id>";
  lines.push(dim(`   ghop to review · ghop chat ${id} · ghop accept ${id}`));
  if (lastError) lines.push(dim(`   Last background analysis failed: ${stripTerminalControls(lastError).replace(/[\n\t]/g, " ")}. Run ghop doctor`));
  return lines.join("\n");
}

export function renderMarkdownLite(text: string): string {
  // renderText may already have added theme SGR. Preserve only harmless color/emphasis
  // codes; cursor movement, OSC links/clipboard writes, and other controls are removed.
  const clean = text.split(/(\x1b\[[\d;]*m)/).map((part) =>
    /^\x1b\[(?:1|2|3|4|22|23|24|39|3[0-7]|9[0-7]|38;5;\d{1,3}|38;2;\d{1,3};\d{1,3};\d{1,3})m$/.test(part)
      ? part : stripTerminalControls(part),
  ).join("");
  let fenced = false;
  const lines: string[] = [];
  for (const line of clean.split("\n")) {
    if (/^\s*```/.test(line)) { fenced = !fenced; continue; }
    if (fenced) { lines.push(`${stem("│ ")}${line}`); continue; }
    const inline = line.replace(/`([^`]+)`|\*\*([^*]+)\*\*/g, (_match: string, code: string | undefined, strong: string | undefined) =>
      code !== undefined ? sprout(code) : bold(strong ?? ""),
    );
    lines.push(inline.replace(/^(\s*)- /, "$1• "));
  }
  return lines.join("\n");
}

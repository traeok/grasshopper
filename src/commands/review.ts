import type { Command } from "commander";
import { intro, outro } from "@clack/prompts";
import { getMeta } from "../core/state.ts";
import { isoNow } from "../core/dates.ts";
import { loadAnalysisProfile } from "../llm/chat.ts";
import { DiscardReason, listRecs, getRec, updateRec } from "../recs/store.ts";
import { loadPseudonyms, renderText } from "../recs/pseudonyms.ts";
import { renderCard } from "../ui/render.ts";
import { printArt, PHRASES, mark } from "../ui/art.ts";
import { select } from "../ui/prompts.ts";
import { performDiscard } from "./discard.ts";
import { performDone } from "./done.ts";
import { listRecommendations, selectRecs } from "./list.ts";

const DISCARD_LABELS: Record<(typeof DiscardReason.options)[number], string> = {
  "not-relevant": "Not relevant to my workflow",
  "already-doing": "Already doing this",
  "too-much-effort": "Too much effort for now",
  "not-now": "Not now",
  other: "Other",
};

export function register(program: Command): void {
  program.action(async () => {
    const all = listRecs({});
    if (!all.length && !getMeta("consent")) {
      printArt();
      console.log(PHRASES.welcome);
      console.log("Run ghop setup to begin, or ghop stats for an instant offline summary.");
      return;
    }
    if (!process.stdin.isTTY || !process.stdout.isTTY) { listRecommendations({}); return; }
    intro(`${mark()} grasshopper · ${all.filter(r => r.status === "new").length} new · ${all.filter(r => r.status === "accepted").length} accepted`);
    while (true) {
      const open = selectRecs({});
      const choice = await select<string>({ message: "What would you like to practice?", options: [
        ...open.map(r => ({
          value: String(r.id),
          label: `#${r.id} [${r.category}] ${renderText(r.title, loadPseudonyms(r.analysisId))}`,
          hint: `${r.impact} impact · ${r.effort} effort${r.status === "accepted" ? " · accepted" : ""}`,
        })),
        { value: "stats", label: "View local stats (offline)" },
        { value: "analyze-local", label: "Analyze offline (local rules)" },
        { value: "analyze", label: "Analyze with model" },
        { value: "quit", label: "Quit" },
      ] });
      if (choice === "quit") { outro("Practice is the path."); return; }
      if (choice === "stats") { await program.parseAsync(["stats"], { from: "user" }); continue; }
      if (choice === "analyze-local") { await program.parseAsync(["analyze", "--local"], { from: "user" }); continue; }
      if (choice === "analyze") { await program.parseAsync(["analyze"], { from: "user" }); continue; }
      const rec = getRec(Number(choice));
      console.log(renderCard(rec, loadPseudonyms(rec.analysisId), { profile: loadAnalysisProfile(rec.analysisId), salt: getMeta("installSalt") }));
      updateRec(rec.id, { seenAt: isoNow() });
      const actions = [
        { value: "chat", label: "Chat about it" },
        { value: "accept", label: rec.status === "accepted" ? "Implement / change mode" : "Accept" },
        ...(rec.status === "accepted" ? [{ value: "done", label: "Mark done" }] : []),
        { value: "discard", label: "Discard" },
        { value: "back", label: "Back" },
      ];
      const action = await select<string>({ message: "Recommendation", options: actions });
      if (action === "back") continue;
      if (action === "done") { performDone(rec.id); continue; }
      if (action === "discard") {
        const reason = await select<string>({
          message: "Why are you discarding this? (helps future analyses)",
          options: [
            ...DiscardReason.options.map(value => ({ value, label: DISCARD_LABELS[value] })),
            { value: "__none__", label: "Skip reason" },
          ],
        });
        performDiscard(rec.id, reason === "__none__" ? null : reason);
        continue;
      }
      await program.parseAsync([action, String(rec.id)], { from: "user" });
    }
  });
}

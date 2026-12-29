import type { Shell } from "../history/source.ts";
import type { Action, LlmRecommendation } from "../llm/schema.ts";
import { GENERIC_PLACEHOLDER_RE } from "../privacy/placeholders.ts";
import type { PseudonymMap } from "../privacy/pseudonyms.ts";
import type { Profile } from "../profile/types.ts";

const RESERVED_SHORTCUT_NAMES = new Set([
  "if", "then", "else", "elif", "fi", "case", "esac", "for", "while", "until", "do", "done",
  "in", "function", "select", "time", "coproc", "cd", "alias", "unalias", "source", "export",
  "exit", "return", "set", "unset", "eval", "exec", "builtin", "command", "ls", "ll", "la",
  "rm", "mv", "cp", "cat", "git", "npm", "bun", "ssh", "vim", "vi", "env", "pwd", "man", "ps",
  "df", "du", "id", "su", "wc", "tr", "ed", "dd", "ln", "bc", "cc", "go", "py", "sh", "gh",
]);

function suggestAliasName(template: string, taken: ReadonlySet<string>): string | null {
  const words = template.split(/\s+/).filter(Boolean).filter(w => !w.startsWith("<"));
  if (words.length < 2) return null;
  const initials = words
    .map(word => word.replace(/^-+/, "")[0] ?? "")
    .join("")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
  const candidates: string[] = [];
  if (initials.length >= 2 && initials.length <= 6) candidates.push(initials);
  const firstTwo = `${words[0]!.slice(0, 1)}${words[1]!.replace(/^-+/, "").slice(0, 2)}`.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (firstTwo.length >= 2 && firstTwo.length <= 6) candidates.push(firstTwo);
  for (const name of candidates) {
    if (/^[a-z][a-z0-9_-]{1,12}$/.test(name) && !RESERVED_SHORTCUT_NAMES.has(name) && !taken.has(name)) {
      return name;
    }
  }
  return null;
}

/**
 * Deterministic, zero-egress recommendations derived directly from unambiguous
 * local profile signals, red flags, alias candidates, and recurring typos.
 */
export function generateLocalRecommendations(
  profile: Profile,
  pseudonyms: PseudonymMap,
  shell: Shell,
): LlmRecommendation[] {
  const recs: LlmRecommendation[] = [];
  const redFlags = new Map(profile.redFlags.map(r => [r.kind, r.n]));
  const signals = profile.signals;
  const isPs = shell === "powershell";
  const takenAliases = new Set(
    Object.values(pseudonyms).filter(p => p.type === "alias" || p.type === "fn").map(p => p.value.toLowerCase()),
  );

  // 1. High-impact safety red flags
  const forcePush = redFlags.get("force-push") ?? 0;
  if (forcePush > 0) {
    recs.push({
      key: "local-force-with-lease",
      category: "red-flag",
      title: "Prefer --force-with-lease over force push",
      summary: "Use git push --force-with-lease so you do not overwrite remote commits you have not fetched.",
      rationale: `Detected ${forcePush} plain force-push command${forcePush === 1 ? "" : "s"} in your history.`,
      steps: [
        "Replace `git push --force` (or `-f`) with `git push --force-with-lease`.",
        "Optionally add a Git alias: `git config --global alias.pushf 'push --force-with-lease'`.",
      ],
      impact: "high",
      effort: "low",
      evidence: ["redFlag:force-push"],
    });
  }

  const curlPipe = redFlags.get("curl-pipe-shell") ?? 0;
  if (curlPipe > 0) {
    recs.push({
      key: "local-inspect-remote-scripts",
      category: "red-flag",
      title: "Download and inspect remote install scripts first",
      summary: "Save remote scripts to a file and inspect them before executing in your shell.",
      rationale: `Detected ${curlPipe} command${curlPipe === 1 ? "" : "s"} piping remote output directly into a shell.`,
      steps: [
        isPs
          ? "Download with `Invoke-WebRequest <url> -OutFile install.ps1` and inspect it before running."
          : "Download with `curl -fsSL <url> -o install.sh`, inspect with `less install.sh`, then run it.",
        "Prefer a verified package manager when available.",
      ],
      impact: "high",
      effort: "low",
      evidence: ["redFlag:curl-pipe-shell"],
    });
  }

  const chmod777 = redFlags.get("chmod-777") ?? 0;
  if (chmod777 > 0) {
    recs.push({
      key: "local-avoid-chmod-777",
      category: "red-flag",
      title: "Avoid world-writable chmod 777 permissions",
      summary: "Grant only the minimal owner/group permissions needed (such as 755 for directories or 644/600 for files).",
      rationale: `Detected ${chmod777} chmod 777 command${chmod777 === 1 ? "" : "s"} in your history.`,
      steps: [
        "Use `chmod u+x <file>` for executable scripts or `chmod 755 <dir>` / `chmod 644 <file>`.",
        "Use `chmod 600` for private keys and credential files.",
      ],
      impact: "high",
      effort: "low",
      evidence: ["redFlag:chmod-777"],
    });
  }

  const rmRisky = redFlags.get("rm-rf-risky") ?? 0;
  if (rmRisky > 0) {
    recs.push({
      key: "local-guard-rm-rf",
      category: "red-flag",
      title: "Double-check paths before recursive force deletion",
      summary: "List or preview targets before running recursive force deletes on broad or variable-expanded paths.",
      rationale: `Detected ${rmRisky} risky recursive force-delete command${rmRisky === 1 ? "" : "s"}.`,
      steps: [
        "Run `ls` (or `echo` with the glob/variable) before deleting.",
        "Verify variables are non-empty before referencing them inside `rm -rf`, e.g. `rm -rf -- \"${dir:?}\"`.",
      ],
      impact: "high",
      effort: "low",
      evidence: ["redFlag:rm-rf-risky"],
    });
  }

  const tlsDisabled = redFlags.get("tls-disabled") ?? 0;
  if (tlsDisabled > 0) {
    recs.push({
      key: "local-keep-tls-enabled",
      category: "red-flag",
      title: "Keep TLS certificate verification enabled",
      summary: "Trust corporate or local CA certificates explicitly instead of disabling TLS verification globally.",
      rationale: `Detected ${tlsDisabled} command${tlsDisabled === 1 ? "" : "s"} disabling TLS/SSL verification.`,
      steps: [
        "Point tools to your CA bundle (e.g. `NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE`, or `curl --cacert`).",
        "Avoid `-k`/`--insecure` and `NODE_TLS_REJECT_UNAUTHORIZED=0` outside throwaway local tests.",
      ],
      impact: "high",
      effort: "medium",
      evidence: ["redFlag:tls-disabled"],
    });
  }

  const inlineSecret = redFlags.get("inline-secret") ?? 0;
  if (inlineSecret > 0) {
    recs.push({
      key: "local-avoid-inline-secrets",
      category: "red-flag",
      title: "Keep credentials out of shell command lines",
      summary: "Pass secrets through environment files, credential managers, or stdin so they are never saved in history.",
      rationale: `Scrubbed ${inlineSecret} history entr${inlineSecret === 1 ? "y" : "ies"} containing inline tokens or passwords.`,
      steps: [
        "Prefer stdin/env flags (`--password-stdin`, `--with-token`, `.env` files with `0600` permissions).",
        isPs
          ? "Use `Read-Host -AsSecureString` or a secret manager module."
          : "Enable leading-space history exclusion (`HISTCONTROL=ignorespace` / `HIST_IGNORE_SPACE`) for one-offs.",
      ],
      impact: "high",
      effort: "low",
      evidence: ["redFlag:inline-secret"],
    });
  }

  const leadingSpace = redFlags.get("leading-space-recorded") ?? 0;
  if (leadingSpace > 0 && !isPs) {
    const snippet: Action = shell === "zsh"
      ? { type: "snippet", description: "Exclude commands starting with a space from Zsh history", lines: ["setopt HIST_IGNORE_SPACE"] }
      : { type: "snippet", description: "Exclude commands starting with a space from Bash history", lines: ["export HISTCONTROL=ignorespace:ignoredups"] };
    recs.push({
      key: "local-ignore-space-history",
      category: "red-flag",
      title: "Exclude leading-space commands from shell history",
      summary: "Configure your shell to skip recording commands prefixed with a space.",
      rationale: `Found ${leadingSpace} leading-space command${leadingSpace === 1 ? "" : "s"} still recorded in your history.`,
      steps: [
        shell === "zsh" ? "Add `setopt HIST_IGNORE_SPACE` to `~/.zshrc`." : "Add `export HISTCONTROL=ignorespace:ignoredups` to `~/.bashrc`.",
        "Open a new shell so leading-space commands stay out of history.",
      ],
      impact: "medium",
      effort: "low",
      evidence: ["redFlag:leading-space-recorded"],
      action: snippet,
    });
  }

  const truncated = redFlags.get("history-truncated") ?? 0;
  if (truncated > 0 && !isPs) {
    const snippet: Action = shell === "zsh"
      ? { type: "snippet", description: "Increase Zsh history size to 50,000 entries", lines: ["export HISTSIZE=50000", "export SAVEHIST=50000"] }
      : { type: "snippet", description: "Increase Bash history size to 50,000 entries", lines: ["export HISTSIZE=50000", "export HISTFILESIZE=50000"] };
    recs.push({
      key: "local-expand-history-size",
      category: "red-flag",
      title: "Increase your shell history size limit",
      summary: "Your history is near its retention cap; raising it preserves older commands for search and recall.",
      rationale: `History reached ${profile.environment.history.entries} entries against a small file cap.`,
      steps: [
        shell === "zsh" ? "Set `HISTSIZE=50000` and `SAVEHIST=50000` in `~/.zshrc`." : "Set `HISTSIZE=50000` and `HISTFILESIZE=50000` in `~/.bashrc`.",
      ],
      impact: "medium",
      effort: "low",
      evidence: ["redFlag:history-truncated"],
      action: snippet,
    });
  }

  // 2. Unambiguous workflow/tip/shortcut signals
  if (signals.historyGrep >= 3) {
    const keyHint = profile.environment.keymap === "vi" ? "Esc then `/` (or Ctrl+R)" : "Ctrl+R";
    recs.push({
      key: "local-reverse-history-search",
      category: "shortcut",
      title: `Search history interactively with ${keyHint}`,
      summary: `Use ${keyHint} for incremental reverse search instead of piping history through grep.`,
      rationale: `You piped history into grep ${signals.historyGrep} times.`,
      steps: [
        `Press ${keyHint} and type part of the command you want to recall.`,
        "Press Ctrl+R again to cycle through older matches, Enter to run, or Right Arrow to edit.",
      ],
      impact: "high",
      effort: "low",
      evidence: ["signal:historyGrep"],
    });
  }

  if (signals.uselessCat >= 2) {
    recs.push({
      key: "local-avoid-useless-cat",
      category: "tip",
      title: "Pass files directly instead of piping cat",
      summary: "Commands like grep, awk, sed, head, tail, and wc accept file arguments directly without spawning cat.",
      rationale: `You piped a single file from cat into another filter ${signals.uselessCat} times.`,
      steps: [
        "Write `grep pattern file` instead of `cat file | grep pattern`.",
        "This saves typing, avoids an extra process, and preserves filename output for multi-file searches.",
      ],
      impact: "medium",
      effort: "low",
      evidence: ["signal:uselessCat"],
    });
  }

  if (signals.mkdirThenCd >= 2) {
    const snippet: Action = isPs
      ? { type: "snippet", description: "Create a directory and enter it in one command", lines: ["function mkcd([string]$Path) { New-Item -ItemType Directory -Path $Path -Force | Out-Null; Set-Location -LiteralPath $Path }"] }
      : { type: "snippet", description: "Create a directory and enter it in one command", lines: ["mkcd() { mkdir -p -- \"$1\" && cd -- \"$1\"; }"] };
    recs.push({
      key: "local-mkcd-helper",
      category: "workflow",
      title: "Combine mkdir and cd into a mkcd helper",
      summary: "Add a small `mkcd` shell function to create a directory and immediately switch into it.",
      rationale: `You ran mkdir immediately followed by cd into the new directory ${signals.mkdirThenCd} times.`,
      steps: [
        isPs ? "Define `function mkcd` in your PowerShell profile." : "Define `mkcd() { mkdir -p -- \"$1\" && cd -- \"$1\"; }` in your shell config.",
        "Run `mkcd new-folder` whenever creating and entering a directory.",
      ],
      impact: "medium",
      effort: "low",
      evidence: ["signal:mkdirThenCd"],
      action: snippet,
    });
  }

  if (signals.cdThenLs >= 3) {
    recs.push({
      key: "local-cd-then-ls",
      category: "workflow",
      title: "Auto-list directory contents after cd",
      summary: "You frequently inspect a directory right after entering it; a helper function or hook removes the extra step.",
      rationale: `You ran cd followed immediately by a directory listing ${signals.cdThenLs} times.`,
      steps: [
        isPs
          ? "Add a small helper such as `function cdl($p) { Set-Location $p; Get-ChildItem }` to your profile."
          : shell === "zsh"
            ? "Add a `chpwd() { ls; }` hook to `~/.zshrc`."
            : "Add a small helper such as `cdl() { cd \"$@\" && ls; }` to `~/.bashrc`.",
      ],
      impact: "medium",
      effort: "low",
      evidence: ["signal:cdThenLs"],
    });
  }

  if (signals.retypedWithSudo >= 2 && !isPs) {
    recs.push({
      key: "local-sudo-bang-bang",
      category: "shortcut",
      title: "Re-run the previous command with sudo using sudo !!",
      summary: "Use `sudo !!` instead of retyping an entire command after a permission error.",
      rationale: `You retyped a command verbatim with sudo prefixed ${signals.retypedWithSudo} times.`,
      steps: [
        "After a permission-denied error, run `sudo !!` to re-execute the previous command with elevated privileges.",
        shell === "zsh" ? "Zsh expands `!!` for preview before running if `HIST_VERIFY` is enabled." : "Review the command line before confirming if unsure.",
      ],
      impact: "medium",
      effort: "low",
      evidence: ["signal:retypedWithSudo"],
    });
  }

  if (signals.psGrep >= 2 && !isPs) {
    recs.push({
      key: "local-use-pgrep",
      category: "tip",
      title: "Use pgrep instead of piping ps into grep",
      summary: "`pgrep -af <pattern>` finds matching processes directly without matching grep itself.",
      rationale: `You piped ps into grep ${signals.psGrep} times.`,
      steps: [
        "Run `pgrep -af <name>` to list matching PIDs and full command lines.",
        "Use `pkill -f <name>` when you want to signal matching processes directly.",
      ],
      impact: "low",
      effort: "low",
      evidence: ["signal:psGrep"],
    });
  }

  if (signals.cdUpChains >= 2) {
    recs.push({
      key: "local-cd-up-chains",
      category: "tip",
      title: "Jump up multiple parent directories at once",
      summary: "Use `cd ../..` (or short aliases like `..` / `...`) instead of chaining repeated `cd ..` commands.",
      rationale: `You ran back-to-back \`cd ..\` chains ${signals.cdUpChains} times.`,
      steps: [
        "Combine levels in one command (`cd ../..` or `cd ../../..`).",
        "Use `cd -` to jump back to your previous directory.",
      ],
      impact: "low",
      effort: "low",
      evidence: ["signal:cdUpChains"],
    });
  }

  // 3. Neglected existing alias
  const neglected = [...profile.aliases]
    .filter(a => a.expands !== null && a.fullFormUsed >= 5 && a.fullFormUsed > a.used * 2)
    .sort((a, b) => (b.fullFormUsed - b.used) - (a.fullFormUsed - a.used))[0];
  if (neglected && neglected.expands) {
    recs.push({
      key: "local-use-existing-alias",
      category: "alias",
      title: `Use your existing alias ${neglected.a}`,
      summary: `You already have ${neglected.a} defined for \`${neglected.expands}\`, but still type the full command.`,
      rationale: `Used ${neglected.a} ${neglected.used} times while typing \`${neglected.expands}\` ${neglected.fullFormUsed} times.`,
      steps: [
        `Practice typing \`${neglected.a}\` instead of \`${neglected.expands}\`.`,
      ],
      impact: "medium",
      effort: "low",
      evidence: [`alias:${neglected.a}`, `template:${neglected.expands}`],
    });
  }

  // 4. Top uncovered frequent alias candidates (up to 2)
  let addedAliases = 0;
  for (const cand of profile.aliasCandidates) {
    if (addedAliases >= 2) break;
    if (cand.coveredBy !== null || cand.n < 8 || cand.savedChars < 60) continue;
    if (GENERIC_PLACEHOLDER_RE.test(cand.t)) continue;
    const name = suggestAliasName(cand.t, takenAliases);
    if (!name) continue;
    takenAliases.add(name);
    addedAliases++;
    recs.push({
      key: `local-alias-${name}`,
      category: "alias",
      title: `Add alias ${name} for frequent command`,
      summary: `Shorten \`${cand.t}\` to \`${name}\` to save ~${cand.savedChars} keystrokes across recent history.`,
      rationale: `You ran \`${cand.t}\` ${cand.n} times (avg ${cand.len} chars) with no alias.`,
      steps: [
        isPs
          ? `Add \`function ${name} { ${cand.t} @args }\` to your PowerShell profile.`
          : `Add \`alias ${name}='${cand.t}'\` to your shell configuration.`,
        "Or run `ghop accept <id> --mode auto` to install it with automatic reminders.",
      ],
      impact: cand.savedChars >= 200 ? "high" : "medium",
      effort: "low",
      evidence: [`template:${cand.t}`],
      action: { type: "alias", name, command: cand.t },
    });
  }

  // 5. Most frequent confirmed typo
  const topTypo = profile.typos.find(t => t.n >= 3);
  if (topTypo) {
    recs.push({
      key: `local-typo-${topTypo.typed.replace(/\s+/g, "-")}`,
      category: "tip",
      title: `Watch for recurring typo "${topTypo.typed}"`,
      summary: `You frequently mistype \`${topTypo.meant}\` as \`${topTypo.typed}\`.`,
      rationale: `Observed \`${topTypo.typed}\` instead of \`${topTypo.meant}\` ${topTypo.n} times.`,
      steps: [
        isPs
          ? "Check PSReadLine predictive IntelliSense (`Set-PSReadLineOption -PredictionSource History`) to catch typos early."
          : shell === "zsh"
            ? "Consider enabling `setopt CORRECT` in `~/.zshrc` for command spelling suggestions."
            : "Slow down on the first word or add a short alias for the command you meant.",
      ],
      impact: "low",
      effort: "low",
      evidence: [`typo:${topTypo.typed}`],
    });
  }

  const impactOrder = { high: 0, medium: 1, low: 2 };
  return recs.sort((a, b) => impactOrder[a.impact] - impactOrder[b.impact]);
}

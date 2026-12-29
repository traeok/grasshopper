<p align="center">
  <img src="assets/grasshopper.svg" alt="Grasshopper — a green grasshopper with leaf-shaped wings and folded jumping legs" width="220" height="165">
</p>

<h1 align="center">Grasshopper</h1>

<p align="center">
  <strong>A private terminal mentor that learns from your shell history.</strong><br>
  Small lessons. Better habits. Your next leap.
</p>

<p align="center">
  <img src="assets/demo.gif" alt="Grasshopper CLI demo showing ghop stats, ghop analyze --local, ghop show with verified evidence, ghop accept --mode auto, and live alias nudges" width="760">
</p>

Grasshopper (`ghop`) turns patterns in your Bash, Zsh, PowerShell, or Atuin history into grounded, actionable recommendations — aliases, shorter workflows, safer habits, verified open-source tools, and shell shortcuts.

- **Works offline out of the box.** Inspect habits with `ghop stats` and generate deterministic lessons via `ghop analyze --local` with zero egress.
- **Grounded in real evidence.** Recommendations require verified matches from your shell profile and display observed counts directly on each card.
- **Fail-closed privacy.** Secrets, credentials, paths, hostnames, and unknown commands are scrubbed and pseudonymized locally; inspect the exact request anytime with `--dry-run`.
- **Bring your own model.** Use a local server (Ollama, LM Studio), any OpenAI-compatible `/v1` API, or [Oh My Pi](https://github.com/can1357/oh-my-pi) (`omp`).
- **Safe automation & live nudges.** Preview validated aliases, snippets, and sudo-free installs (`brew`, `npm`, `cargo`, `uv`, `pipx`, `winget`, `scoop`), get instant prompt reminders when typing a long form, and undo anytime.

---

## Quick start

### Requirements

- [Bun](https://bun.sh/) **1.3.14+** (to run from source or compile a standalone binary).
- **Bash, Zsh, or PowerShell** (PowerShell 7 / Windows PowerShell 5.1 with PSReadLine; includes Git Bash on Windows). Atuin SQLite history is detected automatically.
- **Optional LLM backend** for AI analysis and chat: Ollama / LM Studio / any OpenAI-compatible server, or `omp` **18.4+**.

### Install

```sh
bun install
bun link            # exposes `ghop` and `grasshopper`
ghop setup          # installs shell integration and previews your scrubbed profile
```

Prefer a standalone binary with no runtime dependency? Run `bun run build` to compile `dist/ghop`.

Try it immediately without installing hooks or configuring a model:

```sh
ghop stats --shell bash --histfile test/fixtures/history/realistic-bash.txt
ghop analyze --dry-run --shell bash --histfile test/fixtures/history/realistic-bash.txt
```

---

## Model backends (optional)

`ghop stats` and `ghop analyze --local` need no model at all. For AI coaching and interactive chat, pick any backend:

```sh
# Local Ollama (zero cloud egress)
ghop config set llm.baseUrl http://localhost:11434/v1
ghop config set llm.model qwen2.5:7b

# Any OpenAI-compatible API (reads key from env var, never stored in config.json)
ghop config set llm.baseUrl https://api.openai.com/v1
ghop config set llm.model gpt-4o-mini
ghop config set llm.apiKeyEnv OPENAI_API_KEY

# Oh My Pi (default when llm.baseUrl is unset)
npm install -g @oh-my-pi/pi-coding-agent && omp login
ghop config unset llm.baseUrl
```

---

## Commands

| Command | Purpose |
| --- | --- |
| `ghop` | Open the interactive review menu (prioritized by impact). |
| `ghop setup [--shell <sh>] [--yes]` | Install shell hooks and review consent (`--yes` never grants model consent). |
| `ghop stats [--json]` | Offline terminal dashboard of top commands, alias opportunities, signals, red flags, typos, and trends. |
| `ghop analyze [--local \| --dry-run]` | Generate recommendations offline (`--local`), preview the scrubbed request (`--dry-run`), or run model analysis. |
| `ghop list [--category <c>] [--impact <i>] [--all] [--json]` | List recommendations (`--all` includes status badges for done/discarded items). |
| `ghop show <id> [--json]` | Inspect a recommendation, its verified profile evidence, and exact change preview. |
| `ghop chat <id>` | Discuss a recommendation with the model (resumes prior turns; `/apply`, `/accept`, `/discard [reason]`). |
| `ghop accept <id> [--mode self\|guided\|auto] [--yes]` | Adopt a lesson: do it yourself (`self`), step-by-step chat (`guided`), or apply a validated change (`auto`). |
| `ghop done <id>` | Mark a manual recommendation implemented. |
| `ghop discard <id> [--reason <r>]` | Dismiss a topic (`not-relevant`, `already-doing`, `too-much-effort`, `not-now`, `other`). |
| `ghop undo <id>` | Revert a Grasshopper-managed shell block or uninstall a managed tool (asks confirmation). |
| `ghop doctor [--ping]` | Check Bun, LLM backend, history source, shell hooks, and top local unknown commands. |
| `ghop config <list\|get\|set\|unset\|allow>` | Inspect or edit validated local configuration. |

Auto-accepted aliases also register a shell-native lookup entry so typing the long form prints a one-line reminder (`ghop: use gs instead of git status`) at the next prompt — no extra process, no model call, and removed cleanly on `ghop undo`.

---

## Shells, telemetry & Atuin

- **Bash, Zsh & PowerShell:** Hooks record metadata-only command fingerprints (exit code, duration, session ID, salted directory hash — never raw commands or paths) to power fail-then-retry, slow-command, and per-project workflow detection. PowerShell installs into `$PROFILE.CurrentUserAllHosts`, uses forwarding functions for shortcuts with arguments, and reads PSReadLine persistent history.
- **Atuin:** When an Atuin database exists (`ATUIN_DB_PATH` or `${XDG_DATA_HOME:-~/.local/share}/atuin/history.db`), `history.source=auto` reads it read-only. Override with `--source shell|atuin`, `--histfile <path>`, or `ghop config set history.source shell`.
- **Disable per session:** Set `GHOP_DISABLE=1` (`$env:GHOP_DISABLE = '1'` in PowerShell) before launching a shell.

---

## Privacy & local data

Grasshopper never sends raw history files. Commands are classified, allowlist-normalized, pseudonymized, and checked by a fail-closed outbound guard before any model call. Placeholder mappings stay local so recommendations render real paths and aliases on your machine.

- Inspect every outbound byte first: `ghop analyze --dry-run`
- Allowlist specific public CLI names shown as unknown locally: `ghop config allow jj just`
- Custom redaction controls: `privacy.extraSensitiveLiterals`, `privacy.extraDropPatterns`, `privacy.allowWords`

All state (`config.json`, `ghop.db`, managed shell files) lives in one private directory (override with `GRASSHOPPER_HOME`):

| Platform | Default directory |
| --- | --- |
| macOS / Linux | `${XDG_DATA_HOME:-~/.local/share}/grasshopper` |
| Windows | `%LOCALAPPDATA%\grasshopper` |

---

## Configuration & development

```sh
ghop config list
ghop config set analysis.auto false        # disable background daily analysis
ghop config set daily.enabled false        # hide daily terminal banner
ghop config set automation.defaultMode auto
```

```sh
bun install
bun run typecheck
bun test
bun run build          # compile standalone binary to dist/ghop
bun run art:generate   # regenerate assets/grasshopper.png after editing the SVG
bun run demo:generate  # re-record assets/demo.gif from live ghop output
```

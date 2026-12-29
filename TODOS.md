# TODOs

Roadmap for Grasshopper (`ghop`).

## Completed

- **Unknown-command visibility & typo reporting:** Skip installed executables for untimed typo checks, surface top unknown commands with `ghop config allow`, and close common CLI dictionary gaps.
- **Per-command telemetry & Atuin:** Metadata-only command fingerprints, exit status, measured duration, session identity, and salted working-directory hashes in Bash (including macOS Bash 3.2), Zsh, and PowerShell hooks, plus read-only Atuin SQLite history support.
- **Adoption tracking & structured discard reasons:** Join observed per-alias usage into analysis memory and enforce closed-enum discard reasons.
- **In-the-moment alias nudges:** Zero-spawn shell reminders when typing the long form of an auto-accepted alias, refreshed cleanly on reload or undo.
- **Offline local rule tier & `ghop stats`:** Zero-egress local habits dashboard (`ghop stats`) and deterministic offline rule engine (`ghop analyze --local`).
- **Enforced grounding & profile-backed evidence:** Drop ungrounded LLM recommendations in `postprocess`, log structured drop metrics, and render verified profile counts on recommendation cards.
- **OpenAI-compatible HTTP LLM backend:** Support Ollama, LM Studio, or any OpenAI-compatible `/v1` server via `llm.baseUrl` and `llm.apiKeyEnv` with identical fail-closed egress checks.
- **Wider sudo-free installers:** Centralized installer registry adding `cargo`, `uv`, `pipx`, and `scoop` with crates.io, PyPI, and Scoop Main verification.
- **CI & standalone binary builds:** Multi-OS GitHub Actions CI (`typecheck`, `test`, `build`) and `bun build --compile` support with embedded logo assets.

## Next

### 1. Typed config actions
- [ ] Add typed actions for `~/.gitconfig` aliases (`git config --global alias.<name>`) and `~/.ssh/config` host entries (using `profile.hosts`).

### 2. Broader distribution & shell support
- [ ] Publish prebuilt release binaries via GitHub Releases.
- [ ] Add Fish shell integration (`~/.local/share/fish/fish_history` parser, hook, managed file, and nudge support).

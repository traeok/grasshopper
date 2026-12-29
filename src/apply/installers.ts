import { z } from "zod";
import type { Shell } from "../history/source.ts";
import type { ToolRef } from "../llm/schema.ts";

export const InstallManagerSchema = z.enum(["winget", "npm", "brew", "cargo", "uv", "pipx", "scoop"]);
export type InstallManager = z.infer<typeof InstallManagerSchema>;

export type ToolIdentifierField = "wingetId" | "npmPackage" | "brewFormula" | "cargoCrate" | "pypiPackage" | "scoopApp";
export type VerificationCheckName = "github" | "npm" | "winget" | "brew" | "cargo" | "pypi" | "scoop";

export interface InstallManagerSpec {
  toolField: ToolIdentifierField;
  verifyCheck: Exclude<VerificationCheckName, "github">;
  requireGithub: boolean;
  windowsOnly: boolean;
  installArgv: (id: string) => string[];
  uninstallArgv: (id: string) => string[];
}

export const INSTALL_MANAGERS: Record<InstallManager, InstallManagerSpec> = {
  winget: {
    toolField: "wingetId",
    verifyCheck: "winget",
    requireGithub: false,
    windowsOnly: true,
    installArgv: (id) => ["winget", "install", "--id", id, "--exact", "--source", "winget"],
    uninstallArgv: (id) => ["winget", "uninstall", "--id", id, "--exact"],
  },
  npm: {
    toolField: "npmPackage",
    verifyCheck: "npm",
    requireGithub: false,
    windowsOnly: false,
    installArgv: (id) => ["npm", "install", "--global", id],
    uninstallArgv: (id) => ["npm", "uninstall", "--global", id],
  },
  brew: {
    toolField: "brewFormula",
    verifyCheck: "brew",
    requireGithub: true,
    windowsOnly: false,
    installArgv: (id) => ["brew", "install", id],
    uninstallArgv: (id) => ["brew", "uninstall", id],
  },
  cargo: {
    toolField: "cargoCrate",
    verifyCheck: "cargo",
    requireGithub: false,
    windowsOnly: false,
    installArgv: (id) => ["cargo", "install", id],
    uninstallArgv: (id) => ["cargo", "uninstall", id],
  },
  uv: {
    toolField: "pypiPackage",
    verifyCheck: "pypi",
    requireGithub: false,
    windowsOnly: false,
    installArgv: (id) => ["uv", "tool", "install", id],
    uninstallArgv: (id) => ["uv", "tool", "uninstall", id],
  },
  pipx: {
    toolField: "pypiPackage",
    verifyCheck: "pypi",
    requireGithub: false,
    windowsOnly: false,
    installArgv: (id) => ["pipx", "install", id],
    uninstallArgv: (id) => ["pipx", "uninstall", id],
  },
  scoop: {
    toolField: "scoopApp",
    verifyCheck: "scoop",
    requireGithub: true,
    windowsOnly: true,
    installArgv: (id) => ["scoop", "install", id],
    uninstallArgv: (id) => ["scoop", "uninstall", id],
  },
};

export function toolIdentifierForManager(tool: ToolRef, manager: InstallManager): string | undefined {
  return tool[INSTALL_MANAGERS[manager].toolField];
}

export function isInstallVerified(
  manager: InstallManager,
  checks: Record<string, "verified" | "rejected" | "unknown">,
): boolean {
  const spec = INSTALL_MANAGERS[manager];
  if (checks[spec.verifyCheck] !== "verified") return false;
  if (spec.requireGithub && checks.github !== "verified") return false;
  return true;
}

export function formatShellArgv(argv: readonly string[], shell: Shell, sanitize: (value: string) => string = (v) => v): string {
  return argv.map((arg) => sanitize(
    /^[A-Za-z0-9_./~:@%+=,-]+$/.test(arg)
      ? arg
      : `'${arg.replaceAll("'", shell === "powershell" ? "''" : "'\\''")}'`,
  )).join(" ");
}

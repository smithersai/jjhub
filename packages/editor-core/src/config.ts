/**
 * Configuration helpers for JJHub editor integrations.
 *
 * Reads JJHub config from standard locations and provides helpers to
 * extract daemon URL, auth token, and repo context from the config
 * or the local working directory.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

// ---- Config file types ----

export type JJHubConfig = {
  daemon?: {
    url?: string;
    port?: number;
  };
  auth?: {
    token?: string;
  };
  [key: string]: unknown;
};

export type RepoContext = {
  owner: string;
  repo: string;
};

// ---- Config file reading ----

/**
 * Standard config file paths, checked in order.
 */
function configFilePaths(): string[] {
  const home = homedir();
  return [
    join(home, ".config", "jjhub", "config.toml"),
    join(home, ".jjhub", "config.toml"),
  ];
}

/**
 * Read and parse the JJHub config file from standard locations.
 *
 * Supports a minimal TOML subset (flat key=value and [section] headers)
 * so we don't need a full TOML parser dependency.
 *
 * Returns null if no config file is found.
 */
export function readConfigFile(): JJHubConfig | null {
  for (const configPath of configFilePaths()) {
    if (existsSync(configPath)) {
      try {
        const raw = readFileSync(configPath, "utf-8");
        return parseMinimalToml(raw);
      } catch {
        // Config file exists but can't be read/parsed -- skip
        continue;
      }
    }
  }
  return null;
}

// A hash starts a comment only outside a quoted string.
function stripComment(line: string): string {
  let quote = "";
  for (let i = 0; i < line.length; i++) {
    const char = line[i]!;
    if (quote) {
      if (quote === '"' && char === "\\") i++;
      else if (char === quote) quote = "";
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === "#") {
      return line.slice(0, i);
    }
  }
  return line;
}

/**
 * Parse a minimal TOML file (flat key=value pairs and [section] headers).
 * This is intentionally simple -- we only need to read a handful of config
 * keys, not implement a full TOML spec.
 */
export function parseMinimalToml(input: string): JJHubConfig {
  const result: Record<string, Record<string, string | number>> = {};
  let currentSection = "__root__";
  result[currentSection] = {};

  for (const rawLine of input.split("\n")) {
    const line = stripComment(rawLine).trim();

    // Skip empty lines and comments
    if (!line || line.startsWith("#")) continue;

    // Section header
    const sectionMatch = line.match(/^\[([a-zA-Z0-9_.-]+)\]$/);
    if (sectionMatch) {
      currentSection = sectionMatch[1]!;
      if (!result[currentSection]) result[currentSection] = {};
      continue;
    }

    // Key = value
    const kvMatch = line.match(/^([a-zA-Z0-9_.-]+)\s*=\s*(.+)$/);
    if (kvMatch) {
      const key = kvMatch[1]!;
      let value = kvMatch[2]!.trim();

      // Strip surrounding quotes
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }

      if (currentSection === "daemon" && key === "port") {
        const port = Number(value);
        if (/^\d+$/.test(value) && port >= 1 && port <= 65535) {
          result[currentSection]![key] = port;
        }
      } else {
        result[currentSection]![key] = value;
      }
    }
  }

  // Restructure into nested object
  const config: JJHubConfig = {};
  for (const [section, entries] of Object.entries(result)) {
    if (section === "__root__") {
      Object.assign(config, entries);
    } else {
      (config as Record<string, unknown>)[section] = { ...entries };
    }
  }

  return config;
}

// ---- Token resolution ----

/**
 * Resolve the auth token from (in priority order):
 * 1. JJHUB_TOKEN environment variable
 * 2. Config file auth.token field
 * 3. null (unauthenticated)
 */
export function getToken(): string | null {
  const envToken = process.env["JJHUB_TOKEN"];
  if (envToken) return envToken;

  const config = readConfigFile();
  if (config?.auth?.token) return config.auth.token as string;

  return null;
}

// ---- Repo context detection ----

// Read the remote subsection and URL subset of Git config. A URL in a
// comment, a pushurl, or another section (e.g. submodule) is not a fetch URL.
function* remoteUrls(config: string): Generator<string> {
  let inRemote = false;
  for (const raw of config.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("[")) {
      inRemote = /^\[remote(?:\s+"(?:[^"\\]|\\.)+"|\.[\w.-]+)\s*\]\s*(?:[#;].*)?$/i.test(line);
    } else if (inRemote) {
      const entry = /^url\s*=\s*(?:"([^"]+)"|([^\s";#]+))\s*(?:[#;].*)?$/i.exec(line);
      if (entry) yield entry[1] ?? entry[2]!;
    }
  }
}

/**
 * Detect the current repository context from the working directory.
 *
 * Looks for a `.jj` directory and reads repo metadata to extract
 * the owner/repo pair from colocated or internal Git remote configuration.
 *
 * @param cwd - The working directory to inspect (defaults to process.cwd())
 * @returns RepoContext if detected, null otherwise
 */
export function detectRepoContext(cwd?: string): RepoContext | null {
  const dir = cwd ?? process.cwd();

  // Look for .jj/repo directory which indicates a jj repository
  const jjRepoDir = join(dir, ".jj", "repo");
  if (!existsSync(jjRepoDir)) return null;

  const store = join(jjRepoDir, "store");
  for (const path of [
    join(store, "config"),
    join(store, "git_config"),
    join(store, "git", "config"),
    join(dir, ".git", "config"),
  ]) {
    if (!existsSync(path)) continue;
    try {
      for (const url of remoteUrls(readFileSync(path, "utf-8"))) {
        const remote = url.match(
          /^(?:[\w+.-]+:\/\/)?(?:[^@/\s]+@)?jjhub\.tech(?::\d+)?[:/]([^/\s]+)\/([^/\s?#]+)\/?(?:[?#].*)?$/i,
        );
        if (remote) {
          return { owner: remote[1]!, repo: remote[2]!.replace(/\.git$/, "") };
        }
      }
    } catch {
      // Continue to the next available store layout.
    }
  }

  return null;
}

/**
 * Get the daemon URL from config or environment.
 * A URL takes precedence over a standalone daemon port.
 */
export function getDaemonUrlFromConfig(): string | null {
  const envUrl = process.env["JJHUB_DAEMON_URL"];
  if (envUrl) return envUrl;

  const config = readConfigFile();
  if (config?.daemon?.url) return config.daemon.url;
  if (config?.daemon?.port) return `http://127.0.0.1:${config.daemon.port}`;

  return null;
}

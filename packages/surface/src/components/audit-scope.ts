import type { DependencyScope } from "@npm-audit-visualizer/contract";

const SCOPE_NOUN: Record<DependencyScope, string> = {
  all: "dependencies",
  production: "production dependencies",
  development: "development dependencies",
};

/** The scope as a subject: what the audit looked at. */
export const scopeNoun = (scope: DependencyScope): string => SCOPE_NOUN[scope];

/**
 * The scope as a limit on a claim: what the audit looked at and nothing else.
 * Both forms come from one table, so the page cannot describe one audit two ways.
 */
export const scopeLimits = (scope: DependencyScope): string =>
  scope === "all" ? SCOPE_NOUN[scope] : `${SCOPE_NOUN[scope]} only`;

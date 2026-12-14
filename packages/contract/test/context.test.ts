import { describe, expect, it } from "vitest";
import {
  CONTEXT_SCHEMA_VERSION,
  type ContextDecodeResult,
  ContextSchema,
  DEPENDENCY_SCOPES,
  decodeContext,
} from "../src/context.js";

const digest = "sha256:" + "b".repeat(64);

const stated = {
  schemaVersion: CONTEXT_SCHEMA_VERSION,
  reportDigest: digest,
  producer: { name: "npm-audit-visualizer", version: "1.0.0" },
  createdAt: "2026-11-27T00:00:00Z",
  auditTime: "2026-11-27T00:05:00Z",
  dependencyScope: "production" as const,
  severityThreshold: "high" as const,
  npmVersion: "11.21.3",
  nodeVersion: "26.15.0",
  projectLabel: "checkout-service",
};

const reason = "the producer did not state it";

const unspecified = { unknown: reason };

/**
 * The version the decoder reported, or undefined when it reported something
 * else. Reading the value through one accessor keeps the narrowing in one place
 * instead of repeating it at every assertion.
 */
const versionFailure = (decoded: ContextDecodeResult): unknown =>
  decoded.success
    ? undefined
    : decoded.error.kind === "version"
      ? decoded.error.received
      : undefined;

const unknownableFields = [
  "createdAt",
  "auditTime",
  "dependencyScope",
  "severityThreshold",
  "npmVersion",
  "nodeVersion",
  "projectLabel",
] as const;

describe("context", () => {
  it("accepts a context whose every statement is stated", () => {
    expect(ContextSchema.safeParse(stated).success).toBe(true);
  });

  it("keeps an unknown unknown, beside the reason it is unknown", () => {
    const context = Object.fromEntries(
      unknownableFields.map((field) => [field, unspecified]),
    );
    const parsed = ContextSchema.parse({ ...stated, ...context });

    for (const field of unknownableFields) {
      expect(parsed[field]).toEqual(unspecified);
    }
  });

  it("refuses a field that is absent, rather than reading silence as a fact", () => {
    for (const field of unknownableFields) {
      const { [field]: _omitted, ...without } = stated;

      expect(ContextSchema.safeParse(without).success).toBe(false);
    }
  });

  it("refuses a null where an unknown belongs", () => {
    for (const field of unknownableFields) {
      expect(
        ContextSchema.safeParse({ ...stated, [field]: null }).success,
      ).toBe(false);
    }
  });

  it("requires a reason beside each unknown", () => {
    for (const field of unknownableFields) {
      expect(
        ContextSchema.safeParse({ ...stated, [field]: { unknown: "" } })
          .success,
      ).toBe(false);
      expect(
        ContextSchema.safeParse({ ...stated, [field]: { unknown: 4 } }).success,
      ).toBe(false);
    }
  });

  it("refuses a dependency scope outside the three an audit can be run over", () => {
    expect(DEPENDENCY_SCOPES).toEqual(["all", "production", "development"]);

    for (const candidate of ["prod", "all,production", "dev", ""]) {
      expect(
        ContextSchema.safeParse({ ...stated, dependencyScope: candidate })
          .success,
      ).toBe(false);
    }
  });

  it("refuses a severity threshold that is not one of npm's five levels", () => {
    for (const candidate of ["none", "medium", "", 3]) {
      expect(
        ContextSchema.safeParse({ ...stated, severityThreshold: candidate })
          .success,
      ).toBe(false);
    }
  });

  it("refuses a project label that is a path", () => {
    for (const candidate of [
      "/home/user/checkout",
      "C:\\checkout",
      "..",
      "a".repeat(121),
    ]) {
      expect(
        ContextSchema.safeParse({ ...stated, projectLabel: candidate }).success,
      ).toBe(false);
    }
  });
});

describe("decoding a context", () => {
  it("decides the version before it decides the shape", () => {
    for (const received of [2, "1", null, undefined]) {
      const decoded = decodeContext({ ...stated, schemaVersion: received });

      expect(decoded.success).toBe(false);
      expect(versionFailure(decoded)).toEqual(received);
    }
  });

  it("treats a missing version as a mismatch, not as the first version", () => {
    const { schemaVersion: _omitted, ...without } = stated;
    const decoded = decodeContext(without);

    expect(versionFailure(decoded)).toBe(undefined);
    expect(decoded.success ? undefined : decoded.error.kind).toBe("version");
  });

  it("returns the context when the version and the shape both hold", () => {
    const decoded = decodeContext(stated);

    expect(decoded.success).toBe(true);
    expect(decoded.success && decoded.context.reportDigest).toBe(digest);
  });

  it("names the fields it could not read, and at most three of them", () => {
    const decoded = decodeContext({
      ...stated,
      reportDigest: "not-a-digest",
      createdAt: "yesterday",
      dependencyScope: "prod",
      npmVersion: "",
    });

    expect(decoded.success).toBe(false);

    const paths = decoded.success
      ? []
      : decoded.error.kind === "shape"
        ? decoded.error.paths
        : [];

    expect(paths.length).toBeGreaterThan(0);
    expect(paths.length).toBeLessThanOrEqual(3);
    expect(paths).toContain("reportDigest");
  });

  it("refuses a root that is not an object", () => {
    for (const candidate of [null, [], "context", 4]) {
      const decoded = decodeContext(candidate);

      expect(decoded.success).toBe(false);
      expect(decoded.success ? undefined : decoded.error.kind).toBe("shape");
    }
  });
});

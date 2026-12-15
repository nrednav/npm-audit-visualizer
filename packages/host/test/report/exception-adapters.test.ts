import { describe, expect, it } from "vitest";
import {
  adapterFormatOf,
  parseAuditCiArtifact,
  parseExpiry,
  parseNsprcArtifact,
} from "../../src/report/exception-adapters.js";
import { unknown } from "../exception-fixtures.js";

const artifactOf = (result: ReturnType<typeof parseAuditCiArtifact>) => {
  if (!result.ok) {
    throw new Error(
      `unexpected adapter failure: ${JSON.stringify(result.failure)}`,
    );
  }

  return result.artifact;
};

describe("adapter selection", () => {
  it("selects only by the explicit file name", () => {
    expect(adapterFormatOf("/tmp/.nsprc")).toBe("nsprc");
    expect(adapterFormatOf("team.nsprc")).toBe("nsprc");
    expect(adapterFormatOf("/tmp/audit-ci.json")).toBe("audit-ci");
    expect(adapterFormatOf("/tmp/audit-ci.jsonc")).toBe("audit-ci");
    expect(adapterFormatOf("/tmp/.audit-ci.json")).toBe("audit-ci");
    expect(adapterFormatOf("/tmp/.audit-ci.jsonc")).toBe("audit-ci");
    expect(adapterFormatOf("/tmp/exceptions.json")).toBeNull();
    expect(adapterFormatOf("/tmp/audit-resolve.json")).toBeNull();
  });
});

describe("audit-ci adapter", () => {
  const expiry = Date.UTC(2026, 3, 1);
  const source = `{
    // An allowlist with comments and a trailing comma.
    "allowlist": [
      "GHSA-vh95-rmgr-6w4m",
      "GHSA-c2qf-rxjj-qqgw|foo>bar",
      "semver",
      {
        "GHSA-hrpp-h998-j3pp": {
          "active": false,
          "notes": "Deferred until the proxy upgrade.",
          "expiry": ${expiry},
        },
      },
    ],
  }`;

  it("parses JSONC comments and preserves advisory, path, and module entries", () => {
    const artifact = artifactOf(parseAuditCiArtifact(source, "audit-ci.jsonc"));
    const records = artifact.data.records;

    expect(artifact.kind).toBe("exception-register");
    expect(artifact.subject).toEqual({
      kind: "project",
      label: unknown("the exception source states no project label"),
    });
    expect(artifact.data.history).toEqual(
      unknown("the adapter reads only the current file"),
    );
    expect(records).toHaveLength(4);

    expect(records[0]?.advisoryIds).toEqual(["GHSA-vh95-rmgr-6w4m"]);
    expect(records[0]?.package.name).toEqual(
      unknown("the allowlist entry names an advisory without a package"),
    );
    expect(records[0]?.justification).toEqual(
      unknown("the source record states no justification"),
    );

    expect(records[1]?.advisoryIds).toEqual(["GHSA-c2qf-rxjj-qqgw"]);
    expect(records[1]?.package.name).toBe("bar");
    expect(records[1]?.package.paths).toEqual(["foo>bar"]);

    expect(records[2]?.advisoryIds).toEqual([]);
    expect(records[2]?.package.name).toBe("semver");

    expect(records[3]?.active).toBe(false);
    expect(records[3]?.justification).toEqual({
      origin: "asserted",
      value: "Deferred until the proxy upgrade.",
    });
    expect(records[3]?.expiresAt).toBe(new Date(expiry).toISOString());
  });

  it("keeps an object-entry expiry as unknown when its text has no zone", () => {
    const artifact = artifactOf(
      parseAuditCiArtifact(
        JSON.stringify({
          allowlist: [
            {
              "GHSA-vh95-rmgr-6w4m": {
                notes: "Accepted for now.",
                expiry: "20 November 2026 11:00",
              },
            },
          ],
        }),
        "audit-ci.json",
      ),
    );

    expect(artifact.data.records[0]?.expiresAt).toEqual(
      unknown("the source expiry is not an unambiguous instant"),
    );
  });

  it("requires an allowlist array and rejects malformed entries", () => {
    const missing = parseAuditCiArtifact("{}", "audit-ci.json");
    expect(missing).toEqual({
      ok: false,
      failure: {
        kind: "not-an-exception-register",
        paths: ["allowlist"],
      },
    });

    const notArray = parseAuditCiArtifact(
      JSON.stringify({ allowlist: "GHSA-vh95-rmgr-6w4m" }),
      "audit-ci.json",
    );
    expect(notArray.ok).toBe(false);

    const badActive = parseAuditCiArtifact(
      JSON.stringify({
        allowlist: [{ "GHSA-vh95-rmgr-6w4m": { active: "yes" } }],
      }),
      "audit-ci.json",
    );
    expect(badActive).toEqual({
      ok: false,
      failure: {
        kind: "not-an-exception-register",
        paths: ["allowlist.0.active"],
      },
    });

    const badNotes = parseAuditCiArtifact(
      JSON.stringify({
        allowlist: [{ "GHSA-vh95-rmgr-6w4m": { notes: 3 } }],
      }),
      "audit-ci.json",
    );
    expect(badNotes).toEqual({
      ok: false,
      failure: {
        kind: "not-an-exception-register",
        paths: ["allowlist.0.notes"],
      },
    });

    const badPath = parseAuditCiArtifact(
      JSON.stringify({ allowlist: ["GHSA-vh95-rmgr-6w4m|"] }),
      "audit-ci.json",
    );
    expect(badPath.ok).toBe(false);
  });

  it("names a JSONC syntax error as not-json", () => {
    const result = parseAuditCiArtifact("{ allowlist: []", "audit-ci.jsonc");

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure.kind).toBe("not-json");
    }
  });

  it("rejects more than the contract's record limit", () => {
    const allowlist = Array.from(
      { length: 2001 },
      (_, index) => `GHSA-${String(index).padStart(4, "0")}-aaaa-bbbb`,
    );
    const result = parseAuditCiArtifact(
      JSON.stringify({ allowlist }),
      "audit-ci.json",
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure.kind).toBe("not-an-exception-register");
    }
  });
});

describe(".nsprc adapter", () => {
  const yaml = [
    "# Comment lines and YAML forms are supported.",
    'GHSA-c2qf-rxjj-qqgw: "Defer until the build tool is upgraded."',
    "GHSA-hrpp-h998-j3pp:",
    "  active: true",
    "  notes: >-",
    "    Accepted during the migration.",
    "  expiry: 2026-04-01",
    "minimist@^1.2.5:",
    "  active: false",
    '  notes: "Old range."',
    "CWE-471:",
    '  notes: "Weakness class not matched by identity."',
  ].join("\n");

  it("parses YAML, string and object values, module ranges, and unsupported identities", () => {
    const artifact = artifactOf(parseNsprcArtifact(yaml, ".nsprc"));
    const records = artifact.data.records;

    expect(records).toHaveLength(4);

    expect(records[0]?.advisoryIds).toEqual(["GHSA-c2qf-rxjj-qqgw"]);
    expect(records[0]?.justification).toEqual({
      origin: "asserted",
      value: "Defer until the build tool is upgraded.",
    });

    expect(records[1]?.advisoryIds).toEqual(["GHSA-hrpp-h998-j3pp"]);
    expect(records[1]?.justification).toEqual({
      origin: "asserted",
      value: "Accepted during the migration.",
    });
    expect(records[1]?.expiresAt).toBe("2026-04-01T00:00:00.000Z");

    expect(records[2]?.advisoryIds).toEqual([]);
    expect(records[2]?.package.name).toBe("minimist");
    expect(records[2]?.package.range).toBe("^1.2.5");
    expect(records[2]?.active).toBe(false);

    expect(records[3]?.advisoryIds).toEqual(["CWE-471"]);
    expect(records[3]?.package.name).toEqual(
      unknown(
        "the source uses an identity form this visualizer does not match",
      ),
    );
  });

  it("accepts JSON as a YAML subset", () => {
    const artifact = artifactOf(
      parseNsprcArtifact(
        JSON.stringify({ "GHSA-c2qf-rxjj-qqgw": "Accepted for now." }),
        ".nsprc",
      ),
    );

    expect(artifact.data.records[0]?.advisoryIds).toEqual([
      "GHSA-c2qf-rxjj-qqgw",
    ]);
  });

  it("maps nsprc epoch seconds and milliseconds and keeps text without a zone unknown", () => {
    const seconds = artifactOf(
      parseNsprcArtifact(
        JSON.stringify({
          "GHSA-c2qf-rxjj-qqgw": { expiry: 1775001600 },
        }),
        ".nsprc",
      ),
    );
    expect(seconds.data.records[0]?.expiresAt).toBe("2026-04-01T00:00:00.000Z");

    const milliseconds = artifactOf(
      parseNsprcArtifact(
        JSON.stringify({
          "GHSA-c2qf-rxjj-qqgw": { expiry: 1775001600000 },
        }),
        ".nsprc",
      ),
    );
    expect(milliseconds.data.records[0]?.expiresAt).toBe(
      "2026-04-01T00:00:00.000Z",
    );

    const human = artifactOf(
      parseNsprcArtifact(
        JSON.stringify({
          "GHSA-c2qf-rxjj-qqgw": { expiry: "20 November 2022 11:00" },
        }),
        ".nsprc",
      ),
    );
    expect(human.data.records[0]?.expiresAt).toEqual(
      unknown("the source expiry is not an unambiguous instant"),
    );
  });

  it("fails a duplicate YAML key, a scalar document, and a non-string note", () => {
    const duplicate = parseNsprcArtifact("a: b\na: c", ".nsprc");
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) {
      expect(duplicate.failure.kind).toBe("not-json");
    }

    const scalar = parseNsprcArtifact("- one\n- two", ".nsprc");
    expect(scalar).toEqual({
      ok: false,
      failure: {
        kind: "not-an-exception-register",
        paths: ["(root)"],
      },
    });

    const badNotes = parseNsprcArtifact(
      "GHSA-c2qf-rxjj-qqgw:\n  notes: 3",
      ".nsprc",
    );
    expect(badNotes).toEqual({
      ok: false,
      failure: {
        kind: "not-an-exception-register",
        paths: ["entry.0.notes"],
      },
    });
  });
});

describe("shared expiry parsing", () => {
  it("preserves an offset datetime and interprets a date-only value at UTC midnight", () => {
    expect(parseExpiry("2026-04-01T12:30:00+02:00", "audit-ci")).toBe(
      "2026-04-01T12:30:00+02:00",
    );
    expect(parseExpiry("2026-04-01", "audit-ci")).toBe(
      "2026-04-01T00:00:00.000Z",
    );
  });

  it("rejects an impossible date and an invalid instant", () => {
    expect(parseExpiry("2026-02-30", "nsprc")).toEqual(
      unknown("the source expiry is not a valid date"),
    );
    expect(parseExpiry(0, "nsprc")).toEqual(
      unknown("the source expiry is not a valid instant"),
    );
    expect(parseExpiry(true, "audit-ci")).toEqual(
      unknown("the source expiry is not an unambiguous instant"),
    );
  });
});

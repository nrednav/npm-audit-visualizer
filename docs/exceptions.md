# Writing an exception register

An audit report says which vulnerabilities npm found. It does not say which of them a team has decided to accept, for how long, or why. An exception register carries those decisions beside the report as visible debt.

An exception is a person's documented decision to accept a finding for a stated period and reason. It is not a resolution, a fix, or proof that the risk is acceptable. The page shows an exception without changing the finding's severity, remediation, lifecycle state, or counts.

This tool does not approve, extend, renew, or delete exceptions, and it makes no outbound connection of its own. Writing and renewing records is the producer's work.

## How an artifact enters

The only entrance is an explicit path:

```shell
npm-audit-visualizer --file audit.json --exceptions exceptions.json
```

The tool never discovers `.nsprc` or `audit-ci.json` by name, and it never reads one beside a report unless you name it. A filename selects the reader:

| File name                                                              | Reader                                  |
| ---------------------------------------------------------------------- | --------------------------------------- |
| `.nsprc`                                                               | `.nsprc` adapter (YAML or JSON mapping) |
| `audit-ci.json`, `audit-ci.jsonc`, `.audit-ci.json`, `.audit-ci.jsonc` | `audit-ci` allowlist adapter            |
| any other name                                                         | canonical exception register JSON       |

`audit-resolve.json` is deliberately not supported in this release. If you name one, it is read as canonical JSON and refused unless it happens to match that shape. Support for it is a separate decision.

## The canonical artifact

One JSON object, at any path you choose, passed with `--exceptions`:

```json
{
  "schemaVersion": 1,
  "kind": "exception-register",
  "producer": { "name": "risk-register", "version": "1.0.0" },
  "createdAt": "2026-12-01T00:00:00Z",
  "subject": {
    "kind": "report",
    "digest": "sha256:4c1d...e7"
  },
  "data": {
    "policy": {
      "expiryDays": 90,
      "reviewIntervalDays": 30
    },
    "records": [
      {
        "id": "EX-001",
        "advisoryIds": ["GHSA-vh95-rmgr-6w4m"],
        "package": {
          "name": "minimist",
          "range": "<=0.2.3 || 1.0.0 - 1.2.5",
          "paths": ["node_modules/minimist"]
        },
        "createdAt": "2026-12-01T00:00:00Z",
        "expiresAt": {
          "unknown": "the register states no expiry date"
        },
        "owner": { "origin": "asserted", "value": "Security lead" },
        "justification": {
          "origin": "asserted",
          "value": "Accepted until the loader is replaced."
        },
        "compensatingControls": [
          {
            "origin": "asserted",
            "value": "The vulnerable path is behind an authenticated route."
          }
        ],
        "executionContext": {
          "origin": "asserted",
          "value": "Production runtime"
        },
        "reachability": {
          "state": "unreachable",
          "evidence": "The vulnerable code path is not callable.",
          "origin": "asserted"
        },
        "reviewDate": "2027-03-01T00:00:00Z",
        "source": {
          "artifact": "risk-register.json",
          "createdAt": "2026-12-01T00:00:00Z"
        },
        "active": true
      }
    ],
    "history": {
      "unknown": "the register supplied no prior entries"
    }
  }
}
```

Every field is required. None has a default. A value the producer does not know is written as a reason, not as `null` or an empty string:

```json
"range": { "unknown": "the register states no version range" }
```

An absent field, a `null`, and an empty reason all fail to decode. A vocabulary that cannot state a fact must say so, because silence would be read as a claim.

## The fields

| Field                         | Meaning                                                                                                   |
| ----------------------------- | --------------------------------------------------------------------------------------------------------- |
| `schemaVersion`               | `1`. A later version is refused whole, never read in part                                                 |
| `kind`                        | Literal `exception-register`                                                                              |
| `producer`                    | The tool that wrote the artifact: `name` and `version`                                                    |
| `createdAt`                   | When the artifact was written, not when an exception starts                                               |
| `subject`                     | `{ kind: "report", digest }` or `{ kind: "project", label }`                                              |
| `data.policy`                 | Producer policy: `expiryDays` and `reviewIntervalDays`, each a positive integer up to 3,650 or an unknown |
| `data.records`                | The exception records                                                                                     |
| `data.history`                | Prior entries, or an unknown with a reason                                                                |
| record `id`                   | Producer identifier, up to 120 characters. It need not be unique, because duplicates are shown            |
| record `advisoryIds`          | Advisory identifiers normalized for matching. At most 20                                                  |
| record `package`              | `{ name, range, paths }`, each stated or unknown. Paths are kept for the reader and are not a match key   |
| record `createdAt`            | When the exception was created, or an unknown                                                             |
| record `expiresAt`            | The record's own expiry instant, or an unknown                                                            |
| record `owner`                | `{ origin: "asserted", value }`, or an unknown                                                            |
| record `justification`        | `{ origin: "asserted", value }`, or an unknown                                                            |
| record `compensatingControls` | An array of asserted texts, an empty array, or an unknown                                                 |
| record `executionContext`     | An asserted text, or an unknown                                                                           |
| record `reachability`         | `{ state, evidence, origin }`, where state is `reachable`, `unreachable`, or `unknown`                    |
| record `reviewDate`           | The record's own review instant, or an unknown                                                            |
| record `source`               | `{ artifact, createdAt }`. The artifact label is a safe name, never a path                                |
| record `active`               | `true` or `false`. `false` stays visible as a disabled record                                             |
| history entry                 | `{ exceptionId, recordedAt, expiresAt }`, where `expiresAt` may be an unknown                             |

A record must name an advisory identifier or a package. A record that names neither fails to decode because it could apply to nothing in particular.

### Human judgments are asserted

`owner`, `justification`, `compensatingControls`, and `executionContext` use the `asserted` origin and cannot claim to have been `reported`, `observed`, or `derived`. The page shows them as assertions, never as proof.

`reachability` is a claim with its own origin. It may be `asserted`, or carry another evidence origin when the producer has such evidence. The page prints the state, the evidence text, and the origin together.

### Subject scope

`subject.kind: "report"` binds the register to the exact bytes of one audit report. The `digest` must match the report this run read or produced. A mismatch becomes an unavailable state naming both digests. The digest is SHA-256 of the report file's bytes, lowercase hexadecimal, with the `sha256:` prefix.

`subject.kind: "project"` explicitly covers a project rather than one report. Its `label` may be a safe name or an unknown with a reason. The page says the register is scoped to the project, not to this report alone.

## Matching

The matcher is conservative in one direction: a record is **matched** only when exactly one finding satisfies advisory identity, package name, and any stated range context, and no other finding is ambiguous for it.

### Advisory identity

Advisory identifiers are normalized before comparison:

- A GHSA or CVE identifier matches case-insensitively, wherever it appears in the identifier.
- A numeric source id matches the number as text.
- A URL is compared as a URL token, and identifiers carried in it are also read.
- Any other value becomes an `id:` token and matches no finding advisory unless the finding carries the same value.

CWE identifiers, advisory titles, CVSS scores, and dates are never identity keys. A CWE or dependency-tree expression in an adapter stays visible as an unmatched record rather than broadening a match.

### Package and range context

- When a record names a package, the finding's package name must be the same.
- A package-wide record has no advisory identifiers and names a package. It can match findings for that package, subject to range context.
- When the record's package range is unknown, no range constraint is applied.
- When the record's package range is stated, it is compared with the finding's vulnerable range, with prerelease versions included:
  - The record range covers the finding range: certain for that finding.
  - The ranges overlap without one covering the other: ambiguous, reason `range-overlap`.
  - The record range cannot be compared: ambiguous, reason `range-unknown`.
  - The ranges are disjoint: the record does not apply to that finding.

If more than one finding is certain, the record is ambiguous with reason `multiple-findings`. If any candidate is ambiguous, the record is ambiguous and lists every candidate. A record with no candidate is **unmatched** and stays visible in report provenance.

The comparison budget is 20,000 range comparisons per read, with repeated pairs memoized. If matching would exceed the budget, the whole artifact becomes unavailable with `comparison-limit` and no partial alignment is used.

## Review states

Each record receives exactly one state at the injected evaluation instant:

| State        | Meaning                                                                              |
| ------------ | ------------------------------------------------------------------------------------ |
| `active`     | Matched, active in the source, before both expiry and review dates                   |
| `expired`    | Matched and active, at or after the effective expiry instant                         |
| `review-due` | Matched and active, at or after the effective review instant and before expiry       |
| `no-expiry`  | Matched and active, no effective expiry, and review is not due                       |
| `disabled`   | The source marks the record `active: false`. It is still shown and is never in force |
| `unmatched`  | No finding matches the record                                                        |
| `ambiguous`  | More than one finding might match, or a range relation is not certain                |

Boundaries are exact. At the expiry instant the record is `expired`, and one millisecond earlier it is still active. At the review instant the record is `review-due`, and one millisecond earlier it is still active. Expiry takes precedence when both instants have passed.

Precedence for a single record is: unmatched, ambiguous, disabled, expired, review-due, no-expiry, active.

No state means **fixed**. Acceptance is an asserted decision about a reported finding, not evidence that the finding was resolved.

### Effective dates and policy

An effective expiry or review date comes from one of three places:

1. A date the record states, with basis `record`.
2. The record's stated creation time plus a producer policy interval, with basis `policy`.
3. Otherwise an unknown with the reason, with basis `unknown`.

A policy interval applies only when the artifact states it and the record states a creation time. There is no default 90-day expiry, no default review interval, and no date is derived from the current clock. The evaluation instant is supplied by the host and recorded in the payload as `evaluatedAt`.

### Duplicates and renewals

A duplicate is a snapshot fact. A record is marked duplicate when another record in the same artifact shares its record `id`, or shares its normalized advisory-plus-package identity: the sorted normalized advisory tokens plus the stated package name, or the stated package name alone for a package-wide record. Every record in the group is marked.

A renewal is a historical fact. `renewed` is true only when `data.history` is an array and contains an entry whose `exceptionId` is the record's `id`. A current file with no history is never renewed. `history` unknown is different from an empty history and both produce no renewal claim.

## Adapters

Adapters exist so a current file can be read without becoming a second source of truth. They map into the canonical model and record the basename in each record's source.

### `audit-ci`

The `allowlist` array is read as JSONC, so comments and trailing commas are supported. Each entry is one of:

- A string with an advisory identifier, for example `GHSA-vh95-rmgr-6w4m`. Package and range are unknown.
- A path form `GHSA-...|parent>child`. The last path segment becomes the package name, and the whole path is kept in `paths`.
- A module form `name` or `name@range`. The record is package-wide, with the stated range when present.
- An object mapping one identifier or module form to `{ active, notes, expiry }`. `notes` becomes the asserted justification. `active` defaults to `true` when omitted. `expiry` accepts an ISO datetime with an offset, an ISO date-only value at 00:00:00Z, or epoch milliseconds.

### `.nsprc`

The file is read as YAML, with JSON accepted as a subset. Duplicate YAML keys are refused. Each top-level key is an entry and its value is either a string or an object:

- A string value is the asserted justification.
- An object value may state `notes` as the justification, `active` (default `true`), and `expiry`.
- A key may be an advisory identifier, `name@range`, or a path form `GHSA-...|parent>child`.
- A CWE identifier or dependency-tree expression is preserved as an unmatched advisory-shaped record so it cannot broaden a match.

Expiry in `.nsprc` accepts an ISO datetime with an offset, an ISO date-only value at 00:00:00Z, or a numeric epoch value. Numbers below 100 billion are treated as epoch seconds and larger numbers as epoch milliseconds. Human-readable text without a timezone, an impossible date, or a non-positive number becomes unknown with a reason.

### What adapters leave unknown

Adapters state only what the source format can express. Unless the source supplies it, adapter records carry unknown values with reasons for creation time, owner, compensating controls, execution context, and reachability. Adapter artifacts carry unknown policy and unknown history, a project scope with an unknown project label, and the file's safe basename as the record source.

## Limits

| Limit                                              | Value            |
| -------------------------------------------------- | ---------------- |
| Artifact size                                      | 1,048,576 bytes  |
| Records per artifact                               | 2,000            |
| History entries per artifact                       | 2,000            |
| Advisory identifiers per record                    | 20               |
| Paths per record                                   | 200              |
| Compensating controls per record                   | 20               |
| Long text (owner, justification, control, context) | 2,000 characters |
| Reachability evidence                              | 400 characters   |
| Record id                                          | 120 characters   |
| Package name                                       | 214 characters   |
| Path                                               | 400 characters   |
| Range comparisons per read                         | 20,000           |

A file over the size limit is refused as unreadable. A list over its limit fails to decode. If matching would need more than 20,000 comparisons, the artifact is unavailable with `comparison-limit` and no partial alignment is used.

## What is refused, and what degrades

An exception register is optional. A supplied file that cannot be used never stops the audit from rendering: the page names exception evidence as unavailable, the severity counts and briefing stay, and the run still exits successfully.

| Your file                                           | What the page says                               |
| --------------------------------------------------- | ------------------------------------------------ |
| No file at that path                                | Unavailable, naming the safe file name           |
| Directory, permission error, or over the size limit | Unavailable, with the reason                     |
| Not JSON, or an adapter file that cannot be parsed  | Unavailable, with the parse reason               |
| Absent or unsupported `schemaVersion`               | Unavailable, naming found and supported versions |
| A field absent, null, or of the wrong shape         | Unavailable, listing up to three failing paths   |
| A report subject whose digest is not this report's  | Unavailable, naming both digests                 |
| Too many range comparisons                          | Unavailable, naming the comparison limit         |

The failure kinds are `missing`, `unreadable`, `not-json`, `not-an-exception-register`, `unsupported-version`, `unrecognized-format`, `digest-mismatch`, and `comparison-limit`.

The payload carries only the file's basename, never its directory. A stderr warning is printed once for the operator. The primary report and any context keep their own refusal rules, and an exception failure never weakens them.

## What the page does with it

- Each matched finding shows an exception state beside its reported change and lifecycle state: Exception accepted, Exception accepted with no expiry, Exception expired, Exception review due, or Exception disabled. Multiple matched records are counted by state rather than flattened. These are words in ink or muted ink, never a severity colour, and never a claim that the finding is fixed.
- Opening a row shows an Exception section with every matched record: id, review state, advisory and package context, justification, owner, compensating controls, execution context, reachability state with evidence and origin, expiry and review dates with their basis, record creation time, source artifact, active flag, and duplicate or renewed flags. Human text is shown whole and never truncated.
- Report provenance contains a compact exception register panel. Its header names the register and the record count. A three-column metadata field states the scope, evaluation instant, and producer policy; the instant is shown in readable UTC, with the full ISO value retained on hover and in the element's datetime attribute. Side-by-side Findings and Records panels use tabular numerals for reported, reported change, in-force, expired, review due, and unresolved findings, and for routine record states (total, active, no expiry, disabled, renewed) plus an Attention group (expired, review due, unmatched, ambiguous, duplicate). Nonzero attention states use darker ink and semibold weight, zero counts recede to muted ink, and no semantic amber or red hue is used. A quiet caption under Findings states when no previous report was supplied, so no finding is counted as no longer reported. A contained Unattached records list names every unmatched or ambiguous record with a neutral state badge, identity, reason, and justification.
- There is no exception filter axis. Exception evidence adds facts to existing rows and provenance, so the filter controls and the reported finding count stay unchanged.
- With no `--exceptions`, the page makes no exception claim at all. With an unavailable artifact, rows carry no exception fact and provenance names the failure once.

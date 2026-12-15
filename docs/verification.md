# Writing a verification artifact

A verification artifact records what was observed after a remediation attempt.
The visualizer reads it beside the audit report, never instead of the report. It
also reads an optional previous audit report so it can classify new, persistent,
and no-longer-reported findings.

The tool never runs an upgrade, never runs tests, and never changes a project.
It reads the artifacts you supply. A verification artifact is evidence about the
attempt, not proof that the project is safe.

## Command line

Supply each artifact explicitly. No file is discovered by name.

```
npm-audit-visualizer --file report.json --verification verification.json --previous previous-report.json
```

A missing, unreadable, malformed, or mismatched verification artifact is named
on the page and printed as a warning. The audit still renders and the run still
exits `0`. The same holds for a missing or invalid previous report.

## Canonical artifact

The artifact is JSON with this envelope:

```json
{
  "schemaVersion": 1,
  "kind": "verification-evidence",
  "producer": { "name": "remediation-verifier", "version": "1.0.0" },
  "createdAt": "2026-12-15T01:10:00Z",
  "subject": { "kind": "report", "digest": "sha256:..." },
  "data": {
    "checks": {
      "resolvedTree": {
        "state": "expected-version-only",
        "evidence": "...",
        "source": "...",
        "observedAt": "..."
      },
      "auditStatus": {
        "state": "no-longer-reported",
        "evidence": "...",
        "source": "...",
        "observedAt": "..."
      },
      "tests": {
        "state": "pass",
        "evidence": "...",
        "source": "...",
        "observedAt": "..."
      },
      "diffScope": {
        "state": "targeted",
        "evidence": "...",
        "source": "...",
        "observedAt": "..."
      },
      "operatorAttribution": {
        "state": "supplied",
        "evidence": {
          "origin": "asserted",
          "value": "The change was limited to the patched package."
        },
        "source": "release operator",
        "observedAt": "2026-12-15T01:05:00Z"
      }
    }
  }
}
```

The required envelope fields are `schemaVersion`, `kind`, `producer`,
`createdAt`, `subject`, and `data`. `createdAt` may be an unknown with a
reason. `producer.version` may be an unknown with a reason.

### Subject binding

A subject binds the artifact to what it observed:

- `{ "kind": "report", "digest": "sha256:..." }` binds to the exact bytes of
  the current audit report. The digest must match.
- `{ "kind": "comparison", "reportDigest": "sha256:...", "previousReportDigest": "sha256:..." }`
  binds to both the current and the previous report. Both must match. If no
  previous report was supplied or read, a comparison-scoped artifact cannot bind.

A mismatch produces `unavailable` with kind `digest-mismatch`. The artifact is
never attached to a report it does not describe.

### Checks

Each check has a `state`, `evidence`, `source`, and `observedAt`. The check
vocabularies are:

| Check                 | State values                                                                   |
| --------------------- | ------------------------------------------------------------------------------ |
| `resolvedTree`        | `expected-version-only`, `mixed-versions`, `removed`, `rolled-back`, `unknown` |
| `auditStatus`         | `still-reported`, `no-longer-reported`, `unknown`                              |
| `tests`               | `pass`, `fail`, `not-run`, `unknown`                                           |
| `diffScope`           | `targeted`, `unrelated-changes`, `unknown`                                     |
| `operatorAttribution` | `supplied`, `absent`, `unknown`                                                |

`rolled-back` means the resolved tree was observed back at its pre-remediation
version after a rollback. `removed` means the package is no longer in the
resolved tree. `expected-version-only` means only the expected version was
resolved. `mixed-versions` means more than one version was resolved.

For the four observation checks, `evidence`, `source`, and `observedAt` are
stated strings and instants, or an unknown with a reason. For
`operatorAttribution`, `evidence` is asserted text:
`{ "origin": "asserted", "value": "..." }`. `source` names the author and
`observedAt` is the asserted time. An `absent` attribution is an explicit
statement that no attribution was supplied; its evidence, source, and time may be
unknown.

A check may be omitted. An omitted check, an `unknown` state, or a missing
supporting observation makes the artifact partial. A partial artifact is kept as
`available`, and its affected outcomes are `VERIFICATION_INCOMPLETE`. A partial
artifact is not a failure and not a safe state.

Limits: the artifact is at most 1,048,576 bytes. Evidence text is at most 2,000
characters. Source text is at most 400 characters. `detail` is at most 400
characters.

## Outcome labels

The visualizer derives one outcome per finding only when verification or
comparison evidence exists. The labels are:

| Label                     | Meaning                                                                                                             |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `NO_LONGER_REPORTED`      | The finding is absent from the current report. This is an absence, not a fix.                                       |
| `STILL_REPORTED`          | The finding appears in both reports, or the current report lists it and the audit-status check says still reported. |
| `EXCEPTION_DOCUMENTED`    | An in-force exception record matches the finding. The finding remains reported.                                     |
| `ROLLED_BACK`             | The resolved-tree check states a rollback and the finding is still in the current report and was not new.           |
| `VERIFICATION_INCOMPLETE` | The verification artifact is partial.                                                                               |

Precedence is:

1. `VERIFICATION_INCOMPLETE` when a supplied artifact is partial.
2. `ROLLED_BACK` when the resolved-tree check states `rolled-back` for a
   current finding that was not new.
3. `EXCEPTION_DOCUMENTED` when an in-force exception matches a current finding.
4. `NO_LONGER_REPORTED` or `STILL_REPORTED` from the comparison.
5. Without a comparison, `STILL_REPORTED` only when the audit-status check says
   `still-reported`.

A new finding receives no outcome label. An unavailable artifact produces no
outcome derived from it; the page names the failure. A passing test suite never
produces a safe or fixed claim.

## Before-and-after comparison

The previous report is read with the same audit report rules as the current
report. It is compared by the report's own finding key, and advisory identity
tokens are recorded beside each key. A finding present in both reports is
persistent. A finding only in the current report is new. A finding only in the
previous report is no longer reported.

The comparison keeps these cases visible without merging them:

- **Renamed package.** The old key is no longer reported and the new key is new.
  Both entries carry the flag `advisory-identity-appears-elsewhere` and name each
  other in `relatedKeys`.
- **Rescoped range.** A persistent finding whose range changed carries
  `range-changed`.
- **Changed advisory identity.** A persistent finding whose advisory identity
  set changed carries `advisory-identity-changed`.
- **Multi-advisory finding.** Every advisory identifier stays on the entry. The
  finding is not split into several findings.
- **Repeated advisory.** Findings that carry the same advisory identity under
  different keys name each other in `relatedKeys`. They are not merged.

Every comparison carries these limits:

- The audit reports do not state that both audits used the same severity threshold
  and dependency scope. A missing finding can reflect a changed threshold or
  scope, not remediation.
- Findings are matched by report key and normalized advisory identifiers. A
  renamed package can appear as a new finding and a no-longer-reported finding.
- No finding in the comparison is called fixed. No longer reported is an absence
  from the later report only.

## Failure kinds

A verification artifact can fail with `missing`, `unreadable`, `not-json`,
`not-a-verification-evidence`, `unsupported-version`, or
`digest-mismatch`. A previous report can fail with `missing`, `unreadable`,
`not-json`, `not-a-report`, or `unsupported-version`.

Each failure carries a safe artifact label (the file's own name, never a
directory path), a kind, and a bounded detail sentence. The page shows the label
and the detail, and shows the audit unchanged.

## Producer behavior

To make an audit-clear comparison meaningful, run the repeated audit with the
same dependency scope and the same severity threshold as the report being
compared. State both scope and threshold in the verification evidence. A changed
scope or threshold can make a finding disappear without remediation.

Record each check separately. Do not put one check's result into another check's
evidence field. Use `expected-version-only` only when the resolved tree showed
only the expected version. Use `targeted` only when the diff scope was limited
to the intended change. Use `pass`, `fail`, or `not-run` for the test check
from an observed run, and keep the command and result in the evidence text.

Keep operator attribution asserted. Put the operator's note in the asserted
evidence value, the author in `source`, and the stated time in `observedAt`.
An operator's claim about compatibility is not an observed compatibility check.

If evidence is unavailable, state an unknown with a reason or omit the check.
Do not write `pass`, `targeted`, or a safe claim from silence. A partial
artifact remains visible as partial.

## Page placement

Verification evidence sits inside Report provenance, below the exception register.
It reuses the nested panel, three-column metadata field, recessed inner panels,
existing type roles, spacing steps, and neutral text colours. It adds no severity
hue, no top-level band, and no new provenance pair.

The panel shows:

- Scope, producer, and creation time.
- Each of the five checks with its own label, state, evidence, source, and readable
  observation time in UTC.
- Outcome counts and an outcome detail list for `EXCEPTION_DOCUMENTED`,
  `ROLLED_BACK`, and `VERIFICATION_INCOMPLETE`.
- Before-and-after counts, the new, missing, or flagged entries, and the
  comparison limits.
- A named unavailable state for a failed verification artifact or previous report.

Checks and Outcomes panels sit side by side at desktop and stack below.

## Reference fixtures

`packages/contract/test/fixtures/verification-reference-fixtures.json` holds
seven scenarios derived from the remediation guidance: direct upgrade, transitive
change, no patch, rollback, exception documented, test failure, and operator
attribution. The fixtures are test data. The tool adds no runtime dependency on
the remediation skill.

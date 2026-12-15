# Compatibility Rules

What this tool accepts, what it refuses, and what a refusal tells you. Every
statement on this page is executed by `test/compatibility.test.ts`, so a change to
the behaviour fails the page rather than leaving it wrong.

## The version axes

The version numbers below exist and answer different questions. None can
stand in for another.

| Number                        | Lives in               | Answers                                          | Compared against                           |
| ----------------------------- | ---------------------- | ------------------------------------------------ | ------------------------------------------ |
| payload `schemaVersion`       | the payload, top level | which payload shape the page can read            | `PAYLOAD_SCHEMA_VERSION` in Contract       |
| `sources[].schemaVersion`     | a source descriptor    | which version the artifact declared about itself | nothing; recorded, not compared            |
| context `schemaVersion`       | a context artifact     | which context shape the producer wrote           | `CONTEXT_SCHEMA_VERSION` in Contract       |
| exception `schemaVersion`     | an exception register  | which exception register shape was written       | `EXCEPTION_SCHEMA_VERSION` in Contract     |
| verification `schemaVersion`  | verification evidence  | which verification shape was written             | `VERIFICATION_SCHEMA_VERSION` in Contract  |
| resolved tree `schemaVersion` | resolved-tree evidence | which resolved-tree shape was written            | `RESOLVED_TREE_SCHEMA_VERSION` in Contract |
| `auditReportVersion`          | the raw npm report     | which npm report shape the Host accepted         | `SUPPORTED_AUDIT_REPORT_VERSION`           |
| package version               | `package.json`         | which release of the command you installed       | nothing at runtime                         |

## Artifacts

| Artifact                   | Required                                              | Version mismatch                                                                                                                                      | Shape mismatch                                                                                                                     |
| -------------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| npm audit report           | Required. The payload has no valid form without it    | Refused at read time with `unsupported-version`, naming the file, the version it holds, and the version this tool reads                               | Refused at read time with `not-json` or `not-a-report`, naming the source and the paths that could not be read                     |
| Companion artifacts        | Optional, and only by explicit path: `--context`      | Refused at read time with `unsupported-version`, naming the file, the version it holds, and the version this tool reads                               | Refused at read time with `not-json` or `not-a-context`, naming the source and the paths that could not be read                    |
| Package lifecycle artifact | Optional, and only by explicit path: `--lifecycle`    | Degrades to `unavailable` with `unsupported-version`, naming the file, the version it holds, and the version this tool reads; the audit still renders | Degrades to `unavailable` with `not-json` or `not-a-lifecycle`, naming the source and the paths that could not be read             |
| Exception register         | Optional, and only by explicit path: `--exceptions`   | Degrades to `unavailable` with `unsupported-version`, naming the file, the version it holds, and the version this tool reads; the audit still renders | Degrades to `unavailable` with `not-json` or `not-an-exception-register`, naming the source and the paths that could not be read   |
| Verification artifact      | Optional, and only by explicit path: `--verification` | Degrades to `unavailable` with `unsupported-version`, naming the file, the version it holds, and the version this tool reads; the audit still renders | Degrades to `unavailable` with `not-json` or `not-a-verification-evidence`, naming the source and the paths that could not be read |
| Previous audit report      | Optional, and only by explicit path: `--previous`     | Degrades to `unavailable` with `unsupported-version`, naming the file, the version it holds, and the version this tool reads; the audit still renders | Degrades to `unavailable` with `not-json` or `not-a-report`, naming the source and the paths that could not be read                |
| Resolved-tree artifact     | Optional, and only by explicit path: `--tree`         | Degrades to `unavailable` with `unsupported-version`, naming the file, the version it holds, and the version this tool reads; the audit still renders | Degrades to `unavailable` with `not-json` or `not-a-resolved-tree`, naming the source and the paths that could not be read         |

**Optional means absent, never defaulted.** A payload carries at least one source
descriptor, and its only kind is the audit report. Companion kinds exist today for
context, package lifecycle, exception records, verification evidence, a previous
audit report, and resolved-tree evidence. Each is admitted only when its explicit path names it; none is
discovered beside a report by name, because a file that happens to sit nearby is
not evidence about that report. A context is admitted only when its stated report
digest matches the report this run read or produced. Verification evidence binds to
the current report digest, or to both the current and previous report digests when
its subject is a comparison set. A resolved-tree artifact binds to the current
report digest. A mismatch is refused with `digest-mismatch`. Other companion
failures degrade to `unavailable` without blocking the audit, while a refused
context stops the run.

## Remediation evidence and outcome labels

A verification artifact observes a remediation attempt; it is not proof that the
project is safe. Each of its five checks keeps its own state, evidence, source, and
observation time. A passing test check never becomes proof of compatibility, and a
missing finding in a later report is never called fixed.

A partial verification artifact produces `VERIFICATION_INCOMPLETE` rather than a
failure or a safe state. An unavailable artifact is named on the page and does not
block the audit. Outcome labels keep `NO_LONGER_REPORTED`,
`STILL_REPORTED`, `EXCEPTION_DOCUMENTED`, `ROLLED_BACK`, and
`VERIFICATION_INCOMPLETE` separate. An exception outcome remains distinct from a
finding that is merely absent from a later report. A before-and-after comparison
states its limits: the reports do not establish that both audits used the same
severity threshold and dependency scope. See
[Writing a verification artifact](verification.md).

## Resolved-tree evidence

A resolved tree is a separate map from the audit-derived graph. The audit graph
carries only the packages npm reported and derives its edges from audit via
relationships. The resolved tree carries the package instances the toolchain
resolved from the installed filesystem and their dependency edges. The page
presents the tree separately and never treats one map as the other.

Alignment keeps unmatched, ambiguous, and version-mismatched findings visible.
No match is forced. Candidate override scopes are structural candidates for
external review, never recommendations, and they do not establish version
compatibility. See the [resolved-tree artifact reference](resolved-tree.md).

## What a refusal names

Every refusal names both sides of the comparison. A refusal that says only
"invalid" leaves the reader to guess which side is wrong.

| Refusal                              | Kind                  | Names                                                       |
| ------------------------------------ | --------------------- | ----------------------------------------------------------- |
| Payload version mismatch             | `version`             | `received` and `supported`                                  |
| Payload shape mismatch               | `shape`               | the `paths` that could not be read                          |
| Unsupported report version           | `unsupported-version` | `source`, `found`, and `supported`                          |
| A report that is not JSON            | `not-json`            | `source` and the parse `reason`                             |
| A report that is not an audit report | `not-a-report`        | `source` and the `paths` that were missing                  |
| A context that is not a context      | `not-a-context`       | `source` and the `paths` that were missing                  |
| A context about another report       | `digest-mismatch`     | `source`, the digest it `stated`, and the digest it `found` |

A payload that fails compatibility is never rendered as a report. The page has
three states and no fourth: loading, failed, and loaded. A version failure, a shape
failure, a failed request, and a payload that is not JSON all land on `failed`, each
with its own sentence, so none can be drawn as a report that happens to have no
findings.

## What an unknown means

An unknown is `{ "unknown": "<reason>" }`. It is a knowledge state, not a value.

- It is **not absent**: the field is present and says what is missing and why.
- It is **not false**: an unknown never reads as "no findings", "not vulnerable", or
  "no fix".
- It is **not current**: an unknown audit time does not become fresh because the
  page was opened now.
- It is **not safe**: an unknown package state is not a cleared package.

A `null` is not a way to say any of this. A `null` appears only where a value does
not apply, as in `fix` when no fix is reported. Where the evidence does not supply a
value, the payload states an unknown with a reason, and a consumer that fills the
gap with a default has replaced evidence with a guess.

An unknown is never dismissed silently either: the page shows the reason, and the
reason is the payload's, not the page's.

## What this page does not claim

Two limits are stated here on purpose, because a policy page that only lists rules
invites the reader to assume the rest.

1. **`sources[].schemaVersion` is recorded, not compared.** There is one artifact
   kind, and its version is already checked by the parser against
   `SUPPORTED_AUDIT_REPORT_VERSION`. Comparing this field as well would refuse
   nothing today and would imply a check that no artifact needs yet.
2. **The page does not yet show what the context states.** The artifact is
   admitted, checked, and carried in the payload, but the scope, threshold, and
   times it names are not rendered in place of the report's own counts. Until they
   are, a reader sees the audit's numbers without its stated coverage.

## When this page changes

A claim on this page that the code stops honouring makes
`test/compatibility.test.ts` fail. A behaviour that changes without a claim here
leaves the page silent, which is the gap to close first: the page is the inventory
of what is admitted, and an admitted artifact with no row is the next item's work.

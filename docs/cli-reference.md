# CLI and Payload Reference

`npm-audit-visualizer` obtains an `npm audit --json` report from the current
project, or from a file you name, and serves it as a local page. This reference
describes the command's options, its exit codes, the route it serves, and the
shape of the payload that route returns. It is part of the published command,
not of the two internal workspace packages.

See the [how-to guide](how-to-read-a-report.md) for using the command in practice.

## Command

```
npm-audit-visualizer [--file <report.json>] [options]
```

With no arguments, the command runs `npm audit --json` in the directory it was
invoked from. With `--file`, it reads that report and runs no audit. Either way
it validates one report, starts a local HTTP server on the loopback interface,
and opens the page in a browser unless told not to.

An automatic run uses the caller's npm executable, npm configuration, registry,
and network. It writes no report file.

## Options

| Option                      | Type                | Default | Required | Description                                                                                                          |
| --------------------------- | ------------------- | ------- | -------- | -------------------------------------------------------------------------------------------------------------------- |
| `-f`, `--file <path>`       | path                | none    | no       | Read this report instead of auditing the current directory.                                                          |
| `-c`, `--context <path>`    | path                | none    | no       | Read what the audit covered. Admitted only for the report it names.                                                  |
| `-l`, `--lifecycle <path>`  | path                | none    | no       | Read optional package lifecycle statements. A failed artifact degrades and the audit still renders.                  |
| `-x`, `--exceptions <path>` | path                | none    | no       | Read optional exception records. A failed artifact degrades and the audit still renders.                             |
| `--previous <path>`         | path                | none    | no       | Read an optional earlier report for before-and-after comparison. A failed file degrades and the audit still renders. |
| `--verification <path>`     | path                | none    | no       | Read optional post-remediation verification evidence. A failed artifact degrades and the audit still renders.        |
| `-t`, `--tree <path>`       | path                | none    | no       | Read optional resolved-tree evidence. A failed artifact degrades and the audit still renders.                        |
| `-p`, `--port <number>`     | integer `0`–`65535` | `1248`  | no       | First port to try. `0` asks the operating system for any free port.                                                  |
| `--no-open`                 | flag                | open    | no       | Serve the page without launching a browser.                                                                          |
| `-d`, `--debug`             | flag                | off     | no       | Print the stages the run goes through to stderr.                                                                     |
| `-h`, `--help`              | flag                | —       | no       | Print usage and exit.                                                                                                |

Port retry: the command tries up to 10 consecutive ports starting at the
requested one. Each attempt uses a fresh server, and the address printed is the
port actually bound, read from the socket. With `--port 0`, the operating system
chooses the port and the command reports it.

The listener binds to the loopback interface only. It does not accept
connections from other machines.

## Exit codes

| Code  | Condition                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0`   | `--help` printed, or the server stopped cleanly on an interrupt.                                                                                                                                                                                                                                                                                                                                                                   |
| `1`   | Refusal: an unknown option, a stray argument, a port outside `0`–`65535`, an audit that could not produce a valid report, an unreadable or invalid report file, a context that could not be read or that names another report, or a missing surface build. A failed lifecycle, exception, previous-report, verification, or resolved-tree artifact does not change this: each degrades to unavailable and the run still exits `0`. |
| `130` | An interrupt arrived before serving began, including during the audit.                                                                                                                                                                                                                                                                                                                                                             |

## Report requirements

The report, from a file or from an automatic audit, must be the output of
`npm audit --json` with `auditReportVersion: 2`. A report with zero
vulnerabilities is accepted and renders an empty state.

`npm audit --json` exits with a nonzero status when it finds vulnerabilities. A
valid report is accepted whatever that status is. A nonzero status matters only
when the output is not a valid report; the command then prints the status and
npm's error output.

Read failures are distinguished. Each names the source and the cause.

| Kind                  | Cause                                                                              |
| --------------------- | ---------------------------------------------------------------------------------- |
| `missing`             | No file exists at the path.                                                        |
| `unreadable`          | The path is a directory, or permission was denied.                                 |
| `not-json`            | The bytes are not valid JSON.                                                      |
| `not-a-report`        | The JSON does not match the audit report shape; the failing field paths are named. |
| `unsupported-version` | `auditReportVersion` is not `2`; the found and supported versions are named.       |

Automatic-audit failures are also distinguished.

| Kind          | Cause                                                                      |
| ------------- | -------------------------------------------------------------------------- |
| `unavailable` | npm could not be started; the spawn error is named.                        |
| `aborted`     | The caller interrupted before a report was complete; the child is stopped. |
| `too-large`   | Combined output passed 16 MiB; the child is stopped before parsing.        |
| `failed`      | npm exited nonzero and its output was not a valid report.                  |
| `report`      | npm exited zero and its output was not a valid report.                     |

## Context artifacts

An audit report describes one moment of one project and states neither. A context
artifact supplies the statements the report leaves out, and it is always an
explicit input: `--context <path>`. No sidecar is discovered by name, because a
file found next to a report is not evidence about that report.

The artifact is admitted in one order, and every step can refuse:

1. The file is read. A missing file, an unreadable file, or bytes that are not
   JSON are refused with the shared file failure kinds.
2. Its `schemaVersion` is compared to the version this tool reads. A different
   value, a missing value, or a value of another type is refused as
   `unsupported-version`, naming the found and supported versions.
3. Its shape is checked. A context that does not match the schema is refused as
   `not-a-context`, naming the field paths that could not be read.
4. Its `reportDigest` is compared to the digest of the report this run read or
   produced. A different digest is refused as `digest-mismatch`, naming both.

A refused context stops the run before the page is served. It is never attached to
a report it does not describe, and it is never replaced by an empty context. Run
without `--context` if none is available: the payload then carries `null`, which
says that no artifact was supplied, and the page shows nothing in its place.

## Exception artifacts

An exception register carries human decisions to accept reported risks. It is
always an explicit input: `--exceptions <path>`. No `.nsprc` or
`audit-ci.json` file is discovered by name.

The canonical artifact is JSON with `schemaVersion: 1` and
`kind: "exception-register"`. A filename ending in `.nsprc` selects the
`.nsprc` adapter, and the `audit-ci` names select the allowlist adapter. Any
other name is read as canonical JSON. `audit-resolve.json` is not supported in
this release.

A report-scoped register names the report digest and a mismatch is refused. A
project-scoped register is broader and states its project label or an unknown
reason. A failed exception artifact never refuses the run. It degrades to
unavailable while the audit renders, and the page makes no finding-level
exception claim. See [Writing an exception register](exceptions.md) for the
schema, matching, review states, adapters, limits, and failure kinds.

## Verification evidence and comparison

Verification evidence records what was observed after a remediation attempt. It is
always an explicit input: `--verification <path>`. A previous report for
before-and-after comparison is also explicit: `--previous <path>`.

The verification artifact is JSON with `schemaVersion: 1` and
`kind: "verification-evidence"`. It carries five independent checks:
`resolvedTree`, `auditStatus`, `tests`, `diffScope`, and
`operatorAttribution`. Each check keeps its own state, evidence, source, and
observation time. Operator attribution is an assertion with `origin` set to
`asserted`.

The subject binds the artifact to a report digest, or to both the current and
previous report digests when its subject kind is `comparison`. A mismatch is
refused with `digest-mismatch` and the artifact is not attached.

A partial artifact stays available and produces `VERIFICATION_INCOMPLETE`
outcomes. A failed verification artifact or previous report degrades to
unavailable, is named on the page and on stderr, and does not block the audit.
The page never claims the project is safe or that a finding was fixed. See
[Writing a verification artifact](verification.md) for the schema, outcome rules,
comparison flags, limits, and producer behavior.

## Resolved-tree evidence

A resolved tree records the package instances the toolchain resolved from the
installed filesystem. It is always an explicit input: `--tree <path>`. It is a
separate map from the audit-derived graph. The audit graph carries only packages
npm reported and draws its edges from npm-reported via relationships. The resolved
tree carries the installed package instances and their dependency edges. Neither
map replaces the other.

The canonical artifact is JSON with `schemaVersion: 1`, `kind:
"resolved-tree"`, and a `reportDigest`. The artifact is bound to this report by
that digest. A mismatch is refused with `digest-mismatch` and the tree is not
attached. A missing, unreadable, or malformed artifact degrades to unavailable and
is named on the page and on stderr. The audit still renders.

Each finding is aligned to installed instances of the same package whose version
falls inside the finding's range. A finding with no same-name instance is
unmatched. A finding whose instances all fall outside the range is version
mismatched. A finding with an unreadable range, an empty range, or an unknown
installed version is ambiguous. No match is forced.

For an aligned finding, the page shows a focused view of its aligned instances,
their direct consumers, their dependents, and candidate override scopes. A scope
candidate is a structural choice for external review, never a recommendation. It
does not establish that the candidate version is compatible, and peer constraints
and runtime behavior remain unknown.

## HTTP routes

| Route              | Response                                | Cache                                    |
| ------------------ | --------------------------------------- | ---------------------------------------- |
| `/`                | The entry document, `text/html`.        | Revalidated so a new build is picked up. |
| `/report.json`     | The parsed payload, `application/json`. | `no-store`.                              |
| `/assets/<hashed>` | A content-hashed asset.                 | Cached indefinitely.                     |
| any other path     | `404`.                                  | —                                        |

An unknown path returns `404`. It never falls through to the entry document. A
path that escapes the asset root returns `404` rather than `403`, so the
response does not describe the served tree.

## Payload

The `/report.json` route returns a payload with thirteen top-level fields.

| Field           | Type   | Description                                                        |
| --------------- | ------ | ------------------------------------------------------------------ |
| `schemaVersion` | number | The payload contract this document describes. Currently `12`.      |
| `sources`       | array  | The artifacts this payload was built from. At least one.           |
| `context`       | object | What the audit covered, or `null` when no artifact was supplied.   |
| `lifecycle`     | object | Lifecycle evidence: `null`, `available`, or `unavailable`.         |
| `exceptions`    | object | Exception evidence: `null`, `available`, or `unavailable`.         |
| `verification`  | object | Verification evidence: `null`, `available`, or `unavailable`.      |
| `comparison`    | object | Previous-report comparison: `null`, `available`, or `unavailable`. |
| `outcomes`      | array  | Derived outcome labels. Empty when no evidence was supplied.       |
| `resolvedTree`  | object | Resolved-tree evidence: `null`, `available`, or `unavailable`.     |
| `timestamps`    | object | Audit, observation, and build instants.                            |
| `metadata`      | object | Vulnerability and dependency counts.                               |
| `findings`      | array  | One entry per reported vulnerability, ordered most urgent first.   |
| `graph`         | object | Nodes and edges for the dependency view.                           |

### `schemaVersion`

`schemaVersion` identifies the payload contract between the host and the page.
It is not the npm report's `auditReportVersion` and not the package version.

Version `2` added `sources`, which is required. Version `3` made two descriptor
fields a union of a value and an unknown, so a `null` is no longer how an absence
is stated. Version `7` replaced each finding's `fix` with `remediation`, so a
change whose target npm withheld is its own state rather than a fix with two null
fields. Version `8` added `context`, so a payload that states nothing about the
audit's coverage is refused rather than read as an audit that covered everything.
Version `9` added `lifecycle`, so a payload that states nothing about maintenance
evidence is refused rather than read as an audit with no lifecycle artifact.
Version `10` added `exceptions`, so a payload that states nothing about exception
evidence is refused rather than read as an audit with no exception register.
Version `11` added `verification`, `comparison`, and `outcomes`, so a payload
that states nothing about post-remediation evidence is refused rather than read as
an audit with no verification or comparison. Version `12` added `resolvedTree`,
so a payload that states nothing about installed-tree evidence is refused rather
than read as an audit with no resolved-tree map.
Each change moved the version, and a payload from an earlier version is refused by
name rather than read as if it carried the new shape. The versions a payload
mentions are compared below.

The page requires an exact match on `schemaVersion`. A different value, a
missing value, or a value of another type is a compatibility failure. The page
names the version it received and the version it supports, and shows no
findings. It never falls back to treating an incompatible payload as a report
with no findings.

An incompatible payload is not repaired in the browser. The fix is to run a
host and a page built from the same contract, which means reinstalling the
package or rebuilding the workspace.

### `timestamps`

The four times a payload can name are four different facts, and each has its own
field. None is ever shown in place of another.

| Field                   | Meaning                                         | Known today                            |
| ----------------------- | ----------------------------------------------- | -------------------------------------- |
| `timestamps.auditTime`  | When the audit finished                         | Only when a context artifact states it |
| `sources[].createdAt`   | When the companion artifact was written         | Never for npm                          |
| `timestamps.observedAt` | When this tool observed the project or a result | Only when the tool ran the audit       |
| `timestamps.builtAt`    | When this payload was built                     | Always; this process knows             |

```json
"timestamps": {
  "auditTime": { "unknown": "npm audit --json states no creation time" },
  "observedAt": { "unknown": "the report was read from a file, so this tool observed nothing" },
  "builtAt": "2026-11-26T03:30:00.000Z"
}
```

**Audit time is never inferred.** npm states no time, so with no context artifact
`auditTime` is unknown. A file's modification time says when a file was written and
is never used. The clock says only when this process ran, so it fills `builtAt` and
nothing else.

**A context artifact answers the question, or says why it cannot.** When a context
is admitted, its `auditTime` becomes this field: the value it states, or the reason
it states for not knowing. The same fact is then readable in two places for two
purposes: `context.auditTime` is the artifact's own claim, and `timestamps.auditTime`
is this payload's resolution of it. They are one fact, and a test holds them equal.

**Observation time exists only where something was observed.** The automatic audit
observes the caller's project and stamps the instant it finished. Reading a report
from a file observes nothing, so `observedAt` is unknown and says why.

**Build time is not the read time.** `builtAt` is when the Host built this payload,
which is the closest instant the payload can supply to the moment a page received
it. A page that has been open for a while is older than its own `builtAt`, and no
age is ever computed from it. An age computed from the build or observation instant
would be a statement about this process, dressed as a statement about a project.

**An audit's age names the timestamp it counted from.** When the audit time is
known, the page prints the instant and then its distance from the moment the page
rendered: `4 hours since the supplied audit time`. The words carry their own
origin, so the sentence is about the timestamp and is never proof that the project
is unchanged. A timestamp in the future is reported as being in the future, not as
a negative age, and an unknown time produces no age at all.

All three are ISO 8601 with an offset. A local time with no offset cannot be
compared to another and is refused.

### `sources`

Each entry describes one artifact the payload was built from. The array holds at
least one entry. Today the only artifact is the audit report itself, so the
array holds exactly one.

| Field           | Type              | Description                                                   |
| --------------- | ----------------- | ------------------------------------------------------------- |
| `kind`          | string            | The artifact kind. Currently `audit-report`.                  |
| `producer`      | object            | `{ name, version }`. `version` is a string or an unknown.     |
| `schemaVersion` | string or null    | The artifact's own schema version, as the artifact states it. |
| `createdAt`     | string or unknown | ISO 8601 creation time, or an unknown carrying the reason.    |
| `label`         | string            | A name for the artifact that is not a path.                   |

**The label is never a path.** It must be between 1 and 120 characters and
contain no `/` or `\` character, no drive prefix such as `C:`, and must not be
`.` or `..`. When a report is read from a file, the label is that file's own
name, with no directory. When the tool runs the audit itself, the label is the
phrase `npm audit in the current project`. If a filename cannot be a safe label,
the label falls back to `audit report from a file` rather than exposing it.

### `sources[].digest`

The digest names the exact bytes of the artifact, so a later file can bind to a
report without naming a path, a time, or a version that two runs could share.

```json
"digest": "sha256:9f2c…"
```

**The encoding is exact.** The prefix is `sha256:`, the body is 64 lowercase
hexadecimal characters, and nothing else is accepted. Uppercase is refused because
two spellings of one digest would compare unequal as strings, which is the one
thing an identity may never do.

**The bytes are hashed, not the meaning.** A report and a copy of that report have
one identity. A report and a reformatted report with the same findings have two,
because a trailing newline or a change in spacing changes the bytes. This is
deliberate: no canonical form is defined, so two artifacts that differ on disk are
two subjects. If a canonical identity is ever wanted, it is a separate, chosen
digest, not a silent change to this one.

The file path hashes the bytes read from the file. The automatic audit hashes the
bytes npm wrote to standard output. Neither hashes a parsed object, and the page
never computes a digest; it shows the one the payload carries.

**An unstated value stays unfilled, and says why.** `npm audit --json` states
neither a creation time nor its own version, so both are unknown and the page
shows `not supplied` followed by the reason:

```json
"createdAt": { "unknown": "npm audit --json states no creation time" }
```

A file's modification time is not a creation time and is never used in its place.

### `context`

`context` is the context artifact this payload was built from, carried whole, or
`null` when none was supplied. The two are different claims: `null` means no
artifact was given, while a context field whose value is an unknown means the
artifact exists and says what it could not state.

Every metadata field is required and may be an unknown with a reason:

| Field               | Meaning                                                                |
| ------------------- | ---------------------------------------------------------------------- |
| `schemaVersion`     | The context artifact's own version. `1` is the only version read.      |
| `reportDigest`      | The report the artifact is about. Checked against the report's digest. |
| `producer`          | The program and version that wrote the artifact.                       |
| `createdAt`         | When the artifact was written, which is not when the audit ran.        |
| `auditTime`         | When the audit finished, or an unknown saying why not.                 |
| `dependencyScope`   | `all`, `production`, or `development`, or an unknown saying why not.   |
| `severityThreshold` | The level the audit was asked to report at, or an unknown.             |
| `npmVersion`        | The npm version the audit ran under, or an unknown.                    |
| `nodeVersion`       | The Node version the audit ran under, or an unknown.                   |
| `projectLabel`      | A label for the project. Never a path.                                 |

A field that is absent, `null`, or an unknown with an empty reason fails to
decode. The artifact must choose: a producer that did not know says so, and a
producer that did not think about the question cannot leave it out.

The page reads the artifact twice, in the two places the questions are asked. Under
the dependency counts it states one sentence of coverage: the dependency scope and
the severity threshold, with the artifact's reason wherever either is unknown. In
the provenance field it states the project label and the npm and Node versions, and
the audit time appears in its own field as described above. With no context the page
makes no coverage claim at all, because an absent artifact is not an unknown fact.

### `lifecycle`

`lifecycle` is `null` when no artifact was supplied, or an object with one of two
statuses:

- `available` carries the validated artifact and the alignment: `findings` maps
  every finding id to a certain record index, an ambiguous candidate list with a
  reason, or `none` with a reason (`not-examined` or `no-record`), and
  `unmatchedRecords` lists record indexes that apply to no finding.
- `unavailable` carries a safe `artifactLabel` (the file's own name, never a
  path), a failure `kind`, and a bounded `detail`. The kinds are `missing`,
  `unreadable`, `not-json`, `not-a-lifecycle`, `unsupported-version`,
  `digest-mismatch`, and `comparison-limit`.

`null` and `unavailable` are different claims: `null` means nothing was looked
at, while `unavailable` means an artifact was supplied and could not be used.
A lifecycle failure never refuses the run and never changes the audit's findings,
severity counts, or context. See [Writing a package lifecycle artifact](package-lifecycle.md).

### `exceptions`

`exceptions` is `null` when no artifact was supplied, or an object with one of
two statuses:

- `available` carries the validated artifact, the alignment, and the
  `evaluatedAt` instant. `alignment.findings` maps each finding id to its
  matched record indexes, in record order. `alignment.reviews` holds one review
  per record, with its match, review state, duplicate and renewal flags, and
  effective expiry and review dates with their basis.
- `unavailable` carries a safe `artifactLabel` (the file's own name, never a
  path), a failure `kind`, and a bounded `detail`. The kinds are `missing`,
  `unreadable`, `not-json`, `not-an-exception-register`,
  `unsupported-version`, `unrecognized-format`, `digest-mismatch`, and
  `comparison-limit`.

`null` and `unavailable` are different claims: `null` means nothing was looked
at, while `unavailable` means an artifact was supplied and could not be used.
An exception failure never refuses the run and never changes the audit's
findings, severity counts, remediation, lifecycle evidence, or context. See
[Writing an exception register](exceptions.md).

### `verification`

`verification` is `null` when no artifact was supplied, or an object with one of
two statuses:

- `available` carries the validated artifact. Each of the five checks carries its
  own state, evidence, source, and observation time. An omitted check or an
  `unknown` state stays partial.
- `unavailable` carries a safe `artifactLabel`, a failure `kind`, and a bounded
  `detail`. The kinds are `missing`, `unreadable`, `not-json`,
  `not-a-verification-evidence`, `unsupported-version`, and
  `digest-mismatch`. The failure detail names the stated and found digests.

A verification failure never refuses the run and never changes the audit's
findings, severity counts, remediation, lifecycle evidence, exceptions, or context.
See [Writing a verification artifact](verification.md).

### `comparison`

`comparison` is `null` when no previous report was supplied, or an object with one
of two statuses:

- `available` carries the previous report's safe `previousLabel` and `previousDigest`,
  the entries in report order, counts for `new`, `persistent`, and
  `noLongerReported`, and three `limitations` sentences. Each entry names its
  classification, its previous and current sides (severity, range, advisory
  identity tokens), any flags (`range-changed`, `advisory-identity-changed`,
  `advisory-identity-appears-elsewhere`), and any `relatedKeys`.
- `unavailable` carries a safe `artifactLabel`, a failure `kind`, and a bounded
  `detail`. The kinds are `missing`, `unreadable`, `not-json`, `not-a-report`,
  and `unsupported-version`.

A previous-report failure never refuses the run and never changes the audit.

### `outcomes`

`outcomes` is an array of derived labels, one per affected finding. Each entry
carries the finding `key` and `name`, the `outcome` label, and a `basis`
sentence. The labels are `NO_LONGER_REPORTED`, `STILL_REPORTED`,
`EXCEPTION_DOCUMENTED`, `ROLLED_BACK`, and `VERIFICATION_INCOMPLETE`.

New findings receive no outcome. An unavailable artifact produces no outcome. No
label claims the project is safe or that a finding was fixed.

### Evidence origins and unknowns

Every stated fact has one origin:

| Origin     | Meaning                                                     |
| ---------- | ----------------------------------------------------------- |
| `reported` | A source artifact states the value. npm reports a severity. |
| `observed` | A tool observes a command or environment result.            |
| `derived`  | The visualizer computes the value from supplied evidence.   |
| `asserted` | A person records a judgment.                                |

`unknown` is **not** an origin. It is a knowledge state: the tool does not know
the value. An origin says where a value came from, so a value that does not exist
has no origin to state. The payload refuses `unknown` as an origin.

An unknown is an object with a required reason, between 1 and 200 characters:

```json
{ "unknown": "npm audit --json states no creation time" }
```

The reason is required because "the artifact never states this" and "we did not
look" lead a reader to different next steps.

A `null` does not mean unknown. In this payload a `null` appears only where a
value does not apply: `remediation.target` is `null` when npm named no target,
and a graph node carries `severity: null` when no finding sits on it.
Where a value is missing because the evidence does not supply it, the payload
states an unknown with a reason instead.

npm's own report fields do not carry an origin object. They inherit the report's
`reported` origin, so `findings[].severity` is a plain string. An explicit
evidence record, `{ origin, value, note? }`, is used only for companion artifacts,
derived claims, and human assertions.

These four numbers answer different questions and are not interchangeable. Which
of them are compared, and what a mismatch does, is stated in the
[compatibility rules](compatibility.md):

| Number                    | Where it lives            | Answers                                      |
| ------------------------- | ------------------------- | -------------------------------------------- |
| `schemaVersion`           | payload, top level        | Which payload shape the page can read.       |
| `sources[].schemaVersion` | inside a descriptor       | Which version the artifact itself declared.  |
| `auditReportVersion`      | inside the raw npm report | Which npm report shape the host accepted.    |
| package version           | `package.json`            | Which release of this command was installed. |

### Severity

Severity is an ordered enum: `critical`, `high`, `moderate`, `low`, `info`.
Findings are sorted by this rank, most urgent first. Each level also has a
silhouette used by the page: octagon, triangle, diamond, square, circle, in that
order.

### `metadata`

| Field                      | Type                                                                  |
| -------------------------- | --------------------------------------------------------------------- |
| `metadata.vulnerabilities` | counts per severity plus `total`                                      |
| `metadata.dependencies`    | counts for `prod`, `dev`, `optional`, `peer`, `peerOptional`, `total` |

### `findings[]`

| Field         | Type     | Description                                                  |
| ------------- | -------- | ------------------------------------------------------------ |
| `id`          | string   | The report's key for this vulnerability. Stable across runs. |
| `name`        | string   | The vulnerable package's name.                               |
| `severity`    | enum     | One of the five levels.                                      |
| `direct`      | boolean  | Whether the package is a direct dependency.                  |
| `range`       | string   | The vulnerable version range.                                |
| `paths`       | string[] | Dependency paths the finding was reported against.           |
| `via`         | string[] | Names of packages that introduce this vulnerability.         |
| `effects`     | string[] | Names of packages this vulnerability affects.                |
| `advisories`  | array    | Advisory records for this finding.                           |
| `remediation` | object   | What npm reported about a possible change, and its target.   |

`remediation.state` is one of `change-reported`, `major-change-reported`,
`change-target-incomplete`, or `no-reported-change`. `remediation.target` is
`{ name, version }` for the two states that name a change target, and `null` for
the other two. A state whose target npm withheld cannot carry one: the payload
contract refuses that pairing instead of reading it.

`advisories[]` fields: `source` (number, optional), `name`, `dependency`,
`title`, `url`, `severity`, `cwe` (string[]), `cvss` (`score` and
`vectorString`), `range`.

### `graph`

| Field              | Type                                       |
| ------------------ | ------------------------------------------ |
| `graph.nodes`      | array of `{ id, name, severity }`          |
| `graph.edges`      | array of `{ from, to }`                    |
| `graph.derivation` | `{ origin, basis, note }`, always required |

A node reached only through a dependency chain carries `severity: null`. An edge
`{ from, to }` means `from` is introduced by `to`. An advisory never produces a
self-edge.

### `graph.derivation`

The graph is computed by this tool, not reported by npm, and the payload says so:

```json
"derivation": {
  "origin": "derived",
  "basis": "audit-via",
  "note": "Derived from the via relationships npm reported. This is not a complete dependency tree: a package npm did not report is absent."
}
```

| Field    | Meaning                                                                                                                   |
| -------- | ------------------------------------------------------------------------------------------------------------------------- |
| `origin` | Always `derived`, one of the [four origins](#evidence-origins-and-unknowns). A graph cannot claim npm reported its edges. |
| `basis`  | What the graph was computed from. Currently `audit-via`.                                                                  |
| `note`   | A sentence the page shows beside the graph, stating what it omits.                                                        |

**The graph is not a complete dependency tree.** It contains the packages npm
reported as involved in a vulnerability and the introductions it named. A package
that npm did not report is absent, so an absent package is not evidence that it
is not installed. The page shows the note wherever it draws the graph, because a
graph without that sentence invites exactly that misreading.

## Environment

The command requires Node `26.13.1`. It installs with no dependency tree:
everything it needs is bundled into one file. The published tarball carries a
`LICENSE` file and is verified by the registry's SHA-512 integrity hash.

See the [how-to guide](how-to-read-a-report.md) to run it, and the
[README](../README.md) for the workspace layout.

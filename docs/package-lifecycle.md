# Writing a package lifecycle artifact

An audit report says which vulnerabilities npm found. It does not say whether the
publisher has deprecated a package, or which versions the publisher's statement is
about. A lifecycle artifact carries those answers beside the report.

Deprecation and security are independent claims. A deprecated package can be
clean, and a maintained package can carry a critical finding. The page shows both
facts without merging them, and it never shows a package with no record as
maintained.

This tool does not contact any registry. Collecting the statements is the
producer's work, done outside this tool. The default run with `--lifecycle` opens
no outbound connection of its own.

## The artifact

One JSON object, at any path you choose, passed with `--lifecycle`:

```json
{
  "schemaVersion": 1,
  "reportDigest": "sha256:4c1d...e7",
  "producer": { "name": "registry-scrape", "version": "1.0.0" },
  "observedAt": "2026-12-01T02:00:00Z",
  "packagesExamined": ["left-pad", "chalk"],
  "records": [
    {
      "name": "left-pad",
      "range": ">=1.0.0 <2.0.0",
      "state": "deprecated",
      "message": "Use String.prototype.padStart instead.",
      "source": "https://registry.npmjs.org/left-pad",
      "observedAt": "2026-12-01T01:59:40Z"
    }
  ]
}
```

Every field is required except the record-level `observedAt`. None has a default.
A value the producer does not know is written as a reason, not as a value or a
null:

```json
"range": { "unknown": "the registry returned no version range" }
```

An absent field, a `null`, and an empty reason all fail to decode. A vocabulary
that cannot state a fact must say so, because silence would be read as a claim.

## The fields

| Field               | Meaning                                                                               |
| ------------------- | ------------------------------------------------------------------------------------- |
| `schemaVersion`     | `1`. A later version is refused whole, never read in part                             |
| `reportDigest`      | The identity of the exact audit report bytes this artifact describes                  |
| `producer`          | The tool that wrote the artifact: `name` and `version`                                |
| `observedAt`        | When the producer collected these statements, not when the file was written           |
| `packagesExamined`  | The packages the producer actually looked up, by name. No duplicates                  |
| `records`           | One publisher statement per entry                                                     |
| record `name`       | The package this statement is about. It must appear in `packagesExamined`             |
| record `range`      | The versions the statement is about, as a semver range, or an unknown reason          |
| record `state`      | `deprecated` or `not-deprecated`. No other state exists                               |
| record `message`    | The publisher's own words, character for character, or an unknown reason              |
| record `source`     | Where a reader can check the statement, or an unknown reason                          |
| record `observedAt` | Optional; only when this record was observed at a different instant from the artifact |

### States

There are exactly two states: `deprecated` and `not-deprecated`. There is no
`maintained` state, because maintenance would be an inference from the absence of
a notice. There is no `stale` flag, because staleness is an age derived at read
time from the observation time, not something the publisher states.

### Verbatim messages

`message` is shown as written, including line breaks and punctuation. Do not
paraphrase, trim, or normalise it: a deprecation notice usually holds the
migration instruction, which is the part a reader acts on.

### Ranges and matching

The match key is the package `name` plus a semver `range`. Ranges are compared
with prerelease versions included.

- If the record range wholly contains the finding's range, the record is
  **certain** for that finding.
- If the ranges overlap without one containing the other, or a range cannot be
  parsed or is unknown, the record is **ambiguous**. The page shows unknown and
  lists every candidate.
- If the ranges do not overlap, the record does not apply to that finding.

If two certain records cover the same finding, the result is ambiguous rather
than a chosen winner. A record that names no finding, or is disjoint from every
same-name finding, is retained as an **unmatched** record and shown under report
provenance with its verbatim notice.

### Coverage

`packagesExamined` is a roster of package names, not a count, so a reader can
tell which packages were looked up. The same roster is what makes "not examined"
and "examined, no record" different reasons. A package absent from the roster is
unknown by construction, never not deprecated.

### Observation time

`observedAt` at the artifact is when the collection ran. A record's own
`observedAt` overrides it where present. The page labels this as its own instant,
separate from the audit time, and counts an age only from a supplied instant.
An unknown observation time produces the stated reason and no age.

### Limits

| Limit                      | Value           |
| -------------------------- | --------------- |
| Artifact size              | 1,048,576 bytes |
| `packagesExamined` entries | 5,000           |
| `records` entries          | 2,000           |
| Range comparisons per read | 20,000          |

A file over the limit is refused as if unreadable. A roster or record list over
its limit fails to decode. If matching would need more than 20,000 comparisons,
the artifact is treated as unavailable rather than partly applied.

## The digest, exactly

`reportDigest` is the SHA-256 of the report file's bytes, lowercase hexadecimal,
with the `sha256:` prefix. Hash the bytes, not the parsed object. Two files that
parse to the same JSON can have different bytes.

```js
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

const bytes = await readFile("audit.json");
const digest = `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
```

## What is refused, and what degrades

A lifecycle artifact is optional. A supplied file that cannot be used never stops
the audit from rendering: the page names the lifecycle state as unavailable, the
severity counts and briefing stay, and the run still exits successfully.

| Your file                                                 | What the page says                               |
| --------------------------------------------------------- | ------------------------------------------------ |
| No file at that path                                      | Unavailable, naming the safe file name           |
| Directory, permission error, or over the size limit       | Unavailable, with the reason                     |
| Not JSON                                                  | Unavailable, with the parse reason               |
| Absent or unsupported `schemaVersion`                     | Unavailable, naming found and supported versions |
| A field absent, null, duplicate roster, record off-roster | Unavailable, listing the bounded failing paths   |
| A `reportDigest` that is not this report's                | Unavailable, naming both digests                 |
| Too many range comparisons                                | Unavailable, naming the comparison limit         |

The payload carries only the file's base name, never its directory. A stderr
warning is printed once for the operator.

The primary report and any context keep their own refusal rules. A lifecycle
failure never weakens them.

## What the page does with it

- Each finding row shows its lifecycle state beside the reported fix: Deprecated,
  Not deprecated, or Unknown with a short qualifier. These are words, never a
  severity colour. When the artifact is unavailable, rows carry no lifecycle
  fact and the provenance field names the failure once.
- Opening a row shows the publisher's verbatim message, its source, and the
  effective observation time with an age when the instant is supplied. Ambiguous
  findings list every candidate record.
- The explorer gains a Lifecycle filter axis: Deprecated with fix, Deprecated,
  Not deprecated, and Unknown. It filters rows only and never changes severity
  totals or remediation state.
- Report provenance states the packages examined, findings for packages not
  examined, ambiguous matches, unmatched records with their verbatim notices, and
  the observation time.
- With no `--lifecycle`, the page makes no lifecycle claim at all.

# Writing an audit context

An audit report says which vulnerabilities npm found. It does not say which
dependencies the audit was pointed at, at which severity npm was asked to fail,
which project it was, when it finished, or which npm and Node produced it. A
context artifact carries those answers beside the report.

This tool never runs `npm audit` for you to get one. If your pipeline already runs
the audit, the pipeline can write the context in the same step, and this page
shows what to write.

## The artifact

One JSON object, at any path you choose, passed with `--context`:

```json
{
  "schemaVersion": 1,
  "reportDigest": "sha256:4c1d...e7",
  "producer": { "name": "release-audit", "version": "2.1.0" },
  "createdAt": "2026-11-29T08:00:00Z",
  "auditTime": "2026-11-29T07:58:12Z",
  "dependencyScope": "production",
  "severityThreshold": "high",
  "npmVersion": "11.21.3",
  "nodeVersion": "26.15.0",
  "projectLabel": "checkout-service"
}
```

Every field is required. None has a default. A producer that does not know a value
writes the reason instead of a value or a null:

```json
"nodeVersion": { "unknown": "the build image records no Node version" }
```

An absent field, a `null`, an empty reason, and a field the producer never
considered all fail to decode. That is the point: a context that cannot state a
fact must say so, because silence would be read as "nothing to report".

## The fields

| Field               | Meaning                                                                  |
| ------------------- | ------------------------------------------------------------------------ |
| `schemaVersion`     | `1`. A later version is refused whole, never read in part                |
| `reportDigest`      | The identity of the exact report bytes this context describes            |
| `producer`          | The tool that wrote the context: `name` and `version`                    |
| `createdAt`         | When that tool wrote it                                                  |
| `auditTime`         | When the audit finished                                                  |
| `dependencyScope`   | What npm was asked to audit: `all`, `production`, or `development`       |
| `severityThreshold` | The severity npm was asked to fail at: one of the five levels, or `info` |
| `npmVersion`        | The npm that ran                                                         |
| `nodeVersion`       | The Node that ran npm                                                    |
| `projectLabel`      | A short name for the project, shown on the page as written               |

## The digest, exactly

`reportDigest` is the SHA-256 of the report file's bytes, lowercase hexadecimal,
with the `sha256:` prefix. Hash the bytes, not the parsed object: two files that
parse to the same JSON have different bytes, and this tool compares what it read.

```js
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";

const bytes = await readFile("audit.json");
const digest = `sha256:${createHash("sha256").update(bytes).digest("hex")}`;

await writeFile(
  "audit-context.json",
  JSON.stringify({
    schemaVersion: 1,
    reportDigest: digest,
    producer: { name: "release-audit", version: "2.1.0" },
    createdAt: new Date().toISOString(),
    auditTime: new Date().toISOString(),
    dependencyScope: "production",
    severityThreshold: "high",
    npmVersion: process.env.npm_config_user_agent ?? {
      unknown: "the runner records no npm version",
    },
    nodeVersion: process.version,
    projectLabel: "checkout-service",
  }),
);
```

Then:

```sh
npm-audit-visualizer --file audit.json --context audit-context.json
```

## Times

Times are ISO 8601 with an offset. A local time with no offset cannot be compared
with another instant, so it is refused rather than assumed. `createdAt` and
`auditTime` are different facts and neither stands in for the other.

## What is refused, and why

| Your file                                     | What happens                                                     |
| --------------------------------------------- | ---------------------------------------------------------------- |
| Not JSON                                      | Refused, naming the path and the parse failure                   |
| `schemaVersion` above what this tool reads    | Refused, naming the version it holds and the one it reads        |
| A field absent, null, or with an empty reason | Refused, listing every path that could not be read               |
| A `reportDigest` that is not this report's    | Refused, naming both digests                                     |
| `dependencyScope`: `"prod"`                   | Refused; the vocabulary is closed, so a near miss is not guessed |
| A path that does not exist                    | Refused, naming the path                                         |

No context is ever discovered by name beside a report. A file that happens to sit
in the same directory is not evidence about that report, so the only way in is a
path you name.

## What the page does with it

- Under the dependency counts, one sentence states the dependency scope and
  severity threshold, naming the context as its source.
- The provenance field adds the project label, the npm and Node versions, and the
  audit time, which replaces "unknown" for that instant.
- The audit time carries its distance from the moment the page rendered, worded as
  "4 hours since the supplied audit time". That is a statement about the
  timestamp, not proof that the project is unchanged.
- With no context, the page makes no coverage claim, shows no project or runtime
  pair, and reports the audit time as unknown, because npm states none.

The page shows the report's counts and the context's statements side by side. It
never renders a context in place of the evidence: the counts always come from the
findings npm reported.

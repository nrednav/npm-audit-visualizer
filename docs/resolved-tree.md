# Writing a resolved-tree artifact

A resolved tree records the package instances the toolchain resolved from the
installed filesystem. It answers a different question from the audit graph. The
audit graph carries only packages npm reported and derives its edges from audit
via relationships. The resolved tree carries installed instances and their
dependency edges. The page presents the two maps separately and never treats one
as the other.

This release consumes a resolved-tree artifact from an explicit path:
`--tree <path>`. It does not run `npm ls` itself and does not discover a sidecar
by name. Produce the artifact from `npm ls --all --json` with a separate tool.

## Canonical artifact

The artifact is JSON with `schemaVersion: 1` and `kind: "resolved-tree"`.

```json
{
  "schemaVersion": 1,
  "kind": "resolved-tree",
  "producer": { "name": "resolved-tree-collector", "version": "1.0.0" },
  "createdAt": "2026-12-15T02:00:00Z",
  "observedAt": "2026-12-15T02:00:01Z",
  "reportDigest": "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "root": { "id": "root", "name": "duplicate-project", "version": "1.0.0" },
  "problems": [],
  "instances": [
    {
      "id": "node_modules/app-a",
      "name": "app-a",
      "version": "1.0.0",
      "path": "node_modules/app-a",
      "resolved": "https://registry.npmjs.org/app-a/-/app-a-1.0.0.tgz",
      "workspace": false,
      "flags": { "extraneous": false, "invalid": false, "missing": false }
    },
    {
      "id": "node_modules/app-a/node_modules/left-pad",
      "name": "left-pad",
      "version": "1.0.0",
      "path": "node_modules/app-a/node_modules/left-pad",
      "resolved": "https://registry.npmjs.org/left-pad/-/left-pad-1.0.0.tgz",
      "workspace": false,
      "flags": { "extraneous": false, "invalid": false, "missing": false }
    }
  ],
  "edges": [
    { "parent": "root", "child": "node_modules/app-a", "type": "prod" },
    {
      "parent": "node_modules/app-a",
      "child": "node_modules/app-a/node_modules/left-pad",
      "type": "prod"
    }
  ]
}
```

| Field                     | Meaning                                                                                                                         |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `schemaVersion`           | Always `1` for this shape.                                                                                                      |
| `kind`                    | Always `"resolved-tree"`.                                                                                                       |
| `producer`                | The tool that wrote the artifact, with a name and a version or unknown.                                                         |
| `createdAt`, `observedAt` | When the artifact was written and when the tree was observed. An unstated time stays unknown.                                   |
| `reportDigest`            | The exact audit report digest this tree describes.                                                                              |
| `root`                    | The project root instance.                                                                                                      |
| `problems`                | Problem sentences reported while collecting the tree.                                                                           |
| `instances`               | Installed package instances. Each `id` is unique and is not the root id.                                                        |
| `edges`                   | Parent-child dependency relationships. Each endpoint names the root or an instance, and no edge connects an instance to itself. |

An instance `id` is a stable identity, normally its `node_modules` path. The
instance `path` is the logical location in the resolved tree, never a machine
absolute path. A workspace package sets `workspace` to `true`. The flags record
whether an instance is extraneous, invalid, or missing.

Edges carry one dependency type: `prod`, `dev`, `optional`, `peer`, or
`peerOptional`. Development, optional, and peer edges stay visible as context.
They are never ignored or treated as a compatibility claim.

## Binding

The artifact binds to the current audit report by `reportDigest`. A package name
or project label is not a project identity. If the digest does not match, the
tree is refused with `digest-mismatch` and is not attached. The failure names
both digests.

## Failure kinds

A resolved-tree artifact is optional. Every failure degrades to `unavailable`,
is named on the page and on stderr, and leaves the audit rendering.

| Kind                  | Cause                                                                               |
| --------------------- | ----------------------------------------------------------------------------------- |
| `missing`             | No file exists at the path.                                                         |
| `unreadable`          | The path is a directory, or permission was denied.                                  |
| `not-json`            | The bytes are not valid JSON.                                                       |
| `not-a-resolved-tree` | The JSON does not match the resolved-tree shape; the failing field paths are named. |
| `unsupported-version` | `schemaVersion` is not `1`; the found and supported versions are named.             |
| `digest-mismatch`     | `reportDigest` does not match the current audit report; both digests are named.     |

The version is checked before the shape. An artifact with another version is
refused as `unsupported-version` even if its shape is also wrong.

## Alignment

Each reported finding aligns to installed instances with the same package name.

| State                | Meaning                                                                                                                                   |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `aligned`            | At least one same-name instance falls inside the finding's vulnerable range. Instances outside the range are named separately.            |
| `unmatched`          | No same-name instance exists in the tree.                                                                                                 |
| `ambiguous`          | No single answer can be stated. The reason is `range-empty`, `range-unreadable`, or `version-unknown`. All candidate instances are named. |
| `version-mismatched` | Same-name instances exist, but none falls inside the vulnerable range. The instances are named.                                           |

A finding never becomes aligned by guessing. Missing versions, empty ranges, and
unreadable ranges stay ambiguous. A same-name instance outside the vulnerable
range stays visible as outside the range.

## Focused view and candidate override scopes

The page does not render the whole tree at rest. It shows artifact metadata,
counts, alignment counts, and each unmatched, ambiguous, or version-mismatched
finding. For one selected aligned finding, it shows the focused tree view: the
aligned instances, their direct consumers, and their dependents.

It also derives candidate override scopes for that finding. A candidate is a
structural scope for external review, never a recommendation. The page shows no
package-manager snippet and no override command.

| Candidate kind        | Scope is defined by                                                                                            |
| --------------------- | -------------------------------------------------------------------------------------------------------------- |
| `global`              | The package name across the tree.                                                                              |
| `parent-scoped`       | One direct parent of the aligned instances.                                                                    |
| `deeply-nested`       | The shortest ancestor-name chain from the root down to the instance's parent, when its length is at least two. |
| `version-conditional` | The finding's vulnerable range, when it is not empty.                                                          |

Each candidate names:

- affected instances and the affected subtree;
- direct consumers and shared consumers of the affected instances;
- same-package instances the scope would leave untouched;
- unresolved same-package instances whose version is unknown.

At most four parent-scoped and two deeply-nested candidates are shown for a
finding. The count of omitted candidates is stated when more exist.

The artifact does not establish that any target version is compatible. Peer
constraints and runtime behavior remain unknown. A candidate is not proof that a
change is safe.

## Limits

- The collector that turns `npm ls --all --json` into this artifact is outside
  this command. The reference fixtures are synthetic and do not show the output of
  a real `npm ls` run.
- The tree is a snapshot supplied by the producer. It is not collected again when
  the page loads.
- Alignment is by package name and vulnerable range. It does not resolve peer
  constraints, hoisting rules, or runtime behavior.

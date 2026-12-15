# Vocabulary

One word, one meaning. The interface, the guides, and later companion artifacts
use these words in these senses only.

## Evidence and knowledge

| Word     | Means                                                                                             | Does not mean                       |
| -------- | ------------------------------------------------------------------------------------------------- | ----------------------------------- |
| Reported | A source artifact states the value. npm reports a severity, a range, and a fix status.            | The visualizer verified it.         |
| Observed | A tool recorded the result of running a command or reading an environment.                        | The report stated it.               |
| Derived  | The visualizer computed the value from supplied evidence. The graph edges are derived from `via`. | npm reported the relation directly. |
| Asserted | A person recorded a judgment in an artifact.                                                      | The tool confirmed the judgment.    |
| Unknown  | The supplied artifacts do not contain the value.                                                  | False, zero, absent, or safe.       |

## Report units

| Word                  | Means                                                                                                                                      | Does not mean                                                 |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------- |
| Finding               | One entry in the report's `vulnerabilities` object, keyed by a reported package. A finding can contain several advisories.                 | An advisory.                                                  |
| Advisory              | One published vulnerability record attached to a finding, with its title, source, URL, CWE, CVSS, and vulnerable range.                    | A finding. One package can carry several advisories.          |
| Install location      | A path npm listed in `nodes`, such as `node_modules/a/node_modules/b`. It is where an affected copy sits.                                  | A dependency chain, a resolved tree, or runtime reachability. |
| Reported relationship | A package name npm listed in `via`, meaning a package that introduces the finding, or in `effects`, meaning a package the finding affects. | A verified edge in a resolved tree.                           |

## Change and risk

| Word                | Means                                                                                                                                           | Does not mean                                                                                      |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Reported fix        | npm states that a change is available, either as `fixAvailable: true` or as a named target with a version and a major-change flag.              | A compatible change, a sufficient change, or a change that resolves every advisory in the finding. |
| Named target        | The package and version npm named for a change. A `true` value names a change and no target; the payload calls that `change-target-incomplete`. | A resolved version, a compatible version, or an instruction to upgrade.                            |
| No npm-reported fix | npm states no change, or the report carries no `fixAvailable` value.                                                                            | No patch exists anywhere, and no workaround exists.                                                |
| Major change        | npm's `isSemVerMajor` flag on a reported fix target. An incomplete target cannot be major, because there is no target to qualify.               | A breaking change for this project, which only the project can decide.                             |
| Severity            | The level npm reported for a finding or advisory: critical, high, moderate, low, info.                                                          | Project risk.                                                                                      |
| Risk                | The chance and consequence of harm in the running system. The tool does not observe it.                                                         | A sortable field.                                                                                  |

## Lifecycle and accepted risk

| Word                    | Means                                                                                                        | Does not mean                                                         |
| ----------------------- | ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------- |
| Exception               | A person's documented decision to accept a finding for a stated period and reason.                           | A resolution, a fix, or proof that the risk is acceptable.            |
| Accepted                | A matched exception in an in-force state: active, review due, or no expiry.                                  | Fixed, resolved, safe, or removed from the reported finding count.    |
| Expired                 | A matched, active exception at or after its effective expiry instant.                                        | Deleted, fixed, or no longer reported.                                |
| Review due              | A matched, active exception at or after its effective review date and before expiry.                         | Expired, failed, or a new finding.                                    |
| No expiry               | A matched, active exception with no effective expiry and a review date that is not due.                      | Permanent approval, or an unstated claim that the risk never expires. |
| Disabled                | A record the source marks `active: false`. It stays visible and is never in force.                           | Deleted, resolved, or absent from the register.                       |
| Unmatched               | A record that matches no finding by advisory identity, package name, and range context.                      | A finding with no exception, or an error.                             |
| Ambiguous               | A record that could apply to more than one finding, or whose range context cannot be compared certainly.     | A matched exception, or a chosen winner.                              |
| Duplicate               | Another record in the same snapshot shares the record id or the normalized advisory-plus-package identity.   | A renewal across history.                                             |
| Renewed                 | Supplied history contains an entry for the same exception id.                                                | Proved by a single current file, or inferred from a new expiry date.  |
| Reachability evidence   | A state, its evidence text, and the evidence origin. An asserted state is a claim, not proof.                | Proof that vulnerable code is or is not callable.                     |
| No longer reported      | A later report does not contain the finding.                                                                 | Fixed, verified, or resolved.                                         |
| Still reported          | The finding appears in both reports, or the audit-status check states it is still reported.                  | A new finding, or proof that remediation failed.                      |
| Exception documented    | An in-force exception record matches the finding.                                                            | Fixed, safe, or no longer reported.                                   |
| Rolled back             | The resolved-tree check states the tree returned to its pre-remediation version after an attempt.            | Reverted automatically, or a finding that is no longer reported.      |
| Verification evidence   | An artifact that records observed post-remediation checks with their evidence, source, and observation time. | Proof that the project is safe, or a passing compatibility verdict.   |
| Verification incomplete | Evidence for an outcome is missing, partial, or from one source only.                                        | A failure, or a pass.                                                 |

## Scope and view

| Word          | Means                                                                                         | Does not mean                                        |
| ------------- | --------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Report total  | The count npm put in `metadata`, or the full parsed finding list before display filters.      | The count after a filter.                            |
| Filtered view | The subset shown after a search or filter. Clearing filters restores the report total.        | A new report, or a change to what the audit covered. |
| Report scope  | What the audit covered: dependency scopes, severity threshold, and audit time, when supplied. | The dependency counts alone.                         |

## Usage rule

When a value is unknown, say unknown and give the reason when it helps. Do not
print zero, "none", "clean", or "safe" in its place.

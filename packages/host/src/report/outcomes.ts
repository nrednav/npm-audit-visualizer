import {
  type ComparisonClass,
  type ComparisonEvidence,
  type ExceptionEvidence,
  type ExceptionReviewState,
  isUnknown,
  type OutcomeEntry,
  VERIFICATION_CHECKS,
  type VerificationAvailable,
  type VerificationEvidence,
} from "@npm-audit-visualizer/contract";

export type OutcomeFinding = {
  key: string;
  name: string;
};

export type OutcomeInputs = {
  current: readonly OutcomeFinding[];
  comparison: ComparisonEvidence | null;
  verification: VerificationEvidence | null;
  exceptions: ExceptionEvidence | null;
};

const IN_FORCE_REVIEW_STATES: ReadonlySet<ExceptionReviewState> = new Set([
  "active",
  "review-due",
  "no-expiry",
]);

const inForceExceptionKeys = (
  exceptions: ExceptionEvidence | null,
): Set<string> => {
  const keys = new Set<string>();

  if (exceptions?.status !== "available") {
    return keys;
  }

  for (const [findingKey, indexes] of Object.entries(
    exceptions.alignment.findings,
  )) {
    const covered = indexes.some((index) => {
      const review = exceptions.alignment.reviews.find(
        (candidate) => candidate.index === index,
      );

      return review !== undefined && IN_FORCE_REVIEW_STATES.has(review.state);
    });

    if (covered) {
      keys.add(findingKey);
    }
  }

  return keys;
};

/**
 * A complete verification artifact states every check and supports each stated
 * observation with evidence, a source, and an observation time. Operator
 * attribution marked absent is a complete absence; supplied attribution needs
 * its asserted note, author, and time. Anything less is partial evidence.
 */
export const isCompleteVerification = (
  evidence: VerificationAvailable,
): boolean =>
  VERIFICATION_CHECKS.every((name) => {
    const check = evidence.artifact.data.checks[name];

    if (check === undefined || check.state === "unknown") {
      return false;
    }

    if (name === "operatorAttribution" && check.state === "absent") {
      return true;
    }

    return (
      !isUnknown(check.evidence) &&
      !isUnknown(check.source) &&
      !isUnknown(check.observedAt)
    );
  });

type Candidate = {
  key: string;
  name: string;
  classification: ComparisonClass | undefined;
};

const entry = (
  candidate: Candidate,
  outcome: OutcomeEntry["outcome"],
  basis: string,
): OutcomeEntry => ({
  key: candidate.key,
  name: candidate.name,
  outcome,
  basis,
});

/**
 * Derive remediation outcomes from the evidence that actually exists.
 *
 * Precedence:
 * 1. VERIFICATION_INCOMPLETE when a supplied artifact is partial.
 * 2. ROLLED_BACK when the resolved-tree check states a rollback and the finding
 *    is still in the current report and was not new.
 * 3. EXCEPTION_DOCUMENTED when an in-force exception matches a current finding.
 * 4. NO_LONGER_REPORTED or STILL_REPORTED from the before-and-after comparison.
 * 5. Without a comparison, STILL_REPORTED only when the audit-status check says
 *    still reported.
 *
 * A new finding gets no outcome label. An unavailable artifact gets no label
 * derived from it; the panel names the failure instead.
 */
export const evaluateOutcomes = (inputs: OutcomeInputs): OutcomeEntry[] => {
  const { current, comparison, verification, exceptions } = inputs;

  if (verification === null && comparison === null) {
    return [];
  }

  const comparisonAvailable =
    comparison?.status === "available" ? comparison : null;
  const verificationAvailable =
    verification?.status === "available" ? verification : null;
  const verificationComplete =
    verificationAvailable !== null &&
    isCompleteVerification(verificationAvailable);
  const verificationIncomplete =
    verificationAvailable !== null && !verificationComplete;

  if (verification?.status === "unavailable" && comparisonAvailable === null) {
    return [];
  }

  const candidates: Candidate[] = comparisonAvailable
    ? comparisonAvailable.entries.map((comparisonEntry) => ({
        key: comparisonEntry.key,
        name: comparisonEntry.name,
        classification: comparisonEntry.classification,
      }))
    : current.map((finding) => ({
        key: finding.key,
        name: finding.name,
        classification: undefined,
      }));

  const currentKeys = new Set(current.map((finding) => finding.key));
  const inForce = inForceExceptionKeys(exceptions);
  const rolledBack =
    verificationComplete &&
    verificationAvailable?.artifact.data.checks.resolvedTree?.state ===
      "rolled-back";
  const auditStatus = verificationComplete
    ? verificationAvailable?.artifact.data.checks.auditStatus?.state
    : undefined;

  const outcomes: OutcomeEntry[] = [];

  for (const candidate of candidates) {
    if (verificationIncomplete) {
      if (candidate.classification === "new") {
        continue;
      }

      outcomes.push(
        entry(
          candidate,
          "VERIFICATION_INCOMPLETE",
          "The verification artifact leaves at least one check or its supporting evidence unknown.",
        ),
      );
      continue;
    }

    if (
      rolledBack &&
      currentKeys.has(candidate.key) &&
      candidate.classification !== "new"
    ) {
      outcomes.push(
        entry(
          candidate,
          "ROLLED_BACK",
          "The resolved-tree check states the remediation was rolled back, and this finding is still in the current report.",
        ),
      );
      continue;
    }

    if (currentKeys.has(candidate.key) && inForce.has(candidate.key)) {
      outcomes.push(
        entry(
          candidate,
          "EXCEPTION_DOCUMENTED",
          "An in-force exception record matches this finding. The finding remains reported.",
        ),
      );
      continue;
    }

    if (candidate.classification === "no-longer-reported") {
      outcomes.push(
        entry(
          candidate,
          "NO_LONGER_REPORTED",
          "The finding is absent from the current report. This is an absence, not proof of a fix.",
        ),
      );
      continue;
    }

    if (candidate.classification === "persistent") {
      outcomes.push(
        entry(
          candidate,
          "STILL_REPORTED",
          "The finding appears in both reports.",
        ),
      );
      continue;
    }

    if (
      candidate.classification === undefined &&
      auditStatus === "still-reported" &&
      currentKeys.has(candidate.key)
    ) {
      outcomes.push(
        entry(
          candidate,
          "STILL_REPORTED",
          "The current report lists this finding and the audit-status check states still reported.",
        ),
      );
    }
  }

  return outcomes;
};

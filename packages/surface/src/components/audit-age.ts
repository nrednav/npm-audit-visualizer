const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const plural = (value: number, unit: string): string =>
  `${value} ${unit}${value === 1 ? "" : "s"}`;

/**
 * The distance between one supplied instant and the moment the page rendered.
 * Every form names its own origin, so the sentence can be read as a statement
 * about that timestamp and never as a claim about the project now. Null when
 * the instant cannot be parsed: there is nothing to measure from, and a page
 * that invented a starting point would be measuring its own ignorance.
 */
export const describeElapsed = (
  instant: string,
  now: Date,
  origin: string,
): string | null => {
  const supplied = Date.parse(instant);

  if (Number.isNaN(supplied)) {
    return null;
  }

  const elapsed = now.getTime() - supplied;

  if (elapsed < 0) {
    return `${origin} is in the future`;
  }

  if (elapsed < MINUTE) {
    return `less than a minute since ${origin}`;
  }

  if (elapsed < HOUR) {
    return `${plural(Math.floor(elapsed / MINUTE), "minute")} since ${origin}`;
  }

  if (elapsed < DAY) {
    return `${plural(Math.floor(elapsed / HOUR), "hour")} since ${origin}`;
  }

  return `${plural(Math.floor(elapsed / DAY), "day")} since ${origin}`;
};

/**
 * The audit time's own age. The origin phrase is kept as a sentence fragment so
 * the existing wording is unchanged.
 */
export const describeAge = (auditTime: string, now: Date): string | null =>
  describeElapsed(auditTime, now, "the supplied audit time");

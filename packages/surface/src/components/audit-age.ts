const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const plural = (value: number, unit: string): string =>
  `${value} ${unit}${value === 1 ? "" : "s"}`;

/**
 * The distance between a supplied audit time and the moment the page rendered.
 * Every form names its own origin, so the sentence can be read as a statement
 * about the timestamp and never as a claim that the project is unchanged. Null
 * when there is no stated time: there is nothing to measure from, and a page
 * that invented a starting point would be measuring its own ignorance.
 */
export const describeAge = (auditTime: string, now: Date): string | null => {
  const supplied = Date.parse(auditTime);

  if (Number.isNaN(supplied)) {
    return null;
  }

  const elapsed = now.getTime() - supplied;

  if (elapsed < 0) {
    return "the supplied audit time is in the future";
  }

  if (elapsed < MINUTE) {
    return "less than a minute since the supplied audit time";
  }

  if (elapsed < HOUR) {
    return `${plural(Math.floor(elapsed / MINUTE), "minute")} since the supplied audit time`;
  }

  if (elapsed < DAY) {
    return `${plural(Math.floor(elapsed / HOUR), "hour")} since the supplied audit time`;
  }

  return `${plural(Math.floor(elapsed / DAY), "day")} since the supplied audit time`;
};

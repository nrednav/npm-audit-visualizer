const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

const pad = (value: number): string => String(value).padStart(2, "0");

/**
 * A stated instant is shown in readable UTC so provenance and the exception
 * ledger use one vocabulary. The full ISO value stays in the time element's
 * datetime and title attributes; an unparseable value is returned unchanged
 * rather than replaced with a guessed time.
 */
export const readableInstant = (value: string): string => {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return value;
  }

  const month = MONTHS[date.getUTCMonth()] ?? "";

  return `${month} ${date.getUTCDate()}, ${date.getUTCFullYear()}, ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())} UTC`;
};

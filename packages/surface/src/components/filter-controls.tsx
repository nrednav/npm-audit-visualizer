import clsx from "clsx";
import type { Severity } from "src/constants";
import { SEVERITY_META } from "src/constants";

type SeverityChipProps = {
  severity: Severity;
  onClear: () => void;
};

export const SeverityChip = (props: SeverityChipProps) => {
  const { severity, onClear } = props;
  const meta = SEVERITY_META[severity];

  return (
    <button
      type="button"
      onClick={onClear}
      className="inline-flex items-center gap-2 rounded-full border px-2 py-1 text-xs font-semibold"
      style={{
        color: meta.cssColor,
        backgroundColor: meta.cssSurface,
        borderColor: meta.cssBorder,
      }}
    >
      {meta.label}
      <span aria-hidden="true" className="text-sm leading-none">
        ×
      </span>
      <span className="sr-only">. Remove filter</span>
    </button>
  );
};

type FilterChoiceChipsProps<T extends string> = {
  label: string;
  options: readonly { id: T; label: string }[];
  active: T | null;
  counts: Record<T, number>;
  onChoose: (choice: T) => void;
};

export const FilterChoiceChips = <T extends string>(
  props: FilterChoiceChipsProps<T>,
) => {
  const { label, options, active, counts, onChoose } = props;

  return (
    <fieldset className="m-0 border-0 p-0" data-filter-axis={label}>
      <legend className="sr-only">{label}</legend>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        {/* The legend names the group for assistive technology. This visible
            twin gives sighted readers the same boundary without exposing two
            copies of the label to the accessibility tree. */}
        <span
          aria-hidden="true"
          className="eyebrow shrink-0 text-ink-muted sm:w-40"
        >
          {label}
        </span>
        <div className="flex flex-wrap items-center gap-2">
          {options.map((option) => {
            const pressed = active === option.id;

            return (
              <button
                key={option.id}
                type="button"
                aria-pressed={pressed}
                onClick={() => onChoose(option.id)}
                className={clsx(
                  "inline-flex h-10 items-center gap-2 rounded-lg border px-3 text-base font-medium transition-colors",
                  pressed
                    ? "border-teal/30 bg-teal-soft text-teal"
                    : "border-line bg-surface text-ink-muted hover:border-ink/25 hover:text-ink",
                )}
              >
                {option.label}
                {/* The parentheses are static and the digits sit in a reserved
                    box, so a number crossing ten cannot change the chip's width and
                    re-wrap the row. Reserving the whole `(N)` would need a box for
                    every digit the count can reach; reserving the digits needs two. */}
                <span className={clsx("text-xs", !pressed && "text-ink-muted")}>
                  {"("}
                  <span
                    data-chip-count=""
                    className="num inline-block min-w-[2ch] text-right"
                  >
                    {counts[option.id]}
                  </span>
                  {")"}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </fieldset>
  );
};

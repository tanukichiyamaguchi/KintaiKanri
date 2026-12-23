interface SegmentedProps<T> {
  label: string;
  options: { value: T; label: string }[];
  /** まだ選んでいなければ null */
  value: T | null;
  onChange: (value: T) => void;
}

/** 見出しつきの、1 つだけ選ぶ切り替え。 */
export function Segmented<T extends string | boolean>({ label, options, value, onChange }: SegmentedProps<T>) {
  return (
    <div role="group" aria-label={label}>
      <p className="label">{label}</p>
      <div className="segmented">
        {options.map(option => (
          <button
            key={String(option.value)}
            type="button"
            aria-pressed={value === option.value}
            onClick={() => onChange(option.value)}
            className="segmented-item !min-h-10"
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

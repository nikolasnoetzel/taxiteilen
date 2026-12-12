// Small native form controls for the settlement card (spec F.10): real radio
// inputs and text inputs, 44 px targets, 20 px amount font, labels everywhere.
import { useId, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export function ChoiceChips<T extends string>({
  legend,
  value,
  options,
  onChange,
  name,
  className,
}: {
  legend: ReactNode;
  value: NoInfer<T> | null;
  options: readonly { value: T; label: string }[];
  onChange: (value: NoInfer<T>) => void;
  name?: string;
  className?: string;
}) {
  const auto = useId();
  const group = name ?? auto;
  return (
    <fieldset className={cn("space-y-2", className)}>
      <legend className="mb-2 text-sm font-semibold">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => {
          const id = `${group}-${o.value}`;
          const checked = value === o.value;
          return (
            <label
              key={o.value}
              htmlFor={id}
              className={cn(
                "flex min-h-11 cursor-pointer items-center rounded-full border px-4 text-sm font-semibold transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-2",
                checked ? "border-foreground bg-foreground text-background" : "border-border hover:border-foreground/40",
              )}
            >
              <input
                id={id}
                type="radio"
                name={group}
                value={o.value}
                checked={checked}
                onChange={() => onChange(o.value)}
                className="sr-only"
              />
              {o.label}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/** Native decimal input with a € suffix (F.4 step 4): no custom keypad. */
export function EuroInput({
  id,
  label,
  value,
  onChange,
  hint,
  invalid,
  error,
  large = true,
  enterKeyHint = "next",
}: {
  id: string;
  label: ReactNode;
  value: string;
  onChange: (value: string) => void;
  hint?: ReactNode;
  invalid?: boolean;
  /** shown under the field and announced with it; marks the field invalid */
  error?: string | null;
  large?: boolean;
  enterKeyHint?: "next" | "done";
}) {
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(" ") || undefined;
  const isInvalid = Boolean(invalid || error);
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          enterKeyHint={enterKeyHint}
          value={value}
          aria-invalid={isInvalid || undefined}
          aria-describedby={describedBy}
          onChange={(e) => onChange(e.target.value)}
          className={cn(
            "h-12 w-full rounded-xl border border-input bg-background pl-3 pr-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            large ? "text-[20px] font-semibold" : "text-base",
            isInvalid && "border-destructive",
          )}
        />
        <span aria-hidden className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground">
          €
        </span>
      </div>
      {error && (
        <p id={errorId} className="text-xs font-semibold leading-relaxed text-destructive">
          {error}
        </p>
      )}
      {hint && (
        <p id={hintId} className="text-xs leading-relaxed text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  );
}

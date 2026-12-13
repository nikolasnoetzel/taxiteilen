import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * A real <table> with <caption> that stays readable at 390 px: below `md`
 * every row becomes a card (row header on top, each cell with its column
 * label), from `md` up it is a plain table. Pure CSS, so it reads the same
 * without JavaScript. The explicit ARIA roles keep the table semantics for
 * screen readers while the rows are display:block (Safari drops them
 * otherwise).
 */
export interface StackColumn {
  /** Column header, also printed as the cell label on phones. */
  label: string;
  /** Extra classes for the header and the cells of this column (desktop). */
  className?: string;
}

export interface StackRow {
  key: string;
  /** Row header (th scope="row"): the first column. */
  head: ReactNode;
  /** One cell per entry in `columns` (after the row header column). */
  cells: ReactNode[];
  /**
   * Instead of `cells`: one cell spanning all columns, e.g. "wird geprüft"
   * for a row whose figures are not shown. Keeps the phone card short.
   */
  span?: ReactNode;
}

export function ResponsiveTable({
  caption,
  headLabel,
  headClassName,
  columns,
  rows,
  className,
}: {
  caption: ReactNode;
  /** Header of the row-header column. */
  headLabel: string;
  /** Extra classes for the row-header column (desktop width). */
  headClassName?: string;
  columns: StackColumn[];
  rows: StackRow[];
  className?: string;
}) {
  return (
    <div className={cn("md:overflow-hidden md:rounded-2xl md:border md:border-border/70 md:bg-card md:shadow-lift", className)}>
      <table role="table" className="w-full border-collapse text-left text-[15px] leading-relaxed max-md:block">
        <caption className="pb-3 text-left text-sm text-muted-foreground max-md:block md:border-b md:border-border/70 md:px-5 md:py-3.5">
          {caption}
        </caption>
        <thead role="rowgroup" className="max-md:sr-only">
          <tr role="row" className="border-b border-border/70 bg-secondary/40">
            <th role="columnheader" scope="col" className={cn("px-5 py-3 text-[13px] font-semibold text-muted-foreground", headClassName)}>
              {headLabel}
            </th>
            {columns.map((c) => (
              <th
                key={c.label}
                role="columnheader"
                scope="col"
                className={cn("px-5 py-3 text-[13px] font-semibold text-muted-foreground", c.className)}
              >
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup" className="max-md:block max-md:space-y-3">
          {rows.map((r) => (
            <tr
              role="row"
              key={r.key}
              className="align-top max-md:block max-md:rounded-2xl max-md:border max-md:border-border/70 max-md:bg-card max-md:p-4 max-md:shadow-lift md:border-b md:border-border/60 md:last:border-b-0"
            >
              <th role="rowheader" scope="row" className="font-semibold max-md:block md:px-5 md:py-4">
                {r.head}
              </th>
              {r.span !== undefined ? (
                <td role="cell" colSpan={columns.length} className="max-md:mt-2 max-md:block md:px-5 md:py-4">
                  {r.span}
                </td>
              ) : (
                r.cells.map((cell, i) => {
                  // An empty cell gets no phone label and no divider: a bare
                  // "Fahrzeit" heading over nothing reads like missing data.
                  const empty = cell === null || cell === undefined || cell === "" || cell === false;
                  return (
                    <td
                      role="cell"
                      key={columns[i]?.label ?? i}
                      data-label={empty ? undefined : columns[i]?.label}
                      className={cn(
                        "max-md:block md:px-5 md:py-4",
                        empty
                          ? "max-md:hidden"
                          : [
                              "max-md:mt-3 max-md:border-t max-md:border-border/60 max-md:pt-3",
                              "max-md:before:mb-0.5 max-md:before:block max-md:before:text-[13px] max-md:before:font-medium max-md:before:text-muted-foreground max-md:before:content-[attr(data-label)]",
                            ],
                        columns[i]?.className,
                      )}
                    >
                      {cell}
                    </td>
                  );
                })
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// The "back from Checkout" moment on the ride page: payment received → the
// seat is being confirmed → "Du bist dabei". Presentation only — RideDetail
// decides the phase (and how long "confirming" stays on screen).
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Clock } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * confirming: payment is in, the webhook hasn't activated the seat yet (or the
 *             minimum display time is still running).
 * slow:       polling gave up; the seat will still be confirmed by e-mail.
 * confirmed:  the seat is active.
 */
export type SeatPhase = "confirming" | "slow" | "confirmed";

const EASE_OUT = [0.22, 1, 0.36, 1] as const;

/** Spinner ring → green disc with a check that draws in. */
export function SeatStatusIcon({ phase, className }: { phase: SeatPhase; className?: string }) {
  const reduce = useReducedMotion();
  return (
    <span aria-hidden="true" className={cn("relative block shrink-0", className)}>
      <AnimatePresence initial={false}>
        {phase === "confirmed" ? (
          <motion.svg key="confirmed" viewBox="0 0 40 40" className="absolute inset-0 h-full w-full">
            <motion.circle
              cx={20}
              cy={20}
              r={20}
              className="fill-success"
              initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.55 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: reduce ? 0.2 : 0.4, ease: EASE_OUT }}
            />
            <motion.path
              d="M12.5 20.5 17.6 25.6 27.5 15"
              fill="none"
              className="stroke-success-foreground"
              strokeWidth={3}
              strokeLinecap="round"
              strokeLinejoin="round"
              initial={reduce ? { opacity: 0 } : { pathLength: 0, opacity: 0 }}
              animate={{ pathLength: 1, opacity: 1 }}
              transition={
                reduce
                  ? { duration: 0.2 }
                  : {
                      pathLength: { duration: 0.4, delay: 0.2, ease: [0.65, 0, 0.35, 1] },
                      opacity: { duration: 0.01, delay: 0.2 },
                    }
              }
            />
          </motion.svg>
        ) : phase === "confirming" ? (
          <motion.span key="confirming" className="absolute inset-0" exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
            {/* Calm, slow ring; static for reduced motion (the text says what's happening) */}
            <svg viewBox="0 0 40 40" className="h-full w-full animate-spin [animation-duration:1.6s] motion-reduce:animate-none">
              <circle cx={20} cy={20} r={18} fill="none" className="stroke-border" strokeWidth={2.5} />
              <circle
                cx={20}
                cy={20}
                r={18}
                fill="none"
                className="stroke-foreground"
                strokeWidth={2.5}
                strokeLinecap="round"
                strokeDasharray="30 200"
              />
            </svg>
          </motion.span>
        ) : (
          <motion.span
            key="slow"
            className="absolute inset-0 grid place-items-center rounded-full bg-secondary"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
          >
            <Clock className="h-[45%] w-[45%] text-muted-foreground" />
          </motion.span>
        )}
      </AnimatePresence>
    </span>
  );
}

interface SeatConfirmationProps {
  phase: SeatPhase;
  /** Departure is still ≥ 24 h away: free cancellation is part of "what happens next". */
  freeCancel: boolean;
  /** card: the booking card (full text); bar: the sticky mobile bar (short text). */
  variant?: "card" | "bar";
  className?: string;
}

function texts(phase: SeatPhase, freeCancel: boolean, variant: "card" | "bar") {
  if (phase === "confirmed") {
    return {
      title: "Du bist dabei",
      line:
        variant === "bar"
          ? "Die Bestätigung kommt per E-Mail."
          : `Deine Bestätigung ist per E-Mail unterwegs.${
              freeCancel ? " Kostenlos stornieren kannst du bis 24 Stunden vor Abfahrt." : ""
            }`,
    };
  }
  if (phase === "slow") {
    return {
      title: "Zahlung eingegangen",
      line:
        variant === "bar"
          ? "Die Bestätigung dauert etwas länger — du bekommst eine E-Mail."
          : "Die Bestätigung dauert etwas länger — du bekommst eine E-Mail, sobald dein Platz bestätigt ist.",
    };
  }
  return { title: "Zahlung eingegangen", line: "Wir bestätigen deinen Platz …" };
}

export function SeatConfirmation({ phase, freeCancel, variant = "card", className }: SeatConfirmationProps) {
  const reduce = useReducedMotion();
  const { title, line } = texts(phase, freeCancel, variant);
  const bar = variant === "bar";
  return (
    // relative: anchor for the outgoing text, which popLayout takes out of the flow
    // so the new text takes its place at once (no empty gap, no height jump)
    <div className={cn("relative flex gap-3", bar ? "min-h-12 items-center" : "items-start gap-3.5", className)}>
      <SeatStatusIcon phase={phase} className={bar ? "h-9 w-9" : "h-11 w-11"} />
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.div
          key={phase}
          className={cn("min-w-0 flex-1", !bar && "pt-0.5")}
          initial={{ opacity: 0, y: reduce ? 0 : 6 }}
          animate={{ opacity: 1, y: 0, transition: { duration: 0.35, delay: 0.12, ease: EASE_OUT } }}
          exit={{ opacity: 0, transition: { duration: 0.12 } }}
        >
          <p
            className={cn(
              "text-foreground",
              bar ? "text-[15px] font-semibold leading-tight" : "font-display text-lg font-bold leading-tight tracking-tight"
            )}
          >
            {title}
          </p>
          <p className={cn("text-muted-foreground", bar ? "mt-0.5 text-[13px] leading-snug" : "mt-1 text-sm")}>{line}</p>
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

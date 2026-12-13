// Frontend re-export of the canonical receipt-settlement logic (single source
// of truth, shared with the edge functions): money math (spec A), states and
// timers (B), checks, auto-approval and objection recommendations (G).
export * from "../../supabase/functions/_shared/settlement";

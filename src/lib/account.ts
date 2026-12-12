// Frontend re-export of the "Mein Konto" rules (single source of truth, shared
// with the edge functions and mirrored in migration 20261213100000_account).
export {
  DELETION_BLOCKER_MESSAGES,
  EMAIL_CHANGE_CODE_LENGTH,
  EMAIL_CHANGE_CODE_TTL_MINUTES,
  normalizeEmailChangeCode,
  normalizePhone,
  OPTIONAL_MAIL_LABELS,
  PHONE_VISIBLE_HOURS_AFTER,
  PHONE_VISIBLE_HOURS_BEFORE,
  phoneVisibility,
  phoneWindow,
  type DeletionBlocker,
  type OptionalMailLabel,
  type PhoneVisibility,
} from "../../supabase/functions/_shared/account";

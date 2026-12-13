import { useState } from "react";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import { useUpdateMyProfile } from "@/hooks/use-account";
import { useMyRides } from "@/hooks/use-rides";
import { useSettlementConfig } from "@/hooks/use-settlement";
import { alwaysSentMailText, optionalMailList, profileUpdateErrorText, receiptMailsApply } from "@/lib/konto";
import { KontoSection } from "./KontoSection";

/**
 * Mein Konto → Benachrichtigungen: profiles.reminder_emails. Only the mails in
 * OPTIONAL_MAIL_LABELS follow it (enqueueEmail); everything about money and
 * the ride itself always goes out.
 */
export function NotificationsSection({ reminderEmails }: { reminderEmails: boolean }) {
  const update = useUpdateMyProfile();
  // Receipt-ride mails are named while that model is on, or while one of the
  // user's receipt rides still runs after it was switched off
  const { data: settlement } = useSettlementConfig();
  const { data: rides } = useMyRides();
  const receiptRides = receiptMailsApply(settlement?.receiptModelEnabled === true, rides ?? []);
  // Shown at once; set back if saving fails
  const [checked, setChecked] = useState(reminderEmails);

  const toggle = async (next: boolean) => {
    setChecked(next);
    try {
      await update.mutateAsync({ reminder_emails: next });
      toast.success(next ? "Erinnerungen sind wieder an." : "Erinnerungen sind aus.");
    } catch (err) {
      setChecked(!next);
      toast.error(profileUpdateErrorText(err as { code?: string; message?: string }));
    }
  };

  return (
    <KontoSection id="benachrichtigungen" title="Benachrichtigungen">
      {/* The whole row is the tap target (the switch itself is only 24 px high) */}
      <div className="flex min-h-11 items-start justify-between gap-4">
        <label htmlFor="konto-reminders" className="min-w-0 flex-1 cursor-pointer py-2.5">
          <span className="block text-base font-semibold">Erinnerungen und Hinweise per E-Mail</span>
        </label>
        <Switch
          id="konto-reminders"
          className="mt-2.5"
          checked={checked}
          disabled={update.isPending}
          onCheckedChange={(v) => void toggle(v)}
          aria-describedby="konto-reminders-hint"
        />
      </div>
      <div id="konto-reminders-hint" className="mt-1 text-sm leading-relaxed text-muted-foreground">
        <p>Dazu gehören:</p>
        <ul className="mt-1 list-disc space-y-1 pl-5">
          {optionalMailList({ receiptRides }).map((text) => (
            <li key={text}>{text}</li>
          ))}
        </ul>
        <p className="mt-3">{alwaysSentMailText({ receiptRides })}</p>
      </div>
    </KontoSection>
  );
}

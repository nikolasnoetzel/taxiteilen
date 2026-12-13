import { useId, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useUpdateMyProfile } from "@/hooks/use-account";
import type { MyAccountRow } from "@/integrations/supabase/types";
import { PHONE_VISIBLE_HOURS_AFTER, PHONE_VISIBLE_HOURS_BEFORE } from "@/lib/account";
import {
  checkName,
  formatPersonalPhone,
  INVALID_PHONE_TEXT,
  NAME_MAX_LENGTH,
  profileUpdateErrorText,
  publicName,
  readPhoneInput,
} from "@/lib/konto";
import { FormError, KontoBlock, KontoSection } from "./KontoSection";

/**
 * Mein Konto → Persönliches: name and optional mobile number. Each form is
 * keyed by its own saved value, so saving (or a refetch of) one field starts
 * that field afresh without throwing away an unsaved edit in the other one.
 */
export function PersonalSection({ account }: { account: MyAccountRow }) {
  return (
    <KontoSection id="persoenliches" title="Persönliches">
      <NameForm key={`name:${account.full_name ?? ""}`} saved={account.full_name ?? ""} />
      <PhoneForm key={`phone:${account.phone ?? ""}`} saved={account.phone} />
    </KontoSection>
  );
}

function NameForm({ saved }: { saved: string }) {
  const update = useUpdateMyProfile();
  const errorId = useId();
  const [name, setName] = useState(saved);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const checked = checkName(name);
  const unchanged = checked.name === saved;
  const preview = publicName(checked.error ? saved : checked.name);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (checked.error) {
      setError(checked.error);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await update.mutateAsync({ full_name: checked.name });
      toast.success("Name gespeichert.");
    } catch (err) {
      setError(profileUpdateErrorText(err as { code?: string; message?: string }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <KontoBlock>
      <form onSubmit={save} noValidate className="space-y-2">
        <Label htmlFor="konto-name">Vor- und Nachname</Label>
        <Input
          id="konto-name"
          autoComplete="name"
          autoCapitalize="words"
          enterKeyHint="done"
          value={name}
          maxLength={NAME_MAX_LENGTH}
          onChange={(e) => {
            setName(e.target.value);
            setError(null);
          }}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${errorId} konto-name-hint` : "konto-name-hint"}
        />
        <FormError id={errorId}>{error}</FormError>
        <p id="konto-name-hint" className="text-sm leading-relaxed text-muted-foreground">
          {preview ? (
            <>
              So zeigen wir dich den anderen in einer Fahrt:{" "}
              <strong className="whitespace-nowrap font-semibold text-foreground">{preview}</strong> (Vorname und erster Buchstabe
              des Nachnamens)
            </>
          ) : (
            "In einer Fahrt zeigen wir den anderen deinen Vornamen und den ersten Buchstaben deines Nachnamens."
          )}
        </p>
        <Button type="submit" variant="outline" className="w-full sm:w-auto" disabled={busy || unchanged}>
          {busy && <Loader2 className="animate-spin" />}
          Name speichern
        </Button>
      </form>
    </KontoBlock>
  );
}

function PhoneForm({ saved }: { saved: string | null }) {
  const update = useUpdateMyProfile();
  const errorId = useId();
  const [phone, setPhone] = useState(saved ? formatPersonalPhone(saved) : "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const input = readPhoneInput(phone);
  const next = input.kind === "valid" ? input.e164 : input.kind === "empty" ? null : undefined;
  const unchanged = next !== undefined && next === (saved ?? null);

  const store = async (value: string | null) => {
    setBusy(true);
    setError(null);
    try {
      await update.mutateAsync({ phone: value });
      if (value) setPhone(formatPersonalPhone(value));
      else setPhone("");
      toast.success(value ? "Handynummer gespeichert." : "Handynummer entfernt.");
    } catch (err) {
      setError(profileUpdateErrorText(err as { code?: string; message?: string }));
    } finally {
      setBusy(false);
    }
  };

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    if (next === undefined) {
      setError(INVALID_PHONE_TEXT);
      return;
    }
    void store(next);
  };

  return (
    <KontoBlock>
      <form onSubmit={save} noValidate className="space-y-2">
        <Label htmlFor="konto-phone">
          Handynummer <span className="font-normal text-muted-foreground">(optional)</span>
        </Label>
        <Input
          id="konto-phone"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          enterKeyHint="done"
          placeholder="0171 1234567"
          maxLength={30}
          value={phone}
          onChange={(e) => {
            setPhone(e.target.value);
            setError(null);
          }}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${errorId} konto-phone-hint` : "konto-phone-hint"}
        />
        <FormError id={errorId}>{error}</FormError>
        <p id="konto-phone-hint" className="text-sm leading-relaxed text-muted-foreground">
          Damit ihr euch am Treffpunkt erreicht. Deine Nummer sehen nur die bestätigten Mitfahrenden derselben
          Fahrt, und zwar ab {PHONE_VISIBLE_HOURS_BEFORE} Stunden vor der Abfahrt bis {PHONE_VISIBLE_HOURS_AFTER}{" "}
          Stunden danach. Sonst sieht sie niemand.
        </p>
        <div className="flex flex-col gap-2 pt-1 sm:flex-row">
          <Button type="submit" variant="outline" className="w-full sm:w-auto" disabled={busy || unchanged}>
            {busy && <Loader2 className="animate-spin" />}
            Nummer speichern
          </Button>
          {saved && (
            <Button
              type="button"
              variant="ghost"
              className="w-full text-muted-foreground sm:w-auto"
              disabled={busy}
              onClick={() => void store(null)}
            >
              Nummer entfernen
            </Button>
          )}
        </div>
      </form>
    </KontoBlock>
  );
}

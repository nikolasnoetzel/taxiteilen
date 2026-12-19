// Admin-Arbeitsplatz: offene Disputes sichten und entscheiden (P7/P8).
// Zugriff nur mit profiles.is_admin — serverseitig erzwingen die Edge
// Functions das ohnehin, die Seite ist nur die Bedienoberfläche.
import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, CreditCard, RotateCcw, ShieldX } from "lucide-react";
import { toast } from "sonner";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/contexts/AuthContext";
import { useProfile } from "@/hooks/use-profile";
import { api, type AdminDispute } from "@/lib/api";
import { formatEuro, formatDepartureLong } from "@/lib/format";
import { AdminReceipts, useAdminReceiptCount } from "@/components/settlement/AdminReceipts";
import { AdminTopups, useAdminTopups } from "@/components/settlement/AdminTopups";
import { AdminMoneyWaits } from "@/components/settlement/AdminMoneyWaits";
import { AdminEmailComplaints } from "@/components/settlement/AdminEmailComplaints";
import { useSettlementConfig } from "@/hooks/use-settlement";
import { AdminModeration, useAdminChatReports } from "@/components/moderation/AdminModeration";

type DisputeKind = "user" | "stripe_chargeback" | "stripe_partial_refund";

/**
 * Who opened the case. Same rule as resolve-dispute: the source column when
 * it says so, otherwise the reason prefix stripe-webhook writes (works with
 * and without the dispute_integrity migration).
 */
function disputeKind(dispute: AdminDispute["dispute"]): DisputeKind {
  if (dispute.source && dispute.source !== "user") return dispute.source;
  if (dispute.reason.startsWith("Stripe chargeback (")) return "stripe_chargeback";
  if (dispute.reason.startsWith("Stripe-Teilerstattung (")) return "stripe_partial_refund";
  return "user";
}

const KIND_LABEL: Record<DisputeKind, string | null> = {
  user: null,
  stripe_chargeback: "Kartenrückbuchung (automatisch angelegt)",
  stripe_partial_refund: "Teilerstattung im Stripe-Dashboard (automatisch angelegt)",
};

type ResolutionKey = "resolved_payout" | "resolved_refund" | "resolved_dissolve" | "resolved_chargeback_lost";

/**
 * Which decisions a case offers. Card chargebacks: Stripe refuses refunds of
 * a disputed charge, so resolve-dispute only accepts "Auszahlung freigeben"
 * (won, or the platform carries the loss) and "Rückbuchung verloren".
 */
function resolutionsFor(kind: DisputeKind) {
  const all = [
    {
      key: "resolved_payout" as ResolutionKey,
      label: "Auszahlung freigeben",
      icon: CheckCircle2,
      hint:
        kind === "stripe_chargeback"
          ? "Rückbuchung gewonnen oder Verlust übernommen: cron-payout zahlt den Anteil normal aus."
          : "Meldung unbegründet: cron-payout läuft normal weiter.",
      show: true,
    },
    {
      key: "resolved_refund" as ResolutionKey,
      label: kind === "user" ? "Melder erstatten" : "Mitfahrer erstatten",
      icon: RotateCcw,
      hint:
        kind === "stripe_partial_refund"
          ? "Der Restbetrag der Zahlung wird an den Mitfahrer erstattet, sein Anteil nicht ausgezahlt."
          : "Nur die Zahlung des Melders wird zurückerstattet.",
      show: kind !== "stripe_chargeback",
    },
    {
      key: "resolved_dissolve" as ResolutionKey,
      label: "Fahrt auflösen",
      icon: ShieldX,
      hint: "P7: ALLE Zahlungen der Gruppe werden erstattet, die Fahrt wird storniert.",
      show: kind !== "stripe_chargeback",
    },
    {
      key: "resolved_chargeback_lost" as ResolutionKey,
      label: "Rückbuchung verloren",
      icon: CreditCard,
      hint:
        "Die Bank hat dem Mitfahrer das Geld zurückgegeben: sein Anteil wird nie ausgezahlt. " +
        "Geht erst, wenn Stripe die Rückbuchung als verloren führt.",
      show: kind === "stripe_chargeback",
    },
  ];
  return all.filter((r) => r.show);
}

/** Toast after a decision; mentions refunds that are still on their way. */
function resolvedText(result: { refunds_pending?: number; chargeback_pending?: number }): string {
  const parts = ["Fall entschieden."];
  if (result.refunds_pending) {
    parts.push(
      `${result.refunds_pending} Erstattung(en) haben gerade nicht geklappt. Die Auszahlungs-Routine holt sie automatisch nach.`,
    );
  }
  if (result.chargeback_pending) {
    parts.push(
      `Bei ${result.chargeback_pending} Zahlung(en) läuft eine Kartenrückbuchung, dort entscheidet die Bank.`,
    );
  }
  return parts.join(" ");
}

const DisputeCard = ({ item, onDone }: { item: AdminDispute; onDone: () => void }) => {
  const [busy, setBusy] = useState<string | null>(null);
  const [strikeInitiator, setStrikeInitiator] = useState(false);
  const [note, setNote] = useState("");

  const kind = disputeKind(item.dispute);
  const resolutions = resolutionsFor(kind);
  const canDissolve = resolutions.some((r) => r.key === "resolved_dissolve");
  // AGB § 9 Abs. 3: reporter and initiator get the decision with its reasons
  const noteText = note.replace(/\s+/g, " ").trim();
  const noteMissing = kind === "user" && noteText.length < 5;

  const resolve = async (resolution: ResolutionKey) => {
    setBusy(resolution);
    try {
      const result = await api.resolveDispute({
        dispute_id: item.dispute.id,
        resolution,
        note: noteText || undefined,
        strike_initiator: resolution === "resolved_dissolve" ? strikeInitiator : undefined,
      });
      toast.success(resolvedText(result));
      onDone();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unbekannter Fehler");
    } finally {
      setBusy(null);
    }
  };

  // Money still on the platform account (HELD_STATUSES in _shared/money.ts)
  const heldPayments = item.payments.filter((p) => ["paid", "retained", "transfer_failed"].includes(p.status));
  const paidTotal = heldPayments.reduce((sum, p) => sum + p.amount_cents, 0);

  return (
    <Card className="min-w-0">
      <CardHeader className="p-5 pb-3 sm:p-6 sm:pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="min-w-0 break-words font-display text-lg leading-snug sm:leading-none">{item.routeName}</CardTitle>
          <span className="text-xs text-muted-foreground">
            gemeldet am {formatDepartureLong(item.dispute.created_at)}
          </span>
        </div>
        {item.group && (
          <p className="text-sm text-muted-foreground">
            Abfahrt {formatDepartureLong(item.group.departure_at)} · Gruppenstatus „{item.group.status}"
          </p>
        )}
      </CardHeader>
      <CardContent className="space-y-4 p-5 pt-0 sm:p-6 sm:pt-0">
        <div className="rounded-lg bg-muted/60 p-3 text-sm">
          {KIND_LABEL[kind] && (
            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-foreground">{KIND_LABEL[kind]}</p>
          )}
          <p className="mb-1 font-medium text-foreground [overflow-wrap:anywhere]">
            {/* Stripe cases: raised_by is the affected rider, nobody reported anything */}
            {kind !== "user" && "Betroffener Mitfahrer: "}
            {item.reporter?.name ?? "Unbekannt"}
            {kind === "user" && (item.reporter?.is_initiator ? " (Initiator)" : " (Mitfahrer)")}
            {item.reporter?.email ? ` · ${item.reporter.email}` : ""}
          </p>
          <p className="break-words text-muted-foreground">„{item.dispute.reason}"</p>
        </div>

        <p className="text-sm text-muted-foreground">
          Eingefrorenes Geld:{" "}
          <strong className="text-foreground">{formatEuro(paidTotal)}</strong>{" "}
          aus {heldPayments.length} Zahlung(en)
        </p>

        {kind === "stripe_chargeback" && (
          <p className="text-sm text-muted-foreground">
            Bei einer Kartenrückbuchung entscheidet die Bank, erstatten oder auflösen geht hier nicht. Führt Stripe sie
            als verloren: „Rückbuchung verloren“. Gewonnen, oder trägt die Plattform den Verlust: „Auszahlung freigeben“.
          </p>
        )}

        <div className="space-y-1">
          <Label htmlFor={`dispute-note-${item.dispute.id}`}>
            Begründung{kind === "user" ? "" : " (optional)"}
          </Label>
          <Textarea
            id={`dispute-note-${item.dispute.id}`}
            value={note}
            maxLength={1000}
            placeholder="Was hast du festgestellt? Ohne Namen, E-Mail-Adressen oder Telefonnummern."
            onChange={(e) => setNote(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            {kind === "user"
              ? "Geht wörtlich per E-Mail an den Meldenden und den Initiator (AGB § 9 Abs. 3). Mindestens 5 Zeichen."
              : "Geht wörtlich per E-Mail an den Initiator."}
          </p>
        </div>

        {/* Phones: one full-width 44px button per decision; sm+: the original inline row */}
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          {resolutions.map(({ key, label, icon: Icon, hint }) => (
            <Button
              key={key}
              variant={key === "resolved_payout" ? "default" : "outline"}
              size="sm"
              className="h-11 w-full sm:w-auto md:h-9"
              disabled={busy !== null || noteMissing}
              onClick={() => resolve(key)}
              title={hint}
            >
              <Icon className="mr-1.5 h-4 w-4" />
              {busy === key ? "Wird ausgeführt…" : label}
            </Button>
          ))}
          {canDissolve && (
            <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm text-muted-foreground sm:ml-1 sm:min-h-0 sm:gap-2 sm:text-xs">
              <Checkbox
                checked={strikeInitiator}
                onCheckedChange={(v) => setStrikeInitiator(v === true)}
              />
              Beim Auflösen: Verwarnung für den Initiator (nicht erschienen)
            </label>
          )}
        </div>
      </CardContent>
    </Card>
  );
};

const Admin = () => {
  const { user, loading } = useAuth();
  const { data: profile, isLoading: profileLoading } = useProfile();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!loading && !user) navigate("/auth", { replace: true });
    if (!profileLoading && profile && !profile.is_admin) navigate("/", { replace: true });
  }, [loading, user, profileLoading, profile, navigate]);

  const { data, isLoading, error } = useQuery({
    queryKey: ["admin-disputes"],
    enabled: Boolean(profile?.is_admin),
    queryFn: () => api.adminListDisputes(),
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["admin-disputes"] });
  const disputes = data?.disputes ?? [];
  // Tab "Belege" (F.7): only once receipt settlement is switched on or a case exists
  const { data: settlementConfig } = useSettlementConfig(Boolean(profile?.is_admin));
  const { data: receiptCount } = useAdminReceiptCount(Boolean(profile?.is_admin));
  const showTabs = settlementConfig?.receiptModelEnabled === true || (receiptCount ?? 0) > 0;
  // Tab "Nachzahlungen" (D2.D4): only when there is an open top-up
  const { data: topups } = useAdminTopups(Boolean(profile?.is_admin) && showTabs);
  const topupCount = topups?.length ?? 0;
  // Tab "Moderation" (AGB § 11, § 12): always there; the moderation alert
  // mails link to /admin?tab=moderation.
  const [searchParams] = useSearchParams();
  const [tab, setTab] = useState<"cases" | "receipts" | "topups" | "moderation">(
    searchParams.get("tab") === "moderation" ? "moderation" : "cases",
  );
  const { data: chatReports } = useAdminChatReports(Boolean(profile?.is_admin));
  const reportCount = chatReports?.length ?? 0;

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <Navbar />
      <main className="container flex-1 py-8 md:px-4 md:py-10">
        <div className="mb-6 flex items-center gap-3">
          <AlertTriangle className="h-6 w-6 shrink-0 text-accent" />
          <div>
            <h1 className="font-display text-2xl font-bold">Offene Fälle</h1>
            <p className="text-sm text-muted-foreground">
              Jeder offene Fall pausiert die Auszahlung seiner ganzen Gruppe.
            </p>
          </div>
        </div>

        <div className="mb-6 flex flex-wrap gap-2" role="tablist" aria-label="Bereich">
          <Button
            role="tab"
            aria-selected={tab === "cases"}
            variant={tab === "cases" ? "default" : "outline"}
            className="h-11"
            onClick={() => setTab("cases")}
          >
            Fälle ({disputes.length})
          </Button>
          {showTabs && (
            <Button
              role="tab"
              aria-selected={tab === "receipts"}
              variant={tab === "receipts" ? "default" : "outline"}
              className="h-11"
              onClick={() => setTab("receipts")}
            >
              Belege ({receiptCount ?? 0})
            </Button>
          )}
          {showTabs && topupCount > 0 && (
            <Button
              role="tab"
              aria-selected={tab === "topups"}
              variant={tab === "topups" ? "default" : "outline"}
              className="h-11"
              onClick={() => setTab("topups")}
            >
              Nachzahlungen ({topupCount})
            </Button>
          )}
          <Button
            role="tab"
            aria-selected={tab === "moderation"}
            variant={tab === "moderation" ? "default" : "outline"}
            className="h-11"
            onClick={() => setTab("moderation")}
          >
            Moderation ({reportCount})
          </Button>
        </div>
        {tab === "moderation" ? (
          <AdminModeration />
        ) : showTabs && tab === "topups" ? (
          <AdminTopups />
        ) : showTabs && tab === "receipts" ? (
          <div className="space-y-5">
            <AdminMoneyWaits />
            <AdminReceipts />
          </div>
        ) : (
          <div className="space-y-8">
            {isLoading || profileLoading ? (
              <p className="py-12 text-center text-muted-foreground">Fälle werden geladen…</p>
            ) : error ? (
              <p className="py-12 text-center text-destructive">
                {error instanceof Error ? error.message : "Fälle konnten nicht geladen werden."}
              </p>
            ) : disputes.length === 0 ? (
              <div className="py-16 text-center">
                <CheckCircle2 className="mx-auto mb-3 h-10 w-10 text-success" />
                <p className="font-medium text-foreground">Keine offenen Fälle.</p>
                <p className="text-sm text-muted-foreground">Alle Auszahlungen laufen automatisch.</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {disputes.map((item) => (
                  <DisputeCard key={item.dispute.id} item={item} onDone={refresh} />
                ))}
              </div>
            )}
            {profile?.is_admin && <AdminEmailComplaints />}
          </div>
        )}
      </main>
      <Footer />
    </div>
  );
};

export default Admin;

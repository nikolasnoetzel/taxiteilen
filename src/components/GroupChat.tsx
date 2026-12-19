import { useState, useRef, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { MessageCircle, Send, ExternalLink, ChevronDown, ChevronUp, Flag } from "lucide-react";
import { toast } from "sonner";
import { useChatMessages, useSendMessage } from "@/hooks/use-chat";
import { useAuth } from "@/contexts/AuthContext";
import { publicName } from "@/lib/konto";
import { CHAT_COUNTER_FROM, CHAT_MAX_LENGTH, chatCharsLeft, chatMessageError, isRemovedChatMessage } from "@/lib/chat";
import { ReportMessageDialog } from "@/components/ReportMessageDialog";

interface GroupChatProps {
  rideGroupId: string;
  routeName: string;
}

const GroupChat = ({ rideGroupId, routeName }: GroupChatProps) => {
  const { user } = useAuth();
  const { data: messages = [], isLoading } = useChatMessages(rideGroupId);
  const sendMessage = useSendMessage(rideGroupId);
  const [input, setInput] = useState("");
  const [isOpen, setIsOpen] = useState(false);
  const [reporting, setReporting] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // Auto-scroll on new messages. Scroll only the message list itself —
  // scrollIntoView would also yank the whole page on phones whenever a
  // message arrives while you are reading something else.
  useEffect(() => {
    const list = listRef.current;
    if (isOpen && list) {
      list.scrollTo({ top: list.scrollHeight, behavior: "smooth" });
    }
  }, [messages, isOpen]);

  const handleSend = () => {
    const trimmed = input.trim();
    if (!trimmed) return;
    const invalid = chatMessageError(trimmed);
    if (invalid) {
      toast.error(invalid);
      return;
    }
    setInput("");
    sendMessage.mutate(trimmed, {
      onError: () => {
        // Nachricht nicht still verlieren: Eingabe wiederherstellen + Feedback
        setInput(trimmed);
        toast.error("Nachricht konnte nicht gesendet werden. Bitte versuch es erneut.");
      },
    });
  };
  const charsLeft = chatCharsLeft(input);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const whatsappLink = `https://wa.me/?text=${encodeURIComponent(
    `Hey! Lass uns das Taxi teilen für ${routeName}. Wann bist du am Flughafen?`
  )}`;

  const formatTime = (dateStr: string) => {
    const d = new Date(dateStr);
    return d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
  };

  const getInitials = (name: string | null) => {
    if (!name) return "?";
    return name
      .split(" ")
      .map((n) => n.charAt(0))
      .join("")
      .toUpperCase()
      .slice(0, 2);
  };

  return (
    <div ref={rootRef} className="rounded-xl border border-border bg-card overflow-hidden">
      {/* Header - always visible */}
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        aria-expanded={isOpen}
        className="flex w-full items-center justify-between p-4 text-left transition-colors hover:bg-muted/50"
      >
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-primary/10">
            <MessageCircle className="h-4.5 w-4.5 text-primary" />
          </div>
          <div>
            <span className="font-display font-semibold text-card-foreground">Gruppen-Chat</span>
            {messages.length > 0 && (
              <span className="ml-2 rounded-full bg-primary px-2 py-0.5 text-xs font-medium text-primary-foreground">
                {messages.length}
              </span>
            )}
          </div>
        </div>
        {isOpen ? (
          <ChevronUp className="h-5 w-5 text-muted-foreground" />
        ) : (
          <ChevronDown className="h-5 w-5 text-muted-foreground" />
        )}
      </button>

      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
            onAnimationComplete={(definition) => {
              // After opening, bring the input into view (minimal scroll) —
              // on a phone the expanded chat otherwise ends below the fold.
              if ((definition as { height?: unknown }).height === "auto") {
                rootRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
              }
            }}
          >
            {/* Messages */}
            <div
              ref={listRef}
              className="max-h-[min(20rem,50vh)] overflow-y-auto overscroll-y-contain border-t border-border px-4 py-3 space-y-3 sm:max-h-72"
            >
              {isLoading ? (
                <p className="py-6 text-center text-sm text-muted-foreground">Nachrichten werden geladen…</p>
              ) : messages.length === 0 ? (
                <div className="py-6 text-center">
                  <MessageCircle className="mx-auto mb-2 h-8 w-8 text-muted-foreground/30" />
                  <p className="text-sm text-muted-foreground">
                    Noch keine Nachrichten. Schreib als Erster!
                  </p>
                </div>
              ) : (
                messages.map((msg) => {
                  const isOwn = msg.user_id === user?.id;
                  const removed = isRemovedChatMessage(msg);
                  return (
                    <div
                      key={msg.id}
                      className={`flex ${isOwn ? "justify-end" : "justify-start"}`}
                    >
                      <div className={`min-w-0 max-w-[80%] ${isOwn ? "order-1" : ""}`}>
                        {!isOwn && (
                          <div className="mb-0.5 flex items-center gap-1.5">
                            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-accent text-[10px] font-bold text-accent-foreground">
                              {getInitials(msg.profile?.full_name ?? null)}
                            </span>
                            <span className="text-xs font-medium text-muted-foreground">
                              {publicName(msg.profile?.full_name) || "Mitfahrer"}
                            </span>
                          </div>
                        )}
                        <div
                          className={`break-words rounded-2xl px-3.5 py-2 text-sm ${
                            removed
                              ? "border border-dashed border-border bg-background italic text-muted-foreground"
                              : isOwn
                                ? "bg-primary text-primary-foreground rounded-br-md"
                                : "bg-muted text-foreground rounded-bl-md"
                          }`}
                        >
                          {msg.message}
                        </div>
                        <div className={`mt-0.5 flex items-center gap-2 text-[10px] text-muted-foreground ${isOwn ? "justify-end" : ""}`}>
                          <span>{formatTime(msg.created_at)}</span>
                          {!isOwn && !removed && (
                            <button
                              type="button"
                              onClick={() => setReporting(msg.id)}
                              aria-label="Nachricht melden"
                              className="-my-2 inline-flex min-h-8 items-center gap-1 rounded px-1 underline-offset-2 hover:text-foreground hover:underline"
                            >
                              <Flag className="h-3 w-3" aria-hidden />
                              Melden
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Input */}
            <div className="border-t border-border p-3">
              <div className="flex gap-2">
                <input
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder="Nachricht schreiben…"
                  aria-label="Nachricht an die Gruppe"
                  aria-describedby={charsLeft <= CHAT_MAX_LENGTH - CHAT_COUNTER_FROM ? "chat-chars-left" : undefined}
                  maxLength={CHAT_MAX_LENGTH}
                  autoComplete="off"
                  enterKeyHint="send"
                  className="h-11 min-w-0 flex-1 rounded-lg border border-input bg-background px-3 py-2 text-base text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring sm:h-auto md:text-sm"
                />
                <button
                  type="button"
                  onClick={handleSend}
                  disabled={!input.trim() || sendMessage.isPending}
                  aria-label="Nachricht senden"
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground transition-all hover:brightness-110 disabled:opacity-40 sm:h-9 sm:w-9"
                >
                  <Send className="h-4 w-4" />
                </button>
              </div>

              {charsLeft <= CHAT_MAX_LENGTH - CHAT_COUNTER_FROM && (
                <p id="chat-chars-left" aria-live="polite" className="mt-1 text-right text-xs text-muted-foreground">
                  Noch {charsLeft} Zeichen
                </p>
              )}

              {/* WhatsApp option - subtle */}
              <a
                href={whatsappLink}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-1 flex items-center justify-center gap-1.5 rounded-lg py-3 text-xs text-muted-foreground transition-colors hover:text-foreground sm:mt-2 sm:py-1.5"
              >
                <ExternalLink className="h-3 w-3" />
                Optional: WhatsApp-Gruppe erstellen
              </a>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      <ReportMessageDialog messageId={reporting} onClose={() => setReporting(null)} />
    </div>
  );
};

export default GroupChat;

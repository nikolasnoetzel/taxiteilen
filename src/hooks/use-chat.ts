// Gruppen-Chat: Nachrichten einer Fahrtgruppe + Realtime-Updates.
// Client-seitiger INSERT ist bewusst erlaubt: die RLS-Policy beschränkt
// Lesen und Schreiben auf Gruppenmitglieder (Migration v2, chat_messages),
// der CHECK chat_messages_message_length die Länge (AGB § 11).
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import type { ChatMessageRow } from "@/integrations/supabase/types";
import { api } from "@/lib/api";
import { chatMessageError, type ChatReportReason } from "@/lib/chat";

export type ChatMessage = ChatMessageRow & {
  profile?: { full_name: string | null };
};

export function useChatMessages(rideGroupId: string | null) {
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: ["chat-messages", rideGroupId],
    enabled: !!rideGroupId,
    queryFn: async (): Promise<ChatMessage[]> => {
      if (!rideGroupId) return [];

      const { data, error } = await supabase
        .from("chat_messages")
        .select("*")
        .eq("ride_group_id", rideGroupId)
        .order("created_at", { ascending: true });

      if (error) throw error;
      const messages = (data ?? []) as ChatMessageRow[];
      if (messages.length === 0) return [];

      const userIds = [...new Set(messages.map((m) => m.user_id))];
      const { data: profiles } = await supabase
        .from("profiles")
        .select("user_id, full_name")
        .in("user_id", userIds);

      const profileMap = new Map(
        (profiles ?? []).map((p) => [p.user_id, p.full_name])
      );

      return messages.map((m) => ({
        ...m,
        profile: { full_name: profileMap.get(m.user_id) ?? null },
      }));
    },
  });

  // Realtime subscription: neue Nachrichten (INSERT) und von einem Admin
  // entfernte (UPDATE, AGB § 11 Abs. 5) erscheinen ohne Neuladen.
  useEffect(() => {
    if (!rideGroupId) return;
    const refresh = () => queryClient.invalidateQueries({ queryKey: ["chat-messages", rideGroupId] });
    const filter = { schema: "public", table: "chat_messages", filter: `ride_group_id=eq.${rideGroupId}` };
    const channel = supabase
      .channel(`chat-${rideGroupId}`)
      .on("postgres_changes", { event: "INSERT", ...filter }, refresh)
      .on("postgres_changes", { event: "UPDATE", ...filter }, refresh)
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [rideGroupId, queryClient]);

  return query;
}

export function useSendMessage(rideGroupId: string | null) {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (message: string) => {
      if (!user || !rideGroupId) throw new Error("Nicht eingeloggt");
      const invalid = chatMessageError(message);
      if (invalid) throw new Error(invalid);

      const { error } = await supabase.from("chat_messages").insert({
        ride_group_id: rideGroupId,
        user_id: user.id,
        message: message.trim(),
      });

      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["chat-messages", rideGroupId] });
    },
  });
}

/** "Melden" einer fremden Nachricht (report-chat-message, AGB § 11 Abs. 4). */
export function useReportMessage() {
  return useMutation({
    mutationFn: (input: { message_id: string; reason_code: ChatReportReason; note?: string }) =>
      api.reportChatMessage(input),
  });
}

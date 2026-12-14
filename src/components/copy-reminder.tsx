"use client";

import { MessageCircle } from "lucide-react";
import { useToast } from "@/components/ui/toast";
import { Button } from "@/components/ui/primitives";
import { copyText, reminderText } from "@/lib/reminder";
import { useData } from "@/lib/store";
import type { ID } from "@/lib/types";

/** "Copy reminder": puts a ready Messenger message about the member's dues on the clipboard. */
export function CopyReminderButton({ personId, size = "md", iconOnly = false }: { personId: ID; size?: "sm" | "md"; iconOnly?: boolean }) {
  const data = useData();
  const toast = useToast();
  if (!data) return null;
  const text = reminderText(data.db, data.idx, personId);
  if (!text) return null;
  const name = data.idx.person.get(personId)?.fullName ?? "the member";
  return (
    <Button
      variant="secondary"
      size={size}
      icon={MessageCircle}
      aria-label={`Copy payment reminder for ${name}`}
      title="Copy a payment reminder to paste in Messenger"
      onClick={async () => {
        const ok = await copyText(text);
        toast.push(
          ok
            ? { kind: "success", title: "Reminder copied", description: `Paste it in your Messenger chat with ${name}.` }
            : { kind: "error", title: "Could not copy", description: "Your browser blocked copying. Try again." }
        );
      }}
    >
      {iconOnly ? null : "Copy reminder"}
    </Button>
  );
}

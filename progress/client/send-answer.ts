import { useRpc } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useQueryClient } from "@tanstack/react-query";
import type { Answer } from "../shared/answers";
import type { Question } from "../shared/dashboard";
import { sendAnswer } from "../shared/rpc";
import { useProgressLanguage } from "./language";

// Presses under way, so a second press can't send twice.
const sending = new Set<string>();

// Gives answers to the agent that asked, through the plugin's server.
export function useSendAnswer({ workspaceId, root }: { workspaceId: string; root: string }) {
  const { messages: m } = useProgressLanguage();
  const toast = useToast();
  const requestSend = useRpc(sendAnswer);
  const queryClient = useQueryClient();
  const target = (question: Question) => ({ workspaceId, workspaceDirectory: root, questionId: question.id, askedAt: question.askedAt });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ["progress", "dashboard"] });
  return {
    // Whether the answer went out or waits for the agent's turn to end.
    async send(question: Question, answer: Answer): Promise<boolean> {
      const key = `${workspaceId}:${question.askedAt}:${question.id}`;
      if (sending.has(key)) return false;
      sending.add(key);
      try {
        const { result } = await requestSend({ ...target(question), answer });
        refresh();
        if (result === "sent") toast.show(m.sentAnswer(question.id), { variant: "success" });
        else if (result === "queued") toast.show(m.queuedAnswer(question.id), { variant: "success" });
        else if (result === "gone") toast.error(m.sendAgentGone(question.id));
        else if (result === "closed") toast.error(m.sendClosed(question.id));
        else toast.error(m.failedAnswer(question.id));
        return result === "sent" || result === "queued";
      } catch {
        toast.error(m.sendFailure(question.id));
        return false;
      } finally {
        sending.delete(key);
      }
    },
  };
}

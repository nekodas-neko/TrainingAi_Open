import { lastAssistantMessageIsCompleteWithToolCalls, type UIMessage } from 'ai';

/**
 * Whether the phone sends the conversation again by itself (#4406 review). Only a result the phone or
 * the person supplied (a card answered, a choice picked) calls for it. A tool the server ran, a chart
 * it refused included, is already answered: sending again because it ended in an error re-runs the
 * model for nothing (up to seven calls on the shared key), and each resend has new call ids so the
 * signature guard does not stop it. A reply that ends with nothing visible is not resent either.
 */
export function autoSendDue(messages: UIMessage[], answeredHere: ReadonlySet<string>): boolean {
  if (!lastAssistantMessageIsCompleteWithToolCalls({ messages })) return false;
  const last = messages.at(-1);
  if (!last) return false;
  const stepStart = last.parts.map((part) => part.type).lastIndexOf('step-start');
  const tools = last.parts
    .slice(stepStart + 1)
    .filter((part) => part.type.startsWith('tool-') || part.type === 'dynamic-tool');
  if (tools.some((part) => 'state' in part && part.state === 'output-error')) return false;
  return tools.some((part) => 'toolCallId' in part && answeredHere.has(part.toolCallId));
}

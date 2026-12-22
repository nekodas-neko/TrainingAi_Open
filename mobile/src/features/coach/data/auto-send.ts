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
  return tools.some((part) => 'toolCallId' in part && answeredHere.has(part.toolCallId));
}

/**
 * Whether `toolCallId` is the only tool call of the message's last step (#4593). A change card applied
 * on its own needs no reply from the model: the card already says what was written. A card beside
 * another tool call of the same step (a chart the server refused, a second card) leaves something the
 * model has not answered, so that one still goes back to it.
 */
export function soleToolOfLastStep(message: UIMessage | undefined, toolCallId: string): boolean {
  if (message?.role !== 'assistant') return false;
  const stepStart = message.parts.map((part) => part.type).lastIndexOf('step-start');
  const tools = message.parts
    .slice(stepStart + 1)
    .filter((part) => part.type.startsWith('tool-') || part.type === 'dynamic-tool');
  return tools.length === 1 && 'toolCallId' in tools[0] && tools[0].toolCallId === toolCallId;
}

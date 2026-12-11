import { useState } from 'react';
import { ChatComposer } from '../../../shared/ui';
import type { CoachConversation } from '../data/CoachConversation';

/**
 * The message box. The text being typed lives here, so a keystroke redraws this box and nothing
 * else; the conversation hears it right away without announcing it (`input`) and saves it after a
 * pause. Send hands over the box's own text. When the conversation sets the text itself (a restored
 * draft, a sent message clearing the box, another conversation opening) `revision` changes and the
 * box takes `initial`.
 */
export function CoachComposer({
  conversation,
  initial,
  revision,
  disabled,
  busy,
}: {
  conversation: CoachConversation;
  initial: string;
  revision: number;
  disabled: boolean;
  busy: boolean;
}) {
  const [text, setText] = useState(initial),
    [seen, setSeen] = useState(revision);
  if (seen !== revision) {
    setSeen(revision);
    setText(initial);
  }
  return (
    <ChatComposer
      placeholder="Ask or tell me anything about your training…"
      value={text}
      onChange={(value) => {
        setText(value);
        conversation.input(value);
      }}
      disabled={disabled}
      busy={busy}
      onStop={() => conversation.stop()}
      onSend={() => {
        void conversation.send(text);
      }}
    />
  );
}

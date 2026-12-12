import type { WidgetResult, ChangePreviewArgs } from './widgets.ts';
import type { Destination } from '../components/CoachWidget';

type Conversation = {
  resolve: (id: string, result: WidgetResult) => void;
  noteOpen: (id: string, result: WidgetResult | null) => void;
  reopen: (id: string) => void;
  undone: (id: string) => void;
  stop: () => void;
};

/**
 * The functions every message bubble is given. They are made once per conversation, so a redraw of
 * the screen hands each bubble the same ones and a bubble whose message did not change is skipped.
 * `navigate` is read at the moment of the tap: the screen's own callback may change between draws.
 */
export function bubbleHandlers(
  conversation: Conversation,
  review: (id: string, args: ChangePreviewArgs) => void,
  navigate: () => (destination: Destination) => void,
) {
  return {
    onResult: (id: string, result: WidgetResult) => conversation.resolve(id, result),
    onOpen: (id: string, result: WidgetResult | null) => conversation.noteOpen(id, result),
    onReopen: (id: string) => conversation.reopen(id),
    onUndone: (id: string) => conversation.undone(id),
    onReview: review,
    onNavigate: (destination: Destination) => {
      conversation.stop();
      navigate()(destination);
    },
  };
}

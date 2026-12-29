import { useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { Card, ConfirmationCard, Icon, ListRow, Notice, Sheet } from '../../../shared/ui';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { ProgramLinkActions } from '../data/ProgramLinkActions';
import { programLinksSpec, sendStanding, stoppableFrom, type ProgramLink } from '../data/program-links';

type Asking = { kind: 'ask' } | { kind: 'stop-sending' | 'stop-receiving'; link: ProgramLink };

const confirmWords = (asking: Asking, name: string) =>
  asking.kind === 'ask'
    ? {
        title: `Ask ${name} first?`,
        message: `${name} has to say yes once before you can send programs. After that you just pick one and send it.`,
        confirm: `Ask ${name}`,
        cancel: 'Not now',
        danger: false,
      }
    : asking.kind === 'stop-sending'
      ? {
          title: `Stop sending ${name} programs?`,
          message: `No more programs go to ${name}; the ones ${name} already received stay.`,
          confirm: 'Stop sending',
          cancel: 'Keep it',
          danger: true,
        }
      : {
          title: `Stop programs from ${name}?`,
          message: `No more programs come from ${name}; the ones you already received stay.`,
          confirm: 'Stop programs',
          cancel: 'Keep it',
          danger: true,
        };

/**
 * On a friend's profile: send them a program, and end either direction of that permission. Not there at
 * all when the server has no such thing.
 */
export function ProgramLinkRows({ friendId, name, openSend }: { friendId: string; name: string; openSend: () => void }) {
  const links = useWorkoutResource(programLinksSpec);
  const resources = links.resources;
  const actions = useMemo(() => (resources ? new ProgramLinkActions(resources) : null), [resources]);
  const me = resources?.connection.userId ?? null;
  const standing = sendStanding(links.data, me, friendId);
  const from = stoppableFrom(links.data, me, friendId);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [showing, setShowing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const running = useRef(false);
  const open = (next: Asking) => {
    setProblem(null);
    setAsking(next);
    setShowing(true);
  };

  async function confirm() {
    if (!actions || !asking || !showing || running.current) return;
    running.current = true;
    setShowing(false);
    setBusy(true);
    try {
      if (asking.kind === 'ask') setProblem((await actions.ask(friendId, name)) ?? null);
      else await actions.respond('end', asking.link, name);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Couldn’t do that. Try again.');
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  const words = asking ? confirmWords(asking, name) : null;
  const row = (title: string, subtitle: string, spoken: string, onPress?: () => void) => (
    <Card padded={false}>
      <View accessible={!onPress} accessibilityLabel={onPress ? undefined : spoken}>
        <ListRow
          leading={<Icon name="workout" tone="brand" />}
          title={title}
          subtitle={subtitle}
          accessibilityLabel={spoken}
          trailing={onPress ? <Icon name="forward" tone="muted" /> : <View />}
          disabled={busy || !onPress}
          disabledHint=""
          onPress={onPress}
          divider={false}
        />
      </View>
    </Card>
  );

  return (
    <>
      {links.loading && !links.data && (
        // Holds the row's height on the first visit, so nothing below it jumps.
        <View
          aria-hidden
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          pointerEvents="none"
          style={{ opacity: 0 }}
        >
          {row('Send a program', ' ', '')}
        </View>
      )}
      {standing?.state === 'none' &&
        row('Send a program', `${name} is asked the first time`, `Send a program to ${name}. ${name} is asked the first time`, () =>
          open({ kind: 'ask' }),
        )}
      {standing?.state === 'asked' &&
        row('Send a program', `Asked. Waiting for ${name} to say yes.`, `Send a program to ${name}. Asked, waiting for ${name} to say yes`)}
      {(standing?.state === 'accepted' || standing?.state === 'trainer') &&
        row('Send a program', 'It arrives switched off', `Send a program to ${name}. It arrives switched off`, openSend)}
      {standing?.state === 'accepted' &&
        row('Stop sending programs', `${name} keeps the ones already received`, `Stop sending programs to ${name}`, () =>
          open({ kind: 'stop-sending', link: standing.link }),
        )}
      {from &&
        row(`${name} can send you programs`, 'Stop this any time', `${name} can send you programs. Stop programs from ${name}`, () =>
          open({ kind: 'stop-receiving', link: from }),
        )}
      {problem && <Notice title="Programs" message={problem} />}
      <Sheet visible={showing && words !== null} title="Programs" onClose={() => setShowing(false)}>
        {words && (
          <ConfirmationCard
            title={words.title}
            message={words.message}
            confirmLabel={words.confirm}
            cancelLabel={words.cancel}
            danger={words.danger}
            busy={busy}
            onConfirm={() => void confirm()}
            onCancel={() => setShowing(false)}
          />
        )}
      </Sheet>
    </>
  );
}

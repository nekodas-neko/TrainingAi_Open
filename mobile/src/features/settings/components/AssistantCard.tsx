import { useCallback, useEffect, useRef, useState } from 'react';
import { AppButton, AppText, Card, Notice, Stack } from '../../../shared/ui';
import type { AccountConnection } from '../../account/session';
import { ConfirmSheet } from '../../admin/components/ConfirmSheet';
import {
  ASSISTANT_KEYS_PATH,
  alreadyOff,
  assistantCopy,
  assistantKeyPath,
  keyLine,
  keyTitle,
  listFailure,
  readKeyList,
  switchOffFailure,
  type AssistantKeyList,
  type AssistantKeyRow,
} from '../data/assistant-keys';
import { AddAssistantSheet } from './AddAssistantSheet';

type Confirm = { title: string; message: string; label: string; keys: AssistantKeyRow[] };

/** Data & Sync's assistant keys (#5019): what is connected, switching off, and adding one. */
export function AssistantCard({ reader }: { reader: AccountConnection | null }) {
  const [list, setList] = useState<AssistantKeyList | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  // Keys the person may never have seen: ids they left uncopied, and, after a create whose answer
  // was lost, any id that was not there before it.
  const [uncopied, setUncopied] = useState<string[]>([]);
  const [before, setBefore] = useState<string[] | null>(null);
  const reads = useRef(0);
  const switching = useRef(false);

  const load = useCallback(async () => {
    if (!reader) return;
    const read = ++reads.current;
    try {
      const next = readKeyList(await reader.get(ASSISTANT_KEYS_PATH));
      // An older read answering late must not bring back a key that is off.
      if (read !== reads.current) return;
      setList(next);
      setLoadError(null);
    } catch (failure) {
      if (read === reads.current) setLoadError(listFailure(failure));
    }
  }, [reader]);
  useEffect(() => {
    void load();
  }, [load]);

  async function switchOff(keys: AssistantKeyRow[]) {
    if (switching.current || !reader?.delete) return;
    switching.current = true;
    setBusy(true);
    setError(null);
    setNote(null);
    let failed: string | null = null;
    let gone = 0;
    for (const key of keys) {
      try {
        await reader.delete(assistantKeyPath(key.id), undefined);
      } catch (failure) {
        if (alreadyOff(failure)) gone++;
        else failed = switchOffFailure(failure);
      }
    }
    await load();
    setError(failed);
    if (gone && !failed) setNote('Already switched off elsewhere.');
    switching.current = false;
    setBusy(false);
  }

  const live = list?.keys.filter((key) => key.status === 'active') ?? [];
  const full = !!list && live.length >= list.limit;
  const isUncopied = (key: AssistantKeyRow) =>
    key.status === 'active' && (uncopied.includes(key.id) || (!!before && !before.includes(key.id)));

  return (
    <Card>
      <AppText variant="subheading">{assistantCopy.title}</AppText>
      <AppText variant="caption" tone="muted">
        {assistantCopy.caption}
      </AppText>
      {loadError && <Notice error title="Assistants" message={loadError} />}
      {loadError && <AppButton title="Retry" variant="secondary" disabled={!reader} onPress={() => void load()} />}
      {!list && !loadError && (
        <AppText variant="caption" tone="muted">
          {assistantCopy.loading}
        </AppText>
      )}
      {list && !list.keys.length && !loadError && (
        <AppText variant="caption" tone="muted">
          {assistantCopy.none}
        </AppText>
      )}
      {list?.keys.map((key) => (
        <Stack key={key.id} gap="xs">
          <AppText variant="label">{key.name}</AppText>
          <AppText variant="caption" tone="muted">
            {keyLine(key)}
          </AppText>
          {isUncopied(key) && <AppText variant="caption">{assistantCopy.uncopied}</AppText>}
          {key.status === 'active' && (
            <AppButton
              title={assistantCopy.switchOff}
              accessibilityLabel={`${assistantCopy.switchOff} ${keyTitle(key)}`}
              variant="secondary"
              disabled={busy || !reader}
              onPress={() =>
                setConfirm({
                  title: `Switch off ${keyTitle(key)}?`,
                  message: assistantCopy.switchOffMessage,
                  label: assistantCopy.switchOff,
                  keys: [key],
                })
              }
            />
          )}
        </Stack>
      ))}
      {error && <Notice error title="Switch off" message={error} />}
      {note && (
        <AppText variant="caption" tone="muted">
          {note}
        </AppText>
      )}
      {list && full && (
        <AppText variant="caption" tone="muted">
          {assistantCopy.full(list.limit)}
        </AppText>
      )}
      {list && (
        <AppButton title={assistantCopy.add} disabled={full || busy || !reader} onPress={() => setAdding(true)} />
      )}
      {live.length >= 2 && (
        <AppButton
          title={assistantCopy.switchAll}
          variant="danger"
          busy={busy}
          disabled={!reader}
          onPress={() =>
            setConfirm({
              title: `${assistantCopy.switchAll}?`,
              message: assistantCopy.switchAllMessage,
              label: assistantCopy.switchAll,
              keys: live,
            })
          }
        />
      )}
      {confirm && (
        <ConfirmSheet
          title={confirm.title}
          message={confirm.message}
          confirmLabel={confirm.label}
          onClose={() => setConfirm(null)}
          onConfirm={() => void switchOff(confirm.keys)}
        />
      )}
      {adding && (
        <AddAssistantSheet
          reader={reader}
          onClose={(leftUncopied) => {
            setAdding(false);
            if (leftUncopied) setUncopied((ids) => [...ids, leftUncopied]);
            void load();
          }}
          // A key this phone was shown is not one that went missing.
          onMade={(id) => setBefore((ids) => ids && [...ids, id])}
          onAnswerLost={() => {
            setBefore((ids) => ids ?? list?.keys.map((key) => key.id) ?? []);
            void load();
          }}
        />
      )}
    </Card>
  );
}

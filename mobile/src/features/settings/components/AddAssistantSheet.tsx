import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, View } from 'react-native';
import { ASSISTANT_AREAS, MAX_ASSISTANT_KEY_NAME_LENGTH, type AssistantArea } from '@trainingai/shared/assistant/key';
import {
  AppButton,
  AppText,
  ConfirmationCard,
  Icon,
  ListRow,
  Notice,
  Sheet,
  Stack,
  TextField,
} from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import type { AccountConnection } from '../../account/session';
import {
  ASSISTANT_KEYS_PATH,
  assistantAddress,
  assistantAreaRows,
  assistantCopy,
  createFailure,
  readNewKey,
} from '../data/assistant-keys';

async function copyText(text: string) {
  // Loaded on tap: a static import would require the native module at app launch.
  const Clipboard = await import('expo-clipboard');
  if ((await Clipboard.setStringAsync(text)) === false) throw new Error('Copy failed.');
}

/**
 * Name an assistant, choose what it reads, and copy its key (#5019). The key is held in this
 * component's state and nowhere else: it is never stored, logged, reported or passed on, and it is
 * gone when the sheet is.
 */
export function AddAssistantSheet({
  reader,
  onClose,
  onMade,
  onAnswerLost,
}: {
  reader: AccountConnection | null;
  /** With the key's id when it was left without being copied. */
  onClose: (leftUncopied?: string) => void;
  onMade: (id: string) => void;
  onAnswerLost: () => void;
}) {
  const { theme } = useTheme();
  const [name, setName] = useState('');
  const [areas, setAreas] = useState<AssistantArea[]>([...ASSISTANT_AREAS]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<{ key: string; id: string } | null>(null);
  const [copied, setCopied] = useState<'key' | 'address' | null>(null);
  const [keyCopied, setKeyCopied] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  // A sheet that says it closed is already off the screen: one render hidden, then presented again.
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    if (!visible) setVisible(true);
  }, [visible]);
  const sending = useRef(false);
  const uncopied = !!made && !keyCopied;
  const address = reader ? assistantAddress(reader.origin) : '';

  async function make() {
    // The ref, not `busy`: a second tap can arrive before the button has redrawn.
    if (sending.current || !reader || !name.trim() || !areas.length) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      const answer = readNewKey(await reader.post(ASSISTANT_KEYS_PATH, { name: name.trim(), areas }));
      setMade(answer);
      onMade(answer.id);
    } catch (failure) {
      const reply = createFailure(failure);
      setError(reply.message);
      if (reply.mayExist) onAnswerLost();
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  async function copy(what: 'key' | 'address', text: string) {
    setCopyError(null);
    try {
      await copyText(text);
      setCopied(what);
      AccessibilityInfo.announceForAccessibility(what === 'key' ? 'Key copied' : 'Address copied');
      if (what === 'key') {
        setKeyCopied(true);
      }
    } catch {
      setCopied(null);
      setCopyError('Could not copy. Try again.');
    }
  }

  /** Every way out but Done: the close button, the backdrop, a swipe and Android Back. */
  function leave() {
    // Leaving while the key is on its way would lose it.
    if (sending.current) return false;
    if (uncopied) {
      setAsking(true);
      return false;
    }
    onClose();
    return true;
  }

  return (
    <Sheet
      visible={visible}
      title={made ? 'Your key, shown once' : assistantCopy.add}
      onBack={busy || uncopied ? () => void leave() : undefined}
      onClose={() => {
        if (!leave()) setVisible(false);
      }}
      footer={
        asking ? null : made ? (
          <AppButton title="Done" onPress={() => onClose()} />
        ) : (
          <AppButton
            title="Make a key"
            busy={busy}
            disabled={!reader || !name.trim() || !areas.length}
            onPress={() => void make()}
          />
        )
      }
    >
      {made && asking ? (
        <ConfirmationCard
          title="Leave without copying?"
          message={assistantCopy.leave}
          confirmLabel="Leave"
          cancelLabel="Stay"
          onConfirm={() => onClose(made.id)}
          onCancel={() => setAsking(false)}
        />
      ) : made ? (
        <>
          <AppText>{assistantCopy.shownOnce}</AppText>
          <AppText mono accessibilityLabel={`Key ending in ${made.key.slice(-4)}`}>
            {made.key}
          </AppText>
          <AppButton title={copied === 'key' ? 'Key copied' : 'Copy key'} onPress={() => void copy('key', made.key)} />
          <Stack gap="xs">
            <AppText variant="label">Address</AppText>
            <AppText mono variant="caption">
              {address}
            </AppText>
          </Stack>
          <AppButton
            title={copied === 'address' ? 'Address copied' : 'Copy address'}
            variant="secondary"
            onPress={() => void copy('address', address)}
          />
          {copyError && <Notice error title="Copy" message={copyError} />}
          <AppText variant="caption" tone="muted">
            {assistantCopy.lost}
          </AppText>
        </>
      ) : (
        <>
          <TextField
            label="Name"
            value={name}
            maxLength={MAX_ASSISTANT_KEY_NAME_LENGTH}
            editable={!busy}
            onChangeText={setName}
          />
          <AppText variant="label">What it can read</AppText>
          <View>
            {assistantAreaRows.map((row) => {
              const ticked = areas.includes(row.value);
              return (
                <View key={row.value}>
                  <ListRow
                    title={row.title}
                    subtitle={row.subtitle}
                    density="compact"
                    checked={ticked}
                    disabled={busy}
                    disabledHint=""
                    onPress={() =>
                      setAreas((old) =>
                        ASSISTANT_AREAS.filter((area) => (area === row.value ? !ticked : old.includes(area))),
                      )
                    }
                    trailing={
                      <View style={{ width: theme.sizes.iconSmall }}>
                        {ticked && <Icon name="check" tone="brand" size={theme.sizes.iconSmall} />}
                      </View>
                    }
                  />
                  {row.value === 'training' && !areas.includes('body') && (
                    <AppText variant="caption" tone="muted">
                      {assistantCopy.volume}
                    </AppText>
                  )}
                </View>
              );
            })}
          </View>
          {!areas.length && (
            <AppText variant="caption" tone="muted">
              Tick at least one.
            </AppText>
          )}
          <AppText variant="caption" tone="muted">
            {assistantCopy.never}
          </AppText>
          {error && <Notice error title="No key made" message={error} />}
        </>
      )}
    </Sheet>
  );
}

import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, View } from 'react-native';
import { Pressable } from './Pressable';
import { BEING_READ_AGAIN, useRereadingAnnouncement } from './rereading';
import { useTheme } from '../theme/ThemeProvider';
import { LoadingIndicator } from './LoadingIndicator';
import { IconButton } from './IconButton';
import { AppButton } from './AppButton';
import { AppText } from './AppText';
import { Sheet } from './Sheet';
import { statusAnnouncement, statusDetail, type StatusDetail } from './status-announcement';

export function StatusIndicator({
  label,
  busy = false,
  error,
  onRetry,
  message,
  actionLabel = 'Retry',
  onDetailsSeen,
  rereading,
}: {
  label: string;
  busy?: boolean;
  error?: string | null;
  onRetry?: () => void;
  message?: string | null;
  actionLabel?: string;
  /** The details sheet was opened and then closed: the sentence behind the icon has been read. */
  onDetailsSeen?: () => void;
  /** The episode in which the figure beside this mark is being read again (#4522); a spinner while set. */
  rereading?: number | null;
}) {
  const { theme } = useTheme();
  const [details, setDetails] = useState(false);
  useRereadingAnnouncement(rereading);
  // A failed read says more than a figure being read again, so it keeps its own icon.
  const again = rereading != null && !error;
  const detail =
    error ?? (again ? 'Part of this figure could not be read. It is being read again.' : message);
  // Say a new sentence once; the first draw and an unchanged one stay quiet.
  const seen = useRef<StatusDetail | undefined>(undefined);
  const now = statusDetail(error, message);
  useEffect(() => {
    const spoken = statusAnnouncement(label, seen.current, now);
    seen.current = now;
    if (spoken) AccessibilityInfo.announceForAccessibility(spoken);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `now` is rebuilt every render; its parts are the keys
  }, [error, message, label]);
  useEffect(() => {
    if (!detail) {
      setDetails(false);
    }
  }, [detail]);
  return (
    <View
      style={{
        width: theme.sizes.touchTarget,
        height: theme.sizes.touchTarget,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {busy ? (
        <LoadingIndicator accessibilityLabel={`Loading ${label}`} />
      ) : again ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${label}: ${BEING_READ_AGAIN}`}
          accessibilityHint="View details"
          onPress={() => setDetails(true)}
          style={{
            width: theme.sizes.touchTarget,
            height: theme.sizes.touchTarget,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <LoadingIndicator />
        </Pressable>
      ) : detail ? (
        <IconButton
          icon={error ? 'refresh' : 'check'}
          tone={error ? 'danger' : 'brand'}
          label={error ? `${label} unavailable` : label}
          hint="View details"
          onPress={() => setDetails(true)}
        />
      ) : null}
      <Sheet
        visible={details && !!detail}
        title={label}
        onClose={() => {
          setDetails(false);
          onDetailsSeen?.();
        }}
      >
        <AppText>{detail}</AppText>
        {onRetry && (
          <AppButton
            title={actionLabel}
            onPress={() => {
              setDetails(false);
              onDetailsSeen?.();
              onRetry();
            }}
          />
        )}
      </Sheet>
    </View>
  );
}

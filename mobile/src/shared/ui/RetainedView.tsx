import { Activity, useEffect, useState, type PropsWithChildren } from 'react';
import { View } from 'react-native';

/** `preload` draws the children while hidden, so a panel about to be swiped to is ready. */
export function RetainedView({
  active,
  preload = false,
  children,
}: PropsWithChildren<{ active: boolean; preload?: boolean }>) {
  const [visited, setVisited] = useState(active);
  useEffect(() => {
    if (active) {
      setVisited(true);
    }
  }, [active]);
  return (
    <Activity mode={active ? 'visible' : 'hidden'}>
      {(active || visited || preload) && (
        <View
          style={{ flex: 1, minHeight: 0 }}
          accessibilityElementsHidden={!active}
          importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}
          aria-hidden={!active}
        >
          {children}
        </View>
      )}
    </Activity>
  );
}

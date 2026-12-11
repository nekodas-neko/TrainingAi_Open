import { Card, Icon, ListRow } from '../../../shared/ui';
import { ouraSyncRow } from '../data/oura';

/** The Oura screen's row that hands off to the Oura app. Drawn only while Oura is connected: a
 *  stopped grant and a failed status read both count as not connected (#4347, #4362). */
export function OuraSyncRow({
  connected,
  open,
  onNotOpened,
}: {
  connected: boolean;
  open: () => Promise<boolean>;
  onNotOpened: () => void;
}) {
  const row = ouraSyncRow(connected);
  if (!row) return null;
  return (
    <Card padded={false}>
      <ListRow
        title={row.title}
        subtitle={row.subtitle}
        leading={<Icon name="refresh" />}
        onPress={() => {
          void open().then((opened) => {
            if (!opened) onNotOpened();
          });
        }}
        divider={false}
      />
    </Card>
  );
}

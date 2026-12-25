import { useState } from 'react';
import { Card, Icon, ListRow, PageLayout, Stack, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { AccountPanel } from '../../account/components/AccountPanel';
import { useAccountContext } from '../../account/AccountProvider';
import { DeleteAccountSheet } from '../components/DeleteAccountSheet';

/** More → Account: the account card, and deleting the account. Before this the row opened the
 *  whole Settings screen, with the account card at the bottom of it (#2936). */
export function AccountScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const account = useAccountContext();
  const [deleting, setDeleting] = useState(false);
  return (
    <PageLayout title="Account" onBack={onBack}>
      <TabPanel>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }}>
          <AccountPanel />
          <Card padded={false}>
            <ListRow
              density="compact"
              title="Delete account"
              titleTone="danger"
              leading={<Icon name="delete" tone="danger" />}
              disabled={!account.dataReader}
              onPress={() => setDeleting(true)}
              divider={false}
            />
          </Card>
        </Stack>
      </TabPanel>
      {deleting && <DeleteAccountSheet onClose={() => setDeleting(false)} />}
    </PageLayout>
  );
}

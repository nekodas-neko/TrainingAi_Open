// Stand-ins for what MoreScreen and AccountScreen import (#4146): the shared UI as plain elements, and
// the data hooks as values a test sets.
import { createElement as h, type ReactNode } from 'react';

type P = Record<string, unknown> & { children?: ReactNode };
export const state = {
  isAdmin: false,
  pending: { signups: 0, feedback: 0, total: 0 },
  dataReader: {} as object | null,
  hasSession: true,
};
export const AppText = ({ children }: P) => h('p', null, children);
export const AppButton = ({ title, onPress, disabled }: P) =>
  h('button', { onClick: onPress as () => void, disabled: !!disabled }, title as string);
const Box = ({ children }: P) => h('div', null, children);
export const Card = Box;
export const Stack = Box;
export const Grid = Box;
export const TabPanel = Box;
export const ExpandableCard = ({ children, title }: P) => h('div', null, h('h3', null, title as string), children);
export const Section = ({ children, title }: P) => h('div', null, h('h2', null, title as string), children);
export const PageLayout = ({ children, title, subtitle }: P) =>
  h('div', null, h('h1', null, title as string), h('p', { id: 'subtitle' }, subtitle as string), children);
export const Icon = () => null;
export const AttentionDot = () => h('span', { id: 'dot' });
export const MetricTile = () => null;
export const StatusIndicator = () => null;
export const ListRow = ({ title, titleColor, subtitle, trailing, onPress, disabled }: P) =>
  h(
    'button',
    { 'data-row': title, 'data-titlecolor': titleColor, 'data-subtitle': subtitle ?? '', onClick: onPress as () => void, disabled: !!disabled },
    title as string,
    trailing as ReactNode,
  );
export const FeatureRow = ListRow;
export const SegmentedControl = ({ options, onChange }: P) =>
  h(
    'nav',
    null,
    (options as { value: string; label: string }[]).map((option) =>
      h('button', { key: option.value, onClick: () => (onChange as (value: string) => void)(option.value) }, option.label),
    ),
  );
export const useTheme = () => ({
  theme: { spacing: {}, sizes: {}, colors: {}, status: { warning: 'amber' } },
});
export const deviceHealthName = 'Health Connect';
export const FriendsPanel = () => h('div', { id: 'friends' });
export const FriendCode = () => null;
export const ProfilePhoto = () => h('div', { id: 'photo' });
export const ProfileStats = () => null;
export const FeedbackSheet = () => h('div', { role: 'dialog' }, 'feedback sheet');
export const DeleteAccountSheet = () => h('div', { role: 'dialog' }, 'delete sheet');
export const AccountPanel = () => h('div', { id: 'account-panel' });
export const useAccountContext = () => ({
  state: { hasSession: state.hasSession, profile: { email: 'sam@example.com', name: 'Sam' } },
  dataReader: state.dataReader,
});
export const useWorkoutResource = () => ({
  data: { user: { isAdmin: state.isAdmin, displayName: 'Sam' } },
  refresh() {},
  loading: false,
  error: null,
});
export const useWorkoutContext = () => ({ timezone: 'UTC' });
export const useAdminPending = () => state.pending;
export const programWeekSpec = {};
export const profileSpec = {};
export const goalsSpec = {};
export const seasonsSpec = {};
export const metricValue = () => '—';
export const useRewards = () => ({ data: null, loading: false, error: null, refresh() {} });
export const WaitingCard = () => null;
export const useWaiting = () => ({ items: [], resources: [], error: null, pulling: false, pull() {} });
export const useUnseenReactions = () => 0;
export const useTrialSurfaceGate = () => false;
export const useTrials = () => ({ state: null });
export const usePreloadTrialsHub = () => {};
export const moreTrialsLine = () => '3 to try';
export const sameOnCount = () => true;
export const LevelHeader = () => null;
export const AchievementsSection = () => null;
export const TrophyCase = () => null;
export const TitleButton = () => null;
export const SeasonBadges = () => null;

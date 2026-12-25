import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4146: More has Setup, Profile and Friends; every screen the old list reached is still reached, once.
const moreFile = here('../../src/features/settings/screens/MoreScreen.tsx');
const accountFile = here('../../src/features/settings/screens/AccountScreen.tsx');
const stubs = here('./more-setup-stubs-4146.ts');
const stubbed = (from: string, specifiers: string[]) => ({ from, to: stubs, specifiers });
const dom = await loadDom([
  stubbed(moreFile, [
    '../../../integrations/device-health/platform', '../../social/components/FriendsPanel',
    '../../social/components/FriendCode', '../../../shared/ui', '../../home/data/admin-pending',
    '../../account/AccountProvider', '../../workouts/data/WorkoutDataProvider', '../../workouts/WorkoutProvider',
    '../../workouts/data/models', '../../health/data/models', '../../../shared/theme/ThemeProvider',
    '../components/ProfilePhoto', '../components/ProfileStats', '../components/FeedbackSheet',
    '../components/DeleteAccountSheet', '../components/SignOutSheet', '../../rewards/data/useRewards',
    '../../social/components/WaitingCard', '../../social/data/useWaiting', '../../trials/data/useFriendReactions',
    '../../trials/data/useTrials', '../../trials/data/useTrialsHub', '../../trials/data/hub-list',
    '../../rewards/components/LevelHeader', '../../rewards/components/AchievementsSection',
    '../../rewards/components/TrophyCase', '../../rewards/components/TitleButton',
    '../../rewards/components/SeasonBadges', '../../rewards/data/models',
  ]),
  stubbed(accountFile, [
    '../../../shared/ui', '../../../shared/theme/ThemeProvider', '../../account/components/AccountPanel',
    '../../account/AccountProvider', '../components/DeleteAccountSheet',
  ]),
]);
const { MoreScreen } = await import(moreFile);
const { AccountScreen } = await import(accountFile);
const { state } = await import('./fixtures/more-setup-stubs-4146.ts');
after(async () => dom.act(async () => dom.root.render(null)));

const openers = [
  'openSettings', 'openAccount', 'openPrograms', 'openClinical', 'openGoals', 'openProfile', 'openAppleHealth',
  'openData', 'openDevices', 'openAbout', 'openAdmin', 'openYear', 'openCollection', 'openWhoSeesWhat',
  'openTrials', 'openFriendProfile',
] as const;
let opened: string[] = [];
const props = Object.fromEntries(openers.map((name) => [name, () => opened.push(name)]));
const show = async () => {
  await dom.act(async () => dom.root.render(dom.h(MoreScreen, { ...props, key: Math.random() })));
};
const rows = () => [...document.querySelectorAll<HTMLButtonElement>('button[data-row]')];
const titles = () => rows().map((row) => row.dataset.row);
const tap = async (title: string) => {
  const row = rows().find((item) => item.dataset.row === title);
  assert.ok(row, `no row "${title}"`);
  opened = [];
  await dom.act(async () => row.click());
};

const SETUP: [string, string, string | null][] = [
  ['Profile details', 'Name, height, weight, timezone', 'openProfile'],
  ['My goals', 'Targets and calorie budget', 'openGoals'],
  ['Program', 'Sessions, progression and schedule', 'openPrograms'],
  ['Devices', 'Oura, heart-rate strap, scale', 'openDevices'],
  ['Health Connect', 'What your phone shares', 'openAppleHealth'],
  ['DEXA & RMR', 'Scan and test results', 'openClinical'],
  ['Collection', '', 'openCollection'],
  ['Trials', '3 to try', 'openTrials'],
  ['Settings', 'Notifications, appearance, Home layout', 'openSettings'],
  ['Data & sync', '', 'openData'],
  ['About', "Version and what's new", 'openAbout'],
  ['Report an issue', '', null],
  ['Account', 'Sign-in, sign out, delete account', 'openAccount'],
];

test('More opens on Setup, with the tabs in order and every row in place', async () => {
  await show();
  assert.equal(document.getElementById('subtitle')!.textContent, 'Setup, profile and friends');
  assert.deepEqual([...document.querySelectorAll('nav button')].map((b) => b.textContent), ['Setup', 'Profile', 'Friends']);
  assert.deepEqual(titles(), SETUP.map(([title]) => title));
  assert.deepEqual(rows().map((row) => row.dataset.subtitle), SETUP.map(([, subtitle]) => subtitle));
});

test('every row on Setup opens its own screen', async () => {
  await show();
  for (const [title, , opener] of SETUP) {
    await tap(title);
    assert.deepEqual(opened, opener ? [opener] : [], title);
  }
  await tap('Report an issue');
  assert.match(document.body.textContent!, /feedback sheet/);
});

test('an admin gets the Admin console row, and a first row only while something waits', async () => {
  state.isAdmin = true;
  await show();
  assert.equal(titles()[0], 'Profile details');
  assert.equal(titles().at(-1), 'Admin console');
  assert.equal(document.getElementById('dot'), null);
  state.pending = { signups: 2, feedback: 1, total: 3 };
  await show();
  const line = '2 accounts waiting · 1 new feedback';
  assert.equal(titles()[0], line);
  assert.match(rows()[0].textContent!, /Review$/);
  assert.equal(rows()[0].dataset.titlecolor, 'amber', 'a caution, not a fault');
  await tap(line);
  assert.deepEqual(opened, ['openAdmin']);
  await tap('Admin console');
  assert.deepEqual(opened, ['openAdmin']);
  assert.ok(document.getElementById('dot'));
  state.isAdmin = false;
  state.pending = { signups: 0, feedback: 0, total: 0 };
});

test('Profile keeps the person and loses only the rows that moved', async () => {
  await show();
  await dom.click('Profile');
  assert.ok(document.getElementById('photo'));
  assert.deepEqual(titles(), ['Your year']);
  await tap('Your year');
  assert.deepEqual(opened, ['openYear']);
  opened = [];
  await dom.click('Edit goals');
  assert.deepEqual(opened, ['openGoals']);
  for (const gone of ['Sign out', 'Delete account'])
    assert.ok(![...document.querySelectorAll('button')].some((b) => b.textContent === gone), gone);
  await dom.click('Friends');
  assert.ok(document.getElementById('friends'));
});

test('Account has Delete account, with the same sheet and the same disabled rule', async () => {
  const account = () =>
    dom.act(async () => dom.root.render(dom.h(AccountScreen, { onBack() {}, key: Math.random() })));
  await account();
  assert.ok(document.getElementById('account-panel'), 'sign out stays on the panel');
  await tap('Delete account');
  assert.match(document.body.textContent!, /delete sheet/);
  state.dataReader = null;
  await account();
  assert.equal(rows()[0].disabled, true);
  state.dataReader = {};
});

test('a way in that is about the person asks for Profile, and Friends links still ask for Friends', async () => {
  const { readFileSync } = await import('node:fs');
  const app = readFileSync(new URL('../src/app/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /function openProfileView\(\) \{\s*moreTab\.ask\('profile'\);\s*selectTab\('More'\);/);
  assert.match(app, /openMore: openProfileView,/);
  assert.match(app, /destination === 'profile'\) \{\s*openProfileView\(\);/);
  assert.match(app, /openFriends: \(\) => \{\s*moreTab\.ask\('friends'\);/);
});

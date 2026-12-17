/**
 * The text the friend-code button shares (#4878). The code appears once; the path is the one the
 * app really has: More, the Friends tab, its Manage button, whose sheet (Manage Friends) has the
 * "Email or friend code" field under Add friend. No link, name or email: the app is invite-only.
 */
export function friendCodeShareText(code: string) {
  return `Add me on TrainingAi with friend code ${code}. In the app: More, Friends, Manage, then paste the code under Add friend.`;
}

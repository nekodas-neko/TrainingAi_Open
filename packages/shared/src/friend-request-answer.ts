/**
 * The one sentence a person sees after asking someone to be a friend or a trainee. A request to a
 * real account, to no account, to an inactive account, to someone already asked and to someone who
 * ended it all get it (#4744, #4756, #4942), so the answer says nothing about who has an account.
 * The routes return it, and the web and phone screens fall back to it.
 */
export const FRIEND_REQUEST_ANSWER = 'If that account exists, the request was sent or is already there'

/** #4877. The answer to asking a friend to accept programs, whether or not a request now stands. */
export const PROGRAM_LINK_ANSWER = 'If they can be asked now, the request was sent or is already there'

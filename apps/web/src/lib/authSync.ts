/**
 * Keeps every tab on the account that is actually signed in. The session is one cookie per
 * browser, so signing in as someone else in one tab silently changes who the other tabs act
 * as. Two guards:
 * - a sign-in or sign-out is announced to the other tabs, which reload at once;
 * - every signed-in API answer names its user (X-Heron-User); a tab showing someone else
 *   reloads (see baseApi), which also covers browsers without BroadcastChannel.
 */
const CHANNEL = 'heron-auth';
const NOTICE_KEY = 'heron:accountChanged';

const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL);
let reloading = false;

/** Reload this tab as the account now signed in, and say why once it has loaded. */
export function reloadForAccountChange() {
  if (reloading) return;
  reloading = true;
  try {
    sessionStorage.setItem(NOTICE_KEY, '1');
  } catch {
    // Private mode without storage: reload without the notice.
  }
  window.location.reload();
}

/** Tells the other tabs that this tab signed in (user id) or out (null). */
export function announceAccount(userId: number | null) {
  channel?.postMessage({ userId });
}

/** Reloads this tab when another tab signs in as someone else or signs out. */
export function watchOtherTabs(currentUserId: () => number | null) {
  if (!channel) return;
  channel.onmessage = (e: MessageEvent<{ userId: number | null }>) => {
    if (e.data.userId !== currentUserId()) reloadForAccountChange();
  };
}

/** True once, on the first load after an account change in another tab. */
export function takeAccountChangedNotice() {
  try {
    const seen = sessionStorage.getItem(NOTICE_KEY) === '1';
    sessionStorage.removeItem(NOTICE_KEY);
    return seen;
  } catch {
    return false;
  }
}

import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { AppNotification, NotificationsService } from './notifications.service';
import { FriendsApiService, FriendSummary } from './friends-api.service';
import { DataService } from './data.service';
import { ModalService } from './modal.service';
import { CrushProfile } from '../models/crush-profile.model';
import { EntriesApiService, SharedEntry } from './entries-api.service';
import { personName } from '../utils/person-name';
import { SecurityService } from './security.service';

/**
 * "Tea" = what your friends share with you and requests waiting for you.
 *
 * One newest-first stream merged from three sources:
 *  - notifications (all types)
 *  - crushes friends currently share with you
 *  - entries friends currently share with you
 * A shared crush that also has a `crush_shared` notification renders as ONE card.
 */
export type TeaKind =
  | 'friend_request'
  | 'nudge'
  | 'crush_shared'
  | 'entry_shared'
  | 'invite_accepted'
  | 'friend_request_accepted'
  | 'journal_prompt'
  | 'compatibility_vote'
  | 'update_activity'
  | 'other';

/** The Tea's tabs. 'feed' is the running list of friends' crush news (DEX-68), shown on its own. */
/** The Tea's tabs. There is no All tab any more (DEX-84). */
export type TeaFilter = 'feed' | 'requests' | 'shares' | 'notes';

export interface TeaActor {
  id: string;
  name: string;
  username?: string;
  avatarUrl?: string;
}

export interface TeaItem {
  /** Dedupe key: `crush:<id>` | `entry:<id>` | `notif:<id>` */
  key: string;
  kind: TeaKind;
  notificationId?: string;
  /** true/false for notification-backed items; null = pure feed item (no unread state). */
  read: boolean | null;
  timestamp: Date;
  actor: TeaActor;
  text: string;
  friendRequestId?: string;
  crush?: { id: string; nickname?: string; avatarUrl?: string; bio?: string };
  entry?: { id: string; verb: string; content: string; isSensitive: boolean; crushNickname?: string };
  route?: any[];
  queryParams?: Record<string, string>;
  actionLabel?: string;
}

export type SharedCrush = CrushProfile & { ownerId: string; ownerUsername: string; ownerName?: string; ownerAvatarUrl?: string };

export const ENTRY_TYPE_VERBS: Record<string, string> = {
  // A shared note is an Update For Friends now (DEX-44).
  Note: 'posted an update about',
  Update: 'posted an update about',
  StatusChange: 'changed the status of',
  FeelsChange: 'updated the Feels for',
  Date: 'logged a date with',
  RedFlag: 'flagged a red flag about',
  SafetyCheck: 'sent a safety check about',
  PrivateJournal: 'shared a journal entry about'
};

const actorFromNotification = (actor: AppNotification['actor']): TeaActor => {
  if (!actor) return { id: '', name: 'A friend' };
  return { id: actor.id, name: personName(actor), username: actor.username, avatarUrl: actor.avatarUrl };
};

const kindOf = (type: string): TeaKind => {
  switch (type) {
    case 'friend_request_received': return 'friend_request';
    case 'friend_request_nudge': return 'nudge';
    case 'crush_shared': return 'crush_shared';
    case 'invite_accepted': return 'invite_accepted';
    case 'friend_request_accepted': return 'friend_request_accepted';
    case 'journal_prompt': return 'journal_prompt';
    case 'compatibility_vote': return 'compatibility_vote';
    case 'update_reaction':
    case 'update_comment':
    case 'comment_heart':
    case 'update_posted': return 'update_activity';
    default: return 'other';
  }
};

/** Pure merge used by the service and its spec. */
export function mergeTeaItems(
  notifications: AppNotification[],
  crushes: SharedCrush[],
  entries: SharedEntry[]
): TeaItem[] {
  const byKey = new Map<string, TeaItem>();
  const crushById = new Map(crushes.map((c) => [c.id, c]));

  for (const n of notifications) {
    const kind = kindOf(n.type);
    const actor = actorFromNotification(n.actor);
    const crushId = typeof n.payload?.crushId === 'string' ? n.payload.crushId : undefined;
    const key = kind === 'crush_shared' && crushId ? `crush:${crushId}` : `notif:${n.id}`;
    const item: TeaItem = {
      key,
      kind,
      notificationId: n.id,
      read: Boolean(n.read),
      timestamp: new Date(n.createdAt),
      actor,
      text: '',
      friendRequestId: typeof n.payload?.friendRequestId === 'string' ? n.payload.friendRequestId : undefined
    };
    switch (kind) {
      case 'friend_request':
        item.text = `${actor.name} sent you a friend request`;
        break;
      case 'nudge':
        item.text = `${actor.name} nudged you about their friend request`;
        break;
      case 'crush_shared': {
        const crush = crushId ? crushById.get(crushId) : undefined;
        item.text = `${actor.name} shared a crush with you`;
        item.crush = { id: crushId || '', nickname: crush?.nickname || (n.payload?.crushNickname as string | undefined), avatarUrl: crush?.avatarUrl, bio: crush?.bio };
        if (crushId) item.route = ['/profile', crushId];
        break;
      }
      case 'invite_accepted':
        item.text = `${actor.name} accepted your invite and joined Dexii`;
        item.route = ['/friends']; item.queryParams = { tab: 'friends' }; item.actionLabel = 'Set up friendship profile';
        break;
      case 'friend_request_accepted':
        item.text = `${actor.name} accepted your friend request`;
        item.route = ['/chat']; item.queryParams = { friendId: actor.id, friendName: actor.name }; item.actionLabel = 'Say hi';
        break;
      case 'compatibility_vote': {
        const crush = crushId ? crushById.get(crushId) : undefined;
        const nickname = crush?.nickname || (n.payload?.crushNickname as string | undefined) || 'your crush';
        item.text = `${actor.name} weighed in on ${nickname}: ${n.payload?.['score'] ?? '?'}% compatible`;
        if (crushId) item.route = ['/profile', crushId];
        item.actionLabel = 'See their read';
        break;
      }
      case 'update_activity': {
        // Reactions, comments and comment hearts on Updates For Friends (DEX-45).
        const crush = crushId ? crushById.get(crushId) : undefined;
        const nickname = crush?.nickname || (n.payload?.crushNickname as string | undefined) || 'your crush';
        const quote = (n.payload?.['commentPreview'] as string | undefined) || '';
        if (n.type === 'update_reaction') item.text = `${actor.name} reacted ${n.payload?.['emoji'] || '💗'} to your update about ${nickname}`;
        else if (n.type === 'update_comment') item.text = `${actor.name} commented on your update about ${nickname}${quote ? `: “${quote}”` : ''}`;
        else if (n.type === 'update_posted') item.text = `${actor.name} posted an update about ${nickname}`;
        else item.text = `${actor.name} hearted your comment${quote ? `: “${quote}”` : ''} 💗`;
        if (crushId) {
          item.route = ['/profile', crushId];
          const entryId = n.payload?.['entryId'];
          if (typeof entryId === 'string') item.queryParams = { update: entryId };
        }
        break;
      }
      case 'journal_prompt':
        item.text = 'Your journal prompt is ready';
        item.route = ['/vault']; item.actionLabel = 'Open Vault';
        break;
      default:
        item.text = `${actor.name} sent you an update`;
        item.route = ['/friends'];
    }
    // Later notifications for the same key win on timestamp; keep unread if any is unread.
    const existing = byKey.get(key);
    if (existing) {
      if (item.timestamp > existing.timestamp) existing.timestamp = item.timestamp;
      existing.read = existing.read === false || item.read === false ? false : existing.read;
      continue;
    }
    byKey.set(key, item);
  }

  for (const crush of crushes) {
    const key = `crush:${crush.id}`;
    if (byKey.has(key)) continue;
    byKey.set(key, {
      key,
      kind: 'crush_shared',
      read: null,
      timestamp: crush.lastInteraction ? new Date(crush.lastInteraction) : new Date(0),
      actor: { id: crush.ownerId, name: crush.ownerName || crush.ownerUsername, username: crush.ownerUsername, avatarUrl: crush.ownerAvatarUrl },
      text: `${crush.ownerName || crush.ownerUsername} shared a crush with you`,
      crush: { id: crush.id, nickname: crush.nickname, avatarUrl: crush.avatarUrl, bio: crush.bio },
      route: ['/profile', crush.id]
    });
  }

  for (const entry of entries) {
    const key = `entry:${entry.id}`;
    if (byKey.has(key)) continue;
    const crush = crushById.get(entry.crushId);
    const ownerName = personName(entry.owner);
    byKey.set(key, {
      key,
      kind: 'entry_shared',
      read: null,
      timestamp: new Date(entry.timestamp),
      actor: { id: entry.owner?.id || '', name: ownerName, username: entry.owner?.username, avatarUrl: entry.owner?.avatarUrl },
      text: `${ownerName} ${ENTRY_TYPE_VERBS[entry.type] || 'shared an update about'} ${crush?.nickname || 'a crush'}`,
      entry: { id: entry.id, verb: ENTRY_TYPE_VERBS[entry.type] || 'shared an update about', content: entry.content, isSensitive: Boolean(entry.isSensitive), crushNickname: crush?.nickname },
      crush: crush ? { id: crush.id, nickname: crush.nickname, avatarUrl: crush.avatarUrl } : undefined,
      route: ['/profile', entry.crushId]
    });
  }

  return [...byKey.values()].sort((a, b) => {
    const aUnread = a.read === false ? 0 : 1;
    const bUnread = b.read === false ? 0 : 1;
    if (aUnread !== bUnread) return aUnread - bUnread;
    return b.timestamp.getTime() - a.timestamp.getTime();
  });
}

/** Which Tea tab a card belongs on. Feed has its own list (buildFeedItems), so no cards match it. */
export const matchesTeaFilter = (item: TeaItem, filter: TeaFilter): boolean => {
  switch (filter) {
    case 'feed': return false;
    case 'requests': return item.kind === 'friend_request' || item.kind === 'nudge';
    case 'shares': return item.kind === 'crush_shared';
    case 'notes': return item.kind === 'entry_shared' || item.kind === 'update_activity';
    default: return true;
  }
};

/** One row in The Tea's Feed tab (DEX-68). */
export interface FeedItem {
  key: string;
  entryId: string;
  /** Picks the row's icon and colour so the three kinds look different at a glance. */
  type: 'update' | 'status' | 'feels';
  timestamp: Date;
  friendName: string;
  friendAvatarUrl?: string;
  crushName: string;
  /** The update text, "Crush → Dating", or the new Feels. */
  text: string;
  /** Newer than your last visit to the Feed: shown bold (DEX-45). */
  unread: boolean;
  route: any[];
  queryParams: Record<string, string>;
}

/** The entry types that belong in the Feed, mapped to how the row is drawn. */
const FEED_ROW_TYPES: Partial<Record<string, FeedItem['type']>> = {
  Update: 'update',
  Note: 'update',
  StatusChange: 'status',
  FeelsChange: 'feels'
};

/**
 * Builds the Feed tab (DEX-68): every update, status change and Feels change friends make on
 * crushes they share with you, newest first. The server already limits shared entries to ones
 * posted since each crush was shared with you (DEX-44). Your own entries are left out, and so are
 * private notes and other entry types. Each row opens the crush's profile at that update.
 *
 * `seenAt` is when you last looked (DEX-45): rows after it are unread. Null = you never have, so
 * everything is unread. Undefined = not loaded yet, so nothing is marked rather than flashing bold.
 */
export function buildFeedItems(entries: SharedEntry[], crushes: SharedCrush[], meId: string | null, seenAt?: Date | null): FeedItem[] {
  const crushById = new Map(crushes.map((c) => [c.id, c]));
  const items: FeedItem[] = [];
  for (const entry of entries) {
    const type = FEED_ROW_TYPES[entry.type];
    if (!type) continue;
    // A note only counts as an update once it was shared with someone.
    if (entry.type === 'Note' && !(entry.visibility || []).length) continue;
    const authorId = entry.owner?.id || entry.userId || '';
    if (meId && authorId === meId) continue;

    let text = entry.content;
    if (type === 'status') text = entry.previousStatus ? `${entry.previousStatus} → ${entry.content}` : `→ ${entry.content}`;
    else if (type === 'update' && entry.isSensitive) text = '🔒 Sensitive update. Open the crush to read it.';

    items.push({
      key: `feed:${entry.id}`,
      entryId: entry.id,
      type,
      timestamp: new Date(entry.timestamp),
      friendName: personName(entry.owner),
      friendAvatarUrl: entry.owner?.avatarUrl,
      crushName: crushById.get(entry.crushId)?.nickname || 'a crush',
      text,
      unread: seenAt === undefined ? false : seenAt === null || new Date(entry.timestamp).getTime() > seenAt.getTime(),
      route: ['/profile', entry.crushId],
      queryParams: { update: entry.id }
    });
  }
  return items.sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());
}

@Injectable({ providedIn: 'root' })
export class TeaFeedService {
  private notifications = inject(NotificationsService);
  private friendsApi = inject(FriendsApiService);
  private dataService = inject(DataService);
  private modal = inject(ModalService);
  private router = inject(Router);
  private security = inject(SecurityService);
  private entriesApi = inject(EntriesApiService);

  private sharedCrushes = signal<SharedCrush[]>([]);
  readonly loading = signal(false);
  /** The open tab; FeedComponent picks it on each visit (Feed, or the tab with news, DEX-84). */
  readonly filter = signal<TeaFilter>('feed');
  /** Bumps when a friend request is answered here so badges elsewhere can refresh. */
  readonly requestsChanged = signal(0);

  readonly items = computed(() => mergeTeaItems(
    this.notifications.notifications(),
    this.sharedCrushes(),
    this.dataService.getSharedEntries()()
  ));
  readonly visibleItems = computed(() => this.items().filter((item) => matchesTeaFilter(item, this.filter())));
  /**
   * When you'd last seen the Feed as of opening The Tea this visit (DEX-45). Frozen for the visit,
   * so rows stay bold while you read them and clear on your next visit, like the other tabs.
   */
  private readonly feedSeenSnapshot = signal<Date | null | undefined>(undefined);
  /** The latest time we've told the server you've seen up to, so we don't send the same one twice. */
  private feedSeenSent: Date | null = null;

  /** The Feed tab's rows (DEX-68), with unread marked from your last visit (DEX-45). */
  readonly feedItems = computed(() => buildFeedItems(
    this.dataService.getSharedEntries()(),
    this.sharedCrushes(),
    this.security.currentUserId(),
    this.feedSeenSnapshot()
  ));
  /** How many Feed rows are new since your last visit; shown on the Feed tab. */
  readonly feedUnreadCount = computed(() => this.feedItems().filter((row) => row.unread).length);

  /**
   * Which group each card sat in when the page was opened. Marking something
   * read while you look at it clears its highlight but does not move it, so the
   * list stays still until the next visit. Cards that arrive later go on top.
   */
  private groupSnapshot = signal<Map<string, 'new' | 'earlier'>>(new Map());
  private groupOf(item: TeaItem): 'new' | 'earlier' {
    const snap = this.groupSnapshot().get(item.key);
    if (snap) return snap;
    return item.read === false ? 'new' : 'earlier';
  }
  readonly unreadItems = computed(() => this.visibleItems().filter((item) => this.groupOf(item) === 'new'));
  readonly earlierItems = computed(() => this.visibleItems().filter((item) => this.groupOf(item) === 'earlier'));
  /** Live unread count among the cards on the page (for the highlight/dot). */
  readonly unseenCount = computed(() => this.items().filter((item) => item.read === false).length);
  readonly counts = computed(() => ({
    requests: this.items().filter((i) => i.kind === 'friend_request' || i.kind === 'nudge').length,
    shares: this.items().filter((i) => i.kind === 'crush_shared').length,
    notes: this.items().filter((i) => i.kind === 'entry_shared' || i.kind === 'update_activity').length
  }));

  async load(): Promise<void> {
    this.loading.set(true);
    try {
      await Promise.all([
        this.notifications.loadNotifications(),
        this.notifications.loadUnreadCount(),
        this.dataService.refreshSharedEntries(),
        this.loadSharedCrushes(),
        this.loadFeedSeen()
      ]);
    } finally {
      this.snapshotGroups();
      this.loading.set(false);
    }
  }

  /** Freezes the new/earlier split for this visit. */
  snapshotGroups(): void {
    const snap = new Map<string, 'new' | 'earlier'>();
    for (const item of this.items()) snap.set(item.key, item.read === false ? 'new' : 'earlier');
    this.groupSnapshot.set(snap);
  }

  /**
   * Inbox behaviour: everything currently shown counts as seen. Clears the
   * highlight and the badge; cards keep their place until the next visit.
   * Requests stay actionable (their buttons don't depend on unread state).
   */
  async markShownAsSeen(): Promise<void> {
    const pending = this.items().filter((item) => item.notificationId && item.read === false);
    if (!pending.length) return;
    await Promise.all(pending.map((item) => this.notifications.markRead(item.notificationId!).catch(() => undefined)));
  }

  /** Reads when you last saw the Feed, for this visit's bold rows. If it fails, nothing is marked unread. */
  private async loadFeedSeen(): Promise<void> {
    if (!this.friendsApi.isAuthenticated()) return;
    try {
      const seenAt = await this.entriesApi.getFeedSeen();
      this.feedSeenSnapshot.set(seenAt);
      this.feedSeenSent = seenAt;
    } catch {
      this.feedSeenSnapshot.set(undefined);
    }
  }

  /**
   * Remembers, on your account, that you've seen the Feed up to its newest row (DEX-45).
   * Called a moment after The Tea opens and when you leave. This visit's bold rows stay as they are.
   */
  async markFeedSeen(): Promise<void> {
    const newest = this.feedItems()[0]?.timestamp;
    if (!newest || (this.feedSeenSent && newest.getTime() <= this.feedSeenSent.getTime())) return;
    this.feedSeenSent = newest;
    try {
      await this.entriesApi.markFeedSeen(newest);
    } catch {
      // Not saved: the rows just show bold again next visit.
      this.feedSeenSent = null;
    }
  }

  /** Loads the crushes each friend shares with you, labelled with that friend's name. */
  private async loadSharedCrushes(): Promise<void> {
    if (!this.friendsApi.isAuthenticated()) { this.sharedCrushes.set([]); return; }
    try {
      const friends: FriendSummary[] = await this.friendsApi.listFriends();
      const results = await Promise.all(friends.map(async (friend) => {
        try { return { friend, crushes: await this.friendsApi.getFriendSharedCrushes(friend.id) }; }
        catch { return { friend, crushes: [] as CrushProfile[] }; }
      }));
      const list: SharedCrush[] = [];
      for (const { friend, crushes } of results) {
        for (const crush of crushes) list.push({ ...crush, ownerId: friend.id, ownerUsername: friend.username, ownerName: personName(friend), ownerAvatarUrl: friend.avatarUrl });
      }
      this.sharedCrushes.set(list);
    } catch {
      this.sharedCrushes.set([]);
    }
  }

  /** Accept or decline a friend request straight from its Tea card. */
  async respondToRequest(item: TeaItem, action: 'accept' | 'decline'): Promise<boolean> {
    if (!item.friendRequestId) return false;
    try {
      await this.friendsApi.respondToRequest(item.friendRequestId, action);
    } catch (err: any) {
      const message = String(err?.message || '');
      // Already handled elsewhere (accepted on the Friends page, or withdrawn): just tidy up.
      if (!/already|not found|handled/i.test(message)) {
        this.modal.show(message || 'Unable to respond to that request right now.');
        return false;
      }
    }
    // The request is handled, so its card (and any nudge for the same request) leaves Tea.
    const siblings = this.items().filter((i) => i.friendRequestId === item.friendRequestId && i.notificationId);
    await Promise.all(siblings.map((s) => this.notifications.remove(s.notificationId!).catch(() => undefined)));
    await this.notifications.loadNotifications().catch(() => undefined);
    this.requestsChanged.update((n) => n + 1);
    if (action === 'accept') this.modal.show(`You and ${item.actor.name} are now friends.`);
    return true;
  }

  /** Opens the thing a card points at; stale crush shares are cleared instead. */
  async open(item: TeaItem): Promise<void> {
    if (item.kind === 'crush_shared' && item.crush?.id) {
      const result = await this.friendsApi.getSharedCrush(item.crush.id);
      if (result.kind === 'not_shared' || result.kind === 'not_found') {
        if (item.notificationId) await this.notifications.remove(item.notificationId);
        this.sharedCrushes.update((list) => list.filter((c) => c.id !== item.crush!.id));
        this.modal.show('That crush isn\'t shared with you anymore, so we cleared it.');
        return;
      }
      if (result.kind === 'error') {
        // A bad connection is not the friend taking the crush back: keep the card.
        this.modal.show('Couldn\'t load that crush right now. Check your connection and try again.');
        return;
      }
    }
    if (item.notificationId && item.read === false) {
      await this.notifications.markRead(item.notificationId).catch(() => undefined);
    }
    if (item.route) await this.router.navigate(item.route, { queryParams: item.queryParams });
  }

  async markUnread(item: TeaItem): Promise<void> {
    if (!item.notificationId || item.read !== true) return;
    await this.notifications.markUnread(item.notificationId).catch(() => undefined);
  }
}

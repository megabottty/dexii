import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { Entry } from '../../models/entry.model';
import { SecurityService } from '../../services/security.service';
import { DataService } from '../../services/data.service';
import { UpdateTimelineComponent, dayIndexAt, dayLabel, railProgress, scrollYForProgress, timeAgo } from './update-timeline.component';

const update = (id: string, content: string, timestamp: Date): Entry => ({
  id, crushId: 'c1', type: 'Update', content, timestamp, visibility: [], isSensitive: false
});

describe('UpdateTimelineComponent (DEX-44)', () => {
  let fixture: ComponentFixture<UpdateTimelineComponent>;
  const el = () => fixture.nativeElement as HTMLElement;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [UpdateTimelineComponent],
      providers: [
        provideRouter([]),
        { provide: SecurityService, useValue: { currentUserId: () => 'me', moderateContent: () => true } },
        // The timeline only calls these on DataService; stubbed so no real service (or network) starts.
        { provide: DataService, useValue: { reactToUpdate: async () => {}, commentOnUpdate: async () => {}, editUpdateComment: async () => {}, deleteUpdateComment: async () => {}, heartUpdateComment: async () => {} } }
      ]
    }).compileComponents();
    fixture = TestBed.createComponent(UpdateTimelineComponent);
    fixture.componentRef.setInput('crushName', 'Sunny');
  });

  it('groups updates by day, newest first', () => {
    const now = new Date();
    const yesterday = new Date(now.getTime() - 86_400_000);
    fixture.componentRef.setInput('entries', [update('a', 'older', yesterday), update('b', 'newer', now)]);
    fixture.detectChanges();
    const labels = Array.from(el().querySelectorAll('.ut-day__label')).map((n) => n.textContent?.trim());
    expect(labels).toEqual(['Today', 'Yesterday']);
    const texts = Array.from(el().querySelectorAll('.ut-bubble__text')).map((n) => n.textContent?.trim());
    expect(texts).toEqual(['newer', 'older']);
  });

  it('lets the owner share once something is typed, and says who it goes to', () => {
    fixture.componentRef.setInput('entries', []);
    fixture.componentRef.setInput('canPost', true);
    fixture.componentRef.setInput('audience', ['Ana', 'Ben']);
    fixture.detectChanges();
    const button = el().querySelector<HTMLButtonElement>('.ut-composer .ut-share')!;
    expect(button.textContent).toContain('Share Update');
    expect(button.disabled).toBe(true);
    expect(el().textContent).toContain('Goes to Ana, Ben');

    const shared: string[] = [];
    fixture.componentInstance.share.subscribe((text) => shared.push(text));
    fixture.componentInstance.draft.set('  We kissed!  ');
    fixture.detectChanges();
    button.click();
    expect(shared).toEqual(['We kissed!']);
  });

  it('shows friends no composer and no edit buttons on someone else’s update', () => {
    fixture.componentRef.setInput('entries', [{ ...update('a', 'hi', new Date()), userId: 'owner' }]);
    fixture.detectChanges();
    expect(el().querySelector('.ut-composer')).toBeNull();
    expect(el().querySelector('.ut-icon-btn')).toBeNull();
  });

  it('labels older days by date', () => {
    const today = new Date(2026, 9, 27);
    expect(dayLabel(new Date(2026, 9, 27, 9), today)).toBe('Today');
    expect(dayLabel(new Date(2026, 9, 26, 23), today)).toBe('Yesterday');
    expect(dayLabel(new Date(2025, 0, 2), today)).toContain('2025');
  });

  describe('reactions and the chat icon (DEX-45, DEX-71)', () => {
    const withActivity = (): Entry => ({
      ...update('u1', 'We kissed!', new Date()),
      userId: 'owner',
      owner: { id: 'owner', username: 'ana', displayName: 'Ana Lopez' },
      reactions: [
        { userId: 'ana', emoji: '😍' }, { userId: 'me', emoji: '😍' }, { userId: 'ben', emoji: '🔥' }
      ],
      comments: [
        { id: 'c1', userId: 'ana', content: 'omg', createdAt: new Date(), hearts: ['me'], user: { id: 'ana', username: 'ana' } }
      ]
    } as Entry);

    it('shows nothing to act on when the timeline is read-only (owner previewing as a friend)', () => {
      fixture.componentRef.setInput('entries', [withActivity()]);
      fixture.componentRef.setInput('interactive', false);
      fixture.detectChanges();
      expect(el().querySelector('.ut-bubble__text')?.textContent).toContain('We kissed!');
      expect(el().querySelector('.ut-reactions')).toBeNull();
      expect(el().querySelector('.ut-chat')).toBeNull();
    });

    it("lets a friend react and gives them the top-menu chat icon, with no word, on the owner's update", () => {
      fixture.componentRef.setInput('entries', [withActivity()]);
      fixture.detectChanges();
      expect(el().querySelector('.ut-reactions')).not.toBeNull();
      const chat = el().querySelector<HTMLButtonElement>('.ut-chat')!;
      expect(chat).toBeTruthy();
      expect(chat.querySelector('img')?.getAttribute('src')).toBe('icons/nav/chat.svg');
      expect(chat.textContent?.trim()).toBe('');
      expect(chat.getAttribute('aria-label')).toBe('Chat with Ana Lopez about this update');
    });

    it("opens the one-to-one chat with the update's owner, quoting the update", () => {
      const router = TestBed.inject(Router);
      const calls: unknown[][] = [];
      router.navigate = ((...args: unknown[]) => { calls.push(args); return Promise.resolve(true); }) as Router['navigate'];
      fixture.componentRef.setInput('entries', [withActivity()]);
      fixture.detectChanges();
      el().querySelector<HTMLButtonElement>('.ut-chat')!.click();
      expect(calls).toEqual([[['/chat'], { queryParams: { friendId: 'owner', friendName: 'Ana Lopez', quoteEntryId: 'u1' } }]]);
    });

    it('gives the owner no chat icon on their own update, but keeps reactions', () => {
      fixture.componentRef.setInput('entries', [{ ...withActivity(), userId: 'me' }]);
      fixture.componentRef.setInput('isCrushOwner', true);
      fixture.detectChanges();
      expect(el().querySelector('.ut-reactions')).not.toBeNull();
      expect(el().querySelector('.ut-chat')).toBeNull();
    });

    it('has no comments anywhere: no Comment link, comment list, comment box or expand-all', () => {
      fixture.componentRef.setInput('entries', [withActivity()]);
      fixture.detectChanges();
      expect(el().querySelector('.ut-comments-toggle')).toBeNull();
      expect(el().querySelector('.ut-comments')).toBeNull();
      expect(el().querySelector('.ut-add-comment')).toBeNull();
      expect(el().querySelector('.ut-expand-all')).toBeNull();
      expect(el().textContent).not.toMatch(/comment/i);
    });

    /** Arianne was confused by "🔥 1  🔥 +  Who reacted" (DEX-83): one emoji twice and a vague link. */
    describe('a reaction row that explains itself (DEX-83)', () => {
      const reacted = (reactions: Entry['reactions']): Entry => ({ ...withActivity(), reactions } as Entry);

      it('keeps the add button neutral instead of repeating the emoji you picked', () => {
        fixture.componentRef.setInput('entries', [reacted([{ userId: 'me', emoji: '🔥' }])]);
        fixture.detectChanges();
        const add = el().querySelector<HTMLButtonElement>('.ut-reaction--add')!;
        expect(add.textContent).not.toContain('🔥');
        expect(add.textContent).toContain('🙂');
      });

      it('says who reacted in plain words instead of a "Who reacted" link', () => {
        fixture.componentRef.setInput('entries', [reacted([{ userId: 'me', emoji: '🔥' }])]);
        fixture.detectChanges();
        expect(el().textContent).not.toContain('Who reacted');
        expect(el().querySelector('.ut-link')?.textContent?.trim()).toBe('You reacted');
      });

      it('names a friend alongside you, and sums up a crowd', () => {
        const ben = { id: 'ben', username: 'ben', displayName: 'Ben Ray' };
        const cat = { id: 'cat', username: 'cat', displayName: 'Cat Ng' };
        const dee = { id: 'dee', username: 'dee', displayName: 'Dee Oh' };
        const c = fixture.componentInstance;
        expect(c.reactionSummary(reacted([{ userId: 'ben', emoji: '🔥', user: ben }]))).toBe('Ben Ray reacted');
        expect(c.reactionSummary(reacted([{ userId: 'me', emoji: '🔥' }, { userId: 'ben', emoji: '😍', user: ben }]))).toBe('You and Ben Ray reacted');
        expect(c.reactionSummary(reacted([{ userId: 'ben', emoji: '🔥', user: ben }, { userId: 'cat', emoji: '🔥', user: cat }, { userId: 'dee', emoji: '😍', user: dee }])))
          .toBe('Ben Ray and 2 others reacted');
      });

      it('opens the list of who reacted with what when the summary is tapped', () => {
        fixture.componentRef.setInput('entries', [reacted([{ userId: 'me', emoji: '🔥' }])]);
        fixture.detectChanges();
        el().querySelector<HTMLButtonElement>('.ut-link')!.click();
        fixture.detectChanges();
        expect(el().querySelector('.ut-who')?.textContent).toContain('You');
      });
    });

    it('counts each emoji and marks yours', () => {
      fixture.componentRef.setInput('entries', [withActivity()]);
      fixture.detectChanges();
      expect(fixture.componentInstance.reactionCounts(withActivity())).toEqual([
        { emoji: '😍', count: 2, mine: true },
        { emoji: '🔥', count: 1, mine: false }
      ]);
    });

    it("shows a friend's post with their name, lets the crush's owner delete it but not edit it", () => {
      fixture.componentRef.setInput('entries', [{ ...withActivity(), userId: 'ana', owner: { id: 'ana', username: 'ana', displayName: 'Ana' } } as any]);
      fixture.componentRef.setInput('canPost', true);
      fixture.componentRef.setInput('isCrushOwner', true);
      fixture.detectChanges();
      expect(el().querySelector('.ut-bubble__author')?.textContent).toContain('ana');
      const labels = Array.from(el().querySelectorAll('.ut-bubble__actions button')).map((b) => b.getAttribute('aria-label'));
      expect(labels).toEqual(['Delete update']);
    });

    it('shows a status change as its own entry that nobody can edit', () => {
      fixture.componentRef.setInput('entries', [{ ...update('s1', 'Dating', new Date()), type: 'StatusChange', userId: 'me' }]);
      fixture.componentRef.setInput('isCrushOwner', true);
      fixture.componentRef.setInput('sharedWith', 'Shared with Ana, Ben');
      fixture.detectChanges();
      expect(el().querySelector('.ut-status')?.textContent?.replace(/\s+/g, ' ')).toContain('Status changed to Dating');
      expect(el().textContent).toContain('Shared with Ana, Ben');
      const labels = Array.from(el().querySelectorAll('.ut-bubble__actions button')).map((b) => b.getAttribute('aria-label'));
      expect(labels).toEqual(['Delete update']);
    });

    it('shows a status change with the old status, and a Feels change, neither editable (DEX-68)', () => {
      fixture.componentRef.setInput('entries', [
        { ...update('s2', 'Dating', new Date()), type: 'StatusChange', previousStatus: 'Crush', userId: 'me' },
        { ...update('f1', 'Slow burn, Butterflies', new Date(Date.now() - 1000)), type: 'FeelsChange', userId: 'me' }
      ]);
      fixture.componentRef.setInput('isCrushOwner', true);
      fixture.detectChanges();
      expect(el().querySelector('.ut-status')?.textContent?.replace(/\s+/g, ' ')).toContain('Status changed from Crush to Dating');
      expect(el().querySelector('.ut-feels')?.textContent?.replace(/\s+/g, ' ')).toContain('The Feels: Slow burn, Butterflies');
      const labels = Array.from(el().querySelectorAll('.ut-bubble__actions button')).map((b) => b.getAttribute('aria-label'));
      expect(labels).toEqual(['Delete update', 'Delete update']);
    });

    it('sends a reaction through the data service', () => {
      const data = TestBed.inject(DataService);
      const calls: string[] = [];
      data.reactToUpdate = async (_id: string, emoji: string) => { calls.push(emoji); };
      fixture.componentRef.setInput('entries', [withActivity()]);
      fixture.detectChanges();
      fixture.componentInstance.react(withActivity(), '💗');
      expect(calls).toEqual(['💗']);
    });

    it('words comment times like Instagram', () => {
      const now = new Date(2026, 9, 27, 12, 0, 0);
      expect(timeAgo(new Date(2026, 9, 27, 11, 59, 30), now)).toBe('now');
      expect(timeAgo(new Date(2026, 9, 27, 11, 55), now)).toBe('5m');
      expect(timeAgo(new Date(2026, 9, 27, 9, 0), now)).toBe('3h');
      expect(timeAgo(new Date(2026, 9, 25, 12, 0), now)).toBe('2d');
    });
  });

  /** DEX-63: the heart rail is a slider for moving through older updates, with the top-menu heart as its handle. */
  describe('heart rail slider (DEX-63)', () => {
    const days = () => {
      const now = new Date();
      return [0, 1, 2].map((d) => update(`d${d}`, `day ${d}`, new Date(now.getTime() - d * 86_400_000)));
    };

    it('has no stickers on the updates any more', () => {
      fixture.componentRef.setInput('entries', days());
      fixture.detectChanges();
      expect(el().querySelector('.ut-item__sticker')).toBeNull();
      expect(el().textContent).not.toMatch(/[🌸🌷🦋✨💫]/u);
    });

    it('draws the rail, but only shows the heart handle when the timeline is longer than the screen', () => {
      fixture.componentRef.setInput('entries', days());
      fixture.detectChanges();
      expect(el().querySelector('.ut-rail')).not.toBeNull();
      expect(el().querySelector('.ut-rail__handle')).toBeNull();
      fixture.componentInstance.scrollable.set(true);
      fixture.detectChanges();
      const handle = el().querySelector<HTMLElement>('.ut-rail__handle')!;
      expect(handle.getAttribute('role')).toBe('slider');
      expect(handle.querySelector('img')?.getAttribute('src')).toBe('icons/nav/crushes.svg');
      expect(handle.getAttribute('aria-valuetext')).toBe('Today');
    });

    it('moves a day at a time with the arrow keys', () => {
      fixture.componentRef.setInput('entries', days());
      fixture.detectChanges();
      const viewport = window.innerHeight;
      // Lay the three days out 500px apart, as a real page would.
      const realRect = Element.prototype.getBoundingClientRect;
      Element.prototype.getBoundingClientRect = function (this: Element) {
        const all = Array.from(document.querySelectorAll('.ut-day'));
        const i = all.indexOf(this);
        if (i >= 0) return { top: i * 500, height: 500, bottom: i * 500 + 500 } as DOMRect;
        if (this.classList.contains('ut-timeline')) return { top: 0, height: 1500, bottom: 1500 } as DOMRect;
        return realRect.call(this);
      };
      const scrolls: number[] = [];
      const realScroll = window.scrollTo;
      window.scrollTo = ((opts: ScrollToOptions) => { scrolls.push(Math.round(Number(opts.top))); }) as typeof window.scrollTo;
      try {
        fixture.componentInstance.scrollable.set(true);
        fixture.detectChanges();
        const handle = el().querySelector<HTMLElement>('.ut-rail__handle')!;
        handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
        expect(scrolls.at(-1)).toBe(Math.max(0, Math.round(500 - viewport * 0.35 + 1)));
        handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
        expect(scrolls.at(-1)).toBe(Math.max(0, Math.round(1000 - viewport * 0.35 + 1)));
      } finally {
        Element.prototype.getBoundingClientRect = realRect;
        window.scrollTo = realScroll;
      }
    });

    it('turns scroll position into how far along the rail the heart sits, and back', () => {
      const layout = { timelineTop: 1000, timelineHeight: 2000, viewportHeight: 800 };
      expect(railProgress({ ...layout, scrollY: 0 })).toBe(0);
      expect(railProgress({ ...layout, scrollY: 1720 })).toBeCloseTo(0.5);
      expect(railProgress({ ...layout, scrollY: 99_999 })).toBe(1);
      expect(scrollYForProgress(0.5, layout)).toBeCloseTo(1720);
      expect(scrollYForProgress(0, { ...layout, timelineTop: 10 })).toBe(0);
    });

    it('finds the day at a point on the page', () => {
      expect(dayIndexAt([0, 500, 1000], 250)).toBe(0);
      expect(dayIndexAt([0, 500, 1000], 500)).toBe(1);
      expect(dayIndexAt([0, 500, 1000], 5000)).toBe(2);
      expect(dayIndexAt([100, 500], 0)).toBe(0);
    });
  });
});

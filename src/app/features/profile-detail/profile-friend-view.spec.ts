import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CrushStatus } from '../../core/models/crush-profile.model';
import { FriendsApiService } from '../../core/services/friends-api.service';
import { ModalService } from '../../core/services/modal.service';
import { ProfileDetailComponent } from './profile-detail.component';

const ID = '6b0000000000000000000077';
const json = (body: unknown) =>
  Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));

/** A friend's crush should read like your own crush page: the crush first, big name, chat as an icon (DEX-77). */
describe("A friend's crush page (DEX-77)", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('dexii_api_token', 'token');
    vi.stubGlobal('fetch', vi.fn(() => json([])));
    TestBed.configureTestingModule({
      imports: [ProfileDetailComponent],
      providers: [
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ id: ID })), queryParamMap: of(convertToParamMap({})), snapshot: { paramMap: convertToParamMap({ id: ID }), queryParamMap: convertToParamMap({}) } } }
      ]
    });
    vi.spyOn(TestBed.inject(ModalService), 'show').mockImplementation(() => undefined);
    vi.spyOn(TestBed.inject(FriendsApiService), 'getSharedCrush').mockResolvedValue({
      kind: 'ok',
      crush: { id: ID, userId: 'geoff', nickname: 'Bekah', displayName: 'nickname', status: CrushStatus.Crush, visibility: [], sharedEntries: [], lastInteraction: new Date(), redFlags: 0 } as any,
      ownerId: 'geoff',
      ownerName: 'Geoff'
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  const render = async () => {
    const fixture = TestBed.createComponent(ProfileDetailComponent);
    fixture.detectChanges();
    for (let i = 0; i < 6; i++) { await new Promise((r) => setTimeout(r, 0)); fixture.detectChanges(); }
    return fixture.nativeElement as HTMLElement;
  };

  it('has no "Shared by" bar', async () => {
    const root = await render();
    expect(root.textContent).toContain('Bekah');
    expect(root.textContent).not.toMatch(/Shared by/i);
  });

  it('shows the name as the big profile heading, with whose crush it is under it', async () => {
    const root = await render();
    const name = root.querySelector('h1.profile-name');
    expect(name?.textContent?.trim()).toBe('Bekah');
    expect(root.querySelector('.friend-crush-owner')?.textContent?.trim()).toBe('Geoff’s crush');
  });

  it('puts chat as an icon beside the name instead of a card above the crush', async () => {
    const root = await render();
    expect(root.querySelector('.read-only-chat-card')).toBeNull();
    const chat = root.querySelector<HTMLAnchorElement>('a[aria-label="Chat with Geoff about Bekah"]');
    expect(chat).toBeTruthy();
    expect(chat!.querySelector('img')?.getAttribute('src')).toBe('icons/nav/chat.svg');
    const name = root.querySelector('h1.profile-name')!;
    expect(name.compareDocumentPosition(chat!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

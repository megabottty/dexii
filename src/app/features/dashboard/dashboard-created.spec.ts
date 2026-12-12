import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DataService } from '../../core/services/data.service';
import { DashboardComponent } from './dashboard.component';

const json = (body: unknown) =>
  Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));

describe('Stash card shows when the crush profile was created (DEX-76)', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('dexii_api_token', 'token');
    // Created in March, last touched in November: the card must show March.
    const sunny = { _id: '6b0000000000000000000076', nickname: 'Sunny', status: 'Crush', visibility: [],
      createdAt: '2026-03-05T12:00:00.000Z', lastInteraction: '2026-11-20T12:00:00.000Z' };
    vi.stubGlobal('fetch', vi.fn((url: string) => json(String(url).endsWith('/crushes') ? [sunny] : [])));
    TestBed.configureTestingModule({ imports: [DashboardComponent], providers: [provideRouter([])] });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('says "Profile Created" with the created date, not "Profile Active"', async () => {
    await TestBed.inject(DataService).refreshCrushes({ force: true });
    const fixture = TestBed.createComponent(DashboardComponent);
    fixture.detectChanges();
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();
    const text = (fixture.nativeElement as HTMLElement).textContent || '';
    expect(text).toContain('Profile Created • Mar 5');
    expect(text).not.toContain('Profile Active');
  });
});

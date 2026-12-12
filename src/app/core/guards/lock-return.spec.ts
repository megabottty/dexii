import { TestBed } from '@angular/core/testing';
import { ActivatedRouteSnapshot, Router, RouterStateSnapshot, UrlTree, provideRouter } from '@angular/router';
import { Component } from '@angular/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SecurityService } from '../services/security.service';
import { lockGuard } from './lock.guard';

@Component({ standalone: true, template: '' })
class BlankComponent {}

/**
 * Tapping a notification while Dexii is locked or signed out should land you on what you
 * tapped once you're back in, not on the Stash (DEX-84).
 */
describe('Coming back to where you were headed after unlocking (DEX-84)', () => {
  const target = '/profile/abc?update=e1';

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    TestBed.configureTestingModule({
      providers: [provideRouter([
        { path: 'lock', component: BlankComponent },
        { path: 'login', component: BlankComponent },
        { path: 'dashboard', component: BlankComponent },
        { path: 'profile/:id', component: BlankComponent }
      ])]
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  const runGuard = (url: string) =>
    TestBed.runInInjectionContext(() => lockGuard({} as ActivatedRouteSnapshot, { url } as RouterStateSnapshot)) as UrlTree;

  it('sends a locked user to the PIN pad with the page they wanted', () => {
    localStorage.setItem('dexii_api_token', 'token');
    localStorage.setItem('dexii_pin', '1234');
    const tree = runGuard(target);
    expect(tree.toString()).toBe('/lock?returnUrl=' + encodeURIComponent(target));
  });

  it('sends a signed-out user to login with the page they wanted', () => {
    const tree = runGuard(target);
    expect(tree.toString()).toBe('/login?returnUrl=' + encodeURIComponent(target));
  });

  it('goes to that page after unlocking', async () => {
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/lock?returnUrl=' + encodeURIComponent(target));
    TestBed.inject(SecurityService).goToReturnUrl();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(router.url).toBe(target);
  });

  it('goes to the Stash when there is nowhere to return to', async () => {
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/lock');
    TestBed.inject(SecurityService).goToReturnUrl();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(router.url).toBe('/dashboard');
  });

  it('ignores a return address outside Dexii or back to the lock screen', async () => {
    const router = TestBed.inject(Router);
    for (const bad of ['https://evil.example', '//evil.example', '/lock', '/login?returnUrl=%2Flock']) {
      await router.navigateByUrl('/lock?returnUrl=' + encodeURIComponent(bad));
      TestBed.inject(SecurityService).goToReturnUrl();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(router.url).toBe('/dashboard');
    }
  });
});

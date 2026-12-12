import { Injectable, signal, inject } from '@angular/core';
import { Router } from '@angular/router';
import { ModalService } from './modal.service';
import { getApiBaseUrl } from '../config/api-config';
import { promotePendingSettings } from './user-settings.storage';
import { SubscriptionService } from './subscription.service';

@Injectable({
  providedIn: 'root'
})
export class SecurityService {
  private router = inject(Router);
  private modal = inject(ModalService);
  private subscription = inject(SubscriptionService);
  private apiBase = getApiBaseUrl();

  private _isVerified18 = signal<boolean>(false);
  public isVerified18 = this._isVerified18.asReadonly();
  private _needsPinSetup = signal<boolean>(false);
  public needsPinSetup = this._needsPinSetup.asReadonly();

  // New logged in state
  private _isLoggedIn = signal<boolean>(false);
  public isLoggedIn = this._isLoggedIn.asReadonly();

  private _currentUser = signal<string | null>(localStorage.getItem('dexii_api_username'));
  public currentUser = this._currentUser.asReadonly();

  // The backend keys friends and messages off the Mongo user id, not the username,
  // so it is stored alongside the token for those APIs to use.
  private _currentUserId = signal<string | null>(localStorage.getItem('dexii_api_user_id'));
  public currentUserId = this._currentUserId.asReadonly();

  // 1. The core state of the app's privacy
  private _isLocked = signal<boolean>(true);
  private _userPin = signal<string | null>(null); // In a real app, this would be hashed in storage

  // 2. Publicly accessible Read-Only signal
  public isLocked = this._isLocked.asReadonly();

  constructor() {
    const savedPin = localStorage.getItem('dexii_pin');
    const savedToken = localStorage.getItem('dexii_api_token');

    if (savedToken) {
      this._isLoggedIn.set(true);
    } else {
      this._isLoggedIn.set(false);
    }

    if (savedPin && /^\d{4}$/.test(savedPin)) {
      this._userPin.set(savedPin);
      this._isLocked.set(true);
    } else if (savedToken) {
      // If we have a token but no pin (maybe cleared?), we should probably still lock
      this._isLocked.set(true);
      this._needsPinSetup.set(false);
    } else {
      this._isLocked.set(true);
      this._needsPinSetup.set(true);
      this._userPin.set(null);
      localStorage.removeItem('dexii_pin');
    }

    this.restoreUnlockAfterUpdate(Boolean(savedToken));
  }

  /**
   * The app reloads itself to apply a new deploy (AppUpdateService). That reload
   * is not a real app launch, so if it happened seconds ago and the user was
   * signed in, skip the PIN pad instead of bouncing them back to it.
   */
  private restoreUnlockAfterUpdate(hasToken: boolean): void {
    try {
      const raw = sessionStorage.getItem('dexii_update_reload_at');
      if (!raw) return;
      sessionStorage.removeItem('dexii_update_reload_at');
      const age = Date.now() - Number(raw);
      if (hasToken && Number.isFinite(age) && age >= 0 && age < 30000) {
        this._isLocked.set(false);
      }
    } catch {
      // sessionStorage unavailable: fall back to the normal locked start.
    }
  }

  // 3. Logic to unlock the app
  async verifyPassword(username: string, password: string): Promise<boolean> {
    try {
      const trimmedUser = username.trim();
      const response = await fetch(`${this.apiBase}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: trimmedUser, password })
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.message || 'Invalid username or password.');
      }
      localStorage.setItem('dexii_api_token', data.token);
      localStorage.setItem('dexii_api_username', data.user?.username || trimmedUser);
      this.storeUserId(data?.user?.id);
      this.subscription.setTier(data?.user?.subscriptionTier);
      this._currentUser.set(data.user?.username || trimmedUser);
      this._isLoggedIn.set(true);
      // Credentials were just typed, so there's nothing to re-prove: the PIN only
      // guards a session that's resumed or locked later (DEX-23).
      this._isLocked.set(false);
      this._needsPinSetup.set(false);
      return true;
    } catch (err: any) {
      console.error('Auth API error:', err);
      throw err;
    }
  }

  /** Human-readable reason the last PIN check failed (from the server when available). */
  readonly lastPinError = signal<string | null>(null);

  /** Checks the PIN (server first, then the copy on this device) and, if asked, unlocks and moves on (DEX-84). */
  async verifyPin(input: string, shouldNavigate: boolean = true): Promise<boolean> {
    const username = localStorage.getItem('dexii_api_username');
    const token = localStorage.getItem('dexii_api_token');
    this.lastPinError.set(null);

    // 1. Try verifying against backend endpoint
    if (token || username) {
      try {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (token) headers['x-auth-token'] = token;

        const response = await fetch(`${this.apiBase}/auth/verify-pin`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ pin: input, username: username || undefined })
        });

        if (response.ok) {
          localStorage.setItem('dexii_pin', input);
          this._userPin.set(input);
          this._isLoggedIn.set(true);

          if (shouldNavigate) {
            this._isLocked.set(false);
            this.goToReturnUrl();
          }
          return true;
        }

        // Keep the server's reason (e.g. "User not found", "No PIN is set") so
        // the lock screen can say more than a generic "Incorrect PIN".
        try {
          const body = await response.json();
          if (body?.message && body.message !== 'Incorrect PIN') this.lastPinError.set(String(body.message));
        } catch {
          // Non-JSON error body; the generic message is fine.
        }
      } catch (err) {
        console.error('Verify PIN API error, checking local fallback:', err);
        this.lastPinError.set('Could not reach Dexii to check your PIN. Check your connection and try again.');
      }
    }

    // 2. Fallback to local pin if offline or stored locally
    const savedPin = this._userPin() || localStorage.getItem('dexii_pin');
    if (savedPin && input === savedPin) {
      this._userPin.set(savedPin);
      this._isLoggedIn.set(true);
      if (shouldNavigate) {
        this._isLocked.set(false);
        this.goToReturnUrl();
      }
      return true;
    }
    return false;
  }

  /**
   * After a PIN or password, goes back to the page the user was heading to when the lock
   * guard stopped them (its ?returnUrl=, e.g. an update tapped in a notification), or the
   * Stash when there isn't one (DEX-84). Only paths inside Dexii are followed, never another
   * site or the lock and login screens themselves.
   */
  goToReturnUrl(): void {
    const raw = this.router.parseUrl(this.router.url).queryParams['returnUrl'];
    const safe = typeof raw === 'string' && raw.startsWith('/') && !raw.startsWith('//') && !raw.startsWith('/\\')
      && !/^\/(lock|login)(\b|\?|$)/.test(raw);
    void this.router.navigateByUrl(safe ? raw : '/dashboard');
  }

  // 4. Manual lock (e.g., a "Lock Now" button)
  lockApp(): void {
    this._isLocked.set(true);
    this.router.navigate(['/lock']);
  }

  // 6. Stealth Toggle (Simulation)
  toggleStealthMode(): void {
    // This would swap the app icon or change the manifest in a real build
    this.modal.show("Stealth Mode Activated. The app icon will now appear as 'Simple Notes' on your home screen.");
  }

  // 7. 18+ Verification
  verifyAge(): void {
    // Mocking an external ID verification flow or AI face analysis
    this.modal.confirm(
      "Please confirm you are 18+ to access intimate content. This requires ID verification.",
      () => {
        this._isVerified18.set(true);
      }
    );
  }

  // 8. Content Moderation (Mock)
  moderateContent(content: string | undefined | null): boolean {
    if (!content) return true;
    // Mock logic for AI moderation
    const bannedWords = ['badword1', 'badword2']; // Example
    return !bannedWords.some(word => content.toLowerCase().includes(word));
  }

  // 5. Initial setup
  async setInitialPin(newPin: string): Promise<void> {
    if (!/^\d{4}$/.test(newPin)) {
      return;
    }
    // We now have a confirmation step, so we store it as pending
    localStorage.setItem('dexii_pending_pin', newPin);

    try {
      const password = sessionStorage.getItem('dexii_pending_password');
      if (!password) throw new Error('Password is missing. Please return to signup.');
      await this.registerUser(password, newPin);
      this.router.navigate(['/signup-email-confirmation']);
    } catch (err: any) {
      this.modal.show("Error: " + err.message);
    }
  }

  finalizeSetup(finalPin: string): void {
    const pendingUsername = localStorage.getItem('dexii_pending_username');
    const username = localStorage.getItem('dexii_api_username') || pendingUsername;
    if (pendingUsername && !localStorage.getItem('dexii_api_username')) {
      // Move pending values to the active keys once registration is complete
      localStorage.setItem('dexii_api_username', pendingUsername);
      promotePendingSettings(pendingUsername);
      localStorage.removeItem('dexii_pending_username');
      localStorage.removeItem('dexii_pending_email');
      localStorage.removeItem('dexii_pending_bio');
      localStorage.removeItem('dexii_pending_relationshipStatus');
      localStorage.removeItem('dexii_pending_lookingFor');
      localStorage.removeItem('dexii_pending_interestedIn');
      localStorage.removeItem('dexii_pending_loveLanguage');
      localStorage.removeItem('dexii_pending_idealDate');
    }
    this._currentUser.set(username);
    localStorage.setItem('dexii_pin', finalPin);
    this._userPin.set(finalPin);
    this._needsPinSetup.set(false);
    this._isLoggedIn.set(true);
    // They set this PIN seconds ago: no need to type it again. The PIN still
    // protects every later open. One last setup step: notifications.
    this._isLocked.set(false);
    try { sessionStorage.removeItem('dexii_pending_password'); } catch { /* ignore */ }
    this.router.navigate(['/signup-notifications']);
  }

  async registerUser(password: string, pin: string): Promise<void> {
    const username = localStorage.getItem('dexii_pending_username');
    const email = localStorage.getItem('dexii_pending_email');
    const bio = localStorage.getItem('dexii_pending_bio');
    const firstName = localStorage.getItem('dexii_pending_firstName') || '';
    const lastName = localStorage.getItem('dexii_pending_lastName') || '';
    const inviteToken = localStorage.getItem('dexii_invite_token') || '';

    if (!username) throw new Error('Username missing');
    if (!email) throw new Error('Email is required');

    const response = await fetch(`${this.apiBase}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password, pin, email, bio, firstName, lastName, inviteToken })
    });

    const payload = await response.json();

    if (!response.ok) {
      throw new Error(payload.message || 'Registration failed');
    }

    if (!payload.emailSent && !payload.debugMode) {
      throw new Error(payload.message || 'Verification email could not be sent. Please try again.');
    }
  }

  async verifyEmailCode(code: string): Promise<void> {
    // Prefer pending username (set during signup) over the existing logged-in username
    const username = localStorage.getItem('dexii_pending_username') || localStorage.getItem('dexii_api_username');
    if (!username) throw new Error('Username missing');

    const response = await fetch(`${this.apiBase}/auth/verify-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, code })
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.message || 'Verification failed');
    }

    const data = await response.json();
    localStorage.setItem('dexii_api_token', data.token);
    this.storeUserId(data?.user?.id);

    // The invite is consumed server-side on verification; clear it either way.
    localStorage.removeItem('dexii_invite_token');
    if (data?.invitedBy) {
      localStorage.setItem('dexii_invited_by', String(data.invitedBy));
    }

    // We get the pin from pending since it wasn't saved to dexii_pin yet
    const pendingPin = localStorage.getItem('dexii_pending_pin');
    if (pendingPin) {
       this.finalizeSetup(pendingPin);
    }
  }

  async resendVerificationCode(): Promise<void> {
    const username = localStorage.getItem('dexii_pending_username') || localStorage.getItem('dexii_api_username');
    if (!username) throw new Error('Username missing');

    const response = await fetch(`${this.apiBase}/auth/resend-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username })
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.message || 'Failed to resend code');
    }
  }

  recoverPinToDefault(): void {
    this.setInitialPin('1111');
  }

  /** Persists the backend user id when an auth response provides one. */
  private storeUserId(id: unknown): void {
    if (typeof id !== 'string' && typeof id !== 'number') return;
    const value = String(id);
    if (!value) return;
    localStorage.setItem('dexii_api_user_id', value);
    this._currentUserId.set(value);
  }

  /** Auth header for backend calls; the API expects the token as `x-auth-token`. */
  authHeaders(): Record<string, string> {
    const token = localStorage.getItem('dexii_api_token');
    return token ? { 'x-auth-token': token } : {};
  }

  resetPinSetup(): void {
    localStorage.removeItem('dexii_pin');
    localStorage.removeItem('dexii_api_token');
    localStorage.removeItem('dexii_api_username');
    localStorage.removeItem('dexii_api_user_id');
    this._currentUser.set(null);
    this._currentUserId.set(null);
    this._userPin.set(null);
    this._isLoggedIn.set(false);
    this._isLocked.set(true);
    this._needsPinSetup.set(true);
    this.router.navigate(['/login']);
  }

  private beforeLogoutHooks: Array<() => void> = [];

  /**
   * Registers work that must start while the session is still valid, e.g.
   * telling the server to forget this device's push token. Hooks run
   * synchronously before the session is cleared; any async work they kick off
   * must capture what it needs (like auth headers) before its first await.
   */
  registerBeforeLogout(hook: () => void): void {
    this.beforeLogoutHooks.push(hook);
  }

  logout(): void {
    for (const hook of this.beforeLogoutHooks) {
      try {
        hook();
      } catch (err) {
        console.warn('Before-logout hook failed:', err);
      }
    }
    this.clearSession();
    this.router.navigate(['/login']);
  }

  /**
   * Clears all local session state (token, PIN, lock) without navigating.
   * Used when landing on a public route like a fresh invite signup link,
   * so a stale logged-in session in the same browser can't interfere with
   * starting a brand-new account.
   */
  clearSession(): void {
    localStorage.removeItem('dexii_api_token');
    localStorage.removeItem('dexii_api_username');
    localStorage.removeItem('dexii_api_user_id');
    localStorage.removeItem('dexii_pin');
    this._currentUser.set(null);
    this._currentUserId.set(null);
    this._userPin.set(null);
    this._isLoggedIn.set(false);
    this._isLocked.set(true);
    this._needsPinSetup.set(false);
  }
}

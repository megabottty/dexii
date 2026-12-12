import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { SecurityService } from '../services/security.service';

/**
 * Keeps signed-out users on the login page and locked users on the PIN pad.
 * The page they were heading to (for example an update they tapped in a
 * notification) rides along as ?returnUrl= so they land on it once they're
 * back in, instead of on the Stash (DEX-84).
 */
export const lockGuard: CanActivateFn = (route, state) => {
  const securityService = inject(SecurityService);
  const router = inject(Router);
  const queryParams = state.url && state.url !== '/' && state.url !== '/dashboard' ? { returnUrl: state.url } : {};

  if (!securityService.isLoggedIn()) {
    return router.createUrlTree(['/login'], { queryParams });
  }

  if (securityService.isLocked()) {
    return router.createUrlTree(['/lock'], { queryParams });
  }
  return true;
};

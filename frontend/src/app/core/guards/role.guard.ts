import { inject } from "@angular/core";
import { CanActivateChildFn, Router } from "@angular/router";
import { catchError, map, of } from "rxjs";

import { AuthService } from "../auth/auth.service";
import { BoundAuthSessionError, createBoundAuthContext } from "../auth/bound-auth-context";

export const roleGuard: CanActivateChildFn = (childRoute) => {
  const authService = inject(AuthService);
  const router = inject(Router);
  const login = () => router.createUrlTree(["/login"]);
  const dashboard = () => router.createUrlTree(["/dashboard"]);

  const owner = readToken(authService);
  const context = bindToken(owner);
  if (!context) return login();

  const allowedRoles = childRoute.data?.["allowedRoles"] as string[] | undefined;
  if (!allowedRoles || allowedRoles.length === 0) return true;

  const staleDecision = (current: string | null) => {
    if (!bindToken(current)) return login();
    return router.lastSuccessfulNavigation() ? false : dashboard();
  };

  return authService.me(context).pipe(
    map((profile) => {
      const current = readToken(authService);
      if (current !== owner) return staleDecision(current);

      const hasAllowedRole = profile.roles.some((role) => allowedRoles.includes(role));
      return hasAllowedRole ? true : dashboard();
    }),
    catchError((error: unknown) => {
      const current = readToken(authService);
      if (error instanceof BoundAuthSessionError || current !== owner) {
        return of(staleDecision(current));
      }

      try {
        authService.logout();
      } catch {
        // Redirect even when the browser prevents clearing local storage.
      }
      return of(login());
    }),
  );
};

function readToken(authService: AuthService): string | null {
  try {
    return authService.getToken();
  } catch {
    return null;
  }
}

function bindToken(token: string | null) {
  try {
    return createBoundAuthContext(token);
  } catch {
    return null;
  }
}

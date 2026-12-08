import { inject } from "@angular/core";
import { CanActivateChildFn, Router } from "@angular/router";
import { map } from "rxjs";

import { AuthService } from "../auth/auth.service";

export const roleGuard: CanActivateChildFn = (childRoute) => {
  const authService = inject(AuthService);
  const router = inject(Router);
  const login = () => router.createUrlTree(["/login"]);
  const dashboard = () => router.createUrlTree(["/dashboard"]);

  const owner = authService.getSessionId();
  if (!owner) return login();

  const allowedRoles = childRoute.data?.["allowedRoles"] as string[] | undefined;
  if (!allowedRoles || allowedRoles.length === 0) return true;

  return authService.verifySession().pipe(
    map((profile) => {
      const current = authService.getSessionId();
      if (!current) return login();
      if (!profile || current !== owner) return router.lastSuccessfulNavigation() ? false : dashboard();
      const hasAllowedRole = profile.roles.some((role) => allowedRoles.includes(role));
      return hasAllowedRole ? true : dashboard();
    }),
  );
};

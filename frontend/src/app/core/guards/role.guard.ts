import { inject } from "@angular/core";
import { CanActivateChildFn, RedirectCommand, Router } from "@angular/router";
import { map } from "rxjs";

import { AuthService } from "../auth/auth.service";

export const roleGuard: CanActivateChildFn = (childRoute) => {
  const authService = inject(AuthService);
  const router = inject(Router);
  const login = () => router.createUrlTree(["/login"]);
  // A cold start whose verification ends in a 401 shows the same notice as the shell: the session ended.
  const ended = () => authService.session().reason === "ended"
    ? new RedirectCommand(login(), { state: { sessionNotice: "Tu sesión terminó. Vuelve a iniciar sesión." } })
    : login();
  const dashboard = () => router.createUrlTree(["/dashboard"]);

  const owner = authService.getSessionId();
  if (!owner) return login();

  const allowedRoles = childRoute.data?.["allowedRoles"] as string[] | undefined;
  if (!allowedRoles || allowedRoles.length === 0) return true;

  return authService.verifySession().pipe(
    map((profile) => {
      const current = authService.getSessionId();
      if (!current) return ended();
      if (!profile || current !== owner) return router.lastSuccessfulNavigation() ? false : dashboard();
      const hasAllowedRole = profile.roles.some((role) => allowedRoles.includes(role));
      return hasAllowedRole ? true : dashboard();
    }),
  );
};

import { DestroyRef, inject } from '@angular/core';

import { AuthService } from './auth.service';

/** Capture before opening the dialog or yielding to asynchronous work. */
export function injectSessionIntent(): () => () => boolean {
  const auth = inject(AuthService);
  const lifecycle = inject(DestroyRef);
  return () => {
    const owner = auth.getSessionId();
    return () => owner !== null && !lifecycle.destroyed && auth.getSessionId() === owner;
  };
}

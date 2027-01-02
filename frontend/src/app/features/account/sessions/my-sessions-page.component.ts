import { afterNextRender, Component, DestroyRef, inject, Injector, signal, OnInit, ChangeDetectionStrategy } from "@angular/core";
import { ActivatedRoute, Router } from "@angular/router";
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from "@angular/forms";
import { HttpErrorResponse } from "@angular/common/http";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { DatePipe } from "@angular/common";
import { timeout } from "rxjs";
import { AuthService } from "../../../core/auth/auth.service";
import { ConfirmationDialogComponent } from "../../../shared/security/confirmation-dialog.component";
import { sensitiveAction } from "../../../shared/security/sensitive-action";
import { OwnSessionService, SessionEntry, SessionList } from "./own-session.service";

type Row = SessionEntry & { label: string };

@Component({
  selector: "app-my-sessions",
  imports: [DatePipe, ConfirmationDialogComponent, ReactiveFormsModule],
  templateUrl: "./my-sessions-page.component.html",
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: "./my-sessions-page.component.css",
})
export class MySessionsPageComponent implements OnInit {
  private readonly service = inject(OwnSessionService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  readonly changeForm = inject(NonNullableFormBuilder).group({
    current: ["", [Validators.required, Validators.maxLength(1024)]],
    next: ["", [Validators.required, Validators.maxLength(256)]],
    confirm: ["", Validators.required],
  });
  readonly changing = signal(false);
  readonly savingPassword = signal(false);
  readonly passwordError = signal("");
  readonly flow = sensitiveAction("sessions");
  readonly data = signal<SessionList | null>(null);
  readonly rows = signal<Row[]>([]);
  readonly loading = signal(false);
  readonly notice = signal("");
  readonly dialog = signal<{ rows: Row[]; all: boolean; label: string } | null>(null);
  readonly selected = new Set<string>();
  readonly index = signal(0);
  private cursors: (string | null)[] = [null];

  ngOnInit() {
    const rotationNotice = this.service.takeRotationNotice();
    let skipInitialForm = rotationNotice !== null;
    if (rotationNotice) {
      this.notice.set(rotationNotice);
      afterNextRender(() => {
        if (!this.destroyRef.destroyed) document.getElementById("sessions-title")?.focus();
      }, { injector: this.injector });
    }
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(params => {
      if (params.get("password") === "change" && !skipInitialForm) this.showPasswordChange();
      skipInitialForm = false;
    });
    this.reload();
  }

  showPasswordChange(button?: HTMLElement) {
    if (this.savingPassword()) return;
    this.changing.set(true);
    afterNextRender(() => {
      if (!this.destroyRef.destroyed) (button?.ownerDocument ?? document).getElementById("account-current-password")?.focus();
    }, { injector: this.injector });
  }

  cancelPasswordChange(button: HTMLElement) {
    if (this.savingPassword()) return;
    this.changeForm.reset();
    this.passwordError.set("");
    this.changing.set(false);
    afterNextRender(() => {
      if (!this.destroyRef.destroyed) button.focus();
    }, { injector: this.injector });
  }

  changePassword(heading: HTMLElement) {
    if (this.savingPassword() || !this.flow.current()) return;
    const { current, next, confirm } = this.changeForm.getRawValue();
    const points = Array.from(next).length;
    if (this.changeForm.invalid || points < 15 || points > 128 || next !== confirm) {
      this.passwordError.set(next !== confirm
        ? "La confirmación debe coincidir con la contraseña nueva."
        : "Introduce la contraseña actual y una nueva de entre 15 y 128 caracteres.");
      heading.focus();
      return;
    }
    this.passwordError.set("");
    this.savingPassword.set(true);
    this.service.changePassword(current, next).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        if (!this.flow.followConfirmedRotation()) return;
        this.changing.set(false);
        this.service.rememberRotation("Contraseña actualizada. Las otras sesiones se cerraron.");
        if (this.route.snapshot.queryParamMap.has("password")) {
          void this.router.navigate([], {
            relativeTo: this.route, queryParams: { password: null }, queryParamsHandling: "merge", replaceUrl: true,
          });
        }
      },
      error: error => {
        this.savingPassword.set(false);
        if (!this.flow.current()) return;
        const http = error instanceof HttpErrorResponse ? error : null;
        const code = http?.error?.code;
        const remaining = Number(http?.headers.get("Retry-After"));
        this.passwordError.set(code === "PASSWORD_FACTOR_SUSPENDED" ? "Contacta al responsable para restablecer tu contraseña."
          : code === "SENSITIVE_VERIFICATION_FAILED" ? "No pudimos verificar tu contraseña actual."
          : code === "PASSWORD_UNCHANGED" ? "Elige una contraseña diferente de la actual."
          : code === "PASSWORD_POLICY_BLOCKED" ? "Elige una frase menos previsible."
          : typeof code === "string" && code.startsWith("PASSWORD_POLICY_") ? "Usa entre 15 y 128 caracteres válidos."
          : http?.status === 429 && remaining > 0 ? "Espera " + remaining + " segundos antes de volver a confirmar."
          : "No pudimos confirmar el cambio. Verifica tu sesión antes de continuar.");
        heading.focus();
      },
      complete: () => this.savingPassword.set(false),
    });
    this.changeForm.reset();
  }
  logout() {
    if (this.flow.current() && this.auth.signOut(this.auth.session()) !== "superseded") {
      void this.router.navigate(["/login"], { replaceUrl: true });
    }
  }
  reload() { this.cursors = [null]; this.load(0); }
  next() {
    const nextCursor = this.data()?.nextCursor;
    if (!nextCursor) return;
    this.cursors[this.index()+1] = nextCursor;
    this.load(this.index()+1);
  }
  load(index: number) {
    if (this.loading() || this.flow.waiting() || !this.flow.current() || this.dialog()) return;
    this.selected.clear();
    this.loading.set(true);
    this.rows.set([]);
    this.data.set(null);
    if (!this.flow.pending()) this.flow.error.set("");
    this.service.list(this.cursors[index],this.flow.context()).pipe(timeout(15000)).subscribe({
      next: data => {
        if (!this.flow.current()) return;
        this.loading.set(false);
        const entries = data?.otherSessions;
        if (!Array.isArray(entries) || entries.length>100 || data.currentSession?.sessionRef !== this.auth.getBinding()
            || entries.some(e => !e.sessionRef || e.sessionRef === data.currentSession.sessionRef)
            || new Set(entries.map(r => r.sessionRef)).size !== entries.length) {
          this.flow.error.set("No se pudo verificar la lista. Actualízala antes de continuar.");
          return;
        }
        this.index.set(index);
        this.data.set(data);
        this.rows.set(entries.map((e,i) => {
          let length=8;
          while (length<36 && entries.some(other => other!==e && other.sessionRef.slice(0,length)===e.sessionRef.slice(0,length))) length++;
          return { ...e, label: "Sesión " + (index*100+i+1) + " · " + e.sessionRef.slice(0,length).toUpperCase() };
        }));
      },
      error: () => {
        if (!this.flow.current()) return;
        this.loading.set(false);
        this.flow.error.set("No pudimos consultar tus sesiones. Actualiza la lista para volver a comprobarlas.");
      },
    });
  }
  choose(ref: string) {
    if (this.selected.has(ref)) this.selected.delete(ref);
    else this.selected.add(ref);
  }
  confirm(all: boolean, row?: Row) {
    if (!this.flow.current() || this.dialog() || this.flow.pending() || this.loading()) return;
    if (all && (!this.data()?.complete || this.index() || this.data()?.hasMore)) return;
    const rows = row ? [row] : this.rows().filter(e => all || this.selected.has(e.sessionRef));
    if (!rows.length || rows.length>100) return;
    this.flow.error.set("");
    this.notice.set("");
    const label = all ? "Cerrar las demás sesiones" : row ? "Cerrar otra sesión" : "Cerrar seleccionadas ("+rows.length+")";
    this.dialog.set({rows,all,label});
  }
  async revoke(currentPassword: string) {
    const d = this.dialog();
    if (!d) return;
    const refs = d.rows.map(r => r.sessionRef).sort();
    const actionId = await this.flow.beginSession(!d.all && refs.length === 1 ? "SESSION_REVOKED" : "SESSIONS_REVOKED",
      (d.all ? "others:" : "selected:") + refs.join(","));
    if (!actionId) return;
    this.service.close(refs,d.all,{ actionId,currentPassword }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: result => {
        if (result?.result === "APPLIED" ? !this.flow.followConfirmedRotation() : !this.flow.current()) return;
        this.dialog.set(null);
        this.flow.finish();
        if (result?.result === "ALREADY_ENDED" && !d.all && refs.length === 1 && result.affectedCount === 0) {
          this.notice.set("Esa sesión ya había terminado.");
          this.reload();
        } else if (result?.result === "APPLIED" && result.affectedCount === refs.length) {
          this.service.rememberRotation("Sesiones cerradas: " + result.affectedCount + ".");
        }
      },
      error: error => {
        if (!this.flow.current()) return;
        this.flow.failed(error);
        if (error.status === 422 || error.status === 429) return;
        this.dialog.set(null);
        if (error.status === 409 || error.status === 404) {
          this.notice.set("La lista cambió. Revisa las sesiones antes de volver a confirmar.");
          this.reload();
        }
      },
    });
  }
  async verify() {
    const receipt = await this.flow.verify();
    if (!receipt || !this.flow.current()) return;
    this.notice.set("Sesiones cerradas: " + receipt.affectedCount + ".");
    this.reload();
  }
}

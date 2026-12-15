import { Component, inject, signal, OnInit } from "@angular/core";
import { Router } from "@angular/router";
import { DatePipe } from "@angular/common";
import { timeout } from "rxjs";
import { AuthService } from "../../../core/auth/auth.service";
import { ConfirmationDialogComponent } from "../../../shared/security/confirmation-dialog.component";
import { sensitiveAction } from "../../../shared/security/sensitive-action";
import { OwnSessionService, SessionEntry, SessionList } from "./own-session.service";

type Row = SessionEntry & { label: string };

@Component({
  selector: "app-my-sessions",
  imports: [DatePipe, ConfirmationDialogComponent],
  templateUrl: "./my-sessions-page.component.html",
  styleUrl: "./my-sessions-page.component.css",
})
export class MySessionsPageComponent implements OnInit {
  private readonly service = inject(OwnSessionService);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthService);
  readonly flow = sensitiveAction("sessions");
  readonly data = signal<SessionList | null>(null);
  readonly rows = signal<Row[]>([]);
  readonly loading = signal(false);
  readonly notice = signal("");
  readonly dialog = signal<{ rows: Row[]; all: boolean; label: string } | null>(null);
  readonly selected = new Set<string>();
  readonly index = signal(0);
  private cursors: (string | null)[] = [null];

  ngOnInit() { this.reload(); }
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
  revoke(currentPassword: string) {
    const d = this.dialog();
    if (!d) return;
    const refs = d.rows.map(r => r.sessionRef).sort();
    const actionId = this.flow.begin(!d.all && refs.length === 1 ? "SESSION_REVOKED" : "SESSIONS_REVOKED",
      (d.all ? "others:" : "selected:") + refs.join(","));
    if (!actionId) return;
    this.service.close(refs,d.all,{ actionId,currentPassword },this.flow.context()).pipe(timeout(20000)).subscribe({
      next: result => {
        if (!this.flow.current()) return;
        this.dialog.set(null);
        if (result?.result === "ALREADY_ENDED" && !d.all && refs.length === 1 && result.affectedCount === 0) {
          this.notice.set("Esa sesión ya había terminado.");
        } else if (result?.result === "APPLIED" && result.affectedCount === refs.length) {
          this.notice.set("Sesiones cerradas: " + result.affectedCount + ".");
        } else { this.flow.failed(null); return; }
        this.flow.finish();
        this.reload();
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

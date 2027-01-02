import { AfterViewInit, Component, ElementRef, input, OnDestroy, output, viewChild, ChangeDetectionStrategy } from "@angular/core";

/** Native modal contains focus and restores it to the invoking control on close. */
@Component({
  selector: "app-sensitive-dialog",
  template: `
    <dialog #modal aria-modal="true" aria-labelledby="sensitive-title" aria-describedby="sensitive-summary"
      (cancel)="$event.preventDefault(); cancel()">
      <h2 id="sensitive-title">{{ title() }}</h2>
      <section id="sensitive-summary"><ng-content /></section>
      <form (submit)="$event.preventDefault(); submit()">
        @if (requiresPassword()) {
          <label for="current-password">Contraseña actual</label>
          <input #password id="current-password" class="ui-input" type="password" name="current-password"
            autocomplete="current-password" required aria-describedby="sensitive-error" [disabled]="busy()" />
        }
        <div id="sensitive-error" role="alert">{{ error() }}</div>
        <footer>
          <button class="ui-button ui-button--secondary" type="button" [disabled]="busy()" (click)="cancel()">
            {{ requiresPassword() ? "Cancelar" : "Volver" }}
          </button>
          @if (label()) {
            <button type="submit" class="ui-button" [class.ui-button--primary]="!danger()"
              [class.destructive]="danger()" [disabled]="busy()">{{ busy() ? "Procesando…" : label() }}</button>
          }
        </footer>
      </form>
    </dialog>
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: [`
    dialog { color:var(--color-text-primary);background:var(--color-bg-surface);width:min(29rem,94vw);
      max-height:88dvh;overflow:auto;border:1px solid var(--color-border,#9297a3);border-radius:1rem;
      padding:clamp(1rem,4vw,1.6rem);box-sizing:border-box;box-shadow:0 18px 65px #0004; }
    dialog::backdrop {background:#11182788}
    h2 {margin:0;font-size:1.18rem;line-height:1.4}
    section {line-height:1.5;margin:1rem 0;overflow-wrap:anywhere}
    input {display:block;box-sizing:border-box;width:100%;margin:.45rem 0}
    [role=alert] {color:var(--color-danger-text);margin:.6rem 0}
    footer {display:flex;justify-content:flex-end;gap:.6rem;flex-wrap:wrap;margin-top:1.15rem}
    .destructive {background:#b42318;color:white;border-color:#b42318}
    .destructive:hover {background:#891d14}
    :focus-visible {outline:3px solid var(--color-primary,#4279c3);outline-offset:3px}
  `],
})
export class ConfirmationDialogComponent implements AfterViewInit, OnDestroy {
  readonly title = input.required<string>();
  readonly label = input.required<string>();
  readonly danger = input(false);
  readonly requiresPassword = input(true);
  readonly error = input("");
  readonly busy = input(false);
  readonly cancelled = output<void>();
  readonly verified = output<string>();
  private readonly modal = viewChild.required<ElementRef<HTMLDialogElement>>("modal");
  private readonly password = viewChild<ElementRef<HTMLInputElement>>("password");
  ngAfterViewInit() { this.modal().nativeElement.showModal(); }
  ngOnDestroy() { this.clear(); this.modal().nativeElement.close(); }
  private clear() {
    const field = this.password()?.nativeElement;
    if (field) field.value = "";
  }
  cancel() {
    if (this.busy()) return;
    this.clear();
    this.modal().nativeElement.close();
    this.cancelled.emit();
  }
  submit() {
    if (this.busy() || !this.label()) return;
    const value = this.password()?.nativeElement.value ?? "";
    if (this.requiresPassword() && !value) return;
    this.clear();
    this.verified.emit(value);
  }
}

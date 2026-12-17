import { HttpContext, HttpErrorResponse } from "@angular/common/http";
import { provideZonelessChangeDetection, signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { Subject } from "rxjs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AuthService } from "../../core/auth/auth.service";
import { UserProfile } from "../../core/auth/auth.models";
import { BOUND_AUTH_CREDENTIALS } from "../../core/auth/bound-auth-context";
import { createMockedAuthDouble, type MockedAuthDouble } from "../../core/auth/testing/auth-double";
import { CashSupervisionComponent } from "./cash-supervision.component";
import { CashRegisterService } from "./data/cash-register.service";
import {
  CashRegisterResponse,
  CashSupervisionOperation,
  CashSupervisionPage,
  CashSupervisionSession,
} from "./data/sales.models";

const REASON = "Cajero ausente; se cuenta el efectivo para cerrar el turno.";
const profile = (roles: string[], id = "admin-1"): UserProfile => ({ id, username: "qa", email: "qa@example.test", roles });
const session = (over: Partial<CashSupervisionSession> = {}): CashSupervisionSession => ({
  id: 7, openedByUserId: "cashier-1", openedByUsername: "caja.uno", openedAt: "2026-01-01T13:00:00Z", closedAt: null,
  openingAmount: 100, countedAmount: null, expectedCashAmount: null, differenceAmount: null, status: "OPEN", closeMode: null,
  closedByUserId: null, closedByUsername: null, preparedOperations: 2, expectedCashEstimate: 110, ...over,
});
const operation = (over: Partial<CashSupervisionOperation> = {}): CashSupervisionOperation => ({
  operationId: "11111111-2222-4333-8444-555555555555", protocolVersion: 1, origin: "POS", state: "COMPLETED", saleId: 9,
  saleNumber: "S-9", quoteId: null, receiptType: "TICKET", documentStatus: null, preparedTotal: null,
  createdAt: "2026-01-01T14:00:00Z", updatedAt: "2026-01-01T14:00:00Z", ...over,
});
const page = <T>(items: T[], over: Partial<CashSupervisionPage<T>> = {}): CashSupervisionPage<T> =>
  ({ items, page: 0, size: 10, totalItems: items.length, totalPages: items.length ? 1 : 0, ...over });
const closed = (over: Partial<CashRegisterResponse> = {}): CashRegisterResponse => ({
  id: 7, openedByUserId: "cashier-1", openedAt: "2026-01-01T13:00:00Z", closedAt: "2026-01-01T20:00:00Z", openingAmount: 100,
  countedAmount: 108, expectedCashAmount: 110, differenceAmount: -2, status: "CLOSED", notes: null,
  closeMode: "ADMINISTRATIVE", closedByUserId: "admin-1", ...over,
});
const http = (status: number, error?: unknown) => new HttpErrorResponse({ status, error });

describe("CashSupervisionComponent (COMM-RECOVERY-2 R0/R1/W1)", () => {
  let fixture: ReturnType<typeof TestBed.createComponent<CashSupervisionComponent>>;
  let auth: MockedAuthDouble;
  let roles = signal<UserProfile | null>(profile(["ADMIN"]));
  let token: string | null;
  let actor: string | null;
  let list: Subject<CashSupervisionPage<CashSupervisionSession>>[];
  let ops: Subject<CashSupervisionPage<CashSupervisionOperation>>[];
  let write: Subject<CashRegisterResponse>[];
  let status: Subject<CashRegisterResponse>[];
  let api: {
    listSessions: ReturnType<typeof vi.fn>; listOperations: ReturnType<typeof vi.fn>;
    administrativeClose: ReturnType<typeof vi.fn>; getById: ReturnType<typeof vi.fn>;
  };
  const root = () => fixture.nativeElement as HTMLElement;
  const text = () => (root().textContent ?? "").replace(/\s+/g, " ");
  const settle = async () => { fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges(); };
  const button = (label: string) => Array.from(root().querySelectorAll("button")).find(b => (b.textContent ?? "").trim() === label) as HTMLButtonElement | undefined;
  const mount = async (user: UserProfile | null = profile(["ADMIN"])) => {
    roles.set(user);
    fixture = TestBed.createComponent(CashSupervisionComponent);
    await settle();
  };
  const open = async () => {
    root().querySelector("summary")!.click();
    await vi.waitFor(() => expect(api.listSessions).toHaveBeenCalled());
    await settle();
  };
  const deliverList = async (items: CashSupervisionSession[], index = list.length - 1) => { list[index].next(page(items)); await settle(); };
  const fill = async (counted: string, reason: string, acknowledge = true) => {
    const input = root().querySelector<HTMLInputElement>("input[formControlName=countedAmount]")!;
    input.value = counted; input.dispatchEvent(new Event("input", { bubbles: true }));
    const area = root().querySelector<HTMLTextAreaElement>("textarea[formControlName=reason]")!;
    area.value = reason; area.dispatchEvent(new Event("input", { bubbles: true }));
    const check = root().querySelector<HTMLInputElement>("input[type=checkbox]")!;
    if (acknowledge !== check.checked) check.click();
    await settle();
  };
  const openDialog = async (row = session()) => {
    await mount(); await open(); await deliverList([row]);
    button("Cierre administrativo")!.click();
    await settle();
  };
  const submit = async () => { root().querySelector<HTMLButtonElement>("button[type=submit]")!.click(); await settle(); };

  beforeEach(async () => {
    roles = signal<UserProfile | null>(profile(["ADMIN"]));
    token = "synthetic-session-A"; actor = "admin-1";
    list = []; ops = []; write = []; status = [];
    api = {
      listSessions: vi.fn(() => { const s = new Subject<CashSupervisionPage<CashSupervisionSession>>(); list.push(s); return s; }),
      listOperations: vi.fn(() => { const s = new Subject<CashSupervisionPage<CashSupervisionOperation>>(); ops.push(s); return s; }),
      administrativeClose: vi.fn(() => { const s = new Subject<CashRegisterResponse>(); write.push(s); return s; }),
      getById: vi.fn(() => { const s = new Subject<CashRegisterResponse>(); status.push(s); return s; }),
    };
    auth = createMockedAuthDouble({
      verifiedProfile: roles.asReadonly(), getSessionId: () => token, getVerifiedActorId: () => actor,
    });
    await TestBed.configureTestingModule({
      imports: [CashSupervisionComponent],
      providers: [provideZonelessChangeDetection(), { provide: AuthService, useValue: auth }, { provide: CashRegisterService, useValue: api }],
    }).compileComponents();
  });
  afterEach(() => { TestBed.resetTestingModule(); vi.restoreAllMocks(); });

  describe("visibility and access", () => {
    it.each([
      ["ADMIN", ["ADMIN"], true], ["SUPERVISOR", ["SUPERVISOR"], true],
      ["ADMIN+CAJERO", ["ADMIN", "CAJERO"], false], ["SUPERVISOR+CAJERO", ["SUPERVISOR", "CAJERO"], false],
      ["CAJERO", ["CAJERO"], false], ["ALMACENERO", ["ALMACENERO"], false],
    ])("renders the section for %s only when the roles allow the transversal read", async (_name, granted, visible) => {
      await mount(profile(granted));
      expect(!!root().querySelector("details")).toBe(visible);
      expect(api.listSessions).not.toHaveBeenCalled();
    });

    it("renders nothing while the profile is not verified and issues no request until the user opens the section", async () => {
      await mount(null);
      expect(root().querySelector("details")).toBeNull();
      roles.set(profile(["ADMIN"]));
      await settle();
      expect(root().querySelector("details")).not.toBeNull();
      expect(api.listSessions).not.toHaveBeenCalled();
    });

    it("lists with the bound session context, the selected status and a bounded page size", async () => {
      await mount(); await open();
      const [query, context] = api.listSessions.mock.calls[0] as [{ status: string; page: number; size: number }, HttpContext];
      expect(query).toEqual({ status: "OPEN", page: 0, size: 10 });
      expect(context.get(BOUND_AUTH_CREDENTIALS)?.sessionId).toBe("synthetic-session-A");
      await deliverList([session()]);
      expect(text()).toContain("#7");
      expect(text()).toContain("caja.uno");
      expect(text()).toContain("Esperado (informativo)");
    });

    it("offers the administrative close to an ADMIN on another user's open cash and never on their own cash", async () => {
      await mount(); await open();
      await deliverList([session(), session({ id: 8, openedByUserId: "admin-1", openedByUsername: "yo" })]);
      expect(Array.from(root().querySelectorAll("button")).filter(b => b.textContent?.trim() === "Cierre administrativo")).toHaveLength(1);
    });

    it("lets a SUPERVISOR read every cash and never offers the administrative close", async () => {
      actor = "sup-1";
      await mount(profile(["SUPERVISOR"], "sup-1")); await open();
      await deliverList([session()]);
      expect(text()).toContain("#7");
      expect(button("Operaciones")).toBeDefined();
      expect(button("Cierre administrativo")).toBeUndefined();
      expect(text()).not.toContain("El cierre administrativo es excepcional");
    });
  });

  describe("read model", () => {
    it("ignores a late answer of a tab the user already left", async () => {
      await mount(); await open();
      button("Cerradas")!.click(); await settle();
      expect(api.listSessions).toHaveBeenCalledTimes(2);
      await deliverList([session({ id: 99, openedByUsername: "stale.open" })], 0);
      expect(text()).not.toContain("stale.open");
      await deliverList([session({ id: 5, status: "CLOSED", closeMode: null, closedAt: "2026-01-01T20:00:00Z", expectedCashEstimate: null })], 1);
      expect(text()).toContain("autoría no registrada");
      expect(text()).not.toContain("stale.open");
    });

    it("describes who closed a cash without inventing authorship for historical closes", async () => {
      await mount(); await open();
      button("Cerradas")!.click(); await settle();
      await deliverList([
        session({ id: 1, status: "CLOSED", closeMode: "OWNER", closedAt: "2026-01-01T20:00:00Z" }),
        session({ id: 2, status: "CLOSED", closeMode: "ADMINISTRATIVE", closedByUsername: "admin.uno", closedAt: "2026-01-01T20:00:00Z" }),
        session({ id: 3, status: "CLOSED", closeMode: null, closedAt: "2026-01-01T20:00:00Z" }),
      ]);
      expect(text()).toContain("Cierre del cajero");
      expect(text()).toContain("Cierre administrativo por admin.uno");
      expect(text()).toContain("autoría no registrada");
    });

    it("shows the operations of a selected cash as presentation data and marks pending ones of a closed cash as not executable", async () => {
      await mount(); await open();
      button("Cerradas")!.click(); await settle();
      await deliverList([session({ id: 5, status: "CLOSED", closeMode: "OWNER", closedAt: "2026-01-01T20:00:00Z" })]);
      button("Operaciones")!.click(); await settle();
      expect(api.listOperations.mock.calls[0][0]).toBe(5);
      ops[0].next(page([
        operation({ state: "PREPARED", saleId: null, saleNumber: null, preparedTotal: 25, operationId: "aaaaaaaa-0000-4000-8000-000000000001" }),
        operation({ state: "COMPLETED", saleId: null, saleNumber: null, operationId: "bbbbbbbb-0000-4000-8000-000000000002" }),
        operation({ state: "COMPLETED", receiptType: "RECEIPT", documentStatus: "ACCEPTED", operationId: "cccccccc-0000-4000-8000-000000000003" }),
        operation({ state: "CANCELLED", saleId: null, saleNumber: null, operationId: "dddddddd-0000-4000-8000-000000000004" }),
      ]));
      await settle();
      expect(text()).toContain("aaaaaaaa");
      expect(text()).toContain("No ejecutable (caja cerrada)");
      expect(text()).toContain("Resultado no disponible");
      expect(text()).toContain("Completada");
      expect(text()).toContain("Cancelada");
      expect(text()).toContain("Boleta · Aceptación registrada; validez fiscal no verificada");
      expect(text()).not.toContain("ACCEPTED");
    });

    it("keeps an authorization or transport failure of a read as a neutral message with no data", async () => {
      await mount(); await open();
      list[0].error(http(500, { message: "internal detail" }));
      await settle();
      expect(text()).toContain("No se pudieron consultar las cajas");
      expect(text()).not.toContain("internal detail");
    });
  });

  describe("administrative close (W1)", () => {
    it("keeps the confirmation disabled until counted cash, reason length and the explicit acknowledgement are valid", async () => {
      await openDialog();
      const submitButton = () => root().querySelector<HTMLButtonElement>("button[type=submit]")!;
      expect(text()).toContain("Preparaciones pendientes (informativo)");
      expect(text()).toContain("dejan de ser ejecutables");
      expect(submitButton().disabled).toBe(true);
      await fill("108", "corto"); expect(submitButton().disabled).toBe(true);
      await fill("108.005", REASON); expect(submitButton().disabled).toBe(true);
      await fill("-1", REASON); expect(submitButton().disabled).toBe(true);
      await fill("108", REASON, false); expect(submitButton().disabled).toBe(true);
      await fill("108", REASON, true); expect(submitButton().disabled).toBe(false);
      await fill("108", "x".repeat(401), true); expect(submitButton().disabled).toBe(true);
      expect(api.administrativeClose).not.toHaveBeenCalled();
    });

    it("dispatches exactly one bound write with the trimmed reason and shows the closing state without allowing a second submit", async () => {
      await openDialog();
      await fill("108.5", `  ${REASON}  `);
      await submit();
      expect(api.administrativeClose).toHaveBeenCalledTimes(1);
      const [id, payload, context] = api.administrativeClose.mock.calls[0] as [number, { countedAmount: number; reason: string }, HttpContext];
      expect(id).toBe(7);
      expect(payload).toEqual({ countedAmount: 108.5, reason: REASON });
      expect(context.get(BOUND_AUTH_CREDENTIALS)?.sessionId).toBe("synthetic-session-A");
      expect(text()).toContain("Cierre en curso");
      expect(root().querySelector("button[type=submit]")).toBeNull();
      root().querySelector<HTMLFormElement>("form")?.dispatchEvent(new Event("submit"));
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await settle();
      expect(text()).toContain("Cierre en curso");
      expect(api.administrativeClose).toHaveBeenCalledTimes(1);
    });

    it("publishes a confirmed close only when the answer is the requested cash, closed administratively", async () => {
      await openDialog();
      await fill("108", REASON); await submit();
      write[0].next(closed());
      write[0].complete();
      await settle();
      expect(text()).toContain("Cierre confirmado");
      expect(text()).toContain("Diferencia");
      expect(api.administrativeClose).toHaveBeenCalledTimes(1);
      expect(api.listSessions).toHaveBeenCalledTimes(2);
    });

    it("treats a 200 that is not the requested administrative close as uncertain, never as confirmed", async () => {
      await openDialog();
      await fill("108", REASON); await submit();
      write[0].next(closed({ closeMode: "OWNER" }));
      await settle();
      expect(text()).not.toContain("Cierre confirmado");
      expect(text()).toContain("Resultado incierto");
    });

    it.each([
      ["transport", () => http(0), "Resultado incierto"],
      ["gateway timeout", () => http(504), "Resultado incierto"],
      ["server error", () => http(500, { message: "boom" }), "Resultado incierto"],
      ["unknown conflict", () => http(409, { code: "SOMETHING_ELSE" }), "Resultado incierto"],
      ["throttling", () => http(429), "Resultado incierto"],
      ["contention", () => http(409, { code: "CASH_REGISTER_BUSY" }), "Contención"],
      ["already closed", () => http(409, { code: "CASH_REGISTER_ALREADY_CLOSED" }), "Caja ya cerrada"],
      ["authorization", () => http(403), "Error de autorización"],
      ["unauthenticated", () => http(401), "Sesión no verificada"],
    ])("after %s never repeats the write by itself and offers only a status read", async (_name, failure, label) => {
      await openDialog();
      await fill("108", REASON); await submit();
      write[0].error(failure());
      await settle();
      expect(text()).toContain(label);
      expect(api.administrativeClose).toHaveBeenCalledTimes(1);
      expect(button("Consultar estado")).toBeDefined();
      expect(root().querySelector("button[type=submit]")).toBeNull();
    });

    it("keeps a validation or own-cash rejection editable and requires a fresh acknowledgement for any new attempt", async () => {
      await openDialog();
      await fill("108", REASON); await submit();
      write[0].error(http(409, { code: "CASH_REGISTER_OWNER_CLOSE_REQUIRED" }));
      await settle();
      expect(text()).toContain("No puedes usar el cierre administrativo en tu propia caja");
      button("Corregir datos")!.click(); await settle();
      const submitButton = root().querySelector<HTMLButtonElement>("button[type=submit]")!;
      expect(submitButton.disabled).toBe(true);
      expect(api.administrativeClose).toHaveBeenCalledTimes(1);
    });

    it("after an uncertain answer reads the state with a read only call; an open cash never re-executes the close", async () => {
      await openDialog();
      await fill("108", REASON); await submit();
      write[0].error(http(504));
      await settle();
      expect(text()).toContain("No se pudo confirmar el cierre. No lo repitas; consulta el estado.");
      button("Consultar estado")!.click(); await settle();
      expect(api.getById).toHaveBeenCalledTimes(1);
      expect(api.getById.mock.calls[0][0]).toBe(7);
      status[0].next(closed({ status: "OPEN", closeMode: null, closedAt: null, countedAmount: null, expectedCashAmount: null, differenceAmount: null, closedByUserId: null }));
      await settle();
      expect(text()).toContain("sigue abierta");
      expect(api.administrativeClose).toHaveBeenCalledTimes(1);
      button("Volver al formulario")!.click(); await settle();
      expect(root().querySelector<HTMLButtonElement>("button[type=submit]")!.disabled).toBe(true);
      expect(api.administrativeClose).toHaveBeenCalledTimes(1);
    });

    it("reports a cash found closed as a recorded fact and never claims which request closed it", async () => {
      await openDialog();
      await fill("108", REASON); await submit();
      write[0].error(http(0));
      await settle();
      button("Consultar estado")!.click(); await settle();
      status[0].next(closed({ closedByUserId: "admin-2" }));
      await settle();
      expect(text()).toContain("cerrada administrativamente por otro administrador");
      expect(text()).toContain("no indica qué solicitud la cerró");
      expect(api.administrativeClose).toHaveBeenCalledTimes(1);
      expect(button("Volver al formulario")).toBeUndefined();
    });

    it("keeps an inconclusive status read inconclusive and still offers only reads", async () => {
      await openDialog();
      await fill("108", REASON); await submit();
      write[0].error(http(500));
      await settle();
      button("Consultar estado")!.click(); await settle();
      status[0].error(http(503));
      await settle();
      expect(text()).toContain("No se pudo consultar el estado");
      expect(button("Consultar estado")).toBeDefined();
      expect(api.administrativeClose).toHaveBeenCalledTimes(1);
    });

    it("retires the view and publishes nothing when the actor changes while the close is in flight", async () => {
      await openDialog();
      await fill("108", REASON); await submit();
      actor = "admin-2";
      write[0].next(closed());
      await settle();
      expect(text()).toContain("La sesión cambió o no pudo verificarse");
      expect(text()).not.toContain("Cierre confirmado");
      expect(root().querySelector("[role=dialog]")).toBeNull();
      expect(root().querySelector("table")).toBeNull();
      expect(api.administrativeClose).toHaveBeenCalledTimes(1);
      expect(api.listSessions).toHaveBeenCalledTimes(1);
    });

    it("also drops an inconclusive answer that belongs to another actor instead of offering a status read to them", async () => {
      await openDialog();
      await fill("108", REASON); await submit();
      actor = "admin-2";
      write[0].error(http(504));
      await settle();
      expect(text()).toContain("La sesión cambió o no pudo verificarse");
      expect(root().querySelector("[role=dialog]")).toBeNull();
      expect(button("Consultar estado")).toBeUndefined();
      expect(api.getById).not.toHaveBeenCalled();
      expect(api.administrativeClose).toHaveBeenCalledTimes(1);
    });

    it("retires the view when the credential is replaced and issues no further request", async () => {
      await mount(); await open(); await deliverList([session()]);
      token = "synthetic-session-B";
      button("Actualizar")!.click(); await settle();
      expect(text()).toContain("La sesión cambió o no pudo verificarse");
      expect(api.listSessions).toHaveBeenCalledTimes(1);
      expect(root().querySelector("table")).toBeNull();
    });

    it("does not publish an answer that arrives after the view was destroyed", async () => {
      await openDialog();
      await fill("108", REASON); await submit();
      fixture.destroy();
      write[0].next(closed());
      expect(api.administrativeClose).toHaveBeenCalledTimes(1);
      expect(api.listSessions).toHaveBeenCalledTimes(1);
    });
  });
});

import { provideZonelessChangeDetection, signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { of } from "rxjs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AuthService } from "../../core/auth/auth.service";
import { UserProfile } from "../../core/auth/auth.models";
import { createMockedAuthDouble } from "../../core/auth/testing/auth-double";
import { ConfirmDialogService } from "../../shared/dialogs/confirm-dialog.service";
import { CashRegisterPageComponent } from "./cash-register-page.component";
import { CashRegisterService } from "./data/cash-register.service";
import { CashRegisterResponse } from "./data/sales.models";

const cash = (over: Partial<CashRegisterResponse> = {}): CashRegisterResponse => ({
  id: 7, openedByUserId: "cashier-1", openedAt: "2026-01-01T13:00:00Z", closedAt: "2026-01-01T20:00:00Z", openingAmount: 100,
  countedAmount: 108, expectedCashAmount: 110, differenceAmount: -2, status: "CLOSED", notes: null,
  closeMode: "ADMINISTRATIVE", closedByUserId: null, closeReason: null, ...over,
});

describe("CashRegisterPageComponent COMM-RECOVERY-2 supervision entry", () => {
  let api: { current: ReturnType<typeof vi.fn>; listSessions: ReturnType<typeof vi.fn>; getById: ReturnType<typeof vi.fn> };
  const mount = async (roles: string[], current: CashRegisterResponse) => {
    const profile = signal<UserProfile | null>({ id: "u-1", username: "qa", email: "qa@example.test", roles });
    api = { current: vi.fn(() => of(current)), listSessions: vi.fn(() => of({ items: [], page: 0, size: 10, totalItems: 0, totalPages: 0 })), getById: vi.fn() };
    await TestBed.configureTestingModule({
      imports: [CashRegisterPageComponent],
      providers: [provideZonelessChangeDetection(),
        { provide: AuthService, useValue: createMockedAuthDouble({ verifiedProfile: profile.asReadonly(), getVerifiedActorId: () => "u-1" }) },
        { provide: CashRegisterService, useValue: api },
        { provide: ConfirmDialogService, useValue: { confirm: vi.fn() } }],
    }).compileComponents();
    const fixture = TestBed.createComponent(CashRegisterPageComponent);
    fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  };
  afterEach(() => { TestBed.resetTestingModule(); vi.restoreAllMocks(); });
  beforeEach(() => { sessionStorage.clear(); });

  it("tells the cashier their cash was closed administratively without exposing who closed it or why", async () => {
    const root = await mount(["CAJERO"], cash({ closedByUserId: null, closeReason: null }));
    const text = (root.textContent ?? "").replace(/\s+/g, " ");
    expect(text).toContain("fue cerrada administrativamente el");
    expect(text).not.toContain("Supervisión de cajas");
    expect(api.listSessions).not.toHaveBeenCalled();
  });

  it("does not claim an administrative close for an ordinary or historical one", async () => {
    for (const closeMode of ["OWNER", null] as const) {
      TestBed.resetTestingModule();
      const root = await mount(["CAJERO"], cash({ closeMode }));
      expect(root.textContent).not.toContain("cerrada administrativamente");
    }
  });

  it("warns the owner before closing that pending preparations stop being executable", async () => {
    const root = await mount(["CAJERO"], cash({ status: "OPEN", closeMode: null, closedAt: null, countedAmount: null, expectedCashAmount: null, differenceAmount: null }));
    expect((root.textContent ?? "").replace(/\s+/g, " ")).toContain("al cerrar la caja dejan de ser ejecutables");
  });

  it("offers the supervision section collapsed to ADMIN and SUPERVISOR and reads nothing until it is opened", async () => {
    for (const roles of [["ADMIN"], ["SUPERVISOR"]]) {
      TestBed.resetTestingModule();
      const root = await mount(roles, cash());
      const details = root.querySelector("app-cash-supervision details");
      expect(details, roles.join()).not.toBeNull();
      expect((details as HTMLDetailsElement).open).toBe(false);
      expect(api.listSessions).not.toHaveBeenCalled();
    }
  });

  it("does not render the supervision section for combined cashier roles", async () => {
    for (const roles of [["ADMIN", "CAJERO"], ["SUPERVISOR", "CAJERO"], ["ALMACENERO"]]) {
      TestBed.resetTestingModule();
      const root = await mount(roles, cash());
      expect(root.querySelector("app-cash-supervision details"), roles.join()).toBeNull();
    }
  });
});

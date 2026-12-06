import { afterEach, beforeEach, describe, expect, it, vi, type Mocked } from 'vitest';
import { provideZonelessChangeDetection } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { of } from "rxjs";
import { Unit } from "./data/catalog.models";
import { UnitService } from "./data/unit.service";
import { UnitsPageComponent } from "./units-page.component";
import { ConfirmDialogService } from "../../shared/dialogs/confirm-dialog.service";

describe("UnitsPageComponent explicit quantity classification", () => {
  let component: UnitsPageComponent;
  let service: Mocked<Pick<UnitService, "list" | "create" | "update" | "changeStatus">>;
  const unit: Unit = { id: 1, code: "QA", name: "Synthetic unit", active: true,
    quantityPolicy: "LEGACY_UNCLASSIFIED", createdAt: "", updatedAt: "" };

  beforeEach(async () => {
    service = {
      list: vi.fn<UnitService["list"]>(),
      create: vi.fn<UnitService["create"]>(),
      update: vi.fn<UnitService["update"]>(),
      changeStatus: vi.fn<UnitService["changeStatus"]>(),
    };
    service.list.mockReturnValue(of([unit]));
    service.create.mockReturnValue(of({ ...unit, quantityPolicy: "WHOLE" }));
    service.update.mockReturnValue(of(unit));
    service.changeStatus.mockReturnValue(of(unit));
    await TestBed.configureTestingModule({ imports: [UnitsPageComponent], providers: [
      provideZonelessChangeDetection(), { provide: UnitService, useValue: service },
      { provide: ConfirmDialogService, useValue: { confirm: () => Promise.resolve(false) } },
    ] }).compileComponents();
    const fixture = TestBed.createComponent(UnitsPageComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it("does not preselect or submit a classification for a new unit", () => {
    expect(component.form.controls.quantityPolicy.value).toBeNull();
    component.form.patchValue({ code: "QA", name: "Synthetic unit" });
    component.submit();
    expect(service.create).not.toHaveBeenCalled();
    expect(component.form.controls.quantityPolicy.invalid).toBe(true);
  });

  it("creates only with an explicit choice and resets without a default", () => {
    component.form.setValue({ code: "QA", name: "Synthetic unit", quantityPolicy: "WHOLE" });
    component.submit();
    expect(service.create.mock.calls).toStrictEqual([[{ code: "QA", name: "Synthetic unit", quantityPolicy: "WHOLE" }]]);
    expect(component.form.controls.quantityPolicy.value).toBeNull();
    expect(component.form.controls.quantityPolicy.invalid).toBe(true);
  });

  it("preserves an unclassified legacy unit when editing without a choice", () => {
    component.editUnit(unit);
    expect(component.form.controls.quantityPolicy.value).toBeNull();
    expect(component.form.valid).toBe(true);
    component.submit();
    expect(service.update.mock.calls).toStrictEqual([[1, { code: "QA", name: "Synthetic unit", quantityPolicy: null }]]);
  });

  it("can explicitly classify a legacy unit", () => {
    component.editUnit(unit);
    component.form.controls.quantityPolicy.setValue("DECIMAL_2");
    component.submit();
    expect(service.update.mock.calls).toStrictEqual([[1, { code: "QA", name: "Synthetic unit", quantityPolicy: "DECIMAL_2" }]]);
  });

  it("retains classified values and restores required validation after cancel", () => {
    component.editUnit({ ...unit, quantityPolicy: "DECIMAL_2" });
    expect(component.form.controls.quantityPolicy.value).toBe("DECIMAL_2");
    component.cancelEdit();
    expect(component.form.controls.quantityPolicy.value).toBeNull();
    expect(component.form.controls.quantityPolicy.invalid).toBe(true);
  });
});

afterEach(() => {
  try { TestBed.resetTestingModule(); } finally { vi.restoreAllMocks(); }
});

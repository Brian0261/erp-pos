import { coordinatedRequest } from "../../core/auth/testing/coordinated-request";
import '../../core/auth/testing/csrf-contract';
import { provideHttpClient, withInterceptors, withXhr } from "@angular/common/http";
import { HttpTestingController, provideHttpClientTesting } from "@angular/common/http/testing";
import { provideZonelessChangeDetection } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { provideRouter } from "@angular/router";
import { firstValueFrom, of, Subject } from "rxjs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AuthService } from "../../core/auth/auth.service";
import { UserProfile } from "../../core/auth/auth.models";
import { jwtInterceptor } from "../../core/interceptors/jwt.interceptor";
import { ConfirmDialogService } from "../../shared/dialogs/confirm-dialog.service";
import { InventoryService } from "./data/inventory.service";
import { WarehouseService } from "./data/warehouse.service";
import { TransfersPageComponent } from "./transfers-page.component";

describe("TransfersPageComponent confirmation ownership", () => {
  const storageKey = 'erp_pos_session:localhost';
  const actorA = "synthetic-transfer-A";
  const actorB = "synthetic-transfer-B";
  const profile: UserProfile = {
    id: "synthetic-actor", username: "synthetic", email: "synthetic@example.invalid",
    roles: ["ALMACENERO"],
  };
  const dto = {
    sourceWarehouseId: 1, targetWarehouseId: 2, reason: "Traslado QA",
    items: [{ productId: 17, quantity: 1.2 }],
  };
  const product = { id: 17, sku: "SYN-17", name: "Producto QA", barcode: null, active: true };
  let previousToken: string | null;
  let http: HttpTestingController;
  let dialog: ConfirmDialogService;
  let auth: AuthService;
  let inventory: InventoryService;

  beforeEach(() => {
    previousToken = localStorage.getItem(storageKey);
    localStorage.setItem(storageKey, actorA);
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(), provideRouter([]),
        provideHttpClient(withXhr(), withInterceptors([jwtInterceptor])), provideHttpClientTesting(),
        {
          provide: WarehouseService,
          useValue: { list: () => of([
            { id: 1, name: "Origen QA" }, { id: 2, name: "Destino QA" }, { id: 3, name: "Alterno QA" },
          ]) },
        },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    dialog = TestBed.inject(ConfirmDialogService);
    auth = TestBed.inject(AuthService);
    inventory = TestBed.inject(InventoryService);
  });

  afterEach(() => {
    try {
      dialog.cancel();
      http.verify();
    } finally {
      vi.restoreAllMocks();
      if (previousToken === null) localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, previousToken);
    }
  });

  function mount(owner = profile) {
    if (auth.getSessionId() && auth.session().phase !== "active") {
      auth.verifySession().subscribe();
      identity().flush(owner);
    }
    const fixture = TestBed.createComponent(TransfersPageComponent);
    fixture.detectChanges();
    const view = fixture.componentInstance;
    view.form.patchValue({ sourceWarehouseId: 1, targetWarehouseId: 2, reason: " Traslado QA " });
    add(view);
    fixture.detectChanges();
    return { fixture, view };
  }

  function add(view: TransfersPageComponent, id = product.id) {
    view.onProductSelected({ ...product, id });
    view.addSelectedProduct();
    view.items.at(view.items.length - 1).get("quantity")!.setValue("1.2");
  }

  function identity() {
    return http.expectOne(r => r.method === "GET" && r.url.endsWith("/auth/me"));
  }

  function post() {
    return http.expectOne(r => r.method === "POST" && r.url.endsWith("/inventory/transfers"));
  }

  function noDispatch() {
    http.expectNone(r => r.method === "POST");
  }

  async function accept() {
    dialog.confirmAction();
    await Promise.resolve();
  }

  async function authorize(roles = profile.roles, owner = actorA) {
    await accept();
    const read = identity();
    expect(read.request.headers.get('X-Inktoy-Session') === owner).toBe(true);
    read.flush({ ...profile, roles });
  }

  it("keeps form validation and duplicate product handling", () => {
    const { view } = mount();
    view.onProductSelected(product);
    view.addSelectedProduct();
    expect(view.items.length).toBe(1);
    expect(view.items.at(0).get("quantity")!.value).toBe("1.2");
    expect(view.selectedProduct).toBeNull();
    view.form.patchValue({ targetWarehouseId: 1, reason: "" });
    view.items.at(0).get("quantity")!.setValue("1.25");
    view.submit();
    expect(view.form.invalid).toBe(true);
    expect(dialog.currentState).toBeNull();
    noDispatch();
  });

  it("cancels without POST, then sends the immutable DTO exactly once with the owner's bearer", async () => {
    const { fixture, view } = mount();
    const confirm = vi.spyOn(dialog, "confirm");
    const button = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('button[type="submit"]')!;
    const form = button.form!;
    button.click();
    button.click();
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(dialog.currentState?.description).toBe(
      "Origen: Origen QA\nDestino: Destino QA\nItems: 1\nMotivo: Traslado QA\nEsta accion movera stock real.",
    );
    dialog.cancel();
    await Promise.resolve();
    noDispatch();
    expect(view.items.length).toBe(1);

    button.click();
    dialog.confirmAction();
    dialog.confirmAction();
    await Promise.resolve();
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    identity().flush(profile);
    const write = post();
    expect(write.request.headers.get('X-Inktoy-Session') === actorA).toBe(true);
    expect(write.request.body).toEqual(dto);
    expect(Object.isFrozen(write.request.body.items[0])).toBe(true);
    expect(Object.isFrozen(write.request.body.items)).toBe(true);
    expect(Object.isFrozen(write.request.body)).toBe(true);
    expect(view.saving).toBe(true);
    view.submit();
    expect(confirm).toHaveBeenCalledTimes(2);
    noDispatch();
    write.flush({ id: 501 }, { status: 201, statusText: "Created" });
    expect(view.successMessage).toContain("Referencia: 501");
    expect(view.items.length).toBe(0);
    expect(view.form.controls.reason.value).toBe("");
    expect(view.form.controls.sourceWarehouseId.value).toBe(1);
    expect(view.saving).toBe(false);
  });

  it("rejects a late acceptance after destruction and leaves another consumer's dialog alone", async () => {
    const { fixture, view } = mount();
    const dispatch = vi.spyOn(inventory, "transfer");
    const confirm = vi.spyOn(dialog, "confirm");
    view.submit();
    fixture.destroy();
    expect(dialog.currentState?.title).toBe("Confirmar transferencia");
    dialog.confirmAction();
    const unrelated = dialog.confirm({
      title: "Otra acción", description: "Sintética", confirmText: "Sí",
      cancelText: "Cancelar", variant: "info",
    });
    await Promise.resolve();
    expect(dialog.currentState?.title).toBe("Otra acción");
    view.submit();
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(dispatch).not.toHaveBeenCalled();
    http.expectNone(r => r.url.endsWith("/auth/me"));
    noDispatch();
    dialog.cancel();
    expect(await unrelated).toBe(false);
    const fresh = mount();
    fresh.view.submit();
    await authorize();
    post().flush({ id: 502 }, { status: 201, statusText: "Created" });
    expect(fresh.view.successMessage).toContain("502");
  });

  it("rejects A's pending intent after a real AuthService login and independently accepts B's", async () => {
    const { view } = mount();
    view.submit();
    const signedIn = firstValueFrom(auth.login({ usernameOrEmail: "qa", password: "synthetic-only" }));
    (await coordinatedRequest(http, r => r.method === "POST" && r.url.endsWith("/auth/login")))
      .flush({ bindingId: actorB, csrfToken: 'synthetic-csrf-token-0001', user: profile });
    await signedIn;
    // SEC-SESSION-1D: the replacement is atomic on the server; the replaced session is never revoked afterwards.
    http.expectNone(r => r.method === 'POST' && r.url.endsWith('/auth/logout'));
    await accept();
    http.expectNone(r => r.url.endsWith("/auth/me"));
    noDispatch();
    expect(view.successMessage).toBe("");
    const fresh = mount();
    fresh.view.submit();
    await authorize(["ADMIN"], actorB);
    const write = post();
    expect(write.request.headers.get('X-Inktoy-Session') === actorB).toBe(true);
    write.flush({ id: 503 }, { status: 201, statusText: "Created" });
  });

  it.each(["logout", "invalid", "missing"] as const)("requires a verifiable credential (%s)", async mode => {
    if (mode === "invalid") localStorage.setItem(storageKey, " broken ");
    if (mode === "missing") localStorage.removeItem(storageKey);
    const { view } = mount();
    view.submit();
    if (mode === "logout") {
      auth.logout();
      await accept();
    } else {
      expect(dialog.currentState).toBeNull();
    }
    http.expectNone(r => r.url.endsWith("/auth/me"));
    noDispatch();
  });

  it.each(["origen", "destino", "producto", "cantidad", "motivo", "eliminación", "sustitución"] as const)(
    "invalidates the previous snapshot after editing %s",
    async field => {
      const { view } = mount();
      if (field === "eliminación") add(view, 19);
      view.submit();
      if (field === "origen") view.form.patchValue({ sourceWarehouseId: 3 });
      if (field === "destino") view.form.patchValue({ targetWarehouseId: 3 });
      if (field === "producto") view.items.at(0).get("productId")!.setValue(22);
      if (field === "cantidad") view.onQuantityInput(0, { target: { value: "2.4" } } as unknown as Event);
      if (field === "motivo") view.form.patchValue({ reason: "Otro motivo" });
      if (field === "eliminación") view.removeItem(0);
      if (field === "sustitución") { view.removeItem(0); add(view, 21); }
      await accept();
      expect(view.errorMessage).toContain("ya no está vigente");
      expect(view.transferPending).toBe(false);
      http.expectNone(r => r.url.endsWith("/auth/me"));
      noDispatch();
    },
  );

  it("rejects observed edits that are reverted while the dialog is open", async () => {
    const { view } = mount();
    view.submit();
    view.form.patchValue({ reason: "Temporal" });
    view.form.patchValue({ reason: dto.reason });
    await accept();
    expect(view.errorMessage).toContain("ya no está vigente");
    http.expectNone(r => r.url.endsWith("/auth/me"));
    noDispatch();
  });

  it("rechecks the silent snapshot and permissions after the profile request", async () => {
    const { view } = mount();
    view.submit();
    await accept();
    const read = identity();
    view.items.at(0).get("quantity")!.setValue("2.1", { emitEvent: false });
    read.flush(profile);
    expect(view.errorMessage).toContain("ya no está vigente");
    noDispatch();
    view.submit();
    await authorize(["SUPERVISOR"]);
    expect(view.errorMessage).toContain("no tiene permiso");
    expect(view.transferPending).toBe(false);
    noDispatch();
  });

  it("blocks a credential replacement between the final checks and HTTP transport", async () => {
    const { view } = mount();
    const transfer = inventory.transfer.bind(inventory);
    vi.spyOn(inventory, "transfer").mockImplementation((payload, context) => {
      localStorage.setItem(storageKey, actorB);
      return transfer(payload, context);
    });
    view.submit();
    await authorize();
    noDispatch();
    expect(view.successMessage).toBe("");
    expect(view.saving).toBe(false);
  });

  it("does not dispatch if another document changes credentials during profile verification", async () => {
    const { view } = mount();
    view.submit();
    await accept();
    const read = identity();
    localStorage.setItem(storageKey, actorB);
    window.dispatchEvent(new StorageEvent("storage", { key: storageKey, storageArea: localStorage }));
    localStorage.setItem(storageKey, actorA);
    read.flush(profile);
    noDispatch();
    expect(view.successMessage).toBe("");
  });

  it("consumes one dispatch even if profile resolution emits more than once", async () => {
    const { view } = mount();
    const profiles = new Subject<UserProfile>();
    vi.spyOn(auth, "me").mockReturnValue(profiles);
    view.submit();
    await accept();
    profiles.next(profile);
    profiles.next(profile);
    const write = post();
    profiles.complete();
    write.flush({ id: 506 }, { status: 201, statusText: "Created" });
    expect(view.saving).toBe(false);
  });

  it("preserves definitive stock rejection and allows a later valid transfer", async () => {
    const { view } = mount();
    view.submit();
    await authorize();
    post().flush({ message: "Insufficient stock for transfer" }, { status: 409, statusText: "Conflict" });
    expect(view.errorMessage).toContain("No hay stock suficiente");
    expect(view.items.length).toBe(1);
    view.submit();
    await authorize();
    post().flush({ id: 507 }, { status: 201, statusText: "Created" });
    expect(view.successMessage).toContain("507");
  });

  it.each(["network", 408, 503] as const)("requires explicit review of an uncertain result (%s)", async outcome => {
    const { view: original, fixture } = mount();
    original.submit();
    await authorize();
    const write = post();
    if (outcome === "network") write.error(new ProgressEvent("error"));
    else write.flush(null, { status: outcome, statusText: "Synthetic failure" });
    noDispatch();
    expect(original.successMessage).toBe("");
    expect(original.errorMessage).toContain("No se pudo confirmar el resultado");
    expect(original.items.length).toBe(1);
    expect(original.saving).toBe(false);
    let view = original;
    if (outcome !== 408) {
      expect(auth.session().phase).toBe("reconnecting");
      await Promise.resolve();
      fixture.destroy();
      auth.requireVerification();
      view = mount().view;
    }
    view.submit();
    expect(dialog.currentState?.description).toContain("revisar el movimiento anterior");
    expect(dialog.currentState?.confirmText).toBe("Confirmar nuevo intento");
    dialog.cancel();
    await Promise.resolve();
    expect(view.errorMessage).toContain("No se pudo confirmar el resultado");
    noDispatch();
  });

  it("ignores a previous actor's result without releasing a new view's pending operation", async () => {
    const older = mount();
    older.view.submit();
    await authorize();
    const oldWrite = post();
    localStorage.setItem(storageKey, actorB);
    const current = mount();
    current.view.submit();
    oldWrite.flush({ id: 508 }, { status: 201, statusText: "Created" });
    expect(older.view.successMessage).toBe("");
    expect(older.view.items.length).toBe(1);
    expect(current.view.transferPending).toBe(true);
    expect(current.view.successMessage).toBe("");
    await authorize(profile.roles, actorB);
    post().flush({ id: 509 }, { status: 201, statusText: "Created" });
    expect(current.view.successMessage).toContain("509");
  });

  it("tears down the read and an already-sent write without suggesting rollback or resending", async () => {
    const first = mount();
    first.view.submit();
    await accept();
    const read = identity();
    first.fixture.destroy();
    expect(read.cancelled).toBe(true);
    noDispatch();

    const second = mount();
    second.view.submit();
    await authorize();
    const write = post();
    second.fixture.destroy();
    expect(write.cancelled).toBe(true);
    expect(second.view.successMessage).toBe("");
    expect(second.view.errorMessage).toBe("");
    noDispatch();
  });

  function setLines(view: TransfersPageComponent, ids: readonly number[]) {
    while (view.items.length) view.removeItem(view.items.length - 1);
    for (const id of ids) add(view, id);
  }

  async function loseResponse(view: TransfersPageComponent) {
    view.submit();
    noDispatch();
    await authorize();
    post().flush({}, { status: 408, statusText: "Synthetic timeout" });
    await Promise.resolve();
    noDispatch();
    expect(view.errorMessage).toContain("No se pudo confirmar el resultado");
  }

  const reviewCases = [
    { change: "mismo DTO", expected: true },
    { change: "solo motivo", expected: true },
    { change: "orden invertido", expected: true },
    { change: "cantidad distinta", expected: true },
    { change: "eliminación de un producto", expected: true },
    { change: "adición de un producto", expected: true },
    { change: "solapamiento parcial", expected: true },
    { change: "productos totalmente distintos", expected: false },
    { change: "destino distinto", expected: false },
    { change: "sentido contrario", expected: false },
  ] as const;

  it.each(reviewCases)("revisa la incertidumbre por movimiento: $change", async ({ change, expected }) => {
    const { view } = mount();
    add(view, 29);
    await loseResponse(view);

    if (change === "solo motivo") view.form.controls.reason.setValue("Otro motivo");
    if (change === "orden invertido") setLines(view, [29, 17]);
    if (change === "cantidad distinta") view.items.at(0).get("quantity")!.setValue("2");
    if (change === "eliminación de un producto") view.removeItem(1);
    if (change === "adición de un producto") add(view, 43);
    if (change === "solapamiento parcial") setLines(view, [29, 43]);
    if (change === "productos totalmente distintos") setLines(view, [43, 59]);
    if (change === "destino distinto") view.form.controls.targetWarehouseId.setValue(3);
    if (change === "sentido contrario") view.form.patchValue({ sourceWarehouseId: 2, targetWarehouseId: 1 });

    view.submit();
    noDispatch();
    expect(dialog.currentState?.confirmText).toBe(expected ? "Confirmar nuevo intento" : "Registrar transferencia");
    expect(dialog.currentState?.description?.includes("podría repetir movimientos de stock")).toBe(expected);
    if (expected) expect(dialog.currentState?.description).toContain("revisar el movimiento anterior");
    dialog.cancel();
    await Promise.resolve();
    http.expectNone(r => r.url.endsWith("/auth/me"));
    noDispatch();
  });

  it("conserva incertidumbres anteriores después de un nuevo éxito", async () => {
    const { view } = mount();
    await loseResponse(view);
    view.submit();
    expect(dialog.currentState?.confirmText).toBe("Confirmar nuevo intento");
    noDispatch();
    dialog.confirmAction();
    dialog.confirmAction();
    await Promise.resolve();
    const read = identity();
    expect(read.request.headers.get('X-Inktoy-Session') === actorA).toBe(true);
    read.flush(profile);
    const write = post();
    expect(write.request.body).toEqual(dto);
    noDispatch();
    write.flush({ id: 601 }, { status: 201, statusText: "Created" });
    expect(view.successMessage).toContain("Referencia: 601");
    expect(view.items.length).toBe(0);

    view.form.controls.reason.setValue(" Traslado QA ");
    add(view);
    view.submit();
    expect(dialog.currentState?.confirmText).toBe("Confirmar nuevo intento");
    dialog.cancel();
    await Promise.resolve();
    noDispatch();
  });

  it("recuerda múltiples movimientos inciertos dentro de la misma vista", async () => {
    const { view } = mount();
    await loseResponse(view);
    view.form.patchValue({ sourceWarehouseId: 2, targetWarehouseId: 3 });
    setLines(view, [29]);
    view.submit();
    expect(dialog.currentState?.confirmText).toBe("Registrar transferencia");
    await authorize();
    post().flush({}, { status: 408, statusText: "Synthetic timeout" });
    noDispatch();

    for (const [sourceWarehouseId, targetWarehouseId, productId] of [[1, 2, 17], [2, 3, 29]]) {
      view.form.patchValue({ sourceWarehouseId, targetWarehouseId });
      setLines(view, [productId]);
      view.submit();
      expect(dialog.currentState?.confirmText).toBe("Confirmar nuevo intento");
      dialog.cancel();
      await Promise.resolve();
      noDispatch();
    }

    view.form.patchValue({ sourceWarehouseId: 3, targetWarehouseId: 1 });
    setLines(view, [17]);
    view.submit();
    expect(dialog.currentState?.confirmText).toBe("Registrar transferencia");
    await authorize();
    const distinct = post();
    expect(distinct.request.body).toEqual({ ...dto, sourceWarehouseId: 3, targetWarehouseId: 1 });
    distinct.flush({ id: 602 }, { status: 201, statusText: "Created" });
    noDispatch();
    expect(view.successMessage).toContain("Referencia: 602");
  });

  const draftCases = [
    { change: "motivo", edit: (view: TransfersPageComponent) => view.form.controls.reason.setValue("Preparación siguiente") },
    { change: "productos", edit: (view: TransfersPageComponent) => view.removeItem(0) },
    { change: "cantidades", edit: (view: TransfersPageComponent) =>
      view.onQuantityInput(0, { target: { value: "2.4" } } as unknown as Event) },
    { change: "almacenes", edit: (view: TransfersPageComponent) =>
      view.form.patchValue({ sourceWarehouseId: 2, targetWarehouseId: 3 }) },
    { change: "edición revertida", edit: (view: TransfersPageComponent) => {
      const reason = view.form.controls.reason.value;
      view.form.controls.reason.setValue("Edición temporal");
      view.form.controls.reason.setValue(reason);
    } },
    { change: "selección posterior", edit: (view: TransfersPageComponent) =>
      view.onProductSelected({ ...product, id: 43 }) },
    { change: "cambio silencioso", edit: (view: TransfersPageComponent) =>
      view.form.controls.reason.setValue("Preparación sin emisión", { emitEvent: false }) },
  ] as const;

  it.each(draftCases)("preserva el borrador posterior al 201: $change", async ({ edit }) => {
    const { view } = mount();
    add(view, 29);
    view.submit();
    await authorize();
    const write = post();
    edit(view);
    const editedForm = view.form.getRawValue();
    const editedSelection = view.selectedProduct;
    const editedQuery = view.selectedProductQuery;
    expect(write.request.body).toEqual({ ...dto, items: [...dto.items, { productId: 29, quantity: 1.2 }] });
    noDispatch();

    write.flush({ id: 603 }, { status: 201, statusText: "Created" });
    expect(view.form.getRawValue()).toEqual(editedForm);
    expect(view.selectedProduct).toBe(editedSelection);
    expect(view.selectedProductQuery).toBe(editedQuery);
    expect(view.successMessage).toContain("Referencia: 603");
    expect(view.successMessage).toContain("quedaron sin enviar");
    noDispatch();
  });

  it("limpia después del 201 cuando una notificación no cambió el borrador", async () => {
    const { view } = mount();
    view.submit();
    await authorize();
    const write = post();
    view.form.controls.reason.setValue(view.form.controls.reason.value);
    write.flush({ id: 604 }, { status: 201, statusText: "Created" });
    expect(view.form.controls.reason.value).toBe("");
    expect(view.items.length).toBe(0);
    expect(view.successMessage).toContain("Referencia: 604");
    expect(view.successMessage).not.toContain("sin enviar");
    noDispatch();
  });

  it.each(["409", "respuesta perdida"] as const)("conserva las ediciones durante un POST con %s", async outcome => {
    const { view } = mount();
    view.submit();
    await authorize();
    const write = post();
    view.form.patchValue({ targetWarehouseId: 3, reason: "Siguiente borrador" });
    view.items.at(0).get("quantity")!.setValue("2.4");
    const editedForm = view.form.getRawValue();
    if (outcome === "409") {
      write.flush({ message: "Insufficient stock for transfer" }, { status: 409, statusText: "Conflict" });
      expect(view.errorMessage).toContain("No hay stock suficiente");
    } else {
      write.error(new ProgressEvent("error"));
      expect(view.errorMessage).toContain("No se pudo confirmar el resultado");
    }
    expect(view.form.getRawValue()).toEqual(editedForm);
    expect(view.successMessage).toBe("");
    noDispatch();
  });
});

import { provideHttpClient, withXhr } from "@angular/common/http";
import { HttpTestingController, provideHttpClientTesting } from "@angular/common/http/testing";
import { ChangeDetectorRef, Component, provideZonelessChangeDetection, signal, ChangeDetectionStrategy } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { By } from "@angular/platform-browser";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

import { ProductLookupResponse } from "../../../features/catalog/data/catalog.models";
import { ProductAutocompleteComponent } from "./product-autocomplete.component";

const alpha = { id: 101, name: "Alpha", sku: "SKU-A", barcode: "111", active: true };
const beta = { id: 102, name: "Beta", sku: "SKU-B", barcode: "222", active: true };
type OutputName = "query" | "clear" | "selected" | "focus" | "blur";

@Component({
  imports: [ProductAutocompleteComponent],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    @for (row of rows(); track row) {
      <section [attr.data-row]="row">
        <app-product-autocomplete
          [filterMode]="filterMode"
          [syncSelectedToInput]="syncSelectedToInput"
          [selectedProduct]="selected()"
          (queryChange)="record(row, 'query', $event)"
          (cleared)="record(row, 'clear')"
          (productSelected)="record(row, 'selected', $event)"
          (focused)="record(row, 'focus')"
          (blurred)="record(row, 'blur')"
        />
      </section>
    }
  `,
})
class RowHost {
  readonly rows = signal([1, 2]);
  filterMode = false;
  syncSelectedToInput = false;
  readonly selected = signal<ProductLookupResponse | null>(null);
  destroyOn: OutputName | null = null;
  events: unknown[][] = [];

  constructor(private readonly changes: ChangeDetectorRef) {}

  record(row: number, event: OutputName, value?: unknown): void {
    this.events.push([row, event, value]);
    if (event === this.destroyOn) {
      this.rows.update(ids => ids.filter(id => id !== row));
      this.changes.detectChanges();
    }
  }
}

describe("ProductAutocompleteComponent lookup lifecycle", () => {
  let http: HttpTestingController;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    TestBed.configureTestingModule({
      imports: [ProductAutocompleteComponent, RowHost],
      providers: [provideZonelessChangeDetection(), provideHttpClient(withXhr()), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    try {
      http.verify();
    } finally {
      TestBed.resetTestingModule();
      vi.restoreAllMocks();
      vi.useRealTimers();
    }
  });

  const isLookup = (r: { url: string }) => r.url.endsWith("/products/lookup");
  const tick = (ms = 250) => vi.advanceTimersByTime(ms);

  function expectLookup(query: string, active = "true", limit = "10") {
    const read = http.expectOne((r) => isLookup(r) && r.params.get("q") === query);
    expect(read.request.method).toBe("GET");
    expect(read.request.params.keys().sort()).toEqual(["active", "limit", "q"]);
    expect(read.request.params.get("active")).toBe(active);
    expect(read.request.params.get("limit")).toBe(limit);
    expect(read.request.body).toBeNull();
    return read;
  }

  function view(root: HTMLElement, c: ProductAutocompleteComponent, render: () => void) {
    const field = root.querySelector<HTMLInputElement>("input")!;
    return {
      c, field, render,
      options: () => Array.from(root.querySelectorAll<HTMLButtonElement>('[role="option"]')),
      text: () => root.textContent,
      list: () => root.querySelector('[role="listbox"]'),
      type: (value: string, refresh = true) => {
        field.value = value;
        field.dispatchEvent(new Event("input", { bubbles: true }));
        if (refresh) render();
      },
      clear: () => root.querySelector<HTMLButtonElement>("button.product-autocomplete__clear")!.click(),
      key: (key: string) => field.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })),
    };
  }

  function mount(bind: Record<string, unknown> = {}) {
    const f = TestBed.createComponent(ProductAutocompleteComponent);
    for (const [key, value] of Object.entries(bind)) f.componentRef.setInput(key, value);
    f.detectChanges();
    return { ...view(f.nativeElement, f.componentInstance, () => f.detectChanges()), f };
  }

  function rows(setup?: (host: RowHost) => void) {
    const f = TestBed.createComponent(RowHost);
    const host = f.componentInstance;
    setup?.(host);
    const render = () => f.detectChanges();
    render();
    const row = (id: number) => {
      const root = f.debugElement.query(By.css('[data-row="' + id + '"] app-product-autocomplete'));
      return view(root.nativeElement, root.componentInstance, render);
    };
    return { host, row, render };
  }

  function scrollCallback(component: ProductAutocompleteComponent): FrameRequestCallback {
    return (component as unknown as { scrollActiveOption: FrameRequestCallback }).scrollActiveOption;
  }

  function state(c: ProductAutocompleteComponent) {
    return { results: c.results, error: c.errorMessage, loading: c.loading, panel: c.panelOpen, index: c.activeIndex };
  }

  it("discards pending debounce on destroy without emitting, starting HTTP or queuing a frame", () => {
    const v = mount();
    const query = vi.spyOn(v.c.queryChange, "emit");
    const frames = vi.spyOn(window, "requestAnimationFrame");
    v.type("alpha");
    tick(249);
    http.expectNone(isLookup);
    v.f.destroy();
    const settled = state(v.c);
    tick(1000);
    http.expectNone(isLookup);
    expect(query).not.toHaveBeenCalled();
    expect(frames.mock.calls.filter(([cb]) => cb === scrollCallback(v.c))).toHaveLength(0);
    expect(state(v.c)).toEqual(settled);
  });

  it("cancels active HTTP on destroy and does not write state or schedule frames afterward", () => {
    const v = mount();
    const frames = vi.spyOn(window, "requestAnimationFrame");
    const query = vi.spyOn(v.c.queryChange, "emit");
    v.type("alpha"); tick();
    const read = expectLookup("alpha");
    expect(v.c.loading).toBe(true);
    v.type("beta");
    v.f.destroy();
    expect(read.cancelled).toBe(true);
    expect(v.c.loading).toBe(false);
    const settled = state(v.c);
    tick(1000);
    http.expectNone(isLookup);
    expect(query.mock.calls).toEqual([["alpha"]]);
    expect(frames.mock.calls.filter(([cb]) => cb === scrollCallback(v.c))).toHaveLength(0);
    expect(state(v.c)).toEqual(settled);
  });

  it("cancels its pending frame, including handle zero, and ignores a retained callback after destroy", () => {
    const scroll = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    const v = mount();
    const requested = scrollCallback(v.c);
    const raf = window.requestAnimationFrame.bind(window);
    const queue = vi.spyOn(window, "requestAnimationFrame").mockImplementation(cb => cb === requested ? 0 : raf(cb));
    const cancel = vi.spyOn(window, "cancelAnimationFrame");
    const frames = () => queue.mock.calls.filter(([cb]) => cb === requested);
    v.type("alpha"); tick(); expectLookup("alpha").flush([alpha]); v.render();
    const option = v.options()[0];
    expect(option).toBeDefined();
    const stale = frames()[0][0];
    v.f.destroy();
    v.c.ngOnDestroy();
    expect(cancel.mock.calls.filter(([id]) => id === 0)).toEqual([[0]]);
    stale(0);
    expect(scroll).not.toHaveBeenCalled();
    expect(frames()).toHaveLength(1);
  });

  it("clears the handle when the frame runs and scrolls only the active option", () => {
    const scroll = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    const v = mount();
    const requested = scrollCallback(v.c);
    const raf = window.requestAnimationFrame.bind(window);
    const queue = vi.spyOn(window, "requestAnimationFrame").mockImplementation(cb => cb === requested ? 170000000 : raf(cb));
    const cancel = vi.spyOn(window, "cancelAnimationFrame");
    const frames = () => queue.mock.calls.filter(([cb]) => cb === requested);
    v.type("alpha"); tick(); expectLookup("alpha").flush([alpha, beta]); v.render();
    frames()[0][0](0);
    expect(scroll.mock.instances[0]).toBe(v.options()[0]);
    expect(scroll).toHaveBeenCalledWith({ block: "nearest" });
    v.f.destroy();
    expect(cancel.mock.calls.filter(([id]) => id === 170000000)).toHaveLength(0);
  });

  it("waits exactly 250ms, normalizes whitespace, enforces minChars and preserves the GET contract", () => {
    const v = mount({ minChars: 3, limit: 7, activeOnly: false });
    const events = vi.spyOn(v.c.queryChange, "emit");
    v.type("  ab "); tick();
    expect(events.mock.calls).toEqual([["ab"]]);
    http.expectNone(isLookup);
    v.type("  SKU   A  "); tick(249);
    http.expectNone(isLookup);
    tick(1);
    const read = expectLookup("SKU A", "false", "7");
    v.render();
    expect(v.text()).toContain("Buscando...");
    read.flush([alpha]); v.render();
    expect(v.options()[0].textContent).toContain("Código: 111");
    expect(v.c.loading).toBe(false);
    v.type(" SKU A "); tick();
    http.expectNone(isLookup);
    expect(events.mock.calls).toEqual([["ab"], ["SKU A"]]);
    expect(v.options()).toHaveLength(1);
  });

  it("renders accepted suggestions and the active option after a deferred HTTP response", async () => {
    vi.useRealTimers();
    const fixture = TestBed.createComponent(ProductAutocompleteComponent);
    await fixture.whenStable();
    const root: HTMLElement = fixture.nativeElement;
    const field = root.querySelector<HTMLInputElement>("input")!;
    field.value = "alpha";
    field.dispatchEvent(new Event("input", { bubbles: true }));
    const read = await vi.waitFor(() => expectLookup("alpha"));
    await fixture.whenStable();
    expect(root.textContent).toContain("Buscando...");
    read.flush([alpha]);
    await fixture.whenStable();
    const option = root.querySelector<HTMLElement>('[role="option"]')!;
    expect(option.textContent).toContain("Alpha");
    expect(field.getAttribute("aria-activedescendant")).toBe(option.id);
  });

  it("cancels the previous live GET at the next debounced query and recovers from empty and error", () => {
    const v = mount();
    v.type("111"); tick(); const old = expectLookup("111");
    v.type("222"); tick(249);
    expect(old.cancelled).toBe(false);
    http.expectNone(isLookup);
    tick(1);
    expect(old.cancelled).toBe(true);
    expectLookup("222").flush([]); v.render();
    expect(v.text()).toContain("Sin resultados.");
    v.type("failure"); tick();
    expectLookup("failure").flush(null, { status: 500, statusText: "Synthetic error" }); v.render();
    expect(v.text()).toContain("No se pudieron cargar sugerencias de producto.");
    expect(v.c.loading).toBe(false);
    v.type("recovered"); tick(); expectLookup("recovered").flush([beta]); v.render();
    expect(v.options()[0].textContent).toContain("Beta");
    expect(v.c.errorMessage).toBe("");
  });

  it("prevents Enter and an old option's mousedown before rendering when text has changed", () => {
    const { host, row } = rows();
    const v = row(1);
    v.type("alpha"); tick(); expectLookup("alpha").flush([alpha]); v.render();
    const previous = v.options()[0];
    v.type("beta", false);
    v.key("Enter");
    previous.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    v.render();
    expect(v.options()).toHaveLength(0);
    expect(v.field.value).toBe("beta");
    expect(host.events).toEqual([[1, "query", "alpha"]]);
    tick(); expectLookup("beta").flush([beta]); v.render();
    expect(v.options()[0].textContent).toContain("Beta");
  });

  it("does not expose an obsolete in-flight response while another text is being debounced", () => {
    const v = mount();
    v.type("alpha"); tick(); const old = expectLookup("alpha");
    const frames = vi.spyOn(window, "requestAnimationFrame");
    v.type("beta"); old.flush([alpha]); v.render();
    expect(v.options()).toHaveLength(0);
    expect(v.field.getAttribute("aria-activedescendant")).toBeNull();
    expect(frames.mock.calls.filter(([cb]) => cb === scrollCallback(v.c))).toHaveLength(0);
    tick(); expectLookup("beta").flush([beta]); v.render();
    expect(v.options()[0].textContent).toContain("Beta");
  });

  it.each(["debounce", "HTTP"])("clears during %s, preserves output order and permits the same query again", (phase) => {
    const { host, row } = rows();
    const v = row(1);
    v.type("alpha");
    let active;
    if (phase === "HTTP") { tick(); active = expectLookup("alpha"); }
    v.clear(); v.render();
    tick(500);
    if (active) expect(active.cancelled).toBe(true);
    http.expectNone(isLookup);
    expect(v.field.value).toBe("");
    expect(v.list()).toBeNull();
    const expected = active ? [[1, "query", "alpha"]] : [];
    expect(host.events).toEqual([...expected, [1, "clear", undefined], [1, "query", ""]]);
    v.type("alpha"); tick(); expectLookup("alpha").flush([alpha]); v.render();
    expect(v.options()).toHaveLength(1);
  });

  it.each(["debounce", "HTTP"])("disabled cancels %s, emits no extra query and recovers on new input", (phase) => {
    const v = mount();
    const query = vi.spyOn(v.c.queryChange, "emit");
    v.type("alpha");
    let active;
    if (phase === "HTTP") { tick(); active = expectLookup("alpha"); }
    v.f.componentRef.setInput("disabled", true); v.render();
    expect(v.field.disabled).toBe(true);
    tick(500);
    if (active) expect(active.cancelled).toBe(true);
    http.expectNone(isLookup);
    expect(v.list()).toBeNull();
    expect(query.mock.calls).toEqual(active ? [["alpha"]] : []);
    v.f.componentRef.setInput("disabled", false); v.render();
    expect(v.field.disabled).toBe(false);
    v.type("alpha"); tick(); expectLookup("alpha").flush([alpha]); v.render();
    expect(v.options()).toHaveLength(1);
  });

  it.each([
    ["Escape", "debounce"], ["Escape", "HTTP"], ["blur", "debounce"], ["blur", "HTTP"],
  ])("%s stays closed through %s and reopens intentionally without another GET", (close, phase) => {
    const { host, row } = rows();
    const v = row(1);
    v.field.focus();
    v.type("alpha");
    let active;
    if (phase === "HTTP") { tick(); active = expectLookup("alpha"); }
    if (close === "Escape") v.key("Escape");
    else v.field.blur();
    tick();
    (active ?? expectLookup("alpha")).flush([alpha]); v.render();
    expect(v.list()).toBeNull();
    expect(v.field.getAttribute("aria-expanded")).toBe("false");
    expect(v.field.getAttribute("aria-activedescendant")).toBeNull();
    expect(host.events.filter(([, event]) => event === "blur")).toHaveLength(close === "blur" ? 1 : 0);
    if (close === "Escape") v.key("ArrowDown");
    else v.field.focus();
    v.render();
    expect(v.options()).toHaveLength(1);
    expect(document.activeElement).toBe(v.field);
    http.expectNone(isLookup);
  });

  it("keeps filterMode as a text filter and does not clear the selected input on edits", () => {
    const { host, row } = rows((parent) => { parent.filterMode = true; parent.selected.set(alpha); });
    const v = row(1);
    v.type("free text"); tick(); expectLookup("free text").flush([]); v.render();
    expect(host.events).toEqual([[1, "query", "free text"]]);
    expect(v.c.displaySelectedProduct).toEqual(alpha);
    expect(v.field.value).toBe("free text");
  });

  it.each(["debounce", "HTTP"])("syncSelectedToInput preserves hydrated labels and invalidates %s without emitting", (phase) => {
    const { host, row, render } = rows((parent) => { parent.syncSelectedToInput = true; parent.selected.set(alpha); });
    const v = row(1);
    expect(v.field.value).toBe("Alpha (SKU: SKU-A)");
    v.type("alpha");
    let active;
    if (phase === "HTTP") { tick(); active = expectLookup("alpha"); }
    host.selected.set(beta); render();
    tick();
    if (active) expect(active.cancelled).toBe(true);
    http.expectNone(isLookup);
    expect(v.field.value).toBe("Beta (SKU: SKU-B)");
    expect(v.list()).toBeNull();
    expect(host.events).toEqual(active ? [[1, "query", "alpha"]] : []);
  });

  it("preserves trusted ArrowDown, ArrowUp, Enter, ARIA, focus and selected→query event order", async () => {
    const { host, row } = rows();
    const v = row(1);
    v.field.focus();
    v.type("alpha"); tick(); expectLookup("alpha").flush([alpha, beta]); v.render();
    expect(v.field.getAttribute("aria-expanded")).toBe("true");
    expect(v.field.getAttribute("aria-controls")).toBe(v.list()?.id);
    expect(v.field.getAttribute("aria-activedescendant")).toBe(v.options()[0].id);
    const trusted: boolean[] = [];
    v.field.addEventListener("keydown", (event) => trusted.push(event.isTrusted));
    await userEvent.keyboard("{ArrowDown}"); v.render();
    expect(v.field.getAttribute("aria-activedescendant")).toBe(v.options()[1].id);
    expect(v.options()[1].getAttribute("aria-selected")).toBe("true");
    await userEvent.keyboard("{ArrowUp}"); v.render();
    expect(v.field.getAttribute("aria-activedescendant")).toBe(v.options()[0].id);
    await userEvent.keyboard("{Enter}"); v.render();
    expect(trusted).toEqual([true, true, true]);
    expect(v.field.value).toBe("Alpha (SKU: SKU-A)");
    expect(document.activeElement).toBe(v.field);
    expect(v.list()).toBeNull();
    expect(host.events).toEqual([
      [1, "focus", undefined], [1, "query", "alpha"],
      [1, "selected", alpha], [1, "query", "Alpha (SKU: SKU-A)"],
    ]);
    http.expectNone(isLookup);
  });

  it("selects with trusted mousedown and discards pending input work without moving focus", async () => {
    const { host, row } = rows();
    const v = row(1);
    v.field.focus();
    v.type("alpha"); tick(); expectLookup("alpha").flush([alpha]); v.render();
    v.type(" alpha ");
    let trusted = false;
    v.options()[0].addEventListener("mousedown", (event) => { trusted = event.isTrusted; });
    await userEvent.click(v.options()[0]); v.render();
    expect(trusted).toBe(true);
    tick(500);
    http.expectNone(isLookup);
    expect(v.field.value).toBe("Alpha (SKU: SKU-A)");
    expect(document.activeElement).toBe(v.field);
    expect(host.events.slice(-2)).toEqual([[1, "selected", alpha], [1, "query", "Alpha (SKU: SKU-A)"]]);
  });

  it("two rows keep independent IDs, HTTP, focus and selection after removal and recreation", () => {
    const { host, row, render } = rows();
    const a = row(1); const b = row(2);
    a.type("alpha"); b.type("beta"); tick();
    expectLookup("alpha").flush([alpha]); expectLookup("beta").flush([beta]); render();
    expect(a.list()?.id).not.toBe(b.list()?.id);
    expect(a.options()[0].id).not.toBe(b.options()[0].id);
    expect(a.field.getAttribute("aria-controls")).toBe(a.list()?.id);
    expect(b.field.getAttribute("aria-controls")).toBe(b.list()?.id);
    const oldId = a.list()?.id;
    a.type("alpha pending"); tick(); const closing = expectLookup("alpha pending");
    a.type("alpha debounce");
    b.field.focus();
    b.type("beta active");
    tick();
    const survivor = expectLookup("beta active");
    const pendingA = expectLookup("alpha debounce");
    expect(closing.cancelled).toBe(true);
    a.type("alpha not submitted");
    host.rows.set([2]); render();
    expect(pendingA.cancelled).toBe(true);
    expect(survivor.cancelled).toBe(false);
    survivor.flush([beta]); render();
    tick(); http.expectNone(isLookup);
    expect(b.options()[0].textContent).toContain("Beta");
    expect(document.activeElement).toBe(b.field);
    expect(row(2).c).toBe(b.c);
    host.rows.set([2, 1]); render();
    const fresh = row(1);
    expect(fresh.c).not.toBe(a.c);
    expect(fresh.field.getAttribute("aria-controls")).not.toBe(oldId);
    fresh.type("fresh"); tick(); expectLookup("fresh").flush([alpha]); render();
    b.key("Enter"); fresh.field.focus(); fresh.key("Enter"); render();
    expect(host.events.filter(([, event]) => event === "selected")).toEqual([[2, "selected", beta], [1, "selected", alpha]]);
    expect(host.events).not.toContainEqual([1, "query", "alpha not submitted"]);
  });

  it.each(["query", "clear"] as const)("destruction inside the debounced %s output cuts the synchronous pipeline", (output) => {
    const { host, row } = rows((parent) => { parent.destroyOn = output; parent.selected.set(alpha); });
    const v = row(1);
    const clear = vi.spyOn(v.c.cleared, "emit");
    const settled = state(v.c);
    v.type("beta"); tick(500);
    http.expectNone(isLookup);
    expect(v.field.isConnected).toBe(false);
    expect(state(v.c)).toEqual(settled);
    expect(clear).toHaveBeenCalledTimes(output === "clear" ? 1 : 0);
    expect(host.events).toEqual(output === "clear" ?
      [[1, "query", "beta"], [1, "clear", undefined]] : [[1, "query", "beta"]]);
  });

  it("destruction during clear suppresses its subsequent queryChange and its pending debounce", () => {
    const { host, row } = rows((parent) => { parent.destroyOn = "clear"; });
    const v = row(1);
    const query = vi.spyOn(v.c.queryChange, "emit");
    v.type("alpha"); v.clear();
    expect(v.field.isConnected).toBe(false);
    tick(500);
    http.expectNone(isLookup);
    expect(query).not.toHaveBeenCalled();
    expect(host.events).toEqual([[1, "clear", undefined]]);
  });

  it("destruction during productSelected suppresses the following queryChange", () => {
    const { host, row } = rows((parent) => { parent.destroyOn = "selected"; });
    const v = row(1);
    v.type("alpha"); tick(); expectLookup("alpha").flush([alpha]); v.render();
    const query = vi.spyOn(v.c.queryChange, "emit");
    v.key("Enter");
    expect(v.field.isConnected).toBe(false);
    expect(query).not.toHaveBeenCalled();
    expect(host.events).toEqual([[1, "query", "alpha"], [1, "selected", alpha]]);
  });

  it("destruction during focused prevents reopening and ignores blur after teardown", () => {
    const { host, row } = rows((parent) => { parent.destroyOn = "focus"; });
    const v = row(1);
    v.type("alpha");
    v.field.focus();
    expect(v.field.isConnected).toBe(false);
    tick(500);
    http.expectNone(isLookup);
    expect(v.c.panelOpen).toBe(false);
    // Chromium may dispatch blur synchronously while Angular removes the focused node.
    // Calls after the destroy hook has run cannot emit.
    const duringRemoval = [...host.events];
    expect(duringRemoval[0]).toEqual([1, "focus", undefined]);
    expect(duringRemoval.slice(1).every((event) => event[0] === 1 && event[1] === "blur")).toBe(true);
    const blur = vi.spyOn(v.c.blurred, "emit");
    v.c.onBlur();
    expect(blur).not.toHaveBeenCalled();
    expect(host.events).toEqual(duringRemoval);
  });
});

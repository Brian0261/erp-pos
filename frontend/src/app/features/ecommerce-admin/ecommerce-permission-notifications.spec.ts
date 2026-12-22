import { provideHttpClient, withXhr } from "@angular/common/http";
import { HttpTestingController, provideHttpClientTesting } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { ActivatedRoute, convertToParamMap, provideRouter } from "@angular/router";
import { afterEach, describe, expect, it } from "vitest";

import { EcommerceBrandsPageComponent } from "./ecommerce-brands-page.component";
import { EcommerceOnlineCategoriesPageComponent } from "./ecommerce-online-categories-page.component";
import { OnlineProfileDetailPageComponent } from "./online-profile-detail-page.component";

describe.each([
  { title: "marcas", component: EcommerceBrandsPageComponent },
  { title: "categorías", component: EcommerceOnlineCategoriesPageComponent },
  { title: "perfil", component: OnlineProfileDetailPageComponent },
])("Permisos diferidos de administración online: $title", ({ component }) => {
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it.each(["denied", "unavailable"] as const)("publica el aviso de permiso %s en Zoneless", async outcome => {
    TestBed.configureTestingModule({ providers: [
      provideHttpClient(withXhr()), provideHttpClientTesting(), provideRouter([]),
      { provide: ActivatedRoute, useValue: { snapshot: {
        paramMap: convertToParamMap({ productId: "71" }), queryParamMap: convertToParamMap({}),
      } } },
    ] });
    const fixture = TestBed.createComponent<{ canView: boolean; permissionMessage: string }>(component);
    const http = TestBed.inject(HttpTestingController);
    await fixture.whenStable();
    const root: HTMLElement = fixture.nativeElement;
    const request = http.expectOne({ method: "GET", url: "/api/v1/auth/me" });
    if (outcome === "denied") {
      request.flush({ id: "qa", username: "qa", email: "qa@example.test", roles: ["CAJERO"] });
    } else {
      request.flush(null, { status: 503, statusText: "Unavailable" });
    }
    await fixture.whenStable();
    const message = fixture.componentInstance.permissionMessage;
    expect(message).toMatch(/No tienes permisos|No se pudo validar permisos/);
    expect(root.textContent).toContain(message);
    expect(fixture.componentInstance.canView).toBe(false);
    http.expectNone(request => request.url.includes("/ecommerce-admin/"));
  });
});

// Explicit test entry point. Only served by the loopback static runner, with all API calls intercepted.
import { routes } from '../../src/app/app.routes';
import { ProductCleanupPreviewPageComponent } from '../../src/app/features/admin/product-cleanup-preview-page.component';
import { bootstrapApplication } from '@angular/platform-browser';
import { provideHttpClient, withInterceptors, withNoXsrfProtection, withXhr } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { AppComponent } from '../../src/app/app.component';
import { jwtInterceptor } from '../../src/app/core/interceptors/jwt.interceptor';

const shell = routes.find(route => route.path === '' && route.children);
if (!shell?.children) throw new Error('MISSING_TEST_SHELL');
shell.children.unshift({ path: 'admin/test-data-cleanup/products', component: ProductCleanupPreviewPageComponent,
  data: { allowedRoles: ['ADMIN'] } });
void bootstrapApplication(AppComponent, { providers: [
  provideRouter(routes), provideHttpClient(withXhr(), withInterceptors([jwtInterceptor]), withNoXsrfProtection()),
] });

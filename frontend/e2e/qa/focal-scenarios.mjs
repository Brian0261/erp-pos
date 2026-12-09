// Single inventory of the focal Playwright gate: browser specs that run against a static production build with
// every `/api` call intercepted in the browser (mock transport, no backend, no database, no writes).
//
// - FOCAL_SPECS: the spec files `pnpm run e2e:focal` runs; the report must contain each of them.
// - CRITICAL_SCENARIOS: the identities (file + full title path) `pnpm run e2e:focal:critical` runs. Each one guards
//   a SEC-SESSION-1B guarantee that no GitHub workflow exercised before this gate existed. The verifier compares
//   identities, never totals, so removing, renaming or skipping one of them fails the gate.
//
// Identity: `<spec file name>::<describe titles and test title joined with " › ">`, see `scenarioKey`.
// Billing-series and internal-note keep their own CI gates and are not part of this inventory.

export const FOCAL_SPECS = Object.freeze([
  'pos-recovery-delivery.no-write.spec.ts',
  'zoneless-mutation-notifications.no-write.spec.ts',
  'session-ownership.no-write.spec.ts',
  'pos-cart-revalidation.no-write.spec.ts',
  'pos-workspace.no-write.spec.ts',
  'sales-consultation.no-write.spec.ts',
  'commercial-dates.no-write.spec.ts',
]);

export const TITLE_SEPARATOR = ' › ';

export const scenarioKey = (file, title) => file.replaceAll('\\', '/').split('/').at(-1) + '::' + title;

export const CRITICAL_SCENARIOS = Object.freeze([
  // session ownership: tab coordination, cached pages, reconnect and verification (B1/B5)
  ["session-ownership.no-write.spec.ts", "a second tab publishing the same bearer retires the first tab’s protected view until verification"],
  ["session-ownership.no-write.spec.ts", "the protected shell stays unavailable without browser coordination"],
  ["session-ownership.no-write.spec.ts", "reload, cached-page lifecycle and reconnect wait for the verified profile"],
  ["session-ownership.no-write.spec.ts", "back/forward restoration keeps the cached view neutral until profile verification"],
  // uncertain writes and durable recovery in the POS (B4/MONEY): lost responses never become a second checkout
  ["pos-recovery-delivery.no-write.spec.ts", "P1 uncertain checkout keeps its UUID, blocks another recovery, and never opens a delivery"],
  ["pos-recovery-delivery.no-write.spec.ts", "H-05 cash closed and failed lookup never invent a session or enable checkout"],
  ["pos-recovery-delivery.no-write.spec.ts", "C-03 payment validity, single confirmation, blocked processing and optional note output"],
  ["pos-recovery-delivery.no-write.spec.ts", "C-05 uncertain result keeps its UUID through refresh and only recovers by GET"],
  // 5xx/transport read failures leave the screen unverified and are never read as empty or accepted (B4)
  ["pos-recovery-delivery.no-write.spec.ts", "P1 document read 5xx leaves the confirmed sale unverified without fiscal acceptance or repeated checkout"],
  // Added after QA-REGRESSION-1-A: the opposite arrival order of the lost document response and the note read (both are legitimate); the render gate makes it deterministic.
  ["pos-recovery-delivery.no-write.spec.ts", "P1 inverse order: a lost document response handled before the note read leaves a recoverable note, the confirmed sale and no second checkout"],
  ["pos-recovery-delivery.no-write.spec.ts", "P1 failed operations read is unknown and changing session closes delivery without late reopening"],
  ["zoneless-mutation-notifications.no-write.spec.ts", "C2 perfil online price-override: refresh-error diferido"],
  ["zoneless-mutation-notifications.no-write.spec.ts", "C2 perfil online unpublish: error diferido"],
  // Zoneless: deferred HTTP outcomes are notified, and the page read stays behind the shell verification
  ["zoneless-mutation-notifications.no-write.spec.ts", "compra approve: procesamiento y success tras HTTP diferido"],
  ["zoneless-mutation-notifications.no-write.spec.ts", "compra approve: procesamiento y error tras HTTP diferido"],
  ["zoneless-mutation-notifications.no-write.spec.ts", "compra cancel: procesamiento y success tras HTTP diferido"],
  ["zoneless-mutation-notifications.no-write.spec.ts", "compra cancel: procesamiento y error tras HTTP diferido"],
  ["zoneless-mutation-notifications.no-write.spec.ts", "compras retira la confirmación pendiente cuando cambia la instancia de sesión"],
  ["zoneless-mutation-notifications.no-write.spec.ts", "ZIP: success con confirmación real y transporte aislado"],
  ["zoneless-mutation-notifications.no-write.spec.ts", "ZIP: error con confirmación real y transporte aislado"],
  ["zoneless-mutation-notifications.no-write.spec.ts", "ZIP: cancel con confirmación real y transporte aislado"],
  ["zoneless-mutation-notifications.no-write.spec.ts", "plantilla ZIP: informa error y vuelve a habilitar la descarga"],
  ["zoneless-mutation-notifications.no-write.spec.ts", "C2 permiso online: anuncia la carga pendiente de /ecommerce-admin/brands"],
  ["zoneless-mutation-notifications.no-write.spec.ts", "C2 permiso online: anuncia la carga pendiente de /ecommerce-admin/online-categories"],
  ["zoneless-mutation-notifications.no-write.spec.ts", "C2 reporte: oculta el estado vacío hasta que responde /reports/inventory-movements"],
  ["zoneless-mutation-notifications.no-write.spec.ts", "C2 reporte: oculta el estado vacío hasta que responde /reports/top-products"],
].map(row => Object.freeze(row)));

export const criticalFiles = (critical = CRITICAL_SCENARIOS) => [...new Set(critical.map(([file]) => file))];

const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Playwright `--grep` expression that selects the critical identities. It is only a selector: the verifier still
 * requires the report to contain exactly the critical identities, so an over- or under-match fails closed.
 */
export const criticalGrep = (critical = CRITICAL_SCENARIOS) =>
  '(?:^|\\s)(?:' + critical.map(([, title]) => escapeRegExp(title.split(TITLE_SEPARATOR).at(-1))).join('|') + ')$';

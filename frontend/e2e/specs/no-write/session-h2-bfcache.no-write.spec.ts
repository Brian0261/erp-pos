import { getQaCredentials } from "../../fixtures/qa-users";
import { BARRIER_USE, expect, test } from "../../fixtures/barrier-fixtures";
import { marker, closeFromMenu, signInUi } from "../../helpers/session-ui";

// SEC-SESSION-1D, gate H-2 (back-forward cache): the full Chromium build with the back-forward cache enabled (Playwright disables
// it by default). A tab frozen in the cache while its session is closed elsewhere must not come back showing a protected view.
// It lives in its own file because a worker-level browser option cannot be changed inside a describe block.
test.use({ channel: "chromium", launchOptions: { ...BARRIER_USE.launchOptions, ignoreDefaultArgs: ["--disable-back-forward-cache"] } });

test("@no-write H-2 a page restored from the back-forward cache after its session was closed in another tab withdraws its protected view", async ({ page, context }) => {
  const credentials = getQaCredentials();
  if (!credentials) throw new Error("Missing E2E_QA_USER or E2E_QA_PASSWORD for authenticated E2E login.");
  await page.addInitScript(() => {
    window.addEventListener("pageshow", event => { (window as unknown as { __persisted?: boolean }).__persisted = event.persisted; });
  });
  await signInUi(page, credentials);
  await expect(page).toHaveURL(/\/dashboard$/);
  const other = await context.newPage();
  await other.goto("/dashboard");                         // it shares the stored session
  await expect(other).toHaveURL(/\/dashboard$/);
  // The tab that will be frozen really is in the protected state this gate is about (the marker's content is never read).
  await expect(page.locator("app-dashboard")).toBeVisible();
  expect(await marker(page), "a session marker exists before the tab is frozen").not.toBeNull();
  await page.goto("about:blank");                          // the first tab enters the back-forward cache
  await closeFromMenu(other);                              // the session is closed elsewhere while the tab is frozen
  await expect(other).toHaveURL(/\/login$/);
  // A back-forward cache restore commits the cached document without a new "load" (Playwright documents BFCache as
  // unsupported and its default goBack waits for load): wait only for the commit; the assertions below prove the restore.
  await page.goBack({ waitUntil: "commit" });
  await expect.poll(() => page.evaluate(() => (window as unknown as { __persisted?: boolean }).__persisted === true), { message: "the page really came from the cache" }).toBe(true);
  await expect(page.locator("app-dashboard")).toHaveCount(0);
  await expect(page).toHaveURL(/\/login$/);
  expect(await marker(page)).toBeNull();
});

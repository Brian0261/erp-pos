import type { BrowserContext, Page } from "@playwright/test";
import { QA_PUBLIC_ORIGIN, SESSION_COOKIE } from "./session-http";

// SEC-SESSION-1D. The same gestures a person makes, shared by the hypothesis specs. Nothing here reads or prints a credential.
export interface Credentials { usernameOrEmail: string; password: string; }
export const MARKER_KEY = (host: string) => `erp_pos_session:${host}`;

export async function fillLogin(page: Page, credentials: Credentials): Promise<void> {
  await page.getByLabel("Usuario o Email").fill(credentials.usernameOrEmail);
  await page.getByLabel("Password").fill(credentials.password);
}
export const submitLogin = (page: Page) => page.getByRole("button", { name: "Ingresar" }).click();

export async function signInUi(page: Page, credentials: Credentials): Promise<void> {
  await page.goto("/login");
  await fillLogin(page, credentials);
  await submitLogin(page);
}
export async function closeFromMenu(page: Page): Promise<void> {
  await page.getByRole("button", { name: /Abrir menú de usuario/ }).click();
  await page.getByRole("menuitem", { name: "Cerrar sesion", exact: true }).click();
}
/** Only the number is ever compared: a failed assertion must not print a cookie value. */
export const sessionCookies = async (context: BrowserContext) => (await context.cookies(QA_PUBLIC_ORIGIN)).filter(cookie => cookie.name === SESSION_COOKIE);
export const marker = (page: Page, prefix = "erp_pos_session:") => page.evaluate(key => localStorage.getItem(key + location.hostname), prefix);

import { defineConfig, devices } from "@playwright/test";
import os from "node:os";
import path from "node:path";

import { resolveE2EBaseURL, shouldUseLocalWebServer } from "./e2e/guards/environment.guard";

const configuredBaseURL = resolveE2EBaseURL();
const internalNoteCi = process.env["npm_lifecycle_event"] === "e2e:internal-note:ci";
if (internalNoteCi && process.env["E2E_BASE_URL"]) throw new Error("QA_NOTE_BASE_URL_OVERRIDE_FORBIDDEN");
const baseURL = internalNoteCi ? "http://127.0.0.1:4202" : configuredBaseURL;
const localServer = shouldUseLocalWebServer(baseURL);
if (localServer && process.version !== "v22.23.4") throw new Error("QA_NODE_VERSION_REQUIRED_22_23_4");
const nodePath = [path.dirname(process.execPath), process.env.PATH].filter(Boolean).join(path.delimiter);

export default defineConfig({
  testDir: "./e2e/specs",
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  // No retries anywhere: an intermittent failure must stay visible (billing-series and internal-note run through this config).
  retries: 0,
  workers: process.env.CI ? 1 : undefined,
  timeout: 30_000,
  expect: {
    timeout: 5_000,
  },
  reporter: [
    ["list"],
    ["html", { outputFolder: "e2e/playwright-report", open: "never" }],
  ],
  outputDir: internalNoteCi ? path.join(os.tmpdir(), "inktoy-internal-note-ci", "results") : "e2e/test-results",
  use: {
    baseURL,
    ...(internalNoteCi ? { headless: true, serviceWorkers: "block" as const } : {}),
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: localServer
      ? {
          command: `node ./node_modules/@angular/cli/bin/ng.js serve --host 127.0.0.1 --port ${internalNoteCi ? 4202 : 4201}`,
          cwd: ".",
          env: {
            PATH: nodePath,
            ...(process.platform === "win32" ? { NoDefaultCurrentDirectoryInExePath: "1" } : {}),
          },
          url: baseURL,
          reuseExistingServer: false,
          timeout: 120_000,
        }
    : undefined,
});

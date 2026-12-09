import { defineConfig, devices } from "@playwright/test";

// Focal gate: mock-transport specs against a static production build. It is started only by e2e/qa/run-focal.mjs,
// which builds the application into a runner-owned directory, serves it on loopback and passes the three values below.
// Running this config on its own fails closed, so it can never point at a development server or a real backend.
const baseURL = process.env["FOCAL_BASE_URL"];
const report = process.env["FOCAL_REPORT"];
const output = process.env["FOCAL_OUTPUT"];
if (!baseURL || !report || !output || !/^http:\/\/127\.0\.0\.1:[0-9]+$/.test(baseURL)) throw new Error("QA_FOCAL_RUNNER_REQUIRED");
if (process.version !== "v22.23.4") throw new Error("QA_NODE_VERSION_REQUIRED_22_23_4");

export default defineConfig({
  testDir: "./e2e/specs",
  fullyParallel: false,
  forbidOnly: true,
  // An intermittent failure has to stay visible: no retries here or in the verifier.
  retries: 0,
  workers: 1,
  // Same budget as the default config; the timing of an individual scenario is part of what the gate measures.
  timeout: 30_000,
  expect: { timeout: 5_000 },
  reporter: [["line"], ["json", { outputFile: report }]],
  outputDir: output,
  use: {
    ...devices["Desktop Chrome"],
    baseURL,
    // No service worker may answer in place of the intercepted transport.
    serviceWorkers: "block",
    trace: "retain-on-failure",
    screenshot: "off",
    video: "off",
  },
});

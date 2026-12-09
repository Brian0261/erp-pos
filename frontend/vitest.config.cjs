module.exports = {
  server: { host: '127.0.0.1' },
  test: {
    isolate: true,
    fileParallelism: false,
    maxWorkers: 1,
    retry: 0,
    browser: { screenshotFailures: false },
    passWithNoTests: false,
    coverage: {
      provider: 'v8',
      exclude: ['src/app/**/*.spec.ts', 'src/app/**/*.d.ts', 'src/app/**/note-test-data.ts', 'src/app/**/sale-operation-double.ts', 'src/app/**/auth-double.ts'],
    },
  },
};

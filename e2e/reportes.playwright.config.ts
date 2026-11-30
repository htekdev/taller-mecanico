import { defineConfig } from '@playwright/test';
import config from './playwright.config';

/** Synthetic, intercepted requests only: no provisioning or customer data. */
export default defineConfig(config, {
  globalSetup: undefined,
  testMatch: '**/change-proof-reportes-cobranza.spec.ts',
  workers: 1,
});

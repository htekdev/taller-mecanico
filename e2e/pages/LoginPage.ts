import type { Page, Locator } from '@playwright/test';
import { BasePage } from './BasePage';

/**
 * LoginPage — Handles authentication flows.
 *
 * Covers: login, signup, error states, and redirect behavior.
 */
export class LoginPage extends BasePage {
  // ─── Locators ──────────────────────────────────────────────────────────────
  readonly emailInput: Locator;
  readonly passwordInput: Locator;
  readonly submitButton: Locator;
  readonly loginTab: Locator;
  readonly registroTab: Locator;
  readonly errorMessage: Locator;
  readonly successMessage: Locator;

  constructor(page: Page) {
    super(page);
    this.emailInput = page.locator('input[type="email"]').first();
    this.passwordInput = page.locator('input[type="password"]').first();
    this.submitButton = page.locator('button[type="submit"]').first();
    this.loginTab = page.getByRole('button', { name: 'Iniciar Sesión' });
    this.registroTab = page.getByRole('button', { name: 'Crear Cuenta' });
    this.errorMessage = page.locator('.bg-rose-50');
    this.successMessage = page.locator('.bg-emerald-50');
  }

  async waitForPageLoad() {
    await this.emailInput.waitFor({ state: 'visible', timeout: 30_000 });
  }

  /** Navigate to the login page. */
  async goto() {
    await this.navigate('/login');
    await this.waitForPageLoad();
  }

  /** Fill login credentials. */
  async fillCredentials(email: string, password: string) {
    await this.fillInput(this.emailInput, email);
    await this.fillInput(this.passwordInput, password);
  }

  /** Submit the login form. */
  async submit() {
    await this.submitButton.click();
  }

  /** Complete login flow — fill and submit. */
  async login(email: string, password: string) {
    await this.fillCredentials(email, password);
    await this.submit();
  }

  /** Login with default test credentials and wait for dashboard. */
  async loginAsTestUser() {
    const email = process.env.E2E_TEST_EMAIL || 'sofia@test.com';
    const password = process.env.E2E_TEST_PASSWORD || 'Test1234!';

    await this.page.goto('/login');
    await this.page.waitForLoadState('domcontentloaded');

    // Wait for a positive state, not the first rejected wait in a Promise.race.
    // The setup heading remains discoverable even with many workshop cards.
    await this.emailInput
      .or(this.page.getByRole('heading', { name: 'Selecciona tu Taller', exact: true }))
      .or(this.page.locator('[data-testid="app-content-loaded"]'))
      .first().waitFor({ state: 'visible', timeout: 30_000 });
    if (await this.emailInput.isVisible()) await this.login(email, password);
    await this.waitForDashboardReady();
  }

  /** Select an existing workshop if required and prove its data loaded before navigation. */
  async waitForDashboardReady() {
    const ready = this.page.locator('[data-testid="app-content-loaded"]');
    const setup = this.page.getByRole('heading', { name: 'Selecciona tu Taller', exact: true });
    await ready.or(setup).first().waitFor({ state: 'visible', timeout: 150_000 });
    if (await setup.isVisible()) await this.handleSetupPage();
    // Never return success after a failed selection or data-load wait.
    await ready.waitFor({ state: 'visible', timeout: 150_000 });
    await this.page.locator('nav').waitFor({ state: 'visible', timeout: 45_000 });
  }

  /** Handle the /setup page — create a taller or select existing one. */
  private async handleSetupPage() {
    // Match actual existing-workshop cards, not the create/submit buttons.
    const tallerButton = this.page.locator('button.w-full').filter({
      has: this.page.locator('div.font-semibold'),
    }).first();
    const nombreInput = this.page.locator('form input[type="text"]').first();
    await tallerButton.or(nombreInput).first().waitFor({ state: 'visible', timeout: 30_000 });
    if (await tallerButton.isVisible()) {
      await tallerButton.click();
      return;
    }

    // Preserve the existing test-only empty-account setup flow.
    await nombreInput.fill('Taller E2E Test');
    await this.page.getByRole('button', { name: /^Crear Taller$/i }).click();
  }

  /** Switch to registration mode. */
  async switchToRegistro() {
    await this.registroTab.click();
  }

  /** Switch to login mode. */
  async switchToLogin() {
    await this.loginTab.click();
  }

  /** Get the error message text. */
  async getErrorText(): Promise<string> {
    return this.getText(this.errorMessage);
  }

  /** Get the success message text. */
  async getSuccessText(): Promise<string> {
    return this.getText(this.successMessage);
  }

  /** Check if error message is visible. */
  async hasError(): Promise<boolean> {
    return this.isVisible(this.errorMessage);
  }

  /** Check if submit button shows loading state. */
  async isLoading(): Promise<boolean> {
    const text = await this.submitButton.textContent();
    return text?.includes('Procesando') ?? false;
  }
}

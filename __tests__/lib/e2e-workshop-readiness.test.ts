// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { Page } from '@playwright/test';
import { LoginPage } from '../../e2e/pages/LoginPage';
import { DashboardPage } from '../../e2e/pages/DashboardPage';

interface TestLocator {
  first(): TestLocator;
  getByRole(): TestLocator;
  filter(): TestLocator;
  or(other: TestLocator): TestLocator;
  isVisible(): Promise<boolean>;
  waitFor(): Promise<void>;
  click(): Promise<void>;
  clear(): unknown;
  fill(): unknown;
}

/** In-memory locator contract: no browser, network, credentials or workshop writes. */
function readinessPage(ready: boolean, failNavigation = false) {
  let submitted = false;
  const locator = (kind = 'other'): TestLocator => {
    const node: TestLocator = {
      first: () => node,
      getByRole: () => locator('tab'),
      filter: () => node,
      or: (other: TestLocator) => {
        const union = locator();
        union.isVisible = async () => await node.isVisible() || await other.isVisible();
        union.waitFor = async () => {
          if (!await union.isVisible()) throw new Error('Workshop readiness was not confirmed');
        };
        return union;
      },
      isVisible: async () => kind === 'email' ? !submitted : ready && (kind === 'ready' || kind === 'nav'),
      waitFor: vi.fn(async () => {
        if (kind === 'ready' && !ready) throw new Error('Workshop readiness was not confirmed');
        if (kind === 'nav' && !ready) throw new Error('Navigation unavailable');
        if (kind === 'other') throw new Error('Setup unavailable');
      }),
      click: vi.fn(async () => {
        if (kind === 'submit') submitted = true;
        if (kind === 'tab' && failNavigation) throw new Error('Navigation unavailable');
      }),
      clear: vi.fn(),
      fill: vi.fn(),
    };
    return node;
  };
  const page = {
    locator: (selector: string) => locator(selector.includes('app-content-loaded') ? 'ready'
      : selector.includes('type="email"') ? 'email' : selector.includes('type="submit"') ? 'submit'
        : selector === 'nav' || selector.startsWith('nav button') ? 'nav' : 'other'),
    getByRole: () => locator(),
    getByText: () => ({ ...locator(), waitFor: vi.fn().mockResolvedValue(undefined) }),
    goto: vi.fn(),
    reload: vi.fn(),
    waitForLoadState: vi.fn(),
    waitForTimeout: vi.fn(),
  };
  return page;
}

describe('E2E workshop prerequisites must fail closed', () => {
  it('does not report login success when neither selected workshop data nor setup becomes ready', async () => {
    const page = readinessPage(false);
    await expect(new LoginPage(page as unknown as Page).loginAsTestUser()).rejects.toThrow();
  });

  it('does not swallow a failed module click or misdiagnose it as an unavailable database', async () => {
    const page = readinessPage(true, true);
    await expect(new DashboardPage(page as unknown as Page).navigateToModule('trabajos'))
      .rejects.toThrow('Navigation unavailable');
    expect(page.reload).not.toHaveBeenCalled();
  });

  it('accepts completed auto-selection during setup without attempting to create another workshop', async () => {
    const page = readinessPage(true);
    // The setup heading was visible at entry, but auth has since selected the
    // existing workshop. A transient create form is not an empty-account signal.
    page.getByRole = () => ({
      ...readinessPage(true).getByRole(),
      isVisible: async () => true,
    });
    await expect(new LoginPage(page as unknown as Page).waitForDashboardReady()).resolves.toBeUndefined();
  });
});

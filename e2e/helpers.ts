import { Page, expect } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';

function loadEnv() {
  const envPath = path.resolve(__dirname, '../.env.local');
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf-8').split('\n');
  for (const line of lines) {
    const m = line.match(/^([A-Z_]+)=(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}
loadEnv();

export const TEST_EMAIL = process.env.TEST_EMAIL || '';
export const TEST_PASSWORD = process.env.TEST_PASSWORD || '';

export async function login(page: Page) {
  if (!TEST_EMAIL || !TEST_PASSWORD) {
    throw new Error('TEST_EMAIL/TEST_PASSWORD missing in .env.local');
  }
  await page.goto('/login');
  await page.waitForSelector('#emailOrUsername', { timeout: 10000 });
  await page.fill('#emailOrUsername', TEST_EMAIL);
  await page.fill('#password', TEST_PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForURL('**/ledger', { timeout: 30000 });
  await page.waitForLoadState('domcontentloaded');
}

/**
 * Simulate the iOS/Android virtual keyboard appearing by overriding
 * `--visual-vh` (visible height) and `--visual-vh-top` (offset from layout
 * viewport top — non-zero when iOS scrolls the page so the focused input
 * stays above the keyboard).
 *
 * Real mobile browsers shrink `window.visualViewport.height` when keyboard
 * opens; Playwright doesn't simulate this, so we mimic the effect via the CSS
 * variables the app uses for keyboard-aware positioning.
 */
export async function simulateKeyboard(page: Page, visualVh: number, visualVhTop = 0) {
  await page.evaluate(
    ({ vh, top }) => {
      document.documentElement.style.setProperty('--visual-vh', `${vh}px`);
      document.documentElement.style.setProperty('--visual-vh-top', `${top}px`);
      document.documentElement.style.setProperty('--keyboard-active', '1');
    },
    { vh: visualVh, top: visualVhTop }
  );
}

export async function clearKeyboard(page: Page) {
  await page.evaluate(() => {
    document.documentElement.style.removeProperty('--visual-vh');
    document.documentElement.style.removeProperty('--visual-vh-top');
    document.documentElement.style.removeProperty('--keyboard-active');
  });
}

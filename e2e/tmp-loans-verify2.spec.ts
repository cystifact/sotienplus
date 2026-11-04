import { test, expect } from '@playwright/test';
import { login } from './helpers';

test('closed loans show total disbursed instead of remaining balance', async ({ page }) => {
  await login(page);
  await page.click('a[href="/loans"]');
  await page.waitForURL('**/loans');
  await page.waitForSelector('button:has-text("Thêm khoản vay")');

  await page.click('button:has-text("Đã tất toán")');
  await page.waitForTimeout(1000);

  const headerText = await page.locator('text=Tổng tiền vay').count();
  console.log('header "Tổng tiền vay" count:', headerText);
  expect(headerText).toBeGreaterThan(0);

  await page.screenshot({ path: 'e2e/test-results/loans-closed-total.png', fullPage: true });

  // print the row for the specific contract mentioned by the user, if present
  const row = page.locator('tr', { hasText: '869012037563' });
  if (await row.count()) {
    console.log('row text:', await row.innerText());
  } else {
    console.log('contract 869012037563 not present in this account/profile');
  }
});

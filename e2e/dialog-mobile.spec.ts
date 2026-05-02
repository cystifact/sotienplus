import { test, expect } from '@playwright/test';
import { login, simulateKeyboard } from './helpers';

/**
 * Verify the record-form dialog UX on mobile.
 *
 * Behavior under test:
 *  - With no keyboard, the dialog is centered in the viewport (not pinned to top).
 *  - When the virtual keyboard opens, the dialog re-centers within the VISUAL
 *    viewport (above the keyboard) instead of staying centered in the layout
 *    viewport (which would put ~⅓ of it behind the keyboard).
 *  - Footer buttons and focused inputs stay visible when the keyboard is open.
 */
test.describe('Record-form dialog — mobile keyboard', () => {

  test('dialog stays within visual viewport when keyboard opens (4 rows)', async ({ page }) => {
    test.setTimeout(90000);
    await login(page);

    // Open the create dialog via the FAB (mobile only — see ledger/page.tsx:614)
    await page.locator('button.md\\:hidden.fixed.bottom-20').first().click();
    await expect(page.getByText('Thêm bản ghi mới')).toBeVisible();

    // Add 3 more rows → total 4 rows
    const addRowBtn = page.getByRole('button', { name: /Thêm dòng/ });
    for (let i = 0; i < 3; i++) {
      await addRowBtn.click();
    }

    // Verify all 4 rows rendered
    await expect(page.getByText('#1')).toBeVisible();
    await expect(page.getByText('#4')).toBeVisible();

    // Capture full-dialog screenshot before keyboard
    await page.screenshot({ path: 'e2e/test-results/01-before-keyboard.png' });

    // ── Pre-keyboard: dialog must be centered in the viewport ────────────
    const dialog = page.locator('[role="dialog"]');
    const layoutVh = 844;
    const preBox = await dialog.boundingBox();
    expect(preBox).not.toBeNull();
    if (preBox) {
      const center = preBox.y + preBox.height / 2;
      // Allow a generous tolerance — content can be smaller than max-h
      expect(Math.abs(center - layoutVh / 2), 'Dialog should be vertically centered').toBeLessThan(40);
    }

    // Simulate keyboard opening — iPhone 14 visualViewport drops to ~462px
    // (full screen 844 - keyboard 336 - URL bar 46 ≈ 462)
    await simulateKeyboard(page, 462);
    await page.waitForTimeout(400); // allow CSS transition

    await page.screenshot({ path: 'e2e/test-results/02-keyboard-open-4rows.png' });

    // ── Post-keyboard assertions ─────────────────────────────────────

    // 1. Dialog content must fit fully within visual viewport (no part behind keyboard)
    const dialogBox = await dialog.boundingBox();
    expect(dialogBox).not.toBeNull();
    if (!dialogBox) return;

    const dialogBottom = dialogBox.y + dialogBox.height;
    expect(dialogBottom, 'Dialog bottom must not exceed visual viewport (462px)').toBeLessThanOrEqual(462);

    // 2. Dialog should be centered within the visual viewport — the gap above
    //    the dialog should be roughly equal to the gap to the keyboard.
    const gapTop = dialogBox.y;
    const gapBottom = 462 - dialogBottom;
    expect(
      Math.abs(gapTop - gapBottom),
      `Dialog should be centered above keyboard (gap top ${gapTop}px vs bottom ${gapBottom}px)`
    ).toBeLessThan(20);

    // 2. Footer buttons must be visible on screen (not below visual viewport)
    const submitBtn = page.getByRole('button', { name: /Thêm \d+ bản ghi|Thêm mới/ });
    const submitBox = await submitBtn.boundingBox();
    expect(submitBox).not.toBeNull();
    if (submitBox) {
      const submitBottom = submitBox.y + submitBox.height;
      expect(submitBottom, 'Submit button must be within visual viewport').toBeLessThanOrEqual(462);
    }

    // 3. "Thêm dòng" must remain in footer (not hidden by keyboard)
    const addBtnBox = await addRowBtn.boundingBox();
    expect(addBtnBox).not.toBeNull();
    if (addBtnBox) {
      expect(addBtnBox.y + addBtnBox.height).toBeLessThanOrEqual(462);
    }
  });

  test('tapping row 4 customer field keeps row 4 visible (no scroll back to row 2)', async ({ page }) => {
    test.setTimeout(90000);
    await login(page);

    await page.locator('button.md\\:hidden.fixed.bottom-20').first().click();
    await expect(page.getByText('Thêm bản ghi mới')).toBeVisible();

    const addRowBtn = page.getByRole('button', { name: /Thêm dòng/ });
    for (let i = 0; i < 3; i++) await addRowBtn.click();

    // Simulate keyboard opening BEFORE focusing (real-world: keyboard appears AFTER tap)
    // We do it before so we can measure the post-keyboard layout deterministically.
    await simulateKeyboard(page, 462);
    await page.waitForTimeout(400);

    // Find row 4 customer search input
    const row4Input = page.locator('input[placeholder="Tìm khách hàng..."]').nth(3);
    await row4Input.scrollIntoViewIfNeeded();
    await row4Input.focus();
    await page.waitForTimeout(500);

    await page.screenshot({ path: 'e2e/test-results/03-row4-focused.png' });

    // After focus, the row 4 input must still be visible within the dialog's visual area
    const inputBox = await row4Input.boundingBox();
    expect(inputBox).not.toBeNull();
    if (inputBox) {
      expect(inputBox.y, 'Row 4 input must be on screen (y >= 0)').toBeGreaterThanOrEqual(0);
      expect(inputBox.y + inputBox.height, 'Row 4 input must be above keyboard').toBeLessThanOrEqual(462);
    }
  });
});

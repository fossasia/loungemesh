import { test, expect } from '@playwright/test';

test.describe('Schedule meeting email keyboard navigation', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('**/api/auth/me', (route) => route.fulfill({
      json: { id: 'keyboard-host', email: 'host@example.com', displayName: 'Host', avatarUrl: null },
    }));
    await page.route('**/api/meetings/upcoming', (route) => route.fulfill({ json: [] }));
    await page.goto('/');
    await page.getByRole('button', { name: 'Schedule meeting', exact: true }).click();
    await expect(page.locator('#meetTitle')).toBeVisible();
  });

  for (const field of [
    { id: 'guestEmailInput', previous: 'meetEnforceLimit', next: 'modEmailInput', role: 'guest' },
    { id: 'modEmailInput', previous: 'guestEmailInput', next: 'lobbyFormSelect', role: 'moderator' },
  ]) {
    for (const direction of [
      { key: 'Tab', target: field.next },
      { key: 'Shift+Tab', target: field.previous },
    ]) {
      test(`${direction.key} leaves the empty ${field.role} email field`, async ({ page }) => {
        const input = page.locator(`#${field.id}`);
        await input.focus();
        await input.press(direction.key);
        await expect(page.locator(`#${direction.target}`)).toBeFocused();
      });
    }

    test(`Tab and Shift+Tab commit ${field.role} emails and move focus`, async ({ page }) => {
      const input = page.locator(`#${field.id}`);
      const group = page.locator('.inputGroup').filter({ has: input });
      await input.fill('FIRST@example.com');
      await input.press('Tab');
      await expect(group.locator('.chipText')).toHaveText(['first@example.com']);
      await expect(input).toHaveValue('');
      await expect(page.locator(`#${field.next}`)).toBeFocused();

      await input.fill('second@example.com');
      await input.press('Shift+Tab');
      await expect(group.locator('.chipText')).toHaveText(['first@example.com', 'second@example.com']);
      await expect(input).toHaveValue('');
      await expect(group.getByRole('button', { name: `Remove ${field.role}` }).last()).toBeFocused();
    });

    test(`an invalid ${field.role} email shows an error without trapping Tab`, async ({ page }) => {
      const input = page.locator(`#${field.id}`);
      const group = page.locator('.inputGroup').filter({ has: input });
      await input.fill('invalid-address');
      await input.press('Tab');
      await expect(page.locator(`#${field.next}`)).toBeFocused();
      await expect(input).toHaveValue('invalid-address');
      await expect(group.getByRole('alert')).toBeVisible();
      await expect(group.locator('.chipText')).toHaveCount(0);
    });

    test(`Enter, comma and space still add ${field.role} emails without submitting`, async ({ page }) => {
      const input = page.locator(`#${field.id}`);
      const group = page.locator('.inputGroup').filter({ has: input });
      for (const [index, key] of ['Enter', ',', 'Space'].entries()) {
        const email = `person${index}@example.com`;
        await input.fill(email);
        await input.press(key);
        await expect(group.locator('.chipText').last()).toHaveText(email);
        await expect(input).toHaveValue('');
        await expect(input).toBeFocused();
      }
      await expect(group.locator('.chipText')).toHaveCount(3);
      await expect(page.getByText('Title is required', { exact: true })).toHaveCount(0);
    });
  }
});

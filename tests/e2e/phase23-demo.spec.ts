import { test, expect, type Page } from '@playwright/test';

async function signIn(page: Page, role: string) {
  await page.goto('/login');
  await page.getByRole('button', { name: new RegExp(role, 'i') }).first().click();
  const submit = page.getByRole('button', { name: /sign in|continue|enter/i });
  if (page.url().includes('/login') && (await submit.count())) await submit.first().click();
  await expect(page).not.toHaveURL(/\/login/);
}

test('Phase 23 features work on the separate demonstration records', async ({ page }) => {
  await signIn(page, 'Senior Officer');
  await page.goto('/dashboard');
  const panel = page.getByTestId('workload-panel');
  await panel.getByLabel('From').fill('2020-01-01');
  await expect(panel.locator('tbody tr').first()).toBeVisible();
  await panel.locator('tbody button').first().click();
  await expect(page.getByTestId('workload-details')).toBeVisible();
  await panel.screenshot({ path: 'test-results/p23-demo-workload.png' });

  await page.goto('/briefing');
  await page.getByRole('button', { name: 'Custom' }).click();
  await page.getByLabel('From').fill('2020-01-01');
  await expect(page.getByTestId('briefing')).toContainText('vehicle inspections were recorded');
  await expect(page.getByTestId('briefing')).not.toContainText('0 vehicle inspections were recorded');

  await page.goto('/map');
  await page.getByRole('button', { name: 'Journeys', exact: true }).click();
  await page.getByRole('button', { name: 'Journey replay' }).click();
  const replay = page.getByTestId('journey-replay');
  await expect(replay).toContainText('not GPS tracking');
  await expect(replay).toContainText('Visit 1 of');
  await page.screenshot({ path: 'test-results/p23-demo-replay.png' });
});

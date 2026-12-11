import { expect, test } from '@playwright/test';
import { dialog, expectToast, login } from './helpers';

/** Missing & Found: a missing tagged animal is matched to its owner when found and scanned. */
test('missing animal reported, then found by scanning its tag', async ({ page }) => {
  await login(page);
  await page.goto('/missing');
  await expect(page.getByRole('heading', { name: 'Missing & Found Livestock' })).toBeVisible();

  await page.getByRole('button', { name: 'Report Missing Animal' }).click();
  const f = dialog(page);
  const owner = f.getByRole('combobox', { name: /^Owner/ });
  // Two owners are named Juan Dela Cruz (another test adds the second): pick OWN-0001, who owns Hillside Ranch.
  await owner.selectOption('1');
  const farm = f.getByRole('combobox', { name: /^Farm/ });
  await farm.selectOption({ label: 'Hillside Ranch' });
  const tagged = f.getByRole('combobox', { name: /^Tagged Animal/ });
  await tagged.selectOption({
    label: await tagged.locator('option', { hasText: 'ET-2403' }).first().innerText(),
  });
  await expect(f.getByRole('combobox', { name: /^Animal \*|^Animal \(required\)/ })).toHaveValue('Carabao');
  await f.getByRole('textbox', { name: /^Where It Was Last Seen/ }).fill('Pasture by the river');
  await f.getByRole('button', { name: 'Save' }).click();
  await expectToast(page, 'Missing animal recorded.');
  await expect(page.getByRole('cell', { name: /1 Carabao · NC-/ })).toBeVisible();

  // Found and scanned: the owner is shown and the report is matched by itself.
  await page.getByRole('button', { name: 'Record Found Animal' }).click();
  const d = dialog(page);
  await d.getByLabel('QR code, chip number, ear tag or ID').fill('ET-2403');
  await d.getByLabel('QR code, chip number, ear tag or ID').press('Enter');
  await expect(d.getByText('This animal was reported missing.', { exact: false })).toBeVisible();
  await d.getByRole('textbox', { name: 'Where exactly' }).fill('Carolina chapel');
  await d.getByRole('button', { name: 'Save Found Animal' }).click();
  await expectToast(page, /It is the animal reported missing in MIS-\d+; the owner was told/);
  await page.getByRole('button', { name: /Returned to Owner/ }).click();
  await expect(page.getByRole('cell', { name: /1 Carabao · NC-/ })).toBeVisible();

  // Decision Support opens and lists items with their next step.
  await page.goto('/decision-support');
  await expect(page.getByRole('heading', { name: 'Decision Support' })).toBeVisible();
});

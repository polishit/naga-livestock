import { expect, test } from '@playwright/test';
import { dialog, expectToast, login } from './helpers';

/** Service Catalog: add a service, check required fields, mark it unavailable and available again. */
test.skip(({ viewport }) => (viewport?.width ?? 1280) < 900, 'runs once, on the desktop project');

test('the office manages the Service Catalog', async ({ page }) => {
  await login(page);
  await page.goto('/service-catalog');
  await expect(page.getByRole('heading', { name: 'Service Catalog' })).toBeVisible();
  await expect(page.getByText('Pregnancy Diagnosis', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Add Service' }).click();
  const d = dialog(page);
  await d.getByRole('button', { name: 'Save' }).click();
  await expect(d.getByText('Enter the name of the service')).toBeVisible();
  await expect(d.getByText('Select the kind of service')).toBeVisible();
  await d.getByRole('textbox', { name: /Name of the Service/ }).fill('Hoof Trimming');
  await d.getByRole('combobox', { name: /Kind of Service/ }).selectOption('OTHER');
  await d.getByRole('spinbutton', { name: /Fee/ }).fill('100');
  await d
    .getByRole('textbox', { name: /What the Owner Must Prepare/ })
    .fill('Tie the animal in a dry place.');
  await d.getByLabel('Cattle').check();
  await d.getByLabel('Carabao').check();
  await d.getByRole('button', { name: 'Save' }).click();
  await expectToast(page, 'Service added to the catalog.');

  const card = page
    .locator('div')
    .filter({ has: page.getByText('Hoof Trimming', { exact: true }) })
    .filter({ has: page.getByRole('button', { name: 'Mark Unavailable' }) })
    .last();
  await expect(card.getByText('₱100')).toBeVisible();
  await expect(card.getByText('Available', { exact: true })).toBeVisible();
  await card.getByRole('button', { name: 'Mark Unavailable' }).click();
  const u = dialog(page);
  await u.getByRole('button', { name: 'Confirm' }).click();
  await expect(u.getByText('Tell owners why')).toBeVisible();
  await u.getByRole('combobox').selectOption('No veterinarian available this week');
  await u.getByRole('button', { name: 'Confirm' }).click();
  await expectToast(page, 'Hoof Trimming is marked temporarily unavailable.');
  const off = page
    .locator('div')
    .filter({ has: page.getByText('Hoof Trimming', { exact: true }) })
    .filter({ has: page.getByRole('button', { name: 'Mark Available' }) })
    .last();
  await expect(off.getByText('Temporarily Unavailable')).toBeVisible();
  await expect(off.getByText('No veterinarian available this week')).toBeVisible();
  await off.getByRole('button', { name: 'Mark Available' }).click();
  await dialog(page).getByRole('button', { name: 'Confirm' }).click();
  await expectToast(page, 'Hoof Trimming is available again.');
});

test('recording a service: quick picks and "Same as Last Record"', async ({ page }) => {
  await login(page);
  await page.goto('/services');
  await page.getByRole('button', { name: 'Record Service' }).click();
  const d = dialog(page);
  await d.getByLabel('Farm', { exact: true }).selectOption({ label: 'FRM-0013 · Pacol Goat Farm (Pacol)' });
  await d.getByLabel('Species / group').selectOption('29');
  await d.getByRole('button', { name: '3 months' }).click();
  await expect(d.getByLabel('Next deworming')).not.toHaveValue('');
  await d.getByRole('button', { name: 'No problems seen' }).click();
  await expect(d.getByLabel('Remarks / Findings')).toHaveValue('No problems seen');
  await d.getByRole('button', { name: 'Save' }).click();
  await expectToast(page, 'Deworming recorded.');
  await page.getByRole('button', { name: 'Record Service' }).click();
  const d2 = dialog(page);
  await expect(d2.getByText(/Last record:/)).toBeVisible();
  await d2.getByRole('button', { name: 'Same as Last Record' }).click();
  await expect(d2.getByLabel('Remarks / Findings')).toHaveValue('No problems seen');
  await expect(d2.getByLabel('Next deworming')).not.toHaveValue('');
  await d2.getByRole('button', { name: 'Cancel' }).click();
});

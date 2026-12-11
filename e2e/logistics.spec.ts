import { expect, test } from '@playwright/test';
import { dialog, expectToast, login } from './helpers';

/** Logistics: add a supply, receive it, use it on a service, then see the forecast and manpower. */
test('inventory: add, receive, used by a service, forecast and manpower', async ({ page }) => {
  await login(page);
  await page.goto('/supplies');
  await expect(page.getByRole('heading', { name: 'Inventory' })).toBeVisible();
  await page.getByRole('button', { name: 'Add Item' }).click();
  const f = dialog(page);
  await f.getByRole('textbox', { name: /^Name/ }).fill('Ivermectin 1% (e2e)');
  await f.getByRole('combobox', { name: /^Kind of Supply/ }).selectOption('DEWORMER');
  await f.getByRole('combobox', { name: /^Used for This Service/ }).selectOption('DEWORMING');
  await f.getByRole('combobox', { name: /^Product Name on Service Records/ }).selectOption('Ivermectin');
  await f.getByRole('combobox', { name: /^Counted In/ }).selectOption('ml');
  await f.getByRole('spinbutton', { name: /^Used per Head/ }).fill('1');
  await f.getByRole('spinbutton', { name: /^Reorder When Stock Is At/ }).fill('5');
  await f.getByRole('button', { name: 'Save' }).click();
  await expectToast(page, 'Item added. Receive its stock next.');

  await page.getByRole('cell', { name: /Ivermectin 1% \(e2e\)/ }).click();
  await dialog(page).getByRole('button', { name: 'Receive Stock' }).click();
  await dialog(page)
    .getByRole('spinbutton', { name: /^Quantity/ })
    .fill('20');
  await dialog(page)
    .getByRole('textbox', { name: /^Lot No/ })
    .fill('IVM-01');
  await dialog(page).getByRole('button', { name: 'Save' }).click();
  await expectToast(page, 'Stock received.');

  // Deworm two cattle with Scan & Serve: 2 come out of stock.
  await page.goto('/serve');
  const box = page.getByLabel('QR code, chip number, ear tag or ID');
  for (const t of ['ET-2405', 'ET-2406']) {
    await box.fill(t);
    await box.press('Enter');
  }
  await expect(page.getByRole('heading', { name: '1. Scan the Animals (2)' })).toBeVisible();
  await page.getByRole('combobox', { name: 'Service' }).selectOption('DEWORMING');
  await page.getByRole('combobox', { name: /^Dewormer Used/i }).selectOption('Ivermectin');
  await page.getByRole('button', { name: 'Save 2 Records' }).click();
  await expectToast(page, '2 records saved: 2 animals × 1 service.');

  await page.goto('/supplies');
  await page.getByRole('cell', { name: /Ivermectin 1% \(e2e\)/ }).click();
  await expect(dialog(page).getByText('18 ml').first()).toBeVisible();
  await expect(dialog(page).getByText(/Used/).first()).toBeVisible();
  await page.keyboard.press('Escape');

  await page.goto('/supplies/forecast');
  await expect(page.getByRole('heading', { name: 'Supply Forecast' })).toBeVisible();
  await expect(page.getByRole('cell', { name: /Ivermectin 1% \(e2e\)/ })).toBeVisible();

  await page.goto('/manpower');
  await expect(page.getByRole('heading', { name: 'Manpower' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Next Two Weeks' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Field Staff (Last 30 Days)' })).toBeVisible();
});

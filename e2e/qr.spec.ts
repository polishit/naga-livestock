import { expect, test } from '@playwright/test';
import { dialog, expectToast, login } from './helpers';

/**
 * Record QR codes: animals are registered with a plain ear tag number (the RFID chip is their main
 * ID), each animal's record has a QR to print, and a QR link opened with a phone camera lands on
 * the right record. Owner cards scan the same way. There are no blank QR ear tags.
 */
test.skip(({ viewport }) => (viewport?.width ?? 1280) < 900, 'runs once, on the desktop project');

test('register animals in a row, print the record QR, and open QR links', async ({ page, context }) => {
  await login(page);
  // QR Tag Stock is gone from the menu and the address.
  await expect(page.getByRole('link', { name: 'QR Tag Stock' })).toHaveCount(0);
  await page.goto('/tags');
  await expect(page).toHaveURL(/\/$/);

  // "Register Next Animal" keeps the herd for the next animal.
  await page.goto('/animals?register=1');
  const form = dialog(page);
  const tag = form.getByRole('textbox', { name: /^Ear Tag Number/ });
  await tag.fill('E2E-TAG-1');
  const group = form.getByRole('combobox', { name: /^Population Group/ });
  const free = await group.locator('option:not([disabled])').nth(1).getAttribute('value');
  await group.selectOption(free!);
  await form.getByRole('button', { name: 'Register Next Animal' }).click();
  await expectToast(page, 'Animal registered.');
  await expect(form.getByText('1 animal registered.')).toBeVisible();
  await expect(tag).toHaveValue('');
  await expect(group).toHaveValue(free!);
  // An ear tag already used is refused on the field.
  await tag.fill('E2E-TAG-1');
  await form.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(form.getByText(/already/)).toBeVisible();
  await tag.fill('E2E-TAG-2');
  await form.getByRole('button', { name: 'Save', exact: true }).click();
  await expectToast(page, 'Animal registered.');
  await expect(page).toHaveURL(/\/animals\/\d+$/);

  // The animal page shows its record QR (its Animal ID) with Print and Download.
  const qr = page.getByRole('img', { name: /QR code NC-/ });
  await expect(qr).toBeVisible();
  const code = (await qr.getAttribute('alt'))!.replace('QR code ', '');
  await expect(page.getByRole('button', { name: 'Download' })).toBeVisible();
  const [print] = await Promise.all([
    context.waitForEvent('page'),
    page.getByRole('button', { name: 'Print', exact: true }).first().click(),
  ]);
  await print.waitForLoadState();
  await expect(print.getByRole('img', { name: `QR code ${code}` })).toBeVisible();
  await print.close();

  // A QR link opened with a phone camera goes to the scan page with the animal.
  await page.goto(`/s/${code}`);
  await expect(page).toHaveURL(/\/scan\?q=/);
  await expect(page.getByText('Animal found')).toBeVisible();
  // The ear tag number finds it too.
  await page.goto('/s/E2E-TAG-2');
  await expect(page.getByText('Animal found')).toBeVisible();

  // An owner card: the owner is found, with a shortcut to register animals for that owner.
  await page.goto('/s/OWN-0001');
  await expect(page.getByText('Owner found')).toBeVisible();
  await page.getByRole('button', { name: 'Register an Animal for This Owner' }).click();
  await expect(dialog(page).getByText(/Owner scanned:/)).toBeVisible();
  await dialog(page).getByRole('button', { name: 'Cancel' }).click();
});

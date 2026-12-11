import { expect, test } from '@playwright/test';
import { dialog, expectToast, login } from './helpers';

/**
 * RFID-ready registry: chips received into stock, put on while registering an animal, found by
 * scanning (the reader types the number like a keyboard), removed when the animal dies, and reused.
 */
test('chips: receive, register with a chip, scan, remove for reuse and put on another animal', async ({
  page,
}) => {
  await login(page);

  // Logistics → RFID Chip Stock: receive two chips by scanning them one after another.
  await page.goto('/chips');
  await expect(page.getByRole('heading', { name: 'RFID Chip Stock' })).toBeVisible();
  await page.getByRole('button', { name: 'Receive Chips' }).click();
  await dialog(page).getByLabel('Chip numbers, one per line').fill('608000000555001\n608 000000555002');
  await expect(dialog(page).getByText('2 number(s)')).toBeVisible();
  await dialog(page).getByRole('button', { name: 'Add to Stock' }).click();
  await expectToast(page, '2 chip(s) added to stock.');
  await expect(page.getByRole('cell', { name: '608 000000555001' })).toBeVisible();

  // Scan Tag in the top bar: a chip in stock offers to register an animal with it.
  await page.getByRole('button', { name: 'Scan Tag' }).click();
  const scan = dialog(page);
  await scan.getByLabel('QR code, chip number, ear tag or ID').fill('608000000555001');
  await scan.getByLabel('QR code, chip number, ear tag or ID').press('Enter');
  await expect(scan.getByText('Chip in stock, not on an animal')).toBeVisible();
  await scan.getByRole('button', { name: 'Register an Animal With This Chip' }).click();

  // The Register Animal form opens with the chip filled in.
  const form = dialog(page);
  await expect(form.getByText('RFID Chip (Optional)')).toBeVisible();
  await expect(form.getByRole('textbox', { name: /^Chip Number/ })).toHaveValue('608000000555001');
  await expect(form.getByText('608 000000555001 · Philippines')).toBeVisible();
  const group = form.getByRole('combobox', { name: /^Population Group/ });
  const firstFree = await group.locator('option:not([disabled])').nth(1).getAttribute('value');
  await group.selectOption(firstFree!);
  await form.getByRole('button', { name: 'Save' }).click();
  await expectToast(page, 'Animal registered.');
  await expect(page).toHaveURL(/\/animals\/\d+$/);
  const animalUrl = page.url();
  await expect(page.getByText('608 000000555001').first()).toBeVisible();

  // Scanning the chip again opens the animal (owner and farm shown at once).
  await page.getByRole('button', { name: 'Scan Tag' }).click();
  await dialog(page).getByLabel('QR code, chip number, ear tag or ID').fill('608.000000555001');
  await dialog(page).getByLabel('QR code, chip number, ear tag or ID').press('Enter');
  await expect(dialog(page).getByText('Animal found')).toBeVisible();
  await expect(dialog(page).getByText(/Owner:/)).toBeVisible();
  await dialog(page).getByRole('button', { name: 'Open Animal' }).click();
  await expect(page).toHaveURL(animalUrl);

  // The animal dies: the chip is collected and returned for reuse.
  await page.getByRole('button', { name: 'Edit' }).click();
  await dialog(page).getByRole('combobox', { name: 'Status', exact: true }).selectOption('DECEASED');
  await dialog(page).getByRole('button', { name: 'Save' }).click();
  await expectToast(page, 'Animal record updated.');
  await expect(page.getByText(/Collect the chip, then tap Remove Chip/)).toBeVisible();
  await page.getByRole('button', { name: 'Remove Chip' }).click();
  // The reason and "returned for reuse" are chosen for a dead animal.
  await expect(dialog(page).getByRole('combobox', { name: /^Why Is It Removed/ })).toHaveValue('DIED');
  await expect(dialog(page).getByRole('combobox', { name: /^What Happens to the Chip/ })).toHaveValue(
    'REUSE',
  );
  await dialog(page).getByRole('button', { name: 'Remove Chip' }).click();
  await expectToast(page, 'Chip removed.');
  await expect(page.getByText('Chip history')).toBeVisible();
  await expect(page.getByText(/Animal died/)).toBeVisible();

  // Chip Stock shows it as returned and ready to reuse.
  await page.goto('/chips?q=608000000555001');
  await expect(page.getByRole('cell', { name: 'Returned (ready to reuse)' })).toBeVisible();

  // Put it on another animal from that animal's page.
  await page.goto('/animals');
  await page.getByRole('row').nth(1).click();
  await page.getByRole('button', { name: 'Put On Chip' }).click();
  await dialog(page)
    .getByRole('textbox', { name: /^Chip Number/ })
    .fill('608000000555001');
  await dialog(page)
    .getByRole('textbox', { name: /^Chip Number/ })
    .press('Enter'); // the reader's Enter does not save early
  await expect(dialog(page)).toBeVisible();
  await dialog(page).getByRole('button', { name: 'Save' }).click();
  await expectToast(page, /Chip put on NC-/);
  await expect(page.getByText('On this animal')).toBeVisible();
});

test('a wrong or unknown number is explained, not silently ignored', async ({ page }) => {
  await login(page);
  await page.getByRole('button', { name: 'Scan Tag' }).click();
  const box = dialog(page).getByLabel('QR code, chip number, ear tag or ID');
  await box.fill('60800012');
  await box.press('Enter');
  await expect(
    dialog(page).getByText('A chip number has 15 digits. Check the number and scan again.'),
  ).toBeVisible();
  await box.fill('608000000999111');
  await box.press('Enter');
  await expect(dialog(page).getByText('Not registered')).toBeVisible();
  await expect(dialog(page).getByRole('button', { name: 'Register This Chip' })).toBeVisible();
});

test('Scan & Serve on the Services page: two animals, two services, saved once', async ({ page }) => {
  await login(page);
  // The old Scan & Serve address opens the Services page with scanning on.
  await page.goto('/serve');
  await expect(page).toHaveURL(/\/services\?scan=1/);
  await expect(page.getByRole('heading', { name: 'Services', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: /Chipped Animals: Scan & Serve/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: /Animals Without a Chip: Record Service/ })).toBeVisible();
  const box = page.getByLabel('QR code, chip number, ear tag or ID');
  // An ear tag works the same as a chip (the reader types it and presses Enter).
  await box.fill('ET-2401');
  await box.press('Enter');
  await expect(page.getByText(/Last deworming:/).first()).toBeVisible();
  await box.fill('ET-2402');
  await box.press('Enter');
  await expect(page.getByRole('heading', { name: '1. Scan the Animals (2)' })).toBeVisible();
  // Scanning the same animal again does not add it twice.
  await box.fill('ET-2402');
  await box.press('Enter');
  await expectToast(page, 'Already on the list.');
  // Service 1: deworming. Service 2: a vaccine. One save for both animals.
  await page.getByRole('combobox', { name: 'Service' }).first().selectOption('DEWORMING');
  await page.getByRole('button', { name: 'Add Another Service' }).click();
  await page.getByRole('combobox', { name: 'Service' }).nth(1).selectOption('VACCINATION');
  await page.getByRole('combobox', { name: /^Vaccine Used/i }).selectOption({ index: 1 });
  await expect(page.getByText('2 animals × 2 services = 4 records')).toBeVisible();
  await page.getByRole('button', { name: 'Save 4 Records' }).click();
  await expectToast(page, '4 records saved: 2 animals × 2 services.');
  await expect(page.getByText('Scanned animals appear here.')).toBeVisible();
  // Back to the records: both services are listed.
  await page.getByRole('button', { name: 'Back to Service Records' }).click();
  await expect(page).toHaveURL(/\/services$/);
  await expect(page.getByRole('tab', { name: 'Service Records' })).toBeVisible();
});

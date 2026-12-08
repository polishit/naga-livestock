import { expect, test } from '@playwright/test';
import { dialog, expectToast, login } from './helpers';

/**
 * QR tags: the office prints blank tags, registers animals by scanning them (several in a row),
 * scans owner cards, and a QR link opened with a phone camera lands on the right record.
 */
test.skip(({ viewport }) => (viewport?.width ?? 1280) < 900, 'runs once, on the desktop project');

test('print blank tags, register animals by scanning them, and open QR links', async ({ page, context }) => {
  await login(page);
  await page.goto('/tags');
  await expect(page.getByRole('heading', { name: 'QR Tag Stock' })).toBeVisible();
  // The seeded sheet is listed; make a new sheet of 2 (the print page opens in a new tab).
  await page.getByRole('button', { name: 'Print New Tags' }).click();
  const d = dialog(page);
  await d.getByRole('spinbutton', { name: /How Many Tags/ }).fill('0');
  await d.getByRole('button', { name: 'Make and Print' }).click();
  await expect(d.getByText('At least 1 tag')).toBeVisible();
  await d.getByRole('spinbutton', { name: /How Many Tags/ }).fill('2');
  await d.getByRole('textbox', { name: /Sheet Name/ }).fill('E2E sheet');
  const [print] = await Promise.all([
    context.waitForEvent('page'),
    d.getByRole('button', { name: 'Make and Print' }).click(),
  ]);
  await expectToast(page, /Blank tags made/);
  await print.waitForLoadState();
  await expect(print.getByText('2 labels')).toBeVisible();
  await expect(print.getByRole('img', { name: /QR code QT-/ })).toHaveCount(2);
  const codes = (await print.locator('p.font-mono').allTextContents()).map((s) => s.trim());
  expect(codes).toHaveLength(2);
  await print.close();

  // Scan Tag: a blank tag offers to register an animal with it.
  await page.getByRole('button', { name: 'Scan Tag' }).click();
  const scan = dialog(page);
  await scan.getByLabel('QR code, chip number, ear tag or ID').fill(codes[0].toLowerCase());
  await scan.getByLabel('QR code, chip number, ear tag or ID').press('Enter');
  await expect(scan.getByText('Blank QR tag (not on an animal yet)')).toBeVisible();
  await scan.getByRole('button', { name: 'Register an Animal With This Tag' }).click();

  // The form opens with the tag; "Register Next Animal" keeps the herd for the next tag.
  const form = dialog(page);
  await expect(form.getByRole('textbox', { name: /^Ear Tag \/ QR Tag/ })).toHaveValue(codes[0]);
  const group = form.getByRole('combobox', { name: /^Population Group/ });
  const free = await group.locator('option:not([disabled])').nth(1).getAttribute('value');
  await group.selectOption(free!);
  await form.getByRole('button', { name: 'Register Next Animal' }).click();
  await expectToast(page, 'Animal registered.');
  await expect(form.getByText('1 animal registered.')).toBeVisible();
  await expect(form.getByRole('textbox', { name: /^Ear Tag \/ QR Tag/ })).toHaveValue('');
  await expect(group).toHaveValue(free!);
  // A tag already used is refused on the field.
  await form.getByRole('textbox', { name: /^Ear Tag \/ QR Tag/ }).fill(codes[0]);
  await form.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(form.getByText(/already/)).toBeVisible();
  await form.getByRole('textbox', { name: /^Ear Tag \/ QR Tag/ }).fill(codes[1]);
  await form.getByRole('button', { name: 'Save', exact: true }).click();
  await expectToast(page, 'Animal registered.');
  await expect(page).toHaveURL(/\/animals\/\d+$/);
  // The animal page shows its QR tag with Print and Download.
  await expect(page.getByRole('img', { name: `QR code ${codes[1]}` })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download' })).toBeVisible();

  // A QR link opened with a phone camera goes to the scan page with the animal.
  await page.goto(`/s/${codes[1]}`);
  await expect(page).toHaveURL(/\/scan\?q=/);
  await expect(page.getByText('Animal found')).toBeVisible();

  // An owner card: the owner is found, with a shortcut to register animals for that owner.
  await page.goto('/s/OWN-0001');
  await expect(page.getByText('Owner found')).toBeVisible();
  await page.getByRole('button', { name: 'Register an Animal for This Owner' }).click();
  await expect(dialog(page).getByText(/Owner scanned:/)).toBeVisible();
  await dialog(page).getByRole('button', { name: 'Cancel' }).click();

  // Both tags are now on animals in the stock list.
  await page.goto('/tags?status=USED');
  await expect(page.getByRole('cell', { name: codes[0] })).toBeVisible();
  await expect(page.getByRole('cell', { name: codes[1] })).toBeVisible();
});

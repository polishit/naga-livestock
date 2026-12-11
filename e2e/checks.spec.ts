import { expect, test } from '@playwright/test';
import { dialog, expectToast, login } from './helpers';

/**
 * Livestock Checks: a field audit by scanning every tag on a farm, checkpoint mode flagging a
 * missing animal, the scan log, and the animal's "last seen".
 */
test.skip(({ viewport }) => (viewport?.width ?? 1280) < 900, 'runs once, on the desktop project');

test('field audit: scan the tags on a farm and report the one not found', async ({ page }) => {
  test.setTimeout(90_000);
  await login(page);
  // A farm with three tagged goats.
  const post = async (url: string, data: object) => (await page.request.post(url, { data })).json();
  const o = await post('/api/owners', { fullName: 'Audit Test Owner', barangay: 'Pacol' });
  const farm = await post('/api/farms', {
    ownerId: o.id,
    name: 'Audit Test Farm',
    type: 'backyard',
    barangay: 'Pacol',
  });
  const g = await post('/api/population/groups', { farmId: farm.id, species: 'Goat', count: 3 });
  const onFarm: { id: number; code: string }[] = [];
  for (const sex of ['Female', 'Female', 'Male'])
    onFarm.push(await post('/api/animals', { groupId: g.id, sex }));
  expect(onFarm.every((x) => x.code)).toBe(true);
  const a1 = { farmId: farm.id as number };

  // Livestock Checks is gone from the menu; field audits start from the farm's page.
  await page.goto('/checks');
  await expect(page).toHaveURL(/\/scan-log$/);
  await page.goto(`/farms/${a1.farmId}?tab=animals`);
  await page.getByRole('button', { name: 'Start Field Audit' }).click();
  await expect(dialog(page).getByText(/Start a field audit at/)).toBeVisible();
  await dialog(page).getByRole('button', { name: 'Start' }).click();
  await expectToast(page, 'Field audit started. Scan every tag.');
  await expect(page).toHaveURL(/\/checks\/audits\/\d+$/);
  await expect(page.getByText(`0 of ${onFarm.length} found`)).toBeVisible();

  // Scan all but the last animal (typed like a reader would).
  const box = page.getByLabel('QR code, chip number, ear tag or ID');
  for (const x of onFarm.slice(0, -1)) {
    await box.fill(x.code);
    await box.press('Enter');
    await expect(page.getByText(`${x.code} found.`)).toBeVisible();
  }
  await box.fill(onFarm[0].code);
  await box.press('Enter');
  await expect(page.getByText(`${onFarm[0].code} was already scanned.`)).toBeVisible();
  await expect(page.getByText(`${onFarm.length - 1} of ${onFarm.length} found`)).toBeVisible();

  // Finish: the one not scanned is reported missing.
  const last = onFarm.at(-1)!;
  await page.getByRole('button', { name: 'Finish Audit' }).click();
  const d = dialog(page);
  await expect(d.getByText(/1 animal was not scanned/)).toBeVisible();
  await d.getByLabel(new RegExp(last.code)).check();
  await d.getByRole('button', { name: 'Finish Audit' }).click();
  await expectToast(page, /Audit finished\. Reported missing: MIS-/);
  await expect(page.getByText('Not found')).toBeVisible();

  // Checkpoint mode: scanning the missing animal shows a red warning and is logged with the place.
  await page.goto('/scan');
  await page.getByLabel(/Checkpoint \/ slaughterhouse mode/).check();
  await page.getByLabel('Place').fill('Naga City Abattoir');
  const sbox = page.getByLabel('QR code, chip number, ear tag or ID');
  await sbox.fill(last.code);
  await sbox.press('Enter');
  await expect(page.getByRole('alert').filter({ hasText: 'REPORTED MISSING' })).toBeVisible();
  await page.getByLabel(/Checkpoint \/ slaughterhouse mode/).uncheck();

  // The scan log shows it, and the animal's page shows when it was last seen.
  // The scan log is a tab of Individual Livestock.
  await page.goto('/animals');
  await page.getByRole('link', { name: 'Scan Log' }).click();
  await expect(page).toHaveURL(/\/scan-log$/);
  await page.getByLabel('Purpose').selectOption('CHECKPOINT');
  await expect(page.getByRole('cell', { name: 'Naga City Abattoir' }).first()).toBeVisible();
  await page.goto(`/animals/${onFarm[0].id}`);
  await expect(page.getByText('Last Seen and Scans')).toBeVisible();
  await expect(page.getByText('Field audit').first()).toBeVisible();

  // Animals not seen in a long time are on To Do, one row per farm, with a button to audit it.
  await page.goto('/todo');
  await page.getByRole('combobox', { name: 'Type' }).selectOption('Animals Not Seen');
  await expect(page.getByText(/not seen in over 180 days/).first()).toBeVisible();
  // The farm page lists its audits.
  await page.goto(`/farms/${a1.farmId}?tab=animals`);
  await expect(page.getByRole('cell', { name: /^AUD-/ }).first()).toBeVisible();
});

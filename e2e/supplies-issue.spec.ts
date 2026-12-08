import { expect, test } from '@playwright/test';
import { dialog, expectToast, login } from './helpers';

/**
 * Supplies: QR labels, scanning a label to issue stock, issuing to a team and taking back the
 * rest, and planning the resources of an activity.
 */
test.skip(({ viewport }) => (viewport?.width ?? 1280) < 900, 'runs once, on the desktop project');

test('scan a supply label, issue stock to a team, return the unused part, plan an activity', async ({
  page,
  context,
}) => {
  test.setTimeout(90_000);
  await login(page);
  const today = await page.evaluate(() => new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10));
  const post = async (url: string, data: object) => (await page.request.post(url, { data })).json();
  const item = await post('/api/supplies', {
    name: 'Vitamin B complex (issue test)',
    category: 'VITAMIN',
    unit: 'vial',
    perHead: 1,
    reorderLevel: 2,
  });
  expect(item.code).toMatch(/^SUP-/);
  await post(`/api/supplies/${item.id}/receive`, { quantity: 30, receivedAt: today });

  // Its QR label prints from the Inventory.
  await page.goto(`/supplies?item=${item.id}`);
  const d = dialog(page);
  await expect(d.getByText('30 vial', { exact: true })).toBeVisible();
  const [print] = await Promise.all([
    context.waitForEvent('page'),
    d.getByRole('button', { name: 'QR Label' }).click(),
  ]);
  await print.waitForLoadState();
  await expect(print.getByRole('img', { name: `QR code ${item.code}` })).toBeVisible();
  await print.close();

  // Scanning the label offers to receive or issue.
  await page.goto('/scan');
  const box = page.getByLabel('QR code, chip number, ear tag or ID');
  await box.fill(item.code);
  await box.press('Enter');
  await expect(page.getByText('Vitamin B complex (issue test)')).toBeVisible();
  await page.getByRole('button', { name: 'Issue', exact: true }).click();

  // Issue: required fields, then 10 vials to a team.
  const iss = dialog(page).filter({ hasText: 'Issue · Vitamin B complex' });
  await expect(iss).toBeVisible();
  await iss.getByRole('button', { name: 'Issue', exact: true }).click();
  await expect(iss.getByText('Choose who receives it')).toBeVisible();
  await iss.getByLabel(/^Issued To/).selectOption('TEAM');
  await iss.getByLabel(/^Team or Staff/).selectOption({ index: 1 });
  await iss.getByLabel(/^Quantity/).fill('100');
  await iss.getByRole('button', { name: 'Issue', exact: true }).click();
  await expect(iss.getByText(/Only 30 vial usable/)).toBeVisible();
  await iss.getByLabel(/^Quantity/).fill('10');
  await iss.getByRole('button', { name: 'Issue', exact: true }).click();
  await expectToast(page, 'Stock issued.');
  const det = dialog(page).filter({ hasText: 'Issued and Not Yet Returned' });
  await expect(det.getByText('20 vial', { exact: true })).toBeVisible();

  // 4 vials come back.
  await det.getByRole('button', { name: 'Return Unused' }).click();
  const ret = dialog(page).filter({ hasText: 'Return Unused · Vitamin' });
  await ret.getByLabel(/^Quantity/).fill('4');
  await ret.getByRole('button', { name: 'Return', exact: true }).click();
  await expectToast(page, 'Returned to the storeroom.');
  await expect(dialog(page).getByText('24 vial', { exact: true })).toBeVisible();

  // Plan the resources of an activity.
  const act = await post('/api/activities', {
    kind: 'OTHER',
    title: 'Vitamin drive',
    species: 'Carabao',
    barangay: 'Abella',
    date: today,
  });
  await page.goto(`/vaccination-schedule?view=activities&activity=${act.id}`);
  await page.getByRole('button', { name: 'Plan Resources' }).click();
  const plan = dialog(page);
  await plan.getByRole('checkbox').first().check();
  await plan.getByRole('button', { name: 'Add Supply' }).click();
  await plan.getByLabel('Supply').selectOption(String(item.id));
  await plan.getByLabel('Quantity').fill('12');
  await plan.getByPlaceholder(/cooler boxes/).fill('1 cooler box');
  await plan.getByRole('button', { name: 'Save' }).click();
  await expectToast(page, 'Resources saved.');
  await expect(page.getByRole('cell', { name: 'Vitamin B complex (issue test)' })).toBeVisible();
  await expect(page.getByText('1 cooler box')).toBeVisible();
  await expect(page.getByText(/1\s+assigned/)).toBeVisible();
});

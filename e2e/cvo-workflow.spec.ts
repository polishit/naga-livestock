import { expect, test } from '@playwright/test';
import { dialog, expectToast, login } from './helpers';

/** The City Veterinary Office's field workflow: field visits, deworming, one map and the monthly report. */
test.describe.configure({ mode: 'serial' });

test.beforeEach(async ({ page }) => {
  await login(page);
});

test('record a field visit with head count and deworming in one form', async ({ page }) => {
  await page.goto('/farms/13');
  await expect(page.getByText('Not visited yet')).toBeVisible();
  await page.getByRole('button', { name: 'Record Field Visit' }).first().click();
  const d = dialog(page);
  await d.getByLabel('Purpose').selectOption('DEWORMING');
  // Deworming is suggested for the goats and sheep on the farm.
  await expect(d.getByLabel(/Services given during the visit/i)).toBeChecked();
  await expect(d.getByLabel('Goat service')).toHaveValue('DEWORMING');
  await d.getByLabel('Goat product used').selectOption('Albendazole');
  await d.getByLabel('Sheep product used').selectOption('Albendazole');

  // Head count only: no age, sex or stage classification.
  await d.getByLabel('Update the head count (masterlist) from this visit').check();
  await expect(d.getByLabel('Classify', { exact: true })).toHaveCount(0);
  await d.getByLabel('Goat head count').fill('15');
  await d.getByRole('button', { name: 'Save visit' }).click();
  await expectToast(page, /Field visit VIS-\d+ recorded \(head count updated, 2 service records added\)/);

  // Visits and services are listed at the bottom of the farm overview.
  await expect(page.getByText('Field Visit · Deworming')).toBeVisible();
  await expect(page.getByText(/Deworming · Goat · 15 head/)).toBeVisible();
  await page.getByRole('tab', { name: /Livestock/i }).click();
  const goats = page.locator('.card').filter({ hasText: 'GRP-0029' });
  await expect(goats.getByText('15', { exact: true })).toBeVisible();
  await expect(goats.getByText('Doe', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Not visited yet')).toHaveCount(0);
});

test('disease monitoring: one map of the cases leads to the farms in the radius', async ({ page }) => {
  await page.goto('/gis-map');
  await expect(page.getByRole('heading', { name: 'Livestock Map' })).toBeVisible();
  // Livestock only: dot colour is the main livestock, barangays in three shades, counts on hover.
  const legend = page.getByRole('group', { name: 'Map legend' });
  await expect(legend).toContainText('Main livestock');
  await expect(legend).toContainText('Heads per barangay');
  await expect(legend).toContainText('Point at a farm to see its counts');
  await expect(legend).not.toContainText('Monitoring zone');
  await expect(page.getByRole('button', { name: 'Report Disease' })).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Barangay Summary' })).toBeVisible();
  await page.getByRole('tab', { name: /^Farms \(/ }).click();
  await expect(page.getByRole('button', { name: /Ground Zero Piggery/ })).toBeVisible();

  await page.goto('/disease-monitoring');
  // Disease is one page: Cases, Map & Zones, Laboratory.
  await expect(page.getByRole('heading', { name: 'Disease', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Map & Zones' })).toHaveAttribute('aria-current', 'page');
  await page.getByLabel('Disease', { exact: true }).selectOption('African Swine Fever (ASF)');
  await expect(page.getByRole('heading', { name: /^Disease Reports \(/i })).toBeVisible();
  await page.getByRole('button', { name: /African Swine Fever \(ASF\).*CASE-0001/i }).click();
  // The ground-zero farm (the case's own farm) is not in the list of farms to monitor.
  await expect(
    page.getByText(/farm\(s\) with Pig within 1\.00 km \(ground-zero farm not included\)/),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Close', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Farms in Radius' }).click();
  // Farms in the radius and the monitoring zone are one view: Farms & Zones.
  await expect(page).toHaveURL(/view=zones&case=1/);
  await expect(page.getByRole('tab', { name: /To Visit/ })).toBeVisible();
  // Old links land on the same place.
  await page.goto('/radius?case=1');
  await expect(page).toHaveURL(/\/disease-monitoring\?case=1&view=radius/);
  await expect(page.getByRole('tab', { name: 'Farms & Zones' })).toHaveAttribute('aria-selected', 'true');
});

test('the activity log lists services and farm visits together', async ({ page }) => {
  await page.goto('/services');
  await page.getByLabel('Activity', { exact: true }).selectOption('DEWORMING');
  // Plain headers: no click-to-sort on this page.
  await expect(page.getByRole('columnheader', { name: 'Date' }).getByRole('button')).toHaveCount(0);
  await expect(page.getByRole('cell', { name: 'Albendazole' }).first()).toBeVisible();
  // Field visits are part of the log, as "Farm Visit" (old links still work).
  await page.goto('/field-visits');
  await expect(page).toHaveURL(/\/services\?type=VISIT/);
  await expect(page.getByText('Farm Visit').first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'Pacol Goat Farm' }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Record Farm Visit' })).toBeVisible();
});

test('monthly report shows the month with graphs and prints the standard report', async ({
  page,
  context,
}) => {
  // The monthly report is a report type in All Reports.
  await page.goto('/reports?tab=summary&type=monthly-report');
  await expect(page.getByText('Updates automatically')).toBeVisible();
  await expect(page.getByText('Heads dewormed').first()).toBeVisible();
  const [win] = await Promise.all([
    context.waitForEvent('page'),
    page.getByRole('button', { name: 'Print Monthly Report' }).click(),
  ]);
  await win.evaluate(() => (window.print = () => {}));
  await expect(win.getByText('MONTHLY LIVESTOCK MONITORING REPORT')).toBeVisible();
  await expect(win.getByRole('heading', { name: 'III. Deworming' })).toBeVisible();
  await expect(win.getByRole('heading', { name: 'V. Field Visits' })).toBeVisible();
  await win.close();
});

test('dashboard boxes open their records; no shortcut buttons at the top', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Record Field Visit' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Report Incident' })).toHaveCount(0);
  await page.getByRole('link', { name: /^Confirmed Positive/ }).click();
  await expect(page).toHaveURL(/\/cases\?status=POSITIVE/);
  await page.goto('/');
  await page
    .getByRole('link', { name: /Livestock Owners/i })
    .first()
    .click();
  await expect(page).toHaveURL(/\/owners/);
});

test('Registration Management holds owners, farms, individual livestock, herd counts and transfers', async ({
  page,
}) => {
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Main' });
  // Every module of the menu is open; the module name folds it.
  for (const name of ['Livestock Owners', 'Farms', 'Individual Livestock', 'Herd Counts', 'Disease'])
    await expect(nav.getByRole('link', { name, exact: true })).toBeVisible();
  // Merged into other pages as tabs, or moved (To Do, the Dashboard, each farm's page).
  for (const name of [
    'Stray Livestock',
    'Transfers',
    'Laboratory',
    'Disease Monitoring',
    'Livestock Checks',
    'Analytics',
  ])
    await expect(nav.getByRole('link', { name, exact: true })).toHaveCount(0);
  // Transfers is a tab of Individual Livestock; the menu item stays selected there.
  await page.goto('/animals');
  await page.getByRole('link', { name: 'Transfers' }).click();
  await expect(page).toHaveURL(/\/ownership$/);
  await expect(nav.getByRole('link', { name: 'Individual Livestock', exact: true })).toHaveClass(
    /bg-nav-select/,
  );
});

test("the vaccination schedule is one calendar under the owners' pending requests", async ({ page }) => {
  await page.goto('/services?tab=upcoming');
  await page.goto('/vaccination-schedule');
  await expect(page.getByRole('heading', { name: 'Service Schedule' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Previous month' })).toBeVisible();
  await expect(page.getByText(/scheduled in/)).toBeVisible();
  await page.getByRole('button', { name: 'Next month' }).click();
  await expect(page.getByRole('button', { name: 'Today' })).toBeVisible();
});

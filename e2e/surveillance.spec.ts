import { expect, test } from '@playwright/test';
import { choose, clickMap, dialog, expectToast, login } from './helpers';

const SHOTS = process.env.SHOTS_DIR;
const shot = async (page: import('@playwright/test').Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
};

test.describe.configure({ mode: 'serial' });

test.beforeEach(async ({ page }) => {
  await login(page);
});

test('report a disease incident and move it through the surveillance stages', async ({ page }) => {
  await page.goto('/cases/new');
  await page.getByRole('button', { name: 'Submit report' }).click();
  await expect(page.getByText('Select an owner')).toBeVisible();

  await page.getByLabel('Owner').selectOption({ label: 'Luz Navarro · Pacol' });
  await page.getByLabel('Farm').selectOption({ label: 'FRM-0014 · Pacol Poultry House' });
  await expect(page.getByLabel('Barangay')).toHaveValue('Pacol');
  // Only the species this farm keeps are offered; animals affected starts at the farm's head count.
  const speciesOptions = page.getByLabel('Species affected').locator('option');
  await expect(speciesOptions).toHaveText(['Select...', 'Chicken — 158 head', 'Ducks — 26 head']);
  await page.getByLabel('Species affected').selectOption('Chicken');
  await expect(page.getByLabel('Animals affected')).toHaveValue('158');
  await expect(page.getByText('158 chicken on this farm')).toBeVisible();
  // Diseases come from the monitored list (ASF first), with "Other" for anything else.
  await page.getByLabel('Suspected disease').selectOption('Avian Influenza (Bird Flu)');
  await page.getByLabel('Animals affected').fill('15');
  await page.getByLabel('Deaths').fill('20');
  await page.getByRole('button', { name: 'Submit report' }).click();
  await expect(page.getByText('Deaths cannot exceed animals affected')).toBeVisible();
  await page.getByLabel('Deaths').fill('4');
  await page.getByLabel('Other signs / history of the sick animals').fill('Sudden deaths, swollen heads');
  await page.getByLabel('Assigned inspector').selectOption({ label: 'Dr. Mark Inspector' });
  await page.getByRole('button', { name: 'Submit report' }).click();
  await expectToast(page, 'Disease incident reported.');
  await expect(page.getByRole('heading', { name: 'CASE-0014 · Avian Influenza (Bird Flu)' })).toBeVisible();
  await page.getByRole('tab', { name: 'Details' }).click();
  await expect(page.getByText('(Farm Coordinates)')).toBeVisible();
  await page.getByRole('tab', { name: 'Steps' }).click();
  // The case is one checklist; the step to do now is marked.
  const step = (n: number, name: string) => page.getByRole('listitem', { name: `Step ${n}: ${name}` });
  await expect(step(2, 'Site visit')).toContainText(/Do this now/i);
  // Nobody types the status in.
  await expect(page.getByRole('button', { name: 'Update Status' })).toHaveCount(0);

  // 2. Site visit: dead animals found raise the case's deaths.
  await step(2, 'Site visit').getByRole('button', { name: 'Record site visit' }).click();
  await expect(dialog(page).getByRole('button', { name: 'Save' })).toBeDisabled();
  await dialog(page).getByLabel('Findings / summary').fill('Visited; 6 dead counted.');
  await dialog(page).getByLabel('Dead at the visit').fill('6');
  await dialog(page).getByRole('button', { name: 'Save' }).click();
  await expectToast(page, 'Site visit recorded. Case deaths updated: 4 → 6.');
  await expect(step(2, 'Site visit')).toContainText('Visited; 6 dead counted.');
  await expect(step(3, 'Samples & laboratory result')).toContainText(/Do this now/i);

  // 3. Samples: the status follows each sample (required-field validation first).
  const samples = step(3, 'Samples & laboratory result');
  await samples.getByRole('button', { name: 'Add sample' }).click();
  await dialog(page).getByRole('button', { name: 'Save' }).click();
  await expect(dialog(page).getByText('Required', { exact: true })).toBeVisible();
  await dialog(page).getByLabel('Sample ID number').fill('RADDL-CASE-0014');
  await dialog(page).getByRole('button', { name: 'Save' }).click();
  await expectToast(page, 'Sample added. The case is now: Sample Collected.');
  // The date sent and the result are entered on the Laboratory page; the case follows by itself.
  const casePath = new URL(page.url()).pathname;
  await samples.getByRole('link', { name: 'Enter Date Sent in Laboratory' }).click();
  await expect(page).toHaveURL(/\/laboratory/);
  await dialog(page).getByLabel('Date sent').fill(new Date().toLocaleDateString('en-CA'));
  await dialog(page).getByRole('button', { name: 'Save' }).click();
  await expectToast(page, 'Sample updated. The case is now: Sent to Laboratory.');
  await page.goto(`${casePath}?tab=steps`);
  await expect(samples).toContainText('RADDL-CASE-0014');
  await samples.getByRole('link', { name: 'Enter Result in Laboratory' }).click();
  await dialog(page).getByLabel('Result (required)').selectOption('POSITIVE');
  await dialog(page).getByRole('button', { name: /Save/ }).click();
  await expectToast(page, /Positive/);
  await page.goto(`${casePath}?tab=steps`);
  await expect(samples).toContainText('Done');

  // 5. Closing waits for the head count to be updated (Response Activities was removed).
  const close = step(5, 'Close the case');
  await expect(close).toContainText("not yet taken off the farm's head count");
  await expect(close.getByRole('button', { name: 'Close case' })).toBeDisabled();

  // Timeline: every event in date order, including the automatic status changes.
  await page.getByRole('tab', { name: 'Timeline' }).click();
  await expect(page.getByRole('heading', { name: 'Incident Timeline' })).toBeVisible();
  await expect(page.getByText('Incident Reported', { exact: true })).toBeVisible();
  await expect(
    page.getByText(/Status set from the laboratory samples: Sent to Laboratory → Positive/).first(),
  ).toBeVisible();
  await expect(page.getByText('Case reported', { exact: true })).toBeVisible();
});

test('add a location to a case awaiting geotagging', async ({ page }) => {
  // The dashboard points to the report without a map location.
  await page.goto('/');
  await expect(page.getByText('1 disease report(s) without a map location')).toBeVisible();
  await page.goto('/cases');
  await page.getByRole('cell', { name: 'CASE-0009' }).click();
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Add location' }).click();
  const d = dialog(page);
  await clickMap(page, d, 0.5, 0.5);
  await d.getByRole('button', { name: 'Save location' }).click();
  await expectToast(page, 'CASE-0009 location saved.');
  await page.goto('/');
  await expect(page.getByText(/without a map location/)).toHaveCount(0);
});

test('radius analysis matches the outbreak figures', async ({ page }) => {
  await page.goto('/radius?case=1');
  await expect(page.getByText('Ground-zero farm + 5 nearby')).toBeVisible();
  await expect(page.getByText(/988 head/)).toBeVisible();
  // Monitoring: no nearby farm has been visited since the report yet.
  await expect(
    page.locator('button').filter({ hasText: 'Not yet visited' }).getByText('5', { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('cell', { name: /^210 m/i })).toBeVisible();
  await expect(page.getByRole('cell', { name: /^910 m/i })).toBeVisible();
  await page.getByLabel('Radius', { exact: true }).selectOption('500');
  await expect(page.getByRole('heading', { name: /Farms within 500 m/i })).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'CSV' }).click();
  expect((await download).suggestedFilename()).toBe('outbreak-area-report-case-0001.csv');
});

test('record deworming and a group vaccination; see them in records and coverage', async ({ page }) => {
  // The old Vaccinations link opens Deworming & Veterinary Services.
  await page.goto('/vaccinations');
  await expect(page).toHaveURL(/\/services/);
  // The Activity Log (formerly Service Records) is the page's first tab.
  await expect(page.getByRole('tab', { name: 'Activity Log' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: 'Record Service' }).click();
  let d = dialog(page);
  // Deworming is the default service and needs no product.
  await expect(d.getByLabel('Service', { exact: true })).toHaveValue('DEWORMING');
  await d.getByLabel('Farm', { exact: true }).selectOption({ label: 'FRM-0013 · Pacol Goat Farm (Pacol)' });
  await d.getByLabel('Species / group').selectOption('29');
  await d.getByLabel('No. of heads dewormed').fill('15');
  await d.getByRole('button', { name: 'Save' }).click();
  await expectToast(page, 'Deworming recorded.');
  await expect(page.getByRole('cell', { name: 'Deworming' }).first()).toBeVisible();

  await page.getByRole('button', { name: 'Record Service' }).click();
  d = dialog(page);
  await d.getByLabel('Service', { exact: true }).selectOption('VACCINATION');
  await d.getByLabel('Farm', { exact: true }).selectOption({ label: 'FRM-0013 · Pacol Goat Farm (Pacol)' });
  await d.getByLabel('Species / group').selectOption('29');
  await d.getByLabel('No. of heads vaccinated').fill('99');
  await d.getByRole('button', { name: 'Save' }).click();
  await expect(d.getByText('Enter the vaccine used')).toBeVisible();
  // Not in the list: "Other (type it)" opens a text box.
  await d.getByLabel('Vaccine used').selectOption({ label: 'Other (type it)' });
  await d.getByLabel('Other (type it)').fill('PPR Vaccine');
  await d.getByRole('button', { name: 'Save' }).click();
  await expect(d.getByText('Group GRP-0029 only has 15 head')).toBeVisible();
  await d.getByLabel('No. of heads vaccinated').fill('12');
  await d.getByRole('button', { name: 'Save' }).click();
  await expectToast(page, 'Vaccination recorded.');
  await expect(page.getByRole('cell', { name: 'PPR Vaccine' }).first()).toBeVisible();
  await page.getByRole('tab', { name: 'Vaccination Coverage' }).click();
  await expect(page.getByText('≈ 12 of 87 head')).toBeVisible();
});

test('disease reports have one list with a Status filter, and the investigation work list', async ({
  page,
}) => {
  // The old Case Tracking page and the removed board view open the one Disease Reports list.
  await page.goto('/case-tracking');
  await expect(page).toHaveURL(/\/cases$/);
  await expect(page.getByRole('button', { name: 'Board' })).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Quick views' })).toHaveCount(0);
  await page.getByLabel('Status').selectOption('all');
  await expect(page.getByRole('cell', { name: 'CASE-0001' })).toBeVisible();

  await page.goto('/investigation');
  await expect(page.getByText(/Lab samples awaiting results/i)).toBeVisible();
  await expect(page.getByText(/Field visits due/i)).toBeVisible();
  await shot(page, 'investigation-worklist');
  // A visit row opens the case at its Site visit step.
  const visits = page.locator('.card').filter({ hasText: 'Field visits due' });
  await expect(visits.getByRole('row').nth(1)).toBeVisible();
  await visits.getByRole('row').nth(1).click();
  await expect(page).toHaveURL(/\/cases\/\d+\?tab=investigation/);
  await expect(page.getByRole('tab', { name: 'Steps' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('listitem', { name: 'Step 2: Site visit' })).toBeInViewport();

  // Response Activities was removed: the old address opens the disease reports.
  await page.goto('/response');
  await expect(page).toHaveURL(/\/cases$/);
});

test('back button returns from a farm to the farm list', async ({ page }) => {
  await page.goto('/farms');
  await page
    .getByRole('cell', { name: /Pacol Poultry House/i })
    .first()
    .click();
  await expect(page).toHaveURL(/\/farms\/\d+$/);
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page).toHaveURL(/\/farms$/);
  // Opened directly (no history): Back goes to the list page.
  await page.goto('/cases/1');
  await page.evaluate(() => history.replaceState({ ...history.state, idx: 0 }, ''));
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page).toHaveURL(/\/cases$/);
});

test('report a linked incident from radius analysis, then close and reopen the case', async ({ page }) => {
  await page.goto('/radius?case=1');
  await expect(page.getByText('Ground-zero farm + 5 nearby')).toBeVisible();
  // Monitor a nearby farm: record the visit; sick animals found → report it as a linked incident.
  await page.getByRole('button', { name: 'Record visit' }).first().click();
  const v = dialog(page);
  await expect(v.getByLabel('Purpose')).toHaveValue('MONITORING');
  await expect(v.getByLabel('Related disease case')).toHaveValue('1');
  await v.getByLabel('Findings').selectOption('SICK_ANIMALS');
  await v.getByRole('button', { name: 'Save visit' }).click();
  await expectToast(page, /Field visit VIS-\d+ recorded/);
  await expect(page.getByRole('cell', { name: /Sick animals found/i })).toBeVisible();
  await page.getByRole('button', { name: 'Report', exact: true }).first().click();
  await expect(page).toHaveURL(/\/cases\/new\?farm=\d+&from=1/);
  await expect(page.getByText('This incident will be linked to')).toBeVisible();
  await expect(page.getByLabel('Suspected disease')).toHaveValue('African Swine Fever (ASF)');
  await expect(page.getByLabel('Farm')).not.toHaveValue('');
  await page.getByLabel('Animals affected').fill('3');
  await page.getByRole('button', { name: 'Submit report' }).click();
  await expectToast(page, 'Disease incident reported.');
  await page.getByRole('tab', { name: 'Details' }).click();
  await expect(page.getByText('Reported as a linked incident of')).toBeVisible();
  await page.getByRole('link', { name: 'CASE-0001' }).click();
  await page.getByRole('tab', { name: 'Details' }).click();
  await expect(page.getByText('Linked incidents')).toBeVisible();
  await expect(page.getByRole('link', { name: /^CASE-001[45]$/i })).toBeVisible();

  // CASE-0001 is Positive with every step done, so it can be closed.
  await page.getByRole('tab', { name: 'Steps' }).click();
  await page.getByRole('button', { name: 'Close case' }).first().click();
  await dialog(page).getByRole('button', { name: 'Close case' }).click();
  await expect(dialog(page).getByText('Select the outcome')).toBeVisible();
  await expect(dialog(page).getByText('Write the closing remarks / outcome')).toBeVisible();
  // Only the reasons that fit a positive result are offered.
  await expect(
    dialog(page).getByLabel('Outcome').locator('option', { hasText: 'Disease not confirmed' }),
  ).toHaveCount(0);
  await dialog(page).getByLabel('Outcome').selectOption('CONTAINED');
  await dialog(page).getByLabel('Closing remarks').fill('Quarantine lifted; no new deaths for 30 days.');
  await dialog(page).getByRole('button', { name: 'Close case' }).click();
  await expectToast(page, 'CASE-0001 closed.');
  await expect(page.getByText('This case is read-only.')).toBeVisible();
  await expect(page.getByText('Contained — no further spread').first()).toBeVisible();
  // Records stay visible but locked.
  await expect(page.getByRole('listitem', { name: 'Step 6: Close the case' })).toContainText('Contained');
  await expect(page.getByRole('button', { name: /Add another sample|Add sample/i })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Record follow-up visit' })).toHaveCount(0);

  // It leaves the open list and appears under Closed.
  await page.goto('/cases');
  await expect(page.getByText('CASE-0001', { exact: true })).toHaveCount(0);
  await page.getByLabel('Case state').selectOption('closed');
  await expect(page.getByRole('cell', { name: 'CASE-0001', exact: true })).toBeVisible();
  await page.goto('/cases?view=board');
  await page.getByLabel('Case state').selectOption('closed');
  await expect(page.getByRole('button', { name: /CASE-0001.*Positive/i })).toBeVisible();

  // Admin reopens it.
  await page.goto('/cases/1');
  await page.getByRole('button', { name: 'Reopen case' }).click();
  await expectToast(page, 'Case reopened.');
  await expect(page.getByRole('button', { name: 'Close case' }).first()).toBeVisible();
});

test('a negative result sets the status by itself; a never-tested case closes as not confirmed; more deaths prompt a head count update', async ({
  page,
}) => {
  // CASE-0003 is at the laboratory.
  await page.goto('/cases/3?tab=laboratory');
  const samples = page.getByRole('listitem', { name: 'Step 3: Samples & laboratory result' });
  await samples.getByRole('button', { name: 'Enter result' }).click();
  await dialog(page).getByLabel('Result', { exact: true }).selectOption('NEGATIVE');
  await dialog(page).getByRole('button', { name: 'Save' }).click();
  await expect(dialog(page).getByText('Enter the date the result was released')).toBeVisible();
  await dialog(page).getByLabel('Result date').fill('2026-09-15');
  await dialog(page).getByRole('button', { name: 'Save' }).click();
  await expectToast(page, 'Sample updated. The case is now: Negative.');
  await expect(page.getByText('Negative').first()).toBeVisible();

  // CASE-0006 was never tested: it can be closed, but only as not confirmed / recovered / other.
  await page.goto('/cases/6');
  const close = page.getByRole('listitem', { name: 'Step 6: Close the case' });
  await expect(close).toContainText('you can close the case now');
  await close.getByRole('button', { name: 'Close case' }).click();
  const options = dialog(page).getByLabel('Outcome').locator('option');
  await expect(options).toHaveText([
    'Select...',
    'Disease not confirmed',
    'Resolved — animals recovered',
    'Other',
  ]);
  await dialog(page).getByLabel('Outcome').selectOption('NOT_CONFIRMED');
  await dialog(page)
    .getByLabel('Closing remarks')
    .fill('Animals recovered after two days; owner declined sampling.');
  await dialog(page).getByRole('button', { name: 'Close case' }).click();
  await expectToast(page, 'CASE-0006 closed.');
  await page.getByRole('button', { name: 'Reopen case' }).click();
  await expectToast(page, 'Case reopened.');

  // CASE-0008: two more deaths → step 5 → pre-filled head count update.
  await page.goto('/cases/8');
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: /Edit case details/i }).click();
  await dialog(page).getByLabel('Deaths').fill('3');
  await dialog(page).getByRole('button', { name: 'Save changes' }).click();
  await expectToast(page, 'CASE-0008 updated.');
  const head = page.getByRole('listitem', { name: 'Step 5: Update the head count' });
  await expect(head).toContainText(/animal\(s\) died or were culled/);
  await head.getByRole('button', { name: 'Update head count' }).click();
  await expect(dialog(page).getByText('Suggested counts take 2 head of pig off for CASE-0008')).toBeVisible();
  await dialog(page).getByRole('button', { name: 'Save head count' }).click();
  await expect(head).toContainText('already reflects');
  await page.getByRole('tab', { name: 'Timeline' }).click();
  await expect(page.getByText(/deaths: 1 → 3/).first()).toBeVisible();
});

test('admin removes a service record, edits a species, and confirms a possible duplicate owner', async ({
  page,
}) => {
  await page.goto('/services?tab=records');
  await page.getByRole('button', { name: 'Void', exact: true }).first().click();
  await dialog(page).getByRole('button', { name: 'Void record' }).click();
  await expect(dialog(page).getByText('Write why this record is being voided')).toBeVisible();
  await dialog(page).getByLabel('Reason').fill('Entered twice');
  await dialog(page).getByRole('button', { name: 'Void record' }).click();
  await expectToast(page, /record SRV-\d+ voided/);

  await page.goto('/farms/1?tab=livestock');
  await page
    .locator('.card')
    .filter({ hasText: 'GRP-0001' })
    .getByRole('button', { name: 'Edit details' })
    .click();
  await choose(dialog(page).getByLabel('Breed'), 'Duroc');
  await dialog(page).getByRole('button', { name: 'Save changes' }).click();
  await expectToast(page, 'Group updated.');
  await expect(page.getByText('Duroc')).toBeVisible();

  await page.goto('/owners');
  await page.getByRole('button', { name: 'Add Owner', exact: true }).click();
  await dialog(page).getByLabel('Full name').fill('Juan Dela Cruz');
  await dialog(page).getByLabel('Barangay').selectOption('Cararayan');
  await dialog(page).getByRole('button', { name: 'Next' }).click();
  await expect(dialog(page).getByText(/Possible duplicate: OWN-0001/)).toBeVisible();
  await dialog(page).getByLabel('This is a different person — save anyway').check();
  await dialog(page).getByRole('button', { name: 'Next' }).click();
  // Add Owner continues to the farm step; Cancel there keeps the owner and closes the guide.
  await expect(dialog(page).getByText('Step 2 of 3: Farm')).toBeVisible();
  await dialog(page).getByRole('button', { name: 'Cancel' }).click();
  await expectToast(page, 'Owner saved. Add the farm later from the owner page.');
});

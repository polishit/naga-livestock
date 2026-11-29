import { expect, test, type Locator } from '@playwright/test';
import { dialog, expectToast, login } from './helpers';

test.beforeEach(async ({ page }) => {
  await login(page);
});

/** Choose the option whose text contains `text` (the option labels carry codes that vary). */
async function pickOption(select: Locator, text: string) {
  const value = await select.locator('option', { hasText: text }).first().getAttribute('value');
  await select.selectOption(value!);
}

test('send a batch of samples, print the DA forms, enter results and open a case from a positive', async ({
  page,
  context,
}) => {
  await page.goto('/lab-submissions');
  await expect(page).toHaveURL(/\/laboratory\?tab=batches/);
  await page.getByRole('button', { name: 'New Batch Submission' }).click();
  await expect(page).toHaveURL(/\/lab-submissions\/new/);
  // The office's usual test and laboratory are filled in.
  await expect(page.getByLabel('Examination requested (required)')).toHaveValue(/African Swine Fever/);
  await expect(page.getByLabel('Laboratory (required)')).toHaveValue(/RADDL/);

  const s1 = page.getByRole('listitem', { name: 'Sample 1' });
  await pickOption(s1.getByLabel('Farm (owner) (required)'), 'San Felipe Piggery');
  await expect(s1.getByLabel('Species (required)')).toHaveValue('Pig');
  await s1.getByLabel('Age').fill('4 m');
  await s1.getByLabel('Sex').selectOption('M');
  await expect(s1.getByLabel('Specimen (required)')).toHaveValue('Blood');

  // A dead pig gives organs instead of blood.
  await page.getByRole('button', { name: 'Add sample' }).first().click();
  const s2 = page.getByRole('listitem', { name: 'Sample 2' });
  await expect(s2.getByLabel('Species (required)')).toHaveValue('Pig');
  await s2.getByLabel('Live / dead').selectOption('DEAD');
  await expect(s2.getByLabel('Specimen (required)')).toHaveValue('Tissue / Organs');
  await expect(s2.getByLabel('Organs taken (required)')).toHaveValue(/Spleen/);
  await s2.getByLabel('Hours since death').fill('6');

  await page.getByRole('button', { name: 'Save submission' }).click();
  await expectToast(page, /Lab submission saved/);
  await expect(page).toHaveURL(/\/lab-submissions\/\d+$/);
  await expect(page.getByRole('heading', { name: /SUB-\d+ · PCR/i })).toBeVisible();
  await expect(page.getByText('2 pending')).toBeVisible();

  // Both DA forms print with the samples listed.
  for (const name of ['Analysis Request Form', 'Sample Collection Form']) {
    const [win] = await Promise.all([
      context.waitForEvent('page'),
      page.getByRole('button', { name }).click(),
    ]);
    await win.evaluate(() => (window.print = () => {}));
    await expect(win.getByText(name.toUpperCase()).first()).toBeVisible();
    await expect(win.getByText(/Teresa Garcia/).first()).toBeVisible();
    await win.close();
  }

  // Result: the first sample is positive, the second negative.
  await page.getByRole('button', { name: 'Enter results' }).first().click();
  const selects = page.locator('select[aria-label^="Result for"]:visible');
  await selects.nth(0).selectOption('POSITIVE');
  await selects.nth(1).selectOption('NEGATIVE');
  await page.getByRole('button', { name: /Save 2 results/i }).click();
  await expectToast(page, /2 result\(s\) saved\. 1 positive/);

  // A positive sample opens a disease case with the farm, disease and sample filled in.
  await page.getByRole('button', { name: 'Open case' }).click();
  await expect(page).toHaveURL(/\/cases\/new\?fromSample=\d+/);
  await expect(page.getByText(/Opened from sample/)).toBeVisible();
  await page
    .getByRole('button', { name: /Submit|Report incident|Save/i })
    .last()
    .click();
  await expectToast(page, 'Disease incident reported.');
  await expect(page).toHaveURL(/\/cases\/\d+$/);
  await expect(page.getByText('Active').first()).toBeVisible();
  await expect(page.getByText(/Positive/).first()).toBeVisible();
});

test('no Search tab: population monitoring has its own search', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Search', exact: true })).toHaveCount(0);
  // An old link to the search page opens Population Monitoring.
  await page.goto('/search');
  await expect(page).toHaveURL(/\/population$/);
  await expect(page.getByRole('heading', { name: 'Population Monitoring' })).toBeVisible();
  // Typing in the search lists the matching farms ("By Farm").
  await page.getByLabel('Search population').fill('Piggery');
  await expect(page.getByRole('tab', { name: 'By Farm' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('cell', { name: 'Ground Zero Piggery' }).first()).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Hillside Ranch' })).toHaveCount(0);
  // It works with the barangay filter.
  await page.getByLabel('Barangay').selectOption('Cararayan');
  await expect(page.getByRole('cell', { name: 'Ground Zero Piggery' }).first()).toBeVisible();
  await expect(page.getByRole('cell', { name: 'San Felipe Piggery' })).toHaveCount(0);
  await page.getByRole('cell', { name: 'Ground Zero Piggery' }).first().click();
  await expect(page).toHaveURL(/\/farms\/\d+/);
});

test('pregnancy diagnosis is offered for cattle and counted with its result', async ({ page }) => {
  // The Activity Log (formerly Service Records) opens first.
  await page.goto('/services');
  await page.getByRole('button', { name: 'Record Service' }).click();
  const d = dialog(page);
  await pickOption(d.getByLabel('Farm', { exact: true }), 'Carolina Cattle Range');
  await pickOption(d.getByLabel('Species / group'), 'Cattle');
  await d.getByLabel('Service', { exact: true }).selectOption('PREGNANCY_DIAGNOSIS');
  await d.getByLabel('No. of heads examined (required)').fill('3');
  await d.getByRole('button', { name: 'Save' }).click();
  await expect(d.getByText(/result/i).first()).toBeVisible();
  await d.getByLabel('Result (required)').selectOption('PREGNANT');
  await d.getByRole('button', { name: 'Save' }).click();
  await expectToast(page, 'Pregnancy Diagnosis recorded.');
  await expect(page.getByRole('cell', { name: 'Pregnancy Diagnosis' }).first()).toBeVisible();
  await expect(page.getByRole('cell', { name: /Pregnant/i }).first()).toBeVisible();
});

test('population by farm is filtered by farm type and printed', async ({ page, context }) => {
  await page.goto('/population?tab=farms');
  await page.getByRole('button', { name: 'Filters' }).click();
  await page.getByLabel('Farm type').selectOption('commercial');
  await expect(page.getByRole('cell', { name: 'CM' }).first()).toBeVisible();
  await expect(page.getByRole('cell', { name: 'BY', exact: true })).toHaveCount(0);
  const [win] = await Promise.all([
    context.waitForEvent('page'),
    page.getByRole('button', { name: 'Print' }).click(),
  ]);
  await win.evaluate(() => (window.print = () => {}));
  await expect(win.getByText(/Commercial/).first()).toBeVisible();
  await win.close();
});

test('an animal shows its activity log and ownership certificate', async ({ page }) => {
  await page.goto('/animals/1');
  await expect(page.getByRole('tab', { name: 'Activity log' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: 'Edit' }).click();
  const d = dialog(page);
  await d.getByLabel('Purpose').selectOption('DRAFT');
  await d.getByLabel(/Ownership certificate no\./i).fill('COLC-E2E-1');
  await d.getByRole('button', { name: 'Save' }).click();
  await expectToast(page, /updated/);
  await expect(page.getByText('COLC-E2E-1').first()).toBeVisible();
  await expect(page.getByText(/Record updated: .*purpose/i).first()).toBeVisible();
});

// Drive the same pointer path as a reader. Setting a form value can pass while
// the popup is clipped or its visible options cannot receive clicks.
export async function chooseReaderOption(page, label, option) {
  const trigger = page.locator('#dialog').getByRole('combobox', {name: label, exact: true});
  await trigger.click();
  await page.getByRole('option', {name: option, exact: true}).click();
  await trigger.getByText(option, {exact: true}).waitFor();
}

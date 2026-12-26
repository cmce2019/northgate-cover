import {expect, test} from '@playwright/test';

/*
 * The page uses `system-ui`, the font of the system. The tests compare it with pictures that were measured with the font of a Mac, and on
 * Linux `fonts.conf` puts Roboto in its place, which has nearly the same widths. With another font many of them fail, and none says why.
 */
test('E05_AC2 on Linux the font of the system is Roboto', async ({page}) => {
  test.skip(process.platform !== 'linux', 'Only Linux needs another font');
  await page.setContent('<p style="font-family: system-ui">Annual premium</p>');
  const browser = await page.context().newCDPSession(page);
  await browser.send('DOM.enable');
  await browser.send('CSS.enable');
  const {root} = await browser.send('DOM.getDocument');
  const {nodeId} = await browser.send('DOM.querySelector', {nodeId: root.nodeId, selector: 'p'});
  const {fonts} = await browser.send('CSS.getPlatformFontsForNode', {nodeId});
  expect(fonts.map(({familyName}) => familyName), 'Install fonts-roboto').toEqual(['Roboto']);
});

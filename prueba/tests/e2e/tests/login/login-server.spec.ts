import {expect, test} from '@playwright/test';
import {LoginPage, passwordsOf} from './login';

// The copy that every test shares: nothing here stops a container.
const url = process.env['BASE_URL']!;

// The trace of a failed test would have the password that it wrote.
test.use({trace: 'off'});

test('E18_AC3 a wrong password gives no code, and the correct one in the same page does', async () => {
  const password = (await passwordsOf(url))['agent-b'];
  const page = new LoginPage(url);
  await page.open();
  // Once: two failures in one second block the agent for a minute, also for the other tests.
  const refused = await page.submit('agent-b', 'not-the-password');
  expect(refused).toEqual({status: 200, location: undefined, hasForm: true});
  await page.submitForCode('agent-b', password);
});


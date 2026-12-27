import {expect, type Page, type Request, type Route} from '@playwright/test';
import {header, SESSION_ENDED_TEXT} from '../interface/pages';
import {seen} from '../interface/theme';
import {CANCEL_API, CANCEL_PREVIEW_API, CancelForm} from '../policies/cancellations';
import {ENDORSE_API, ENDORSE_PREVIEW_API, ENDORSED, withETag} from '../policies/endorsements';
import {POLICY, POLICY_ID} from '../policies/policies';
import {day, json, problem, QuoteForm} from '../quotes/quotes';
import {PENDING, ReviewForm} from '../quotes/review';
import {passwordsOf, takeTurn, test, testWithOwnSession, typeLogin, userName} from './login';
import {isApi, place, refusedRenewal, requestWith, setClock, TokenAnswers, visitsOf, type Visits} from './tokens';

/*
 * The end of a session while an agent works (E19_AC5). Here the login server is only told to refuse, so the session of the other tests goes
 * on. A session that really ended is in session.spec.ts.
 */
const url = process.env['BASE_URL']!;
const UNAVAILABLE = 'The service is not available. Try again in a moment.';
const FORBIDDEN = 'Your account cannot use Northgate Cover. Ask for access or log in as another agent.';

const HEADER_WITHOUT_AGENT = 'Northgate Cover Policies Quotes';

const main = (page: Page) => page.getByRole('main');
/** Of the pages that could not load their data. Not the link of a login that failed. */
const tryAgain = (page: Page) => main(page).getByRole('button', {name: 'Try again', exact: true});
const logInAgain = (page: Page) => main(page).getByRole('button', {name: 'Log in again', exact: true});

/** How the session ends: `end` is called when the page is open and the agent has typed. */
type End = {name: string; end: (work: Work, api: string) => Promise<void>; reachesTheApi: number};
const ENDS: End[] = [
  {
    name: 'the renewal is refused', reachesTheApi: 0,
    end: async ({page, start, answers}) => {
      answers.answerRenewals(refusedRenewal);
      await setClock(page, start, 290);
    },
  },
  {
    name: 'the API answers 401', reachesTheApi: 1,
    end: ({page}, api) => page.route(api, (route) => route.fulfill(problem(401, 'UNAUTHENTICATED'))),
  },
];

/** A page with a clock that stands still, and everything that it sends to the API from the moment when the test asks for it. */
class Work {
  readonly sent: Request[] = [];
  /** The paths of the requests to the login server. */
  readonly toTheLogin: string[] = [];
  readonly visits: Visits;

  private constructor(readonly page: Page, readonly start: Date, readonly answers: TokenAnswers) {
    this.visits = visitsOf(page);
    page.on('request', (request) => {
      const {pathname} = new URL(request.url());
      if (isApi(request)) {
        this.sent.push(request);
      } else if (pathname.startsWith('/auth/')) {
        this.toTheLogin.push(pathname);
      }
    });
  }

  static async on(page: Page): Promise<Work> {
    const start = new Date();
    await setClock(page, start);
    return new Work(page, start, await TokenAnswers.of(page));
  }

  /** Nothing counts from before. */
  startAgain(): void {
    this.sent.length = 0;
    this.toTheLogin.length = 0;
    Object.assign(this.visits, {asked: 0, loginPages: 0, documents: 0});
  }

  /** The message with its button, nobody in the header, and the page stays: no other document, no visit to the login server and no other try. */
  async expectEnded(reachesTheApi: number): Promise<void> {
    await expect(main(this.page).getByText(SESSION_ENDED_TEXT)).toHaveCount(1);
    await expect(main(this.page).getByText(SESSION_ENDED_TEXT)).toBeVisible();
    await expect(logInAgain(this.page)).toBeEnabled();
    expect(await seen(header(this.page))).toBe(HEADER_WITHOUT_AGENT);
    expect({requests: this.sent.length, ...this.visits}).toEqual({requests: reachesTheApi, asked: 0, loginPages: 0, documents: 0});
  }
}

for (const {name, end, reachesTheApi} of ENDS) {
  test(`E19_AC5 when ${name} a new quote keeps what was typed, and Log in again leads to the same page`, async ({page}) => {
    const work = await Work.on(page);
    const form = new QuoteForm(page);
    await form.open();
    await form.fill('Kept Shop', 'Retail shop', '300000.00', day(1));
    await end(work, '**/api/v1/quotes');
    work.startAgain();
    await form.create.click();

    await work.expectEnded(reachesTheApi);
    await expect(form.name).toHaveValue('Kept Shop');
    await expect(form.type.locator('option:checked')).toHaveText('Retail shop');
    await expect(form.value).toHaveValue('300,000.00');
    await expect(form.startDate).toHaveValue(day(1));

    await page.unroute('**/api/v1/quotes');
    work.answers.answerRenewals(undefined);
    await takeTurn();
    await logInAgain(page).click();
    // The page is loaded again, so the fields are empty (out of scope).
    await expect(form.name).toHaveValue('');
    await expect(form.create).toBeEnabled();
    await expect(page.getByText(SESSION_ENDED_TEXT)).toHaveCount(0);
    expect(place(page)).toBe('/quotes/new');
    expect(work.visits.asked, 'visits to the login server').toBe(1);
  });

  test(`E19_AC5 when ${name} a list says it, and Log in again keeps the filters`, async ({page}) => {
    const work = await Work.on(page);
    await page.goto('/quotes?status=EXPIRED');
    await expect(page.getByRole('heading', {name: 'Quotes', exact: true})).toBeVisible();
    await header(page).getByRole('link', {name: 'Policies', exact: true}).click();
    await expect(page.getByRole('heading', {name: 'Policies', exact: true})).toBeVisible();
    const isList = (address: URL) => address.pathname === '/api/v1/quotes';
    await end(work, '**/api/v1/quotes?*');
    work.startAgain();
    // In the page, without loading it again.
    await page.goBack();

    await expect(main(page).getByText(SESSION_ENDED_TEXT)).toBeVisible();
    await expect(tryAgain(page), 'it could only repeat the message').toHaveCount(0);
    expect(await seen(header(page))).toBe(HEADER_WITHOUT_AGENT);
    expect(work.visits).toEqual({asked: 0, loginPages: 0, documents: 0});
    expect(work.sent.filter((request) => isList(new URL(request.url()))).length).toBeLessThanOrEqual(reachesTheApi);
    await page.unroute('**/api/v1/quotes?*');
    work.answers.answerRenewals(undefined);
    await takeTurn();
    await logInAgain(page).click();
    await expect.poll(() => work.visits.asked).toBe(1);
    await expect(page.getByRole('heading', {name: 'Quotes', exact: true})).toBeVisible();
    await expect(page.getByText(SESSION_ENDED_TEXT)).toHaveCount(0);
    expect(place(page)).toBe('/quotes?status=EXPIRED');
  });

  test(`E19_AC5 after the end, because ${name}, another page says it again without a request`, async ({page}) => {
    const work = await Work.on(page);
    const form = new QuoteForm(page);
    await form.open();
    await end(work, '**/api/v1/quotes');
    work.startAgain();
    await form.create.click();
    await work.expectEnded(reachesTheApi);

    work.startAgain();
    await header(page).getByRole('link', {name: 'Policies', exact: true}).click();
    await expect(page.getByRole('heading', {name: 'Policies', exact: true})).toBeVisible();
    // In the login server too, which would only refuse again.
    await work.expectEnded(0);
    await expect(tryAgain(page), 'it could only repeat the message').toHaveCount(0);
    expect(work.toTheLogin, 'requests to the login server').toEqual([]);
  });

  test(`E19_AC5 when ${name} the review of a quote keeps the comment`, async ({page}) => {
    const work = await Work.on(page);
    await page.route(`**/api/v1/quotes/${PENDING.id}`, (route) => route.fulfill(json(PENDING)));
    await page.goto(`/quotes/${PENDING.id}`);
    const review = new ReviewForm(page);
    await review.comment.fill('Seen on site');
    await end(work, `**/api/v1/quotes/${PENDING.id}/review`);
    work.startAgain();
    await review.approve.click();
    await work.expectEnded(reachesTheApi);
    await expect(review.comment).toHaveValue('Seen on site');
  });

  for (const kind of ['change', 'cancellation'] as const) {
    const [preview, confirmed] = kind === 'change' ? [ENDORSE_PREVIEW_API, ENDORSE_API] : [CANCEL_PREVIEW_API, CANCEL_API];

    /** Both forms are filled in, so that both must stay. */
    const openFilled = async (page: Page): Promise<{work: Work; form: CancelForm; saved: string[]}> => {
      const work = await Work.on(page);
      const form = new CancelForm(page);
      await form.openMocked(() => withETag(kind === 'change' ? POLICY : ENDORSED, '"0"'));
      const saved: string[] = [];
      page.on('request', (request) => request.method() === 'POST' && /\/(endorsements|cancellation)$/.test(new URL(request.url()).pathname)
        && saved.push(new URL(request.url()).pathname));
      await form.endorsement.fill('600000.00', '2027-06-24', 'New stock');
      await form.fill('2027-09-14', 'Shop closed');
      return {work, form, saved};
    };
    const expectKept = async (form: CancelForm) => {
      await form.endorsement.expectValues('600000.00', '2027-06-24', 'New stock');
      await form.expectValues('2027-09-14', 'Shop closed');
    };
    const review = (form: CancelForm) => (kind === 'change' ? form.endorsement.endorse : form.cancel);
    const confirm = (form: CancelForm) => (kind === 'change' ? form.endorsement.confirm : form.confirm);

    test(`E19_AC5 when ${name} at the review of a ${kind} no question opens and the forms stay`, async ({page}) => {
      const {work, form} = await openFilled(page);
      await end(work, preview);
      work.startAgain();
      await review(form).click();
      await work.expectEnded(reachesTheApi);
      await expect(form.question).toHaveCount(0);
      await expectKept(form);
    });

    test(`E19_AC5 when ${name} at the confirmation of a ${kind} nothing is saved and the forms stay`, async ({page}) => {
      const {work, form, saved} = await openFilled(page);
      await review(form).click();
      await expect(form.question).toBeVisible();
      await end(work, confirmed);
      work.startAgain();
      await confirm(form).click();
      await work.expectEnded(reachesTheApi);
      await expect(form.question).toHaveCount(0);
      // Without a token the change is never sent. With a refused one it is sent once, and never again.
      expect(saved.length, 'confirmed changes').toBe(reachesTheApi);
      await expect(page.getByText('The change may already be saved.')).toHaveCount(0);
      await expectKept(form);
      await expect(main(page).getByRole('heading', {name: `Policy ${POLICY.number}`, exact: true})).toBeVisible();
    });
  }
}

const OPENED = {
  'a new quote': {path: '/quotes/new', api: '**/api/v1/reference-data'},
  'a quote': {path: `/quotes/${PENDING.id}`, api: `**/api/v1/quotes/${PENDING.id}`},
  'a policy': {path: `/policies/${POLICY_ID}`, api: `**/api/v1/policies/${POLICY_ID}`},
};
for (const [name, {path, api}] of Object.entries(OPENED)) {
  test(`E19_AC5 opening ${name} with a 401 offers only Log in again`, async ({page}) => {
    await page.route(api, (route) => route.fulfill(problem(401, 'UNAUTHENTICATED')));
    await page.goto(path);
    await expect(main(page).getByText(SESSION_ENDED_TEXT)).toBeVisible();
    await expect(logInAgain(page)).toBeVisible();
    await expect(tryAgain(page), 'it could only repeat the message').toHaveCount(0);
  });

  test(`E19_AC5 opening ${name} with a 503 still offers Try again`, async ({page}) => {
    await page.route(api, (route) => route.fulfill(problem(503, 'SERVICE_UNAVAILABLE')));
    await page.goto(path);
    await expect(main(page).getByRole('alert')).toHaveText(UNAVAILABLE);
    await expect(tryAgain(page)).toBeVisible();
    await expect(logInAgain(page)).toHaveCount(0);
  });
}

/** Of a proxy or a filter in front of the API, which do not know our format. */
const WITHOUT_A_CODE: Record<string, {contentType?: string; body: string}> = {
  'a problem without a code': {contentType: 'application/problem+json', body: '{"title":"Unauthorized","status":401}'},
  'an empty body': {body: ''},
  'a page of HTML': {contentType: 'text/html', body: '<!doctype html><h1>401 Authorization Required</h1>'},
};
for (const [name, answer] of Object.entries(WITHOUT_A_CODE)) {
  test(`E19_AC5 a 401 with ${name} ends the session too`, async ({page}) => {
    const work = await Work.on(page);
    const form = new QuoteForm(page);
    await form.open();
    await form.name.fill('Kept Shop');
    await page.route('**/api/v1/quotes', (route) => route.fulfill({status: 401, ...answer}));
    work.startAgain();
    await form.create.click();
    await work.expectEnded(1);
    await expect(form.name).toHaveValue('Kept Shop');
  });
}

test('E19_AC5 a renewal that works but gives no token says that the service is not available, and nothing is sent without one', async ({page}) => {
  const work = await Work.on(page);
  const form = new QuoteForm(page);
  await form.open();
  await form.name.fill('Kept Shop');
  work.answers.answerRenewals((route) => route.fulfill({contentType: 'application/json', body: '{}'}));
  await setClock(page, work.start, 290);
  work.startAgain();
  // Twice: the answer without a token must not stay as the token of the next request.
  for (const press of [1, 2]) {
    await form.create.click();
    await expect.poll(() => work.answers.renewals, 'renewals').toBe(press);
    await expect(form.create).toBeEnabled();
    await expect(main(page).getByRole('alert')).toHaveText(UNAVAILABLE);
  }
  await expect(page.getByText(SESSION_ENDED_TEXT)).toHaveCount(0);
  await expect(form.name).toHaveValue('Kept Shop');
  expect(work.sent.map((request) => requestWith(request, work.answers.given)), 'requests to the API').toEqual([]);
});

const NOT_AN_END: Record<string, (route: Route) => Promise<void>> = {
  '503': (route) => route.fulfill(problem(503, 'SERVICE_UNAVAILABLE')), 'no answer': (route) => route.abort('connectionrefused'),
};
for (const [name, answer] of Object.entries(NOT_AN_END)) {
  // Its last renewal is a real one.
  testWithOwnSession(`E19_AC5 S23_AC8 a renewal with ${name} at the confirmation is not the end of the session: the question opens again`, async ({page}) => {
    const work = await Work.on(page);
    const form = new CancelForm(page);
    await form.openMocked(() => withETag(POLICY, '"0"'));
    const saved = await form.endorsement.answer(() => withETag(ENDORSED, '"1"'));
    await form.endorsement.fill('600000.00', '2027-06-24', 'New stock');
    await form.endorsement.endorse.click();
    await expect(form.question).toBeVisible();
    work.answers.answerRenewals(answer);
    await setClock(page, work.start, 290);
    await form.endorsement.confirm.click();

    await expect(form.question.getByRole('alert')).toHaveText(UNAVAILABLE);
    await expect(page.getByText(SESSION_ENDED_TEXT)).toHaveCount(0);
    expect(saved).toHaveLength(0);

    work.answers.answerRenewals(undefined);
    // A renewal that fails does not stay as the answer of the next one. This one is real.
    await form.endorsement.confirm.click();
    await expect(form.endorsement.saved).toHaveText('Endorsement saved. Additional premium: €376.96.');
    expect(saved).toHaveLength(1);
  });
}

test('E19_AC5 a 403 says that the account has no access, and keeps what was typed', async ({page}) => {
  const form = new CancelForm(page);
  await form.openMocked(() => withETag(POLICY, '"0"'));
  await page.route(ENDORSE_PREVIEW_API, (route) => route.fulfill(problem(403, 'FORBIDDEN')));
  await form.endorsement.fill('600000.00', '2027-06-24', 'New stock');
  await form.endorsement.endorse.click();
  await expect(form.alert).toHaveText(FORBIDDEN);
  await expect(form.question).toHaveCount(0);
  await expect(logInAgain(page)).toHaveCount(0);
  await form.endorsement.expectValues('600000.00', '2027-06-24', 'New stock');
});

testWithOwnSession('E19_AC5 an agent whose every request gets 403 can log out and log in as another agent', async ({page}) => {
  testWithOwnSession.slow();
  const visits = visitsOf(page);
  // Nothing of the API works for an account without the role.
  await page.route(/\/api\/v1\/(?!health)/, (route) => route.fulfill(problem(403, 'FORBIDDEN')));
  await page.goto(`/policies/${POLICY_ID}`);
  await expect(main(page).getByRole('alert').first()).toHaveText(FORBIDDEN);
  expect(visits.asked, 'visits to the login server').toBe(1);
  await expect(header(page).getByText('Working as Alba Marsh', {exact: true})).toBeVisible();
  await page.unroute(/\/api\/v1\/(?!health)/);
  await page.unrouteAll();

  await header(page).getByRole('button', {name: 'Log out', exact: true}).click();
  await expect(userName(page)).toBeVisible({timeout: 15_000});
  await typeLogin(page, 'agent-b', (await passwordsOf(url))['agent-b']);
  await expect(header(page).getByText('Working as Bruno Field', {exact: true})).toBeVisible();
  await expect(page.getByText(FORBIDDEN)).toHaveCount(0);
});

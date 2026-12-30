import {expect, type Page, type Request} from '@playwright/test';
import {header, SESSION_ENDED_TEXT} from '../interface/pages';
import {seen} from '../interface/theme';
import {day, problem, QuoteForm} from '../quotes/quotes';
import {takeTurn, test} from './login';
import {isApi, place, refusedRenewal, setClock, TokenAnswers, visitsOf, type Visits} from './tokens';

/*
 * The end of a session while an agent works (E19_AC5). Here the login server is only told to refuse, so the session of the other tests goes
 * on. A session that really ended is in session.spec.ts.
 */

const HEADER_WITHOUT_AGENT = 'Northgate Cover Policies Quotes';

const main = (page: Page) => page.getByRole('main');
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
}

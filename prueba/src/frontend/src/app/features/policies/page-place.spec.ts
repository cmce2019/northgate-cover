import { bringIntoSight, focusInPlace, keepPlace } from './page-place';

describe('keepPlace', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('S23_AC6_keeps_the_room_of_the_scrollbar', () => {
    vi.stubGlobal('innerWidth', 375);
    vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(360);
    vi.stubGlobal('scrollTo', vi.fn());

    keepPlace();

    const root = document.documentElement;
    expect(root.style.getPropertyValue('--app-scrollbar-room')).toBe('15px');
    vi.restoreAllMocks();
  });

  it('S23_AC6_sets_the_place_again_without_animation', () => {
    const scrollTo = vi.fn();
    vi.stubGlobal('scrollTo', scrollTo);
    vi.stubGlobal('scrollY', 1922);
    const restore = keepPlace();
    vi.stubGlobal('scrollY', 1880);
    expect(scrollTo).not.toHaveBeenCalled();

    restore();

    expect(scrollTo).toHaveBeenCalledWith({ top: 1922, behavior: 'instant' });
  });
});

describe('focusInPlace', () => {
  function button(
    top: number,
    element: HTMLElement = document.createElement('button'),
  ): {
    element: HTMLElement;
    focus: ReturnType<typeof vi.fn>;
    scrollIntoView: ReturnType<typeof vi.fn>;
  } {
    const focus = vi.fn();
    const scrollIntoView = vi.fn();
    element.getBoundingClientRect = () => ({ top, bottom: top + 40 }) as DOMRect;
    element.focus = focus;
    element.scrollIntoView = scrollIntoView;
    return { element, focus, scrollIntoView };
  }

  beforeEach(() => vi.stubGlobal('innerHeight', 640));

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each([300, 0, 4, 596, 600])(
    'S23_AC6_does_not_scroll_to_a_button_in_sight_with_its_top_at_%ipx',
    (top) => {
      const seen = button(top);

      focusInPlace(seen.element);

      expect(seen.focus.mock.calls).toEqual([[{ preventScroll: true }]]);
      expect(seen.scrollIntoView).not.toHaveBeenCalled();
    },
  );

  it.each([-100, -20, 620, 740])(
    'S23_AC6_scrolls_to_a_button_that_has_the_focus_and_its_top_at_%ipx',
    (top) => {
      const out = button(top);
      vi.spyOn(document, 'activeElement', 'get').mockReturnValue(out.element);

      focusInPlace(out.element);

      expect(out.focus.mock.calls).toEqual([[{ preventScroll: true }]]);
      expect(out.scrollIntoView.mock.calls).toEqual([[{ block: 'nearest', behavior: 'instant' }]]);
    },
  );

  it('S25_AC2_scrolls_to_what_is_around_a_field_in_sight_when_it_ends_below_the_window', () => {
    const field = button(580, document.createElement('input'));
    const around = button(620, document.createElement('div'));

    focusInPlace(field.element, around.element);

    expect(field.focus.mock.calls).toEqual([[{ preventScroll: true }]]);
    expect(field.scrollIntoView).not.toHaveBeenCalled();
    expect(around.focus).not.toHaveBeenCalled();
    expect(around.scrollIntoView.mock.calls).toEqual([[{ block: 'nearest', behavior: 'instant' }]]);
  });

  // The page keeps its scroll padding of each edge free, so less than the window is left for what is scrolled to.
  it.each([
    [384, 'nearest'],
    [385, 'center'],
    [640, 'center'],
  ])('S25_AC2_shows_a_block_of_%ipx_whole_with_128px_of_scroll_padding', (height, block) => {
    const root = document.documentElement;
    root.style.scrollPaddingTop = '128px';
    root.style.scrollPaddingBottom = '128px';
    const field = button(620, document.createElement('input'));
    const around = button(620, document.createElement('div'));
    around.element.getBoundingClientRect = () =>
      ({ top: 620, bottom: 620 + height, height }) as DOMRect;

    focusInPlace(field.element, around.element);

    expect(around.scrollIntoView.mock.calls).toEqual([[{ block, behavior: 'instant' }]]);
    root.removeAttribute('style');
  });
});

describe('bringIntoSight', () => {
  function alert(top: number) {
    const element = document.createElement('p');
    const focus = vi.fn();
    const scrollIntoView = vi.fn();
    element.getBoundingClientRect = () => ({ top, bottom: top + 40, height: 40 }) as DOMRect;
    element.focus = focus;
    element.scrollIntoView = scrollIntoView;
    return { element, focus, scrollIntoView };
  }

  beforeEach(() => vi.stubGlobal('innerHeight', 640));

  afterEach(() => vi.unstubAllGlobals());

  it.each([0, 300, 600])(
    'S28_AC2_does_not_scroll_to_an_alert_in_sight_with_its_top_at_%ipx',
    (top) => {
      const seen = alert(top);

      bringIntoSight(seen.element);

      expect(seen.scrollIntoView).not.toHaveBeenCalled();
      expect(seen.focus).not.toHaveBeenCalled();
    },
  );

  it.each([-298, -20, 620])(
    'S28_AC1_scrolls_to_an_alert_with_its_top_at_%ipx_and_gives_it_no_focus',
    (top) => {
      const out = alert(top);

      bringIntoSight(out.element);

      expect(out.scrollIntoView.mock.calls).toEqual([[{ block: 'nearest', behavior: 'instant' }]]);
      expect(out.focus).not.toHaveBeenCalled();
    },
  );
});

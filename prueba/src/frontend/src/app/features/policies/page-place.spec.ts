import { focusInPlace, keepPlace } from './page-place';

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
  function button(top: number): { element: HTMLElement; focus: ReturnType<typeof vi.fn> } {
    const element = document.createElement('button');
    const focus = vi.fn();
    element.getBoundingClientRect = () => ({ top, bottom: top + 40 }) as DOMRect;
    element.focus = focus;
    return { element, focus };
  }

  it('S23_AC6_does_not_scroll_to_a_button_that_is_in_sight', () => {
    vi.stubGlobal('innerHeight', 640);
    const near = button(10);

    focusInPlace(near.element);

    expect(near.focus).toHaveBeenCalledWith({ preventScroll: true });
    vi.unstubAllGlobals();
  });

  it('S23_AC6_scrolls_to_a_button_that_is_not_in_sight', () => {
    vi.stubGlobal('innerHeight', 640);
    const below = button(620);

    focusInPlace(below.element);

    expect(below.focus).toHaveBeenCalledWith({ preventScroll: false });
    vi.unstubAllGlobals();
  });
});

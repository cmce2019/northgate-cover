import { focusInPlace } from './page-still';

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

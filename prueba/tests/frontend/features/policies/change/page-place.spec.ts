import { keepPlace } from '../../../../../src/frontend/src/app/features/policies/change/page-place';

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

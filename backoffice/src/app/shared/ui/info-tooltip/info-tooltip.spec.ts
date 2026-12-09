import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { InfoTooltip } from './info-tooltip';
import {
  computeTooltipPosition,
  TOOLTIP_ANCHOR_GAP,
  TOOLTIP_MAX_WIDTH,
  TOOLTIP_MIN_HEIGHT,
  TOOLTIP_VIEWPORT_MARGIN,
} from './info-tooltip-position';

/** Host with TWO panels, to check the "one at a time" rule. */
@Component({
  imports: [InfoTooltip, TPipe],
  template: `
    <fc-info-tooltip
      triggerLabel="Open the first"
      panelTitle="First card"
      (openedChange)="events.push($event)"
    >
      <p>Content of the first card</p>
    </fc-info-tooltip>
    <fc-info-tooltip triggerLabel="Open the second" panelTitle="Second card" panelRole="tooltip">
      <p>Content of the second card</p>
    </fc-info-tooltip>
    <input id="elsewhere" />
  `,
})
class Host {
  readonly events: boolean[] = [];
}

describe('computeTooltipPosition', () => {
  const desktop = { width: 1440, height: 900 };
  const panel = { width: 400, height: 300 };

  it('puts the panel below the trigger when there is room', () => {
    const anchor = { top: 100, left: 600, width: 32, height: 32 };
    const position = computeTooltipPosition(anchor, panel, desktop);

    expect(position.placement).toBe('bottom');
    expect(position.top).toBe(anchor.top + anchor.height + TOOLTIP_ANCHOR_GAP);
    expect(position.left).toBe(416);
  });

  it('goes ABOVE when below does not fit', () => {
    const anchor = { top: 700, left: 600, width: 32, height: 32 };
    const position = computeTooltipPosition(anchor, panel, desktop);

    expect(position.placement).toBe('top');
    expect(position.top).toBe(anchor.top - TOOLTIP_ANCHOR_GAP - panel.height);
  });

  it('anchors to the top of the window when neither side holds the natural content', () => {
    const shortViewport = { width: 1440, height: 360 };
    const anchor = { top: 160, left: 600, width: 32, height: 32 };
    const position = computeTooltipPosition(anchor, panel, shortViewport);

    expect(position.placement).toBe('window-top');
    expect(position.top).toBe(TOOLTIP_VIEWPORT_MARGIN);
    expect(position.maxHeight).toBe(shortViewport.height - TOOLTIP_VIEWPORT_MARGIN * 2);
    expect(position.left).toBe(416);
  });

  it('clamps the top-anchored panel to the side edges', () => {
    const anchor = { top: 160, left: 1380, width: 32, height: 32 };
    const position = computeTooltipPosition(anchor, panel, { width: 1440, height: 360 });

    expect(position.placement).toBe('window-top');
    expect(position.left + panel.width).toBeLessThanOrEqual(1440 - TOOLTIP_VIEWPORT_MARGIN);
  });

  it('never leaves the panel outside the window', () => {
    const anchor = { top: 100, left: 8, width: 32, height: 32 };
    const position = computeTooltipPosition(anchor, panel, desktop);

    expect(position.left).toBe(TOOLTIP_VIEWPORT_MARGIN);
  });

  it('becomes a full-width sheet at the bottom at phone width', () => {
    const phone = { width: 400, height: 780 };
    const anchor = { top: 320, left: 340, width: 32, height: 32 };
    const position = computeTooltipPosition(anchor, panel, phone);

    expect(position.placement).toBe('sheet');
    expect(position.left).toBe(TOOLTIP_VIEWPORT_MARGIN);
    expect(position.width).toBe(phone.width - TOOLTIP_VIEWPORT_MARGIN * 2);
    expect(position.top + panel.height).toBe(phone.height - TOOLTIP_VIEWPORT_MARGIN);
  });

  it('gives the sheet the largest allowed height while the panel is not measured', () => {
    const phone = { width: 400, height: 780 };
    const position = computeTooltipPosition(
      { top: 0, left: 0, width: 32, height: 32 },
      { width: 0, height: 0 },
      phone,
    );

    expect(position.maxHeight).toBe(phone.height * 0.8);
    expect(position.top).toBe(phone.height - position.maxHeight - TOOLTIP_VIEWPORT_MARGIN);
  });

  it('keeps the sheet readable on a window shorter than the readable minimum', () => {
    const tiny = { width: 400, height: 100 };
    const position = computeTooltipPosition(
      { top: 0, left: 0, width: 32, height: 32 },
      { width: 0, height: 500 },
      tiny,
    );

    expect(position.maxHeight).toBe(tiny.height - TOOLTIP_VIEWPORT_MARGIN * 2);
    expect(position.top).toBe(TOOLTIP_VIEWPORT_MARGIN);
  });

  it('limits the width even on very wide screens', () => {
    const anchor = { top: 100, left: 1200, width: 32, height: 32 };
    const position = computeTooltipPosition(
      anchor,
      { width: 900, height: 300 },
      {
        width: 2560,
        height: 1440,
      },
    );

    expect(position.maxWidth).toBe(TOOLTIP_MAX_WIDTH);
  });

  it('uses the maximum width for a panel that is not measured yet', () => {
    const anchor = { top: 100, left: 600, width: 32, height: 32 };
    const position = computeTooltipPosition(anchor, { width: 0, height: 0 }, desktop);

    expect(position.placement).toBe('bottom');
    expect(position.maxHeight).toBe(TOOLTIP_MIN_HEIGHT);
    expect(position.left).toBe(616 - TOOLTIP_MAX_WIDTH / 2);
  });

  it('anchors to the top, clamped to the window, when nothing fits', () => {
    const cramped = { width: 1000, height: 200 };
    const anchor = { top: 90, left: 480, width: 32, height: 32 };
    const position = computeTooltipPosition(anchor, { width: 400, height: 600 }, cramped);

    expect(position.placement).toBe('window-top');
    expect(position.maxHeight).toBe(cramped.height - TOOLTIP_VIEWPORT_MARGIN * 2);
  });

  it('never asks more height than the window has', () => {
    const tiny = { width: 1000, height: 10 };
    const anchor = { top: 0, left: 480, width: 32, height: 32 };
    const position = computeTooltipPosition(anchor, { width: 400, height: 600 }, tiny);

    expect(position.maxHeight).toBe(0);
  });

  it('prefers ABOVE at the first opening when below has little room and above a lot', () => {
    const anchor = { top: 744, left: 600, width: 32, height: 32 };
    const position = computeTooltipPosition(anchor, { width: 400, height: 200 }, desktop);

    expect(position.placement).toBe('top');
  });

  it('confirms the side ABOVE by hysteresis even if a new evaluation would pick BELOW', () => {
    const anchor = { top: 450, left: 600, width: 32, height: 32 };
    const shortPanel = { width: 400, height: 200 };

    expect(computeTooltipPosition(anchor, shortPanel, desktop).placement).toBe('bottom');
    const kept = computeTooltipPosition(anchor, shortPanel, desktop, 'top');
    expect(kept.placement).toBe('top');
    expect(kept.top).toBe(anchor.top - TOOLTIP_ANCHOR_GAP - shortPanel.height);
  });

  it('leaves the previous side as soon as it no longer holds the natural height', () => {
    const anchor = { top: 644, left: 600, width: 32, height: 32 };

    expect(computeTooltipPosition(anchor, panel, desktop, 'bottom').placement).toBe('top');
  });

  it('recomputes to window-top when the previous side no longer fits and neither does the other', () => {
    const anchor = { top: 150, left: 600, width: 32, height: 32 };
    const position = computeTooltipPosition(anchor, panel, { width: 1440, height: 400 }, 'bottom');

    expect(position.placement).toBe('window-top');
  });

  it('never keeps window-top: it is evaluated again', () => {
    const anchor = { top: 100, left: 600, width: 32, height: 32 };

    expect(computeTooltipPosition(anchor, panel, desktop, 'window-top').placement).toBe('bottom');
  });

  it('is a top-anchored panel, not a sheet, on a wide but short window', () => {
    const anchor = { top: 90, left: 304, width: 32, height: 32 };
    const position = computeTooltipPosition(anchor, panel, { width: 641, height: 200 });

    expect(position.placement).toBe('window-top');
    expect(position.width).toBeNull();
  });
});

describe('InfoTooltip', () => {
  let fixture: ComponentFixture<Host>;

  function triggers(): HTMLButtonElement[] {
    return [
      ...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>(
        '.info-tooltip-trigger',
      ),
    ];
  }

  /** The open panels live under `<body>`, not under the host. */
  function panels(): HTMLElement[] {
    return [...document.querySelectorAll<HTMLElement>('.info-tooltip-panel')];
  }

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key) => key);
    fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
  });

  afterEach(() => {
    fixture.destroy();
    vi.restoreAllMocks();
  });

  it('starts closed and declares its state on the trigger', () => {
    expect(panels()).toHaveLength(0);
    expect(triggers()[0].getAttribute('aria-expanded')).toBe('false');
    expect(triggers()[0].getAttribute('aria-label')).toBe('Open the first');
    expect(triggers()[0].getAttribute('aria-haspopup')).toBe('dialog');
    expect(triggers()[0].hasAttribute('aria-controls')).toBe(false);
  });

  it('opens on click, with the ARIA links to its own title', () => {
    triggers()[0].click();
    fixture.detectChanges();

    const panel = panels()[0];
    expect(panel.parentElement).toBe(document.body);
    expect(panel.getAttribute('role')).toBe('dialog');
    expect(triggers()[0].getAttribute('aria-expanded')).toBe('true');
    expect(triggers()[0].getAttribute('aria-controls')).toBe(panel.id);
    expect(document.getElementById(panel.getAttribute('aria-labelledby')!)?.textContent).toContain(
      'First card',
    );
    expect(fixture.componentInstance.events).toEqual([true]);
  });

  it('has no aria-haspopup for a tooltip panel and gives it that role', () => {
    triggers()[1].click();
    fixture.detectChanges();

    expect(triggers()[1].hasAttribute('aria-haspopup')).toBe(false);
    expect(panels()[0].getAttribute('role')).toBe('tooltip');
  });

  it('projects the content inside the scrollable part', () => {
    triggers()[0].click();
    fixture.detectChanges();

    expect(panels()[0].querySelector('.info-tooltip-body')?.textContent).toContain(
      'Content of the first card',
    );
  });

  it('moves the focus into the panel on opening', () => {
    triggers()[0].click();
    fixture.detectChanges();

    expect(document.activeElement).toBe(panels()[0]);
  });

  it('closes on Esc and gives the focus back to the trigger', () => {
    triggers()[0].click();
    fixture.detectChanges();

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();

    expect(panels()).toHaveLength(0);
    expect(document.activeElement).toBe(triggers()[0]);
    expect(triggers()[0].getAttribute('aria-expanded')).toBe('false');
    expect(fixture.componentInstance.events).toEqual([true, false]);
  });

  it('ignores keys other than Esc', () => {
    triggers()[0].click();
    fixture.detectChanges();

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));

    expect(panels()).toHaveLength(1);
  });

  it('closes on a click outside, without snatching the focus the user already moved', () => {
    triggers()[0].click();
    fixture.detectChanges();
    const other = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>(
      '#elsewhere',
    )!;
    other.focus();

    other.click();

    expect(panels()).toHaveLength(0);
    expect(document.activeElement).toBe(other);
  });

  it('gives the focus back to the trigger when it was inside the panel', () => {
    triggers()[0].click();
    fixture.detectChanges();

    document.body.click();

    expect(panels()).toHaveLength(0);
    expect(document.activeElement).toBe(triggers()[0]);
  });

  it('does NOT close for a click inside the panel', () => {
    triggers()[0].click();
    fixture.detectChanges();

    panels()[0]
      .querySelector('p')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));

    expect(panels()).toHaveLength(1);
  });

  it('closes on a second click on the trigger', () => {
    triggers()[0].click();
    fixture.detectChanges();
    triggers()[0].click();
    fixture.detectChanges();

    expect(panels()).toHaveLength(0);
  });

  it('closes from its close button, named from the dictionary', () => {
    triggers()[0].click();
    fixture.detectChanges();

    const close = panels()[0].querySelector<HTMLButtonElement>('.info-tooltip-close')!;
    expect(close.getAttribute('aria-label')).toBe('COMMON.CLOSE');
    close.click();
    fixture.detectChanges();

    expect(panels()).toHaveLength(0);
  });

  it('keeps only one panel open at a time', () => {
    triggers()[0].click();
    fixture.detectChanges();
    triggers()[1].click();
    fixture.detectChanges();

    expect(panels()).toHaveLength(1);
    expect(triggers()[0].getAttribute('aria-expanded')).toBe('false');
    expect(triggers()[1].getAttribute('aria-expanded')).toBe('true');
  });

  it('can be opened and closed from code, and both calls are idempotent', () => {
    const tooltip = fixture.debugElement.queryAll(By.directive(InfoTooltip))[0]
      .componentInstance as InfoTooltip;

    tooltip.close();
    tooltip.open();
    tooltip.open();
    fixture.detectChanges();
    expect(panels()).toHaveLength(1);
    expect(tooltip.isOpen()).toBe(true);

    tooltip.close();
    tooltip.close();
    expect(panels()).toHaveLength(0);
    expect(fixture.componentInstance.events).toEqual([true, false]);
  });

  it('applies a geometry to the panel and computes it again on resize', () => {
    triggers()[0].click();
    fixture.detectChanges();

    const panel = panels()[0];
    expect(panel.style.maxHeight).not.toBe('');
    expect(panel.classList.contains('info-tooltip-bottom')).toBe(true);

    const originalWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { value: 400, configurable: true });
    window.dispatchEvent(new Event('resize'));

    expect(panel.classList.contains('info-tooltip-sheet')).toBe(true);
    Object.defineProperty(window, 'innerWidth', { value: originalWidth, configurable: true });
  });

  it('measures again once the maximum width makes the text wrap on more lines', () => {
    // The panel is taller once its maximum width is in place, as text that wraps again.
    const offsetHeight = vi
      .spyOn(HTMLElement.prototype, 'offsetHeight', 'get')
      .mockImplementation(function (this: HTMLElement) {
        return this.style.maxWidth === '' ? 120 : 240;
      });
    triggers()[0].click();
    fixture.detectChanges();

    expect(panels()[0].style.maxHeight).toBe('240px');
    offsetHeight.mockRestore();
  });

  it('ignores the scroll inside the panel and recomputes only for an external one', () => {
    triggers()[0].click();
    fixture.detectChanges();

    const tooltip = fixture.debugElement.queryAll(By.directive(InfoTooltip))[0]
      .componentInstance as InfoTooltip;
    const reposition = vi.spyOn(tooltip as unknown as { reposition: () => void }, 'reposition');

    panels()[0].querySelector('.info-tooltip-body')!.dispatchEvent(new Event('scroll'));
    expect(reposition).not.toHaveBeenCalled();

    document.dispatchEvent(new Event('scroll'));
    expect(reposition).toHaveBeenCalledTimes(1);
  });

  it('copes with a panel that is no longer in the document when the page moves', () => {
    triggers()[0].click();
    fixture.detectChanges();
    panels()[0].remove();

    window.dispatchEvent(new Event('resize'));
    document.dispatchEvent(new Event('scroll'));
    document.body.click();

    expect(panels()).toHaveLength(0);
    expect(triggers()[0].getAttribute('aria-expanded')).toBe('false');
  });

  it('leaves no listener after closing', () => {
    triggers()[0].click();
    fixture.detectChanges();
    triggers()[0].click();
    fixture.detectChanges();

    const events = [...fixture.componentInstance.events];
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    document.body.click();

    expect(fixture.componentInstance.events).toEqual(events);
    expect(panels()).toHaveLength(0);
  });

  it('removes the panel from the document when the component is destroyed, and forgets it was the open one', () => {
    triggers()[0].click();
    fixture.detectChanges();
    expect(panels()).toHaveLength(1);

    fixture.destroy();
    expect(panels()).toHaveLength(0);

    // A new component opens without trying to close the destroyed one.
    const next = TestBed.createComponent(Host);
    next.detectChanges();
    next.nativeElement.querySelector('.info-tooltip-trigger').click();
    expect(panels()).toHaveLength(1);
    next.destroy();
  });

  it('removes only its own reference when it is destroyed closed while another panel is open', () => {
    const other = TestBed.createComponent(Host);
    other.detectChanges();
    other.nativeElement.querySelector('.info-tooltip-trigger').click();

    fixture.destroy();

    expect(panels()).toHaveLength(1);
    other.destroy();
    expect(panels()).toHaveLength(0);
  });
});

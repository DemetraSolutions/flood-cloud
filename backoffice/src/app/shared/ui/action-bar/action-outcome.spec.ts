import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { ActionOutcome } from './action-outcome';

describe('ActionOutcome', () => {
  function setup() {
    TestBed.configureTestingModule({ providers: [provideRouter([{ path: '**', children: [] }])] });
    return { outcome: TestBed.inject(ActionOutcome), router: TestBed.inject(Router) };
  }

  it('starts empty and informational', () => {
    const { outcome } = setup();
    expect(outcome.message()).toBeNull();
    expect(outcome.kind()).toBe('info');
  });

  it('records success, error and info outcomes and clears them', () => {
    const { outcome } = setup();
    outcome.success('Salvato');
    expect([outcome.message(), outcome.kind()]).toEqual(['Salvato', 'success']);
    outcome.error('Errore');
    expect([outcome.message(), outcome.kind()]).toEqual(['Errore', 'error']);
    outcome.info('Nota');
    expect([outcome.message(), outcome.kind()]).toEqual(['Nota', 'info']);
    outcome.clear();
    expect(outcome.message()).toBeNull();
  });

  it('clears the message on the next navigation', async () => {
    const { outcome, router } = setup();
    outcome.success('Salvato');
    await router.navigateByUrl('/altrove');
    expect(outcome.message()).toBeNull();
  });

  it('keeps a carried message through exactly one navigation', async () => {
    const { outcome, router } = setup();
    outcome.success('Creato', true);
    await router.navigateByUrl('/nuovo');
    expect(outcome.message()).toBe('Creato');
    await router.navigateByUrl('/altrove');
    expect(outcome.message()).toBeNull();
  });

  it('does not carry a message cleared in between', async () => {
    const { outcome, router } = setup();
    outcome.success('Creato', true);
    outcome.clear();
    outcome.success('Salvato');
    await router.navigateByUrl('/altrove');
    expect(outcome.message()).toBeNull();
  });

  it('ignores router events that are not the end of a navigation and stops listening on destroy', async () => {
    const { outcome, router } = setup();
    outcome.success('Salvato');
    (router.events as unknown as { next(event: unknown): void }).next({});
    expect(outcome.message()).toBe('Salvato');
    TestBed.resetTestingModule();
    await router.navigateByUrl('/x').catch(() => undefined);
    expect(outcome.message()).toBe('Salvato');
  });
});

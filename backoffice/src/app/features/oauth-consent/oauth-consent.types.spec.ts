import { TestBed } from '@angular/core/testing';
import { BROWSER_LOCATION } from './browser-location';
import { isRequestId, isSafeRedirectUrl, redirectTitleKey } from './oauth-consent.types';

const ID = `fc_mrq_${'A'.repeat(43)}`;

describe('isRequestId', () => {
  it('accepts exactly 43 base64url characters', () => {
    expect(isRequestId(ID)).toBe(true);
    expect(isRequestId(`fc_mrq_${'a-_9'.repeat(10)}abc`)).toBe(true);
  });

  it('refuses everything else', () => {
    for (const value of [
      undefined,
      null,
      5,
      '',
      'A'.repeat(42),
      'A'.repeat(44),
      `${'A'.repeat(42)}+`,
    ]) {
      expect(isRequestId(value)).toBe(false);
    }
  });
});

describe('isSafeRedirectUrl', () => {
  const web = { kind: 'web', host: 'claude.ai' } as const;
  const local = { kind: 'local', host: '127.0.0.1' } as const;

  it('accepts https on the declared host and http on the declared loopback host of a local program', () => {
    expect(isSafeRedirectUrl('https://claude.ai/api/mcp/auth_callback?code=x&state=y', web)).toBe(
      true,
    );
    expect(isSafeRedirectUrl('http://127.0.0.1:5123/callback?code=x', local)).toBe(true);
    expect(isSafeRedirectUrl('http://localhost:1/cb', { kind: 'local', host: 'localhost' })).toBe(
      true,
    );
    expect(isSafeRedirectUrl('http://[::1]:8080/cb', { kind: 'local', host: '[::1]' })).toBe(true);
    expect(isSafeRedirectUrl('https://127.0.0.1:8443/cb', local)).toBe(true);
  });

  it('refuses another host, plain http for the web, a non-loopback http, credentials and non URLs', () => {
    expect(isSafeRedirectUrl('https://evil.example/cb', web)).toBe(false);
    expect(isSafeRedirectUrl('https://claude.ai.evil.example/cb', web)).toBe(false);
    expect(isSafeRedirectUrl('http://claude.ai/cb', web)).toBe(false);
    expect(isSafeRedirectUrl('http://127.0.0.1/cb', web)).toBe(false);
    expect(isSafeRedirectUrl('http://localhost:1/cb', local)).toBe(false);
    expect(isSafeRedirectUrl('http://10.0.0.1/cb', { kind: 'local', host: '10.0.0.1' })).toBe(
      false,
    );
    expect(isSafeRedirectUrl('https://user:pw@claude.ai/cb', web)).toBe(false);
    expect(isSafeRedirectUrl('https://user@claude.ai/cb', web)).toBe(false);
    for (const url of [
      42,
      'not a url',
      '/relative',
      'javascript:alert(1)',
      'data:text/html,x',
      'ftp://claude.ai/cb',
    ]) {
      expect(isSafeRedirectUrl(url, web)).toBe(false);
    }
  });
});

describe('redirectTitleKey', () => {
  it('derives the title from the kind of redirect', () => {
    expect(redirectTitleKey({ kind: 'web', host: 'claude.ai' })).toBe('OAUTH_CONSENT.APP_WEB');
    expect(redirectTitleKey({ kind: 'local', host: '127.0.0.1' })).toBe('OAUTH_CONSENT.APP_LOCAL');
  });
});

describe('BROWSER_LOCATION', () => {
  it('is the location of the document', () => {
    expect(TestBed.inject(BROWSER_LOCATION)).toBe(document.location);
  });
});

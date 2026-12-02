import {
  HttpClient,
  HttpContext,
  HttpErrorResponse,
  HttpRequest,
  provideHttpClient,
  withInterceptors,
} from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom, throwError } from 'rxjs';
import { AppConfig } from '../config/app-config';
import { apiBaseUrlInterceptor, IS_API_REQUEST } from './api-base-url.interceptor';
import { ApiError } from './api-error';
import { apiErrorInterceptor } from './api-error.interceptor';
import { UmMode } from '../um/um-mode';

function setup(baseUrl: string | null) {
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(withInterceptors([apiBaseUrlInterceptor, apiErrorInterceptor])),
      provideHttpClientTesting(),
      { provide: AppConfig, useValue: { apiBaseUrl: signal(baseUrl).asReadonly() } },
    ],
  });
  return { http: TestBed.inject(HttpClient), backend: TestBed.inject(HttpTestingController) };
}

describe('apiBaseUrlInterceptor', () => {
  it('prefixes /v1/ requests with the API base URL', () => {
    const { http, backend } = setup('https://api.example.com');
    http.get('/v1/products').subscribe();
    backend.expectOne('https://api.example.com/v1/products').flush({});
    backend.verify();
  });

  it('leaves other requests untouched', () => {
    const { http, backend } = setup('https://api.example.com');
    http.get('/i18n/it.json').subscribe();
    http.get('/v10/x').subscribe();
    http.get('https://other.example.com/v1/x').subscribe();
    backend.expectOne('/i18n/it.json').flush({});
    backend.expectOne('/v10/x').flush({});
    backend.expectOne('https://other.example.com/v1/x').flush({});
    backend.verify();
  });

  it('fails loudly when the configuration is not loaded', () => {
    const { http } = setup(null);
    let caught: unknown;
    http.get('/v1/products').subscribe({ error: (e: unknown) => (caught = e) });
    expect((caught as Error).message).toMatch(/not loaded/);
  });
});

describe('apiErrorInterceptor', () => {
  it('turns API failures into ApiError', () => {
    const { http, backend } = setup('https://api.example.com');
    let caught: unknown;
    http.get('/v1/products').subscribe({ error: (e: unknown) => (caught = e) });
    backend
      .expectOne('https://api.example.com/v1/products')
      .flush(
        { error: { code: 'FORBIDDEN', message: 'No' } },
        { status: 403, statusText: 'Forbidden', headers: { 'X-Request-Id': 'r-9' } },
      );
    expect(caught).toBeInstanceOf(ApiError);
    expect((caught as ApiError).code).toBe('FORBIDDEN');
    expect((caught as ApiError).requestId).toBe('r-9');
  });

  it('reads the error envelope of a request that asked for text', () => {
    const { http, backend } = setup('https://api.example.com');
    let caught: unknown;
    http
      .post('/v1/groups/g1/stats/query/stream', {}, { responseType: 'text' })
      .subscribe({ error: (e: unknown) => (caught = e) });
    backend
      .expectOne('https://api.example.com/v1/groups/g1/stats/query/stream')
      .flush(JSON.stringify({ error: { code: 'VALIDATION_ERROR', message: 'No' } }), {
        status: 422,
        statusText: 'Unprocessable Entity',
      });
    expect(caught).toMatchObject({ code: 'VALIDATION_ERROR', status: 422 });
  });

  it('turns a text failure that is not JSON into an unknown error', () => {
    const { http, backend } = setup('https://api.example.com');
    let caught: unknown;
    http.get('/v1/x', { responseType: 'text' }).subscribe({ error: (e: unknown) => (caught = e) });
    backend
      .expectOne('https://api.example.com/v1/x')
      .flush('<html>bad gateway</html>', { status: 502, statusText: 'Bad Gateway' });
    expect(caught).toMatchObject({ code: 'UNKNOWN_ERROR', status: 502 });
  });

  it('maps network failures to NETWORK_ERROR', () => {
    const { http, backend } = setup('https://api.example.com');
    let caught: unknown;
    http.get('/v1/products').subscribe({ error: (e: unknown) => (caught = e) });
    backend.expectOne('https://api.example.com/v1/products').error(new ProgressEvent('error'));
    expect((caught as ApiError).code).toBe('NETWORK_ERROR');
  });

  it('does not touch failures of non-API requests', () => {
    const { http, backend } = setup('https://api.example.com');
    let caught: unknown;
    http.get('/config.json').subscribe({ error: (e: unknown) => (caught = e) });
    backend.expectOne('/config.json').flush('x', { status: 500, statusText: 'Error' });
    expect(caught).not.toBeInstanceOf(ApiError);
  });

  it('rethrows errors that are not HTTP failures as they are', () => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(
          withInterceptors([
            apiBaseUrlInterceptor,
            apiErrorInterceptor,
            () => throwError(() => new Error('boom')),
          ]),
        ),
        { provide: AppConfig, useValue: { apiBaseUrl: signal('https://api.example.com') } },
      ],
    });
    let caught: unknown;
    TestBed.inject(HttpClient)
      .get('/v1/x')
      .subscribe({ error: (e: unknown) => (caught = e) });
    expect(caught).toEqual(new Error('boom'));
  });

  it('turns the UM mode off when the server answers UM_REQUIRED, and only then', () => {
    const expire = vi.fn();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([apiBaseUrlInterceptor, apiErrorInterceptor])),
        provideHttpClientTesting(),
        {
          provide: AppConfig,
          useValue: { apiBaseUrl: signal('https://api.example.com').asReadonly() },
        },
        { provide: UmMode, useValue: { expire } },
      ],
    });
    const http = TestBed.inject(HttpClient);
    const backend = TestBed.inject(HttpTestingController);
    let caught: unknown;
    http.get('/v1/groups/g1/sales').subscribe({ error: (e: unknown) => (caught = e) });
    backend
      .expectOne('https://api.example.com/v1/groups/g1/sales')
      .flush(
        { error: { code: 'UM_REQUIRED', message: 'x' } },
        { status: 403, statusText: 'Forbidden' },
      );
    expect(caught).toMatchObject({ code: 'UM_REQUIRED' });
    expect(expire).toHaveBeenCalledTimes(1);
    http.get('/v1/groups/g1/sales').subscribe({ error: () => undefined });
    backend
      .expectOne('https://api.example.com/v1/groups/g1/sales')
      .flush(
        { error: { code: 'NOT_FOUND', message: 'x' } },
        { status: 404, statusText: 'Not Found' },
      );
    expect(expire).toHaveBeenCalledTimes(1);
  });

  it('reads the envelope inside a Blob, also when the failure has no URL', async () => {
    const failure = new HttpErrorResponse({
      status: 403,
      statusText: 'Forbidden',
      error: new Blob([JSON.stringify({ error: { code: 'FORBIDDEN', message: 'x' } })]),
    });
    const request = new HttpRequest('GET', '/v1/x', {
      context: new HttpContext().set(IS_API_REQUEST, true),
    });
    const caught = await TestBed.runInInjectionContext(() =>
      firstValueFrom(apiErrorInterceptor(request, () => throwError(() => failure))).catch(
        (e: unknown) => e,
      ),
    );
    expect(caught).toMatchObject({ code: 'FORBIDDEN', status: 403 });
  });
});

import { TestBed } from '@angular/core/testing';
import { ApiError } from '../../core/api/api-error';
import { I18nService } from '../../core/i18n/i18n.service';
import { DownloadSpy, spyOnDownloads } from '../../../testing/documents';
import { DownloadRun } from './documents-download';

let saved: DownloadSpy;

function create(): DownloadRun {
  saved = spyOnDownloads();
  TestBed.configureTestingModule({});
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key) => key);
  return TestBed.runInInjectionContext(() => new DownloadRun());
}

describe('DownloadRun', () => {
  afterEach(() => vi.restoreAllMocks());

  it('saves the file with the name the server proposed', async () => {
    const run = create();
    const blob = new Blob(['x']);
    await expect(run.run(() => Promise.resolve({ blob, fileName: 'IT01.xml' }), 'fallback.xml')).resolves.toBe(true);
    expect(saved.blobs).toEqual([blob]);
    expect(saved.names).toEqual(['IT01.xml']);
    expect(run.busy()).toBe(false);
    expect(run.failure()).toBeNull();
  });

  it('uses the fallback name when the server proposed none', async () => {
    const run = create();
    const blob = new Blob(['x']);
    await run.run(() => Promise.resolve({ blob, fileName: null }), 'fallback.xml');
    expect(saved.names).toEqual(['fallback.xml']);
  });

  it('is busy while the request runs and ignores another download meanwhile', async () => {
    const run = create();
    let finish!: (value: { blob: Blob; fileName: string | null }) => void;
    const first = run.run(() => new Promise((resolve) => (finish = resolve)), 'a.xml');
    expect(run.busy()).toBe(true);
    const request = vi.fn();
    await expect(run.run(request, 'b.xml')).resolves.toBe(false);
    expect(request).not.toHaveBeenCalled();
    finish({ blob: new Blob(['x']), fileName: 'a.xml' });
    await expect(first).resolves.toBe(true);
    expect(run.busy()).toBe(false);
  });

  it('keeps the message of a failure and clears it at the next try', async () => {
    const run = create();
    const error = new ApiError({ status: 413, code: 'PAYLOAD_TOO_LARGE', message: 'x' });
    await expect(run.run(() => Promise.reject(error), 'a.zip')).resolves.toBe(false);
    expect(run.failure()).toBe('DOCUMENTS.DOWNLOAD.TOO_LARGE');
    expect(run.busy()).toBe(false);
    expect(saved.names).toEqual([]);
    await run.run(() => Promise.resolve({ blob: new Blob(['x']), fileName: null }), 'a.zip');
    expect(run.failure()).toBeNull();
  });
});

import { HttpClient, HttpHeaders, HttpResponse } from '@angular/common/http';
import { inject, Service } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiData } from '../../core/api/api.types';
import { MediaImage } from '../companies/company.types';
import { MediaApi } from '../companies/media-upload';
import { MediaPatch, MediaTrashResponse } from './media.types';

/** An image with the version (`ETag`) the next write must present in `If-Match`. */
export interface VersionedImage {
  readonly image: MediaImage;
  readonly etag: string | null;
}

/**
 * Reads and writes of one image of the library (`/v1/groups/{groupId}/media/images/{imageId}`);
 * the list is read with `httpResource` in the page and the upload is {@link MediaApi.upload}.
 * Every write presents the version read in `If-Match` and resolves with the new one, except the
 * bulk trash, which has no versions (the server checks every image).
 */
@Service()
export class MediaLibraryApi {
  private readonly http = inject(HttpClient);
  private readonly media = inject(MediaApi);

  /** URL of one image. */
  imageUrl(groupId: string, imageId: string): string {
    return `${this.media.imagesUrl(groupId)}/${encodeURIComponent(imageId)}`;
  }

  /** One image with its version. */
  async read(groupId: string, imageId: string): Promise<VersionedImage> {
    return versioned(
      await firstValueFrom(
        this.http.get<ApiData<MediaImage>>(this.imageUrl(groupId, imageId), { observe: 'response' }),
      ),
    );
  }

  /**
   * Changes the given fields of an image (`PATCH`, `If-Match` with the version read).
   *
   * @param etag The version the user read, `null` when the response had none.
   */
  async update(
    groupId: string,
    imageId: string,
    body: MediaPatch,
    etag: string | null,
  ): Promise<VersionedImage> {
    return versioned(
      await firstValueFrom(
        this.http.patch<ApiData<MediaImage>>(this.imageUrl(groupId, imageId), body, {
          headers: ifMatch(etag),
          observe: 'response',
        }),
      ),
    );
  }

  /** Puts an image in the trash (`POST …/trash`, `If-Match`). */
  async trash(groupId: string, imageId: string, etag: string | null): Promise<VersionedImage> {
    return this.action(groupId, imageId, 'trash', etag);
  }

  /** Takes an image out of the trash (`POST …/restore`, `If-Match`). */
  async restore(groupId: string, imageId: string, etag: string | null): Promise<VersionedImage> {
    return this.action(groupId, imageId, 'restore', etag);
  }

  /**
   * Puts images in the trash in one call (`POST …/media/images/trash`): the images that cannot
   * be trashed are skipped with their reason.
   *
   * @param ids Between 1 and 100 ids.
   */
  async trashMany(groupId: string, ids: readonly string[]): Promise<MediaTrashResponse> {
    const response = await firstValueFrom(
      this.http.post<ApiData<MediaTrashResponse>>(`${this.media.imagesUrl(groupId)}/trash`, { ids }),
    );
    return response.data;
  }

  /**
   * Deletes an image that is in the trash for good (`DELETE`, `If-Match`; `409` lists what still
   * uses it).
   */
  async remove(groupId: string, imageId: string, etag: string | null): Promise<void> {
    await firstValueFrom(
      this.http.delete<void>(this.imageUrl(groupId, imageId), { headers: ifMatch(etag) }),
    );
  }

  private async action(
    groupId: string,
    imageId: string,
    action: 'trash' | 'restore',
    etag: string | null,
  ): Promise<VersionedImage> {
    return versioned(
      await firstValueFrom(
        this.http.post<ApiData<MediaImage>>(`${this.imageUrl(groupId, imageId)}/${action}`, null, {
          headers: ifMatch(etag),
          observe: 'response',
        }),
      ),
    );
  }
}

function ifMatch(etag: string | null): HttpHeaders {
  return etag === null ? new HttpHeaders() : new HttpHeaders({ 'If-Match': etag });
}

function versioned(response: HttpResponse<ApiData<MediaImage>>): VersionedImage {
  return {
    image: (response.body as ApiData<MediaImage>).data,
    etag: response.headers.get('ETag'),
  };
}

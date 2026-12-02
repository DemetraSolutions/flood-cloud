import { HttpClient } from '@angular/common/http';
import { inject, Service } from '@angular/core';
import { firstValueFrom } from 'rxjs';

/** Writes to the apps connected through OAuth of the current user. The list is read by the page with `httpResource`. */
@Service()
export class McpGrantsApi {
  private readonly http = inject(HttpClient);

  /** Revokes a connected app of the current user (`204`); its tokens stop working at once. */
  async revoke(id: string): Promise<void> {
    await firstValueFrom(
      this.http.delete<void>(`/v1/me/mcp-oauth-grants/${encodeURIComponent(id)}`),
    );
  }
}

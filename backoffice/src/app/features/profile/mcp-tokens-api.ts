import { HttpClient } from '@angular/common/http';
import { inject, Service } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiData } from '../../core/api/api.types';
import { CreatedMcpToken, McpTokenRequest } from './mcp-tokens.types';

/** Writes to the personal MCP tokens of the current user (SA only). The list is read by the page with `httpResource`. */
@Service()
export class McpTokensApi {
  private readonly http = inject(HttpClient);

  /**
   * Creates a token. The secret in the answer is shown once and must not be kept.
   *
   * @throws ApiError `403` when the password is wrong, the role is not allowed or the policy has MCP tokens disabled (`FEATURE_DISABLED`); `422` on the fields; `429` over the limit.
   */
  async create(request: McpTokenRequest): Promise<CreatedMcpToken> {
    const response = await firstValueFrom(
      this.http.post<ApiData<CreatedMcpToken>>('/v1/me/mcp-tokens', request),
    );
    return response.data;
  }

  /** Revokes a token of the current user (`204`). */
  async revoke(id: string): Promise<void> {
    await firstValueFrom(this.http.delete<void>(`/v1/me/mcp-tokens/${encodeURIComponent(id)}`));
  }
}

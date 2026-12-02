import type { RequestHandler } from 'express';
import { clientContextOf } from '../../shared/http/client-context.ts';
import { sendData } from '../../shared/http/envelope.ts';
import { inputOf } from '../../shared/validation/middleware.ts';
import type { CreateMcpTokenBody } from './mcp-tokens.schemas.ts';
import type { McpTokensService } from './mcp-tokens.service.ts';
import type { ObjectId } from 'mongodb';

/** HTTP handlers of the routes of the personal MCP tokens. */
export interface McpTokensController {
  list: RequestHandler;
  create: RequestHandler;
  revoke: RequestHandler;
}

/**
 * Translates HTTP into {@link McpTokensService} calls. Every response is `no-store` (the creation carries the secret, shown once).
 *
 * @param service The service.
 */
export function createMcpTokensController(service: McpTokensService): McpTokensController {
  return {
    list: async (_req, res) => {
      res.set('Cache-Control', 'no-store');
      sendData(res, await service.list(res.locals.auth!));
    },
    create: async (req, res) => {
      res.set('Cache-Control', 'no-store');
      sendData(res, await service.create(res.locals.auth!, res.locals.sessionId!, inputOf<CreateMcpTokenBody>(res, 'body'), clientContextOf(req, res)), 201);
    },
    revoke: async (req, res) => {
      await service.revoke(res.locals.auth!, inputOf<{ tokenId: ObjectId }>(res, 'params').tokenId, clientContextOf(req, res));
      res.status(204).end();
    },
  };
}

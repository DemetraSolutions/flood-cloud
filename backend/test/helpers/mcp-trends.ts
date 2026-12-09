import type { McpCustomerTrends } from '../../src/modules/mcp/mcp.types.ts';

/** A port of the customer trends that nobody may use: for the tests of the tools that have nothing to do with it. */
export const noTrends: McpCustomerTrends = {
  available: () => false,
  definition: () => ({ title: 'Trends', description: 'x', inputSchema: { type: 'object' }, outputSchema: { type: 'object' } }),
  parse: () => {
    throw new Error('the trends tool must not be reached');
  },
};

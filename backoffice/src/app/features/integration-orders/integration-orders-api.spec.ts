import { IntegrationOrdersApi } from './integration-orders-api';

describe('IntegrationOrdersApi', () => {
  const api = new IntegrationOrdersApi();

  it('builds the path of the orders of a group, encoding the id', () => {
    expect(api.baseUrl('g1')).toBe('/v1/groups/g1/integration-orders');
    expect(api.baseUrl('a/b')).toBe('/v1/groups/a%2Fb/integration-orders');
  });

  it('builds the path of one order, encoding both ids', () => {
    expect(api.detailUrl('g1', 'o1')).toBe('/v1/groups/g1/integration-orders/o1');
    expect(api.detailUrl('a/b', 'c d')).toBe('/v1/groups/a%2Fb/integration-orders/c%20d');
  });
});

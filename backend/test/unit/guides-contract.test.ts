import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { GLOSSARY_FAMILY, GUIDES_PATH, GUIDE_ID_MAX_LENGTH, GUIDE_ID_PATTERN } from '../../../stats-service/src/guides/paths.ts';
import { STATS_GLOSSARY_FAMILY, STATS_GUIDES_PATH, STATS_GUIDE_ID_MAX_LENGTH, STATS_GUIDE_ID_PATTERN } from '../../src/modules/stats/stats-client.ts';

// The backend imports from the service only what has no npm dependency (the backend pipeline installs its own packages): the paths and the form of a guide id.
describe('the contract between the backend and the guides of the statistics service', () => {
  it('calls the route the service registers', () => {
    assert.equal(STATS_GUIDES_PATH, GUIDES_PATH);
  });

  it('checks the identifiers of the guides as the service does', () => {
    assert.equal(STATS_GUIDE_ID_PATTERN.source, GUIDE_ID_PATTERN.source);
    assert.equal(STATS_GUIDE_ID_PATTERN.flags, GUIDE_ID_PATTERN.flags);
    assert.equal(STATS_GUIDE_ID_MAX_LENGTH, GUIDE_ID_MAX_LENGTH);
  });

  it('names the glossary family as the service does', () => {
    assert.equal(STATS_GLOSSARY_FAMILY, GLOSSARY_FAMILY);
  });
});

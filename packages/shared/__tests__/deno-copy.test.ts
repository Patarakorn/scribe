/// <reference types="node" />
import { describe, expect, it } from 'vitest';

import { staleFiles } from '../../../scripts/sync-shared.mjs';

describe('the Edge Functions’ copy of this package', () => {
  it('matches the source (run `npm run sync:shared` after changing packages/shared)', () => {
    expect(staleFiles()).toEqual([]);
  });
});

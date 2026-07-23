import { describe, expect, test } from 'bun:test';

import { createDatabase } from '../db/client';
import { createTagRepository } from '../db/tag-repository';
import { createTagService, TagServiceError } from './service';

describe('tag service', () => {
  test('owns name normalization, ids, clocks, and stable repository errors', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    const service = createTagService({
      repository: createTagRepository(database.connection),
      createId: () => 'tag-1',
      now: () => 42,
    });
    try {
      expect(service.createTag({ name: '  Ｔｅｃｈ　 News ' }).tag).toEqual({
        id: 'tag-1',
        name: 'Tech News',
        version: 1,
        createdAtMs: 42,
        updatedAtMs: 42,
      });
      expect(() => service.createTag({ name: ' tech   news ' })).toThrow(TagServiceError);
      expect(() => service.createTag({ name: ' \u3000 ' })).toThrow(TagServiceError);
    } finally {
      database.close();
    }
  });
});

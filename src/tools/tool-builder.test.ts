import { describe, expect, test } from 'vitest';
import { z } from 'zod';
import { tool } from './tool-builder.js';

describe('tool', () => {
  test('converts Zod object parameters to JSON Schema', () => {
    const lookup = tool({
      name: 'lookup',
      description: 'Lookup records',
      parameters: z.object({
        query: z.string(),
        limit: z.number().optional(),
        tags: z.array(z.string()),
      }),
      execute: async (params) => params,
    });

    expect(lookup.inputSchema).toMatchObject({
      type: 'object',
      properties: {
        query: { type: 'string' },
        limit: { type: 'number' },
        tags: { type: 'array', items: { type: 'string' } },
      },
      required: ['query', 'tags'],
    });
  });

  test('validates parameters before executing', async () => {
    const lookup = tool({
      name: 'lookup',
      description: 'Lookup records',
      parameters: z.object({
        query: z.string(),
      }),
      execute: async ({ query }) => ({ query }),
    });

    await expect(lookup.execute({ query: 'codex' })).resolves.toEqual({ query: 'codex' });
    await expect(lookup.execute({ query: 123 })).rejects.toThrow();
  });
});

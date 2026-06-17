import { describe, test, expect, vi } from 'vitest';
import { StreamEmitter, createUsage } from './stream-emitter.js';
import type { LanguageModelV3StreamPart } from '@ai-sdk/provider';

function createMockController(): {
  controller: ReadableStreamDefaultController<LanguageModelV3StreamPart>;
  enqueued: LanguageModelV3StreamPart[];
} {
  const enqueued: LanguageModelV3StreamPart[] = [];
  const controller = {
    enqueue: vi.fn((part: LanguageModelV3StreamPart) => enqueued.push(part)),
    close: vi.fn(),
  } as unknown as ReadableStreamDefaultController<LanguageModelV3StreamPart>;
  return { controller, enqueued };
}

describe('StreamEmitter', () => {
  describe('emitReasoningDelta', () => {
    test('passes delta through unchanged without injecting any prefix', () => {
      const { controller, enqueued } = createMockController();
      const emitter = new StreamEmitter(controller, {
        threadId: 'thread-1',
        turnId: 'turn-1',
        modelId: 'codex',
      });

      emitter.emitReasoningDelta('Hello world', false);

      const reasoningDelta = enqueued.find((p) => p.type === 'reasoning-delta');
      expect(reasoningDelta).toBeDefined();
      expect(reasoningDelta!.type).toBe('reasoning-delta');
      // Delta should be EXACTLY what was passed in - no prefix injection
      expect((reasoningDelta as { delta: string }).delta).toBe('Hello world');
    });

    test('passes summary delta through unchanged without injecting [summary] prefix', () => {
      const { controller, enqueued } = createMockController();
      const emitter = new StreamEmitter(controller, {
        threadId: 'thread-1',
        turnId: 'turn-1',
        modelId: 'codex',
      });

      emitter.emitReasoningDelta('Summary text', true);

      const reasoningDelta = enqueued.find((p) => p.type === 'reasoning-delta');
      expect(reasoningDelta).toBeDefined();
      // Delta should be EXACTLY what was passed in - NO [summary] prefix
      expect((reasoningDelta as { delta: string }).delta).toBe('Summary text');
      // Summary should NOT contain the corrupting prefix
      expect((reasoningDelta as { delta: string }).delta).not.toContain('[summary]');
    });

    test('communicates isSummary via providerMetadata instead of injecting into content', () => {
      const { controller, enqueued } = createMockController();
      const emitter = new StreamEmitter(controller, {
        threadId: 'thread-1',
        turnId: 'turn-1',
        modelId: 'codex',
      });

      emitter.emitReasoningDelta('Summary text', true);

      const reasoningDelta = enqueued.find((p) => p.type === 'reasoning-delta') as {
        type: string;
        delta: string;
        providerMetadata?: Record<string, unknown>;
      };
      expect(reasoningDelta).toBeDefined();
      expect(reasoningDelta.providerMetadata).toBeDefined();
      expect(reasoningDelta.providerMetadata!.codex).toEqual({ isSummary: true });
    });

    test('does not include isSummary metadata for regular reasoning deltas', () => {
      const { controller, enqueued } = createMockController();
      const emitter = new StreamEmitter(controller, {
        threadId: 'thread-1',
        turnId: 'turn-1',
        modelId: 'codex',
      });

      emitter.emitReasoningDelta('Regular reasoning', false);

      const reasoningDelta = enqueued.find((p) => p.type === 'reasoning-delta') as {
        type: string;
        delta: string;
        providerMetadata?: Record<string, unknown>;
      };
      expect(reasoningDelta).toBeDefined();
      // No metadata needed for regular reasoning
      expect(reasoningDelta.providerMetadata).toBeUndefined();
    });
  });

  describe('emitStreamStart', () => {
    test('emits stream-start and response-metadata chunks', () => {
      const { controller, enqueued } = createMockController();
      const emitter = new StreamEmitter(controller, {
        threadId: 'thread-1',
        turnId: 'turn-1',
        modelId: 'codex',
      });

      emitter.emitStreamStart([{ type: 'other', message: 'test warning' }]);

      expect(enqueued[0]).toEqual({ type: 'stream-start', warnings: [{ type: 'other', message: 'test warning' }] });
      expect(enqueued[1].type).toBe('response-metadata');
    });
  });

  describe('emitFinish', () => {
    test('includes sessionId in finish providerMetadata for session resumption', () => {
      const { controller, enqueued } = createMockController();
      const emitter = new StreamEmitter(controller, {
        threadId: 'thread-abc-123',
        turnId: 'turn-1',
        modelId: 'codex',
      });

      emitter.emitFinish('completed');

      const finish = enqueued.find((p) => p.type === 'finish') as {
        type: string;
        providerMetadata?: Record<string, unknown>;
      };
      expect(finish).toBeDefined();
      expect(finish.providerMetadata).toBeDefined();
      expect(finish.providerMetadata!.codex).toEqual({
        sessionId: 'thread-abc-123',
      });
    });
  });

  describe('token usage', () => {
    const emptyToolStats = {
      totalCalls: 0,
      byType: { commands: 0, fileChanges: 0, mcpTools: 0, webSearches: 0 },
      totalDurationMs: 0,
    };

    test('createUsage maps a token breakdown into the nested AI-SDK usage shape', () => {
      const usage = createUsage({
        model: 'codex',
        threadId: 'thread-1',
        turnId: 'turn-1',
        status: 'completed',
        toolStats: emptyToolStats,
        hasReasoning: false,
        completedAt: new Date().toISOString(),
        tokenUsage: { inputTokens: 18312, cachedInputTokens: 2432, outputTokens: 26, reasoningOutputTokens: 13 },
      });

      expect(usage.inputTokens.total).toBe(18312);
      expect(usage.inputTokens.cacheRead).toBe(2432);
      expect(usage.inputTokens.noCache).toBe(18312 - 2432);
      expect(usage.outputTokens.total).toBe(26);
      expect(usage.outputTokens.reasoning).toBe(13);
      expect(usage.outputTokens.text).toBe(26 - 13);
    });

    test('createUsage returns zero totals when no token breakdown is present', () => {
      const usage = createUsage();
      expect(usage.inputTokens.total).toBe(0);
      expect(usage.outputTokens.total).toBe(0);
    });

    test('emitFinish carries the latest token usage set via setTokenUsage', () => {
      const { controller, enqueued } = createMockController();
      const emitter = new StreamEmitter(controller, {
        threadId: 'thread-1',
        turnId: 'turn-1',
        modelId: 'codex',
      });

      emitter.setTokenUsage({ inputTokens: 100, cachedInputTokens: 10, outputTokens: 20, reasoningOutputTokens: 5 });
      emitter.emitFinish('completed');

      const finish = enqueued.find((p) => p.type === 'finish') as {
        type: string;
        usage: { inputTokens: { total?: number }; outputTokens: { total?: number } };
      };
      expect(finish.usage.inputTokens.total).toBe(100);
      expect(finish.usage.outputTokens.total).toBe(20);
    });
  });
});

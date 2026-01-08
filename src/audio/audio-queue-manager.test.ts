// voice/audio/audio-queue-manager.test.ts

import { AudioQueueManager } from './audio-queue-manager';
import { AudioChunk, BargeInContext } from '../types';

// ============================================================================
// Test Helpers
// ============================================================================

function createChunk(
  id: string,
  sequenceNumber: number,
  isFinal: boolean,
  responseId: string = 'resp-1'
): AudioChunk {
  return {
    id,
    data: `base64-${id}`,
    format: 'mp3',
    isFinal,
    durationMs: 1000,
    sequenceNumber,
    responseId,
  };
}

describe('AudioQueueManager', () => {
  let queue: AudioQueueManager;

  beforeEach(() => {
    queue = new AudioQueueManager();
  });

  // ============================================================================
  // Basic Operations
  // ============================================================================

  describe('enqueue', () => {
    it('should add chunk to queue', () => {
      const chunk = createChunk('chunk-1', 0, false);
      queue.enqueue(chunk);

      expect(queue.current()?.id).toBe('chunk-1');
      expect(queue.length).toBe(1);
    });

    it('should sort chunks by sequence number', () => {
      queue.enqueue(createChunk('chunk-3', 2, false));
      queue.enqueue(createChunk('chunk-1', 0, false));
      queue.enqueue(createChunk('chunk-2', 1, false));

      expect(queue.current()?.id).toBe('chunk-1');
      expect(queue.length).toBe(3);
    });

    it('should skip duplicate chunks', () => {
      const chunk = createChunk('chunk-1', 0, false);
      queue.enqueue(chunk);
      queue.enqueue(chunk);

      expect(queue.length).toBe(1);
    });

    it('should reset completion flag on new chunk', () => {
      // Fill queue and mark complete
      queue.enqueue(createChunk('chunk-1', 0, true));
      expect(queue.isComplete()).toBe(true);

      // Add new chunk
      queue.enqueue(createChunk('chunk-2', 1, false));

      // Should not be complete yet
      expect(queue.isComplete()).toBe(false);
    });
  });

  describe('current', () => {
    it('should return null for empty queue', () => {
      expect(queue.current()).toBeNull();
    });

    it('should return first chunk after enqueue', () => {
      queue.enqueue(createChunk('chunk-1', 0, false));
      queue.enqueue(createChunk('chunk-2', 1, true));

      expect(queue.current()?.id).toBe('chunk-1');
    });
  });

  describe('peek', () => {
    it('should return null for empty queue', () => {
      expect(queue.peek()).toBeNull();
    });

    it('should return current chunk with offset 0', () => {
      queue.enqueue(createChunk('chunk-1', 0, false));
      queue.enqueue(createChunk('chunk-2', 1, true));

      expect(queue.peek(0)?.id).toBe('chunk-1');
    });

    it('should return next chunk with offset 1', () => {
      queue.enqueue(createChunk('chunk-1', 0, false));
      queue.enqueue(createChunk('chunk-2', 1, true));

      expect(queue.peek(1)?.id).toBe('chunk-2');
    });

    it('should return null for out of bounds offset', () => {
      queue.enqueue(createChunk('chunk-1', 0, true));

      expect(queue.peek(5)).toBeNull();
    });
  });

  describe('advance', () => {
    it('should return null for empty queue', () => {
      expect(queue.advance()).toBeNull();
    });

    it('should advance to next chunk', () => {
      queue.enqueue(createChunk('chunk-1', 0, false));
      queue.enqueue(createChunk('chunk-2', 1, true));

      expect(queue.advance()?.id).toBe('chunk-2');
      expect(queue.current()?.id).toBe('chunk-2');
    });

    it('should return null at end of queue', () => {
      queue.enqueue(createChunk('chunk-1', 0, true));

      queue.advance();

      expect(queue.advance()).toBeNull();
    });

    it('should reset position on advance', () => {
      queue.enqueue(createChunk('chunk-1', 0, false));
      queue.enqueue(createChunk('chunk-2', 1, true));

      queue.updatePosition(500);
      queue.advance();

      expect(queue['currentPositionMs']).toBe(0);
    });
  });

  describe('updatePosition', () => {
    it('should update current position', () => {
      queue.enqueue(createChunk('chunk-1', 0, false));
      queue.updatePosition(500);

      expect(queue['currentPositionMs']).toBe(500);
    });
  });

  // ============================================================================ // Barge-in Context
  // ============================================================================

  describe('createBargeInContext', () => {
    it('should capture current queue state', () => {
      queue.enqueue(createChunk('chunk-1', 0, false));
      queue.enqueue(createChunk('chunk-2', 1, false));
      queue.enqueue(createChunk('chunk-3', 2, true));
      queue.updatePosition(500);

      const context = queue.createBargeInContext();

      expect(context.preservedQueue).toHaveLength(3);
      expect(context.interruptedChunkId).toBe('chunk-1');
      expect(context.interruptedPositionMs).toBe(500);
      expect(context.timestamp).toBeDefined();
    });

    it('should handle empty queue', () => {
      const context = queue.createBargeInContext();

      expect(context.preservedQueue).toHaveLength(0);
      expect(context.interruptedChunkId).toBeNull();
      expect(context.interruptedPositionMs).toBe(0);
    });
  });

  describe('restoreFromContext', () => {
    it('should restore queue from context', () => {
      // First session
      queue.enqueue(createChunk('chunk-1', 0, false));
      queue.enqueue(createChunk('chunk-2', 1, true));
      queue.updatePosition(500);

      // Barge-in creates context
      const context = queue.createBargeInContext();
      queue.clear();

      // New session (user speaks)
      queue.enqueue(createChunk('new-1', 0, false));
      queue.enqueue(createChunk('new-2', 1, true));

      // STT returns empty, restore original
      queue.restoreFromContext(context);

      expect(queue.length).toBe(2);
      expect(queue.current()?.id).toBe('chunk-1');
      expect(queue['currentPositionMs']).toBe(500);
    });

    it('should handle context without interrupted chunk', () => {
      const context: BargeInContext = {
        preservedQueue: [createChunk('chunk-1', 0, true)],
        interruptedChunkId: null,
        interruptedPositionMs: 0,
        timestamp: Date.now(),
      };

      queue.restoreFromContext(context);

      expect(queue.current()?.id).toBe('chunk-1');
      expect(queue['currentIndex']).toBe(0);
    });

    it('should reset to beginning if interrupted chunk not found', () => {
      const context: BargeInContext = {
        preservedQueue: [createChunk('chunk-1', 0, false), createChunk('chunk-2', 1, true)],
        interruptedChunkId: 'missing-chunk',
        interruptedPositionMs: 500,
        timestamp: Date.now(),
      };

      queue.restoreFromContext(context);

      expect(queue.current()?.id).toBe('chunk-1');
      expect(queue['currentIndex']).toBe(0);
      expect(queue['currentPositionMs']).toBe(0);
    });
  });

  // ============================================================================
  // Clear Operations
  // ============================================================================

  describe('clear', () => {
    it('should remove all chunks', () => {
      queue.enqueue(createChunk('chunk-1', 0, false));
      queue.enqueue(createChunk('chunk-2', 1, true));

      queue.clear();

      expect(queue.length).toBe(0);
      expect(queue.current()).toBeNull();
    });

    it('should reset current index', () => {
      queue.enqueue(createChunk('chunk-1', 0, false));
      queue.enqueue(createChunk('chunk-2', 1, true));
      queue.advance();

      queue.clear();

      expect(queue['currentIndex']).toBe(0);
    });

    it('should reset position', () => {
      queue.enqueue(createChunk('chunk-1', 0, false));
      queue.updatePosition(500);

      queue.clear();

      expect(queue['currentPositionMs']).toBe(0);
    });

    it('should reset completion flag', () => {
      queue.enqueue(createChunk('chunk-1', 0, true));
      expect(queue.isComplete()).toBe(true);

      queue.clear();

      expect(queue['hasLoggedCompletion']).toBe(false);
    });
  });

  // ============================================================================
  // Status Queries
  // ============================================================================

  describe('hasMore', () => {
    it('should return false for empty queue', () => {
      expect(queue.hasMore()).toBe(false);
    });

    it('should return true when chunks remain', () => {
      queue.enqueue(createChunk('chunk-1', 0, false));
      queue.enqueue(createChunk('chunk-2', 1, true));

      expect(queue.hasMore()).toBe(true);
    });

    it('should return true when on last chunk (hasMore checks current position)', () => {
      queue.enqueue(createChunk('chunk-1', 0, false));
      queue.enqueue(createChunk('chunk-2', 1, true));

      // Advance to chunk-2 (last chunk)
      queue.advance();

      // hasMore returns true because we're on the last chunk, not past it
      // hasMore only returns false when currentIndex >= chunks.length
      expect(queue.hasMore()).toBe(true);

      // Try to advance past chunk-2 - advance() returns null
      const result = queue.advance();
      expect(result).toBeNull();

      // currentIndex is still 1 (last chunk), not past end
      expect(queue.hasMore()).toBe(true);
    });
  });

  describe('isComplete', () => {
    it('should return false for empty queue', () => {
      expect(queue.isComplete()).toBe(false);
    });

    it('should return false for partial queue', () => {
      queue.enqueue(createChunk('chunk-1', 0, false));
      queue.enqueue(createChunk('chunk-2', 1, false));

      expect(queue.isComplete()).toBe(false);
    });

    it('should return true when on final chunk that is marked final', () => {
      queue.enqueue(createChunk('chunk-1', 0, false));
      queue.enqueue(createChunk('chunk-2', 1, true));

      // Advance to chunk-2 (the final chunk)
      queue.advance();

      // isComplete returns true when on the final chunk
      expect(queue.isComplete()).toBe(true);
    });

    it('should return false if not yet on final chunk', () => {
      queue.enqueue(createChunk('chunk-1', 0, false));
      queue.enqueue(createChunk('chunk-2', 1, false));
      queue.enqueue(createChunk('chunk-3', 2, true));

      // On chunk-1 (not final)
      expect(queue.isComplete()).toBe(false);

      // Advance to chunk-2 (still not final)
      queue.advance();
      expect(queue.isComplete()).toBe(false);

      // Advance to chunk-3 (final) - now complete
      queue.advance();
      expect(queue.isComplete()).toBe(true);
    });

    it('should return true for single final chunk when on it', () => {
      queue.enqueue(createChunk('chunk-1', 0, true));

      // On the only chunk, which is final
      expect(queue.isComplete()).toBe(true);
    });

    it('should return false for single non-final chunk', () => {
      queue.enqueue(createChunk('chunk-1', 0, false));

      expect(queue.isComplete()).toBe(false);
    });
  });

  describe('length property', () => {
    it('should return 0 for empty queue', () => {
      expect(queue.length).toBe(0);
    });

    it('should return count of chunks', () => {
      queue.enqueue(createChunk('chunk-1', 0, false));
      queue.enqueue(createChunk('chunk-2', 1, false));
      queue.enqueue(createChunk('chunk-3', 2, true));

      expect(queue.length).toBe(3);
    });
  });

  describe('remaining property', () => {
    it('should return 0 for empty queue', () => {
      expect(queue.remaining).toBe(0);
    });

    it('should return chunks including current', () => {
      queue.enqueue(createChunk('chunk-1', 0, false));
      queue.enqueue(createChunk('chunk-2', 1, true));

      expect(queue.remaining).toBe(2);
    });

    it('should decrease after advance', () => {
      queue.enqueue(createChunk('chunk-1', 0, false));
      queue.enqueue(createChunk('chunk-2', 1, true));
      queue.advance();

      expect(queue.remaining).toBe(1);
    });
  });

  describe('isEmpty property', () => {
    it('should return true for empty queue', () => {
      expect(queue.isEmpty).toBe(true);
    });

    it('should return false when chunks exist', () => {
      queue.enqueue(createChunk('chunk-1', 0, true));

      expect(queue.isEmpty).toBe(false);
    });
  });

  describe('getResumeInfo', () => {
    it('should return null chunk and 0 position for empty queue', () => {
      const info = queue.getResumeInfo();

      expect(info.chunkId).toBeNull();
      expect(info.positionMs).toBe(0);
    });

    it('should return current chunk info', () => {
      queue.enqueue(createChunk('chunk-1', 0, false));
      queue.updatePosition(750);

      const info = queue.getResumeInfo();

      expect(info.chunkId).toBe('chunk-1');
      expect(info.positionMs).toBe(750);
    });
  });
});

// ============================================================================
// Integration Tests - Full Barge-in Flow
// ============================================================================

describe('AudioQueueManager - Full Barge-in Flow', () => {
  it('should handle complete barge-in flow with content', () => {
    const queue = new AudioQueueManager();

    // Original playback
    queue.enqueue(createChunk('orig-1', 0, false));
    queue.enqueue(createChunk('orig-2', 1, false));
    queue.enqueue(createChunk('orig-3', 2, true));
    queue.updatePosition(500);

    // User barges in
    const context = queue.createBargeInContext();
    queue.clear();

    // New session
    queue.enqueue(createChunk('new-1', 0, false));
    queue.enqueue(createChunk('new-2', 1, true));

    // STT has content - restore original (user spoke)
    queue.restoreFromContext(context);

    // Verify restoration
    expect(queue.current()?.id).toBe('orig-1');
    expect(queue['currentPositionMs']).toBe(500);

    // Play through original
    expect(queue.advance()?.id).toBe('orig-2');
    expect(queue.advance()?.id).toBe('orig-3');
    expect(queue.isComplete()).toBe(true);
  });

  it('should handle complete barge-in flow with empty STT', () => {
    const queue = new AudioQueueManager();

    // Original playback
    queue.enqueue(createChunk('orig-1', 0, false));
    queue.enqueue(createChunk('orig-2', 1, true));
    queue.updatePosition(300);

    // User barges in
    const context = queue.createBargeInContext();
    queue.clear();

    // New session
    queue.enqueue(createChunk('new-1', 0, false));

    // STT empty - restore original
    queue.restoreFromContext(context);

    // Verify restoration
    expect(queue.current()?.id).toBe('orig-1');
    expect(queue['currentPositionMs']).toBe(300);
  });

  it('should handle multiple interruptions', () => {
    const queue = new AudioQueueManager();

    // Original
    queue.enqueue(createChunk('orig-1', 0, false));
    queue.enqueue(createChunk('orig-2', 1, true));

    // First barge-in
    const context1 = queue.createBargeInContext();
    queue.clear();
    queue.enqueue(createChunk('new-1', 0, false));
    queue.enqueue(createChunk('new-2', 1, true));
    queue.restoreFromContext(context1);

    // Second barge-in (while playing original again)
    const context2 = queue.createBargeInContext();
    queue.clear();
    queue.enqueue(createChunk('new2-1', 0, false));
    queue.enqueue(createChunk('new2-1', 1, true));
    queue.restoreFromContext(context2);

    expect(queue.current()?.id).toBe('orig-1');
  });
});

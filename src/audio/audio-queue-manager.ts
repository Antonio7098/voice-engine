// voice/audio/audio-queue-manager.ts

import { AudioChunk, BargeInContext } from '../types';

interface StructuredLog {
  ts: string;
  level: 'debug' | 'info' | 'warn' | 'error';
  event: string;
  [key: string]: unknown;
}

const log = (entry: StructuredLog): void => {
  const { ts, level, event, ...meta } = entry;
  const timestamp = ts || new Date().toISOString();
  const message = `[VoiceQueue][${event}]`;

  switch (level) {
    case 'debug':
      console.debug(message, meta);
      break;
    case 'info':
      console.info(message, meta);
      break;
    case 'warn':
      console.warn(message, meta);
      break;
    case 'error':
      console.error(message, meta);
      break;
  }
};

const now = () => new Date().toISOString();

/**
 * Manages the audio playback queue with support for:
 * - Sequential chunk playback
 * - Barge-in snapshot/restore
 * - Position tracking
 */
export class AudioQueueManager {
  private chunks: AudioChunk[] = [];
  private currentIndex = 0;
  private currentPositionMs = 0;
  private hasLoggedCompletion = false;

  enqueue(chunk: AudioChunk): void {
    // Reset completion flag when new chunk arrives (new playback session)
    this.hasLoggedCompletion = false;

    console.log('[VOICE][QUEUE] enqueue called', {
      chunkId: chunk.id,
      isFinal: chunk.isFinal,
      currentQueueLength: this.chunks.length,
    });

    // Avoid duplicates
    if (this.chunks.some((c) => c.id === chunk.id)) {
      console.log('[VOICE][QUEUE] skipping duplicate chunk', { chunkId: chunk.id });
      log({
        ts: now(),
        level: 'debug',
        event: 'enqueue_skip_duplicate',
        chunkId: chunk.id,
        queueSize: this.length,
      });
      return;
    }
    this.chunks.push(chunk);
    // Sort by sequence number for correct ordering
    this.chunks.sort((a, b) => a.sequenceNumber - b.sequenceNumber);

    log({
      ts: now(),
      level: 'info',
      event: 'chunk_enqueued',
      chunkId: chunk.id,
      sequenceNumber: chunk.sequenceNumber,
      queueSize: this.length,
      remaining: this.remaining,
      isFinal: chunk.isFinal,
      durationMs: chunk.durationMs,
    });
  }

  current(): AudioChunk | null {
    return this.chunks[this.currentIndex] ?? null;
  }

  peek(offset: number = 0): AudioChunk | null {
    return this.chunks[this.currentIndex + offset] ?? null;
  }

  advance(): AudioChunk | null {
    const previousChunk = this.current();
    const previousIndex = this.currentIndex;

    if (this.currentIndex < this.chunks.length - 1) {
      this.currentIndex++;
      this.currentPositionMs = 0;

      log({
        ts: now(),
        level: 'info',
        event: 'chunk_advanced',
        chunkId: previousChunk?.id ?? null,
        nextChunkId: this.current()?.id ?? null,
        queueSize: this.length,
        remaining: this.remaining,
      });

      return this.current();
    }

    log({
      ts: now(),
      level: 'debug',
      event: 'advance_waiting',
      queueSize: this.length,
      remaining: this.remaining,
      isComplete: this.isComplete(),
    });

    return null;
  }

  updatePosition(ms: number): void {
    this.currentPositionMs = ms;
  }

  createBargeInContext(): BargeInContext {
    const context: BargeInContext = {
      preservedQueue: [...this.chunks],
      interruptedChunkId: this.current()?.id ?? null,
      interruptedPositionMs: this.currentPositionMs,
      timestamp: Date.now(),
    };

    log({
      ts: now(),
      level: 'info',
      event: 'barge_in_context_created',
      chunkId: context.interruptedChunkId,
      positionMs: context.interruptedPositionMs,
      preservedQueueSize: context.preservedQueue.length,
    });

    return context;
  }

  restoreFromContext(context: BargeInContext): void {
    const previousSize = this.chunks.length;
    this.chunks = [...context.preservedQueue];

    if (context.interruptedChunkId) {
      const index = this.chunks.findIndex((c) => c.id === context.interruptedChunkId);
      if (index >= 0) {
        this.currentIndex = index;
        this.currentPositionMs = context.interruptedPositionMs;

        log({
          ts: now(),
          level: 'info',
          event: 'barge_in_queue_restored',
          chunkId: context.interruptedChunkId,
          positionMs: context.interruptedPositionMs,
          restoredQueueSize: this.chunks.length,
          previousQueueSize: previousSize,
        });

        return;
      }
    }

    this.currentIndex = 0;
    this.currentPositionMs = 0;

    log({
      ts: now(),
      level: 'info',
      event: 'barge_in_queue_reset',
      restoredQueueSize: this.chunks.length,
      previousQueueSize: previousSize,
    });
  }

  clear(): void {
    const clearedSize = this.chunks.length;

    this.chunks = [];
    this.currentIndex = 0;
    this.currentPositionMs = 0;
    this.hasLoggedCompletion = false;

    log({
      ts: now(),
      level: 'info',
      event: 'queue_cleared',
      clearedSize,
    });
  }

  hasMore(): boolean {
    return this.currentIndex < this.chunks.length;
  }

  isComplete(): boolean {
    const lastChunk = this.chunks[this.chunks.length - 1];
    // Check if we're at or past the last chunk AND the last chunk is marked final
    const complete = this.currentIndex >= this.chunks.length - 1 && lastChunk?.isFinal === true;

    if (complete && !this.hasLoggedCompletion) {
      this.hasLoggedCompletion = true;
      log({
        ts: now(),
        level: 'info',
        event: 'playback_complete',
        totalChunks: this.chunks.length,
        queueSize: this.length,
      });
    }

    return complete;
  }

  get length(): number {
    return this.chunks.length;
  }

  get remaining(): number {
    return Math.max(0, this.chunks.length - this.currentIndex);
  }

  get isEmpty(): boolean {
    return this.chunks.length === 0;
  }

  getResumeInfo(): { chunkId: string | null; positionMs: number } {
    return {
      chunkId: this.current()?.id ?? null,
      positionMs: this.currentPositionMs,
    };
  }
}

// voice/state/voice-state-machine.test.ts

import {
  transition,
  StateMachineContext,
  TransitionResult,
} from './voice-state-machine';
import { VoiceState, VoiceMode } from '../types';
import { VoiceEvent } from './events';

// ============================================================================
// Test Helpers
// ============================================================================

function createContext(overrides: Partial<StateMachineContext> = {}): StateMachineContext {
  return {
    mode: 'auto',
    isConnected: true,
    isMuted: false,
    bargeInContext: null,
    ...overrides,
  };
}

function expectTransition(
  state: VoiceState,
  context: StateMachineContext,
  event: VoiceEvent,
  expected: { newState: VoiceState; actionTypes: string[] }
): void {
  const result = transition(state, context, event);
  expect(result.newState).toBe(expected.newState);
  const actualActionTypes = result.actions.map((a) => a.type);
  expect(actualActionTypes).toEqual(expected.actionTypes);
}

function expectNoTransition(
  state: VoiceState,
  context: StateMachineContext,
  event: VoiceEvent
): void {
  const result = transition(state, context, event);
  expect(result.newState).toBe(state);
  expect(result.actions).toHaveLength(0);
}

// ============================================================================
// AUTO MODE TESTS
// ============================================================================

describe('Auto Mode - State Machine', () => {
  describe('idle state', () => {
    it('should transition to listening on CONNECTED when not muted', () => {
      const ctx = createContext({ mode: 'auto', isConnected: true, isMuted: false });
      const event: VoiceEvent = { type: 'CONNECTED' };
      const result = transition('idle', ctx, event);

      expect(result.newState).toBe('listening');
      expect(result.actions.map((a) => a.type)).toContain('START_VAD');
      expect(result.actions.map((a) => a.type)).toContain('UPDATE_STORE_STATE');
    });

    it('should transition to listening on UNMUTED when connected', () => {
      const ctx = createContext({ mode: 'auto', isConnected: true, isMuted: false });
      const event: VoiceEvent = { type: 'UNMUTED' };
      const result = transition('idle', ctx, event);

      expect(result.newState).toBe('listening');
      expect(result.actions.map((a) => a.type)).toContain('START_VAD');
    });

    it('should stay idle on CONNECTED when muted', () => {
      const ctx = createContext({ mode: 'auto', isConnected: true, isMuted: true });
      const event: VoiceEvent = { type: 'CONNECTED' };
      const result = transition('idle', ctx, event);

      expect(result.newState).toBe('idle');
      expect(result.actions).toHaveLength(0);
    });

    it('should transition to playing on TTS_CHUNK_RECEIVED', () => {
      const ctx = createContext({ mode: 'auto', isConnected: true, isMuted: false });
      const event: VoiceEvent = {
        type: 'TTS_CHUNK_RECEIVED',
        chunk: {
          id: 'chunk-1',
          data: 'base64data',
          format: 'mp3',
          isFinal: false,
          durationMs: 1000,
          sequenceNumber: 0,
          responseId: 'resp-1',
        },
      };
      const result = transition('idle', ctx, event);

      expect(result.newState).toBe('playing');
      expect(result.actions.map((a) => a.type)).toContain('CLEAR_QUEUE');
      expect(result.actions.map((a) => a.type)).toContain('ENQUEUE_CHUNK');
      expect(result.actions.map((a) => a.type)).toContain('START_VAD'); // For barge-in
      expect(result.actions.map((a) => a.type)).toContain('START_PLAYBACK');
    });
  });

  describe('listening state', () => {
    it('should transition to speech_detected on VAD_SPEECH_START', () => {
      const ctx = createContext({ mode: 'auto', isConnected: true, isMuted: false });
      const event: VoiceEvent = { type: 'VAD_SPEECH_START' };
      const result = transition('listening', ctx, event);

      expect(result.newState).toBe('speech_detected');
      expect(result.actions.map((a) => a.type)).toContain('UPDATE_STORE_STATE');
    });

    it('should transition to idle on MUTED', () => {
      const ctx = createContext({ mode: 'auto', isConnected: true, isMuted: false });
      const event: VoiceEvent = { type: 'MUTED' };
      const result = transition('listening', ctx, event);

      expect(result.newState).toBe('idle');
      expect(result.actions.map((a) => a.type)).toContain('STOP_VAD');
      expect(result.actions.map((a) => a.type)).toContain('UPDATE_STORE_STATE');
    });
  });

  describe('speech_detected state', () => {
    it('should transition to processing on VAD_SPEECH_END with valid audio', () => {
      const ctx = createContext({ mode: 'auto', isConnected: true, isMuted: false });
      const event: VoiceEvent = {
        type: 'VAD_SPEECH_END',
        audio: { base64: 'a'.repeat(150), format: 'webm' },
      };
      const result = transition('speech_detected', ctx, event);

      expect(result.newState).toBe('processing');
      expect(result.actions.map((a) => a.type)).toContain('STOP_VAD');
      expect(result.actions.map((a) => a.type)).toContain('SEND_AUDIO');
      expect(result.actions.map((a) => a.type)).toContain('UPDATE_STORE_STATE');
    });

    it('should transition back to listening on VAD_SPEECH_END with no audio', () => {
      const ctx = createContext({ mode: 'auto', isConnected: true, isMuted: false });
      const event: VoiceEvent = { type: 'VAD_SPEECH_END', audio: null };
      const result = transition('speech_detected', ctx, event);

      expect(result.newState).toBe('listening');
    });

    it('should transition to processing on MUTED (mute-to-send)', () => {
      const ctx = createContext({ mode: 'auto', isConnected: true, isMuted: false });
      const event: VoiceEvent = { type: 'MUTED' };
      const result = transition('speech_detected', ctx, event);

      expect(result.newState).toBe('processing');
      expect(result.actions.map((a) => a.type)).toContain('STOP_VAD_AND_SEND');
      expect(result.actions.map((a) => a.type)).toContain('UPDATE_STORE_STATE');
    });
  });

  describe('processing state', () => {
    it('should transition to playing on TTS_CHUNK_RECEIVED', () => {
      const ctx = createContext({ mode: 'auto', isConnected: true, isMuted: false });
      const event: VoiceEvent = {
        type: 'TTS_CHUNK_RECEIVED',
        chunk: {
          id: 'chunk-1',
          data: 'base64data',
          format: 'mp3',
          isFinal: true,
          durationMs: 1000,
          sequenceNumber: 0,
          responseId: 'resp-1',
        },
      };
      const result = transition('processing', ctx, event);

      expect(result.newState).toBe('playing');
      expect(result.actions.map((a) => a.type)).toContain('START_VAD'); // For barge-in
    });

    it('should transition to playing on STT_RESULT with hasContent=false and bargeInContext', () => {
      const ctx = createContext({
        mode: 'auto',
        isConnected: true,
        isMuted: false,
        bargeInContext: {
          preservedQueue: [],
          interruptedChunkId: 'chunk-1',
          interruptedPositionMs: 500,
          timestamp: Date.now(),
        },
      });
      const event: VoiceEvent = { type: 'STT_RESULT', hasContent: false };
      const result = transition('processing', ctx, event);

      expect(result.newState).toBe('playing');
      expect(result.actions.map((a) => a.type)).toContain('RESTORE_QUEUE');
      expect(result.actions.map((a) => a.type)).toContain('START_PLAYBACK');
    });

    it('should transition to listening on STT_RESULT with no content and no barge-in', () => {
      const ctx = createContext({ mode: 'auto', isConnected: true, isMuted: false });
      const event: VoiceEvent = { type: 'STT_RESULT', hasContent: false };
      const result = transition('processing', ctx, event);

      expect(result.newState).toBe('listening');
      expect(result.actions.map((a) => a.type)).toContain('START_VAD');
    });
  });

  describe('playing state', () => {
    it('should transition to barge_in on BARGE_IN_START', () => {
      const ctx = createContext({
        mode: 'auto',
        isConnected: true,
        isMuted: false,
        bargeInContext: {
          preservedQueue: [],
          interruptedChunkId: 'chunk-1',
          interruptedPositionMs: 500,
          timestamp: Date.now(),
        },
      });
      const event: VoiceEvent = { type: 'BARGE_IN_START', context: ctx.bargeInContext! };
      const result = transition('playing', ctx, event);

      expect(result.newState).toBe('barge_in');
      expect(result.actions.map((a) => a.type)).toContain('PAUSE_PLAYBACK');
      expect(result.actions.map((a) => a.type)).toContain('UPDATE_STORE_STATE');
    });

    it('should stay in playing on VAD_SPEECH_START (wait for context)', () => {
      const ctx = createContext({ mode: 'auto', isConnected: true, isMuted: false });
      const event: VoiceEvent = { type: 'VAD_SPEECH_START' };
      const result = transition('playing', ctx, event);

      expect(result.newState).toBe('playing');
      expect(result.actions).toHaveLength(0);
    });

    it('should transition to listening on PLAYBACK_ALL_COMPLETE when connected and not muted', () => {
      const ctx = createContext({ mode: 'auto', isConnected: true, isMuted: false });
      const event: VoiceEvent = { type: 'PLAYBACK_ALL_COMPLETE' };
      const result = transition('playing', ctx, event);

      expect(result.newState).toBe('listening');
      expect(result.actions.map((a) => a.type)).toContain('CLEAR_QUEUE');
    });

    it('should transition to idle on PLAYBACK_ALL_COMPLETE when muted', () => {
      const ctx = createContext({ mode: 'auto', isConnected: true, isMuted: true });
      const event: VoiceEvent = { type: 'PLAYBACK_ALL_COMPLETE' };
      const result = transition('playing', ctx, event);

      expect(result.newState).toBe('idle');
      expect(result.actions.map((a) => a.type)).toContain('STOP_VAD');
      expect(result.actions.map((a) => a.type)).toContain('CLEAR_QUEUE');
    });

    it('should stop VAD on MUTED but keep playing', () => {
      const ctx = createContext({ mode: 'auto', isConnected: true, isMuted: false });
      const event: VoiceEvent = { type: 'MUTED' };
      const result = transition('playing', ctx, event);

      expect(result.newState).toBe('playing');
      expect(result.actions.map((a) => a.type)).toContain('STOP_VAD');
    });

    it('should start VAD on UNMUTED when connected', () => {
      const ctx = createContext({ mode: 'auto', isConnected: true, isMuted: true });
      const event: VoiceEvent = { type: 'UNMUTED' };
      const result = transition('playing', ctx, event);

      expect(result.newState).toBe('playing');
      expect(result.actions.map((a) => a.type)).toContain('START_VAD');
    });
  });

  describe('barge_in state', () => {
    it('should transition to processing on BARGE_IN_SPEECH_END with valid audio', () => {
      const ctx = createContext({
        mode: 'auto',
        isConnected: true,
        isMuted: false,
        bargeInContext: {
          preservedQueue: [],
          interruptedChunkId: 'chunk-1',
          interruptedPositionMs: 500,
          timestamp: Date.now(),
        },
      });
      const event: VoiceEvent = {
        type: 'BARGE_IN_SPEECH_END',
        audio: { base64: 'a'.repeat(150), format: 'webm' },
      };
      const result = transition('barge_in', ctx, event);

      expect(result.newState).toBe('processing');
      expect(result.actions.map((a) => a.type)).toContain('STOP_VAD'); // Mic muted
      expect(result.actions.map((a) => a.type)).toContain('STOP_PLAYBACK');
      expect(result.actions.map((a) => a.type)).toContain('CLEAR_QUEUE');
      expect(result.actions.map((a) => a.type)).toContain('SEND_AUDIO');
    });

    it('should transition to playing on BARGE_IN_SPEECH_END with no audio', () => {
      const ctx = createContext({ mode: 'auto', isConnected: true, isMuted: false });
      const event: VoiceEvent = { type: 'BARGE_IN_SPEECH_END', audio: null };
      const result = transition('barge_in', ctx, event);

      expect(result.newState).toBe('playing');
      expect(result.actions.map((a) => a.type)).toContain('START_VAD'); // Mic listens again
      expect(result.actions.map((a) => a.type)).toContain('RESUME_PLAYBACK');
    });

    it('should transition to playing on BARGE_IN_STT_EMPTY', () => {
      const ctx = createContext({ mode: 'auto', isConnected: true, isMuted: false });
      const event: VoiceEvent = { type: 'BARGE_IN_STT_EMPTY' };
      const result = transition('barge_in', ctx, event);

      expect(result.newState).toBe('playing');
      expect(result.actions.map((a) => a.type)).toContain('START_VAD');
      expect(result.actions.map((a) => a.type)).toContain('RESUME_PLAYBACK');
    });

    it('should transition to processing on BARGE_IN_STT_CONTENT', () => {
      const ctx = createContext({
        mode: 'auto',
        isConnected: true,
        isMuted: false,
        bargeInContext: {
          preservedQueue: [],
          interruptedChunkId: 'chunk-1',
          interruptedPositionMs: 500,
          timestamp: Date.now(),
        },
      });
      const event: VoiceEvent = { type: 'BARGE_IN_STT_CONTENT' };
      const result = transition('barge_in', ctx, event);

      expect(result.newState).toBe('processing');
      expect(result.actions.map((a) => a.type)).toContain('STOP_VAD');
      expect(result.actions.map((a) => a.type)).toContain('STOP_PLAYBACK');
      expect(result.actions.map((a) => a.type)).toContain('CLEAR_QUEUE');
      expect(result.actions.map((a) => a.type)).toContain('CLEAR_BARGE_IN_CONTEXT');
    });

    it('should transition to playing on MUTED (cancel barge-in, resume playback)', () => {
      const ctx = createContext({ mode: 'auto', isConnected: true, isMuted: false });
      const event: VoiceEvent = { type: 'MUTED' };
      const result = transition('barge_in', ctx, event);

      expect(result.newState).toBe('playing');
      expect(result.actions.map((a) => a.type)).toContain('STOP_VAD');
      expect(result.actions.map((a) => a.type)).toContain('RESUME_PLAYBACK');
    });
  });
});

// ============================================================================
// MANUAL MODE TESTS
// ============================================================================

describe('Manual Mode - State Machine', () => {
  describe('idle state', () => {
    it('should transition to recording on RECORD_BUTTON_PRESSED when connected and not muted', () => {
      const ctx = createContext({ mode: 'manual', isConnected: true, isMuted: false });
      const event: VoiceEvent = { type: 'RECORD_BUTTON_PRESSED' };
      const result = transition('idle', ctx, event);

      expect(result.newState).toBe('recording');
      expect(result.actions.map((a) => a.type)).toContain('START_RECORDING');
      expect(result.actions.map((a) => a.type)).toContain('UPDATE_STORE_STATE');
    });

    it('should stay idle on RECORD_BUTTON_PRESSED when not connected', () => {
      const ctx = createContext({ mode: 'manual', isConnected: false, isMuted: false });
      const event: VoiceEvent = { type: 'RECORD_BUTTON_PRESSED' };
      const result = transition('idle', ctx, event);

      expect(result.newState).toBe('idle');
      expect(result.actions.map((a) => a.type)).toContain('NOTIFY');
    });

    it('should stay idle on RECORD_BUTTON_PRESSED when muted', () => {
      const ctx = createContext({ mode: 'manual', isConnected: true, isMuted: true });
      const event: VoiceEvent = { type: 'RECORD_BUTTON_PRESSED' };
      const result = transition('idle', ctx, event);

      expect(result.newState).toBe('idle');
      expect(result.actions.map((a) => a.type)).toContain('NOTIFY');
    });
  });

  describe('recording state', () => {
    it('should transition to processing on RECORD_BUTTON_RELEASED with valid audio', () => {
      const ctx = createContext({ mode: 'manual', isConnected: true, isMuted: false });
      const event: VoiceEvent = {
        type: 'RECORD_BUTTON_RELEASED',
        audio: { base64: 'a'.repeat(150), format: 'webm' },
      };
      const result = transition('recording', ctx, event);

      expect(result.newState).toBe('processing');
      expect(result.actions.map((a) => a.type)).toContain('STOP_RECORDING');
      expect(result.actions.map((a) => a.type)).toContain('SEND_AUDIO');
      expect(result.actions.map((a) => a.type)).toContain('UPDATE_STORE_STATE');
    });

    it('should transition to idle on RECORD_BUTTON_RELEASED with no audio', () => {
      const ctx = createContext({ mode: 'manual', isConnected: true, isMuted: false });
      const event: VoiceEvent = { type: 'RECORD_BUTTON_RELEASED', audio: null };
      const result = transition('recording', ctx, event);

      expect(result.newState).toBe('idle');
      expect(result.actions.map((a) => a.type)).toContain('STOP_RECORDING');
      expect(result.actions.map((a) => a.type)).toContain('CANCEL_AUDIO');
      expect(result.actions.map((a) => a.type)).toContain('NOTIFY');
    });

    it('should stay in recording on MUTED (application must handle audio send)', () => {
      const ctx = createContext({ mode: 'manual', isConnected: true, isMuted: false });
      const event: VoiceEvent = { type: 'MUTED' };
      const result = transition('recording', ctx, event);

      expect(result.newState).toBe('recording');
      expect(result.actions.map((a) => a.type)).toContain('STOP_RECORDING');
      // Note: Application is responsible for handling the audio send
    });
  });

  describe('processing state', () => {
    it('should transition to playing on TTS_CHUNK_RECEIVED', () => {
      const ctx = createContext({ mode: 'manual', isConnected: true, isMuted: false });
      const event: VoiceEvent = {
        type: 'TTS_CHUNK_RECEIVED',
        chunk: {
          id: 'chunk-1',
          data: 'base64data',
          format: 'mp3',
          isFinal: true,
          durationMs: 1000,
          sequenceNumber: 0,
          responseId: 'resp-1',
        },
      };
      const result = transition('processing', ctx, event);

      expect(result.newState).toBe('playing');
      expect(result.actions.map((a) => a.type)).toContain('START_PLAYBACK');
    });

    it('should transition to idle on STT_RESULT with no TTS', () => {
      const ctx = createContext({ mode: 'manual', isConnected: true, isMuted: false });
      const event: VoiceEvent = { type: 'STT_RESULT', hasContent: false };
      const result = transition('processing', ctx, event);

      expect(result.newState).toBe('idle');
      expect(result.actions.map((a) => a.type)).toContain('UPDATE_STORE_STATE');
    });
  });

  describe('playing state', () => {
    it('should transition to idle on PLAYBACK_ALL_COMPLETE', () => {
      const ctx = createContext({ mode: 'manual', isConnected: true, isMuted: false });
      const event: VoiceEvent = { type: 'PLAYBACK_ALL_COMPLETE' };
      const result = transition('playing', ctx, event);

      expect(result.newState).toBe('idle');
    });

    it('should transition to recording on RECORD_BUTTON_PRESSED', () => {
      const ctx = createContext({ mode: 'manual', isConnected: true, isMuted: false });
      const event: VoiceEvent = { type: 'RECORD_BUTTON_PRESSED' };
      const result = transition('playing', ctx, event);

      expect(result.newState).toBe('recording');
      expect(result.actions.map((a) => a.type)).toContain('STOP_PLAYBACK');
      expect(result.actions.map((a) => a.type)).toContain('CLEAR_QUEUE');
      expect(result.actions.map((a) => a.type)).toContain('START_RECORDING');
    });

    it('should queue new TTS chunks while playing', () => {
      const ctx = createContext({ mode: 'manual', isConnected: true, isMuted: false });
      const event: VoiceEvent = {
        type: 'TTS_CHUNK_RECEIVED',
        chunk: {
          id: 'chunk-2',
          data: 'base64data',
          format: 'mp3',
          isFinal: false,
          durationMs: 1000,
          sequenceNumber: 1,
          responseId: 'resp-1',
        },
      };
      const result = transition('playing', ctx, event);

      expect(result.newState).toBe('playing');
      expect(result.actions.map((a) => a.type)).toContain('ENQUEUE_CHUNK');
    });
  });
});

// ============================================================================
// GLOBAL EVENTS TESTS
// ============================================================================

describe('Global Events', () => {
  describe('DISCONNECTED', () => {
    it('should reset to idle from any state', () => {
      const states: VoiceState[] = ['idle', 'listening', 'speech_detected', 'processing', 'playing', 'barge_in'];
      const event: VoiceEvent = { type: 'DISCONNECTED' };

      states.forEach((state) => {
        const ctx = createContext({ isConnected: true });
        const result = transition(state, ctx, event);

        expect(result.newState).toBe('idle');
        expect(result.actions.map((a) => a.type)).toContain('STOP_VAD');
        expect(result.actions.map((a) => a.type)).toContain('STOP_PLAYBACK');
        expect(result.actions.map((a) => a.type)).toContain('CLEAR_QUEUE');
      });
    });
  });

  describe('MODE_CHANGED', () => {
    it('should reset to idle from any state', () => {
      const states: VoiceState[] = ['idle', 'listening', 'speech_detected', 'processing', 'playing', 'barge_in'];
      const event: VoiceEvent = { type: 'MODE_CHANGED', mode: 'manual' };

      states.forEach((state) => {
        const ctx = createContext({ mode: 'auto', isConnected: true });
        const result = transition(state, ctx, event);

        expect(result.newState).toBe('idle');
        expect(result.actions.map((a) => a.type)).toContain('STOP_VAD');
        expect(result.actions.map((a) => a.type)).toContain('STOP_PLAYBACK');
        expect(result.actions.map((a) => a.type)).toContain('CLEAR_QUEUE');
      });
    });
  });

  describe('PIPELINE_CANCELLED', () => {
    it('should resume playback from barge_in', () => {
      const ctx = createContext({ mode: 'auto', isConnected: true, isMuted: false });
      const event: VoiceEvent = { type: 'PIPELINE_CANCELLED' };
      const result = transition('barge_in', ctx, event);

      expect(result.newState).toBe('playing');
      expect(result.actions.map((a) => a.type)).toContain('RESUME_PLAYBACK');
    });

    it('should go to listening from processing when connected', () => {
      const ctx = createContext({ mode: 'auto', isConnected: true, isMuted: false });
      const event: VoiceEvent = { type: 'PIPELINE_CANCELLED' };
      const result = transition('processing', ctx, event);

      expect(result.newState).toBe('listening');
      expect(result.actions.map((a) => a.type)).toContain('START_VAD');
    });

    it('should go to idle from processing when muted', () => {
      const ctx = createContext({ mode: 'auto', isConnected: true, isMuted: true });
      const event: VoiceEvent = { type: 'PIPELINE_CANCELLED' };
      const result = transition('processing', ctx, event);

      expect(result.newState).toBe('idle');
    });
  });
});

// ============================================================================
// EDGE CASES AND BOUNDARY CONDITIONS
// ============================================================================

describe('Edge Cases', () => {
  describe('Unknown events', () => {
    it('should preserve current state for unrecognized events', () => {
      const ctx = createContext({ mode: 'auto', isConnected: true, isMuted: false });
      // Use a valid event type but test that unknown state/event combos are handled
      const event = { type: 'VAD_SPEECH_START' as const };
      // This should still work because VAD_SPEECH_START is handled in some states
      const result = transition('idle', ctx, event);

      // In idle state, VAD_SPEECH_START is not handled, should stay idle
      expect(result.newState).toBe('idle');
      expect(result.actions).toHaveLength(0);
    });
  });

  describe('Invalid states for mode', () => {
    it('should reset to idle if recording state occurs in auto mode', () => {
      const ctx = createContext({ mode: 'auto', isConnected: true, isMuted: false });
      const event = { type: 'VAD_SPEECH_START' as const };
      const result = transition('recording', ctx, event);

      expect(result.newState).toBe('idle');
      expect(result.actions.map((a) => a.type)).toContain('UPDATE_STORE_STATE');
    });

    it('should reset to idle if listening state occurs in manual mode', () => {
      const ctx = createContext({ mode: 'manual', isConnected: true, isMuted: false });
      const event = { type: 'RECORD_BUTTON_PRESSED' as const };
      const result = transition('listening', ctx, event);

      expect(result.newState).toBe('idle');
    });
  });

  describe('Queue clearing scenarios', () => {
    it('should clear queue on DISCONNECTED', () => {
      const ctx = createContext({ mode: 'auto', isConnected: true, isMuted: false });
      const event: VoiceEvent = { type: 'DISCONNECTED' };
      const result = transition('playing', ctx, event);

      expect(result.actions.map((a) => a.type)).toContain('CLEAR_QUEUE');
    });

    it('should clear queue on MODE_CHANGED', () => {
      const ctx = createContext({ mode: 'auto', isConnected: true, isMuted: false });
      const event: VoiceEvent = { type: 'MODE_CHANGED', mode: 'manual' };
      const result = transition('playing', ctx, event);

      expect(result.actions.map((a) => a.type)).toContain('CLEAR_QUEUE');
    });

    it('should clear queue on TTS_CHUNK_RECEIVED in idle state', () => {
      const ctx = createContext({ mode: 'auto', isConnected: true, isMuted: false });
      const event: VoiceEvent = {
        type: 'TTS_CHUNK_RECEIVED',
        chunk: {
          id: 'chunk-1',
          data: 'base64data',
          format: 'mp3',
          isFinal: true,
          durationMs: 1000,
          sequenceNumber: 0,
          responseId: 'resp-1',
        },
      };
      const result = transition('idle', ctx, event);

      expect(result.actions.map((a) => a.type)).toContain('CLEAR_QUEUE');
    });
  });
});

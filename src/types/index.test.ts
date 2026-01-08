// voice/types/index.test.ts

import { shouldVADBeActive, isValidStateForMode, VoiceError, VoiceErrorCode, VoiceState, VoiceMode, VoiceIconState, PipelineStageInfo } from './index';

// ============================================================================
// shouldVADBeActive Tests
// ============================================================================

describe('shouldVADBeActive', () => {
  describe('manual mode', () => {
    it('should return false for all states in manual mode', () => {
      const states: VoiceState[] = ['idle', 'listening', 'speech_detected', 'recording', 'processing', 'playing', 'barge_in'];

      states.forEach((state) => {
        expect(shouldVADBeActive(state, 'manual')).toBe(false);
      });
    });
  });

  describe('auto mode - VAD should be active', () => {
    it('should return true for listening', () => {
      expect(shouldVADBeActive('listening', 'auto')).toBe(true);
    });

    it('should return true for speech_detected', () => {
      expect(shouldVADBeActive('speech_detected', 'auto')).toBe(true);
    });

    it('should return true for playing (barge-in capability)', () => {
      expect(shouldVADBeActive('playing', 'auto')).toBe(true);
    });

    it('should return true for barge_in', () => {
      expect(shouldVADBeActive('barge_in', 'auto')).toBe(true);
    });
  });

  describe('auto mode - VAD should not be active', () => {
    it('should return false for idle', () => {
      expect(shouldVADBeActive('idle', 'auto')).toBe(false);
    });

    it('should return false for processing', () => {
      expect(shouldVADBeActive('processing', 'auto')).toBe(false);
    });

    it('should return false for recording (manual-only state)', () => {
      expect(shouldVADBeActive('recording', 'auto')).toBe(false);
    });
  });
});

// ============================================================================
// isValidStateForMode Tests
// ============================================================================

describe('isValidStateForMode', () => {
  describe('manual mode', () => {
    it('should return true for idle', () => {
      expect(isValidStateForMode('idle', 'manual')).toBe(true);
    });

    it('should return true for recording', () => {
      expect(isValidStateForMode('recording', 'manual')).toBe(true);
    });

    it('should return true for processing', () => {
      expect(isValidStateForMode('processing', 'manual')).toBe(true);
    });

    it('should return true for playing', () => {
      expect(isValidStateForMode('playing', 'manual')).toBe(true);
    });

    it('should return false for listening (auto-only)', () => {
      expect(isValidStateForMode('listening', 'manual')).toBe(false);
    });

    it('should return false for speech_detected (auto-only)', () => {
      expect(isValidStateForMode('speech_detected', 'manual')).toBe(false);
    });

    it('should return false for barge_in (auto-only)', () => {
      expect(isValidStateForMode('barge_in', 'manual')).toBe(false);
    });
  });

  describe('auto mode', () => {
    it('should return true for idle', () => {
      expect(isValidStateForMode('idle', 'auto')).toBe(true);
    });

    it('should return true for listening', () => {
      expect(isValidStateForMode('listening', 'auto')).toBe(true);
    });

    it('should return true for speech_detected', () => {
      expect(isValidStateForMode('speech_detected', 'auto')).toBe(true);
    });

    it('should return true for processing', () => {
      expect(isValidStateForMode('processing', 'auto')).toBe(true);
    });

    it('should return true for playing', () => {
      expect(isValidStateForMode('playing', 'auto')).toBe(true);
    });

    it('should return true for barge_in', () => {
      expect(isValidStateForMode('barge_in', 'auto')).toBe(true);
    });

    it('should return false for recording (manual-only)', () => {
      expect(isValidStateForMode('recording', 'auto')).toBe(false);
    });
  });
});

// ============================================================================
// VoiceError Tests
// ============================================================================

describe('VoiceError', () => {
  it('should create error with code and default recoverable', () => {
    const error = new VoiceError('Test error', 'NOT_CONNECTED');

    expect(error.message).toBe('Test error');
    expect(error.code).toBe('NOT_CONNECTED');
    expect(error.recoverable).toBe(true);
    expect(error.name).toBe('VoiceError');
  });

  it('should create error with custom recoverable value', () => {
    const error = new VoiceError('Test error', 'VAD_FAILED', false);

    expect(error.recoverable).toBe(false);
  });

  it('should include metadata', () => {
    const metadata = { attempts: 3, lastAttempt: Date.now() };
    const error = new VoiceError('Test error', 'UNKNOWN', true, metadata);

    expect(error.metadata).toEqual(metadata);
  });

  it('should be instance of Error', () => {
    const error = new VoiceError('Test error', 'NOT_CONNECTED');

    expect(error instanceof Error).toBe(true);
    expect(error instanceof VoiceError).toBe(true);
  });

  it('should have stack trace', () => {
    const error = new VoiceError('Test error', 'NOT_CONNECTED');

    expect(error.stack).toBeDefined();
  });

  describe('Error codes', () => {
    const errorCodes: VoiceErrorCode[] = [
      'NOT_CONNECTED',
      'AUDIO_CONTEXT_LOCKED',
      'VAD_FAILED',
      'RECORDING_FAILED',
      'PLAYBACK_FAILED',
      'INVALID_STATE',
      'UNKNOWN',
    ];

    errorCodes.forEach((code) => {
      it(`should create error with code ${code}`, () => {
        const error = new VoiceError(`Error: ${code}`, code);

        expect(error.code).toBe(code);
      });
    });
  });
});

// ============================================================================
// Type Compatibility Tests
// ============================================================================

describe('Type compatibility', () => {
  describe('VoiceMode', () => {
    it('should accept auto mode', () => {
      const mode: VoiceMode = 'auto';
      expect(mode).toBe('auto');
    });

    it('should accept manual mode', () => {
      const mode: VoiceMode = 'manual';
      expect(mode).toBe('manual');
    });
  });

  describe('VoiceState', () => {
    const states: VoiceState[] = [
      'idle',
      'listening',
      'speech_detected',
      'recording',
      'processing',
      'playing',
      'barge_in',
    ];

    states.forEach((state) => {
      it(`should accept state: ${state}`, () => {
        const s: VoiceState = state;
        expect(s).toBe(state);
      });
    });
  });

  describe('VoiceIconState', () => {
    const iconStates: VoiceIconState[] = [
      'idle',
      'listening',
      'recording',
      'processing',
      'speaking',
      'muted',
    ];

    iconStates.forEach((iconState) => {
      it(`should accept icon state: ${iconState}`, () => {
        const s: VoiceIconState = iconState;
        expect(s).toBe(iconState);
      });
    });
  });
});

// ============================================================================
// Type Predicate Tests
// ============================================================================

describe('Type predicates consistency', () => {
  describe('VAD activity and mode validity', () => {
    const allStates: VoiceState[] = ['idle', 'listening', 'speech_detected', 'recording', 'processing', 'playing', 'barge_in'];

    it('should have consistent behavior between shouldVADBeActive and isValidStateForMode', () => {
      allStates.forEach((state) => {
        // For auto mode:
        // - If VAD should be active, state should be valid
        // - If VAD should not be active, state might still be valid (processing)
        if (shouldVADBeActive(state, 'auto')) {
          expect(isValidStateForMode(state, 'auto')).toBe(true);
        }

        // For manual mode:
        // - VAD should never be active
        expect(shouldVADBeActive(state, 'manual')).toBe(false);
      });
    });

    it('should have consistent behavior for manual mode validity', () => {
      const manualValidStates: VoiceState[] = ['idle', 'recording', 'processing', 'playing'];
      const manualInvalidStates: VoiceState[] = ['listening', 'speech_detected', 'barge_in'];

      manualValidStates.forEach((state) => {
        expect(isValidStateForMode(state, 'manual')).toBe(true);
      });

      manualInvalidStates.forEach((state) => {
        expect(isValidStateForMode(state, 'manual')).toBe(false);
      });
    });
  });
});

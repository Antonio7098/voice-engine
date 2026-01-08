// voice/utils/mappers.test.ts

import {
  mapVoiceStateToIconState,
  buildPipelineStages,
  getLlmStatus,
} from './mappers';
import { VoiceState, VoiceIconState, PipelineStageInfo } from '../types';

// ============================================================================
// mapVoiceStateToIconState Tests
// ============================================================================

describe('mapVoiceStateToIconState', () => {
  describe('when muted', () => {
    it('should return muted regardless of state', () => {
      const states: VoiceState[] = ['idle', 'listening', 'speech_detected', 'recording', 'processing', 'playing', 'barge_in'];

      states.forEach((state) => {
        expect(mapVoiceStateToIconState(state, true)).toBe('muted');
      });
    });
  });

  describe('when not muted - auto mode states', () => {
    it('should map idle to idle', () => {
      expect(mapVoiceStateToIconState('idle', false)).toBe('idle');
    });

    it('should map listening to listening', () => {
      expect(mapVoiceStateToIconState('listening', false)).toBe('listening');
    });

    it('should map speech_detected to listening', () => {
      expect(mapVoiceStateToIconState('speech_detected', false)).toBe('listening');
    });

    it('should map processing to processing', () => {
      expect(mapVoiceStateToIconState('processing', false)).toBe('processing');
    });

    it('should map playing to speaking', () => {
      expect(mapVoiceStateToIconState('playing', false)).toBe('speaking');
    });

    it('should map barge_in to listening', () => {
      expect(mapVoiceStateToIconState('barge_in', false)).toBe('listening');
    });
  });

  describe('when not muted - manual mode states', () => {
    it('should map idle to idle', () => {
      expect(mapVoiceStateToIconState('idle', false)).toBe('idle');
    });

    it('should map recording to recording', () => {
      expect(mapVoiceStateToIconState('recording', false)).toBe('recording');
    });

    it('should map processing to processing', () => {
      expect(mapVoiceStateToIconState('processing', false)).toBe('processing');
    });

    it('should map playing to speaking', () => {
      expect(mapVoiceStateToIconState('playing', false)).toBe('speaking');
    });
  });
});

// ============================================================================
// buildPipelineStages Tests
// ============================================================================

describe('buildPipelineStages', () => {
  const expectedStages: PipelineStageInfo[] = [
    { stage: 'recording', status: 'idle' },
    { stage: 'stt', status: 'idle' },
    { stage: 'triage', status: 'idle' },
    { stage: 'assessment', status: 'idle' },
    { stage: 'tts', status: 'idle' },
  ];

  describe('idle state', () => {
    it('should return all idle stages', () => {
      const stages = buildPipelineStages('idle');

      expect(stages).toEqual(expectedStages);
    });
  });

  describe('listening state', () => {
    it('should return all idle stages', () => {
      const stages = buildPipelineStages('listening');

      expect(stages).toEqual(expectedStages);
    });
  });

  describe('speech_detected state', () => {
    it('should mark recording as active', () => {
      const stages = buildPipelineStages('speech_detected');

      expect(stages[0]).toEqual({ stage: 'recording', status: 'active' });
      expect(stages[1]).toEqual({ stage: 'stt', status: 'idle' });
      expect(stages[2]).toEqual({ stage: 'triage', status: 'idle' });
      expect(stages[3]).toEqual({ stage: 'assessment', status: 'idle' });
      expect(stages[4]).toEqual({ stage: 'tts', status: 'idle' });
    });
  });

  describe('recording state', () => {
    it('should mark recording as active (manual mode)', () => {
      const stages = buildPipelineStages('recording');

      expect(stages[0]).toEqual({ stage: 'recording', status: 'active' });
      expect(stages[1]).toEqual({ stage: 'stt', status: 'idle' });
    });
  });

  describe('barge_in state', () => {
    it('should mark recording as active (capturing speech)', () => {
      const stages = buildPipelineStages('barge_in');

      expect(stages[0]).toEqual({ stage: 'recording', status: 'active' });
      expect(stages[1]).toEqual({ stage: 'stt', status: 'idle' });
    });
  });

  describe('processing state', () => {
    it('should mark recording as complete, STT as active', () => {
      const stages = buildPipelineStages('processing');

      expect(stages[0]).toEqual({ stage: 'recording', status: 'complete' });
      expect(stages[1]).toEqual({ stage: 'stt', status: 'active' });
      expect(stages[2]).toEqual({ stage: 'triage', status: 'idle' });
      expect(stages[3]).toEqual({ stage: 'assessment', status: 'idle' });
      expect(stages[4]).toEqual({ stage: 'tts', status: 'idle' });
    });
  });

  describe('playing state', () => {
    it('should mark all except TTS as complete, TTS as active', () => {
      const stages = buildPipelineStages('playing');

      expect(stages[0]).toEqual({ stage: 'recording', status: 'complete' });
      expect(stages[1]).toEqual({ stage: 'stt', status: 'complete' });
      expect(stages[2]).toEqual({ stage: 'triage', status: 'complete' });
      expect(stages[3]).toEqual({ stage: 'assessment', status: 'complete' });
      expect(stages[4]).toEqual({ stage: 'tts', status: 'active' });
    });
  });
});

// ============================================================================
// getLlmStatus Tests
// ============================================================================

describe('getLlmStatus', () => {
  it('should return null when all stages are idle', () => {
    const stages: PipelineStageInfo[] = [
      { stage: 'recording', status: 'idle' },
      { stage: 'stt', status: 'idle' },
      { stage: 'triage', status: 'idle' },
      { stage: 'assessment', status: 'idle' },
      { stage: 'tts', status: 'idle' },
    ];

    expect(getLlmStatus(stages)).toBeNull();
  });

  it('should return loading when STT is active', () => {
    const stages: PipelineStageInfo[] = [
      { stage: 'recording', status: 'complete' },
      { stage: 'stt', status: 'active' },
      { stage: 'triage', status: 'idle' },
      { stage: 'assessment', status: 'idle' },
      { stage: 'tts', status: 'idle' },
    ];

    expect(getLlmStatus(stages)).toBe('loading');
  });

  it('should return loading when triage is active', () => {
    const stages: PipelineStageInfo[] = [
      { stage: 'recording', status: 'complete' },
      { stage: 'stt', status: 'complete' },
      { stage: 'triage', status: 'active' },
      { stage: 'assessment', status: 'idle' },
      { stage: 'tts', status: 'idle' },
    ];

    expect(getLlmStatus(stages)).toBe('loading');
  });

  it('should return analyzing when assessment is active', () => {
    const stages: PipelineStageInfo[] = [
      { stage: 'recording', status: 'complete' },
      { stage: 'stt', status: 'complete' },
      { stage: 'triage', status: 'complete' },
      { stage: 'assessment', status: 'active' },
      { stage: 'tts', status: 'idle' },
    ];

    expect(getLlmStatus(stages)).toBe('analyzing');
  });

  it('should return null when TTS is active (LLM done)', () => {
    const stages: PipelineStageInfo[] = [
      { stage: 'recording', status: 'complete' },
      { stage: 'stt', status: 'complete' },
      { stage: 'triage', status: 'complete' },
      { stage: 'assessment', status: 'complete' },
      { stage: 'tts', status: 'active' },
    ];

    expect(getLlmStatus(stages)).toBeNull();
  });

  it('should return loading when multiple LLM stages are active', () => {
    const stages: PipelineStageInfo[] = [
      { stage: 'recording', status: 'complete' },
      { stage: 'stt', status: 'complete' },
      { stage: 'triage', status: 'active' },
      { stage: 'assessment', status: 'active' },
      { stage: 'tts', status: 'idle' },
    ];

    // triage is first active LLM stage, so loading
    expect(getLlmStatus(stages)).toBe('loading');
  });
});

// ============================================================================
// Integration Tests
// ============================================================================

describe('Mapper Integration', () => {
  describe('Full voice interaction flow', () => {
    it('should correctly map all states in auto mode flow', () => {
      const flow: Array<{ state: VoiceState; iconState: VoiceIconState; llmStatus: 'loading' | 'analyzing' | null }> = [
        { state: 'idle', iconState: 'idle', llmStatus: null },
        { state: 'listening', iconState: 'listening', llmStatus: null },
        { state: 'speech_detected', iconState: 'listening', llmStatus: null },
        { state: 'processing', iconState: 'processing', llmStatus: 'loading' },
        { state: 'playing', iconState: 'speaking', llmStatus: null },
      ];

      flow.forEach(({ state, iconState, llmStatus }) => {
        expect(mapVoiceStateToIconState(state, false)).toBe(iconState);
        expect(getLlmStatus(buildPipelineStages(state))).toBe(llmStatus);
      });
    });

    it('should correctly map all states in manual mode flow', () => {
      const flow: Array<{ state: VoiceState; iconState: VoiceIconState; llmStatus: 'loading' | 'analyzing' | null }> = [
        { state: 'idle', iconState: 'idle', llmStatus: null },
        { state: 'recording', iconState: 'recording', llmStatus: null },
        { state: 'processing', iconState: 'processing', llmStatus: 'loading' },
        { state: 'playing', iconState: 'speaking', llmStatus: null },
      ];

      flow.forEach(({ state, iconState, llmStatus }) => {
        expect(mapVoiceStateToIconState(state, false)).toBe(iconState);
        expect(getLlmStatus(buildPipelineStages(state))).toBe(llmStatus);
      });
    });

    it('should show muted icon regardless of state', () => {
      const allStates: VoiceState[] = ['idle', 'listening', 'speech_detected', 'recording', 'processing', 'playing', 'barge_in'];

      allStates.forEach((state) => {
        expect(mapVoiceStateToIconState(state, true)).toBe('muted');
      });
    });
  });
});

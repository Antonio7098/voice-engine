// voice/types/index.ts

export type VoiceMode = 'auto' | 'manual';

/**
 * Voice states - different meanings based on mode:
 *
 * AUTO MODE:
 * - idle: Voice disabled (muted, disconnected, or manual mode)
 * - listening: VAD active, waiting for speech
 * - speech_detected: VAD detected speech, capturing audio
 * - processing: Audio sent, VAD off, waiting for response
 * - playing: TTS playing, VAD on for barge-in
 * - barge_in: User interrupted TTS, capturing speech, TTS paused
 *
 * MANUAL MODE:
 * - idle: Waiting for user to press record button
 * - recording: User holding record button, capturing audio
 * - processing: User released button, audio sent, waiting for response
 * - playing: TTS playing (no barge-in capability)
 */
export type VoiceState =
  | 'idle'
  | 'listening'       // Auto mode only
  | 'speech_detected' // Auto mode only
  | 'recording'       // Manual mode only
  | 'processing'
  | 'playing'
  | 'barge_in';       // Auto mode only

/**
 * Determines if VAD should be active for given state and mode.
 */
export function shouldVADBeActive(state: VoiceState, mode: VoiceMode): boolean {
  if (mode === 'manual') {
    return false; // Never use VAD in manual mode
  }

  // Auto mode: VAD on during listening, speech capture, and playback (for barge-in)
  switch (state) {
    case 'listening':
    case 'speech_detected':
    case 'playing':
    case 'barge_in':
      return true;
    case 'idle':
    case 'processing':
      return false;
    case 'recording':
      return false; // Recording is manual-mode only, no VAD
  }
}

/**
 * Check if state is valid for the given mode.
 */
export function isValidStateForMode(state: VoiceState, mode: VoiceMode): boolean {
  if (mode === 'manual') {
    return ['idle', 'recording', 'processing', 'playing'].includes(state);
  }
  // Auto mode - all states except 'recording' which is manual-only
  return state !== 'recording';
}

export interface BargeInContext {
  readonly preservedQueue: readonly AudioChunk[];
  readonly interruptedChunkId: string | null;
  readonly interruptedPositionMs: number;
  readonly timestamp: number;
}

export interface AudioChunk {
  readonly id: string;
  readonly data: string;
  readonly format: string;
  readonly isFinal: boolean;
  readonly durationMs: number;
  readonly sequenceNumber: number;
  readonly responseId: string;
}

export interface AudioData {
  readonly base64: string;
  readonly format: string;
}

// Error handling
export class VoiceError extends Error {
  constructor(
    message: string,
    public readonly code: VoiceErrorCode,
    public readonly recoverable: boolean = true,
    public readonly metadata?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'VoiceError';
  }
}

export type VoiceErrorCode =
  | 'NOT_CONNECTED'
  | 'AUDIO_CONTEXT_LOCKED'
  | 'VAD_FAILED'
  | 'RECORDING_FAILED'
  | 'PLAYBACK_FAILED'
  | 'INVALID_STATE'
  | 'UNKNOWN';

// UI types
export type VoiceIconState = 'idle' | 'listening' | 'recording' | 'processing' | 'speaking' | 'muted';

export type PipelineStage = 'recording' | 'stt' | 'triage' | 'assessment' | 'tts';
export type StageStatus = 'idle' | 'active' | 'complete';

export interface PipelineStageInfo {
  stage: PipelineStage;
  status: StageStatus;
}

// voice/index.ts

// Types
export type {
  VoiceState,
  VoiceMode,
  BargeInContext,
  AudioChunk,
  AudioData,
  VoiceIconState,
  PipelineStage,
  StageStatus,
  PipelineStageInfo,
  VoiceErrorCode,
} from './types';

export {
  VoiceError,
  shouldVADBeActive,
  isValidStateForMode,
} from './types';

// State machine
export type { VoiceEvent, VoiceAction } from './state/events';
export { transition } from './state/voice-state-machine';
export type { StateMachineContext, TransitionResult } from './state/voice-state-machine';

// Audio queue
export { AudioQueueManager } from './audio/audio-queue-manager';

// Services interfaces
export type {
  IVADService,
  IRecordingService,
  IAudioPlaybackService,
  IAudioContextService,
  IVoiceWebSocketService,
  IVoiceStore,
  ILogger,
  VADCallbacks,
  RecordingCallbacks,
  PlaybackCallbacks,
  STTResult,
} from './services/interfaces';

// Engine
export { VoiceEngine } from './engine/voice-engine';
export type { VoiceEngineDependencies } from './engine/voice-engine';

// React hook
export { createUseVoiceEngine } from './hooks/use-voice-engine';
export type { UseVoiceEngineOptions, UseVoiceEngineReturn } from './hooks/use-voice-engine';

// Utilities
export {
  mapVoiceStateToIconState,
  buildPipelineStages,
  getLlmStatus,
} from './utils/mappers';

// Adapters
export { createStoreAdapter, createLoggerAdapter } from './adapters/store-adapter';

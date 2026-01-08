// voice/state/events.ts

import { AudioData, AudioChunk, BargeInContext, VoiceMode } from '../types';

/**
 * Events that can be dispatched to the voice state machine.
 */
export type VoiceEvent =
  // Mode/connection changes
  | { type: 'MODE_CHANGED'; mode: VoiceMode }
  | { type: 'CONNECTED' }
  | { type: 'DISCONNECTED' }
  | { type: 'MUTED' }
  | { type: 'UNMUTED' }
  
  // Auto mode: VAD events
  | { type: 'VAD_SPEECH_START' }
  | { type: 'VAD_SPEECH_END'; audio: AudioData | null }
  
  // Manual mode: Button events
  | { type: 'RECORD_BUTTON_PRESSED' }
  | { type: 'RECORD_BUTTON_RELEASED'; audio: AudioData | null }
  
  // Processing events
  | { type: 'AUDIO_SENT' }
  | { type: 'STT_RESULT'; hasContent: boolean }
  | { type: 'PROCESSING_ERROR' }
  
  // Playback events
  | { type: 'TTS_CHUNK_RECEIVED'; chunk: AudioChunk }
  | { type: 'PLAYBACK_STARTED' }
  | { type: 'PLAYBACK_CHUNK_COMPLETE' }
  | { type: 'PLAYBACK_ALL_COMPLETE' }
  | { type: 'PLAYBACK_ERROR' }
  
  // Barge-in events (auto mode only)
  | { type: 'BARGE_IN_START'; context: BargeInContext }
  | { type: 'BARGE_IN_SPEECH_END'; audio: AudioData | null }
  | { type: 'BARGE_IN_STT_EMPTY' }
  | { type: 'BARGE_IN_STT_CONTENT' }
  
  // Pipeline events
  | { type: 'PIPELINE_CANCELLED'; reason?: string; cancelledByStage?: string };

/**
 * Actions that the engine should execute.
 */
export type VoiceAction =
  // VAD control
  | { type: 'START_VAD' }
  | { type: 'STOP_VAD' }
  | { type: 'STOP_VAD_AND_SEND' }  // Stop VAD and force send audio (for mute-to-send)

  // Recording control (manual mode)
  | { type: 'START_RECORDING' }
  | { type: 'STOP_RECORDING' }

  // Audio sending
  | { type: 'SEND_AUDIO'; audio: AudioData }
  | { type: 'CANCEL_AUDIO' }

  // Playback control
  | { type: 'START_PLAYBACK' }
  | { type: 'PAUSE_PLAYBACK' }
  | { type: 'RESUME_PLAYBACK' }
  | { type: 'STOP_PLAYBACK' }

  // Queue control
  | { type: 'ENQUEUE_CHUNK'; chunk: AudioChunk }
  | { type: 'CLEAR_QUEUE' }
  | { type: 'RESTORE_QUEUE'; context: BargeInContext }
  | { type: 'CLEAR_BARGE_IN_CONTEXT' }

  // State sync
  | { type: 'UPDATE_STORE_STATE'; state: string }

  // Notifications
  | { type: 'NOTIFY'; level: 'info' | 'warning' | 'error'; message: string };

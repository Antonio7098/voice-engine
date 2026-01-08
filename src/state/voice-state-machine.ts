// voice/state/voice-state-machine.ts

import { VoiceState, VoiceMode, BargeInContext } from '../types';
import { VoiceEvent, VoiceAction } from './events';

export interface StateMachineContext {
  mode: VoiceMode;
  isConnected: boolean;
  isMuted: boolean;
  bargeInContext: BargeInContext | null;
}

export interface TransitionResult {
  newState: VoiceState;
  actions: VoiceAction[];
}

/**
 * Pure state machine transition function.
 * Given current state, context, and event, returns new state and actions to execute.
 */
export function transition(
  state: VoiceState,
  context: StateMachineContext,
  event: VoiceEvent
): TransitionResult {
  // Handle global events first
  const globalResult = handleGlobalEvents(state, context, event);
  if (globalResult) return globalResult;

  // Route to mode-specific handler
  if (context.mode === 'manual') {
    return transitionManualMode(state, context, event);
  } else {
    return transitionAutoMode(state, context, event);
  }
}

function handleGlobalEvents(
  state: VoiceState,
  context: StateMachineContext,
  event: VoiceEvent
): TransitionResult | null {
  switch (event.type) {
    case 'DISCONNECTED':
      return {
        newState: 'idle',
        actions: [
          { type: 'STOP_VAD' },
          { type: 'STOP_RECORDING' },
          { type: 'STOP_PLAYBACK' },
          { type: 'CLEAR_QUEUE' },
          { type: 'UPDATE_STORE_STATE', state: 'idle' },
        ],
      };

    case 'MODE_CHANGED':
      // Reset to idle when mode changes
      return {
        newState: 'idle',
        actions: [
          { type: 'STOP_VAD' },
          { type: 'STOP_RECORDING' },
          { type: 'STOP_PLAYBACK' },
          { type: 'CLEAR_QUEUE' },
          { type: 'UPDATE_STORE_STATE', state: 'idle' },
        ],
      };

    case 'MUTED':
      if (context.mode === 'auto') {
        if (state === 'listening') {
          return {
            newState: 'idle',
            actions: [
              { type: 'STOP_VAD' },
              { type: 'UPDATE_STORE_STATE', state: 'idle' },
            ],
          };
        }
        if (state === 'speech_detected') {
          // "Mute to send" logic:
          // Force stop VAD recording which triggers onSpeechEnd with the captured audio.
          // The audio will be sent to STT automatically.
          return {
            newState: 'processing',
            actions: [
              { type: 'STOP_VAD_AND_SEND' },
              { type: 'UPDATE_STORE_STATE', state: 'processing' },
            ],
          };
        }
        // Note: 'barge_in' state is handled by the mode-specific handler
        // to allow resuming playback instead of sending audio
      } else if (context.mode === 'manual' && state === 'recording') {
        // Manual mode: If muted while recording, stop recording and send immediately
        // Use a special audio payload to indicate mute-triggered send
        return {
          newState: 'recording',
          actions: [
            { type: 'STOP_RECORDING' },
            // The recording service should trigger RECORD_BUTTON_RELEASED with audio
            // which will then send the audio. If this doesn't happen within a timeout,
            // the application should handle the cleanup.
          ],
        };
      }
      return null;

    case 'PIPELINE_CANCELLED':
      // Pipeline was cancelled (e.g., STT returned no content)
      // Handle gracefully - preserve state if we're in barge_in with no audio
      if (state === 'barge_in') {
        // In barge_in with cancelled pipeline - resume playback
        return {
          newState: 'playing',
          actions: [
            { type: 'RESUME_PLAYBACK' },
            { type: 'UPDATE_STORE_STATE', state: 'playing' },
          ],
        };
      }
      if (state === 'processing') {
        // In processing with cancelled pipeline - go back to listening or idle
        if (context.isConnected && !context.isMuted) {
          return {
            newState: 'listening',
            actions: [
              { type: 'START_VAD' },
              { type: 'UPDATE_STORE_STATE', state: 'listening' },
            ],
          };
        }
        return {
          newState: 'idle',
          actions: [{ type: 'UPDATE_STORE_STATE', state: 'idle' }],
        };
      }
      // Otherwise, preserve current state (don't interrupt audio)
      return null;

    default:
      return null;
  }
}

// ============================================================================
// MANUAL MODE STATE MACHINE
// ============================================================================

function transitionManualMode(
  state: VoiceState,
  context: StateMachineContext,
  event: VoiceEvent
): TransitionResult {
  switch (state) {
    case 'idle':
      return manualIdleTransition(context, event);
    case 'recording':
      return manualRecordingTransition(context, event);
    case 'processing':
      return manualProcessingTransition(context, event);
    case 'playing':
      return manualPlayingTransition(context, event);
    default:
      // Invalid state for manual mode
      return { newState: 'idle', actions: [{ type: 'UPDATE_STORE_STATE', state: 'idle' }] };
  }
}

function manualIdleTransition(context: StateMachineContext, event: VoiceEvent): TransitionResult {
  switch (event.type) {
    case 'RECORD_BUTTON_PRESSED':
      if (!context.isConnected) {
        return {
          newState: 'idle',
          actions: [{ type: 'NOTIFY', level: 'warning', message: 'Not connected' }],
        };
      }
      if (context.isMuted) {
        return {
          newState: 'idle',
          actions: [{ type: 'NOTIFY', level: 'info', message: 'Microphone is muted' }],
        };
      }
      return {
        newState: 'recording',
        actions: [
          { type: 'START_RECORDING' },
          { type: 'UPDATE_STORE_STATE', state: 'recording' },
        ],
      };

    case 'TTS_CHUNK_RECEIVED':
      // TTS arrived while idle (edge case - maybe from previous session)
      return {
        newState: 'playing',
        actions: [
          { type: 'ENQUEUE_CHUNK', chunk: event.chunk },
          { type: 'START_PLAYBACK' },
          { type: 'UPDATE_STORE_STATE', state: 'playing' },
        ],
      };

    default:
      return { newState: 'idle', actions: [] };
  }
}

function manualRecordingTransition(context: StateMachineContext, event: VoiceEvent): TransitionResult {
  switch (event.type) {
    case 'RECORD_BUTTON_RELEASED':
      if (event.audio && event.audio.base64.length > 100) {
        return {
          newState: 'processing',
          actions: [
            { type: 'STOP_RECORDING' },
            { type: 'SEND_AUDIO', audio: event.audio },
            { type: 'UPDATE_STORE_STATE', state: 'processing' },
          ],
        };
      } else {
        // No valid audio captured
        return {
          newState: 'idle',
          actions: [
            { type: 'STOP_RECORDING' },
            { type: 'CANCEL_AUDIO' },
            { type: 'UPDATE_STORE_STATE', state: 'idle' },
            { type: 'NOTIFY', level: 'info', message: 'No audio detected' },
          ],
        };
      }

    default:
      return { newState: 'recording', actions: [] };
  }
}

function manualProcessingTransition(context: StateMachineContext, event: VoiceEvent): TransitionResult {
  switch (event.type) {
    case 'TTS_CHUNK_RECEIVED':
      return {
        newState: 'playing',
        actions: [
          { type: 'ENQUEUE_CHUNK', chunk: event.chunk },
          { type: 'START_PLAYBACK' },
          { type: 'UPDATE_STORE_STATE', state: 'playing' },
        ],
      };

    case 'PROCESSING_ERROR':
    case 'STT_RESULT':
      // If STT result with no TTS following, go back to idle
      // (TTS_CHUNK_RECEIVED will move us to playing if there is TTS)
      return {
        newState: 'idle',
        actions: [{ type: 'UPDATE_STORE_STATE', state: 'idle' }],
      };

    default:
      return { newState: 'processing', actions: [] };
  }
}

function manualPlayingTransition(context: StateMachineContext, event: VoiceEvent): TransitionResult {
  switch (event.type) {
    case 'TTS_CHUNK_RECEIVED':
      return {
        newState: 'playing',
        actions: [{ type: 'ENQUEUE_CHUNK', chunk: event.chunk }],
      };

    case 'PLAYBACK_ALL_COMPLETE':
      return {
        newState: 'idle',
        actions: [{ type: 'UPDATE_STORE_STATE', state: 'idle' }],
      };

    case 'RECORD_BUTTON_PRESSED':
      // User wants to interrupt playback and record
      if (context.isMuted) {
        return {
          newState: 'playing',
          actions: [{ type: 'NOTIFY', level: 'info', message: 'Microphone is muted' }],
        };
      }
      return {
        newState: 'recording',
        actions: [
          { type: 'STOP_PLAYBACK' },
          { type: 'CLEAR_QUEUE' },
          { type: 'START_RECORDING' },
          { type: 'UPDATE_STORE_STATE', state: 'recording' },
        ],
      };

    default:
      return { newState: 'playing', actions: [] };
  }
}

// ============================================================================
// AUTO MODE STATE MACHINE
// ============================================================================

function transitionAutoMode(
  state: VoiceState,
  context: StateMachineContext,
  event: VoiceEvent
): TransitionResult {
  switch (state) {
    case 'idle':
      return autoIdleTransition(context, event);
    case 'listening':
      return autoListeningTransition(context, event);
    case 'speech_detected':
      return autoSpeechDetectedTransition(context, event);
    case 'processing':
      return autoProcessingTransition(context, event);
    case 'playing':
      return autoPlayingTransition(context, event);
    case 'barge_in':
      return autoBargeInTransition(context, event);
    default:
      return { newState: 'idle', actions: [{ type: 'UPDATE_STORE_STATE', state: 'idle' }] };
  }
}

function autoIdleTransition(context: StateMachineContext, event: VoiceEvent): TransitionResult {
  switch (event.type) {
    case 'CONNECTED':
    case 'UNMUTED':
      if (context.isConnected && !context.isMuted) {
        return {
          newState: 'listening',
          actions: [
            { type: 'START_VAD' },
            { type: 'UPDATE_STORE_STATE', state: 'listening' },
          ],
        };
      }
      return { newState: 'idle', actions: [] };

    case 'TTS_CHUNK_RECEIVED':
      return {
        newState: 'playing',
        actions: [
          { type: 'CLEAR_QUEUE' },
          { type: 'ENQUEUE_CHUNK', chunk: event.chunk },
          { type: 'START_VAD' }, // Enable barge-in
          { type: 'START_PLAYBACK' },
          { type: 'UPDATE_STORE_STATE', state: 'playing' },
        ],
      };

    default:
      return { newState: 'idle', actions: [] };
  }
}

function autoListeningTransition(context: StateMachineContext, event: VoiceEvent): TransitionResult {
  switch (event.type) {
    case 'VAD_SPEECH_START':
      return {
        newState: 'speech_detected',
        actions: [{ type: 'UPDATE_STORE_STATE', state: 'speech_detected' }],
        // VAD continues running to capture audio
      };

    case 'TTS_CHUNK_RECEIVED':
      // Edge case: TTS arrived while listening - clear stale chunks first
      return {
        newState: 'playing',
        actions: [
          { type: 'CLEAR_QUEUE' },
          { type: 'ENQUEUE_CHUNK', chunk: event.chunk },
          // VAD stays on for barge-in
          { type: 'START_PLAYBACK' },
          { type: 'UPDATE_STORE_STATE', state: 'playing' },
        ],
      };

    case 'MUTED':
      return {
        newState: 'idle',
        actions: [
          { type: 'STOP_VAD' },
          { type: 'UPDATE_STORE_STATE', state: 'idle' },
        ],
      };

    default:
      return { newState: 'listening', actions: [] };
  }
}

function autoSpeechDetectedTransition(context: StateMachineContext, event: VoiceEvent): TransitionResult {
  switch (event.type) {
    case 'VAD_SPEECH_END':
      if (event.audio && event.audio.base64.length > 100) {
        return {
          newState: 'processing',
          actions: [
            { type: 'STOP_VAD' }, // Turn off VAD during processing
            { type: 'SEND_AUDIO', audio: event.audio },
            { type: 'UPDATE_STORE_STATE', state: 'processing' },
          ],
        };
      } else {
        // No valid audio, go back to listening
        return {
          newState: 'listening',
          actions: [{ type: 'UPDATE_STORE_STATE', state: 'listening' }],
          // VAD stays on
        };
      }

    case 'MUTED':
      return {
        newState: 'idle',
        actions: [
          { type: 'STOP_VAD' },
          { type: 'CANCEL_AUDIO' },
          { type: 'UPDATE_STORE_STATE', state: 'idle' },
        ],
      };

    default:
      return { newState: 'speech_detected', actions: [] };
  }
}

function autoProcessingTransition(context: StateMachineContext, event: VoiceEvent): TransitionResult {
  // VAD is OFF during processing
  switch (event.type) {
    case 'TTS_CHUNK_RECEIVED':
      return {
        newState: 'playing',
        actions: [
          { type: 'ENQUEUE_CHUNK', chunk: event.chunk },
          { type: 'START_VAD' }, // Re-enable for barge-in
          { type: 'START_PLAYBACK' },
          { type: 'UPDATE_STORE_STATE', state: 'playing' },
        ],
      };

    case 'PROCESSING_ERROR':
    case 'STT_RESULT':
      // Check if STT returned empty after barge-in - restore original audio
      const hasContent = (event as any).hasContent === true;
      if (!hasContent && context.bargeInContext) {
        // Empty STT after barge-in - restore the interrupted audio
        return {
          newState: 'playing',
          actions: [
            { type: 'RESTORE_QUEUE', context: context.bargeInContext },
            { type: 'START_PLAYBACK' },
            { type: 'UPDATE_STORE_STATE', state: 'playing' },
          ],
        };
      }

      // Processing done but no TTS - go to listening
      if (context.isConnected && !context.isMuted) {
        return {
          newState: 'listening',
          actions: [
            { type: 'START_VAD' },
            { type: 'UPDATE_STORE_STATE', state: 'listening' },
          ],
        };
      }
      return {
        newState: 'idle',
        actions: [{ type: 'UPDATE_STORE_STATE', state: 'idle' }],
      };

    default:
      return { newState: 'processing', actions: [] };
  }
}

function autoPlayingTransition(context: StateMachineContext, event: VoiceEvent): TransitionResult {
  // VAD is ON during playing (for barge-in detection)
  switch (event.type) {
    case 'TTS_CHUNK_RECEIVED':
      return {
        newState: 'playing',
        actions: [
          { type: 'ENQUEUE_CHUNK', chunk: event.chunk },
          { type: 'START_PLAYBACK' }, // Ensure playback starts if not already running
        ],
      };

    case 'VAD_SPEECH_START':
      // Barge-in detected! Engine should create context before dispatching BARGE_IN_START
      return { newState: 'playing', actions: [] }; // Wait for BARGE_IN_START with context

    case 'BARGE_IN_START':
      return {
        newState: 'barge_in',
        actions: [
          { type: 'PAUSE_PLAYBACK' },
          { type: 'UPDATE_STORE_STATE', state: 'barge_in' },
        ],
      };

    case 'PLAYBACK_ALL_COMPLETE':
      if (context.isConnected && !context.isMuted) {
        return {
          newState: 'listening',
          actions: [
            // Clear queue to prevent stale chunks from previous session
            { type: 'CLEAR_QUEUE' },
            // VAD already on, just update state
            { type: 'UPDATE_STORE_STATE', state: 'listening' },
          ],
        };
      }
      return {
        newState: 'idle',
        actions: [
          { type: 'STOP_VAD' },
          { type: 'CLEAR_QUEUE' },
          { type: 'UPDATE_STORE_STATE', state: 'idle' },
        ],
      };

    case 'MUTED':
      // Keep playing but disable barge-in capability
      return {
        newState: 'playing',
        actions: [{ type: 'STOP_VAD' }],
      };

    case 'UNMUTED':
      // Re-enable barge-in capability if unmuted while playing
      if (context.isConnected) {
        return {
          newState: 'playing',
          actions: [{ type: 'START_VAD' }],
        };
      }
      return { newState: 'playing', actions: [] };

    default:
      return { newState: 'playing', actions: [] };
  }
}

function autoBargeInTransition(context: StateMachineContext, event: VoiceEvent): TransitionResult {
  // VAD is ON during barge-in (capturing user speech)
  // TTS is PAUSED
  switch (event.type) {
    case 'BARGE_IN_SPEECH_END':
    case 'VAD_SPEECH_END':
      if (event.audio && event.audio.base64.length > 100) {
        // Valid audio - process it, clear old queue
        return {
          newState: 'processing',
          actions: [
            { type: 'STOP_VAD' },
            { type: 'STOP_PLAYBACK' },
            { type: 'CLEAR_QUEUE' },
            { type: 'SEND_AUDIO', audio: event.audio },
            { type: 'UPDATE_STORE_STATE', state: 'processing' },
          ],
        };
      } else {
        // No valid audio - resume playback and restart VAD to continue listening
        // Queue remains intact from barge-in
        return {
          newState: 'playing',
          actions: [
            { type: 'START_VAD' },
            { type: 'RESUME_PLAYBACK' },
            { type: 'UPDATE_STORE_STATE', state: 'playing' },
          ],
        };
      }

    case 'BARGE_IN_STT_EMPTY':
      // Explicit signal: STT returned nothing, resume playback and restart VAD
      // Queue remains intact from barge-in
      return {
        newState: 'playing',
        actions: [
          { type: 'START_VAD' },
          { type: 'RESUME_PLAYBACK' },
          { type: 'UPDATE_STORE_STATE', state: 'playing' },
        ],
      };

    case 'BARGE_IN_STT_CONTENT':
      // Explicit signal: STT has content, cancel old playback and clear barge-in context
      return {
        newState: 'processing',
        actions: [
          { type: 'STOP_VAD' },
          { type: 'STOP_PLAYBACK' },
          { type: 'CLEAR_QUEUE' },
          { type: 'CLEAR_BARGE_IN_CONTEXT' },
          { type: 'UPDATE_STORE_STATE', state: 'processing' },
        ],
      };

    case 'TTS_CHUNK_RECEIVED':
      // New TTS while in barge-in - queue it but don't play yet
      return {
        newState: 'barge_in',
        actions: [{ type: 'ENQUEUE_CHUNK', chunk: event.chunk }],
      };

    case 'MUTED':
      // If muted during barge-in, stop user capture and resume playback
      return {
        newState: 'playing',
        actions: [
          { type: 'STOP_VAD' },
          { type: 'RESUME_PLAYBACK' },
          { type: 'UPDATE_STORE_STATE', state: 'playing' },
        ],
      };

    case 'UNMUTED':
      // If unmuted during barge-in (weird state), ensure VAD is on
      return {
        newState: 'barge_in',
        actions: [{ type: 'START_VAD' }],
      };

    default:
      return { newState: 'barge_in', actions: [] };
  }
}

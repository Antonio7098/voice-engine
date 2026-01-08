// voice/engine/voice-engine.ts

import {
  VoiceState,
  VoiceMode,
  BargeInContext,
  AudioChunk,
  AudioData,
} from '../types';
import { VoiceEvent, VoiceAction } from '../state/events';
import { transition, StateMachineContext } from '../state/voice-state-machine';
import { AudioQueueManager } from '../audio/audio-queue-manager';
import {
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
} from '../services/interfaces';

// Structured logging for observability
interface VoiceEngineLog {
  ts: string;
  level: 'debug' | 'info' | 'warn' | 'error';
  event: string;
  fromState?: VoiceState;
  toState?: VoiceState;
  eventType?: string;
  chunkId?: string | null;
  queueSize?: number;
  mode?: VoiceMode;
  isMuted?: boolean;
  isConnected?: boolean;
  latencyMs?: number;
  durationMs?: number;
  actionsCount?: number;
  error?: string;
  remaining?: number;
  playbackRate?: number;
  sequenceNumber?: number;
  isFinal?: boolean;
  isEmpty?: boolean;
  textLength?: number;
  responseId?: string;
  state?: string;
}

const logVoice = (entry: VoiceEngineLog): void => {
  const { ts, level, event, ...meta } = entry;
  const timestamp = ts || new Date().toISOString();
  const message = `[VoiceEngine][${event}]`;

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

export interface VoiceEngineDependencies {
  vad: IVADService;
  recording: IRecordingService;
  playback: IAudioPlaybackService;
  audioContext: IAudioContextService;
  websocket: IVoiceWebSocketService;
  store: IVoiceStore;
  logger: ILogger;
}

/**
 * Voice Engine - orchestrates voice interactions in both auto and manual modes.
 *
 * Auto Mode:
 * - VAD controls speech detection
 * - Automatic barge-in during playback
 * - VAD off during processing, on during listening/playing
 *
 * Manual Mode:
 * - User presses button to start recording
 * - User releases button to stop and send
 * - No barge-in capability
 */
export class VoiceEngine {
  private state: VoiceState = 'idle';
  private mode: VoiceMode;
  private bargeInContext: BargeInContext | null = null;
  private queue: AudioQueueManager;
  private unsubscribers: Array<() => void> = [];
  private externalEventSource: VoiceEngine | null = null;

  /**
   * Set the external event source that can dispatch events directly.
   * Used by websocket service when status.update messages arrive.
   */
  setExternalEventSource(source: VoiceEngine): void {
    this.externalEventSource = source;
  }

  constructor(private deps: VoiceEngineDependencies) {
    this.mode = deps.store.getVoiceMode();
    this.queue = new AudioQueueManager();
    this.setupListeners();
  }

  // ============================================================================
  // PUBLIC API
  // ============================================================================

  async initialize(): Promise<void> {
    await this.deps.audioContext.prewarm();
    this.syncWithStore();
  }

  /**
   * Call when store values change (mode, muted, connection).
   */
  syncWithStore(): void {
    const newMode = this.deps.store.getVoiceMode();
    const isConnected = this.deps.store.getConnectionStatus() === 'connected';
    const isMuted = this.deps.store.getIsMuted();

    // Handle mode change
    if (newMode !== this.mode) {
      this.mode = newMode;
      this.dispatch({ type: 'MODE_CHANGED', mode: newMode });
      return;
    }

    // Handle connection change
    if (isConnected && this.state === 'idle' && this.mode === 'auto' && !isMuted) {
      this.dispatch({ type: 'CONNECTED' });
    } else if (!isConnected) {
      this.dispatch({ type: 'DISCONNECTED' });
    }

    // Handle mute change
    if (isMuted) {
      this.dispatch({ type: 'MUTED' });
    } else if (!isMuted && isConnected && this.mode === 'auto') {
      this.dispatch({ type: 'UNMUTED' });
    }
  }

  /**
   * Manual mode: Start recording.
   */
  startRecording(): void {
    if (this.mode !== 'manual') {
      this.deps.logger.warn('startRecording called in auto mode');
      return;
    }
    this.dispatch({ type: 'RECORD_BUTTON_PRESSED' });
  }

  /**
   * Manual mode: Stop recording and send.
   */
  async stopRecording(): Promise<void> {
    if (this.mode !== 'manual') {
      this.deps.logger.warn('stopRecording called in auto mode');
      return;
    }

    const audio = await this.deps.recording.stop();
    this.dispatch({ type: 'RECORD_BUTTON_RELEASED', audio });
  }

  /**
   * Manual mode: Cancel recording without sending.
   */
  cancelRecording(): void {
    if (this.mode !== 'manual') return;

    this.deps.recording.cancel();
    this.dispatch({ type: 'RECORD_BUTTON_RELEASED', audio: null });
  }

  getState(): VoiceState {
    return this.state;
  }

  getMode(): VoiceMode {
    return this.mode;
  }

  /**
   * Public method to dispatch events from external sources
   * (e.g., when websocket service receives status.update)
   */
  dispatchEvent(event: VoiceEvent): void {
    this.dispatch(event);
  }

  dispose(): void {
    this.unsubscribers.forEach((unsub) => unsub());
    this.unsubscribers = [];
    this.deps.vad.stop();
    this.deps.recording.cancel();
    this.deps.playback.stop();
    this.queue.clear();
  }

  /**
   * Alias for dispose(). Shuts down the engine and releases all resources.
   */
  shutdown(): void {
    this.dispose();
  }

  // ============================================================================
  // PRIVATE: EVENT DISPATCH
  // ============================================================================

  private dispatch(event: VoiceEvent): void {
    const previousState = this.state;
    const context = this.getContext();
    const { newState, actions } = transition(this.state, context, event);

    // Log the exact actions being returned for this event
    console.log('[VOICE][ENGINE] dispatch event', {
      eventType: event.type,
      fromState: previousState,
      toState: newState,
      actionsCount: actions.length,
      actionTypes: actions.map(a => a.type).join(','),
      queueSizeBefore: this.queue.length,
    });

    // Structured logging for state transitions
    logVoice({
      ts: now(),
      level: 'info',
      event: 'state_transition',
      fromState: previousState,
      toState: newState,
      eventType: event.type,
      mode: this.mode,
      isMuted: context.isMuted,
      isConnected: context.isConnected,
      actionsCount: actions.length,
    });

    this.state = newState;
    this.executeActions(actions).catch((error) => {
      logVoice({
        ts: now(),
        level: 'error',
        event: 'action_execution_failed',
        fromState: previousState,
        toState: newState,
        eventType: event.type,
        error: error?.message,
      });
    });
  }

  private async executeActions(actions: VoiceAction[]): Promise<void> {
    console.log('[VOICE][ENGINE] executeActions START', {
      actionsCount: actions.length,
      actionTypes: actions.map(a => a.type).join(','),
      queueSizeAtStart: this.queue.length,
    });
    for (const action of actions) {
      await this.executeAction(action);
    }
    console.log('[VOICE][ENGINE] executeActions DONE', {
      actionsCount: actions.length,
      queueSizeAtEnd: this.queue.length,
    });
  }

  private async executeAction(action: VoiceAction): Promise<void> {
    const actionStart = Date.now();
    console.log('[VOICE][ENGINE] executeAction START', {
      actionType: action.type,
      currentState: this.state,
      queueSize: this.queue.length,
    });

    switch (action.type) {
      case 'START_VAD':
        this.startVAD()
          .then(() => {
            console.log('[VOICE][ENGINE] START_VAD resolved');
          })
          .catch((error) => {
            this.deps.logger.error('Failed to start VAD', { error: error?.message });
          });
        break;
      case 'STOP_VAD':
        this.deps.vad.stop();
        break;
      case 'STOP_VAD_AND_SEND':
        // Force stop VAD and send captured audio to STT
        // This is used for "mute to send" functionality
        this.deps.vad.stopAndSend();
        break;
      case 'START_RECORDING':
        await this.startManualRecording();
        break;
    case 'STOP_RECORDING': {
        const audio = await this.deps.recording.stop();
        this.dispatch({ type: 'RECORD_BUTTON_RELEASED', audio });
        break;
      }
      case 'SEND_AUDIO':
        try {
          await this.sendAudio(action.audio);
        } catch (error: any) {
          this.deps.logger.error('Failed to send audio', { error: error?.message });
          this.dispatch({ type: 'PROCESSING_ERROR' });
        }
        break;
      case 'CANCEL_AUDIO':
        try {
          await this.deps.websocket.cancelRecording();
        } catch (error: any) {
          this.deps.logger.error('Failed to cancel recording', { error: error?.message });
        }
        break;
      case 'START_PLAYBACK':
        logVoice({
          ts: now(),
          level: 'debug',
          event: 'action_start_playback',
          queueSize: this.queue.length,
          fromState: this.state,
        });
        this.startPlayback();
        break;
      case 'PAUSE_PLAYBACK':
        this.deps.playback.pause();
        break;
      case 'RESUME_PLAYBACK':
        this.deps.playback.resume();
        break;
      case 'STOP_PLAYBACK':
        this.deps.playback.stop();
        break;
      case 'ENQUEUE_CHUNK': {
        this.queue.enqueue(action.chunk);
        console.log('[VOICE][ENGINE] chunk enqueued, queueSize:', this.queue.length);
        this.deps.logger.debug('Chunk enqueued', {
          chunkId: action.chunk.id,
          sequenceNumber: action.chunk.sequenceNumber,
          queueSize: this.queue.length,
        });
        this.preloadNextChunk();
        break;
      }
      case 'CLEAR_QUEUE': {
        console.log('[VOICE][ENGINE] CLEAR_QUEUE action', {
          currentQueueSize: this.queue.length,
          currentState: this.state,
          stack: new Error().stack?.split('\n').slice(2, 6).join('\n'),
        });
        // Only clear bargeInContext if we're NOT in a barge-in flow that might need restoration
        // bargeInContext is cleared by BARGE_IN_STT_CONTENT action instead
        if (this.state !== 'barge_in' && this.state !== 'processing') {
          this.bargeInContext = null;
        }
        this.queue.clear();
        console.log('[VOICE][ENGINE] CLEAR_QUEUE done', {
          newQueueSize: this.queue.length,
          currentState: this.state,
        });
        break;
      }
      case 'RESTORE_QUEUE':
        console.log('[VOICE][ENGINE] RESTORE_QUEUE action');
        this.queue.restoreFromContext(action.context);
        // Clear bargeInContext after restore since we've used it
        this.bargeInContext = null;
        break;
      case 'CLEAR_BARGE_IN_CONTEXT':
        this.bargeInContext = null;
        break;
      case 'UPDATE_STORE_STATE':
        this.deps.store.setVoiceState(action.state);
        break;
      case 'NOTIFY':
        this.deps.store.showNotification(
          action.level === 'error' ? 'warning' : action.level,
          action.message
        );
        break;
    }
  }

  private getContext(): StateMachineContext {
    return {
      mode: this.mode,
      isConnected: this.deps.store.getConnectionStatus() === 'connected',
      isMuted: this.deps.store.getIsMuted(),
      bargeInContext: this.bargeInContext,
    };
  }

  // ============================================================================
  // PRIVATE: ACTION EXECUTION
  // ============================================================================

  // ============================================================================
  // PRIVATE: SERVICE OPERATIONS
  // ============================================================================

  private async startVAD(): Promise<void> {
    console.log('[VOICE][ENGINE] startVAD invoked');
    const callbacks: VADCallbacks = {
      onSpeechStart: () => this.handleVADSpeechStart(),
      onSpeechEnd: (audio) => this.handleVADSpeechEnd(audio),
      onVolumeChange: (volume) => this.deps.store.setCurrentVolume(volume),
      onError: (error) => this.deps.logger.error('VAD error', { error: error.message }),
    };

    const started = await this.deps.vad.start(callbacks);
    if (!started) {
      this.deps.logger.error('Failed to start VAD');
    } else {
      console.log('[VOICE][ENGINE] startVAD resolved');
    }
  }

  private async startManualRecording(): Promise<void> {
    const callbacks: RecordingCallbacks = {
      onVolumeChange: (volume) => this.deps.store.setCurrentVolume(volume),
      onError: (error) => this.deps.logger.error('Recording error', { error: error.message }),
    };

    const started = await this.deps.recording.start(callbacks);
    if (!started) {
      this.deps.logger.error('Failed to start recording');
      this.dispatch({ type: 'RECORD_BUTTON_RELEASED', audio: null });
    }
  }

  private async sendAudio(audio: AudioData): Promise<void> {
    await this.deps.websocket.startRecording(audio.format);
    await this.deps.websocket.sendAudioChunk(audio.base64);
    await this.deps.websocket.endRecording();
  }

  private startPlayback(): void {
    const chunk = this.queue.current();
    if (!chunk) {
      console.log('[VOICE][ENGINE] startPlayback called but queue is empty', {
        currentState: this.state,
        queueLength: this.queue.length,
      });
      logVoice({
        ts: now(),
        level: 'warn',
        event: 'start_playback_empty_queue',
      });
      return;
    }

    // Guard: don't restart if already playing
    if (this.deps.playback.isPlaying()) {
      console.log('[VOICE][ENGINE] startPlayback skipped - already playing', {
        chunkId: chunk.id,
        queueLength: this.queue.length,
      });
      return;
    }

    this.ensureVADForPlayback();

    console.log('[VOICE][ENGINE] startPlayback called', {
      chunkId: chunk.id,
      sequenceNumber: chunk.sequenceNumber,
      isFinal: chunk.isFinal,
      queueLength: this.queue.length,
      currentState: this.state,
    });

    const rate = this.deps.store.getTtsPlaybackRate();

    logVoice({
      ts: now(),
      level: 'info',
      event: 'playback_started',
      chunkId: chunk.id,
      sequenceNumber: chunk.sequenceNumber,
      queueSize: this.queue.length,
      remaining: this.queue.remaining,
      playbackRate: rate,
      durationMs: chunk.durationMs,
    });

    this.deps.playback.play(chunk, rate);
  }

  private preloadNextChunk(): void {
    const nextChunk = this.queue.peek(1);
    if (nextChunk) {
      this.deps.playback.preload(nextChunk);
    }
  }

  private ensureVADForPlayback(): void {
    if (this.mode !== 'auto') {
      return;
    }

    const shouldEnable =
      this.deps.store.getConnectionStatus() === 'connected' &&
      !this.deps.store.getIsMuted();

    if (!shouldEnable) {
      return;
    }

    if (this.deps.vad.isActive()) {
      return;
    }

    logVoice({
      ts: now(),
      level: 'info',
      event: 'ensure_vad_for_playback',
      mode: this.mode,
    });

    this.startVAD().catch((error) => {
      this.deps.logger.error('Failed to start VAD for playback', { error: error?.message });
    });
  }

  // ============================================================================
  // PRIVATE: EVENT HANDLERS
  // ============================================================================

  private handleVADSpeechStart(): void {
    if (this.state === 'playing') {
      // Barge-in: create context before transitioning
      const chunkId = this.queue.current()?.id ?? null;
      this.bargeInContext = this.queue.createBargeInContext();

      logVoice({
        ts: now(),
        level: 'info',
        event: 'barge_in_detected',
        chunkId,
        queueSize: this.queue.length,
        mode: this.mode,
      });

      this.dispatch({ type: 'BARGE_IN_START', context: this.bargeInContext });
    } else {
      this.dispatch({ type: 'VAD_SPEECH_START' });
    }
  }

  private handleVADSpeechEnd(audio: AudioData | null): void {
    if (this.state === 'barge_in') {
      this.dispatch({ type: 'BARGE_IN_SPEECH_END', audio });
    } else {
      this.dispatch({ type: 'VAD_SPEECH_END', audio });
    }
  }

  private handleTTSChunk(chunk: AudioChunk): void {
    const receivedAt = Date.now();
    // Use receivedAt from chunk if available (passed from WebSocket handler)
    const chunkReceivedAt = (chunk as any).receivedAt || receivedAt;
    const latencyMs = receivedAt - chunkReceivedAt;

    console.log('[VOICE][ENGINE] handleTTSChunk called', {
      chunkId: chunk.id,
      isFinal: chunk.isFinal,
      currentState: this.state,
      queueLength: this.queue.length,
    });

    logVoice({
      ts: now(),
      level: 'info',
      event: 'tts_chunk_received',
      chunkId: chunk.id,
      sequenceNumber: chunk.sequenceNumber,
      isFinal: chunk.isFinal,
      queueSize: this.queue.length,
      latencyMs,
      state: this.state,
    });

    this.dispatch({ type: 'TTS_CHUNK_RECEIVED', chunk });
  }

  private handleSTTResult(result: STTResult): void {
    if (this.state === 'barge_in') {
      logVoice({
        ts: now(),
        level: 'info',
        event: 'barge_in_stt_result',
        isEmpty: result.isEmpty,
        textLength: result.text.length,
        responseId: result.responseId,
      });

      if (result.isEmpty) {
        this.dispatch({ type: 'BARGE_IN_STT_EMPTY' });
      } else {
        this.dispatch({ type: 'BARGE_IN_STT_CONTENT' });
      }
    } else {
      this.dispatch({ type: 'STT_RESULT', hasContent: !result.isEmpty });
    }
  }

  private handlePlaybackChunkComplete(): void {
    const currentBeforeAdvance = this.queue.current();
    const nextChunk = this.queue.advance();
    const currentAfterAdvance = this.queue.current();

    console.log('[VOICE][ENGINE] handlePlaybackChunkComplete', {
      chunkIdBefore: currentBeforeAdvance?.id,
      chunkIdAfter: currentAfterAdvance?.id,
      nextChunkId: nextChunk?.id,
      queueLength: this.queue.length,
      queueRemaining: this.queue.remaining,
      isComplete: this.queue.isComplete(),
      hasPreloaded: this.deps.playback.hasPreloadedChunk(),
    });

    if (nextChunk) {
      const rate = this.deps.store.getTtsPlaybackRate();

      logVoice({
        ts: now(),
        level: 'info',
        event: 'playback_advance',
        chunkId: nextChunk.id,
        sequenceNumber: nextChunk.sequenceNumber,
        queueSize: this.queue.length,
        remaining: this.queue.remaining,
        playbackRate: rate,
      });

      this.deps.playback.play(nextChunk, rate);
      this.preloadNextChunk();
    } else if (this.queue.isComplete()) {
      console.log('[VOICE][ENGINE] All playback complete, dispatching PLAYBACK_ALL_COMPLETE', {
        finalQueueSize: this.queue.length,
        finalRemaining: this.queue.remaining,
      });
      this.dispatch({ type: 'PLAYBACK_ALL_COMPLETE' });
    } else {
      console.log('[VOICE][ENGINE] No next chunk and queue not complete, waiting for more', {
        queueLength: this.queue.length,
        queueRemaining: this.queue.remaining,
      });
    }
    // If queue not complete but no next chunk, we're waiting for more chunks
  }

  private handlePlaybackPositionUpdate(positionMs: number): void {
    this.queue.updatePosition(positionMs);
  }

  private handlePipelineCancelled(): void {
    this.dispatch({ type: 'PIPELINE_CANCELLED' });
  }

  // ============================================================================
  // PRIVATE: LISTENER SETUP
  // ============================================================================

  private setupListeners(): void {
    // TTS chunks from WebSocket
    const unsubTTS = this.deps.websocket.onTTSChunk((chunk) => {
      this.handleTTSChunk(chunk);
    });
    this.unsubscribers.push(unsubTTS);

    // STT results from WebSocket
    const unsubSTT = this.deps.websocket.onSTTResult((result) => {
      this.handleSTTResult(result);
    });
    this.unsubscribers.push(unsubSTT);

    // Connection changes
    const unsubConnection = this.deps.websocket.onConnectionChange((connected) => {
      if (connected) {
        this.dispatch({ type: 'CONNECTED' });
      } else {
        this.dispatch({ type: 'DISCONNECTED' });
      }
    });
    this.unsubscribers.push(unsubConnection);

    // Playback callbacks
    this.deps.playback.setCallbacks({
      onChunkStart: (chunkId) => {
        this.deps.logger.debug('Chunk started', { chunkId });
      },
      onChunkComplete: (chunkId) => {
        this.deps.logger.debug('Chunk complete', { chunkId });
        this.handlePlaybackChunkComplete();
      },
      onPositionUpdate: (positionMs) => {
        this.handlePlaybackPositionUpdate(positionMs);
      },
      onAllComplete: () => {
        // Handled by chunk complete when queue.isComplete()
      },
      onError: (error) => {
        this.deps.logger.error('Playback error', { error: error.message });
        this.dispatch({ type: 'PLAYBACK_ERROR' });
      },
    });
  }
}

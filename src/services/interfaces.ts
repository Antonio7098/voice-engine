// voice/services/interfaces.ts

import { AudioData, AudioChunk } from '../types';

// Re-export types for convenience
export type { AudioChunk, AudioData } from '../types';

// ============================================================================
// VAD Service (Auto mode only)
// ============================================================================

export interface VADCallbacks {
  onSpeechStart: () => void;
  onSpeechEnd: (audio: AudioData | null) => void;
  onVolumeChange: (volume: number) => void;
  onError: (error: Error) => void;
}

export interface IVADService {
  start(callbacks: VADCallbacks): Promise<boolean>;
  stop(): void;
  stopAndSend(): void;  // Force stop and trigger onSpeechEnd callback with audio
  isActive(): boolean;
}

// ============================================================================
// Recording Service (Manual mode only)
// ============================================================================

export interface RecordingCallbacks {
  onVolumeChange: (volume: number) => void;
  onError: (error: Error) => void;
}

export interface IRecordingService {
  start(callbacks: RecordingCallbacks): Promise<boolean>;
  stop(): Promise<AudioData | null>;
  cancel(): void;
  isRecording(): boolean;
}

// ============================================================================
// Audio Playback Service
// ============================================================================

export interface PlaybackCallbacks {
  onChunkStart: (chunkId: string) => void;
  onChunkComplete: (chunkId: string) => void;
  onPositionUpdate: (positionMs: number) => void;
  onAllComplete: () => void;
  onError: (error: Error) => void;
}

export interface IAudioPlaybackService {
  play(chunk: AudioChunk, rate?: number): Promise<boolean>;
  pause(): void;
  resume(): void;
  stop(): void;
  preload(chunk: AudioChunk): void;

  isPlaying(): boolean;
  isPaused(): boolean;
  getPosition(): number;
  hasPreloadedChunk(): boolean;

  setCallbacks(callbacks: PlaybackCallbacks): void;
}

// ============================================================================
// Audio Context Service
// ============================================================================

export interface IAudioContextService {
  prewarm(): Promise<void>;
  isUnlocked(): boolean;
}

// ============================================================================
// WebSocket Voice Service
// ============================================================================

export interface STTResult {
  text: string;
  isEmpty: boolean;
  responseId: string;
}

export interface IVoiceWebSocketService {
  isConnected(): boolean;
  startRecording(format: string): Promise<void>;
  sendAudioChunk(base64: string): Promise<void>;
  endRecording(): Promise<void>;
  cancelRecording(): Promise<void>;

  onTTSChunk(callback: (chunk: AudioChunk) => void): () => void;
  onSTTResult(callback: (result: STTResult) => void): () => void;
  onConnectionChange(callback: (connected: boolean) => void): () => void;
}

// ============================================================================
// Store Interface
// ============================================================================

export interface IVoiceStore {
  // Getters
  getVoiceMode(): 'auto' | 'manual';
  getIsMuted(): boolean;
  getConnectionStatus(): 'connected' | 'disconnected' | 'connecting';
  getSessionId(): string | null;
  isOnboarding(): boolean;
  getTtsPlaybackRate(): number;

  // Setters
  setVoiceState(state: string): void;
  setCurrentVolume(volume: number): void;
  showNotification(type: 'warning' | 'info', message: string): void;
}

// ============================================================================
// Logger Interface
// ============================================================================

export interface ILogger {
  debug(message: string, meta?: Record<string, unknown>): void;
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
}

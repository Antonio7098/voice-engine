// voice/adapters/store-adapter.ts

import { IVoiceStore, ILogger } from '../services/interfaces';

/**
 * Adapter to convert existing Zustand store to IVoiceStore interface.
 */
export function createStoreAdapter(
  getStore: () => {
    voiceMode: 'auto' | 'manual';
    isMuted: boolean;
    sessionId: string | null;
    currentSessionIsOnboarding: boolean;
    ttsPlaybackRate: number;
    setVoiceState: (state: string) => void;
    setCurrentVolume: (volume: number) => void;
    showVoiceNotification: (type: 'warning' | 'info', message: string) => void;
  },
  getDebugStore: () => {
    connectionStatus: 'connected' | 'disconnected' | 'connecting';
  }
): IVoiceStore {
  return {
    getVoiceMode: () => getStore().voiceMode,
    getIsMuted: () => getStore().isMuted,
    getConnectionStatus: () => getDebugStore().connectionStatus,
    getSessionId: () => getStore().sessionId,
    isOnboarding: () => getStore().currentSessionIsOnboarding,
    getTtsPlaybackRate: () => getStore().ttsPlaybackRate,
    setVoiceState: (state) => getStore().setVoiceState(state),
    setCurrentVolume: (volume) => getStore().setCurrentVolume(volume),
    showNotification: (type, message) => getStore().showVoiceNotification(type, message),
  };
}

/**
 * Create a logger adapter from debug store.
 */
export function createLoggerAdapter(
  getDebugStore: () => {
    addEvent: (level: string, category: string, message: string, meta?: Record<string, unknown>) => void;
  },
  category: string = 'voice'
): ILogger {
  const log = (level: string, message: string, meta?: Record<string, unknown>) => {
    getDebugStore().addEvent(level, category, message, meta);

    const consoleFn =
      level === 'error' ? console.error :
      level === 'warn' ? console.warn :
      level === 'debug' ? console.debug :
      console.log;

    consoleFn(`[${category}] ${message}`, meta ?? '');
  };

  return {
    debug: (message, meta) => log('debug', message, meta),
    info: (message, meta) => log('info', message, meta),
    warn: (message, meta) => log('warn', message, meta),
    error: (message, meta) => log('error', message, meta),
  };
}

// voice/hooks/use-voice-engine.ts

import { useEffect, useRef, useCallback } from 'react';
import { VoiceEngine, VoiceEngineDependencies } from '../engine/voice-engine';
import { VoiceState, VoiceMode } from '../types';

export interface UseVoiceEngineOptions {
  voiceMode: VoiceMode;
  isMuted: boolean;
  connectionStatus: 'connected' | 'disconnected' | 'connecting';
}

export interface UseVoiceEngineReturn {
  /** Current voice state */
  state: VoiceState;
  /** Current mode */
  mode: VoiceMode;
  /** Manual mode: Start recording */
  startRecording: () => void;
  /** Manual mode: Stop recording and send */
  stopRecording: () => Promise<void>;
  /** Manual mode: Cancel recording */
  cancelRecording: () => void;
  /** Check if currently recording (manual mode) */
  isRecording: boolean;
}

/**
 * Factory function to create the useVoiceEngine hook with injected dependencies.
 */
export function createUseVoiceEngine(deps: VoiceEngineDependencies) {
  return function useVoiceEngine(options: UseVoiceEngineOptions): UseVoiceEngineReturn {
    const engineRef = useRef<VoiceEngine | null>(null);
    const stateRef = useRef<VoiceState>('idle');

    // Initialize engine
    useEffect(() => {
      const engine = new VoiceEngine(deps);
      engineRef.current = engine;

      engine.initialize().catch((error) => {
        deps.logger.error('Failed to initialize voice engine', { error });
      });

      return () => {
        engine.dispose();
        engineRef.current = null;
      };
    }, []); // deps are stable (injected at factory creation time)

    // Sync store changes to engine
    useEffect(() => {
      engineRef.current?.syncWithStore();
    }, [options.voiceMode, options.isMuted, options.connectionStatus]);

    // Update local state ref
    useEffect(() => {
      const checkState = () => {
        if (engineRef.current) {
          stateRef.current = engineRef.current.getState();
        }
      };

      // Poll state (in a real impl, you'd use a subscription)
      const interval = setInterval(checkState, 50);
      return () => clearInterval(interval);
    }, []);

    const startRecording = useCallback(() => {
      engineRef.current?.startRecording();
    }, []);

    const stopRecording = useCallback(async () => {
      await engineRef.current?.stopRecording();
    }, []);

    const cancelRecording = useCallback(() => {
      engineRef.current?.cancelRecording();
    }, []);

    return {
      state: stateRef.current,
      mode: engineRef.current?.getMode() ?? options.voiceMode,
      startRecording,
      stopRecording,
      cancelRecording,
      isRecording: stateRef.current === 'recording',
    };
  };
}

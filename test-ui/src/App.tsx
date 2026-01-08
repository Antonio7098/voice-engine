import { useState, useEffect, useCallback, useRef } from 'react';
import {
  VoiceEngine,
  VoiceEngineDependencies,
} from '@voice-engine/engine/voice-engine';
import {
  IVADService,
  IRecordingService,
  IAudioPlaybackService,
  IVoiceWebSocketService,
  IVoiceStore,
  ILogger,
  VADCallbacks,
  RecordingCallbacks,
  PlaybackCallbacks,
  STTResult,
} from '@voice-engine/services/interfaces';
import {
  VoiceState,
  VoiceMode,
  AudioData,
  AudioChunk,
} from '@voice-engine/types';
import { AudioQueueManager } from '@voice-engine/audio/audio-queue-manager';

// ============================================================================
// Mock Services
// ============================================================================

class TestLogger implements ILogger {
  private logs: Array<{ level: string; message: string; ts: Date }> = [];
  private onLog: ((l: string, m: string) => void) | null = null;

  setOnLog(fn: (level: string, message: string) => void) {
    this.onLog = fn;
  }

  debug(message: string, _meta?: Record<string, unknown>): void {
    this.log('debug', message);
  }
  info(message: string, _meta?: Record<string, unknown>): void {
    this.log('info', message);
  }
  warn(message: string, _meta?: Record<string, unknown>): void {
    this.log('warn', message);
  }
  error(message: string, _meta?: Record<string, unknown>): void {
    this.log('error', message);
  }

  private log(level: string, message: string) {
    this.logs.push({ level, message, ts: new Date() });
    this.onLog?.(level, message);
  }

  getLogs() { return this.logs; }
  clear() { this.logs = []; }
}

class MockStore implements IVoiceStore {
  private voiceState: VoiceState = 'idle';
  private voiceMode: VoiceMode = 'auto';
  private isMuted = true;
  private connectionStatus: 'connected' | 'disconnected' | 'connecting' = 'disconnected';
  private playbackRate = 1.0;
  private sessionId: string | null = null;
  private onboarding = false;
  private listeners: Set<(state: string) => void> = new Set();

  getVoiceMode() { return this.voiceMode; }
  getIsMuted() { return this.isMuted; }
  getConnectionStatus() { return this.connectionStatus; }
  getSessionId() { return this.sessionId; }
  isOnboarding() { return this.onboarding; }
  getTtsPlaybackRate() { return this.playbackRate; }

  setVoiceState(state: string) {
    const prev = this.voiceState;
    this.voiceState = state as VoiceState;
    if (prev !== state) {
      this.listeners.forEach(cb => cb(state));
    }
  }
  setCurrentVolume(_v: number) {}
  showNotification(_type: 'warning' | 'info', _message: string) {}

  _setMode(m: VoiceMode) { this.voiceMode = m; }
  _setMuted(m: boolean) { this.isMuted = m; }
  _setConnected(c: boolean) { this.connectionStatus = c ? 'connected' : 'disconnected'; }
  _getState() { return this.voiceState; }
  subscribe(cb: (state: string) => void) {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }
}

class MockVADService implements IVADService {
  private callbacks: VADCallbacks | null = null;
  private active = false;

  async start(cb: VADCallbacks) { this.callbacks = cb; this.active = true; return true; }
  stop() { this.active = false; this.callbacks = null; }
  stopAndSend() {
    this.active = false;
    if (this.callbacks?.onSpeechEnd) {
      this.callbacks.onSpeechEnd({ base64: 'test', format: 'webm' });
    }
  }
  isActive() { return this.active; }

  simulateSpeechStart() {
    if (this.active && this.callbacks?.onSpeechStart) {
      this.callbacks.onSpeechStart();
    }
  }
  simulateSpeechEnd() {
    if (this.callbacks?.onSpeechEnd) {
      this.callbacks.onSpeechEnd({ base64: 'test', format: 'webm' });
    }
  }
}

class MockRecordingService implements IRecordingService {
  private callbacks: RecordingCallbacks | null = null;
  private recording = false;

  async start(cb: RecordingCallbacks) { this.callbacks = cb; this.recording = true; return true; }
  async stop() { this.recording = false; return { base64: 'test', format: 'webm' }; }
  cancel() { this.recording = false; this.callbacks = null; }
  isRecording() { return this.recording; }
}

class MockPlaybackService implements IAudioPlaybackService {
  private callbacks: PlaybackCallbacks | null = null;
  private playing = false;
  private paused = false;

  setCallbacks(cb: PlaybackCallbacks) { this.callbacks = cb; }
  async play(chunk: AudioChunk) {
    this.playing = true; this.paused = false;
    this.callbacks?.onChunkStart(chunk.id);
    setTimeout(() => {
      this.callbacks?.onChunkComplete(chunk.id);
      if (chunk.isFinal) this.callbacks?.onAllComplete();
      this.playing = false;
    }, chunk.durationMs || 1000);
    return true;
  }
  pause() { if (this.playing) this.paused = true; }
  resume() { if (this.paused) this.paused = false; }
  stop() { this.playing = false; this.paused = false; }
  preload(_c: AudioChunk) {}
  isPlaying() { return this.playing && !this.paused; }
  isPaused() { return this.paused; }
  getPosition() { return 0; }
  hasPreloadedChunk() { return false; }
}

class MockWebSocketService implements IVoiceWebSocketService {
  private ttsHandler: ((c: AudioChunk) => void) | null = null;
  private sttHandler: ((r: STTResult) => void) | null = null;
  private connHandler: ((c: boolean) => void) | null = null;
  private connected = false;
  private seq = 0;

  isConnected() { return this.connected; }
  async startRecording(_f: string) {}
  async sendAudioChunk(_b: string) {}
  async endRecording() {}
  async cancelRecording() {}

  onTTSChunk(cb: (c: AudioChunk) => void) { this.ttsHandler = cb; return () => {}; }
  onSTTResult(cb: (r: STTResult) => void) { this.sttHandler = cb; return () => {}; }
  onConnectionChange(cb: (c: boolean) => void) { this.connHandler = cb; return () => {}; }

  async connect() {
    if (!this.connected) {
      this.connected = true;
      this.connHandler?.(true);
    }
  }
  async disconnect() {
    this.connected = false;
    this.connHandler?.(false);
  }

  async simulateSTT(text: string, isEmpty: boolean) {
    this.sttHandler?.({ text, isEmpty, responseId: `resp-${Date.now()}` });
  }

  async deliverTTS(text: string, isFinal: boolean, responseId = 'resp-test') {
    this.seq++;
    const chunk: AudioChunk = {
      id: `chunk-${this.seq}`,
      data: btoa(text),
      format: 'mp3',
      isFinal,
      durationMs: text.length * 50,
      sequenceNumber: this.seq - 1,
      responseId,
    };
    this.ttsHandler?.(chunk);
  }
}

class MockAudioContextService {
  async prewarm() {}
  isUnlocked() { return true; }
}

// ============================================================================
// App Component
// ============================================================================

function App() {
  // Services
  const [store] = useState(() => new MockStore());
  const [vad] = useState(() => new MockVADService());
  const [recording] = useState(() => new MockRecordingService());
  const [playback] = useState(() => new MockPlaybackService());
  const [websocket] = useState(() => new MockWebSocketService());
  const [logger] = useState(() => new TestLogger());
  const queueManager = useRef(() => new AudioQueueManager()).current;

  // Engine
  const [engine, setEngine] = useState<VoiceEngine | null>(null);

  // State
  const [state, setState] = useState<VoiceState>('idle');
  const [mode, setMode] = useState<VoiceMode>('auto');
  const [isMuted, setIsMuted] = useState(true);
  const [isConnected, setIsConnected] = useState(false);
  const [queue, setQueue] = useState<Array<AudioChunk & { position: number }>>([]);
  const [logs, setLogs] = useState<Array<{ level: string; message: string; ts: Date }>>([]);
  const [micLevel, setMicLevel] = useState(0);
  const [recordingAudio, setRecordingAudio] = useState(false);

  // Simulation inputs
  const [sttText, setSttText] = useState('Hello, how are you?');
  const [ttsText, setTtsText] = useState('I am doing well, thank you for asking!');
  const [sttEmpty, setSttEmpty] = useState(false);

  // Initialize engine
  useEffect(() => {
    const deps: VoiceEngineDependencies = {
      vad, recording, playback, websocket,
      audioContext: new MockAudioContextService(),
      store, logger,
    };
    const eng = new VoiceEngine(deps);
    eng.initialize();
    setEngine(eng);

    // Subscribe to store changes
    const unsub = store.subscribe((s) => {
      setState(s as VoiceState);
      if (s === 'speech_detected' || s === 'barge_in') {
        // Simulate VAD activity
        setMicLevel(80 + Math.random() * 20);
      } else if (s === 'recording') {
        setRecordingAudio(true);
      } else {
        setMicLevel(0);
        setRecordingAudio(false);
      }
    });

    // Setup playback callbacks
    playback.setCallbacks({
      onChunkStart: (id) => logger.debug(`Playback started: ${id}`),
      onChunkComplete: (id) => {
        logger.debug(`Playback complete: ${id}`);
        queueManager.updatePosition(0);
      },
      onPositionUpdate: (pos) => queueManager.updatePosition(pos),
      onAllComplete: () => {
        logger.info('All playback complete');
        setQueue([]);
      },
      onError: (e) => logger.error(e.message),
    });

    // Setup logger
    logger.setOnLog((level, message) => {
      setLogs(prev => [...prev.slice(-100), { level, message, ts: new Date() }]);
    });

    return () => {
      unsub();
      eng.shutdown();
    };
  }, []);

  // Update queue display
  useEffect(() => {
    const chunks: Array<AudioChunk & { position: number }> = [];
    for (let i = 0; i < queueManager.length; i++) {
      const chunk = queueManager.current();
      if (chunk) {
        chunks.push({ ...chunk, position: queueManager['currentPositionMs'] });
        queueManager.advance();
      }
    }
    setQueue(chunks);
  }, [queueManager]);

  // Actions
  const toggleMode = useCallback((newMode: VoiceMode) => {
    setMode(newMode);
    store._setMode(newMode);
    engine?.syncWithStore();
    logger.info(`Mode changed to ${newMode}`);
  }, [engine, logger, store]);

  const toggleMute = useCallback(() => {
    const newMuted = !isMuted;
    setIsMuted(newMuted);
    store._setMuted(newMuted);
    engine?.syncWithStore();
  }, [engine, isMuted, store, logger]);

  const toggleConnection = useCallback(async () => {
    if (isConnected) {
      await websocket.disconnect();
      store._setConnected(false);
      setIsConnected(false);
    } else {
      await websocket.connect();
      store._setConnected(true);
      setIsConnected(true);
    }
  }, [isConnected, websocket, store]);

  const handleSimulateSpeech = useCallback(() => {
    vad.simulateSpeechStart();
    setTimeout(() => vad.simulateSpeechEnd(), 1500);
  }, [vad]);

  const handleStartRecording = useCallback(() => {
    engine?.startRecording();
  }, [engine]);

  const handleStopRecording = useCallback(async () => {
    await engine?.stopRecording();
  }, [engine]);

  const handleSimulateSTT = useCallback(async () => {
    await websocket.simulateSTT(sttText, sttEmpty);
  }, [websocket, sttText, sttEmpty]);

  const handleDeliverTTS = useCallback(async () => {
    await websocket.deliverTTS(ttsText, true);
  }, [websocket, ttsText]);

  const handleBargeIn = useCallback(() => {
    const ctx = queueManager.createBargeInContext();
    engine?.dispatchEvent({ type: 'BARGE_IN_START', context: ctx });
    vad.simulateSpeechStart();
  }, [engine, vad, queueManager]);

  const handleClearLogs = useCallback(() => {
    logger.clear();
    setLogs([]);
  }, [logger]);

  return (
    <div className="app">
      <h1>🎙️ Voice Engine Test UI</h1>

      <div className="grid">
        {/* State Panel */}
        <div className="panel">
          <h2>Current State</h2>
          <div className="state-display">
            <div className={`state-value ${state}`}>{state}</div>
          </div>

          <div className="status-badges">
            <span className={`badge ${isMuted ? 'muted' : 'connected'}`}>
              {isMuted ? '🔇 Muted' : '🔊 Unmuted'}
            </span>
            <span className={`badge ${isConnected ? 'connected' : 'disconnected'}`}>
              {isConnected ? '🟢 Connected' : '🔴 Disconnected'}
            </span>
            <span className="badge" style={{ background: '#0f3460', color: '#888' }}>
              {mode.toUpperCase()}
            </span>
          </div>

          <div className="toggle-group">
            <button
              className={`toggle-btn ${mode === 'auto' ? 'active' : ''}`}
              onClick={() => toggleMode('auto')}
            >
              Auto Mode
            </button>
            <button
              className={`toggle-btn ${mode === 'manual' ? 'active' : ''}`}
              onClick={() => toggleMode('manual')}
            >
              Manual Mode
            </button>
          </div>

          <div className="controls">
            <button className="btn btn-secondary" onClick={toggleMute}>
              {isMuted ? '🔊 Unmute' : '🔇 Mute'}
            </button>
            <button className="btn btn-secondary" onClick={toggleConnection}>
              {isConnected ? 'Disconnect' : 'Connect'}
            </button>
          </div>

          <div className="mic-viz">
            {Array.from({ length: 12 }).map((_, i) => (
              <div
                key={i}
                className={`mic-bar ${(state === 'speech_detected' || state === 'barge_in' || recordingAudio) ? 'active' : ''}`}
                style={{
                  height: recordingAudio ? `${10 + Math.sin(i * 0.8) * 30}px` : '10px',
                  animationDelay: `${i * 0.1}s`
                }}
              />
            ))}
          </div>
        </div>

        {/* Queue Panel */}
        <div className="panel">
          <h2>Audio Queue</h2>
          <div className="queue-list">
            {queue.length === 0 ? (
              <div style={{ color: '#666', textAlign: 'center', padding: '20px' }}>
                Queue is empty
              </div>
            ) : (
              queue.map((chunk, i) => (
                <div
                  key={chunk.id}
                  className={`queue-item ${chunk.isFinal ? 'final' : ''}`}
                >
                  <span>{i + 1}. {chunk.id}</span>
                  <span style={{ color: chunk.isFinal ? '#00ff88' : '#ffaa00' }}>
                    {chunk.isFinal ? '✓ Final' : '○ Partial'}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Auto Mode Controls */}
        <div className="panel">
          <h2>Auto Mode Controls</h2>
          <div className="controls">
            <button className="btn btn-primary" onClick={handleSimulateSpeech}>
              🤐 Simulate Speech
            </button>
            <button className="btn btn-warning" onClick={handleBargeIn}>
              👆 Simulate Barge-in
            </button>
          </div>
          <p style={{ color: '#666', fontSize: '0.85rem' }}>
            Simulate VAD detection and speech. Barge-in interrupts TTS playback.
          </p>
        </div>

        {/* Manual Mode Controls */}
        <div className="panel">
          <h2>Manual Mode Controls</h2>
          <div className="controls">
            <button
              className="btn btn-danger btn-mic"
              onMouseDown={handleStartRecording}
              onMouseUp={handleStopRecording}
              onMouseLeave={handleStopRecording}
            >
              🎤
            </button>
          </div>
          <p style={{ color: '#666', fontSize: '0.85rem', textAlign: 'center' }}>
            Hold to record, release to send
          </p>
        </div>

        {/* STT Simulation */}
        <div className="panel">
          <h2>Simulate STT Result</h2>
          <div className="input-group">
            <label>Recognized Text</label>
            <textarea
              value={sttText}
              onChange={(e) => setSttText(e.target.value)}
              placeholder="Text recognized by STT..."
            />
          </div>
          <div className="input-group">
            <label style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <input
                type="checkbox"
                checked={sttEmpty}
                onChange={(e) => setSttEmpty(e.target.checked)}
              />
              Empty result (no speech detected)
            </label>
          </div>
          <button className="btn btn-success" onClick={handleSimulateSTT}>
            📝 Deliver STT Result
          </button>
        </div>

        {/* TTS Simulation */}
        <div className="panel">
          <h2>Simulate TTS Response</h2>
          <div className="input-group">
            <label>TTS Text</label>
            <textarea
              value={ttsText}
              onChange={(e) => setTtsText(e.target.value)}
              placeholder="Text for TTS to speak..."
            />
          </div>
          <button className="btn btn-primary" onClick={handleDeliverTTS}>
            🔊 Deliver TTS Chunk
          </button>
        </div>

        {/* Logs Panel */}
        <div className="panel" style={{ gridColumn: '1 / -1' }}>
          <div className="section-title">
            <h2>Event Log</h2>
            <span>{logs.length} events</span>
            <button className="btn btn-secondary" style={{ marginLeft: 'auto' }} onClick={handleClearLogs}>
              Clear
            </button>
          </div>
          <div className="log-list">
            {logs.slice().reverse().map((log, i) => (
              <div key={i} className={`log-item ${log.level}`}>
                <span style={{ color: '#666', marginRight: '10px' }}>
                  {log.ts.toLocaleTimeString()}
                </span>
                {log.message}
              </div>
            ))}
            {logs.length === 0 && (
              <div style={{ color: '#666', textAlign: 'center', padding: '20px' }}>
                No events yet
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default App;

// voice/test/index.ts - Minimal test harness for voice-engine
// Run with: npm run test:harness

import { VoiceEngine, VoiceEngineDependencies } from '../src/engine/voice-engine';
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
} from '../src/services/interfaces';
import {
  VoiceState,
  VoiceMode,
  AudioData,
  AudioChunk,
} from '../src/types';
import { AudioQueueManager } from '../src/audio/audio-queue-manager';

// ============================================================================
// Observability - Logger with pretty output
// ============================================================================

class TestLogger implements ILogger {
  private logs: Array<{ level: string; message: string; meta?: Record<string, unknown> }> = [];

  private format(level: string, message: string, meta?: Record<string, unknown>): string {
    const timestamp = new Date().toISOString().split('T')[1].slice(0, 8);
    const metaStr = meta ? JSON.stringify(meta, null, 2) : '';
    return `[${timestamp}] [${level.padEnd(5)}] ${message} ${metaStr}`;
  }

  debug(message: string, meta?: Record<string, unknown>): void {
    this.logs.push({ level: 'DEBUG', message, meta });
    console.debug(this.format('DEBUG', message, meta));
  }

  info(message: string, meta?: Record<string, unknown>): void {
    this.logs.push({ level: 'INFO', message, meta });
    console.log(this.format('INFO', message, meta));
  }

  warn(message: string, meta?: Record<string, unknown>): void {
    this.logs.push({ level: 'WARN', message, meta });
    console.warn(this.format('WARN', message, meta));
  }

  error(message: string, meta?: Record<string, unknown>): void {
    this.logs.push({ level: 'ERROR', message, meta });
    console.error(this.format('ERROR', message, meta));
  }

  getLogs(): typeof this.logs {
    return this.logs;
  }

  clear(): void {
    this.logs = [];
  }
}

// ============================================================================
// Mock Store - Implements IVoiceStore
// ============================================================================

class MockStore implements IVoiceStore {
  private voiceState: VoiceState = 'idle';
  private voiceMode: VoiceMode = 'auto';
  private isMuted = true; // Start muted for safety
  private connectionStatus: 'connected' | 'disconnected' | 'connecting' = 'disconnected';
  private volume = 0;
  private playbackRate = 1.0;
  private sessionId: string | null = null;
  private onboarding = false;

  private listeners: Set<(state: string) => void> = new Set();

  // IVoiceStore implementation
  getVoiceMode(): 'auto' | 'manual' {
    return this.voiceMode;
  }

  getIsMuted(): boolean {
    return this.isMuted;
  }

  getConnectionStatus(): 'connected' | 'disconnected' | 'connecting' {
    return this.connectionStatus;
  }

  getSessionId(): string | null {
    return this.sessionId;
  }

  isOnboarding(): boolean {
    return this.onboarding;
  }

  getTtsPlaybackRate(): number {
    return this.playbackRate;
  }

  setVoiceState(state: string): void {
    const prev = this.voiceState;
    this.voiceState = state as VoiceState;
    if (prev !== state) {
      console.log(`  STATE CHANGE: ${prev} -> ${state}`);
      this.listeners.forEach((cb) => cb(state));
    }
  }

  setCurrentVolume(volume: number): void {
    this.volume = volume;
  }

  showNotification(type: 'warning' | 'info', message: string): void {
    console.log(`  NOTIFICATION [${type}]: ${message}`);
  }

  // Test helpers (not part of IVoiceStore)
  _setVoiceModeForTest(mode: VoiceMode): void {
    this.voiceMode = mode;
  }

  _setMutedForTest(muted: boolean): void {
    this.isMuted = muted;
  }

  _setConnectionStatusForTest(status: 'connected' | 'disconnected' | 'connecting'): void {
    this.connectionStatus = status;
  }

  _getInternalState(): VoiceState {
    return this.voiceState;
  }

  subscribe(listener: (state: string) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

// ============================================================================
// Mock VAD Service
// ============================================================================

class MockVADService implements IVADService {
  private callbacks: VADCallbacks | null = null;
  private active = false;
  private speechStartTimer: ReturnType<typeof setTimeout> | null = null;
  private speechEndTimer: ReturnType<typeof setTimeout> | null = null;

  async start(cb: VADCallbacks): Promise<boolean> {
    this.callbacks = cb;
    this.active = true;
    console.log('  [VAD] Started');
    return true;
  }

  stop(): void {
    this.stopTimers();
    this.active = false;
    this.callbacks = null;
    console.log('  [VAD] Stopped');
  }

  stopAndSend(): void {
    this.stopTimers();
    this.active = false;
    console.log('  [VAD] Stop and send (mute-to-send)');
    if (this.callbacks?.onSpeechEnd) {
      this.callbacks.onSpeechEnd(this.createMockAudio());
    }
  }

  isActive(): boolean {
    return this.active;
  }

  // Simulation methods
  simulateSpeechStart(): void {
    if (this.active && this.callbacks?.onSpeechStart) {
      console.log('  [VAD] Speech detected (simulated)');
      this.callbacks.onSpeechStart();
    }
  }

  simulateSpeechEnd(audio?: AudioData): void {
    if (this.callbacks?.onSpeechEnd) {
      console.log('  [VAD] Speech ended (simulated)');
      this.callbacks.onSpeechEnd(audio || this.createMockAudio());
    }
  }

  stopTimers(): void {
    if (this.speechStartTimer) clearTimeout(this.speechStartTimer);
    if (this.speechEndTimer) clearTimeout(this.speechEndTimer);
  }

  private createMockAudio(): AudioData {
    return {
      base64: 'AQIDBA=='.repeat(100),
      format: 'webm',
    };
  }
}

// ============================================================================
// Mock Recording Service
// ============================================================================

class MockRecordingService implements IRecordingService {
  private callbacks: RecordingCallbacks | null = null;
  private recording = false;

  async start(cb: RecordingCallbacks): Promise<boolean> {
    this.callbacks = cb;
    this.recording = true;
    console.log('  [REC] Recording started');
    return true;
  }

  async stop(): Promise<AudioData | null> {
    this.recording = false;
    console.log('  [REC] Recording stopped');
    return this.createMockAudio();
  }

  cancel(): void {
    this.recording = false;
    this.callbacks = null;
    console.log('  [REC] Recording cancelled');
  }

  isRecording(): boolean {
    return this.recording;
  }

  private createMockAudio(): AudioData {
    return {
      base64: 'BAUG'.repeat(50),
      format: 'webm',
    };
  }
}

// ============================================================================
// Mock Audio Playback Service
// ============================================================================

class MockPlaybackService implements IAudioPlaybackService {
  private callbacks: PlaybackCallbacks | null = null;
  private currentChunk: AudioChunk | null = null;
  private playing = false;
  private paused = false;
  private position = 0;
  private timer: ReturnType<typeof setInterval> | null = null;

  setCallbacks(cb: PlaybackCallbacks): void {
    this.callbacks = cb;
  }

  async play(chunk: AudioChunk, rate: number = 1.0): Promise<boolean> {
    this.currentChunk = chunk;
    this.playing = true;
    this.paused = false;
    this.position = 0;
    console.log(`  [PLAY] Started: ${chunk.id} (rate: ${rate}x)`);

    if (this.callbacks?.onChunkStart) {
      this.callbacks.onChunkStart(chunk.id);
    }

    this.startTimer(chunk.durationMs / rate);
    return true;
  }

  pause(): void {
    if (this.playing && !this.paused) {
      this.paused = true;
      this.stopTimer();
      console.log('  [PLAY] Paused');
    }
  }

  resume(): void {
    if (this.paused && this.currentChunk) {
      this.paused = false;
      console.log('  [PLAY] Resumed');
      this.startTimer(this.currentChunk.durationMs - this.position);
    }
  }

  stop(): void {
    this.playing = false;
    this.paused = false;
    this.currentChunk = null;
    this.position = 0;
    this.stopTimer();
    console.log('  [PLAY] Stopped');
  }

  preload(_chunk: AudioChunk): void {
    // Simplified
  }

  isPlaying(): boolean {
    return this.playing && !this.paused;
  }

  isPaused(): boolean {
    return this.paused;
  }

  getPosition(): number {
    return this.position;
  }

  hasPreloadedChunk(): boolean {
    return false;
  }

  private startTimer(durationMs: number): void {
    this.stopTimer();
    const interval = 100;
    const steps = Math.ceil(durationMs / interval);

    this.timer = setInterval(() => {
      this.position += interval;

      if (this.callbacks?.onPositionUpdate) {
        this.callbacks.onPositionUpdate(this.position);
      }

      if (this.position >= durationMs) {
        this.handleComplete();
      }
    }, interval);
  }

  private stopTimer(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private handleComplete(): void {
    this.stopTimer();
    const chunkId = this.currentChunk?.id || 'unknown';
    const isFinal = this.currentChunk?.isFinal || false;

    if (this.callbacks?.onChunkComplete) {
      this.callbacks.onChunkComplete(chunkId);
    }

    if (isFinal && this.callbacks?.onAllComplete) {
      this.callbacks.onAllComplete();
    }

    this.playing = false;
    this.currentChunk = null;
    console.log(`  [PLAY] Complete: ${chunkId}, final: ${isFinal}`);
  }
}

// ============================================================================
// Mock WebSocket Service
// ============================================================================

type TTSHandler = (chunk: AudioChunk) => void;
type STTHandler = (result: STTResult) => void;
type ConnHandler = (connected: boolean) => void;

class MockWebSocketService implements IVoiceWebSocketService {
  private ttsHandler: TTSHandler | null = null;
  private sttHandler: STTHandler | null = null;
  private connHandler: ConnHandler | null = null;
  private connected = false;
  private chunkSeq = 0;

  isConnected(): boolean {
    return this.connected;
  }

  async startRecording(_format: string): Promise<void> {
    console.log('  [WS] Start recording');
  }

  async sendAudioChunk(_base64: string): Promise<void> {
    // console.log(`  [WS] Sent audio`);
  }

  async endRecording(): Promise<void> {
    console.log('  [WS] End recording');
  }

  async cancelRecording(): Promise<void> {
    console.log('  [WS] Cancel recording');
  }

  onTTSChunk(cb: TTSHandler): () => void {
    this.ttsHandler = cb;
    return () => (this.ttsHandler = null);
  }

  onSTTResult(cb: STTHandler): () => void {
    this.sttHandler = cb;
    return () => (this.sttHandler = null);
  }

  onConnectionChange(cb: ConnHandler): () => void {
    this.connHandler = cb;
    return () => (this.connHandler = null);
  }

  // Test helpers
  async _connect(): Promise<void> {
    if (!this.connected) {
      console.log('  [WS] Connecting...');
      await new Promise((r) => setTimeout(r, 100));
      this.connected = true;
      console.log('  [WS] Connected');
      if (this.connHandler) this.connHandler(true);
    }
  }

  async _disconnect(): Promise<void> {
    if (this.connected) {
      this.connected = false;
      console.log('  [WS] Disconnected');
      if (this.connHandler) this.connHandler(false);
    }
  }

  async _simulateSTT(text: string, isEmpty: boolean): Promise<void> {
    console.log(`  [WS] STT result: "${text}" (empty: ${isEmpty})`);
    if (this.sttHandler) {
      this.sttHandler({
        text,
        isEmpty,
        responseId: `resp-${Date.now()}`,
      });
    }
  }

  async _deliverTTS(text: string, isFinal: boolean, responseId: string = 'resp-test'): Promise<void> {
    this.chunkSeq++;
    const chunk: AudioChunk = {
      id: `chunk-${this.chunkSeq}`,
      data: btoa(text),
      format: 'mp3',
      isFinal,
      durationMs: text.length * 50,
      sequenceNumber: this.chunkSeq - 1,
      responseId,
    };
    console.log(`  [WS] TTS chunk: ${chunk.id} (final: ${isFinal})`);
    if (this.ttsHandler) {
      this.ttsHandler(chunk);
    }
  }
}

// ============================================================================
// Mock Audio Context Service
// ============================================================================

class MockAudioContextService implements IAudioContextService {
  async prewarm(): Promise<void> {
    console.log('  [AUDIO] Context prewarmed');
  }

  isUnlocked(): boolean {
    return true;
  }
}

// ============================================================================
// Test Harness
// ============================================================================

interface TestScenario {
  name: string;
  mode: VoiceMode;
  steps: Array<{
    action: string;
    expectedState?: VoiceState;
  }>;
}

class TestHarness {
  private store = new MockStore();
  private vad = new MockVADService();
  private recording = new MockRecordingService();
  private playback = new MockPlaybackService();
  private websocket = new MockWebSocketService();
  private audioContext = new MockAudioContextService();
  private logger = new TestLogger();
  private queueManager = new AudioQueueManager();
  private engine: VoiceEngine | null = null;

  constructor() {
    this.playback.setCallbacks({
      onChunkStart: (id) => this.logger.debug(`Chunk start: ${id}`, { id }),
      onChunkComplete: (id) => this.logger.debug(`Chunk complete: ${id}`, { id }),
      onPositionUpdate: (pos) => {
        this.queueManager.updatePosition(pos);
      },
      onAllComplete: () => this.logger.info('All complete'),
      onError: (err) => this.logger.error(err.message, { error: err.message }),
    });
  }

  createEngine(): VoiceEngine {
    const deps: VoiceEngineDependencies = {
      vad: this.vad,
      recording: this.recording,
      playback: this.playback,
      audioContext: this.audioContext,
      websocket: this.websocket,
      store: this.store,
      logger: this.logger,
    };
    this.engine = new VoiceEngine(deps);
    return this.engine;
  }

  async initialize(): Promise<void> {
    await this.engine!.initialize();
  }

  // Actions
  async connect(): Promise<void> {
    await this.websocket._connect();
    this.store._setConnectionStatusForTest('connected');
  }

  async disconnect(): Promise<void> {
    await this.websocket._disconnect();
    this.store._setConnectionStatusForTest('disconnected');
  }

  setMode(mode: VoiceMode): void {
    this.store._setVoiceModeForTest(mode);
    this.engine?.syncWithStore();
  }

  unmute(): void {
    this.store._setMutedForTest(false);
    this.engine?.syncWithStore();
  }

  mute(): void {
    this.store._setMutedForTest(true);
    this.engine?.syncWithStore();
  }

  async simulateUserSpeaks(durationMs: number = 1000): Promise<void> {
    console.log(`\n🤐 User speaks (${durationMs}ms)...`);
    this.vad.simulateSpeechStart();
    await new Promise((r) => setTimeout(r, durationMs));
    console.log('🤐 User stops');
    this.vad.simulateSpeechEnd();
  }

  startRecording(): void {
    console.log('\n🔴 Record button pressed');
    this.engine?.startRecording();
  }

  async stopRecording(): Promise<void> {
    console.log('🔴 Record button released');
    await this.engine?.stopRecording();
  }

  async simulateSTT(text: string, isEmpty: boolean = false): Promise<void> {
    console.log(`\n📝 STT: "${text}"`);
    await this.websocket._simulateSTT(text, isEmpty);
  }

  async deliverTTS(text: string, isFinal: boolean = true): Promise<void> {
    console.log(`\n🔊 TTS: "${text}"`);
    await this.websocket._deliverTTS(text, isFinal);
  }

  // State info
  getState(): VoiceState {
    return this.store._getInternalState();
  }

  getRefs() {
    return {
      vad: this.vad,
      recording: this.recording,
      playback: this.playback,
      websocket: this.websocket,
      store: this.store,
      logger: this.logger,
      queueManager: this.queueManager,
      engine: this.engine,
    };
  }

  printState(): void {
    const state = this.getState();
    console.log('\n' + '='.repeat(50));
    console.log(`  STATE: ${state}`);
    console.log(`  QUEUE: ${this.queueManager.length} chunks`);
    console.log('='.repeat(50) + '\n');
  }
}

// ============================================================================
// Test Scenarios
// ============================================================================

const scenarios: TestScenario[] = [
  {
    name: 'Auto Mode - Basic Conversation',
    mode: 'auto',
    steps: [
      { action: 'Connect and unmute' },
      { action: 'User speaks' },
      { action: 'STT returns text' },
      { action: 'TTS delivers response' },
    ],
  },
  {
    name: 'Auto Mode - Barge-in Flow',
    mode: 'auto',
    steps: [
      { action: 'Connect, unmute, deliver TTS' },
      { action: 'User interrupts (barge-in)' },
      { action: 'STT returns empty' },
    ],
  },
  {
    name: 'Manual Mode - Push to Talk',
    mode: 'manual',
    steps: [
      { action: 'Connect and unmute' },
      { action: 'Press record button' },
      { action: 'Release record button' },
      { action: 'STT returns text' },
      { action: 'TTS delivers response' },
    ],
  },
  {
    name: 'Mute-to-Send (Auto Mode)',
    mode: 'auto',
    steps: [
      { action: 'Connect, unmute, start speaking' },
      { action: 'Mute while speaking' },
    ],
  },
];

// ============================================================================
// Runner
// ============================================================================

async function runScenario(scenario: TestScenario): Promise<void> {
  console.log('\n' + '#'.repeat(60));
  console.log(`# TEST: ${scenario.name}`);
  console.log('#'.repeat(60));

  const h = new TestHarness();
  const engine = h.createEngine();
  await h.initialize();

  h.setMode(scenario.mode);

  for (let i = 0; i < scenario.steps.length; i++) {
    const step = scenario.steps[i];
    console.log(`\n--- Step ${i + 1}/${scenario.steps.length}: ${step.action} ---`);

    switch (step.action) {
      case 'Connect and unmute':
        await h.connect();
        h.unmute();
        break;
      case 'Connect, unmute, deliver TTS':
        await h.connect();
        h.unmute();
        await h.deliverTTS('This is a long response that will be interrupted.');
        break;
      case 'User speaks':
        await h.simulateUserSpeaks(1500);
        break;
      case 'User speaks (barge-in speech)':
        await h.simulateUserSpeaks(800);
        break;
      case 'User interrupts (barge-in)':
        await new Promise((r) => setTimeout(r, 500));
        console.log('\n👆 User barges in');
        h.getRefs().vad.simulateSpeechStart();
        const ctx = h.getRefs().queueManager.createBargeInContext();
        engine.dispatchEvent({ type: 'BARGE_IN_START', context: ctx });
        break;
      case 'STT returns text':
        await h.simulateSTT('Hello, how are you?', false);
        break;
      case 'STT returns empty':
        await h.simulateSTT('', true);
        break;
      case 'TTS delivers response':
        await h.deliverTTS('I am doing well, thank you!');
        break;
      case 'Press record button':
        h.startRecording();
        break;
      case 'Release record button':
        await h.stopRecording();
        break;
      case 'Connect, unmute, start speaking':
        await h.connect();
        h.unmute();
        console.log('\n🤐 User starts speaking...');
        h.getRefs().vad.simulateSpeechStart();
        break;
      case 'Mute while speaking':
        h.mute(); // Should trigger STOP_VAD_AND_SEND
        break;
    }

    h.printState();
    await new Promise((r) => setTimeout(r, 500));
  }

  console.log('\n✅ Test complete!\n');
}

async function main(): Promise<void> {
  console.log(`
╔══════════════════════════════════════════════════════════════╗
║           Voice Engine Test Harness                          ║
║  Testing: State transitions, queue, VAD, STT, TTS, barge-in  ║
╚══════════════════════════════════════════════════════════════╝
  `);

  for (const scenario of scenarios) {
    await runScenario(scenario);
  }

  console.log('\n🎉 All scenarios completed!\n');
}

main().catch(console.error);

// Export for external use
export { TestHarness, MockStore, MockVADService, MockRecordingService, MockPlaybackService, MockWebSocketService, TestLogger, scenarios };

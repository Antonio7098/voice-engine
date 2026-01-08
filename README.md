# Voice Engine

A flexible, dependency-injected voice interaction engine with VAD support, barge-in capabilities, and React integration.

## Features

- **Two Operation Modes**: Auto mode (VAD-controlled) and Manual mode (button-controlled)
- **Voice Activity Detection (VAD)**: Automatic speech detection and handling
- **Barge-in Support**: Users can interrupt TTS playback by speaking
- **Audio Queue Management**: Sequential TTS chunk playback with context preservation
- **Dependency Injection**: Easily adapt to different STT/TTS/backends
- **React Integration**: Ready-to-use React hook factory
- **State Machine**: Clean, predictable state transitions
- **Zero External Dependencies**: Pure TypeScript, no runtime deps

## Installation

```bash
npm install voice-engine
# or
yarn add voice-engine
```

Peer dependency (must be installed separately):
```bash
npm install react@>=18.0.0
```

## Quick Start

### 1. Implement Service Interfaces

Create implementations for the required service interfaces:

```typescript
import { IVADService, IAudioPlaybackService, /* ... */ } from 'voice-engine';

// Example VAD implementation
class MyVADService implements IVADService {
  async start(callbacks): Promise<boolean> { /* ... */ }
  stop(): void { /* ... */ }
  isActive(): boolean { /* ... */ }
  // ... other methods
}
```

### 2. Create Dependencies

```typescript
const voiceDeps = {
  vad: new MyVADService(),
  recording: new MyRecordingService(),
  playback: new MyPlaybackService(),
  audioContext: new MyAudioContextService(),
  websocket: new MyWebSocketService(),
  store: new MyVoiceStore(),
  logger: new MyLogger(),
};
```

### 3. Create the Hook

```typescript
import { createUseVoiceEngine } from 'voice-engine';

const useVoiceEngine = createUseVoiceEngine(voiceDeps);
```

### 4. Use in Your Component

```typescript
function VoiceButton() {
  const { state, startRecording, stopRecording, isRecording } = useVoiceEngine({
    voiceMode: 'manual',
    isMuted: false,
    connectionStatus: 'connected',
  });

  return (
    <button
      onMouseDown={startRecording}
      onMouseUp={stopRecording}
      onMouseLeave={stopRecording}
    >
      {isRecording ? 'Recording...' : 'Hold to speak'}
    </button>
  );
}
```

## Architecture

```
┌─────────────────────────────────────────────────────────┐
│                    VoiceEngine                          │
│  ┌───────────────────────────────────────────────────┐  │
│  │              State Machine                         │  │
│  │  (Pure function: state × event → newState + actions) │ │
│  └───────────────────────────────────────────────────┘  │
│                           │                              │
│  ┌────────────────────────┼────────────────────────┐    │
│  │                        ▼                         │    │
│  │              Execute Actions (side effects)       │    │
│  └────────────────────────┬────────────────────────┘    │
│                           │                              │
│         ┌─────────────┬──┴──┬─────────────┐             │
│         ▼             ▼     ▼             ▼             │
│    VAD Service   Recording  Playback   WebSocket        │
│                  Service    Service     Service          │
└─────────────────────────────────────────────────────────┘
```

## State Machine

### Auto Mode States
- `idle` - Voice disabled or disconnected
- `listening` - VAD active, waiting for speech
- `speech_detected` - VAD detected speech, capturing audio
- `processing` - Audio sent, waiting for response
- `playing` - TTS playing, VAD on for barge-in
- `barge_in` - User interrupted TTS

### Manual Mode States
- `idle` - Waiting for record button press
- `recording` - Button held, capturing audio
- `processing` - Audio sent, waiting for response
- `playing` - TTS playing

## API Reference

### Core Classes

- `VoiceEngine` - Main orchestrator class
- `AudioQueueManager` - Manages TTS audio queue and barge-in

### React Hook

- `createUseVoiceEngine(deps)` - Factory to create the hook

### Utilities

- `mapVoiceStateToIconState()` - Map voice state to UI icon state
- `buildPipelineStages()` - Build pipeline stage info for UI
- `getLlmStatus()` - Get LLM processing status

### Adapters

- `createStoreAdapter()` - Adapt external stores to IVoiceStore
- `createLoggerAdapter()` - Create logger from store

## Service Interfaces

| Interface | Purpose | Required |
|-----------|---------|----------|
| `IVADService` | Voice activity detection | Auto mode only |
| `IRecordingService` | Microphone recording | Manual mode only |
| `IAudioPlaybackService` | TTS audio playback | Yes |
| `IAudioContextService` | Web Audio API prewarming | Yes |
| `IVoiceWebSocketService` | STT/TTS WebSocket | Yes |
| `IVoiceStore` | External state storage | Yes |
| `ILogger` | Structured logging | Yes |

## Building

```bash
npm run build
```

Output in `dist/`:
- `index.js` - CommonJS
- `index.mjs` - ESM
- `index.d.ts` - TypeScript declarations

## License

MIT

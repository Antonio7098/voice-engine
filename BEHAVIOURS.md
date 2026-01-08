# Voice Engine Behaviours

This document describes the expected behaviours of the voice engine state machine.

## Table of Contents

1. [Auto Mode Behaviours](#auto-mode-behaviours)
2. [Manual Mode Behaviours](#manual-mode-behaviours)
3. [Queue Management](#queue-management)
4. [Unhandled Scenarios](#unhandled-scenarios)

---

## Auto Mode Behaviours

### 1. Mute-to-Send (Implemented)

**Scenario:** User is speaking (VAD detected speech, in `speech_detected` state) and presses mute.

**Expected Flow:**
```
speech_detected + MUTED → processing
Actions: STOP_VAD_AND_SEND, UPDATE_STORE_STATE
```

**Mechanism:** The `STOP_VAD_AND_SEND` action tells the VAD service to stop and immediately send the captured audio to STT. The VAD service should call back with `VAD_SPEECH_END` containing the audio.

**Code Location:** `src/state/voice-state-machine.ts:81-91`

---

### 2. Barge-in During Playback (Implemented)

**Scenario:** TTS is playing and user speaks to interrupt.

**Expected Flow:**
```
playing + VAD_SPEECH_START → playing (wait for context)
playing + BARGE_IN_START → barge_in
Actions: PAUSE_PLAYBACK, UPDATE_STORE_STATE
```

**Mechanism:**
1. When `VAD_SPEECH_START` is detected in `playing` state, the engine waits for `BARGE_IN_START` event with the barge-in context
2. The context contains the preserved queue, interrupted chunk ID, and position
3. On `BARGE_IN_START`, playback is paused and state transitions to `barge_in`

**Code Location:** `src/state/voice-state-machine.ts:476-499`

---

### 3. Barge-in: STT Returns Content (Implemented)

**Scenario:** User barged in, STT recognized speech (has content).

**Expected Flow:**
```
barge_in + BARGE_IN_STT_CONTENT → processing
Actions: STOP_VAD, STOP_PLAYBACK, CLEAR_QUEUE, CLEAR_BARGE_IN_CONTEXT, UPDATE_STORE_STATE
```

**Mechanism:**
1. Old queue is cleared (interrupted TTS is discarded)
2. VAD is stopped (mic muted during processing)
3. Waits for new TTS audio chunks
4. When TTS arrives, transitions to `playing` with VAD re-enabled for potential subsequent barge-in

**Code Location:** `src/state/voice-state-machine.ts:587-598`

---

### 4. Barge-in: STT Returns Empty (Implemented)

**Scenario:** User barged in but STT didn't recognize meaningful speech.

**Expected Flow:**
```
barge_in + BARGE_IN_STT_EMPTY → playing
Actions: START_VAD, RESUME_PLAYBACK, UPDATE_STORE_STATE
```

**Or with VAD_SPEECH_END (no audio):**
```
barge_in + VAD_SPEECH_END (no audio) → playing
Actions: START_VAD, RESUME_PLAYBACK, UPDATE_STORE_STATE
```

**Mechanism:**
1. Original queue is preserved
2. VAD is re-enabled for listening
3. Playback resumes from where it was interrupted

**Code Location:** `src/state/voice-state-machine.ts:548-585`

---

### 5. Mic State During Processing (Implemented)

**Scenario:** Between barge-in speech end and playback resumption.

**Expected Flow:**
```
barge_in + BARGE_IN_SPEECH_END (valid audio) → processing
Actions: STOP_VAD, STOP_PLAYBACK, CLEAR_QUEUE, SEND_AUDIO
```

**Mechanism:**
- `STOP_VAD` is dispatched, which disables VAD and thus mutes the microphone
- Mic stays muted until `START_VAD` is dispatched (when transitioning to `playing`)

**Mic Timeline:**
```
barge_in: VAD ON (mic listening)
  ↓ BARGE_IN_SPEECH_END
processing: VAD OFF (mic muted)
  ↓ TTS_CHUNK_RECEIVED
playing: START_VAD dispatched (mic listening again)
```

**Code Location:** `src/state/voice-state-machine.ts:548-561`

---

### 6. Mic Listening on Playback Start (Implemented)

**Scenario:** Playback starts (new or resumed), VAD should be enabled for barge-in.

**Expected Flow:**
```
idle + TTS_CHUNK_RECEIVED → playing
Actions: CLEAR_QUEUE, ENQUEUE_CHUNK, START_VAD, START_PLAYBACK

processing + TTS_CHUNK_RECEIVED → playing
Actions: ENQUEUE_CHUNK, START_VAD, START_PLAYBACK
```

**Mechanism:** `START_VAD` is always dispatched alongside `START_PLAYBACK` to enable barge-in capability.

**Code Location:** `src/state/voice-state-machine.ts:337-346`, `src/state/voice-state-machine.ts:429-438`

---

## Manual Mode Behaviours

### 1. Recording (Implemented)

**Scenario:** User presses and holds record button.

**Expected Flow:**
```
idle + RECORD_BUTTON_PRESSED → recording
Actions: START_RECORDING, UPDATE_STORE_STATE
```

**Code Location:** `src/state/voice-state-machine.ts:178-184`

---

### 2. Sending Audio (Implemented)

**Scenario:** User releases record button.

**Expected Flow:**
```
recording + RECORD_BUTTON_RELEASED (valid audio) → processing
Actions: STOP_RECORDING, SEND_AUDIO, UPDATE_STORE_STATE

recording + RECORD_BUTTON_RELEASED (no audio) → idle
Actions: STOP_RECORDING, CANCEL_AUDIO, UPDATE_STORE_STATE, NOTIFY
```

**Code Location:** `src/state/voice-state-machine.ts:204-225`

---

### 3. Mute While Recording (NOT IMPLEMENTED - Application Responsibility)

**Scenario:** User presses mute while recording in manual mode.

**Current Implementation:**
```
recording + MUTED → recording
Actions: STOP_RECORDING
```

**Gap:** The recording is stopped, but the audio is not automatically sent. The application must handle this scenario.

**Expected (Not Implemented):**
```
recording + MUTED → processing
Actions: STOP_RECORDING, SEND_AUDIO
```

**Workaround:** The application should listen for mute events while in recording state and manually trigger audio send, or use a different UI pattern that doesn't require mute during recording.

**Code Location:** `src/state/voice-state-machine.rs:93-104`

---

## Queue Management

### 1. Queue Clearing (Implemented)

**When queue is cleared:**
- `DISCONNECTED` - Line 52
- `MODE_CHANGED` - Line 65
- `BARGE_IN_STT_CONTENT` - Line 557
- `BARGE_IN_SPEECH_END` (valid audio) - Line 557
- `PLAYBACK_ALL_COMPLETE` (disconnected/muted) - Line 517
- `TTS_CHUNK_RECEIVED` in `idle`/`listening` - Lines 341, 368
- `RECORD_BUTTON_PRESSED` in `playing` - Line 284
- Explicit `CLEAR_QUEUE` action

**Code Location:** `src/audio/audio-queue-manager.ts:196-210`

---

### 2. Queue Preservation on Barge-in (Implemented)

**Scenario:** User barges in but STT returns empty.

**Flow:**
1. `createBargeInContext()` captures current queue state - `src/audio/audio-queue-manager.ts:140-158`
2. Context is passed to `BARGE_IN_START` event
3. On empty STT: `RESTORE_QUEUE` restores the preserved queue - `src/audio/audio-queue-manager.ts:160-194`

**Code Location:** `src/audio/audio-queue-manager.ts:140-194`

---

## Unhandled Scenarios

### 1. Manual Mode Mute-to-Send

As noted above, muting while recording in manual mode does not automatically send the audio. This must be handled by the application.

**Recommendation:** Add a new event type or action for manual mode mute-to-send:
```typescript
| { type: 'MUTE_RECORDING_AND_SEND'; audio: AudioData }
```

---

### 2. STT_RESULT in barge_in State

The generic `STT_RESULT` event with `hasContent` property is only handled in `processing` state. If the application sends `STT_RESULT` directly from `barge_in` state, it will be ignored.

**Recommendation:** Use explicit `BARGE_IN_STT_EMPTY` and `BARGE_IN_STT_CONTENT` events, or add handling for `STT_RESULT` in `barge_in` state.

**Current handling:**
```typescript
// Only in processing state (line 441-453)
if (!hasContent && context.bargeInContext) {
  return { newState: 'playing', actions: [RESTORE_QUEUE, START_PLAYBACK] };
}
```

---

### 3. Connection Loss During barge_in

If connection is lost while in `barge_in` state, the `DISCONNECTED` global event will clear the queue and transition to `idle`, but the barge-in context is not handled specially.

**Current behavior:**
```
barge_in + DISCONNECTED → idle
Actions: STOP_VAD, STOP_RECORDING, STOP_PLAYBACK, CLEAR_QUEUE, UPDATE_STORE_STATE
```

The preserved audio and context are lost.

---

### 4. Pipeline Cancelled During barge_in

`PIPELINE_CANCELLED` is handled in `barge_in` state (lines 105-113), but it resumes playback without re-enabling VAD:

```typescript
case 'PIPELINE_CANCELLED':
  if (state === 'barge_in') {
    return {
      newState: 'playing',
      actions: [
        { type: 'RESUME_PLAYBACK' },
        { type: 'UPDATE_STORE_STATE', state: 'playing' },
      ],
    };
  }
```

**Gap:** `START_VAD` is not dispatched, so barge-in capability is not restored.

---

## Event Reference

### Dispatched by Engine (Actions)

| Action | Purpose |
|--------|---------|
| `START_VAD` | Enable voice activity detection (mic on) |
| `STOP_VAD` | Disable voice activity detection (mic off) |
| `STOP_VAD_AND_SEND` | Stop VAD and force send audio (mute-to-send) |
| `START_RECORDING` | Start manual recording |
| `STOP_RECORDING` | Stop manual recording |
| `SEND_AUDIO` | Send audio to STT pipeline |
| `CANCEL_AUDIO` | Cancel pending audio send |
| `START_PLAYBACK` | Start TTS playback |
| `PAUSE_PLAYBACK` | Pause TTS playback |
| `RESUME_PLAYBACK` | Resume TTS playback |
| `STOP_PLAYBACK` | Stop TTS playback |
| `ENQUEUE_CHUNK` | Add TTS chunk to queue |
| `CLEAR_QUEUE` | Clear all pending TTS chunks |
| `RESTORE_QUEUE` | Restore queue from barge-in context |
| `CLEAR_BARGE_IN_CONTEXT` | Clear barge-in context |
| `UPDATE_STORE_STATE` | Update external state store |
| `NOTIFY` | Show notification to user |

### Dispatched to Engine (Events)

| Event | When |
|-------|------|
| `CONNECTED` | WebSocket connected |
| `DISCONNECTED` | WebSocket disconnected |
| `MUTED` | Microphone muted |
| `UNMUTED` | Microphone unmuted |
| `MODE_CHANGED` | Voice mode changed (auto/manual) |
| `VAD_SPEECH_START` | VAD detected speech start |
| `VAD_SPEECH_END` | VAD detected speech end |
| `RECORD_BUTTON_PRESSED` | User pressed record button |
| `RECORD_BUTTON_RELEASED` | User released record button |
| `STT_RESULT` | STT processing complete |
| `TTS_CHUNK_RECEIVED` | TTS audio chunk received |
| `PLAYBACK_ALL_COMPLETE` | All TTS playback complete |
| `PLAYBACK_ERROR` | Playback error occurred |
| `BARGE_IN_START` | Barge-in context available |
| `BARGE_IN_SPEECH_END` | Barge-in speech ended |
| `BARGE_IN_STT_EMPTY` | Barge-in STT returned empty |
| `BARGE_IN_STT_CONTENT` | Barge-in STT returned content |
| `PIPELINE_CANCELLED` | Pipeline was cancelled |

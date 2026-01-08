# Bug Log

This document tracks bugs found and fixed during development of voice-engine.

---

## Bug #1: MUTED Event in barge_in State Incorrectly Sent Audio to STT

**Date:** 2026-01-08

### What Was Failing

Test: `barge_in state > should transition to playing on MUTED (cancel barge-in, resume playback)`

```typescript
// Expected: 'playing'
// Received: 'processing'
```

The test expected that muting while in `barge_in` state would cancel the barge-in and resume playback. Instead, the audio was being sent to STT.

### Root Cause

The global `handleGlobalEvents()` function was catching the `MUTED` event for `barge_in` state before the mode-specific handler could process it:

```typescript
// src/state/voice-state-machine.ts (before fix)
if (['speech_detected', 'barge_in'].includes(state)) {
  // This incorrectly handled barge_in state
  return {
    newState: 'processing',
    actions: [{ type: 'STOP_VAD_AND_SEND' }, ...],
  };
}
```

The `barge_in` state was grouped with `speech_detected` for mute-to-send logic, but these states have different desired behaviors:
- `speech_detected`: mute should send audio (mute-to-send)
- `barge_in`: mute should cancel and resume playback

### How It Was Fixed

Removed `barge_in` from the global MUTED handler and let the mode-specific handler (`autoBargeInTransition`) handle it:

```typescript
// src/state/voice-state-machine.ts (after fix)
if (state === 'speech_detected') {
  // Only speech_detected gets mute-to-send
  return {
    newState: 'processing',
    actions: [{ type: 'STOP_VAD_AND_SEND' }, ...],
  };
}
// barge_in is now handled by the mode-specific handler below
```

The mode-specific handler in `autoBargeInTransition` now correctly handles MUTED:

```typescript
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
```

### Files Changed

- `src/state/voice-state-machine.ts` (lines 70-95)

---

## Bug #2: audio-queue-manager.ts TypeScript Errors

**Date:** 2026-01-08

### What Was Failing

Compilation errors when running Jest tests:

```
TS2339: Property 'receivedAt' does not exist on type 'AudioChunk'.
TS2353: Object literal may only specify known properties.
TS2322: Type 'string | null' is not assignable to type 'string | undefined'.
```

### Root Cause

1. The `StructuredLog` interface was too restrictive, preventing additional logging properties
2. The code referenced `chunk.receivedAt` which doesn't exist in the `AudioChunk` type
3. Null values were being assigned to optional string properties

### How It Was Fixed

1. Made `StructuredLog` more flexible using index signature:

```typescript
interface StructuredLog {
  ts: string;
  level: 'debug' | 'info' | 'warn' | 'error';
  event: string;
  [key: string]: unknown;  // Allow additional properties
}
```

2. Removed the unused `receivedAt` latency calculation

### Files Changed

- `src/audio/audio-queue-manager.ts` (lines 5-10, 72-83)

---

## Bug #3: Missing Import in Type Tests

**Date:** 2026-01-08

### What Was Failing

```typescript
TS2552: Cannot find name 'VoiceIconState'
```

### Root Cause

The test file imported `VoiceState` and `VoiceMode` from `./index` but `VoiceIconState` wasn't exported from that module.

### How It Was Fixed

Updated the import to include all needed types:

```typescript
import {
  shouldVADBeActive,
  isValidStateForMode,
  VoiceError,
  VoiceErrorCode,
  VoiceState,
  VoiceMode,
  VoiceIconState,
  PipelineStageInfo,
} from './index';
```

### Files Changed

- `src/types/index.test.ts` (line 3)

---

## Bug #4: Test Type Error with Unknown Event

**Date:** 2026-01-08

### What Was Failing

```typescript
TS2345: Argument of type '{ type: "UNKNOWN_EVENT"; }' is not assignable to parameter of type 'VoiceEvent'.
```

### Root Cause

The test was using an event type that doesn't exist in the `VoiceEvent` union type.

### How It Was Fixed

Changed the test to use a valid event type (`VAD_SPEECH_START`) to test that unrecognized state/event combinations preserve state:

```typescript
// Instead of { type: 'UNKNOWN_EVENT' as const }
const event = { type: 'VAD_SPEECH_START' as const };
// VAD_SPEECH_START is handled in some states but not 'idle'
// So it tests the "no transition" case correctly
```

### Files Changed

- `src/state/voice-state-machine.test.ts` (lines 576-588)

---

## Bug #5: AudioQueueManager isComplete() Logic Mismatch

**Date:** 2026-01-08

### What Was Failing

Multiple test failures related to `isComplete()` and `hasMore()` behavior:

```
● AudioQueueManager › isComplete › should return true when final chunk is reached
Expected: true
Received: false
```

### Root Cause

The `advance()` method doesn't allow advancing past the last chunk (it returns null and keeps currentIndex at the last chunk). However, `isComplete()` was checking if `currentIndex >= chunks.length`, which was never true.

### How It Was Fixed

Changed `isComplete()` to check if we're at or past the last chunk index (not past the length):

```typescript
// Before:
const complete = this.currentIndex >= this.chunks.length && lastChunk?.isFinal === true;

// After:
const complete = this.currentIndex >= this.chunks.length - 1 && lastChunk?.isFinal === true;
```

This means `isComplete()` returns true when:
- We're on the final chunk (index = length - 1)
- AND the final chunk is marked `isFinal: true`

### Files Changed

- `src/audio/audio-queue-manager.ts` (lines 207-224)
- `src/audio/audio-queue-manager.test.ts` (lines 322-368)

---

## Summary

| Bug | Category | Severity | Status |
|-----|----------|----------|--------|
| MUTED in barge_in sends audio instead of resuming | State Machine Logic | High | Fixed |
| TypeScript errors in audio-queue-manager | Type Safety | Medium | Fixed |
| Missing import in type tests | Type Safety | Low | Fixed |
| Test using invalid event type | Test Quality | Low | Fixed |
| isComplete() logic mismatch | Logic Bug | Medium | Fixed |

---

## Guidelines for Adding New Bugs

When adding a new bug entry, include:

1. **Bug ID** - Sequential number with date
2. **What Was Failing** - Specific test output or error message
3. **Root Cause** - Explain why the bug occurred
4. **How It Was Fixed** - Code changes and rationale
5. **Files Changed** - List of modified files
6. **Category** - One of: Logic, Type Safety, Test Quality, Performance, Security
7. **Severity** - Critical, High, Medium, Low
8. **Status** - Open, In Progress, Fixed

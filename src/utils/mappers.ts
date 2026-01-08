// voice/utils/mappers.ts

import { VoiceState, VoiceIconState, PipelineStage, StageStatus, PipelineStageInfo } from '../types';

/**
 * Map voice state to icon state for UI.
 */
export function mapVoiceStateToIconState(
  state: VoiceState,
  isMuted: boolean
): VoiceIconState {
  if (isMuted) return 'muted';

  switch (state) {
    case 'listening':
      return 'listening';
    case 'speech_detected':
    case 'barge_in':
      return 'listening';
    case 'recording':
      return 'recording';
    case 'processing':
      return 'processing';
    case 'playing':
      return 'speaking';
    case 'idle':
    default:
      return 'idle';
  }
}

/**
 * Build pipeline stage info for UI visualization.
 */
export function buildPipelineStages(state: VoiceState): PipelineStageInfo[] {
  const stages: PipelineStage[] = ['recording', 'stt', 'triage', 'assessment', 'tts'];

  const getStatus = (stage: PipelineStage): StageStatus => {
    switch (state) {
      case 'idle':
      case 'listening':
        return 'idle';

      case 'speech_detected':
      case 'recording':
      case 'barge_in':
        return stage === 'recording' ? 'active' : 'idle';

      case 'processing':
        if (stage === 'recording') return 'complete';
        if (stage === 'stt') return 'active';
        return 'idle';

      case 'playing':
        if (stage === 'tts') return 'active';
        return 'complete';

      default:
        return 'idle';
    }
  };

  return stages.map((stage) => ({ stage, status: getStatus(stage) }));
}

/**
 * Get LLM status for UI.
 */
export function getLlmStatus(stages: PipelineStageInfo[]): 'loading' | 'analyzing' | null {
  const stt = stages.find((s) => s.stage === 'stt');
  const triage = stages.find((s) => s.stage === 'triage');
  const assessment = stages.find((s) => s.stage === 'assessment');

  if (stt?.status === 'active' || triage?.status === 'active') return 'loading';
  if (assessment?.status === 'active') return 'analyzing';
  return null;
}

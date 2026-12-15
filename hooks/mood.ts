import type { TurnCompleteReason } from 'claude-code'

import { CLIPS } from './frames'
import type { Clip, Pose } from './frames'

type Timed = { pose: Pose; until: number }

export type Mood = {
  isWorking: boolean
  /** When she nods off, unless a turn starts first. */
  sleepsAt: number
  running: readonly { id: number; pose: Pose }[]
  lingering: Timed | null
  reaction: Timed | null
}

export type MoodEvent =
  | { type: 'sessionStarted' }
  | { type: 'turnStarted' }
  | { type: 'turnEnded'; reason: TurnCompleteReason; durationMs: number }
  | { type: 'toolStarted'; id: number; tool: string }
  | { type: 'toolEnded'; id: number }
  | { type: 'toolFailed' }
  | { type: 'asked'; pose: Pose }
  | { type: 'booped' }

export const IDLE: Mood = { isWorking: false, sleepsAt: Infinity, running: [], lingering: null, reaction: null }

const LINGER_MS = 2_000
const FACEPALM_MS = 3_500
const DANCE_MS = 6_000
const ASKED_MS = 6_000
const LONG_TURN_MS = 60_000
const SLEEPY_MS = 10 * 60_000
const lengthOf = ({ frameMs, order }: Clip) => frameMs * order.length
const WAKE_MS = lengthOf(CLIPS.wake)
const BOOP_MS = lengthOf(CLIPS.boop)

const TOOL_POSES = new Map<string, Pose>([
  ['Edit', 'type'],
  ['Write', 'type'],
  ['NotebookEdit', 'type'],
  ['Bash', 'talk'],
  ['PowerShell', 'talk'],
  ['Read', 'read'],
  ['Grep', 'read'],
  ['Glob', 'read'],
])

function farewell(reason: TurnCompleteReason, durationMs: number, now: number): Timed | null {
  switch (reason) {
    case 'answer':
      return durationMs >= LONG_TURN_MS ? { pose: 'dance', until: now + DANCE_MS } : null
    case 'aborted':
      return null
    case 'error':
    case 'refusal':
      return { pose: 'facepalm', until: now + FACEPALM_MS }
  }
}

const isAsleep = ({ isWorking, sleepsAt }: Mood, now: number) => !isWorking && now >= sleepsAt

export function step(mood: Mood, event: MoodEvent, now: number): Mood {
  switch (event.type) {
    case 'sessionStarted':
      return mood.isWorking ? mood : { ...mood, sleepsAt: now + SLEEPY_MS }
    case 'turnStarted':
      return {
        ...IDLE,
        isWorking: true,
        reaction: isAsleep(mood, now) ? { pose: 'wake', until: now + WAKE_MS } : null,
      }
    case 'turnEnded':
      return {
        ...IDLE,
        sleepsAt: now + SLEEPY_MS,
        reaction: farewell(event.reason, event.durationMs, now),
      }
    case 'toolStarted': {
      const pose = TOOL_POSES.get(event.tool) ?? 'think'

      return { ...mood, running: [...mood.running, { id: event.id, pose }] }
    }
    case 'toolEnded': {
      const ended = mood.running.find(call => call.id === event.id)

      return ended === undefined
        ? mood
        : {
            ...mood,
            running: mood.running.filter(call => call !== ended),
            lingering: { pose: ended.pose, until: now + LINGER_MS },
          }
    }
    case 'toolFailed':
      return mood.isWorking
        ? { ...mood, reaction: { pose: 'facepalm', until: now + FACEPALM_MS } }
        : mood
    case 'asked':
      return { ...mood, reaction: { pose: event.pose, until: now + ASKED_MS } }
    case 'booped':
      return { ...mood, sleepsAt: now + SLEEPY_MS, reaction: { pose: 'boop', until: now + BOOP_MS } }
  }
}

export function poseAt(mood: Mood, now: number): Pose {
  const { isWorking, running, lingering, reaction } = mood
  if (reaction !== null && now < reaction.until) {
    return reaction.pose
  }
  const newest = running.at(-1)
  if (newest !== undefined) {
    return newest.pose
  }
  if (lingering !== null && now < lingering.until) {
    return lingering.pose
  }
  if (isWorking) {
    return 'think'
  }

  return isAsleep(mood, now) ? 'sleep' : 'peek'
}

export function nextExpiry(mood: Mood, now: number): number | undefined {
  const { isWorking, sleepsAt, lingering, reaction } = mood
  const ends = [
    lingering?.until ?? Infinity,
    reaction?.until ?? Infinity,
    isWorking ? Infinity : sleepsAt,
  ]
  const at = Math.min(...ends.filter(end => end > now))

  return at === Infinity ? undefined : at
}

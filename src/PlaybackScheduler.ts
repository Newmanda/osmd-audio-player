import StepQueue from "./internals/StepQueue";
import { Note, VoiceEntry } from "opensheetmusicdisplay";
import { IAudioContext } from "standardized-audio-context";

type NoteSchedulingCallback = (delay: number, notes: Note[], step: number, remainingSeconds: number) => void;
type EndCallback = () => void;

export default class PlaybackScheduler {
  public wholeNoteLength: number;

  private stepQueue = new StepQueue();
  private stepQueueIndex = 0;
  private scheduledTicks = new Set<number>();
  private endTick: number | undefined;
  private limitStep: number | undefined;
  private limitTick: number | undefined;
  private endTimer: number | null = null;

  private currentTick = 0;
  private mapTime: (time:number)=>number = t=>t;
  private seekPending = false;

  setTimeMap(map?: (time:number)=>number) { this.mapTime = map || (t=>t); }
  private virtualTick(tick:number):number {
    return this.lastTickOffset + this.mapTime((tick-this.lastTickOffset)/this.tickDenominator)*this.tickDenominator;
  }
  private currentTickTimestamp = 0;

  private audioContext: IAudioContext;
  private audioContextStartTime: number = 0;

  private schedulerIntervalHandle: number = null;
  private scheduleInterval: number = 200; // Milliseconds
  private schedulePeriod: number = 500;
  private tickDenominator: number = 1024;

  private lastTickOffset: number = 300; // Hack to get the initial notes play better
  private playing: boolean = false;

  private noteSchedulingCallback: NoteSchedulingCallback;

  constructor(wholeNoteLength: number, audioContext: IAudioContext, noteSchedulingCallback: NoteSchedulingCallback, private onEnd?: EndCallback) {
    this.noteSchedulingCallback = noteSchedulingCallback;
    this.wholeNoteLength = wholeNoteLength;
    this.audioContext = audioContext;
  }

  get schedulePeriodTicks() {
    return this.schedulePeriod / this.tickDuration;
  }

  get audioContextTime() {
    if (!this.audioContext) return 0;
    return (this.audioContext.currentTime - this.audioContextStartTime) * 1000;
  }

  get tickDuration() {
    return this.wholeNoteLength / this.tickDenominator;
  }

  private get calculatedTick() {
    return this.currentTick + (this.audioContextTime - this.currentTickTimestamp) / this.tickDuration;
  }

  start() {
    this.playing = true;
    this.stepQueue.sort();
    if (this.seekPending) {
      const step = this.stepQueue.steps[this.stepQueueIndex]?.tick ?? this.endTick ?? this.stepQueue.steps[this.stepQueueIndex-1]?.tick ?? 0;
      this.currentTick = this.virtualTick(step) - 60 / this.tickDuration;
      this.seekPending = false;
    }
    this.audioContextStartTime = this.audioContext.currentTime;
    this.currentTickTimestamp = this.audioContextTime;
    if (!this.schedulerIntervalHandle) {
      this.schedulerIntervalHandle = window.setInterval(() => this.scheduleIterationStep(), this.scheduleInterval);
    }
    this.scheduleIterationStep();
  }

  setIterationStep(step: number) {
    step = Math.max(0, Math.min(this.stepQueue.steps.length, step));
    this.stepQueueIndex = step;
    this.seekPending = true;
  }

  pause() {
    this.playing = false;
    if (this.schedulerIntervalHandle !== null) window.clearInterval(this.schedulerIntervalHandle);
    if (this.endTimer !== null) window.clearTimeout(this.endTimer);
    this.schedulerIntervalHandle = this.endTimer = null;
    this.scheduledTicks.clear();
  }

  setScoreEnd(timestamp: number) {
    this.endTick = this.lastTickOffset + timestamp * this.tickDenominator;
  }

  setPlaybackLimit(exclusiveStep?: number) {
    this.limitStep = exclusiveStep;
    this.limitTick = exclusiveStep === undefined ? undefined : this.stepQueue.steps[exclusiveStep]?.tick ?? this.endTick;
  }

  resume() {
    this.playing = true;
    this.currentTickTimestamp = this.audioContextTime;
  }

  reset() {
    this.pause();
    this.currentTick = 0;
    this.currentTickTimestamp = 0;
    this.stepQueueIndex = 0;
    this.seekPending = false;
    if (this.schedulerIntervalHandle !== null) window.clearInterval(this.schedulerIntervalHandle);
    this.scheduledTicks.clear();
    this.schedulerIntervalHandle = null;
  }

  // One step per cursor position. Note releases are not note onsets:
  // overlapping voices, ties and tuplets make the old first-empty-tick heuristic invalid.
  // OSMD's enrolled timestamp includes repeat traversal and is in whole-note units.
  loadNotes(currentVoiceEntries: VoiceEntry[], enrolledTimestamp: number) {
    if (!Number.isFinite(enrolledTimestamp)) {
      throw new Error("Invalid score playback timestamp");
    }
    const tick = this.lastTickOffset + enrolledTimestamp * this.tickDenominator;
    const previous = this.stepQueue.steps[this.stepQueue.steps.length - 1];
    if (previous && tick < previous.tick - 1e-7) {
      throw new Error("Score playback timestamps are not chronological");
    }
    const notes: Note[] = [];
    for (const entry of currentVoiceEntries) {
      if (!entry.IsGrace) notes.push(...entry.Notes);
    }
    // Preserve separate cursor positions at the same timestamp, including
    // positions containing only grace notes or no audible notes.
    this.stepQueue.steps.push({ tick, notes });
  }

  private scheduleIterationStep() {
    if (!this.playing) return;
    this.currentTick = this.calculatedTick;
    this.currentTickTimestamp = this.audioContextTime;

    let nextTick = this.stepQueue.steps[this.stepQueueIndex]?.tick;
    const endTick = this.limitTick ?? this.endTick;
    const endIndex = this.limitStep ?? this.stepQueue.steps.length;
    while (this.stepQueueIndex < endIndex && this.nextTickAvailableAndWithinSchedulePeriod(nextTick)) {
      let step = this.stepQueue.steps[this.stepQueueIndex];

      let timeToTick = (this.virtualTick(step.tick) - this.currentTick) * this.tickDuration;
      if (timeToTick < 0) timeToTick = 0;

      this.scheduledTicks.add(step.tick);
      this.noteSchedulingCallback(timeToTick / 1000, step.notes, this.stepQueueIndex,
        endTick === undefined ? Infinity : Math.max(0, (this.virtualTick(endTick) - this.virtualTick(step.tick)) * this.tickDuration / 1000));

      this.stepQueueIndex++;
      nextTick = this.stepQueue.steps[this.stepQueueIndex]?.tick;
    }

    if (this.onEnd && this.stepQueueIndex >= endIndex && endTick !== undefined && this.endTimer === null) {
      const remaining = (this.virtualTick(endTick) - this.currentTick) * this.tickDuration;
      if (remaining <= this.schedulePeriod) {
        this.endTimer = window.setTimeout(() => {
          if (!this.playing) return;
          this.pause();
          this.onEnd();
        }, Math.max(0, remaining));
      }
    }

    for (let tick of this.scheduledTicks) {
      if (tick <= this.currentTick) {
        this.scheduledTicks.delete(tick);
      }
    }
  }

  private nextTickAvailableAndWithinSchedulePeriod(nextTick: any) {
    return (
      nextTick !== undefined &&
      this.currentTickTimestamp + (this.virtualTick(nextTick) - this.currentTick) * this.tickDuration <=
        this.currentTickTimestamp + this.schedulePeriod
    );
  }
}

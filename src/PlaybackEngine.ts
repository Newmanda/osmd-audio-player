import PlaybackScheduler from "./PlaybackScheduler";
import { ScoreDynamics } from "./internals/ScoreDynamics";
import { PracticeBalance, detectVocalPart, practiceGain } from "./internals/PracticeBalance";
import { ScoreTempo, UnfoldedTempo } from "./internals/ScoreTempo";
import { ScoreFermatas, ScorePedals } from "./internals/ScoreExpression";
import { ArticulationStyle } from "./players/NotePlaybackOptions";
import { Cursor, OpenSheetMusicDisplay, MusicSheet, Note, Instrument, Voice } from "opensheetmusicdisplay";
import { SoundfontPlayer } from "./players/SoundfontPlayer";
import { InstrumentPlayer, PlaybackInstrument } from "./players/InstrumentPlayer";
import { NotePlaybackInstruction } from "./players/NotePlaybackOptions";
import { getNoteDuration, getNoteVolume, getNoteArticulationStyle } from "./internals/noteHelpers";
import { EventEmitter } from "./internals/EventEmitter";
import { AudioContext, IAudioContext } from "standardized-audio-context";

export enum PlaybackState {
  INIT = "INIT",
  PLAYING = "PLAYING",
  STOPPED = "STOPPED",
  PAUSED = "PAUSED",
}

export enum PlaybackEvent {
  STATE_CHANGE = "state-change",
  ITERATION = "iteration",
}

interface PlaybackSettings {
  bpm: number;
  masterVolume: number;
}

export default class PlaybackEngine {
  private ac: IAudioContext;
  private defaultBpm: number = 100;
  private cursor: Cursor;
  private sheet: MusicSheet;
  private scheduler: PlaybackScheduler;
  private instrumentPlayer: InstrumentPlayer;
  private events: EventEmitter<PlaybackEvent>;

  private iterationSteps: number;
  private currentIterationStep: number;

  private timeoutHandles: number[];
  private cursorStep = 0;
  private measureSteps: number[] = [];
  private sourceTimes: number[] = [];
  private enrolledTimes: number[] = [];
  private scoreTempo: ScoreTempo;
  private unfoldedTempo: UnfoldedTempo;
  private scoreFermatas: ScoreFermatas;
  private scorePedals: ScorePedals;
  private scoreEnd = 0;
  private useFermatas = true;
  private fermataFactor = 1.5;
  private fermataAnticipation = .15;
  public useSustainPedal = true;
  public get fermataCount():number { return this.scoreFermatas?.eventCount ?? 0; }
  public get pedalCount():number { return this.scorePedals?.eventCount ?? 0; }
  public setFermatas(enabled:boolean,factor=1.5,anticipation=.15) {
    if(this.state===PlaybackState.PLAYING)return;
    this.useFermatas=enabled;
    this.fermataFactor=Number.isFinite(factor)?Math.max(1,Math.min(3,factor)):1.5;
    this.fermataAnticipation=Number.isFinite(anticipation)?Math.max(0,Math.min(.4,anticipation)):.15;
    this.rebuildTimeMap();
  }
  private rebuildTimeMap() {
    if(!this.scheduler || !this.scoreTempo || !this.scoreFermatas)return;
    const base=this.useScoreTempo?this.scoreTempo:{duration:(a:number,b:number)=>Math.max(0,b-a)};
    const duration=this.useFermatas?this.scoreFermatas.withAnticipation(base,this.fermataFactor,this.fermataAnticipation,
      this.useScoreTempo?(a,b)=>this.scoreTempo.hasWrittenSlowdown(a,b):undefined):base;
    this.unfoldedTempo=new UnfoldedTempo(duration,this.enrolledTimes,this.sourceTimes,this.scoreEnd);
    this.scheduler.setTimeMap(t=>this.unfoldedTempo.at(t));
  }
  private useScoreTempo = true;
  public get initialBpm():number { return this.scoreTempo?.initialBpm ?? this.defaultBpm; }
  public get tempoEventCount():number { return this.scoreTempo?.eventCount ?? 0; }
  public get tempoSummary():string {
    const values=this.sourceTimes.map(t=>this.scoreTempo.bpmAt(t));
    return values.length ? Math.round(Math.min(...values))+'–'+Math.round(Math.max(...values))+' written BPM' : 'no events';
  }
  public setUseScoreTempo(enabled:boolean) {
    if(this.state===PlaybackState.PLAYING) return;
    this.useScoreTempo=enabled;
    this.rebuildTimeMap();
  }
  private scoreDynamics: ScoreDynamics;
  public useScoreDynamics = true;
  private partIndices = new Map<Instrument,number>();
  public detectedVocalPart = -1;
  public practiceBalance: PracticeBalance = {mode:'natural',focusPart:-1,emphasis:50,compressVocalDynamics:true};
  public setPracticeBalance(settings:PracticeBalance) {
    this.practiceBalance={...settings,focusPart:Number.isInteger(settings.focusPart)&&settings.focusPart>=0&&settings.focusPart<this.scoreInstruments.length?settings.focusPart:-1};
  }
  public get dynamicEventCount(): number { return this.scoreDynamics?.eventCount ?? 0; }
  /** Diagnostic gain ranges over the actual cursor timeline, before mixer settings. */
  public get dynamicSummary(): string[] {
    return this.scoreInstruments.map(part => {
      let lo = Infinity, hi = -Infinity;
      for (const staff of part.Staves || []) for (const time of this.sourceTimes) {
        const gain = this.scoreDynamics.gain(staff.idInMusicSheet, time);
        lo = Math.min(lo, gain); hi = Math.max(hi, gain);
      }
      return (part.Name || 'Part') + ': ' + (Number.isFinite(lo) ? Math.round(lo*100)+'–'+Math.round(hi*100)+'% gain' : 'no events');
    });
  }
  private loop: { start: number; end: number } | undefined;

  public playbackSettings: PlaybackSettings;
  public state: PlaybackState;
  public availableInstruments: PlaybackInstrument[];
  public scoreInstruments: Instrument[] = [];
  public ready: boolean = false;

  constructor(context: IAudioContext = new AudioContext(), instrumentPlayer: InstrumentPlayer = new SoundfontPlayer()) {
    this.ac = context;
    this.ac.suspend();

    this.instrumentPlayer = instrumentPlayer;
    this.instrumentPlayer.init(this.ac);

    this.availableInstruments = this.instrumentPlayer.instruments;

    this.events = new EventEmitter();

    this.cursor = null;
    this.sheet = null;

    this.scheduler = null;

    this.iterationSteps = 0;
    this.currentIterationStep = 0;

    this.timeoutHandles = [];

    this.playbackSettings = {
      bpm: this.defaultBpm,
      masterVolume: 1,
    };

    this.setState(PlaybackState.INIT);
  }

  get wholeNoteLength(): number {
    return Math.round((60 / this.playbackSettings.bpm) * 4000);
  }

  public getPlaybackInstrument(voiceId: number): PlaybackInstrument {
    if (!this.sheet) return null;
    const voice = this.sheet.Instruments.flatMap(i => i.Voices).find(v => v.VoiceId === voiceId);
    return this.availableInstruments.find(i => i.midiId === (voice as any).midiInstrumentId);
  }

  public setConcertGrandTrim(db:number) { this.instrumentPlayer.setConcertGrandTrim?.(db); }

  public async setInstrument(voice: Voice, midiInstrumentId: number): Promise<void> {
    await this.instrumentPlayer.load(midiInstrumentId);
    (voice as any).midiInstrumentId = midiInstrumentId;
  }

  async loadScore(osmd: OpenSheetMusicDisplay, chooseSound?: (part:Instrument,index:number,vocalPart:number)=>number): Promise<void> {
    this.ready = false;
    this.sheet = osmd.Sheet;
    this.scoreInstruments = this.sheet.Instruments;
    this.partIndices = new Map(this.scoreInstruments.map((part,index)=>[part,index]));
    this.detectedVocalPart = detectVocalPart(this.scoreInstruments);
    this.practiceBalance={...this.practiceBalance,focusPart:this.detectedVocalPart};
    this.cursor = osmd.cursor;
    this.scoreTempo = new ScoreTempo(this.sheet, this.defaultBpm);
    this.setBpm(this.initialBpm);
    this.currentIterationStep = this.cursorStep = 0;
    this.measureSteps = [];
    this.sourceTimes = [];
    this.enrolledTimes = [];
    this.scoreDynamics = new ScoreDynamics(this.sheet);
    this.scoreFermatas = new ScoreFermatas(this.sheet);
    this.scorePedals = new ScorePedals(this.sheet);
    this.loop = undefined;

    await this.loadInstruments(chooseSound);

    this.scheduler = new PlaybackScheduler(this.wholeNoteLength, this.ac, (delay, notes, step, remaining) =>
      this.notePlaybackCallback(delay, notes, step, remaining), () => this.playbackEnded()
    );

    this.countAndSetIterationSteps();
    this.ready = true;
    this.setState(PlaybackState.STOPPED);
  }

  private async loadInstruments(chooseSound?: (part:Instrument,index:number,vocalPart:number)=>number) {
    const ids=this.sheet.Instruments.map((part,index)=>{
      const chosen=chooseSound?.(part,index,this.detectedVocalPart) ?? part.MidiInstrumentId;
      if(this.availableInstruments.some(i=>i.midiId===chosen))return chosen;
      if(chooseSound && this.availableInstruments.some(i=>i.midiId===0))return 0;
      this.fallbackToPiano(part);
      return part.MidiInstrumentId;
    });
    await Promise.all(Array.from(new Set(ids)).map(id=>this.instrumentPlayer.load(id)));
    this.sheet.Instruments.forEach((part,index)=>part.Voices.forEach(v=>(v as any).midiInstrumentId=ids[index]));
  }

  private fallbackToPiano(i: Instrument) {
    console.warn(`Can't find playback instrument for midiInstrumentId ${i.MidiInstrumentId}. Falling back to piano`);
    i.MidiInstrumentId = 0;

    if (this.availableInstruments.find(i => i.midiId === 0) == null) {
      throw new Error("Piano fallback failed, grand piano not supported");
    }
  }

  async play() {
    await this.ac.resume();

    if (this.loop && (this.currentIterationStep < this.loop.start || this.currentIterationStep >= this.loop.end)) {
      this.positionCursor(this.loop.start);
      this.currentIterationStep = this.loop.start;
      this.scheduler.setIterationStep(this.loop.start);
    } else if (this.currentIterationStep >= this.iterationSteps && this.iterationSteps > 0) {
      this.positionCursor(0);
      this.currentIterationStep = 0;
      this.scheduler.reset();
    }
    this.cursor.show();

    this.setState(PlaybackState.PLAYING);
    this.scheduler.start();
  }

  async stop() {
    this.setState(PlaybackState.STOPPED);
    this.stopPlayers();
    this.clearTimeouts();
    this.scheduler.reset();
    this.cursor.reset();
    this.currentIterationStep = this.cursorStep = 0;
    this.cursor.hide();
  }

  pause() {
    this.setState(PlaybackState.PAUSED);
    this.ac.suspend();
    this.stopPlayers();
    this.scheduler.pause();
    this.scheduler.setIterationStep(this.currentIterationStep);
    this.clearTimeouts();
  }

  /** Seek to a cursor step without starting playback. */
  jumpToStep(step: number) {
    if (!this.ready || !this.iterationSteps) return;
    this.pause();
    const target = Math.max(0, Math.min(this.iterationSteps - 1, Math.trunc(step)));
    this.positionCursor(target);
    this.currentIterationStep = target;
    this.scheduler.setIterationStep(target);
    this.cursor.show();
  }

  /** Zero-based source measure index; first occurrence in playback order. */
  public seekMeasure(measureIndex: number): boolean {
    const step = this.measureSteps.indexOf(measureIndex);
    if (step < 0) return false;
    if (this.loop && (step < this.loop.start || step >= this.loop.end)) this.clearLoop();
    this.jumpToStep(step);
    return true;
  }

  /** Inclusive source-measure endpoints, using the first reachable occurrence. */
  public setLoop(startMeasure: number, endMeasure: number): boolean {
    if (this.state === PlaybackState.PLAYING || startMeasure > endMeasure) return false;
    const start = this.measureSteps.indexOf(startMeasure);
    const last = this.measureSteps.indexOf(endMeasure, start);
    if (start < 0 || last < start) return false;
    let end = last + 1;
    while (end < this.measureSteps.length && this.measureSteps[end] === endMeasure) ++end;
    this.loop = { start, end };
    this.scheduler.setPlaybackLimit(end);
    this.jumpToStep(start);
    return true;
  }

  public clearLoop() {
    this.loop = undefined;
    this.scheduler?.setPlaybackLimit();
  }

  public get loopEnabled(): boolean { return !!this.loop; }

  private positionCursor(step: number) {
    if (this.cursorStep > step) {
      this.cursor.reset();
      this.cursorStep = 0;
    }
    while (this.cursorStep < step) {
      this.cursor.next();
      ++this.cursorStep;
    }
  }

  private playbackEnded() {
    if (this.state !== PlaybackState.PLAYING) return;
    if (!this.loop) {
      void this.stop();
      return;
    }
    this.clearTimeouts();
    this.stopPlayers();
    this.positionCursor(this.loop.start);
    this.currentIterationStep = this.loop.start;
    this.scheduler.setIterationStep(this.loop.start);
    this.scheduler.start();
  }

  setBpm(bpm: number) {
    this.playbackSettings.bpm = bpm;
    if (this.scheduler) this.scheduler.wholeNoteLength = this.wholeNoteLength;
  }

  public on(event: PlaybackEvent, cb: (...args: any[]) => void) {
    this.events.on(event, cb);
  }

  private countAndSetIterationSteps() {
    this.cursor.reset();
    let steps = 0;
    let scoreEnd = 0;
    while (!this.cursor.Iterator.EndReached) {
      const iterator = this.cursor.Iterator;
      const timestamp = iterator.CurrentEnrolledTimestamp.RealValue;
      this.measureSteps.push(iterator.CurrentMeasureIndex);
      this.sourceTimes.push(iterator.CurrentSourceTimestamp.RealValue);
      this.enrolledTimes.push(timestamp);
      this.scheduler.loadNotes(iterator.CurrentVoiceEntries || [], timestamp);
      scoreEnd = timestamp - iterator.CurrentRelativeInMeasureTimestamp.RealValue + iterator.CurrentMeasure.Duration.RealValue;
      this.cursor.next();
      ++steps;
    }
    this.iterationSteps = steps;
    if (steps) this.scheduler.setScoreEnd(scoreEnd);
    this.scoreEnd=scoreEnd;
    this.scorePedals.unfold(this.enrolledTimes,this.sourceTimes,scoreEnd);
    this.rebuildTimeMap();
    this.cursor.reset();
  }

  private notePlaybackCallback(audioDelay: number, notes: Note[], step: number, remainingSeconds: number) {
    if (this.state !== PlaybackState.PLAYING) return;
    let scheduledNotes: Map<number, NotePlaybackInstruction[]> = new Map();

    for (let note of notes) {
      if (note.isRest()) {
        continue;
      }
      const length = getNoteDuration(note,1);
      const at = this.enrolledTimes[step];
      if (!(length > 0)) continue;
      const noteArticulation = getNoteArticulationStyle(note);
      const keyRelease = at + (noteArticulation === ArticulationStyle.Staccato ? length*.4 : length);
      const part = note.ParentVoiceEntry.ParentVoice.Parent;
      // Pedal markings belong to the original score part, irrespective of the chosen playback sound.
      const release = this.useSustainPedal ? this.scorePedals.release(part,at,keyRelease) : keyRelease;
      const pedalHeld = release > keyRelease+1e-8;
      const effectiveLength = this.unfoldedTempo.at(pedalHeld?release:at+length)-this.unfoldedTempo.at(at);
      const noteDuration = Math.min(effectiveLength * this.wholeNoteLength, remainingSeconds * 1000);
      if (!(noteDuration > 0)) continue;
      const scoreGain = this.useScoreDynamics ? this.scoreDynamics.gain(note.ParentStaff?.idInMusicSheet, this.sourceTimes[step]) : 1;
      const noteVolume = practiceGain(this.partIndices.get(part) ?? -1, scoreGain, getNoteVolume(note), this.practiceBalance) * this.playbackSettings.masterVolume;
      if (!(noteVolume > 0)) continue;
      const midiPlaybackInstrument = (note as any).ParentVoiceEntry.ParentVoice.midiInstrumentId;
      const fixedKey = note.ParentVoiceEntry.ParentVoice.Parent.SubInstruments[0]?.fixedKey || 0;

      if (!scheduledNotes.has(midiPlaybackInstrument)) {
        scheduledNotes.set(midiPlaybackInstrument, []);
      }

      scheduledNotes.get(midiPlaybackInstrument).push({
        note: note.halfTone - fixedKey * 12,
        duration: noteDuration / 1000,
        gain: noteVolume,
        articulation: noteArticulation,
        pedalHeld,
      });
    }

    for (const [midiId, notes] of scheduledNotes) {
      this.instrumentPlayer.schedule(midiId, this.ac.currentTime + audioDelay, notes);
    }

    this.timeoutHandles.push(
      window.setTimeout(() => this.iterationCallback(step), Math.max(0, audioDelay * 1000)), // Subtracting 35 milliseconds to compensate for update delay
      window.setTimeout(() => this.events.emit(PlaybackEvent.ITERATION, notes), audioDelay * 1000)
    );
  }

  private setState(state: PlaybackState) {
    this.state = state;
    this.events.emit(PlaybackEvent.STATE_CHANGE, state);
  }

  private stopPlayers() {
    for (const i of this.sheet.Instruments) {
      for (const v of i.Voices) {
        this.instrumentPlayer.stop((v as any).midiInstrumentId);
      }
    }
  }

  // Used to avoid duplicate cursor movements after a rapid pause/resume action
  private clearTimeouts() {
    for (let h of this.timeoutHandles) {
      clearTimeout(h);
    }
    this.timeoutHandles = [];
  }

  private iterationCallback(step: number) {
    if (this.state !== PlaybackState.PLAYING) return;
    this.positionCursor(step);
    this.currentIterationStep = step + 1;
  }
}

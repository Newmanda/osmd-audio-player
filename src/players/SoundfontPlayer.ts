import { InstrumentPlayer, PlaybackInstrument } from "./InstrumentPlayer";
import { NotePlaybackStyle, NotePlaybackInstruction, ArticulationStyle } from "./NotePlaybackOptions";
import { midiInstruments } from "../midi/midiInstruments";
import { IAudioContext } from "standardized-audio-context";
import supportedSoundfontInstruments from "./musyngkiteInstruments";
import * as Soundfont from "soundfont-player";
import { SplendidGrandPiano, CacheStorage } from "smplr";
import type { SplendidGrandPiano as GrandPiano } from "smplr";
import { CONCERT_GRAND, pianoVelocity, grandTrimGain, instrumentCalibrationGain } from "../internals/PracticeSounds";

export class SoundfontPlayer implements InstrumentPlayer {
  public instruments: PlaybackInstrument[];

  private players: Map<number, Soundfont.Player> = new Map();
  private audioContext: IAudioContext;
  private grand: GrandPiano;
  private grandLoading: Promise<void>; 
  private pianoNoteId=0;
  private grandTrimDb=0;
  private grandOutput?: GainNode;
  public setConcertGrandTrim(db:number) {
    this.grandTrimDb=db;
    if(this.grandOutput)this.grandOutput.gain.setTargetAtTime(grandTrimGain(db)*instrumentCalibrationGain(CONCERT_GRAND),this.audioContext.currentTime,.02);
  }

  constructor() {
    this.instruments = midiInstruments
      .filter(i => supportedSoundfontInstruments.includes(this.getSoundfontInstrumentName(i[1])))
      .map(i => ({
        midiId: i[0],
        name: i[1],
        loaded: false,
      }));
    this.instruments.push({midiId:CONCERT_GRAND,name:'Concert grand (Splendid)',loaded:false});
  }

  init(audioContext: IAudioContext) {
    this.audioContext = audioContext;
  }

  async load(midiId: number) {
    if(midiId===CONCERT_GRAND)return this.loadGrand();
    const instrument = this.instruments.find(i => i.midiId === midiId);
    if (!instrument) {
      throw new Error("SoundfontPlayer does not support midi instrument ID " + midiId);
    }
    if (this.players.has(midiId)) return;

    const player = await Soundfont.instrument(
      //@ts-ignore
      this.audioContext,
      this.getSoundfontInstrumentName(instrument.name) as Soundfont.InstrumentName
    );
    this.players.set(midiId, player);
    instrument.loaded=true;
  }

  private async loadGrand():Promise<void>{
    if(this.grand)return;
    if(!this.grandLoading)this.grandLoading=(async()=>{
      // Both backends share the same clock and destination.
      const context=this.audioContext as unknown as AudioContext;
      const output=context.createGain();
      output.gain.value=grandTrimGain(this.grandTrimDb)*instrumentCalibrationGain(CONCERT_GRAND);
      output.connect(context.destination);
      const piano=SplendidGrandPiano(context,{
        storage:CacheStorage("asc-splendid-grand-v1"), decayTime:.25,volume:100,maxVoices:96,destination:output
      });
      try{
        await piano.ready;
        if(piano.loadProgress.total>0&&piano.loadProgress.loaded===0)throw new Error("No piano samples loaded");
        this.grand=piano;
        this.grandOutput=output;
        output.gain.value=grandTrimGain(this.grandTrimDb)*instrumentCalibrationGain(CONCERT_GRAND);
        this.instruments.find(i=>i.midiId===CONCERT_GRAND).loaded=true;
      }catch(error){piano.dispose();output.disconnect();throw error;}
    })();
    try{await this.grandLoading;}finally{this.grandLoading=undefined;}
  }

  play: (midiId: string | number, options: NotePlaybackStyle) => void;

  stop(midiId: number) {
    if(midiId===CONCERT_GRAND){this.grand?.stop();return;}
    if (!this.players.has(midiId)) return;
    this.players.get(midiId).stop();
  }

  schedule(midiId: number, time: number, notes: NotePlaybackInstruction[]) {
    this.applyDynamics(notes);
    if(midiId===CONCERT_GRAND){
      if(!this.grand)throw new Error('Concert grand is not loaded');
      for(const note of notes){const velocity=pianoVelocity(note.gain);if(velocity>0&&note.duration>0)this.grand.start({note:note.note,velocity,time,duration:note.duration,stopId:++this.pianoNoteId});}
      return;
    }
    this.verifyPlayerLoaded(midiId);
    const calibration=instrumentCalibrationGain(midiId);
    this.players.get(midiId).schedule(time, notes.map(note=>({...note,gain:note.gain*calibration})));
  }

  private applyDynamics(notes: NotePlaybackInstruction[]): void {
    for (const note of notes) {
      if (note.articulation === ArticulationStyle.Staccato && !note.pedalHeld) {
        // Staccato shortens the note; do not override the written dynamic or mixer gain.
        note.gain = Math.max(0, note.gain);
        note.duration = Math.min(note.duration * 0.4, 0.4);
      }
    }
  }

  private verifyPlayerLoaded(midiId: number) {
    if (!this.players.has(midiId)) throw new Error("No soundfont player loaded for midi instrument " + midiId);
  }

  private getSoundfontInstrumentName(midiName: string): string {
    return midiName.toLowerCase().replace(/\s+/g, "_");
  }
}

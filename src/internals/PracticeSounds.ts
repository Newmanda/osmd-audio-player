/** Internal playback ID, deliberately outside General MIDI's 0–127 range. */
export const CONCERT_GRAND=128;
export const PIANO_SOUNDS=[0,CONCERT_GRAND] as const;
export const VOCAL_SOUNDS=[68,60] as const;
export const soundLabel=(id:number):string=>({0:"Standard piano",128:"Concert grand",73:"Flute",68:"Oboe",60:"French horn"}[id] || "Other sound");
type PartInfo={Name?:string;HasLyrics?:boolean;MidiInstrumentId?:number};
export function partSoundChoices(part:PartInfo,index:number,focus:number):number[] {
  if(index===focus||part.HasLyrics||/\b(voice|vocal|singer|soprano|mezzo|contralto|alto|tenor|baritone|bass[- ]baritone|chant|gesang|stimme|voce|canto|voix)\b/i.test(part.Name||""))return [...VOCAL_SOUNDS];
  if(focus>=0||/\b(piano|pianoforte|grand|klavier|keyboard)\b/i.test(part.Name||"")||
    (Number.isInteger(part.MidiInstrumentId)&&part.MidiInstrumentId>=0&&part.MidiInstrumentId<=3))return [...PIANO_SOUNDS];
  return [...PIANO_SOUNDS,...VOCAL_SOUNDS];
}
export function initialPartSound(part:PartInfo,index:number,focus:number,previous?:number):number {
  const ids=partSoundChoices(part,index,focus);
  if(ids.includes(previous))return previous;
  if(ids.includes(part.MidiInstrumentId))return part.MidiInstrumentId;
  return ids[0];
}
/** smplr's default velocity response is approximately quadratic in amplitude.
 * Preserve the effective gain reasonably while allowing velocity layers to change.
 */
export function pianoVelocity(gain:number):number {
  return Number.isFinite(gain)&&gain>0?Math.max(1,Math.min(127,Math.round(127*Math.sqrt(gain)))):0;
}

/** Independent concert-grand output calibration, without changing velocity layers. */
export function grandTrimGain(db:number):number { return Math.pow(10,Math.max(-48,Math.min(12,Number.isFinite(db)?db:0))/20); }

/** Initial relative level calibration, to be refined by listening tests.
 * Fixed trims act after written dynamics and practice balance; do not affect pitch
 * or the concert grand's velocity-layer selection.
 */
export const instrumentCalibrationDb=(id:number):number=>id===CONCERT_GRAND?-24:0;
export const instrumentCalibrationGain=(id:number):number=>Math.pow(10,instrumentCalibrationDb(id)/20);

/** Convert total amplitude trim to smplr's own quadratic MIDI output-volume scale.
 * The original untrimmed instrument used output.volume=100. Applying the trim
 * at the sampler's own output avoids relying on an extra destination node.
 */
export function concertGrandOutputVolume(db:number):number {
  return 100*Math.sqrt(grandTrimGain(db)*instrumentCalibrationGain(CONCERT_GRAND));
}

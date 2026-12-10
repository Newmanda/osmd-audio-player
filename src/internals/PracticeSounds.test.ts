import {CONCERT_GRAND,partSoundChoices,initialPartSound,pianoVelocity,grandTrimGain,instrumentCalibrationGain} from "./PracticeSounds";
describe("curated practice sounds",()=>{
 test("vocal part only offers oboe and horn, even if original program is piano",()=>{
   const part={Name:"Voice",MidiInstrumentId:0,HasLyrics:true};
   expect(partSoundChoices(part,0,0)).toEqual([68,60]);
   expect(initialPartSound(part,0,0)).toBe(68);
   expect(initialPartSound(part,0,0,60)).toBe(60);
 });
 test("piano offers exactly standard and concert grand, preserves concert choice",()=>{
   const part={Name:"Piano",MidiInstrumentId:1};
   expect(partSoundChoices(part,1,0)).toEqual([0,CONCERT_GRAND]);
   expect(initialPartSound(part,1,0)).toBe(0);
   expect(initialPartSound(part,1,0,CONCERT_GRAND)).toBe(CONCERT_GRAND);
   expect(initialPartSound(part,1,0,73)).toBe(0);
 });
 test("manual focus takes precedence over a generic original program",()=>{
   expect(partSoundChoices({Name:"Part 2",MidiInstrumentId:0},1,1)).toEqual([68,60]);
 });
 test("concert grand trim is neutral at zero, independent of MIDI velocity",()=>{
   expect(grandTrimGain(0)).toBe(1);
   expect(grandTrimGain(-6)).toBeCloseTo(.5012,4);
   expect(grandTrimGain(6)).toBeCloseTo(1.9953,4);
   expect(grandTrimGain(100)).toBeCloseTo(grandTrimGain(12));
 });
 test("instrument calibration favors vocal audibility without changing dynamics",()=>{
   expect(instrumentCalibrationGain(CONCERT_GRAND)).toBeCloseTo(.3981,4);
   expect(instrumentCalibrationGain(0)).toBeCloseTo(.7079,4);
   expect(instrumentCalibrationGain(68)).toBeCloseTo(1.2589,4);
   expect(instrumentCalibrationGain(60)).toBeCloseTo(instrumentCalibrationGain(68));
   expect(instrumentCalibrationGain(40)).toBe(1);
 });
 test("velocity mapping is monotonic, bounded and leaves mute silent",()=>{
   expect(pianoVelocity(0)).toBe(0);
   expect(pianoVelocity(.25)).toBe(64);
   expect(pianoVelocity(.25)).toBeLessThan(pianoVelocity(.7));
   expect(pianoVelocity(1.25)).toBe(127);
 });
});

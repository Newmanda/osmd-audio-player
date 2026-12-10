import {CONCERT_GRAND,partSoundChoices,initialPartSound,pianoVelocity} from "./PracticeSounds";
describe("curated practice sounds",()=>{
 test("vocal part only offers flute, oboe, horn, even if original program is piano",()=>{
   const part={Name:"Voice",MidiInstrumentId:0,HasLyrics:true};
   expect(partSoundChoices(part,0,0)).toEqual([73,68,60]);
   expect(initialPartSound(part,0,0)).toBe(73);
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
   expect(partSoundChoices({Name:"Part 2",MidiInstrumentId:0},1,1)).toEqual([73,68,60]);
 });
 test("velocity mapping is monotonic, bounded and leaves mute silent",()=>{
   expect(pianoVelocity(0)).toBe(0);
   expect(pianoVelocity(.25)).toBe(64);
   expect(pianoVelocity(.25)).toBeLessThan(pianoVelocity(.7));
   expect(pianoVelocity(1.25)).toBe(127);
 });
});

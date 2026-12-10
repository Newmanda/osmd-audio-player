import {readFileSync} from "fs";
import {MusicSheetReader,IXmlElement} from "opensheetmusicdisplay";
import {detectVocalPart,practiceGain,compressedVocalGain,PracticeBalance} from "./PracticeBalance";
const settings:PracticeBalance={mode:"emphasized",focusPart:0,emphasis:50,compressVocalDynamics:true};
describe("practice balance",()=>{
  test("actual voice-and-piano MusicXML identifies the voice independent of its playback instrument",()=>{
    const xml=readFileSync("demos/compatibility/dynamics.musicxml","utf8");
    const doc=new DOMParser().parseFromString(xml,"text/xml");
    const reader=new MusicSheetReader();
    const sheet=reader.createMusicSheet(new IXmlElement(doc.documentElement),"dynamics.musicxml");
    if(!sheet)throw reader.ReadingError||new Error("Unable to parse");
    expect(detectVocalPart(sheet.Instruments)).toBe(0);
  });
  test("lyrics override generic part names; ambiguous or instrumental music is not guessed",()=>{
    expect(detectVocalPart([{Name:"Piano"},{Name:"Part 2",HasLyrics:true}])).toBe(1);
    expect(detectVocalPart([{Name:"Piano"}])).toBe(-1);
    expect(detectVocalPart([{Name:"Soprano",HasLyrics:true},{Name:"Tenor",HasLyrics:true}])).toBe(-1);
    expect(detectVocalPart([{Name:"Piano"},{Name:"Baritone"}])).toBe(1);
  });
  test("default 50 percent emphasis attenuates accompaniment and preserves manual gain",()=>{
    expect(practiceGain(1,1,1,settings)).toBeCloseTo(2/3);
    expect(practiceGain(1,.4,.5,settings)).toBeCloseTo(.4*.5/1.5);
    expect(practiceGain(0,.28,1,settings)).toBeCloseTo(.64);
    expect(practiceGain(0,.4,.5,settings)).toBeCloseTo(.35);
    expect(practiceGain(0,1,1,settings)).toBe(1);
    expect(practiceGain(0,.28,1,{...settings,compressVocalDynamics:false})).toBe(.28);
  });
  test("compression preserves dynamic order, niente and manual mute",()=>{
    expect(compressedVocalGain(0)).toBe(0);
    expect(compressedVocalGain(.001)).toBeLessThan(.01);
    expect(compressedVocalGain(.28)).toBeLessThan(compressedVocalGain(.4));
    expect(compressedVocalGain(1.25)).toBe(1.25);
    expect(practiceGain(0,.7,0,settings)).toBe(0);
    expect(practiceGain(0,0,1,settings)).toBe(0);
  });
  test("solo and natural modes do not alter independent mixer settings",()=>{
    expect(practiceGain(0,.4,.5,{...settings,mode:"natural"})).toBe(.2);
    expect(practiceGain(1,.4,.5,{...settings,mode:"voice-only"})).toBe(0);
    expect(practiceGain(0,.4,.5,{...settings,mode:"voice-only"})).toBe(.2);
    expect(practiceGain(0,.4,.5,{...settings,mode:"accompaniment-only"})).toBe(0);
    expect(practiceGain(1,.4,.5,{...settings,mode:"accompaniment-only"})).toBe(.2);
    expect(practiceGain(0,.4,.5,{...settings,focusPart:-1})).toBe(.2);
  });
});

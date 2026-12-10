import {readFileSync} from "fs";
import {MusicSheetReader, IXmlElement} from "opensheetmusicdisplay";
import {ScoreFermatas,ScorePedals,traversals} from "./ScoreExpression";
import {ScoreTempo,UnfoldedTempo} from "./ScoreTempo";
const read=()=>{
  const xml=readFileSync("demos/compatibility/expression.musicxml","utf8");
  const doc=new DOMParser().parseFromString(xml,"text/xml");
  const r=new MusicSheetReader();
  const sheet=r.createMusicSheet(new IXmlElement(doc.documentElement),"expression.musicxml");
  if(!sheet)throw r.ReadingError||new Error("Score could not be parsed");
  return sheet;
};
describe("fermatas and pedal in actual MusicXML",()=>{
  test("simultaneous fermatas are counted once and extend shared time, including rests and final note",()=>{
    const sheet=read(),f=new ScoreFermatas(sheet),base=new ScoreTempo(sheet);
    expect(f.eventCount).toBe(3);
    expect(f.duration(base,3,3.5)).toBeCloseTo(.75);
    expect(f.duration(base,3.5,4)).toBeCloseTo(.5);
    expect(f.duration(base,4,4.5)).toBeCloseTo(.75);
    expect(f.duration(base,5,6)).toBeCloseTo(1.5);
    const map=new UnfoldedTempo({duration:(a,b)=>f.duration(base,a,b)},[0,1,2,3,3.5,4,4.5,5],[0,1,2,3,3.5,4,4.5,5],6);
    expect(map.at(3.5)-map.at(3)).toBeCloseTo(.75);
    expect(map.at(6)-map.at(5)).toBeCloseTo(1.5);
  });
  test("pedal extends both piano staves to change/release but not singer",()=>{
    const sheet=read(),p=new ScorePedals(sheet),[voice,piano]=sheet.Instruments;
    expect(p.eventCount).toBe(2);
    p.unfold([0,1,2,3,4,5],[0,1,2,3,4,5],6);
    expect(p.release(piano,0,.25)).toBeCloseTo(.25);
    expect(p.release(piano,1,1.25)).toBeCloseTo(2);
    expect(p.release(piano,1.75,2)).toBeCloseTo(2);
    expect(p.release(piano,2,2.25)).toBeCloseTo(3);
    expect(p.release(piano,2.75,3)).toBeCloseTo(3);
    expect(p.release(voice,1,1.25)).toBeCloseTo(1.25);
  });
  test("repeat jumps cut pedal spans and repeated passages recover pedal state",()=>{
    const sheet=read(),p=new ScorePedals(sheet),piano=sheet.Instruments[1];
    p.unfold([0,1,2,3,4],[0,1,1,2,3],5);
    expect(p.release(piano,1,1.25)).toBeCloseTo(2);
    expect(p.release(piano,2,2.25)).toBeCloseTo(3);
    expect(p.release(piano,3,3.25)).toBeCloseTo(4);
  });
});

describe("fermata anticipation",()=>{
  test("slows the last two quarter beats progressively, then keeps the chosen hold and restores tempo",()=>{
    const sheet=read(),f=new ScoreFermatas(sheet),base=new ScoreTempo(sheet);
    const map=f.withAnticipation(base,1.5,.15);
    expect(map.duration(2,2.5)).toBeCloseTo(.5);
    expect(map.duration(2.5,2.75)).toBeGreaterThan(.25);
    expect(map.duration(2.75,3)).toBeGreaterThan(map.duration(2.5,2.75));
    expect(map.duration(2.5,3)).toBeCloseTo(.5*Math.log(1/.85)/.15,9);
    expect(map.duration(3,3.5)).toBeCloseTo(.75);
    // The following half note also leads immediately to the next fermata.
    expect(map.duration(3.5,4)).toBeGreaterThan(.5);
    expect(map.duration(2.5,3)).toBeCloseTo(map.duration(2.5,2.631)+map.duration(2.631,3),10);
    expect(f.withAnticipation(base,1.5,0).duration(2.5,3)).toBeCloseTo(.5);
  });
  test("actual written ritardando suppresses the automatic lead-in",()=>{
    const xml=readFileSync("demos/compatibility/expression.musicxml","utf8")
      .replace('<measure number="3">','<measure number="3"><direction><direction-type><words>rit.</words></direction-type></direction>');
    const doc=new DOMParser().parseFromString(xml,"text/xml");
    const reader=new MusicSheetReader();
    const sheet=reader.createMusicSheet(new IXmlElement(doc.documentElement),"written-rit.musicxml");
    if(!sheet)throw reader.ReadingError||new Error("Score could not be parsed");
    const base=new ScoreTempo(sheet),f=new ScoreFermatas(sheet);
    expect(base.hasWrittenSlowdown(2.5,3)).toBe(true);
    const map=f.withAnticipation(base,1.5,.15,(a,b)=>base.hasWrittenSlowdown(a,b));
    expect(map.duration(2.5,3)).toBeCloseTo(base.duration(2.5,3),10);
    expect(map.duration(3,3.5)).toBeCloseTo(base.duration(3,3.5)*1.5);
  });
});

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

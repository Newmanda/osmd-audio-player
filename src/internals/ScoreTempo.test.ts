import { readFileSync } from "fs";
import { MusicSheetReader, IXmlElement } from "opensheetmusicdisplay";
import { ScoreTempo, UnfoldedTempo } from "./ScoreTempo";
function readScore(xml:string) {
  const doc=new DOMParser().parseFromString(xml,"text/xml");
  const reader=new MusicSheetReader();
  const sheet=reader.createMusicSheet(new IXmlElement(doc.documentElement),"tempo.musicxml");
  if(!sheet) throw reader.ReadingError || new Error("Unable to read score");
  return sheet;
}
describe("actual MusicXML tempo changes",()=>{
  test("ritardando, restoration, accelerando, explicit tempo and tempo primo",()=>{
    const map=new ScoreTempo(readScore(readFileSync("demos/compatibility/tempo.musicxml","utf8")));
    expect(map.initialBpm).toBe(100);
    expect(map.eventCount).toBe(6);
    expect(map.bpmAt(0)).toBeCloseTo(100);
    expect(map.bpmAt(2)).toBeLessThan(100);
    expect(map.bpmAt(2.75)).toBeLessThan(map.bpmAt(2));
    expect(map.bpmAt(3)).toBeCloseTo(100);
    expect(map.bpmAt(4.5)).toBeGreaterThan(100);
    expect(map.bpmAt(5)).toBeCloseTo(130);
    expect(map.bpmAt(6)).toBeCloseTo(100);
    expect(map.duration(1,3)).toBeGreaterThan(2);
    expect(map.duration(5,6)).toBeCloseTo(100/130);
  });
  test("unfolded repeated section reproduces its original tempo profile",()=>{
    const map=new ScoreTempo(readScore(readFileSync("demos/compatibility/tempo.musicxml","utf8")));
    const unfolded=new UnfoldedTempo(map,[0,1,2,3,4,5],[0,1,2,1,2,3],6);
    expect(unfolded.at(3)-unfolded.at(1)).toBeCloseTo(unfolded.at(5)-unfolded.at(3));
    expect(unfolded.at(1.5)-unfolded.at(1)).toBeCloseTo(unfolded.at(3.5)-unfolded.at(3));
  });
  test("dotted metronome units convert to quarter BPM",()=>{
    const xml=readFileSync("demos/compatibility/tempo.musicxml","utf8").replace('<beat-unit>quarter</beat-unit><per-minute>100</per-minute>','<beat-unit>quarter</beat-unit><beat-unit-dot/><per-minute>60</per-minute>').replace('<sound tempo="100"/>','');
    expect(new ScoreTempo(readScore(xml)).initialBpm).toBeCloseTo(90);
  });
});

import { MusicSheet, ArticulationEnum, Instrument } from "opensheetmusicdisplay";
export type Span = {start:number;end:number};
const EPS=1e-8;
const valid=(s:Span)=>Number.isFinite(s.start)&&Number.isFinite(s.end)&&s.end>s.start+EPS;
export interface DurationMap { duration(a:number,b:number):number; }

/** A fermata on any staff affects shared musical time, not just one instrument. */
export class ScoreFermatas {
  public readonly spans: Span[];
  public readonly eventCount:number;
  constructor(sheet:MusicSheet) {
    const spans:Span[]=[];
    for(const measure of sheet.SourceMeasures || []) {
      for(const container of measure.VerticalSourceStaffEntryContainers || []) {
        const start=container.getAbsoluteTimestamp().RealValue;
        let longest=0;
        for(const staff of container.StaffEntries || []) for(const entry of staff?.VoiceEntries || []) {
          if(entry.IsGrace || !entry.Articulations?.some(a=>a.articulationEnum===ArticulationEnum.fermata||a.articulationEnum===ArticulationEnum.invertedfermata)) continue;
          for(const note of entry.Notes || []) longest=Math.max(longest,note.Length.RealValue);
        }
        if(longest>0) spans.push({start,end:start+longest});
      }
    }
    this.eventCount=spans.length;
    this.spans=[];
    for(const span of spans.filter(valid).sort((a,b)=>a.start-b.start)) {
      const last=this.spans[this.spans.length-1];
      if(last && span.start<last.end-EPS) last.end=Math.max(last.end,span.end);
      else this.spans.push({...span});
    }
  }
  /** Stretch the written interval by 50% by default; never multiply overlapping fermatas. */
  duration(base:DurationMap,a:number,b:number,factor=1.5):number {
    let result=base.duration(a,b);
    for(const span of this.spans) {
      const start=Math.max(a,span.start),end=Math.min(b,span.end);
      if(end>start) result+=(factor-1)*base.duration(start,end);
    }
    return result;
  }
}

/** Convert each uninterrupted source traversal to a played-time span. */
export type Traversal = {sourceStart:number;sourceEnd:number;playedStart:number};
export function traversals(enrolled:number[],source:number[],end:number):Traversal[] {
  const result:Traversal[]=[];
  if(!enrolled.length)return result;
  let start=enrolled[0],original=source[0];
  for(let i=1;i<enrolled.length;i++) {
    if(Math.abs((source[i]-original)-(enrolled[i]-start))>EPS) {
      const sourceEnd=original+enrolled[i]-start;
      if(sourceEnd>original+EPS)result.push({sourceStart:original,sourceEnd,playedStart:start});
      start=enrolled[i];original=source[i];
    }
  }
  if(end>start+EPS)result.push({sourceStart:original,sourceEnd:original+end-start,playedStart:start});
  return result;
}

/** Pedal is a part-level control (both piano staves), not a global tempo effect. */
export class ScorePedals {
  private sourceSpans=new Map<Instrument,Span[]>();
  private playedSpans=new Map<Instrument,Span[]>();
  public readonly eventCount:number;
  constructor(sheet:MusicSheet) {
    const staffParts=new Map<number,Instrument>();
    for(const part of sheet.Instruments || []) for(const staff of part.Staves || []) staffParts.set(staff.idInMusicSheet,part);
    const seen=new Set<object>();
    let count=0;
    for(const measure of sheet.SourceMeasures || []) {
      (measure.StaffLinkedExpressions || []).forEach((expressions,index)=>{
        const part=staffParts.get(index); if(!part)return;
        for(const multi of expressions || []) {
          const pedal=multi.PedalStart;
          if(!pedal || seen.has(pedal))continue;
          seen.add(pedal);
          const start=pedal.ParentStartMultiExpression?.AbsoluteTimestamp?.RealValue;
          const end=pedal.ParentEndMultiExpression?.AbsoluteTimestamp?.RealValue;
          // An unclosed pedal is not allowed to sustain indefinitely.
          if(!valid({start,end}))continue;
          if(!this.sourceSpans.has(part))this.sourceSpans.set(part,[]);
          const list=this.sourceSpans.get(part);
          // Duplicate markings on both staves should not double the pedal.
          if(!list.some(s=>Math.abs(s.start-start)<EPS&&Math.abs(s.end-end)<EPS)) {list.push({start,end});count++;}
        }
      });
    }
    this.eventCount=count;
    for(const spans of this.sourceSpans.values())spans.sort((a,b)=>a.start-b.start);
  }
  unfold(enrolled:number[],source:number[],end:number) {
    const runs=traversals(enrolled,source,end);
    this.playedSpans.clear();
    for(const [part,spans] of this.sourceSpans) {
      const played:Span[]=[];
      for(const run of runs)for(const span of spans){
        const start=Math.max(run.sourceStart,span.start),stop=Math.min(run.sourceEnd,span.end);
        if(stop>start+EPS)played.push({start:run.playedStart+start-run.sourceStart,end:run.playedStart+stop-run.sourceStart});
      }
      this.playedSpans.set(part,played.sort((a,b)=>a.start-b.start));
    }
  }
  /** Extend a key release only if the pedal is down at that instant.
   * A release exactly at a pedal change is not carried into the next harmony.
   */
  release(part:Instrument,attack:number,keyRelease:number):number {
    const spans=this.playedSpans.get(part) || [];
    for(const s of spans) {
      if(s.start>keyRelease+EPS)break;
      if(s.end<=keyRelease+EPS)continue;
      if(s.start<keyRelease-EPS || (Math.abs(s.start-keyRelease)<EPS && Math.abs(attack-keyRelease)<EPS))
        return s.end;
    }
    return keyRelease;
  }
}

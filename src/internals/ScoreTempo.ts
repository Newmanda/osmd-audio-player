import { MusicSheet, MultiTempoExpression, ContinuousTempoExpression } from "opensheetmusicdisplay";

type TempoMark = { time: number; bpm?: number; label: string; gradual?: number; relative?: number; restore?: "previous" | "initial"; end?: number };
type Segment = { start: number; end: number; from: number; to: number };
const positive = (v: number) => Number.isFinite(v) && v > 0;
const bound = (v: number) => Math.max(10, Math.min(400, v));
const normalized = (s: string) => (s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
function classify(m: MultiTempoExpression): Omit<TempoMark,"time"> {
  const inst = m.InstantaneousTempo;
  const cont = m.ContinuousTempo;
  const label = normalized(cont?.Label || inst?.Label || m.CombinedExpressionsText || "");
  const result: Omit<TempoMark,"time"> = { label };
  if (/^a\s+tempo\b/.test(label)) result.restore = "previous";
  else if (/^tempo\s+(primo|i|1)\b/.test(label)) result.restore = "initial";
  else if (/\b(rit(ard(ando)?)?|rall(entando)?|calando|allargando)\b/.test(label)) result.gradual = .75;
  else if (/\b(accel(erando)?|stringendo)\b/.test(label)) result.gradual = 1.25;
  else if (/\b(riten(uto)?|meno\s+mosso|piu\s+lento)\b/.test(label)) result.relative = .85;
  else if (/\b(piu\s+mosso|poco\s+piu|stretto)\b/.test(label)) result.relative = 1.15;
  else if (/\bdoppio\s+movimento\b/.test(label)) result.relative = 2;
  else if (cont && ContinuousTempoExpression.isIncreasingTempo(cont.TempoType)) result.gradual = 1.25;
  else if (cont && ContinuousTempoExpression.isDecreasingTempo(cont.TempoType)) result.gradual = .75;
  if (positive(m.PlaybackTempoInBpm)) result.bpm = m.PlaybackTempoInBpm;
  else if (!result.restore && !result.gradual && !result.relative && positive(inst?.TempoInQuarterNotesPerMinute))
    result.bpm = inst.TempoInQuarterNotesPerMinute;
  const end = cont?.AbsoluteEndTimestamp?.RealValue;
  if (Number.isFinite(end)) result.end = end;
  return result;
}

/** Integrate a linear BPM ramp exactly: elapsed time is the integral of 240/BPM. */
export class ScoreTempo {
  public readonly initialBpm: number;
  public readonly eventCount: number;
  private segments: Segment[] = [];
  constructor(sheet: MusicSheet, fallback = 100) {
    const seen = new Set<MultiTempoExpression>();
    const all: MultiTempoExpression[] = [];
    for (const measure of sheet.SourceMeasures || []) for (const expr of measure.TempoExpressions || []) {
      if (!seen.has(expr)) { seen.add(expr); all.push(expr); }
    }
    for (const expr of sheet.TimestampSortedTempoExpressionsList || []) {
      if (!seen.has(expr)) { seen.add(expr); all.push(expr); }
    }
    const marks = new Map<number,TempoMark>();
    for (const expr of all) {
      const time = expr.AbsolutePlaybackTimestamp?.RealValue;
      if (!Number.isFinite(time) || time < 0) continue;
      const data = classify(expr);
      if (!positive(data.bpm) && !data.restore && !data.gradual && !data.relative) continue;
      const existing = marks.get(time);
      const merged = { ...existing, time, label: data.label || existing?.label || "" };
      // Explicit sound wins over inferred numeric labels at identical positions.
      if (positive(expr.PlaybackTempoInBpm) || (!positive(merged.bpm) && positive(data.bpm))) merged.bpm = data.bpm;
      if (data.restore) merged.restore = data.restore;
      if (data.gradual) merged.gradual = data.gradual;
      if (data.relative) merged.relative = data.relative;
      if (data.end !== undefined) merged.end = data.end;
      marks.set(time, merged);
    }
    const events = Array.from(marks.values()).sort((a,b)=>a.time-b.time);
    this.initialBpm = bound(events[0]?.time === 0 && positive(events[0].bpm) ? events[0].bpm :
      sheet.HasBPMInfo && positive(sheet.DefaultStartTempoInBpm) ? sheet.DefaultStartTempoInBpm : fallback);
    this.eventCount = events.length;
    this.segments.push({start:0,end:0,from:this.initialBpm,to:this.initialBpm});
    let restoreBpm = this.initialBpm, temporary = false;
    events.forEach((event,i) => {
      const before = this.bpmAt(event.time);
      let current = before;
      const next = events[i+1];
      if (event.restore) {
        current = positive(event.bpm) ? event.bpm : event.restore === "initial" ? this.initialBpm : restoreBpm;
        temporary = false;
      } else if (event.gradual || event.relative) {
        if (!temporary) restoreBpm = before;
        temporary = true;
        if (positive(event.bpm)) current = event.bpm;
        else if (event.relative) current = before * event.relative;
      } else if (positive(event.bpm)) {
        current = event.bpm; restoreBpm = current; temporary = false;
      }
      current = bound(current);
      if (event.gradual && !event.restore) {
        // Without an explicit endpoint, interpret the phrase through the next
        // tempo instruction, or one whole note if no later instruction exists.
        let end = event.end > event.time ? event.end : next?.time ?? event.time+1;
        if (next) end = Math.min(end,next.time);
        const target = next && !next.restore && positive(next.bpm) && Math.abs(next.time-end)<1e-7 &&
          (next.bpm-current)* (event.gradual-1)>0 ? next.bpm : current*event.gradual;
        this.segments.push({start:event.time,end,from:current,to:bound(target)});
      } else this.segments.push({start:event.time,end:event.time,from:current,to:current});
    });
  }
  private segmentAt(time: number): Segment {
    for (let i=this.segments.length-1;i>=0;i--) if (this.segments[i].start <= time+1e-10) return this.segments[i];
    return this.segments[0];
  }
  private value(s: Segment,t: number): number {
    const f = s.end>s.start ? Math.max(0,Math.min(1,(t-s.start)/(s.end-s.start))) : 1;
    return s.from+(s.to-s.from)*f;
  }
  bpmAt(time: number): number { return this.value(this.segmentAt(time),time); }
  /** Whether a written slowing ramp is already active within the proposed lead-in.
   * Stop considering a ramp once a later tempo instruction supersedes it.
   */
  hasWrittenSlowdown(a:number,b:number):boolean {
    return this.segments.some((s,i)=>{
      const end=Math.min(s.end,this.segments[i+1]?.start ?? Infinity);
      return s.to<s.from-1e-8 && Math.min(b,end)>Math.max(a,s.start)+1e-8;
    });
  }
  /** Duration expressed in equivalent whole notes at the original initial BPM. */
  duration(a: number,b: number): number {
    if (!(b>a)) return 0;
    const cuts = [a,b];
    for (const s of this.segments) {
      if (s.start>a && s.start<b) cuts.push(s.start);
      if (s.end>a && s.end<b) cuts.push(s.end);
    }
    cuts.sort((x,y)=>x-y);
    let sum=0;
    for (let i=1;i<cuts.length;i++) {
      const x=cuts[i-1],y=cuts[i]; if (y<=x) continue;
      const s=this.segmentAt((x+y)/2), p=this.value(s,x), q=this.value(s,y);
      sum += this.initialBpm*(y-x)*(Math.abs(q-p)<1e-8 ? 1/p : Math.log(q/p)/(q-p));
    }
    return sum;
  }
}

/** Expand source tempo into actual played order, including repeats. */
export class UnfoldedTempo {
  private points: {score:number;source:number;elapsed:number}[]=[];
  constructor(private tempo: {duration(a:number,b:number):number}, enrolled: number[], source: number[], end: number) {
    let elapsed=0, prev=0, prevSource=(source[0] ?? 0)-(enrolled[0] ?? 0);
    enrolled.forEach((score,i)=>{
      elapsed += tempo.duration(prevSource,prevSource+Math.max(0,score-prev));
      this.points.push({score,source:source[i],elapsed});
      prev=score; prevSource=source[i];
    });
    if (!this.points.length) this.points.push({score:0,source:0,elapsed:0});
    else if(end>prev) this.points.push({score:end,source:prevSource+end-prev,elapsed:elapsed+tempo.duration(prevSource,prevSource+end-prev)});
  }
  at(t: number): number {
    if(t<0) return t;
    let lo=0,hi=this.points.length-1;
    if(t<this.points[0].score) return t;
    while(lo<hi){const mid=Math.ceil((lo+hi)/2);if(this.points[mid].score<=t)lo=mid;else hi=mid-1;}
    const p=this.points[lo]; return p.elapsed+this.tempo.duration(p.source,p.source+t-p.score);
  }
}

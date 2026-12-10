import { MusicSheet, DynamicEnum, ContDynamicEnum } from "opensheetmusicdisplay";

// These are sample gain multipliers, not a claim of calibrated acoustic loudness.
// Moderate range is useful for practice; an unmarked score keeps its old gain.
export const dynamicGains: Partial<Record<DynamicEnum, number>> = {
  [DynamicEnum.pppppp]: .08, [DynamicEnum.ppppp]: .10, [DynamicEnum.pppp]: .14,
  [DynamicEnum.ppp]: .20, [DynamicEnum.pp]: .28, [DynamicEnum.p]: .40,
  [DynamicEnum.mp]: .55, [DynamicEnum.mf]: .70, [DynamicEnum.pf]: .80,
  [DynamicEnum.f]: .85, [DynamicEnum.ff]: 1, [DynamicEnum.fff]: 1.12,
  [DynamicEnum.ffff]: 1.18, [DynamicEnum.fffff]: 1.22, [DynamicEnum.ffffff]: 1.25,
  [DynamicEnum.n]: 0
};
const clamp = (n: number) => Math.max(0, Math.min(1.25, n));
export type DynamicMark = { time: number; gain: number };
export type Hairpin = { time: number; end: number; increasing: boolean };
export type DynamicEvent = DynamicMark | Hairpin;
type Segment = { time: number; end: number; from: number; to: number };
const isMark = (e: DynamicEvent): e is DynamicMark => "gain" in e;

/** Resolve expressions once, in source-score time. The same map works when seeking or repeating. */
export function compileDynamics(events: DynamicEvent[]): (time: number) => number {
  if (!events.length) return () => 1;
  const sorted = events.filter(e => Number.isFinite(e.time) && (isMark(e)
    ? Number.isFinite(e.gain) : Number.isFinite(e.end) && e.end > e.time))
    .sort((a,b) => a.time-b.time || Number(isMark(b))-Number(isMark(a)));
  if (!sorted.length) return () => 1;
  const segments: Segment[] = [];
  const at = (time: number): number => {
    for (let i=segments.length-1;i>=0;i--) {
      const s=segments[i];
      if (time >= s.time-1e-8) {
        const fraction = s.end > s.time ? Math.max(0, Math.min(1,(time-s.time)/(s.end-s.time))) : 1;
        return s.from+(s.to-s.from)*fraction;
      }
    }
    return .70;
  };
  sorted.forEach((event,i) => {
    if (isMark(event)) {
      segments.push({time:event.time,end:event.time,from:clamp(event.gain),to:clamp(event.gain)});
      return;
    }
    const from=at(event.time);
    // An explicit target at the end (or inside the wedge) takes precedence.
    const next=sorted.slice(i+1).find(isMark);
    const hasTarget=next && next.time <= event.end+1e-7 && next.time > event.time+1e-8;
    const end=hasTarget ? next.time : event.end;
    const to=hasTarget ? clamp(next.gain) : clamp(from+(event.increasing ? .20 : -.20));
    segments.push({time:event.time,end,from,to});
  });
  return at;
}

export class ScoreDynamics {
  private curves = new Map<number,(time:number)=>number>();
  public readonly eventCount: number;
  constructor(sheet: MusicSheet) {
    const byStaff = new Map<number,DynamicEvent[]>();
    let count=0;
    // The iterator's sorted playback list may be empty in the standalone renderer.
    // Read expressions attached to source measures first, then supplement with the
    // sorted list. Global staff array indices are the same as Staff.idInMusicSheet.
    const containers: Array<Pick<MusicSheet['TimestampSortedDynamicExpressionsList'][number], 'staffNumber' | 'instantaneousDynamicExpression' | 'continuousDynamicExpression'>> = [];
    const seen = new Set<object>();
    for (const measure of sheet.SourceMeasures || []) {
      (measure.StaffLinkedExpressions || []).forEach((expressions, staffNumber) => {
        for (const multi of expressions || []) {
          const mark = multi.InstantaneousDynamic;
          const hairpin = multi.StartingContinuousDynamic;
          if (mark && !seen.has(mark)) {
            seen.add(mark);
            containers.push({staffNumber, instantaneousDynamicExpression: mark, continuousDynamicExpression: undefined});
          }
          if (hairpin && !seen.has(hairpin)) {
            seen.add(hairpin);
            containers.push({staffNumber, instantaneousDynamicExpression: undefined, continuousDynamicExpression: hairpin});
          }
        }
      });
    }
    for (const container of sheet.TimestampSortedDynamicExpressionsList || []) {
      const expression = container.instantaneousDynamicExpression || container.continuousDynamicExpression;
      if (expression && !seen.has(expression)) { seen.add(expression); containers.push(container); }
    }
    for (const container of containers) {
      const staff=container.staffNumber;
      const mark=container.instantaneousDynamicExpression;
      const hairpin=container.continuousDynamicExpression;
      let event: DynamicEvent | undefined;
      if (mark) {
        // MusicXML sound dynamics are percentages of the reference MIDI velocity 90.
        // OSMD uses 0 as its absent-sound sentinel, so use the written mark then.
        const gain=mark.SoundDynamic > 0 && dynamicGains[mark.DynEnum] !== undefined
          ? clamp(mark.SoundDynamic * .90 / 127)
          : dynamicGains[mark.DynEnum];
        const time=mark.ParentMultiExpression?.AbsolutePlaybackTimestamp?.RealValue;
        if (gain !== undefined && Number.isFinite(time)) event={time,gain};
      } else if (hairpin) {
        const time=hairpin.StartMultiExpression?.AbsolutePlaybackTimestamp?.RealValue;
        const end=hairpin.EndMultiExpression?.AbsolutePlaybackTimestamp?.RealValue;
        if (Number.isFinite(time) && Number.isFinite(end) && end>time &&
          (hairpin.DynamicType===ContDynamicEnum.crescendo || hairpin.DynamicType===ContDynamicEnum.diminuendo))
          event={time,end,increasing:hairpin.DynamicType===ContDynamicEnum.crescendo};
      }
      if (event) {
        if (!byStaff.has(staff)) byStaff.set(staff,[]);
        byStaff.get(staff).push(event);
        count++;
      }
    }
    this.eventCount=count;
    for (const part of sheet.Instruments || []) {
      const ids=(part.Staves || []).map(s=>s.idInMusicSheet);
      const marked=ids.filter(id=>byStaff.has(id));
      // Common piano convention: one marked staff governs the entire grand staff.
      // If both staves carry expressions, keep their individual curves.
      if (marked.length===1) {
        const curve=compileDynamics(byStaff.get(marked[0]));
        ids.forEach(id=>this.curves.set(id,curve));
      } else {
        marked.forEach(id=>this.curves.set(id,compileDynamics(byStaff.get(id))));
      }
    }
  }
  gain(staff: number, time: number): number {
    return this.curves.get(staff)?.(time) ?? 1;
  }
}

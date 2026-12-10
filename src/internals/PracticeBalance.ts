/** Practice balance is separate from written dynamics and manual mixer gain. */
export type PracticeMode = "natural" | "emphasized" | "voice-only" | "accompaniment-only";
export interface PracticeBalance {
  mode: PracticeMode;
  focusPart: number;
  emphasis: number;
  compressVocalDynamics: boolean;
}
type PartInfo = {Name?:string;HasLyrics?:boolean};

/** Prefer lyrics, then an unambiguous vocal part name. Never assume the first part is a singer. */
export function detectVocalPart(parts:PartInfo[]):number {
  const lyrics=parts.map((p,i)=>p.HasLyrics?i:-1).filter(i=>i>=0);
  if(lyrics.length===1)return lyrics[0];
  if(lyrics.length>1)return -1;
  const named=parts.map((p,i)=>/\b(voice|vocal|vocalist|singer|singing|soloist|soprano|mezzo(?:[- ]soprano)?|contralto|alto|tenor|baritone|bass[- ]baritone|chant|gesang|stimme|voce|canto|voix)\b/i.test(p.Name || "")?i:-1).filter(i=>i>=0);
  return named.length===1?named[0]:-1;
}

/** Compress the vocal dynamic range without amplifying already loud marks.
 * Preserve niente exactly, with a smooth transition below 10% written gain.
 */
export function compressedVocalGain(gain:number):number {
  if(!(gain>0) || gain>=1)return gain;
  return gain + .5*(1-gain)*Math.min(1,gain/.1);
}

export function practiceGain(part:number,scoreGain:number,manualGain:number,settings:PracticeBalance):number {
  if(!(scoreGain>0) || !(manualGain>0))return 0;
  if(settings.focusPart<0 || settings.mode==="natural")return scoreGain*manualGain;
  const focused=part===settings.focusPart;
  if(settings.mode==="voice-only")return focused?scoreGain*manualGain:0;
  if(settings.mode==="accompaniment-only")return focused?0:scoreGain*manualGain;
  const emphasis=Number.isFinite(settings.emphasis)?Math.max(0,Math.min(200,settings.emphasis)):50;
  if(focused)return manualGain*(settings.compressVocalDynamics?compressedVocalGain(scoreGain):scoreGain);
  return manualGain*scoreGain/(1+emphasis/100);
}

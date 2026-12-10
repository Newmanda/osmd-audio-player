import { OpenSheetMusicDisplay, TransposeCalculator } from "opensheetmusicdisplay";
import PlaybackEngine, { PlaybackEvent, PlaybackState } from "../../src/PlaybackEngine";
import sampleUrl from "./sample.musicxml?url";
import dynamicsUrl from "./dynamics.musicxml?url";
import tempoUrl from "./tempo.musicxml?url";
import expressionUrl from "./expression.musicxml?url";
import { ScoreTempo } from "../../src/internals/ScoreTempo";
import type { PracticeMode } from "../../src/internals/PracticeBalance";
import { CONCERT_GRAND, partSoundChoices, initialPartSound, soundLabel, instrumentCalibrationDb } from "../../src/internals/PracticeSounds";
import "./style.css";

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const file = byId<HTMLInputElement>("file"), sample = byId<HTMLButtonElement>("sample"), prepare = byId<HTMLButtonElement>("prepare");
const play = byId<HTMLButtonElement>("play"), pause = byId<HTMLButtonElement>("pause"), stop = byId<HTMLButtonElement>("stop");
const tempo = byId<HTMLInputElement>("tempo"), transpose = byId<HTMLInputElement>("transpose"), mixer = byId("mixer");
// House engraving style: label the beginning of each system only.
const measureNumberOptions = { drawMeasureNumbers: true, drawMeasureNumbersOnlyAtSystemStart: true, measureNumberInterval: 1 };
const osmd = new OpenSheetMusicDisplay(byId("score"), { autoResize: true, drawTitle: true, followCursor: true, ...measureNumberOptions });
osmd.TransposeCalculator = new TransposeCalculator();
const follow = byId<HTMLInputElement>("follow");
follow.addEventListener("change", () => { osmd.FollowCursor = follow.checked; });
let player: PlaybackEngine | undefined, loaded = false, busy = false, audioReady = false;
let originalBpm = 100;
let selectedSounds=new Map<number,number>();
let partGains=new Map<number,number>();
const grandTrim=byId<HTMLInputElement>("grand-trim");
try{const saved=localStorage.getItem("asc-concert-grand-trim-db");if(saved!==null&&Number.isFinite(Number(saved)))grandTrim.value=String(Math.max(-18,Math.min(12,Number(saved))));}catch{}
function applyGrandTrim(){
  const db=Number(grandTrim.value);
  const total=instrumentCalibrationDb(CONCERT_GRAND)+db;
  byId("grand-trim-value").textContent=(db>0?"+":"")+db+" dB ("+(total>0?"+":"")+total+" dB total)";
  player?.setConcertGrandTrim(db);
}
grandTrim.addEventListener("input",()=>{applyGrandTrim();try{localStorage.setItem("asc-concert-grand-trim-db",grandTrim.value);}catch{}});
const balance=byId<HTMLSelectElement>("practice-balance"), focusPart=byId<HTMLSelectElement>("focus-part"), emphasis=byId<HTMLInputElement>("vocal-emphasis"), compression=byId<HTMLInputElement>("vocal-compression");
function chosenFocus():number {
  if(!player)return -1;
  return focusPart.value==="auto"?player.detectedVocalPart:Number(focusPart.value);
}
function applyBalance(){
  byId("emphasis-value").textContent="+"+emphasis.value+"%";
  if(player){
    const selected=chosenFocus();
    player.setPracticeBalance({mode:balance.value as PracticeMode,focusPart:selected,emphasis:Number(emphasis.value),compressVocalDynamics:compression.checked});
    byId("balance-hint").textContent=selected<0&&balance.value!=="natural"?"Select the vocal part to enable practice balance.": "";
  }
  controls();
}
function fillFocusParts(){
  const previous=focusPart.value;
  focusPart.replaceChildren();
  const auto=document.createElement("option");
  auto.value="auto";
  const detected=player!.detectedVocalPart;
  auto.textContent=detected>=0?"Auto: "+(player!.scoreInstruments[detected].Name||"Part "+(detected+1)):"Auto: no unique vocal part";
  focusPart.append(auto);
  player!.scoreInstruments.forEach((part,i)=>{
    const option=document.createElement("option"); option.value=String(i);option.textContent=part.Name||"Part "+(i+1);focusPart.append(option);
  });
  focusPart.value=Array.from(focusPart.options).some(o=>o.value===previous)?previous:"auto";
}
for(const control of [balance,compression])control.addEventListener("change",applyBalance);
focusPart.addEventListener("change",()=>void task(async()=>{
  const focus=chosenFocus();
  if(!player||!audioReady)return;
  if(player.state===PlaybackState.PLAYING)await player.stop();
  const ids=player.scoreInstruments.map((part,i)=>initialPartSound(part,i,focus,selectedSounds.get(i)));
  for(let i=0;i<ids.length;i++){
    if(ids[i]!==selectedSounds.get(i)){
      await Promise.all(player.scoreInstruments[i].Voices.map(v=>player!.setInstrument(v,ids[i])));
      selectedSounds.set(i,ids[i]);
    }
  }
  applyBalance();buildMixer();
}));
emphasis.addEventListener("input",applyBalance);
const fermatas=byId<HTMLInputElement>('score-fermatas'), fermataLength=byId<HTMLSelectElement>('fermata-length'), pedal=byId<HTMLInputElement>('score-pedal'), expressionSample=byId<HTMLButtonElement>('expression-sample');
const fermataRit=byId<HTMLSelectElement>('fermata-rit');
function applyHolds(){player?.setFermatas(fermatas.checked,Number(fermataLength.value),Number(fermataRit.value)); controls();}
fermatas.addEventListener('change',applyHolds);
fermataLength.addEventListener('change',applyHolds);
fermataRit.addEventListener('change',applyHolds);
pedal.addEventListener('change',()=>{if(player)player.useSustainPedal=pedal.checked;});
const scoreTempo = byId<HTMLInputElement>('score-tempo'), tempoSample = byId<HTMLButtonElement>('tempo-sample');
function showTempoPercent() { byId('tempo-percent').textContent = '('+Math.round(Number(tempo.value)/originalBpm*100)+'%)'; }
scoreTempo.addEventListener('change',()=>player?.setUseScoreTempo(scoreTempo.checked));
const dynamics = byId<HTMLInputElement>("score-dynamics"), dynamicsSample = byId<HTMLButtonElement>("dynamics-sample");
dynamics.addEventListener("change", () => { if (player) player.useScoreDynamics = dynamics.checked; });
const seek = byId<HTMLSelectElement>("seek"), loopStart = byId<HTMLSelectElement>("loop-start"), loopEnd = byId<HTMLSelectElement>("loop-end"), loopToggle = byId<HTMLButtonElement>("loop-toggle");
function updateLoopButton() {
  const active = !!player?.loopEnabled;
  loopToggle.textContent = active ? "Disable loop" : "Enable loop";
  loopToggle.setAttribute("aria-pressed", String(active));
}
function fillMeasures() {
  for (const select of [seek, loopStart, loopEnd]) {
    select.replaceChildren();
    osmd.Sheet.SourceMeasures.forEach((m, index) => {
      const option = document.createElement("option");
      option.value = String(index); option.textContent = String(m.getPrintedMeasureNumber());
      select.append(option);
    });
  }
  loopEnd.selectedIndex = Math.max(0, loopEnd.options.length - 1);
  updateLoopButton();
}
function report(message: string) {
  byId("status").textContent = message;
  byId("log").textContent += new Date().toLocaleTimeString() + " " + message + "\n";
}
function controls() {
  const state = player?.state;
  file.disabled = sample.disabled = dynamicsSample.disabled = tempoSample.disabled = expressionSample.disabled = busy;
  // Only expose a retry if a rendered score could not prepare its audio.
  prepare.hidden = busy || !loaded || audioReady;
  prepare.disabled = prepare.hidden;
  play.disabled = busy || !audioReady || state === PlaybackState.PLAYING;
  pause.disabled = busy || !audioReady || state !== PlaybackState.PLAYING;
  stop.disabled = busy || !audioReady;
  tempo.disabled = busy || !audioReady || state === PlaybackState.PLAYING;
  scoreTempo.disabled = busy || !audioReady || state === PlaybackState.PLAYING;
  fermatas.disabled = pedal.disabled = busy || !audioReady || state === PlaybackState.PLAYING;
  fermataLength.disabled = fermataRit.disabled = fermatas.disabled || !fermatas.checked;
  transpose.disabled = busy || !loaded || state === PlaybackState.PLAYING;
  seek.disabled = busy || !audioReady;
  loopStart.disabled = loopEnd.disabled = loopToggle.disabled = busy || !audioReady || state === PlaybackState.PLAYING;
  mixer.querySelectorAll("input,select").forEach(e => (e as HTMLInputElement).disabled = busy || !audioReady);
  balance.disabled=focusPart.disabled=busy||!audioReady;
  const grandActive=audioReady&&Array.from(selectedSounds.values()).includes(CONCERT_GRAND);
  byId('grand-trim-row').hidden=!grandActive;
  grandTrim.disabled=busy||!grandActive;
  emphasis.disabled=compression.disabled=balance.disabled||balance.value!=="emphasized"||chosenFocus()<0;
}
async function task(fn: () => Promise<void>) {
  if (busy) return;
  busy = true; controls();
  try { await fn(); } catch (error) { report("Error: " + (error instanceof Error ? error.message : String(error))); console.error(error); }
  finally { busy = false; controls(); }
}
async function load(data: Blob, name: string) {
  if (audioReady && player) await player.stop();
  loaded = audioReady = false; mixer.replaceChildren(); focusPart.value='auto'; selectedSounds.clear(); partGains.clear(); controls();
  report("Loading " + name);
  // Pass local file data as a Blob so OSMD never interprets arbitrary file text as a URL.
  await osmd.load(data);
  osmd.setOptions(measureNumberOptions);
  osmd.Sheet.Transpose = 0; transpose.value = "0"; osmd.render(); osmd.cursor.hide();
  loaded = true;
  originalBpm = new ScoreTempo(osmd.Sheet).initialBpm;
  tempo.value = String(originalBpm); showTempoPercent();
  await prepareAudio();
}
function buildMixer() {
  mixer.replaceChildren();
  player!.scoreInstruments.forEach((part, i) => {
    const row = document.createElement("div"), name = document.createElement("strong");
    name.textContent = part.Name || "Part " + (i + 1);
    const label = document.createElement("label"), gain = document.createElement("input");
    gain.type = "range"; gain.min = "0"; gain.max = "100"; gain.value = String(partGains.get(i) ?? 100);
    part.Voices.forEach(v=>v.Volume=Number(gain.value)/100);
    label.append("Volume ", gain);
    gain.addEventListener("input", () => {partGains.set(i,Number(gain.value));part.Voices.forEach(v => v.Volume = Number(gain.value) / 100);});
    const instrument = document.createElement("select"); instrument.setAttribute("aria-label", name.textContent + " instrument");
    for (const id of partSoundChoices(part,i,chosenFocus())) {
      if(!player!.availableInstruments.some(x=>x.midiId===id))continue;
      const option=document.createElement("option");option.value=String(id);option.textContent=soundLabel(id);instrument.append(option);
    }
    instrument.value=String(selectedSounds.get(i) ?? initialPartSound(part,i,chosenFocus()));
    instrument.addEventListener("change", () => void task(async () => {
      const next=Number(instrument.value), previous=selectedSounds.get(i);
      if (player!.state === PlaybackState.PLAYING) await player!.stop();
      if(next===CONCERT_GRAND)report("Loading concert grand samples… the first load may be larger.");
      try{
        await Promise.all(part.Voices.map(v => player!.setInstrument(v,next)));
        selectedSounds.set(i,next);
        report("Instrument changed: " + name.textContent+" — "+soundLabel(next));
      }catch(error){
        instrument.value=String(previous);
        throw error;
      }
    }));
    row.append(name, label, instrument); mixer.append(row);
  });
}
async function prepareAudio() {
  if (!player) {
    player = new PlaybackEngine();
    applyGrandTrim();
    player.on(PlaybackEvent.STATE_CHANGE, state => { report("Playback: " + state); controls(); });
  }
  audioReady = false;
  report("Score rendered. Loading audio automatically…");
  const chooseSound=(part,index,detected)=>{
    const focus=focusPart.value==="auto"?detected:Number(focusPart.value);
    const id=initialPartSound(part,index,focus,selectedSounds.get(index));
    selectedSounds.set(index,id);
    return id;
  };
  try{await player.loadScore(osmd,chooseSound);}
  catch(error){
    if(!Array.from(selectedSounds.values()).includes(CONCERT_GRAND))throw error;
    for(const [index,id] of selectedSounds)if(id===CONCERT_GRAND)selectedSounds.set(index,0);
    report("Concert grand unavailable; retrying with standard piano.");
    await player.loadScore(osmd,chooseSound);
  }
  player.setBpm(Number(tempo.value));
  player.useScoreDynamics = dynamics.checked;
  player.setUseScoreTempo(scoreTempo.checked); applyHolds(); player.useSustainPedal=pedal.checked; showTempoPercent();
  audioReady = true; fillFocusParts(); applyBalance(); buildMixer(); fillMeasures(); report("Ready to play. Dynamic expressions detected: " + player.dynamicEventCount + ". " + player.dynamicSummary.join("; ") + ". Tempo expressions: " + player.tempoEventCount + " (" + player.tempoSummary + "). Fermatas: " + player.fermataCount + "; pedal spans: " + player.pedalCount + ".");
}
file.addEventListener("change", () => { const f = file.files?.[0]; if (f) void task(async () => load(f, f.name)); file.value = ""; });
sample.addEventListener("click", () => void task(async () => { const response = await fetch(sampleUrl); if (!response.ok) throw new Error("Sample unavailable"); await load(await response.blob(), "voice and piano sample"); }));
dynamicsSample.addEventListener("click", () => void task(async () => { const response = await fetch(dynamicsUrl); if (!response.ok) throw new Error("Dynamics sample unavailable"); await load(await response.blob(), "dynamics test"); }));
tempoSample.addEventListener("click", () => void task(async () => { const response = await fetch(tempoUrl); if (!response.ok) throw new Error("Tempo sample unavailable"); await load(await response.blob(), "tempo test"); }));
expressionSample.addEventListener("click",()=>void task(async()=>{const response=await fetch(expressionUrl);if(!response.ok)throw new Error("Expression sample unavailable");await load(await response.blob(),"fermata and pedal test");}));
prepare.addEventListener("click", () => void task(prepareAudio));
play.addEventListener("click", () => void task(async () => { await player!.play(); }));
pause.addEventListener("click", () => void task(async () => { player!.pause(); }));
stop.addEventListener("click", () => void task(async () => { await player!.stop(); seek.selectedIndex = 0; }));
function cueMeasure(index: number) {
  if (!audioReady || busy || !player) return;
  void task(async () => {
    if (!player!.seekMeasure(index)) { report("That measure has no playback position."); return; }
    seek.value = String(index); updateLoopButton();
    report("Cued measure " + seek.selectedOptions[0]?.textContent + ". Press Space or Play.");
  });
}
seek.addEventListener("change", () => { cueMeasure(Number(seek.value)); seek.blur(); });
loopToggle.addEventListener("click", event => {
  // A mouse/touch click should return keyboard transport control to the score.
  // Keyboard activation retains normal button behavior and focus.
  const pointerActivated = event.detail > 0;
  if (pointerActivated) loopToggle.blur();
  void task(async () => {
  if (player!.loopEnabled) { player!.clearLoop(); report("Loop disabled."); }
  else if (player!.setLoop(Number(loopStart.value), Number(loopEnd.value))) {
    seek.value = loopStart.value; report("Loop enabled: measures " + loopStart.selectedOptions[0]?.textContent + "–" + loopEnd.selectedOptions[0]?.textContent + ". Press Space or Play.");
  } else report("Choose a valid range of measures.");
  updateLoopButton();
  }).finally(() => {
    if (pointerActivated) {
      const focused = document.activeElement;
      if (focused === loopToggle || focused === document.body || !focused) {
        const score = byId("score");
        score.tabIndex = -1;
        score.focus({ preventScroll: true });
      }
    }
  });
});
for (const field of [loopStart, loopEnd]) field.addEventListener("change", () => { if (player?.loopEnabled) { player.clearLoop(); updateLoopButton(); report("Loop range changed. Enable loop again."); } });
byId("score").addEventListener("click", event => {
  if (!audioReady || busy || !player) return;
  const target = event.target instanceof Element ? event.target : null;
  const group = target?.closest('[id^="osmd-m"]');
  const match = group?.id.match(/^osmd-m(\\d+)-\\d+$/);
  if (match) { cueMeasure(Number(match[1])); return; }
  // Empty areas between notes can be hit-tested against each rendered measure group.
  const measures = osmd.GraphicSheet.MeasureList;
  for (let i = 0; i < measures.length; i++) {
    const rects = measures[i].map(m => m?.getSVGGElement()?.getBoundingClientRect()).filter(r => r && r.width > 0 && r.height > 0);
    if (!rects.length) continue;
    const left = Math.min(...rects.map(r => r.left)), right = Math.max(...rects.map(r => r.right));
    const top = Math.min(...rects.map(r => r.top)), bottom = Math.max(...rects.map(r => r.bottom));
    if (event.clientX >= left && event.clientX <= right && event.clientY >= top && event.clientY <= bottom) { cueMeasure(i); return; }
  }
});
// Transport shortcuts work even when the score is far below the toolbar.
document.addEventListener("keydown", event => {
  if (event.defaultPrevented || event.repeat || event.isComposing || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
  if (!audioReady || busy || !player) return;
  const target = event.target instanceof HTMLElement ? event.target : null;
  // Do not intercept typing, slider/select operation, or editable content.
  if (target?.closest("input, textarea, select, [contenteditable]:not([contenteditable=false])")) return;
  if (event.code === "Space" || event.key === " ") {
    // Preserve native keyboard activation for other buttons and links.
    if (target?.closest("a, button, summary") && !target.closest("#play, #pause, #stop")) return;
    event.preventDefault();
    if (player.state === PlaybackState.PLAYING) pause.click();
    else play.click();
  } else if (event.key === "Escape") {
    event.preventDefault();
    stop.click();
  }
});
tempo.addEventListener("change", () => { const value = Math.max(20, Math.min(240, Number(tempo.value) || originalBpm)); tempo.value = String(value); player?.setBpm(value); showTempoPercent(); });
transpose.addEventListener("change", () => void task(async () => {
  const amount = Math.max(-12, Math.min(12, Math.round(Number(transpose.value) || 0))); transpose.value = String(amount);
  const wasReady = audioReady;
  if (wasReady) await player!.stop();
  audioReady = false;
  osmd.Sheet.Transpose = amount; osmd.updateGraphic(); osmd.render(); osmd.cursor.hide();
  await prepareAudio();
  report("Transposition: " + amount + " semitones. Ready to play.");
}));
applyGrandTrim();
controls();

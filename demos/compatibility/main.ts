import { OpenSheetMusicDisplay, TransposeCalculator } from "opensheetmusicdisplay";
import PlaybackEngine, { PlaybackEvent, PlaybackState } from "../../src/PlaybackEngine";
import sampleUrl from "./sample.musicxml?url";
import "./style.css";

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const file = byId<HTMLInputElement>("file"), sample = byId<HTMLButtonElement>("sample"), prepare = byId<HTMLButtonElement>("prepare");
const play = byId<HTMLButtonElement>("play"), pause = byId<HTMLButtonElement>("pause"), stop = byId<HTMLButtonElement>("stop");
const tempo = byId<HTMLInputElement>("tempo"), transpose = byId<HTMLInputElement>("transpose"), mixer = byId("mixer");
const osmd = new OpenSheetMusicDisplay(byId("score"), { autoResize: true, drawTitle: true, followCursor: true });
osmd.TransposeCalculator = new TransposeCalculator();
const follow = byId<HTMLInputElement>("follow");
follow.addEventListener("change", () => { osmd.FollowCursor = follow.checked; });
let player: PlaybackEngine | undefined, loaded = false, busy = false, audioReady = false;
let originalBpm = 100;
function report(message: string) {
  byId("status").textContent = message;
  byId("log").textContent += new Date().toLocaleTimeString() + " " + message + "\n";
}
function controls() {
  const state = player?.state;
  file.disabled = sample.disabled = busy;
  prepare.disabled = busy || !loaded || audioReady;
  play.disabled = busy || !audioReady || state === PlaybackState.PLAYING;
  pause.disabled = busy || !audioReady || state !== PlaybackState.PLAYING;
  stop.disabled = busy || !audioReady;
  tempo.disabled = busy || !audioReady || state === PlaybackState.PLAYING;
  transpose.disabled = busy || !loaded || state === PlaybackState.PLAYING;
  mixer.querySelectorAll("input,select").forEach(e => (e as HTMLInputElement).disabled = busy || !audioReady);
}
async function task(fn: () => Promise<void>) {
  if (busy) return;
  busy = true; controls();
  try { await fn(); } catch (error) { report("Error: " + (error instanceof Error ? error.message : String(error))); console.error(error); }
  finally { busy = false; controls(); }
}
async function load(data: Blob, name: string) {
  if (audioReady && player) await player.stop();
  loaded = audioReady = false; mixer.replaceChildren(); controls();
  report("Loading " + name);
  // Pass local file data as a Blob so OSMD never interprets arbitrary file text as a URL.
  await osmd.load(data);
  osmd.Sheet.Transpose = 0; transpose.value = "0"; osmd.render(); osmd.cursor.hide();
  loaded = true;
  originalBpm = osmd.Sheet.HasBPMInfo ? osmd.Sheet.DefaultStartTempoInBpm : 100;
  tempo.value = String(originalBpm);
  report("Score rendered. Select Prepare audio to load instrument samples.");
}
function buildMixer() {
  mixer.replaceChildren();
  player!.scoreInstruments.forEach((part, i) => {
    const row = document.createElement("div"), name = document.createElement("strong");
    name.textContent = part.Name || "Part " + (i + 1);
    const label = document.createElement("label"), gain = document.createElement("input");
    gain.type = "range"; gain.min = "0"; gain.max = "100"; gain.value = "100";
    label.append("Volume ", gain);
    gain.addEventListener("input", () => part.Voices.forEach(v => v.Volume = Number(gain.value) / 100));
    const instrument = document.createElement("select"); instrument.setAttribute("aria-label", name.textContent + " instrument");
    for (const entry of player!.availableInstruments) {
      const option = document.createElement("option"); option.value = String(entry.midiId); option.textContent = entry.name; instrument.append(option);
    }
    instrument.value = String(part.MidiInstrumentId);
    instrument.addEventListener("change", () => void task(async () => {
      if (player!.state === PlaybackState.PLAYING) await player!.stop();
      await Promise.all(part.Voices.map(v => player!.setInstrument(v, Number(instrument.value))));
      report("Instrument changed: " + name.textContent);
    }));
    row.append(name, label, instrument); mixer.append(row);
  });
}
async function prepareAudio() {
  if (!player) {
    player = new PlaybackEngine();
    player.on(PlaybackEvent.STATE_CHANGE, state => { report("Playback: " + state); controls(); });
  }
  report("Loading instrument samples…");
  await player.loadScore(osmd);
  player.setBpm(Number(tempo.value));
  audioReady = true; buildMixer(); report("Ready to play.");
}
file.addEventListener("change", () => { const f = file.files?.[0]; if (f) void task(async () => load(f, f.name)); file.value = ""; });
sample.addEventListener("click", () => void task(async () => { const response = await fetch(sampleUrl); if (!response.ok) throw new Error("Sample unavailable"); await load(await response.blob(), "voice and piano sample"); }));
prepare.addEventListener("click", () => void task(prepareAudio));
play.addEventListener("click", () => void task(async () => { await player!.play(); }));
pause.addEventListener("click", () => void task(async () => { player!.pause(); }));
stop.addEventListener("click", () => void task(async () => { await player!.stop(); }));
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
tempo.addEventListener("change", () => { const value = Math.max(20, Math.min(240, Number(tempo.value) || originalBpm)); tempo.value = String(value); player?.setBpm(value); });
transpose.addEventListener("change", () => void task(async () => {
  const amount = Math.max(-12, Math.min(12, Math.round(Number(transpose.value) || 0))); transpose.value = String(amount);
  const wasReady = audioReady;
  if (wasReady) await player!.stop();
  audioReady = false;
  osmd.Sheet.Transpose = amount; osmd.updateGraphic(); osmd.render(); osmd.cursor.hide();
  if (wasReady) await prepareAudio();
  report("Transposition: " + amount + " semitones. Verify displayed and sounding pitches.");
}));
controls();

import { Note } from "opensheetmusicdisplay/build/dist/src";
import { ArticulationStyle } from "../players/NotePlaybackOptions";

export function getNoteArticulationStyle(note: Note): ArticulationStyle {
  if (note.ParentVoiceEntry.isStaccato()) {
    return ArticulationStyle.Staccato;
  } else {
    return ArticulationStyle.None;
  }
}

export function getNoteDuration(note: Note, wholeNoteLength) {
  let duration = note.Length.RealValue * wholeNoteLength;
  if (note.NoteTie) {
    if (Object.is(note.NoteTie.StartNote, note)) {
      duration = note.NoteTie.Notes.reduce((sum, tied) => sum + tied.Length.RealValue, 0) * wholeNoteLength;
    } else {
      duration = 0;
    }
  }
  return duration;
}

export function getNoteVolume(note: Note) {
  return note.ParentVoiceEntry.ParentVoice.Volume;
}

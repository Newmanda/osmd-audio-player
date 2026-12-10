import PlaybackScheduler from "./PlaybackScheduler";
import { VoiceEntry } from "opensheetmusicdisplay";
import { IAudioContext } from "standardized-audio-context";

function entry(...durations: number[]): VoiceEntry {
  return { IsGrace: false, Notes: durations.map(d => ({ Length: { RealValue: d } })) } as unknown as VoiceEntry;
}
function createScheduler() {
  const callback = jest.fn();
  const clock = { currentTime: 0 };
  const scheduler = new PlaybackScheduler(4000, clock as IAudioContext, callback);
  return { scheduler, clock, callback, steps: () => (scheduler as any).stepQueue.steps };
}

describe("score-timestamp scheduling", () => {
  test("a note release between attacks must not become a playback step", () => {
    const { scheduler, steps } = createScheduler();
    scheduler.loadNotes([entry(1/8, 3/4)], 0);
    scheduler.loadNotes([entry(1/4)], 1/4);
    scheduler.loadNotes([entry(1/8)], 1/2);
    expect(steps().map(s => s.tick)).toEqual([300, 556, 812]);
    expect(steps().map(s => s.notes.length)).toEqual([2, 1, 1]);
  });

  test("overlapping piano and vocal triplets retain independent attack times", () => {
    const { scheduler, steps } = createScheduler();
    const onsets = [0, 1/8, 1/4, 3/8, 1/2, 7/12, 5/8, 2/3, 3/4, 7/8];
    onsets.forEach((t, i) => scheduler.loadNotes([entry(i === 0 ? 3/4 : 1/12)], t));
    expect(steps()).toHaveLength(onsets.length);
    steps().forEach((s, i) => expect(s.tick).toBeCloseTo(300 + onsets[i] * 1024, 9));
  });

  test("same-time and silent positions preserve cursor step alignment", () => {
    const { scheduler, steps } = createScheduler();
    scheduler.loadNotes([], 0);
    scheduler.loadNotes([entry(1/4)], 0);
    scheduler.loadNotes([], 1/4);
    expect(steps().map(s => s.tick)).toEqual([300, 300, 556]);
    expect(steps().map(s => s.notes.length)).toEqual([0, 1, 0]);
  });

  test("seeking an empty score or past the last step is safe", () => {
    const { scheduler } = createScheduler();
    expect(() => scheduler.setIterationStep(0)).not.toThrow();
    scheduler.loadNotes([entry(1/4)], 0);
    expect(() => scheduler.setIterationStep(1)).not.toThrow();
  });
});

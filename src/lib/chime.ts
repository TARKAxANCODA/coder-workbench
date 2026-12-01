/**
 * Opt-in subtle WebAudio notification chime for Flow-State UX.
 * Plays only on actionable transitions: waiting_approval (warm amber double tone)
 * or completed (calm soft chord).
 */

let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) {
    audioCtx = new Ctor();
  }
  if (audioCtx.state === "suspended") {
    void audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function playFlowChime(kind: "approval" | "completed"): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const notes = kind === "approval" ? [587.33, 783.99] : [523.25, 659.25];

  notes.forEach((freq, idx) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(freq, now + idx * 0.085);

    gain.gain.setValueAtTime(0.0001, now + idx * 0.085);
    gain.gain.exponentialRampToValueAtTime(0.045, now + idx * 0.085 + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.085 + 0.24);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + idx * 0.085);
    osc.stop(now + idx * 0.085 + 0.26);
  });
}

// tiny synth ui sounds, off till u turn them on.

type Kind = "pop" | "tap";

let ctx: AudioContext | null = null;

export function soundOn() {
  try {
    return localStorage.getItem("sound") === "on";
  } catch {
    return false;
  }
}

export function setSound(on: boolean) {
  try {
    localStorage.setItem("sound", on ? "on" : "off");
  } catch {}
  document.documentElement.dataset.sound = on ? "on" : "off";
}

export function play(kind: Kind) {
  if (!soundOn()) return;
  ctx ??= new AudioContext();
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  const tones: Record<Kind, [number, number, number, OscillatorType]> = {
    pop: [700, 1400, 0.12, "sine"],
    tap: [440, 520, 0.05, "triangle"],
  };
  const [from, to, length, type] = tones[kind];

  osc.type = type;
  osc.frequency.setValueAtTime(from, now);
  osc.frequency.exponentialRampToValueAtTime(to, now + length);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.12, now + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + length + 0.05);
  osc.connect(gain).connect(ctx.destination);
  osc.start(now);
  osc.stop(now + length + 0.06);
}

/** `locked`: the browser waits for a user gesture before allowing audio. */
export type SoundStatus = "locked" | "on" | "muted";

type Voice = { ctx: AudioContext; out: AudioNode; at: number };

const tone = ({ ctx, out, at }: Voice, freq: number, duration: number, type: OscillatorType = "sine", gain = 0.14, endFreq?: number) => {
  const osc = ctx.createOscillator();
  const env = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, at);
  if (endFreq !== undefined) osc.frequency.exponentialRampToValueAtTime(endFreq, at + duration);
  env.gain.setValueAtTime(gain, at);
  env.gain.exponentialRampToValueAtTime(0.001, at + duration);
  osc.connect(env).connect(out);
  osc.start(at);
  osc.stop(at + duration);
};

let hiss: AudioBuffer | undefined;

/** Filtered white noise: the contact part of stone and wood sounds. */
const noise = ({ ctx, out, at }: Voice, type: BiquadFilterType, freq: number, duration: number, gain: number, endFreq = freq) => {
  if (!hiss) {
    hiss = new AudioBuffer({ length: ctx.sampleRate / 2, sampleRate: ctx.sampleRate });
    const data = hiss.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }
  const source = new AudioBufferSourceNode(ctx, { buffer: hiss });
  const filter = new BiquadFilterNode(ctx, { type, frequency: freq, Q: 0.9 });
  const env = new GainNode(ctx);
  filter.frequency.setValueAtTime(freq, at);
  filter.frequency.exponentialRampToValueAtTime(endFreq, at + duration);
  env.gain.setValueAtTime(gain, at);
  env.gain.exponentialRampToValueAtTime(0.001, at + duration);
  source.connect(filter).connect(env).connect(out);
  source.start(at, 0, duration);
};

const later = (voice: Voice, delay: number): Voice => ({ ...voice, at: voice.at + delay });

/** Each action cue is shorter than its beat in `BEATS`. */
export const SOUNDS = {
  tap: (voice: Voice) => tone(voice, 520, 0.05, "triangle", 0.08, 320),
  join: (voice: Voice) => {
    tone(voice, 440, 0.09, "triangle", 0.1);
    tone(later(voice, 0.07), 660, 0.14, "triangle", 0.1);
  },
  ready: (voice: Voice) => tone(voice, 587, 0.1, "sine", 0.1, 784),
  place: (voice: Voice) => {
    noise(voice, "bandpass", 2600, 0.035, 0.3);
    tone(voice, 300, 0.1, "sine", 0.22, 150);
  },
  move: (voice: Voice) => {
    noise(voice, "bandpass", 700, 0.16, 0.12, 1500);
    tone(later(voice, 0.14), 360, 0.08, "triangle", 0.14, 240);
  },
  wall: (voice: Voice) => {
    noise(voice, "lowpass", 1400, 0.09, 0.32, 300);
    tone(voice, 150, 0.22, "sine", 0.3, 62);
    tone(voice, 880, 0.03, "square", 0.03, 440);
  },
  breakWall: (voice: Voice) => {
    noise(voice, "highpass", 1200, 0.07, 0.34);
    noise(later(voice, 0.05), "bandpass", 2200, 0.32, 0.26, 350);
    tone(voice, 190, 0.3, "sawtooth", 0.12, 48);
    for (const [delay, freq] of [[0.11, 1250], [0.18, 940], [0.27, 700]] as const) tone(later(voice, delay), freq, 0.04, "triangle", 0.07, freq / 2);
  },
  win: (voice: Voice) => {
    [523, 659, 784, 1047].forEach((freq, i) => tone(later(voice, 0.11 * i), freq, i === 3 ? 0.5 : 0.18, "triangle", 0.12));
  },
  error: (voice: Voice) => tone(voice, 210, 0.16, "sawtooth", 0.08, 130),
} as const;

export type SoundName = keyof typeof SOUNDS;

const STORAGE_KEY = "wallgo-sound";
let status: SoundStatus = "locked";
let notify: (status: SoundStatus) => void = () => {};
let audio: { ctx: AudioContext; out: AudioNode } | undefined;

function createMixer(ctx: BaseAudioContext): AudioNode {
  const out = new GainNode(ctx);
  const limiter = new DynamicsCompressorNode(ctx, { threshold: -12, knee: 10, ratio: 8, attack: 0.002, release: 0.2 });
  out.connect(limiter);
  limiter.connect(ctx.destination);
  return out;
}

async function open() {
  if (!audio) {
    const ctx = new AudioContext();
    audio = { ctx, out: createMixer(ctx) };
  }
  await audio.ctx.resume();
}

export function startSound(onStatus: (status: SoundStatus) => void) {
  notify = onStatus;
  try {
    if (localStorage.getItem(STORAGE_KEY) === "muted") status = "muted";
  } catch {}
  notify(status);
  const wake = async ({ type, target }: Event) => {
    if (status === "muted") return;
    if (status === "locked") {
      status = "on";
      notify(status);
    }
    await open();
    if (type === "click" && target instanceof Element && target.closest("button:not(.dev button)")) playSound("tap");
  };
  document.addEventListener("click", wake);
  document.addEventListener("keydown", wake);
}

export function toggleSound() {
  status = status === "on" ? "muted" : "on";
  notify(status);
  if (status === "muted") audio?.ctx.suspend();
  try {
    localStorage.setItem(STORAGE_KEY, status);
  } catch {}
}

export function playSound(name: SoundName) {
  if (status !== "on" || audio?.ctx.state !== "running") return;
  SOUNDS[name]({ ...audio, at: audio.ctx.currentTime + 0.01 });
}

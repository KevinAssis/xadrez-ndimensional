// sound.ts — som de peça sendo colocada no tabuleiro.
// Sintetizado com WebAudio (sem arquivo de áudio): "tack" = rajada curta de
// ruído filtrado (ataque) + triângulo grave em queda (ressonância da peça).

let ctx: AudioContext | null = null;

/** Libera o áudio no gesto do usuário para tocar também em atualizações remotas. */
export function unlockPlaceSound(): void {
  try {
    if (ctx?.state === "running") return;
    const AC: typeof AudioContext | undefined =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    if (!ctx) ctx = new AC();
    if (ctx.state !== "running") void ctx.resume().catch(() => {});
  } catch {
    // A partida continua caso o navegador não disponibilize áudio.
  }
}

/** Reproduz o som de uma peça sendo colocada no tabuleiro. */
export function playPlaceSound(delaySeconds = 0): void {
  const c = ctx;
  if (!c) return;
  const t = c.currentTime + 0.001 + delaySeconds;

  const master = c.createGain();
  master.gain.value = 0.7;
  master.connect(c.destination);

  // "Tack": ruído branco decai em ~45 ms, bandpass ~2.4 kHz (o impacto).
  const dur = 0.045;
  const buf = c.createBuffer(1, Math.max(1, Math.ceil(dur * c.sampleRate)), c.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) {
    data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / data.length, 2.2);
  }
  const noise = c.createBufferSource();
  noise.buffer = buf;
  const bp = c.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.value = 2400;
  bp.Q.value = 1.1;
  const ng = c.createGain();
  ng.gain.setValueAtTime(0.9, t);
  ng.gain.exponentialRampToValueAtTime(0.001, t + dur);
  noise.connect(bp);
  bp.connect(ng);
  ng.connect(master);
  noise.start(t);
  noise.stop(t + dur + 0.01);

  // "Corpo": triângulo 170 → 65 Hz em ~110 ms (a peça assentando).
  const osc = c.createOscillator();
  osc.type = "triangle";
  osc.frequency.setValueAtTime(170, t);
  osc.frequency.exponentialRampToValueAtTime(65, t + 0.09);
  const og = c.createGain();
  og.gain.setValueAtTime(0.55, t);
  og.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
  osc.connect(og);
  og.connect(master);
  osc.onended = () => master.disconnect();
  osc.start(t);
  osc.stop(t + 0.12);
}

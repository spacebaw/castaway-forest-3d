export class SoundEngine {
  private ctx: AudioContext | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private engineOsc: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;
  public muted = false;

  public unlock(): void {
    if (this.muted) return;
    if (!this.ctx) {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      try {
        this.ctx = new AC();
        this.noiseBuf = this.createNoiseBuffer(this.ctx);
      } catch {
        return;
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const len = ctx.sampleRate * 2.0;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buf;
  }

  public setFlightEngineDrone(active: boolean, burning = false): void {
    if (!this.ctx || this.muted) {
      if (!active && this.engineGain && this.ctx) {
        this.engineGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
      }
      return;
    }

    if (active && !this.engineOsc) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      const filter = this.ctx.createBiquadFilter();
      osc.type = 'sawtooth';
      osc.frequency.value = 78;
      filter.type = 'lowpass';
      filter.frequency.value = 210;
      gain.gain.value = 0.07;
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start();
      this.engineOsc = osc;
      this.engineGain = gain;
    }

    if (this.engineOsc && this.engineGain) {
      const now = this.ctx.currentTime;
      if (active) {
        this.engineOsc.frequency.setTargetAtTime(burning ? 61 : 82, now, 0.15);
        this.engineGain.gain.setTargetAtTime(burning ? 0.1 : 0.065, now, 0.15);
      } else {
        this.engineGain.gain.setTargetAtTime(0.0, now, 0.1);
      }
    }
  }

  public playCockpitAlarm(): void {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    for (let i = 0; i < 2; i++) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(i === 0 ? 880 : 660, now + i * 0.14);
      g.gain.setValueAtTime(0.08, now + i * 0.14);
      g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.14 + 0.12);
      osc.connect(g);
      g.connect(this.ctx.destination);
      osc.start(now + i * 0.14);
      osc.stop(now + i * 0.14 + 0.13);
    }
  }

  public playThunder(loud = false): void {
    if (!this.ctx || !this.noiseBuf || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(loud ? 540 : 260, now);
    filter.frequency.exponentialRampToValueAtTime(65, now + 1.6);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(loud ? 0.34 : 0.16, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 1.7);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.ctx.destination);
    src.start(now);
    src.stop(now + 1.75);
  }

  public playCrashImpactAndTinnitus(): void {
    if (!this.ctx || !this.noiseBuf || this.muted) return;
    const now = this.ctx.currentTime;

    // Heavy metallic/sand crunch
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(750, now);
    f.frequency.exponentialRampToValueAtTime(80, now + 1.8);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.42, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 1.9);
    src.connect(f);
    f.connect(g);
    g.connect(this.ctx.destination);
    src.start(now);
    src.stop(now + 1.95);

    // Subtle AAA shooter tinnitus ring fading out as eyes blink open
    const ring = this.ctx.createOscillator();
    const rg = this.ctx.createGain();
    ring.type = 'sine';
    ring.frequency.value = 3450;
    rg.gain.setValueAtTime(0.035, now + 0.25);
    rg.gain.exponentialRampToValueAtTime(0.0005, now + 3.4);
    ring.connect(rg);
    rg.connect(this.ctx.destination);
    ring.start(now + 0.25);
    ring.stop(now + 3.5);
  }

  public playAxeChop(hitWood: boolean): void {
    if (!this.ctx || !this.noiseBuf || this.muted) return;
    const now = this.ctx.currentTime;

    // Swing whoosh or solid wood thwack
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(hitWood ? 165 : 120, now);
    osc.frequency.exponentialRampToValueAtTime(48, now + (hitWood ? 0.14 : 0.18));
    g.gain.setValueAtTime(hitWood ? 0.26 : 0.08, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(g);
    g.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.17);

    if (hitWood) {
      const n = this.ctx.createBufferSource();
      n.buffer = this.noiseBuf;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 920;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.18, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
      n.connect(bp);
      bp.connect(ng);
      ng.connect(this.ctx.destination);
      n.start(now);
      n.stop(now + 0.09);
    }
  }

  public playTreeFall(): void {
    if (!this.ctx || !this.noiseBuf || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(340, now);
    lp.frequency.exponentialRampToValueAtTime(55, now + 0.85);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.32, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.9);
    src.connect(lp);
    lp.connect(g);
    g.connect(this.ctx.destination);
    src.start(now);
    src.stop(now + 0.92);
  }

  public playBowRelease(): void {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(240, now);
    osc.frequency.exponentialRampToValueAtTime(95, now + 0.14);
    g.gain.setValueAtTime(0.16, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
    osc.connect(g);
    g.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.16);
  }

  public playHitmarker(headshot = false): void {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(headshot ? 1580 : 1120, now);
    osc.frequency.exponentialRampToValueAtTime(headshot ? 680 : 520, now + 0.055);
    g.gain.setValueAtTime(0.18, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    osc.connect(g);
    g.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.065);
  }

  public playSnapBuild(): void {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(190, now);
    osc.frequency.exponentialRampToValueAtTime(115, now + 0.09);
    g.gain.setValueAtTime(0.2, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
    osc.connect(g);
    g.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.11);
  }

  public playSplash(): void {
    if (!this.ctx || !this.noiseBuf || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 680;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.15, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    src.connect(bp);
    bp.connect(g);
    g.connect(this.ctx.destination);
    src.start(now);
    src.stop(now + 0.25);
  }

  public playFootstep(inWater: boolean): void {
    if (!this.ctx || !this.noiseBuf || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = this.ctx.createBiquadFilter();
    f.type = inWater ? 'bandpass' : 'lowpass';
    f.frequency.value = inWater ? 620 : 280;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(inWater ? 0.06 : 0.04, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
    src.connect(f);
    f.connect(g);
    g.connect(this.ctx.destination);
    src.start(now);
    src.stop(now + 0.08);
  }

  public playStalkerAlert(nightScreech = false): void {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const count = nightScreech ? 1 : 3;
    for (let i = 0; i < count; i++) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = nightScreech ? 'sawtooth' : 'triangle';
      const t0 = now + i * 0.09;
      if (nightScreech) {
        osc.frequency.setValueAtTime(340, t0);
        osc.frequency.linearRampToValueAtTime(690, t0 + 0.18);
        osc.frequency.exponentialRampToValueAtTime(190, t0 + 0.55);
        g.gain.setValueAtTime(0.14, t0);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.58);
        osc.connect(g);
        g.connect(this.ctx.destination);
        osc.start(t0);
        osc.stop(t0 + 0.6);
      } else {
        // Eerie predator treeline click
        osc.frequency.setValueAtTime(480 - i * 60, t0);
        osc.frequency.exponentialRampToValueAtTime(110, t0 + 0.045);
        g.gain.setValueAtTime(0.1, t0);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.05);
        osc.connect(g);
        g.connect(this.ctx.destination);
        osc.start(t0);
        osc.stop(t0 + 0.055);
      }
    }
  }

  public playPlayerHit(): void {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(135, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.22);
    g.gain.setValueAtTime(0.26, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    osc.connect(g);
    g.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.25);
  }

  /**
   * Formant-filtered raspy undead zombie groan / guttural snarl attenuated by distance.
   */
  public playZombieGroan(distance = 12, snarl = false): void {
    if (!this.ctx || !this.noiseBuf || this.muted) return;
    const atten = Math.max(0.04, Math.min(1.0, 1.0 / (1.0 + distance * 0.085)));
    const now = this.ctx.currentTime;
    const dur = snarl ? 0.58 : 0.92;

    // Dual detuned guttural vocal cords + throat vibrato
    for (const detuneRatio of [1.0, 1.035]) {
      const osc = this.ctx.createOscillator();
      const formant = this.ctx.createBiquadFilter();
      const g = this.ctx.createGain();
      osc.type = 'sawtooth';
      const baseHz = (snarl ? 98 : 68) * detuneRatio;
      osc.frequency.setValueAtTime(baseHz, now);
      osc.frequency.linearRampToValueAtTime(baseHz * (snarl ? 1.38 : 0.86), now + dur * 0.45);
      osc.frequency.exponentialRampToValueAtTime(baseHz * 0.72, now + dur);

      formant.type = 'bandpass';
      formant.Q.value = 3.2;
      formant.frequency.setValueAtTime(snarl ? 520 : 310, now);
      formant.frequency.linearRampToValueAtTime(snarl ? 760 : 240, now + dur * 0.6);

      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.11 * atten, now + 0.08);
      g.gain.exponentialRampToValueAtTime(0.001, now + dur);

      osc.connect(formant);
      formant.connect(g);
      g.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + dur + 0.03);
    }

    // Wet raspy breath layer
    const rasp = this.ctx.createBufferSource();
    rasp.buffer = this.noiseBuf;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = snarl ? 1250 : 780;
    bp.Q.value = 2.0;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.08 * atten, now + 0.03);
    ng.gain.exponentialRampToValueAtTime(0.001, now + dur * 0.9);
    rasp.connect(bp);
    bp.connect(ng);
    ng.connect(this.ctx.destination);
    rasp.start(now);
    rasp.stop(now + dur);
  }

  /**
   * Hollow jaw clack + hiss when a zombie telegraphs its lunge windup!
   */
  public playZombieJawSnap(): void {
    if (!this.ctx || !this.noiseBuf || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(620, now);
    osc.frequency.exponentialRampToValueAtTime(140, now + 0.055);
    g.gain.setValueAtTime(0.18, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    osc.connect(g);
    g.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.065);

    const hiss = this.ctx.createBufferSource();
    hiss.buffer = this.noiseBuf;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.value = 1650;
    const hg = this.ctx.createGain();
    hg.gain.setValueAtTime(0.1, now);
    hg.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    hiss.connect(hp);
    hp.connect(hg);
    hg.connect(this.ctx.destination);
    hiss.start(now);
    hiss.stop(now + 0.24);
  }

  /**
   * Heavy visceral impact thud + bone-crack crunch on zombie hit / dismemberment.
   */
  public playZombieCrunchHit(dismembered = false): void {
    if (!this.ctx || !this.noiseBuf || this.muted) return;
    const now = this.ctx.currentTime;

    // Sub-bass flesh thud
    const thud = this.ctx.createOscillator();
    const tg = this.ctx.createGain();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(dismembered ? 155 : 125, now);
    thud.frequency.exponentialRampToValueAtTime(38, now + 0.16);
    tg.gain.setValueAtTime(dismembered ? 0.32 : 0.22, now);
    tg.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
    thud.connect(tg);
    tg.connect(this.ctx.destination);
    thud.start(now);
    thud.stop(now + 0.18);

    // Wet bone-snap / crunch noise transient
    const crunch = this.ctx.createBufferSource();
    crunch.buffer = this.noiseBuf;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(dismembered ? 1420 : 980, now);
    bp.Q.value = 1.8;
    const cg = this.ctx.createGain();
    cg.gain.setValueAtTime(dismembered ? 0.26 : 0.15, now);
    cg.gain.exponentialRampToValueAtTime(0.001, now + (dismembered ? 0.16 : 0.1));
    crunch.connect(bp);
    bp.connect(cg);
    cg.connect(this.ctx.destination);
    crunch.start(now);
    crunch.stop(now + 0.17);
  }

  /**
   * 26.5mm Flare Pistol percussion THOOMP-CRACK + sizzling magnesium flare rocket hiss!
   */
  public playFlareGunShot(): void {
    if (!this.ctx || !this.noiseBuf || this.muted) return;
    const now = this.ctx.currentTime;

    // 1. Barrel percussion thump
    const thump = this.ctx.createOscillator();
    const tg = this.ctx.createGain();
    thump.type = 'triangle';
    thump.frequency.setValueAtTime(215, now);
    thump.frequency.exponentialRampToValueAtTime(46, now + 0.22);
    tg.gain.setValueAtTime(0.36, now);
    tg.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    thump.connect(tg);
    tg.connect(this.ctx.destination);
    thump.start(now);
    thump.stop(now + 0.25);

    // 2. Sharp gunpowder crack + magnesium sizzle tail
    const sizzle = this.ctx.createBufferSource();
    sizzle.buffer = this.noiseBuf;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.setValueAtTime(1850, now);
    hp.frequency.exponentialRampToValueAtTime(2900, now + 0.65);
    const sg = this.ctx.createGain();
    sg.gain.setValueAtTime(0.28, now);
    sg.gain.exponentialRampToValueAtTime(0.055, now + 0.12);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 0.85);
    sizzle.connect(hp);
    hp.connect(sg);
    sg.connect(this.ctx.destination);
    sizzle.start(now);
    sizzle.stop(now + 0.88);
  }
}

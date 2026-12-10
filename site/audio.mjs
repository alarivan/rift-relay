let audio;

export function playCue(points, complete = false) {
  try {
    audio ??= new AudioContext();
    if (audio.state === 'suspended') void audio.resume().catch(() => {});
  } catch { return; }
  const now = audio.currentTime;
  const notes = complete ? [440, 554.37, 659.25, 880] : points < 0 ? [132, 88] : [220 * 2 ** (Math.min(points, 18) / 12)];
  notes.forEach((frequency, i) => {
    const time = now + i * .075;
    const tone = audio.createOscillator();
    const envelope = audio.createGain();
    tone.type = points < 0 ? 'triangle' : 'sine';
    tone.frequency.setValueAtTime(frequency, time);
    envelope.gain.setValueAtTime(.001, time);
    envelope.gain.exponentialRampToValueAtTime(.065, time + .018);
    envelope.gain.exponentialRampToValueAtTime(.001, time + .25);
    tone.connect(envelope).connect(audio.destination);
    tone.start(time);
    tone.stop(time + .26);
  });
}

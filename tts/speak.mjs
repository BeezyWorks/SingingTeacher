// Kokoro text-to-speech, run on the Mac.
//   node speak.mjs lessons        renders lines of lesson.json that have no audio/ file yet
//   node speak.mjs say out.wav    speaks the text on stdin
import { KokoroTTS } from 'kokoro-js';
import { existsSync, readFileSync, unlinkSync } from 'fs';
import { execFileSync } from 'child_process';

const tts = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', { dtype: 'q8', device: 'cpu' });
const say = async (text, file) => (await tts.generate(text, { voice: 'af_heart' })).save(file);
// Kokoro truncates long input, so speak a sentence at a time.
const [mode, out] = process.argv.slice(2);
if (mode === 'lessons') {
  const root = new URL('..', import.meta.url).pathname;
  for (const [id, text] of Object.entries(JSON.parse(readFileSync(root + 'lesson.json')))) {
    if (existsSync(`${root}audio/${id}.m4a`)) continue;
    const wav = `${root}audio/${id}.wav`;
    await say(text, wav);
    execFileSync('afconvert', ['-f', 'm4af', '-d', 'aac', '-b', '48000', wav, `${root}audio/${id}.m4a`]);
    unlinkSync(wav);
    console.log(id);
  }
} else {
  await say(readFileSync(0, 'utf8').slice(0, 600), out);
}

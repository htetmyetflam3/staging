// Amuze 4K walkthrough recorder — frame-seek via window.seek(t) -> ffmpeg pipe
const mod = require('@sparticuz/chromium');
const chromium = mod.default || mod;
const puppeteer = require('puppeteer-core');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const FFMPEG = '/home/user/staging/work/venv/lib/python3.11/site-packages/imageio_ffmpeg/binaries/ffmpeg-linux-x86_64-v9.0.2';
const FPS = 30, W = 3840, H = 2160;
const MODE = process.argv[2] || 'full';
const PROBE_TIMES = [1.5, 7.5, 11.5, 16.5, 23.5, 30.5, 38.5, 46.5, 55.0];

(async () => {
  const browser = await puppeteer.launch({
    args: [...chromium.args, '--no-sandbox', '--disable-gpu'],
    executablePath: await chromium.executablePath(),
    headless: true, protocolTimeout: 180000,
  });
  const page = await browser.newPage();
  await page.setViewport({ width: W, height: H, deviceScaleFactor: 1 });
  await page.goto('file://' + path.resolve(__dirname, 'app.html'));
  await page.evaluate(() => document.fonts.ready);
  const dur = await page.evaluate(() => window.DURATION);
  console.log('duration', dur);

  if (MODE === 'probe') {
    fs.mkdirSync('probe', { recursive: true });
    for (let i = 0; i < PROBE_TIMES.length; i++) {
      const t = PROBE_TIMES[i];
      await page.evaluate(tt => window.seek(tt), t);
      await page.screenshot({ path: `probe/p${String(i).padStart(2,'0')}_t${t}.png` });
      console.log('probe', t);
    }
    await browser.close();
    console.log('PROBE DONE');
    return;
  }

  const out = 'Amuze_Walkthrough_4K.mp4';
  const ff = spawn(FFMPEG, ['-y', '-f', 'image2pipe', '-vcodec', 'png', '-framerate', String(FPS),
    '-i', 'pipe:0', '-c:v', 'libx264', '-preset', 'medium', '-crf', '17', '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart', out], { stdio: ['pipe', 'ignore', 'pipe'] });
  let err = ''; ff.stderr.on('data', d => err += d);
  const total = Math.round(dur * FPS);
  const t0 = Date.now();
  for (let f = 0; f < total; f++) {
    await page.evaluate(tt => window.seek(tt), f / FPS);
    const buf = await page.screenshot({ type: 'png' });
    if (!ff.stdin.write(buf)) await new Promise(r => ff.stdin.once('drain', r));
    if (f % 60 === 0) console.log(`frame ${f}/${total} (${((Date.now()-t0)/1000).toFixed(0)}s)`);
  }
  ff.stdin.end();
  const code = await new Promise(r => ff.on('exit', r));
  await browser.close();
  console.log('ffmpeg exit', code, 'total', ((Date.now()-t0)/1000).toFixed(0) + 's');
  if (code !== 0) { console.error(err.slice(-1000)); process.exit(1); }
})().catch(e => { console.error('FAIL', e); process.exit(1); });

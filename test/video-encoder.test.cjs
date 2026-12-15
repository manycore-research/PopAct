const assert = require('node:assert/strict');
const { mkdtempSync, existsSync, readFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { encoderFailure, videoEncoder } = require('../dist/node/desktop/video-encoder');
const { stageFFmpeg } = require('../scripts/ffmpeg/stage.cjs');

test('desktop exports select the encoder, frame layout and bitrate for the requested target', () => {
  for (const [platform, arch, encoder, pixelFormat] of [
    ['darwin', 'arm64', 'h264_videotoolbox', 'yuv420p'],
    ['darwin', 'x64', 'h264_videotoolbox', 'nv12'],
    ['win32', 'x64', 'h264_mf', 'nv12']
  ]) {
    for (const [resolution, bitrate] of [[480, '3M'], [720, '6M'], [1080, '12M']]) {
      const { path, args } = videoEncoder(resolution, platform, arch);
      const option = key => args[args.indexOf(key) + 1];
      assert.equal(option('-c:v'), encoder);
      assert.equal(option('-pix_fmt'), pixelFormat);
      assert.equal(option('-b:v'), bitrate);
      assert.equal(option('-colorspace'), 'bt709');
      assert.equal(option('-color_range'), 'tv');
      assert.equal(option('-color_trc'), 'iec61966-2-1');
      assert.equal(option('-color_primaries'), 'bt709');
      assert.equal(args.includes('-allow_sw'), platform === 'darwin' && arch === 'x64');
      if (platform === 'win32') assert.equal(option('-hw_encoding'), '0');
      assert.ok(path.endsWith(join('desktop', 'ffmpeg', platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg')));
    }
  }
});

test('only a missing Media Foundation runtime gets the Media Feature Pack hint', () => {
  assert.match(encoderFailure('DLL mfplat.dll failed to open', 'win32').message, /Media Feature Pack/);
  assert.equal(encoderFailure('error writing output', 'win32').message, 'error writing output');
});

test('all installer targets stage their pinned executable and corresponding sources', t => {
  const dir = mkdtempSync(join(tmpdir(), 'studio-encoders-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const target of ['mac-arm64', 'mac-x64', 'win-x64']) {
    const out = join(dir, target);
    const windows = target === 'win-x64';
    stageFFmpeg(target, out, true);
    assert.ok(existsSync(join(out, windows ? 'ffmpeg.exe' : 'ffmpeg')));
    assert.equal(existsSync(join(out, windows ? 'ffmpeg' : 'ffmpeg.exe')), false);
    assert.ok(existsSync(join(out, 'ffmpeg-8.1.4.tar.gz')));
    assert.equal(existsSync(join(out, 'zlib-1.4.tar.gz')), windows);
    assert.match(readFileSync(join(out, 'COPYING.LGPLv2.1'), 'utf8'), /GNU LESSER GENERAL PUBLIC LICENSE/);
  }
});

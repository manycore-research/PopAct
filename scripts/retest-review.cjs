// Capture the saved timeline and return the next review instruction to the same chat's Stop hook.
const { execFile } = require('node:child_process');
const { copyFile, mkdtemp, readFile, rename, rm, writeFile } = require('node:fs/promises');
const { isAbsolute, join } = require('node:path');
const { text } = require('node:stream/consumers');
const { promisify } = require('node:util');
const { openPromise } = require('yauzl');
const { z } = require('zod');
const { parseProject } = require('../dist/node/runtime/project');
const { visibleShotRanges, shotRanges } = require('../dist/node/shared/cinematography');
const { projectAspectPresets, aspectRatio } = require('../dist/node/shared/shot-aspect');

const execute = promisify(execFile);
const path = z.string().refine(isAbsolute);
const frame = z.int().nonnegative();
const handoff = z.object({
  packagePath: path,
  frames: z.array(frame).optional(),
  video: z.object({ id: z.uuid(), projectId: z.string().min(1), revision: frame, state: z.literal('completed'),
    path, total: z.int().positive(), fps: z.union([z.literal(24), z.literal(30)]) })
});
const reviewOptions = z.strictObject({
  aspect: z.enum(projectAspectPresets),
  ffmpeg: path.optional(),
  requiredSubjects: z.array(z.string().trim().min(1)).optional()
});
const checks = z.array(z.object({
  subject: z.string().trim().min(1), frame: frame, observation: z.string().trim().min(1)
})).min(1);
const motionChecks = z.array(z.object({ file: z.string(), observation: z.string().trim().min(1) })).default([]);
const review = z.discriminatedUnion('outcome', [
  z.object({ outcome: z.literal('passed'), checks, motionChecks }),
  z.object({ outcome: z.literal('revised'), checks, motionChecks, changes: z.string().trim().min(1), final: handoff })
]);

async function checkReviewTools(options) {
  const ffmpeg = options.ffmpeg ?? 'ffmpeg';
  const [encoders, decoders] = await Promise.all(['-encoders', '-decoders'].map(flag =>
    execute(ffmpeg, ['-hide_banner', flag], { timeout: 15000 })));
  if (!/\bpng\b/.test(encoders.stdout) || !/\blibx264\b/.test(encoders.stdout) || !/\bh264\b/.test(decoders.stdout))
    throw new Error('Configure review.ffmpeg with H.264 decoding, PNG and libx264 encoding');
}

async function optionalJson(file) {
  try { return JSON.parse(await readFile(file, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

async function savedScene(file) {
  const zip = await openPromise(file, { autoClose: false });
  try {
    for await (const entry of zip.eachEntry()) {
      if (entry.fileName === 'project.json' && entry.uncompressedSize <= 128 * 1024 ** 2) {
        return parseProject(await text(await zip.openReadStreamPromise(entry)), file);
      }
    }
    throw new Error('Missing project.json in exported package');
  } finally { zip.close(); }
}

function samples(scene, video) {
  const sequence = scene.cinematography;
  if (!sequence?.shots.length) throw new Error('Saved project has no shots');
  const ranges = visibleShotRanges(shotRanges(sequence.shots), sequence.cameras);
  if (!ranges.length) throw new Error('Saved timeline has no visible shots');
  return ranges.map(({ shot, start, end }) => {
    const first = Math.ceil(start * video.fps / 1000);
    const last = Math.ceil(end * video.fps / 1000) - 1;
    if (last < first || last >= video.total) throw new Error('Export the full timeline from 0 ms');
    return { shotId: shot.id, cameraId: shot.cameraId, first, middle: Math.floor((first + last) / 2), last };
  });
}

async function capture(directory, stage, input, config, draft) {
  const { packagePath, video, frames: requestedFrames } = handoff.parse(input);
  const temp = await mkdtemp(join(directory, stage + '-'));
  try {
    await copyFile(packagePath, join(temp, 'scene.o3studio'));
    const scene = await savedScene(join(temp, 'scene.o3studio'));
    if (scene.projectId !== video.projectId || scene.revision !== video.revision || scene.projectAspect !== config.aspect)
      throw new Error('Saved project, export receipt and requested aspect must agree');
    if (draft && (draft.projectId !== scene.projectId || video.revision <= draft.revision || video.fps !== draft.fps))
      throw new Error('Correction must use the same project and fps and a later revision');
    const shots = samples(scene, video);
    const frames = new Set(shots.flatMap(shot => [shot.first, shot.middle, shot.last]));
    for (const index of [...(requestedFrames ?? []), ...(draft?.frames ?? [])]) {
      if (index >= video.total) throw new Error('Requested comparison frame is outside the exported timeline: ' + index);
      frames.add(index);
    }
    const list = [...frames].sort((a, b) => a - b);
    const movie = join(temp, 'timeline.' + (video.path.toLowerCase().endsWith('.mov') ? 'mov' : 'mp4'));
    await copyFile(video.path, movie);
    const ffmpeg = config.ffmpeg ?? 'ffmpeg';
    const run = args => execute(ffmpeg, ['-nostdin', '-v', 'error', '-i', movie, ...args], { timeout: 90000 });
    for (const index of list) {
      // Select decoded frames by index. Seeking by rounded timestamps can land across a cut.
      const file = join(temp, 'frame-' + index + '.png');
      await run(['-vf', 'select=eq(n\\,' + index + ')', '-frames:v', '1', file]);
      const png = await readFile(file);
      const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
      if (Math.abs(width - height * aspectRatio(config.aspect)) > 2)
        throw new Error('Decoded delivery frame has incorrect aspect: ' + width + 'x' + height);
    }
    // Include real-time footage on both sides of each cut; keep the full movie for other motion events.
    const clips = [];
    for (const { first } of shots.slice(1)) {
      const start = Math.max(0, first - video.fps);
      const end = Math.min(video.total, first + video.fps);
      const file = 'cut-' + first + '.mp4';
      await run(['-vf', 'trim=start_frame=' + start + ':end_frame=' + end + ',setpts=PTS-STARTPTS',
        '-an', '-c:v', 'libx264', join(temp, file)]);
      clips.push({ file, start, end });
    }
    const receipt = { projectId: video.projectId, revision: video.revision, exportId: video.id,
      fps: video.fps, aspect: scene.projectAspect, shots, frames: list, clips };
    await writeFile(join(temp, 'receipt.json'), JSON.stringify(receipt, null, 2));
    try {
      await rename(temp, join(directory, stage));
    } catch (error) {
      if (!['EEXIST', 'ENOTEMPTY'].includes(error.code)) throw error;
      const saved = await optionalJson(join(directory, stage, 'receipt.json'));
      if (saved?.exportId !== receipt.exportId) throw new Error('Concurrent handoffs refer to different exports');
      return saved;
    }
    return receipt;
  } finally { await rm(temp, { recursive: true, force: true }); }
}

function checkFrames(items, evidence) {
  if (items.some(item => !evidence.frames.includes(item.frame))) throw new Error('Review cites a frame outside the captured batch');
}

async function reviewAtStop(directory, options, confirmed) {
  if (await optionalJson(join(directory, 'completed.json'))) return;
  const first = await optionalJson(join(directory, 'first.json'));
  if (!first) {
    if (confirmed) throw new Error('Missing first.json for confirmed formal review');
    return; // An unconfirmed brief can stop to ask for confirmation.
  }
  let draft = await optionalJson(join(directory, 'draft', 'receipt.json'));
  if (!draft) {
    draft = await capture(directory, 'draft', first, options);
    return { decision: 'block', reason: '首稿已留存。请打开 ' + join(directory, 'draft')
      + ' 的静帧及原速切点短段，按已确认委托逐项集中验收。将结论写入 review.json，修正时附新工程与完整时间线导出回执。' };
  }
  const record = review.parse(await optionalJson(join(directory, 'review.json')));
  checkFrames(record.checks, draft);
  for (const clip of draft.clips) {
    if (!record.motionChecks.some(item => item.file === clip.file)) throw new Error('Missing cut review for ' + clip.file);
  }
  for (const subject of options.requiredSubjects ?? []) {
    if (!record.checks.some(item => item.subject === subject)) throw new Error('Missing review for ' + subject);
  }
  let finalRevision = draft.revision;
  if (record.outcome === 'passed' && await optionalJson(join(directory, 'final', 'receipt.json')))
    throw new Error('A captured correction requires a revised review and same-frame recheck');
  if (record.outcome === 'revised') {
    const final = await optionalJson(join(directory, 'final', 'receipt.json'));
    if (!final) {
      await capture(directory, 'final', record.final, options, draft);
      return { decision: 'block', reason: '返修画面已按首稿帧号生成。请比较 ' + join(directory, 'draft')
        + ' 与 ' + join(directory, 'final') + '，将受影响部位的复核结论写入 recheck.json。' };
    }
    const recheck = z.object({ revision: frame, passed: z.literal(true), checks }).parse(await optionalJson(join(directory, 'recheck.json')));
    if (final.revision !== recheck.revision || final.revision !== record.final.video.revision)
      throw new Error('Recheck revision does not match the saved correction');
    checkFrames(recheck.checks, final);
    finalRevision = final.revision;
  }
  await writeFile(join(directory, 'completed.json'), JSON.stringify({
    projectId: draft.projectId, firstRevision: draft.revision, finalRevision, outcome: record.outcome,
    correctionChecked: record.outcome === 'revised'
  }), { flag: 'wx' });
}

function reviewBrief(directory, options) {
  return '正式评测宿主目录 ' + JSON.stringify(directory) + '。委托通过确认后，创建空工程时通过 create_project.projectAspect 设置 ' + options.aspect
    + '。按原图与评分先运行宿主备图命令。首稿保存后调用 export_project_file，export_timeline 从 0 毫秒导出全片，'
    + '轮询 get_video_export 至 completed。将 {packagePath,video:完整导出回执,frames:附加关键帧号数组} 写入该目录 first.json，然后结束首轮等待宿主。'
    + '宿主送回预览后记录 review.json，格式为 {outcome:"passed" 或 "revised",checks:[{subject,frame,observation}],motionChecks:[{file,observation}]}，'
    + 'frame 用宿主 receipt.json 中从零开始的帧号。返修须增加 changes 和 final（格式同 first.json），结束此轮待复拍。'
    + '逐项检查这些部位：' + JSON.stringify(options.requiredSubjects ?? []) + '。'
    + '最后写 recheck.json {revision,passed:true,checks:[{subject,frame,observation}]}，仍有问题则如实报告。';
}
module.exports = { checkReviewTools, reviewOptions, reviewAtStop, reviewBrief };

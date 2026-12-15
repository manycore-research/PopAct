// One job per worker so the WASM heap and decoded point buffers are released after import.
import { parentPort, workerData } from 'node:worker_threads';
import {
  Column, DataTable, Transform, createChunkDataPool, materializeToDataTable, MemoryFileSystem, MemoryReadFileSystem,
  readKsplat, readSplat, writePly
} from '@playcanvas/splat-transform';

async function meshToGlb(name, bytes) {
  const { default: createAssimp } = await import('assimpjs');
  const assimp = await createAssimp();
  const files = new assimp.FileList();
  files.AddFile(name, bytes);
  const result = assimp.ConvertFileList(files, 'glb2');
  if (!result.IsSuccess() || result.FileCount() !== 1) throw new Error('Could not convert mesh to a single GLB.');
  return result.GetFile(0).GetContent().slice();
}

async function decodeSpz(bytes) {
  // The reference decoder also supports v1 positions stored as half floats.
  const { default: createSpz } = await import(/* webpackIgnore: true */ '@adobe/spz');
  const codec = await createSpz();
  const cloud = codec.loadSpzFromBuffer(bytes, { to: codec.CoordinateSystem.UNSPECIFIED });
  if (!cloud.numPoints) throw new Error('Empty SPZ file');
  const columns = [];
  function append(names, values) {
    const stride = names.length;
    names.forEach((name, component) => {
      const data = new Float32Array(cloud.numPoints);
      for (let i = 0; i < data.length; i++) data[i] = values[i * stride + component];
      columns.push(new Column(name, data));
    });
  }
  append(['x', 'y', 'z'], cloud.positions);
  append(['scale_0', 'scale_1', 'scale_2'], cloud.scales);
  append(['rot_1', 'rot_2', 'rot_3', 'rot_0'], cloud.rotations);
  append(['f_dc_0', 'f_dc_1', 'f_dc_2'], cloud.colors);
  columns.push(new Column('opacity', cloud.alphas));
  const bands = (cloud.shDegree + 1) ** 2 - 1;
  const harmonics = Array.from({ length: bands * 3 }, (_, i) => 'f_rest_' + ((i % 3) * bands + Math.floor(i / 3)));
  append(harmonics, cloud.sh);
  return { table: new DataTable(columns, Transform.PLY), antialiased: cloud.antialiased };
}

async function decodeSplat(name, bytes) {
  if (name.endsWith('.spz')) return decodeSpz(bytes);
  const input = new MemoryReadFileSystem();
  input.set(name, bytes);
  const stream = await input.createSource(name);
  try {
    if (name.endsWith('.ksplat')) return { table: await readKsplat(stream) };
    const pool = createChunkDataPool({ chunkSize: 65536 });
    const source = await readSplat(stream, pool);
    try { return { table: await materializeToDataTable(source, pool) }; }
    finally { await source.close(); }
  } finally { stream.close(); }
}

async function splatToPly(name, bytes) {
  const { table, antialiased } = await decodeSplat(name, bytes);
  if (!table.numRows) throw new Error('Empty splat file');
  const output = new MemoryFileSystem();
  const comments = antialiased ? ['SplatRenderMode: mip'] : [];
  await writePly({ filename: 'preview.ply', plyData: { comments, elements: [{ name: 'vertex', dataTable: table }] } }, output);
  return output.results.get('preview.ply');
}

const { extension, buffer } = workerData;
const name = 'model.' + extension;
const convert = ['obj', 'fbx', 'stl'].includes(extension) ? meshToGlb : splatToPly;
const bytes = await convert(name, new Uint8Array(buffer));
parentPort.postMessage(bytes, [bytes.buffer]);

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const mascot = new URL('../renderer/assets/mascot.glb', import.meta.url);

async function extractModel() {
  const file = await readFile(mascot);
  assert.equal(file.toString('ascii', 0, 4), 'glTF');
  assert.equal(file.readUInt32LE(4), 2);
  assert.equal(file.readUInt32LE(8), file.length);
  const jsonEnd = 20 + file.readUInt32LE(12);
  assert.equal(file.toString('ascii', 16, 20), 'JSON');
  assert.equal(file.toString('ascii', jsonEnd + 4, jsonEnd + 8), 'BIN\0');
  assert.equal(file.readUInt32LE(jsonEnd), file.length - jsonEnd - 8);
  const document = JSON.parse(file.toString('utf8', 20, jsonEnd));
  return { document, file, binaryOffset: jsonEnd + 8 };
}

test('Guardian includes geometry, textures, a rig and animated joints', async () => {
  const { document } = await extractModel();
  assert.ok(document.meshes.length >= 30);
  assert.ok(document.materials.length >= 5);
  assert.ok(document.images.length);
  assert.ok([...document.buffers, ...document.images].every(resource => !resource.uri));
  const arm = document.nodes.findIndex(node => node.name === 'Arm1');
  assert.ok(arm >= 0);
  assert.ok(document.animations.some(animation => animation.channels.some(channel =>
    channel.target.node === arm && channel.target.path === 'rotation')));
});

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {dimensions, subtitles} = require('../desktop/studio-media.cjs');
const {generate} = require('../desktop/studio-services.cjs');

test('Creative Studio presets keep exact vertical, square and 4K sizes', () => {
  assert.deepEqual(dimensions({size:1080,ratio:'9:16'}),[1080,1920]);
  assert.deepEqual(dimensions({size:2160,ratio:'16:9'}),[3840,2160]);
  assert.deepEqual(dimensions({size:1440,ratio:'1:1'}),[1440,1440]);
});

test('Legendas preservam milissegundos e removem comandos ASS inseridos no texto', () => {
  const cues=[{start:1.25,end:3.5,text:'Olá mundo!'}];
  assert.match(subtitles(cues,'srt'),/00:00:01,250 --> 00:00:03,500/);
  assert.match(subtitles(cues,'vtt'),/^WEBVTT\n\n1\n00:00:01.250 --> 00:00:03.500/);
  assert.ok(subtitles(cues,'ass',{karaoke:true}).includes('kf113'));
  assert.ok(!subtitles([{...cues[0],text:'{bad}'}],'ass',{}).includes('{bad}'));
});

test('Serviço remoto cancelado antes de ler mídias e acessar o cofre',async()=>{
  let prompted=false;
  await assert.rejects(generate({engine:'api',endpoint:'https://example.invalid/generate'},'teste',
    'arquivo-inexistente',null,{confirm:async()=>{prompted=true;return false;}}),/cancelado/);
  assert.equal(prompted,true);
});

const {EventEmitter}=require('node:events');
const assert=require('node:assert/strict');
const test=require('node:test');
const {Live}=require('../providers');
class Socket extends EventEmitter {
  sent=[];
  send(raw){this.sent.push(JSON.parse(raw));}
  event(e){this.emit('message',JSON.stringify(e));}
}
function connect(){
  const events=[];
  const p=new Live(e=>events.push(e),err=>assert.fail(err),Socket);
  p.ws.emit('open'); p.ws.event({setupComplete:{}});
  return {p,ws:p.ws,events,receive:content=>p.ws.event({serverContent:content})};
}
const audio={inlineData:{mimeType:'audio/pcm;rate=24000',data:'AAAA'}};
test('manual activity, typed PCM, video and all audio parts in a multipart output',()=>{
  const {p,ws,events,receive}=connect();
  assert.equal(ws.sent[0].setup.realtimeInputConfig.automaticActivityDetection.disabled,true);
  p.frame('jpeg');p.startActivity();p.audio(Buffer.alloc(960));p.reply(1);
  assert.deepEqual(ws.sent[1].realtimeInput.video,{mimeType:'image/jpeg',data:'jpeg'});
  assert.deepEqual(ws.sent[2],{realtimeInput:{activityStart:{}}});
  assert.equal(ws.sent[3].realtimeInput.audio.mimeType,'audio/pcm;rate=24000');
  assert.deepEqual(ws.sent[4],{realtimeInput:{activityEnd:{}}});
  receive({modelTurn:{parts:[audio,audio]},outputTranscription:{text:'Hello'},turnComplete:true});
  assert.deepEqual(events.map(e=>e.type),['ready','audio','audio','text','done']);
});
test('drop stale audio and acknowledge only an explicit interruption before advancing',()=>{
  const {p,ws,events,receive}=connect();
  p.startActivity();p.reply(1);p.cancel(1);p.startActivity();p.reply(2);
  const ends=()=>ws.sent.filter(e=>e.realtimeInput?.activityEnd).length;
  assert.equal(ends(),1);
  receive({modelTurn:{parts:[audio]}});assert.equal(events.length,1);
  receive({interrupted:true});receive({interrupted:true});receive({turnComplete:true});
  assert.equal(ends(),2);
  receive({modelTurn:{parts:[audio]},turnComplete:true});
  assert.deepEqual(events.slice(1),[{type:'cancelled',id:1},{type:'audio',id:2,data:'AAAA'},{type:'done',id:2}]);
});
test('a third onset supersedes a pending activity end without double-starting',()=>{
  const {p,ws,events,receive}=connect();
  p.startActivity();p.reply(1);p.cancel(1);p.startActivity();p.reply(2);p.cancel(2);p.startActivity();p.reply(3);
  receive({interrupted:true,turnComplete:true});receive({turnComplete:true});
  assert.equal(ws.sent.filter(e=>e.realtimeInput?.activityStart).length,2);
  assert.ok(events.some(e=>e.type==='not_started' && e.id===2));
  assert.deepEqual(events.at(-1),{type:'done',id:3});
});
test('already completed generation is distinct from an interruption acknowledgment',()=>{
  const {p,events,receive}=connect();
  p.startActivity();p.reply(1);receive({generationComplete:true});p.cancel(1);
  receive({interrupted:true,turnComplete:true});
  assert.deepEqual(events.slice(1),[{type:'already_done',id:1}]);
});
test('missing provider turn boundary yields an actionable error instead of indefinite queuing',t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const errors=[];
  const p=new Live(()=>{},err=>errors.push(err),Socket);
  p.startActivity();p.reply(1);p.cancel(1);p.startActivity();p.reply(2);
  t.mock.timers.tick(8001);
  assert.equal(errors.length,1);
  assert.match(errors[0],/interrupted turn/);
});
test('native automatic mode recovers after interruption without a turnComplete signal',t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const events=[];
  const p=new Live(e=>events.push(e),msg=>assert.fail(msg),Socket,true);
  p.ws.emit('open');
  const emit=serverContent=>p.ws.event({serverContent});
  assert.notEqual(p.ws.sent[0].setup.realtimeInputConfig.automaticActivityDetection.disabled,true);
  p.audio(Buffer.alloc(960));
  emit({modelTurn:{parts:[audio]}});
  emit({interrupted:true});
  t.mock.timers.tick(8500);
  p.audio(Buffer.alloc(960));
  emit({outputTranscription:{text:'Follow-up'}});
  emit({modelTurn:{parts:[audio]},turnComplete:true});
  assert.deepEqual(events.map(({type,id})=>[type,id]),[
    ['response_started',1],['audio',1],['provider_interrupted',1],
    ['response_started',2],['audio',2],['text',2],['done',2]]);
  assert.ok(p.ws.sent.slice(1).every(e=>e.realtimeInput.audio));
});
test('end-of-speech flush leaves Automatic ready for subsequent microphone packets',()=>{
  const p=new Live(()=>{},msg=>assert.fail(msg),Socket,true);
  p.ws.emit('open');p.audio(Buffer.alloc(960));p.finishAudioStream();p.audio(Buffer.alloc(960));
  assert.equal(p.ws.sent[0].setup.realtimeInputConfig.automaticActivityDetection.startOfSpeechSensitivity,'START_SENSITIVITY_HIGH');
  assert.deepEqual(p.ws.sent[2],{realtimeInput:{audioStreamEnd:true}});
  assert.ok(p.ws.sent[3].realtimeInput.audio);
});

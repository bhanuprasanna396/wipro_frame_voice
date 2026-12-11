const assert=require('node:assert/strict');
const {once}=require('node:events');
const WebSocket=require('ws');
const {listen}=require('../server');

async function run() {
  const sessions=[];
  const server=listen(0,(emit)=>{
    const events=[];sessions.push(events);
    queueMicrotask(()=>emit({type:'ready'}));
    return {
      frame:()=>events.push('frame'),
      audio:pcm=>events.push(pcm.readInt16LE()),
      reply:id=>{events.push('reply '+id);emit({type:'done',id});},
      cancel:id=>events.push('cancel '+id),
      close:()=>events.push('closed')
    };
  });
  await once(server,'listening');
  const host='127.0.0.1:'+server.address().port;
  const clients=[];
  const connect=async()=>{
    const ws=new WebSocket('ws://'+host+'/stream',{origin:'http://'+host});
    clients.push(ws);await once(ws,'open');
    const ready=once(ws,'message');
    ws.send(JSON.stringify({type:'start',mode:'live'}));
    assert.equal(JSON.parse((await ready)[0]).type,'ready');
    return ws;
  };
  try {
    const a=await connect(), b=await connect();
    const send=(ws,e)=>ws.send(JSON.stringify(e));
    const pcm=(ws,n)=>{const buf=Buffer.alloc(960);buf.writeInt16LE(n);ws.send(buf);};
    for(let i=1;i<=8;i++)pcm(a,i);
    send(a,{type:'frame',jpeg:'fixture',rgb:[0,0,0]});
    send(a,{type:'speech_started'});pcm(a,9);
    const response=once(a,'message');send(a,{type:'speech_ended'});
    assert.deepEqual(JSON.parse((await response)[0]),{type:'done',id:1});
    assert.deepEqual(sessions[0],['frame',3,4,5,6,7,8,9,'reply 1']);
    assert.deepEqual(sessions[1],[]);
    const done=once(b,'message');
    send(b,{type:'speech_started'});pcm(b,21);send(b,{type:'speech_ended'});
    assert.equal(JSON.parse((await done)[0]).id,1);
    assert.deepEqual(sessions[1],[21,'reply 1']);
    console.log('PASS: PCM order, bounded pre-roll, independent concurrent sessions');
  } finally {
    await Promise.all(clients.map(async c=>{
      if(c.readyState===WebSocket.CLOSED)return;
      const closed=once(c,'close');c.close();await closed;
    }));
    await new Promise(resolve=>server.close(resolve));
  }
  assert.ok(sessions.every(s=>s.at(-1)==='closed'));
}
const timeout=setTimeout(()=>{console.error('Transport test timed out');process.exit(1);},10000);
run().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>clearTimeout(timeout));

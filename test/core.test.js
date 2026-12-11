const test=require('node:test'), assert=require('node:assert/strict');
test('speech onset needs two voiced frames and tolerates a 120 ms pause',async()=>{
  const {Vad}=await import('../public/core.mjs'); const v=new Vad();
  assert.equal(v.step(.1),undefined);assert.equal(v.step(.1),'start');
  for(let i=0;i<6;i++)assert.equal(v.step(0),undefined);
  v.step(.1); for(let i=0;i<8;i++)assert.equal(v.step(0),undefined);
  assert.equal(v.step(0),'end');
});
test('frame filter catches a changed area, limits motion traffic and refreshes static scenes',async()=>{
  const {FrameFilter}=await import('../public/core.mjs'); const f=new FrameFilter();
  const a=new Uint8ClampedArray(24*16*4), b=a.slice(); b.fill(220,0,60);
  assert.ok(f.accept(a,0));assert.equal(f.accept(a,600),false);
  assert.ok(f.accept(b,800));assert.equal(f.accept(a,900),false);
  assert.ok(f.accept(b,5800));assert.equal(f.sent,3);
});
test('both recorded questions yield one turn under low background noise',async()=>{
  const {readFileSync}=require('node:fs');
  const {Vad}=await import('../public/core.mjs');
  for(const name of ['ask','change']){
    const bytes=readFileSync(require.resolve('../public/fixtures/'+name+'.wav')).subarray(44);
    const vad=new Vad(), events=[];
    for(let i=0;i<30;i++) assert.equal(vad.step(.001),undefined);
    for(let offset=0;offset<bytes.length+24000;offset+=960){
      let energy=0;
      for(let j=offset;j<offset+960;j+=2){
        const value=(j<bytes.length?bytes.readInt16LE(j)/32768:0)+(j%4?.001:-.001);
        energy+=value*value;
      }
      const event=vad.step(Math.sqrt(energy/480));
      if(event)events.push({event,time:offset/48+20});
    }
    assert.deepEqual(events.map(e=>e.event),['start','end']);
    assert.ok(events[0].time<=100);
    assert.ok(events[1].time>=bytes.length/48 && events[1].time<=bytes.length/48+220);
  }
});
test('playback absorbs packet jitter and re-buffers after a gap',async()=>{
  const {nextPlaybackTime}=await import('../public/core.mjs');
  const first=nextPlaybackTime(1,0);
  assert.equal(first,1.06);
  assert.equal(nextPlaybackTime(1.05,first+.04),first+.04);
  assert.equal(nextPlaybackTime(2,1.5),2.06);
});
test('short microphone bursts cannot repeatedly interrupt a pending reply',async()=>{
  const {Vad}=await import('../public/core.mjs');
  const vad=new Vad();
  for(let i=0;i<8;i++) {
    for(const rms of [.08,.08,.08,0,0]) assert.equal(vad.step(rms,true),undefined);
  }
  for(let i=0;i<3;i++) assert.equal(vad.step(.09,true),undefined);
  assert.equal(vad.step(.09,true),'start');
});

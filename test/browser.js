const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {withBrowser}=require('../scripts/browser');

async function waitFor(evaluate, expression) {
  for(let i=0;i<150;i++) {
    if(await evaluate(expression)) return;
    await new Promise(r=>setTimeout(r,100));
  }
  throw Error('Timed out: '+expression+'; UI: '+await evaluate('document.body.innerText'));
}
async function run() {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'framevoice-mic-'));
  try {
    // Chrome loops this virtual microphone. Add a quiet interval for endpointing.
    const clip=await fs.readFile('public/fixtures/ask.wav');
    const wav=Buffer.concat([clip,Buffer.alloc(48000)]);
    wav.writeUInt32LE(wav.length-8,4);wav.writeUInt32LE(wav.length-44,40);
    const wavPath=path.join(dir,'input.wav');await fs.writeFile(wavPath,wav);
    const flags=['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream','--use-file-for-fake-audio-capture='+wavPath];
    const click="document.querySelector('#start').click()";
    const available="!document.querySelector('#start').disabled";
    await withBrowser(async evaluate=>{
      await evaluate("window.originalMedia=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); navigator.mediaDevices.getUserMedia=async()=>{throw new DOMException('Permission denied','NotAllowedError')}");
      await evaluate(click);
      await waitFor(evaluate,available+" && document.querySelector('#status').textContent==='Permission denied'");
      await evaluate("navigator.mediaDevices.getUserMedia=window.originalMedia");
      await evaluate(click);
      await waitFor(evaluate,"document.querySelector('#transcript').textContent.includes('Received camera and microphone') && document.querySelector('#latency').textContent.includes('ms')");
      await waitFor(evaluate,"document.querySelector('#transcript').textContent.includes('Received camera and microphone 3')");
      await waitFor(evaluate,"document.querySelector('#transcript').textContent.includes('Received camera and microphone 7')");
      assert.ok(await evaluate("document.querySelector('#log').textContent.includes('Gemini confirmed interruption') && document.querySelector('#status').textContent==='Live model'"));
      await evaluate("window.tracks=document.querySelector('video').srcObject.getTracks();document.querySelector('#stop').click()");
      await waitFor(evaluate,available);
      assert.ok(await evaluate("tracks.length===2 && tracks.every(t=>t.readyState==='ended') && !document.querySelector('video').srcObject"));
      await evaluate("document.querySelector('#micMode').value='manual'");
      await evaluate(click);
      await waitFor(evaluate,"!document.querySelector('#talk').hidden");
      // Two clicks in the same JS task cannot have a capture packet between them.
      await evaluate("document.querySelector('#talk').click();document.querySelector('#talk').click()");
      await waitFor(evaluate,"document.querySelector('#log').textContent.includes('No microphone audio captured')");
      await new Promise(r=>setTimeout(r,2300));
      assert.ok(await evaluate("!document.querySelector('#log').textContent.includes('Speech started')"));
      await evaluate("document.querySelector('#talk').click()");
      await new Promise(r=>setTimeout(r,2300));
      await evaluate("document.querySelector('#talk').click()");
      await waitFor(evaluate,"document.querySelector('#latency').textContent.includes('ms')");
      await evaluate("document.querySelector('#stop').click()");
      await waitFor(evaluate,available);
      await evaluate(click);
      await waitFor(evaluate,"document.querySelector('#status').textContent==='Live model'");
      await evaluate("document.querySelector('video').srcObject.getVideoTracks()[0].dispatchEvent(new Event('ended'))");
      await waitFor(evaluate,available+" && document.querySelector('#status').textContent==='video input disconnected'");
      await evaluate("document.querySelector('#start').click();document.querySelector('#stop').click()");
      await waitFor(evaluate,available+" && document.querySelector('#status').textContent==='Stopped'");
    },{serverScript:'test/device-server.js',flags});
    console.log('PASS: denied permission, camera and microphone transport, audio reply, Stop, restart, lost track, stop during startup');
    await withBrowser(async evaluate=>{
      await evaluate(`window.stoppedLongReply=false;
        const stop=AudioBufferSourceNode.prototype.stop;
        AudioBufferSourceNode.prototype.stop=function(...args){
          if(this.buffer?.duration===4)window.stoppedLongReply=true;
          return stop.apply(this,args);
        };`);
      await evaluate("runBenchmark({record:false})");
      await waitFor(evaluate,"window.lastResult?.status==='Benchmark complete'");
      assert.equal(await evaluate("window.lastResult.inputRetries"),1);
      assert.equal(await evaluate("window.lastResult.ttfabMs.length"),2);
      assert.ok(await evaluate("window.stoppedLongReply"));
      await evaluate("window.MediaRecorder=class { constructor(){throw Error('unsupported codec')} };runBenchmark({record:true})");
      await waitFor(evaluate,available+" && window.lastResult?.status.includes('Could not start demo recording')");
    },{serverScript:'test/device-server.js',env:{...process.env,TEST_MISSED_INPUT:'1'}});
    await withBrowser(async evaluate=>{
      // Inject identifiable live PCM into the real handler during retry playback.
      await evaluate(`window.AudioWorkletNode=class extends AudioWorkletNode {
        constructor(...args) { super(...args);window.capturePort=this.port; }
      };
      window.sentLabels=[];const send=WebSocket.prototype.send;
      WebSocket.prototype.send=function(data) {
        if(data instanceof ArrayBuffer) window.sentLabels.push(new Int16Array(data)[0]);
        return send.call(this,data);
      };`);
      await evaluate("runBenchmark({record:false})");
      await waitFor(evaluate,"document.querySelector('#log').textContent.includes('retrying the last question')");
      const labels=await evaluate(`(() => {
        sentLabels.length=0;
        for(let i=0;i<4;i++){
          const pcm=new Int16Array(480).fill(11000+i);
          capturePort.onmessage({data:{pcm,rms:.3,end:10+i*.02}});
        }
        return sentLabels.filter(x=>x>=11000 && x<=11003);
      })()`);
      assert.deepEqual(labels,[11000,11001,11002,11003]);
      await evaluate("document.querySelector('#stop').click()");
      await waitFor(evaluate,available);
    },{serverScript:'test/device-server.js',env:{...process.env,TEST_MISSED_INPUT:'1'}});
    console.log('PASS: Automatic recovered one missed question and answered the follow-up');
    const env={...process.env};delete env.GEMINI_API_KEY;
    await withBrowser(async evaluate=>{
      await evaluate(click);
      await waitFor(evaluate,available+" && document.querySelector('#status').textContent.includes('GEMINI_API_KEY')");
      assert.ok(await evaluate("!document.querySelector('video').srcObject"));
    },{flags,env});
    console.log('PASS: missing credential error and device cleanup');
  } finally {await fs.rm(dir,{recursive:true,force:true});}
}
run().catch(err=>{console.error(err);process.exitCode=1;});

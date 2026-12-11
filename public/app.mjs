import {Vad,FrameFilter,nextPlaybackTime} from './core.mjs';
const $ = id => document.getElementById(id);
const video = document.querySelector('video');
let active;
function log(message) {
  const row = document.createElement('li'); row.textContent = message; $('log').append(row);
  while ($('log').children.length > 60) $('log').firstChild.remove();
  row.scrollIntoView({block:'nearest'});
}
const ms = n => Math.round(n)+' ms';
function card(color) {
  const ctx = $('scene').getContext('2d');
  ctx.fillStyle = '#ddd9cd'; ctx.fillRect(0,0,640,360);
  ctx.fillStyle = color === 'red' ? '#cd302b' : '#215dc2'; ctx.fillRect(195,58,250,244);
}
function frame(s) {
  if (!s.sim && video.readyState < 2) return;
  const source = s.sim ? $('scene') : video;
  s.tiny.drawImage(source,0,0,24,16);
  const rgb = s.tiny.getImageData(0,0,24,16).data;
  if (s.filter.accept(rgb,performance.now())) {
    s.full.drawImage(source,0,0,640,360);
    const center = (8*24+12)*4;
    send(s,{type:'frame',rgb:[...rgb.slice(center,center+3)],jpeg:s.full.canvas.toDataURL('image/jpeg',0.68).split(',')[1]});
  }
  $('frames').textContent = s.filter.sent+' / '+s.filter.seen;
}
function canvas(w,h) {
  const c = document.createElement('canvas'); c.width=w; c.height=h;
  return c.getContext('2d',{willReadFrequently:true});
}
function send(s,data) {
  if (s.ws.readyState !== WebSocket.OPEN) return;
  if (s.ws.bufferedAmount > 512000) { stop(s,'Transport overloaded'); return; }
  s.ws.send(data instanceof ArrayBuffer ? data : JSON.stringify(data));
}
function haltPlayback(s) {
  const now = s.ctx.currentTime;
  let played = s.played;
  for (const [node,{at,duration}] of s.nodes) {
    played += Math.max(0,Math.min(duration,now-at));
    node.onended=null; node.stop(); node.disconnect();
  }
  s.nodes.clear(); s.next = now; s.played=0;
  return Math.floor(played*1000);
}
function armResponseCheck(s) {
  clearTimeout(s.responseCheck);
  // Preserve one complete detected utterance in memory for a single retry.
  // A new onset, a new response, or Stop invalidates this timer.
  s.responseCheck=setTimeout(()=>{
    if (active!==s || !s.ready || !s.question?.length || s.vad.active) return;
    log('No answer yet · retrying the last question once');
    s.result.inputRetries++;
    const packets=s.question;
    s.question=null;
    let index=0;
    s.preRoll.length=0; // From this point, live packets are held back during the retry.
    s.retryTimer=setInterval(()=>{
      if (index<packets.length) { send(s,packets[index++].buffer); return; }
      clearInterval(s.retryTimer); s.retryTimer=null;
      if (s.flushOnPause) send(s,{type:'audio_stream_end'});
      s.responseCheck=setTimeout(()=>{
        if(active===s) log('Gemini has not answered this question. The microphone is still listening.');
      },6000);
    },20);
  },5000);
}
function input(s,{pcm,rms,end}) {
  if (active !== s || !s.ready) return;
  if (rms>0.00003 || s.lastSignal===undefined) s.lastSignal=end;
  if (!s.sim && (!s.meterAt || end-s.meterAt >= .1)) {
    $('micLevel').value=Math.min(1,Math.max(0,(20*Math.log10(Math.max(rms,0.0001))+72)/72));
    $('micSignal').textContent=end-s.lastSignal>=4 ? 'No microphone signal. Check the input device and mute setting.' : '';
    s.meterAt=end;
  }
  const awaitingReply = s.localEnd!==undefined;
  const event = s.manual ? null : s.vad.step(rms,awaitingReply);
  if (s.nativeVad) {
    // Local observations provide timing only. A noise burst must never
    // invalidate Gemini's pending answer or advance its response ID.
    if (event === 'start') {
      clearTimeout(s.responseCheck);
      if (s.retryTimer) {
        clearInterval(s.retryTimer); s.retryTimer=null;
        if (s.flushOnPause) send(s,{type:'audio_stream_end'});
        // VAD confirms onset after several live packets. They were withheld
        // during the retry and include the beginning of the new question.
        for (const packet of s.preRoll) send(s,packet.buffer);
      }
      s.question=s.preRoll.slice();
      s.localOnset = performance.now()-(s.ctx.currentTime-end+(awaitingReply ? .08 : .04))*1000;
      s.flushAt=undefined;
      log('Speech detected locally');
    } else if (event === 'end') {
      s.localEnd = performance.now()-(s.ctx.currentTime-end+.18)*1000;
      s.flushAt=end+.14;
      log('Speech ended locally');
    }
    if (s.question && (s.vad.active || event==='end')) {
      if (s.question.length<750) s.question.push(pcm);
      else s.question=null; // Avoid retrying a truncated utterance.
    }
    s.preRoll.push(pcm);
    if (s.preRoll.length>6) s.preRoll.shift();
    if (!s.retryTimer) send(s,pcm.buffer);
    // Allow short within-sentence pauses. Flush once after a sustained quiet
    // interval, while Gemini's own detector remains available for soft speech.
    if (end>=s.flushAt && !s.vad.active && !s.vad.voiced) {
      if (s.flushOnPause) send(s,{type:'audio_stream_end'});
      s.flushAt=undefined;
      if (s.question?.length) armResponseCheck(s);
    }
    return;
  }
  if (!s.talking) return;
  if (!s.manualStarted) {
    if (!pcm.some(sample=>sample!==0)) return;
    beginTurn(s);
    s.manualStarted=true;
  }
  send(s,pcm.buffer);
}
function beginTurn(s,onsetDelay=0) {
  const now = performance.now();
  const prev = s.turn, interrupt = prev && (!s.finished || s.nodes.size) ? prev : 0;
  const wasPlaying = s.nodes.size > 0 && s.next > s.ctx.currentTime;
  const played = haltPlayback(s);
  s.turn++; s.finished=false; s.first=false;
  const onset = s.markers[s.turn]?.start ?? now-onsetDelay*1000;

  if (interrupt) {
    s.interrupts.set(prev,onset);
    const delay = performance.now()-onset;
    if (wasPlaying) { s.result.stopMs.push(delay); $('cut').textContent=ms(delay); }
    log('Interrupted response '+prev);
  }
  send(s,{type:'speech_started',interrupt,played});
  log('Speech started · turn '+s.turn);
}
function endTurn(s,endpointDelay=0) {
  s.reference = s.markers[s.turn]?.end ?? performance.now()-endpointDelay*1000;
  send(s,{type:'speech_ended'}); log('Speech ended');
}
function play(s,event,arrival) {
  const raw=atob(event.data), a=s.ctx.createBuffer(1,raw.length/2,24000);
  const f=a.getChannelData(0);
  for (let i=0;i<f.length;i++) f[i]=((raw.charCodeAt(2*i) | raw.charCodeAt(2*i+1)<<8)<<16>>16)/32768;
  const node=s.ctx.createBufferSource(); node.buffer=a; node.connect(s.ctx.destination);
  if (s.mix) node.connect(s.mix);
  const now=s.ctx.currentTime;
  if (s.first && s.next < now) s.result.playbackUnderruns++;
  const at=nextPlaybackTime(now,s.next); s.next=at+a.duration;
  s.nodes.set(node,{at,duration:a.duration});
  node.onended=()=>{s.nodes.delete(node); s.played+=a.duration; node.disconnect();};
  node.start(at);
  if (!s.first) {
    s.first=true;
    const latency=arrival-s.reference;
    if (Number.isFinite(latency) && latency >= 0) {
      s.result.playbackScheduledMs.push(performance.now()-s.reference+Math.max(0,at-s.ctx.currentTime)*1000);
      s.result.ttfabMs.push(latency); $('latency').textContent=ms(latency)+(s.sim?'':' est.');
      log('First audio · '+ms(latency));
    } else log('First audio · endpoint unavailable');
    if (s.sim && s.turn===1) {
      card('blue');
      schedule(s,2,0.65);
    }
  }
}
function schedule(s,id,delay) {
  const buffer=s.clips[id-1], at=s.ctx.currentTime+delay;
  const start=performance.now()+delay*1000;
  s.markers[id]={start,end:start+buffer.duration*1000};
  const node=s.ctx.createBufferSource(); node.buffer=buffer; node.connect(s.capture);
  node.connect(s.ctx.destination); if(s.mix) node.connect(s.mix);
  node.start(at);
}
function recording(s) {
  const ctx=canvas(960,540), c=ctx.canvas;
  const stream=c.captureStream(15);
  stream.addTrack(s.mix.stream.getAudioTracks()[0]);
  let r;
  try { r=new MediaRecorder(stream,{mimeType:'video/webm;codecs=vp8,opus'}); }
  catch(err) { stream.getTracks().forEach(t=>t.stop()); throw err; }
  const chunks=[];
  r.ondataavailable=e=>chunks.push(e.data);
  r.onerror=()=>{s.recordError='Demo recording failed';stop(s,s.recordError);};
  s.recorded=new Promise(resolve=>{r.onstop=()=>{
    stream.getTracks().forEach(t=>t.stop());
    const blob=new Blob(chunks,{type:'video/webm'});
    if (!blob.size || s.recordError) {
      s.recordError ||= 'Demo recording contained no data'; resolve(null); return;
    }
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result.split(',')[1]);
    reader.onerror=()=>{s.recordError='Could not read the demo recording';resolve(null);};
    reader.readAsDataURL(blob);
  };});
  const draw=()=>{
    ctx.fillStyle='#eef3ef'; ctx.fillRect(0,0,960,540);
    ctx.fillStyle='#182f24'; ctx.font='bold 38px sans-serif'; ctx.fillText('Framevoice  /  Gemini Live',28,58);
    ctx.drawImage($('scene'),28,90,480,270);
    ctx.font='20px sans-serif';
    ['Frames forwarded   '+$('frames').textContent,'First audio   '+$('latency').textContent,'Playback stop   '+$('cut').textContent,'Cancel confirmed   '+$('ack').textContent].forEach((line,i)=>ctx.fillText(line,530,135+i*52));
    ctx.fillText(s.turn>1?'User: What changed?':'User: What color is the card?',28,410);
    ctx.fillText((s.result.text[s.turn] || '').slice(0,85),28,460,900);
    ctx.fillText($('log').lastChild?.textContent || '',28,510);
  };
  draw(); s.draw=setInterval(draw,66); r.start(); s.recorder=r;
}
async function start({sim=false,record=false}={}) {
  if(active) throw Error('Session already active');
  const s={mode:'live',sim,manual:!sim && $('micMode').value==='manual', talking:false,preRoll:[],turn:0,nodes:new Map(),interrupts:new Map(),markers:{},next:0,played:0,
    vad:new Vad(),filter:new FrameFilter(),tiny:canvas(24,16),full:canvas(640,360),
    result:{mode:'live',inputRetries:0,ttfabMs:[],playbackScheduledMs:[],playbackUnderruns:0,stopMs:[],cancelMs:[],text:{}}};
  s.nativeVad = !s.manual;
  active=s; $('micMode').disabled=true; $('start').disabled=true; $('stop').disabled=false;
  $('log').replaceChildren(); $('status').textContent='Connecting';
  for(const id of ['frames','latency','cut','ack','transcript']) $(id).textContent='—';
  try {
    s.ctx=new AudioContext({sampleRate:24000,latencyHint:'interactive'}); await s.ctx.resume();
    await s.ctx.audioWorklet.addModule('/capture.js');
    if(active!==s) return;
    s.capture=new AudioWorkletNode(s.ctx,'pcm-capture');
    s.capture.port.onmessage=e=>input(s,e.data);
    s.capture.connect(s.ctx.destination); // Worklet outputs silence.
    video.hidden=sim; $('scene').hidden=!sim;
    if(sim) {
      card('red');
      s.clips=await Promise.all(['ask','change'].map(async k=>s.ctx.decodeAudioData(await (await fetch('/fixtures/'+k+'.wav')).arrayBuffer())));
      if(active!==s) return;
      s.mix=s.ctx.createMediaStreamDestination();
      // Keep the worklet ticking between the two scheduled utterances.
      s.silence=s.ctx.createConstantSource(); s.silence.offset.value=0; s.silence.connect(s.capture); s.silence.start();
    } else {
      const media=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true,channelCount:1},video:{width:640,height:360}});
      if(active!==s){media.getTracks().forEach(t=>t.stop());return;}
      s.media=media;
      $('micName').textContent=media.getAudioTracks()[0]?.label || 'Microphone input';
      $('micSignal').textContent=''; $('inputInfo').hidden=false;
      for (const track of media.getTracks()) track.addEventListener('ended',()=>stop(s,track.kind+' input disconnected'),{once:true});
      video.srcObject=media; await video.play();
      if(active!==s) return;
      s.ctx.createMediaStreamSource(media).connect(s.capture);
    }
    if(active!==s) return;
    s.ws=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host+'/stream');
    s.ws.onopen=()=>send(s,{type:'start',mode:'live',microphone:s.nativeVad?'automatic':'manual'});
    s.ws.onerror=()=>stop(s,'WebSocket connection failed');
    s.ws.onclose=()=>stop(s,'Disconnected');
    s.ws.onmessage=({data})=>{
      if(active!==s) return;
      const arrival=performance.now(), e=JSON.parse(data);
      if(e.type==='error') return stop(s,e.message);
      if(e.type==='ready') {
        if (s.nativeVad && e.microphone!=='automatic')
          return stop(s,'Restart the Framevoice server to load automatic speech detection.');
        s.flushOnPause=e.flushOnPause===true;
        s.result.flushOnPause=s.flushOnPause;
        s.ready=true; $('status').textContent='Live model';
        log('Session ready'); $('talk').hidden=!s.manual; $('talk').textContent='Begin question'; frame(s); s.frames=setInterval(()=>frame(s),200);
        if(record) {
          try { recording(s); }
          catch(err) { s.recorded=null; return stop(s,'Could not start demo recording: '+err.message); }
        }
        if(sim) schedule(s,1,0.35);
      } else if (s.nativeVad && e.type==='response_started') {
        clearTimeout(s.responseCheck);
        clearInterval(s.retryTimer); s.retryTimer=null;
        if (!s.vad.active) s.question=null;
        // Generation can finish before the buffered audio finishes playing.
        // A new reply supersedes any remaining audio from the previous one.
        if (s.turn) haltPlayback(s);
        s.turn=e.id; s.first=false; s.finished=false;
        s.reference=s.markers[e.id]?.end ?? s.localEnd;
        s.localEnd=undefined;
        s.localOnset=undefined;
      } else if (s.nativeVad && e.type==='provider_interrupted') {
        if (e.id!==s.turn || s.lastInterrupted===e.id) return;
        s.lastInterrupted=e.id;
        const playing=s.nodes.size>0 && s.next>s.ctx.currentTime;
        haltPlayback(s);
        s.finished=true;
        const onset=s.sim?s.markers[e.id+1]?.start:s.localOnset;
        if (Number.isFinite(onset) && arrival>=onset) {
          const delay=arrival-onset;
          s.result.cancelMs.push(delay); $('ack').textContent=ms(delay);
          if (playing) {
            const stopDelay=performance.now()-onset;
            s.result.stopMs.push(stopDelay); $('cut').textContent=ms(stopDelay);
          }
        }
        log('Gemini confirmed interruption');
      } else if(e.type==='cancelled' && s.interrupts.has(e.id)) {
        const delay=arrival-s.interrupts.get(e.id);
        $('ack').textContent=ms(delay); s.result.cancelMs.push(delay); log('Cancellation confirmed');
        s.interrupts.delete(e.id);
      } else if(e.type==='already_done' || e.type==='not_started') {
        s.interrupts.delete(e.id);
        log(e.type==='already_done'?'Previous generation had already completed':'Queued generation cancelled before start');
      }
      else if(e.id===s.turn) {
        if(e.type==='audio') play(s,e,arrival);
        if(e.type==='text') {
          s.result.text[e.id]=(s.result.text[e.id] || '')+e.text;
          $('transcript').textContent=Object.values(s.result.text).join('\n');
        }
        if(e.type==='done'){
          s.finished=true;
          if(sim && s.turn===2) s.finish=setTimeout(()=>stop(s,'Benchmark complete'),Math.max(0,s.next-s.ctx.currentTime)*1000+250);
        }
      }
    };
    s.timeout=setTimeout(()=>{if(!s.ready || sim)stop(s,'Session timeout');},sim?45000:15000);
  } catch(err){stop(s,err.message);}
}
async function stop(s,reason) {
  if(active!==s) return;
  active=null; clearInterval(s.retryTimer); clearTimeout(s.responseCheck); s.question=null; $('inputInfo').hidden=true; $('talk').hidden=true; clearInterval(s.frames); clearInterval(s.draw); clearTimeout(s.timeout); clearTimeout(s.finish);
  if(s.recorder?.state==='recording') s.recorder.stop();
  s.ws?.close(); s.media?.getTracks().forEach(t=>t.stop()); video.srcObject=null;
  if(s.ctx){haltPlayback(s); await s.ctx.close();}
  s.result.frames={captured:s.filter.seen,forwarded:s.filter.sent};
  if(s.recorded) {
    const videoData=await s.recorded;
    if(videoData) s.result.video=videoData;
    if(s.recordError) reason=s.recordError;
  }
  s.result.status=reason;
  window.lastResult=s.result;
  $('status').textContent=reason; log(reason);
  $('micMode').disabled=false; $('start').disabled=false; $('stop').disabled=true;
}
$('talk').onclick=()=>{
  const s=active;
  if (!s?.manual || !s.ready) return;
  s.talking=!s.talking;
  if (s.talking) s.manualStarted=false;
  else if (s.manualStarted) endTurn(s);
  else log('No microphone audio captured for this question');
  $('talk').textContent=s.talking?'Send question':'Begin question';
};
$('start').onclick=()=>start(); $('stop').onclick=()=>{if(active)stop(active,'Stopped');};
window.runBenchmark=options=>{window.lastResult=null;return start({...options,sim:true});};

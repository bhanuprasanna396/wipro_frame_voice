// Local protocol peer for browser tests. Never connects to a hosted service.
const {WebSocket, WebSocketServer}=require('ws');
const {listen}=require('../server');
const {Live}=require('../providers');
const fixture=new WebSocketServer({host:'127.0.0.1',port:0});
fixture.on('listening',()=>{
  class LocalSocket extends WebSocket {
    constructor(){super('ws://127.0.0.1:'+fixture.address().port);}
  }
  listen(0,(emit,fail,automatic)=>new Live(emit,fail,LocalSocket,automatic));
});
fixture.on('connection',socket=>{
  let automatic=false, quiet=0, turn=0;
  let frame=false, speech=false, active=false;
  const send=event=>socket.send(JSON.stringify(event));
  socket.on('message',raw=>{
    const e=JSON.parse(raw), input=e.realtimeInput;
    if (e.setup?.generationConfig.responseModalities.includes('AUDIO')) {
      automatic=!e.setup.realtimeInputConfig.automaticActivityDetection.disabled;
      send({setupComplete:{}});
    }
    if (automatic && (input?.activityStart || input?.activityEnd)) return send({error:{message:'Unexpected manual boundary'}});
    if (automatic && input?.audio) {
      const pcm=Buffer.from(input.audio.data,'base64');
      let peak=0;
      for(let i=0;i<pcm.length;i+=2) peak=Math.max(peak,Math.abs(pcm.readInt16LE(i)));
      if (peak>250) {speech=true;quiet=0;}
      else quiet++;
      if (frame && speech && quiet>=10) {
        speech=false;
        ++turn;
        if (process.env.TEST_MISSED_INPUT && turn===1) return;
        if (!process.env.TEST_MISSED_INPUT && turn===2) send({serverContent:{interrupted:true}}); // No turnComplete follows this interruption.
        else send({serverContent:{modelTurn:{parts:[{inlineData:{mimeType:'audio/pcm;rate=24000',data:Buffer.alloc(
          process.env.TEST_MISSED_INPUT && turn===2 ? 4*48000 : 960).toString('base64')}}]},
          outputTranscription:{text:'Received camera and microphone '+turn},turnComplete:turn!==1}});
      }
      return;
    }
    if (input?.video) frame=input.video.mimeType==='image/jpeg' && input.video.data.startsWith('/9j/');
    if (input?.activityStart) active=true;
    if (input?.audio && active) {
      const pcm=Buffer.from(input.audio.data,'base64');
      if(input.audio.mimeType==='audio/pcm;rate=24000' && pcm.length===960 && pcm.some(x=>x!==0)) speech=true;
    }
    if (input?.activityEnd) {
      if (!frame || !speech || !active) return send({error:{message:'Missing camera or speech input'}});
      active=false;speech=false;
      send({serverContent:{outputTranscription:{text:'Received camera and microphone'},
        modelTurn:{parts:[{inlineData:{mimeType:'audio/pcm;rate=24000',data:Buffer.alloc(960).toString('base64')}}]},turnComplete:true}});
    }
  });
});

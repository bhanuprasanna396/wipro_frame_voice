const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const {WebSocketServer} = require('ws');
const {Live} = require('./providers');
const root = path.join(__dirname,'public');
const mime = {'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.wav':'audio/wav'};
function defaultLive(emit,fail,automatic) {
  if (!process.env.GEMINI_API_KEY) throw Error('Set GEMINI_API_KEY on the server to start live mode.');
  return new Live(emit,fail,undefined,automatic);
}
function listen(port = Number(process.env.PORT || 8080), openLive = defaultLive) {
  const server = http.createServer((req,res) => {
    let name;
    try { name = new URL(req.url,'http://localhost').pathname; }
    catch { return res.writeHead(400).end(); }
    const file = path.resolve(root,'.'+(name === '/' ? '/index.html' : name));
    if (!file.startsWith(root+path.sep)) return res.writeHead(404).end();
    fs.readFile(file,(err,bytes) => {
      if (err) return res.writeHead(404).end();
      res.writeHead(200,{'Content-Type':mime[path.extname(file)] || 'application/octet-stream'}).end(bytes);
    });
  });
  const wss = new WebSocketServer({noServer:true,maxPayload:512*1024});
  server.on('upgrade',(req,socket,head) => {
    let sameOrigin = false;
    try { sameOrigin = new URL(req.headers.origin).host === req.headers.host; } catch {}
    if (req.url !== '/stream' || !sameOrigin) return socket.destroy();
    wss.handleUpgrade(req,socket,head,ws=>wss.emit('connection',ws));
  });
  wss.on('connection',ws=>{
    let provider, ready = false, speaking = false, turn = 0, lastPong = Date.now();
    let automatic = false;
    const preroll = [];
    const emit = event => {
      if (ws.readyState !== 1) return;
      if (ws.bufferedAmount > 2000000) return ws.close(1013,'Slow receiver');
      if (event.type === 'ready') {
        ready = true;
        if (automatic) event = {...event,microphone:'automatic',flushOnPause:true};
      }
      ws.send(JSON.stringify(event));
    };
    const fail = message => { emit({type:'error',message}); ws.close(); };
    const pulse = setInterval(()=>{
      if (Date.now()-lastPong > 45000) ws.terminate();
      else ws.ping();
    },20000);
    ws.on('pong',()=>{lastPong = Date.now();});
    ws.on('message',(data,binary)=>{
      try {
        if (binary) {
          if (!ready || data.length !== 960) throw Error('Invalid PCM packet');
          if (automatic || speaking) provider.audio(data);
          else { preroll.push(data); if (preroll.length > 6) preroll.shift(); }
          return;
        }
        const e = JSON.parse(data);
        if (!provider && e.type === 'start') {
          if (e.mode !== 'live') throw Error('Unknown mode');
          automatic = e.microphone === 'automatic';
          provider = openLive(emit,fail,automatic);
        } else if (!ready) throw Error('Session is not ready');
        else if (automatic && e.type === 'audio_stream_end') provider.finishAudioStream();
        else if (e.type === 'frame') {
          if (typeof e.jpeg !== 'string') throw Error('Invalid frame');
          provider.frame(e.jpeg);
        } else if (e.type === 'speech_started' && !automatic && !speaking) {
          if (turn && e.interrupt === turn) provider.cancel(turn,Math.max(0, Math.floor(Number(e.played) || 0)));
          provider.startActivity?.();
          for (const packet of preroll.splice(0)) provider.audio(packet);
          speaking = true;
          ++turn;
        } else if (e.type === 'speech_ended' && !automatic && speaking) {
          speaking = false;
          provider.reply(turn);
        } else throw Error('Unexpected session event');
      } catch (err) { fail(err.message); }
    });
    ws.on('error',()=>ws.terminate());
    ws.on('close',()=>{clearInterval(pulse); provider?.close();});
  });
  return server.listen(port,'127.0.0.1',()=>console.log('Listening at http://127.0.0.1:'+server.address().port));
}
if (require.main === module) listen();
module.exports = {listen};

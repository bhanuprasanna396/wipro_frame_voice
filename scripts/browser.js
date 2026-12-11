// Run the actual browser client with scheduled, endpoint-marked speech fixtures.
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function withBrowser(action,{serverScript='server.js',flags=[],env=process.env,serverUrl=null}={}) {
  const profile=await fs.mkdtemp(path.join(os.tmpdir(),'framevoice-chrome-'));
  const server=serverUrl ? null : spawn(process.execPath,[serverScript],{env:{...env,PORT:'0'},stdio:['ignore','pipe','inherit']});
  let chrome;
  try {
    let url=serverUrl;
    if (server) {
      const [line]=await Promise.race([once(server.stdout,'data'),once(server,'exit').then(()=>{throw Error('Server failed to start');})]);
      url=String(line).trim().split(' ').at(-1);
    }
    chrome=spawn(process.env.CHROME_BIN || 'google-chrome',['--headless=new','--disable-gpu','--disable-background-networking','--disable-dev-shm-usage','--autoplay-policy=no-user-gesture-required','--remote-debugging-pipe','--user-data-dir='+profile,...flags,'about:blank'],{stdio:['ignore','ignore','inherit','pipe','pipe']});
    const pending=new Map(); let seq=0,carry='';
    chrome.stdio[4].setEncoding('utf8');
    chrome.stdio[4].on('data',chunk=>{
      const parts=(carry+chunk).split('\0'); carry=parts.pop();
      for(const part of parts){const e=JSON.parse(part), resolve=pending.get(e.id); if(resolve){pending.delete(e.id);resolve(e);}}
    });
    let closed;
    const fail = reason => {
      closed = reason.message || 'Chrome exited';
      for (const resolve of pending.values()) resolve({error:{message:closed}});
      pending.clear();
    };
    chrome.on('error',fail);
    chrome.on('exit',()=>fail(Error('Chrome exited')));
    chrome.stdio[3].on('error',fail);
    const call=async(method,params={},sessionId)=>{
      if (closed) throw Error(closed);
      const id=++seq;
      const p=new Promise(resolve=>pending.set(id,resolve));
      chrome.stdio[3].write(JSON.stringify({id,method,params,sessionId})+'\0');
      const timeout=setTimeout(()=>pending.get(id)?.({error:{message:'Chrome timed out on '+method}}),20000);
      try {
        const r=await p; if(r.error)throw Error(r.error.message); return r.result;
      } finally { clearTimeout(timeout); pending.delete(id); }
    };
    const {targetId}=await call('Target.createTarget',{url:'about:blank'});
    const {sessionId}=await call('Target.attachToTarget',{targetId,flatten:true});
    await call('Page.navigate',{url},sessionId);
    const evaluate=async expression=>{
      const r=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true},sessionId);
      if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    };
    for(let i=0;i<100 && !await evaluate("typeof runBenchmark === 'function'");i++) await sleep(100);
    return await action(evaluate, (method,params)=>call(method,params,sessionId));
  } finally {
    if(chrome?.pid && chrome.exitCode===null && !chrome.signalCode){const exited=once(chrome,'exit');chrome.kill();await exited;}
    server?.kill(); await fs.rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:100});
  }
}
module.exports={withBrowser};

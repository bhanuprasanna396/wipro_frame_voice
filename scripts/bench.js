const fs=require('node:fs/promises');
const path=require('node:path');
const {withBrowser}=require('./browser');
const {parseArgs}=require('node:util');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const {values}=parseArgs({options:{runs:{type:'string',default:'5'},server:{type:'string'},video:{type:'boolean'},out:{type:'string',default:'results'}}});
const count=Number(values.runs);
if(!Number.isInteger(count)||count<1) throw Error('Use --runs N');
if(!values.server && !process.env.GEMINI_API_KEY) throw Error('Live benchmark needs GEMINI_API_KEY');
async function run(){
  await withBrowser(async evaluate=>{
    await fs.mkdir(values.out,{recursive:true});
    const runs=[];
    for(let i=0;i<count;i++){
      await evaluate('runBenchmark('+JSON.stringify({record:i===0 && values.video})+')');
      let done;
      for(let j=0;j<500 && !done;j++){await sleep(100);done=await evaluate('Boolean(window.lastResult)');}
      if(!done) throw Error('Live benchmark timed out');
      const r=await evaluate('window.lastResult');
      if(r.video){await fs.writeFile(path.join(values.out,'live-demo.webm'),Buffer.from(r.video,'base64'));delete r.video;}
      runs.push(r);console.log('Run',i+1,r.status,r.ttfabMs.map(Math.round));
    }
    const report=require('./score').score('live',count,runs);
    await fs.writeFile(path.join(values.out,'live.json'),JSON.stringify(report,null,2)+'\n');
    if (!report.passed) { console.error('Acceptance criteria missed. See the saved measurements.'); process.exitCode=1; }
  },{serverUrl:values.server});
}
run().catch(e=>{console.error(e.message);process.exitCode=1;});

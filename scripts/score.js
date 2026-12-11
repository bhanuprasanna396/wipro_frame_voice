function summarize(samples, limit, strict = false) {
  if (!samples.length) return {samples:0,withinTarget:0};
  const sorted = [...samples].sort((x,y)=>x-y);
  const n = sorted.length;
  return {
    samples:n,
    median:(sorted[Math.floor((n-1)/2)] + sorted[Math.floor(n/2)])/2,
    p95:sorted[Math.ceil(.95*n)-1],
    withinTarget:samples.filter(x=>Number.isFinite(x) && x>=0 && (strict ? x<limit : x<=limit)).length
  };
}
function score(mode, count, runs) {
  const aggregate = key => runs.flatMap(r=>r[key]);
  const correct = runs.flatMap(r=>[
    /\bred\b/i.test(r.text[1]) && !/\bblue\b/i.test(r.text[1]),
    /\bred\b.*\bblue\b/is.test(r.text[2]) || /\bblue\b.*\b(?:was|previously|used to be)\s+red\b/is.test(r.text[2])
  ]).filter(Boolean).length;
  const ttfabMs=summarize(aggregate('ttfabMs'),500,true);
  const stopMs=summarize(aggregate('stopMs'),150);
  const cancelMs=summarize(aggregate('cancelMs'),150);
  const passed = runs.length===count && correct===2*count && runs.every(r=>
    r.status==='Benchmark complete' && r.ttfabMs.length===2 && r.stopMs.length===1 &&
    r.cancelMs.length===1 && r.playbackScheduledMs.length===2 && r.frames.forwarded>=2 &&
    r.frames.forwarded<r.frames.captured) && ttfabMs.withinTarget===2*count &&
    stopMs.withinTarget===count && cancelMs.withinTarget===count;
  return {mode,requestedRuns:count,runs,ttfabMs,stopMs,cancelMs,expectedTurns:2*count,
    expectedInterruptions:count,fixtureKeywordChecks:{passed:correct,total:2*count},passed};
}
module.exports={score};

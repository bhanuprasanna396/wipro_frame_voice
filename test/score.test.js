const test=require('node:test');
const assert=require('node:assert/strict');
const {score}=require('../scripts/score');
test('acceptance requires complete samples, grounded fixture answers, and measured target hits',()=>{
  const ok={status:'Benchmark complete',ttfabMs:[499,499],stopMs:[150],cancelMs:[150],
    playbackScheduledMs:[501,501],frames:{forwarded:2,captured:20},text:{1:'red',2:'red to blue'}};
  assert.equal(score('live',1,[ok]).passed,true);
  for(const change of [{stopMs:[]},{cancelMs:[]},{cancelMs:[151]},{ttfabMs:[500,10]},
    {ttfabMs:[-1,200]},{text:{1:'red',2:'blue to red'}},{frames:{forwarded:0,captured:6}}])
    assert.equal(score('live',1,[{...ok,...change}]).passed,false);
  assert.equal(score('live',2,[ok]).passed,false);
});

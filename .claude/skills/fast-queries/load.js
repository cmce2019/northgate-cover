// Requests of a load test, straight to the API: Nginx would limit one address to 50 per second.
function uuidv4(){return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,c=>{const r=Math.random()*16|0;return (c==='x'?r:(r&3)|8).toString(16)})}
import http from 'k6/http'; import exec from 'k6/execution'; import {Trend,Counter} from 'k6/metrics';
const M=__ENV.M, B='http://api:8080/api/v1', N=+(__ENV.VUS||50), D=__ENV.D||'15s';
const T={}; for(const n of ['list','search','open','quotes','quote','issue','endorse']) T[n]=new Trend('t_'+n,true);
const C={}; for(const n of ['list','search','open','quotes','quote','issue','endorse']) for(const s of [0,200,201,401,409,412,429,503,500,'other']) C[n+s]=new Counter('c_'+n+'_'+s);
const sc={reads:{reads:N},saves:{saves:N},fight:{fight:N,opens:10},mixed:{reads:Math.round(N*.8),saves:Math.round(N*.2)}}[M];
export const options={dns:{ttl:'0',select:'random',policy:'any'},summaryTrendStats:['count','med','p(95)','p(99)','max'],discardResponseBodies:false,
 scenarios:Object.fromEntries(Object.entries(sc).map(([k,v])=>[k,{executor:'constant-vus',vus:v,duration:D,exec:k,gracefulStop:'15s'}]))};
function rec(n,r){T[n].add(r.timings.duration);const s=[0,200,201,401,409,412,429,503,500].includes(r.status)?r.status:'other';C[n+s].add(1);return r}
const A={Authorization:'Bearer '+__ENV.TOKEN};
const get=(n,p)=>rec(n,http.get(B+p,{headers:A})); const J={'Content-Type':'application/json',...A};
const post=(n,p,b,h)=>rec(n,http.post(B+p,JSON.stringify(b),{headers:Object.assign({},J,h)}));
export function setup(){const ids=[];for(const p of [0,50,400]){const r=http.get(`${B}/policies?size=50&page=${p}`,{headers:A});if(r.status!==200)throw new Error('setup got '+r.status);r.json('items').forEach(i=>ids.push(i.id))}return {ids,hot:ids[0],day:new Date(Date.now()+86400000*3).toISOString().slice(0,10)}}
const pick=a=>a[Math.floor(Math.random()*a.length)];
export function reads(d){const x=Math.random();if(x<.3)get('list','/policies');else if(x<.5)get('search','/policies?q='+encodeURIComponent(pick(['harbour','juniper','NC-0455','copper yard','summit 77'])));else if(x<.85)get('open','/policies/'+pick(d.ids));else get('quotes','/quotes')}
export function opens(d){get('open','/policies/'+(Math.random()<.5?d.hot:pick(d.ids)))}
export function saves(d){const r=post('quote','/quotes',{businessName:'Load '+__VU+' '+__ITER,businessType:'RETAIL_SHOP',insuredValue:'300000.00',startDate:d.day});if(r.status!==201)return;
 const k=uuidv4(),b={quoteId:r.json('id')};const a=post('issue','/policies',b,{'Idempotency-Key':k});if(Math.random()<.2||a.status!==201)post('issue','/policies',b,{'Idempotency-Key':k})}
export function fight(d){const r=get('open','/policies/'+d.hot);if(r.status!==200)return;post('endorse',`/policies/${d.hot}/endorsements`,{insuredValue:(10000+Math.floor(Math.random()*1900000))+'.00',effectiveDate:d.day,reason:'load'},{'Idempotency-Key':uuidv4(),'If-Match':r.headers['Etag']})}
export function handleSummary(s){let o=`== ${M} ${N} users, ${D}: ${(s.metrics.http_reqs.values.rate).toFixed(0)} req/s\n`;for(const n of Object.keys(T)){const m=s.metrics['t_'+n];if(!m||!m.values.count)continue;const v=m.values;o+=`${n.padEnd(8)} n=${v.count} med=${v.med.toFixed(0)} p95=${v['p(95)'].toFixed(0)} p99=${v['p(99)'].toFixed(0)} max=${v.max.toFixed(0)} ms  `+[0,200,201,401,409,412,429,503,500,'other'].filter(c=>s.metrics[`c_${n}_${c}`]&&s.metrics[`c_${n}_${c}`].values.count).map(c=>c+':'+s.metrics[`c_${n}_${c}`].values.count).join(' ')+'\n'}return {stdout:o}}

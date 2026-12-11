const http=require('http'),fs=require('fs'),path=require('path');
try{process.loadEnvFile(path.join(__dirname,'.env'))}catch{}
const DB=path.join(__dirname,'db.json');
let db={bank:{},notes:{},asked:[]};
try{db=JSON.parse(fs.readFileSync(DB))}catch{}
const save=()=>fs.writeFileSync(DB,JSON.stringify(db));

let cur=0;const rest={};
async function gemini(prompt,json){
  const keys=(process.env.GEMINI_API_KEYS||process.env.GEMINI_API_KEY||'').split(',').map(k=>k.trim()).filter(k=>k&&!k.startsWith('paste'));
  if(!keys.length)throw Error('Add your Gemini key in the .env file, then restart.');
  for(let n=0;n<keys.length;n++){
    const i=(cur+n)%keys.length;if(rest[i]>Date.now())continue;
    const r=await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${process.env.GEMINI_MODEL||'gemini-flash-latest'}:generateContent`,{method:'POST',headers:{'Content-Type':'application/json','x-goog-api-key':keys[i]},body:JSON.stringify({contents:[{parts:[{text:prompt}]}],generationConfig:json?{responseMimeType:'application/json'}:{}})});
    const d=await r.json(),msg=d.error?.message||'';
    const bad=[401,403].includes(r.status)||/API key/i.test(msg);
    if(r.status===429||bad){rest[i]=Date.now()+(bad?36e5:6e4);console.log(`Key ${i+1} unavailable (${r.status}), trying the next one`);continue}
    if(!r.ok)throw Error(msg||'Gemini request failed');
    cur=i;
    const t=d.candidates?.[0]?.content?.parts?.map(p=>p.text||'').join('');
    if(!t)throw Error('Gemini gave no answer. Try again.');
    return t;
  }
  throw Error('All keys have reached their limit or are not working. Try again later.');
}
const content=()=>JSON.parse(fs.readFileSync(path.join(__dirname,'public','content.json')));

http.createServer(async(req,res)=>{
  const send=(c,v,type='application/json')=>{res.writeHead(c,{'Content-Type':type+'; charset=utf-8'});res.end(type==='application/json'?JSON.stringify(v):v)};
  try{
    if(req.method==='GET'){
      if(req.url==='/api/bank'){const c=content(),bank={...db.bank};for(const k in c)bank[k]=c[k].qs.concat(bank[k]||[]);return send(200,{bank,asked:db.asked})}
      if(req.url==='/banner.webp'){const b=path.join(__dirname,'public','banner.webp');return fs.existsSync(b)?send(200,fs.readFileSync(b),'image/webp'):send(404,{})}
      const f=req.url==='/syllabus.json'?'syllabus.json':'index.html';
      return send(200,fs.readFileSync(path.join(__dirname,'public',f)),f.endsWith('json')?'application/json; charset=utf-8':'text/html');
    }
    let body='';for await(const c of req){body+=c;if(body.length>5000)return send(413,{error:'Question is too long.'})}
    const {chapter,question}=JSON.parse(body),id='Social Science / '+chapter;
    if(req.url==='/api/ask'){
      const a=await gemini(`You are AP AI, a Class 9 study helper. Answer the question directly and correctly, in the student's language, in short clear points. If unsure, say so. Student is viewing: ${id}.\nQuestion: ${question}`);
      db.asked.push({q:question,a,id});save();return send(200,{a});
    }
    if(req.url==='/api/notes')return send(200,{n:content()[id]?.notes||null});
    if(req.url==='/api/questions'){
      const all=(content()[id]?.qs||[]).concat(db.bank[id]||[]);
      const pool=all;
      if(!pool.length)throw Error('Questions for this chapter are not added yet.');
      return send(200,{qs:pool.sort(()=>Math.random()-.5).slice(0,15)});
    }
    send(404,{error:'Not found'});
  }catch(e){send(500,{error:e.message})}
}).listen(process.env.PORT||3000,()=>console.log('Study Hub: http://localhost:'+(process.env.PORT||3000)));

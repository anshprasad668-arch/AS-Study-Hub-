const http=require('http'),fs=require('fs'),path=require('path');
try{process.loadEnvFile(path.join(__dirname,'.env'))}catch{}
const DATA_DIR=path.join(__dirname,'data');
fs.mkdirSync(DATA_DIR,{recursive:true});
const DB=path.join(DATA_DIR,'db.json');
const FRONTEND=path.join(__dirname,'..','frontend');
const DB_EXAMPLE=path.join(DATA_DIR,'db.example.json');
if(!fs.existsSync(DB)) fs.copyFileSync(DB_EXAMPLE,DB);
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
const lang=s=>s==='Hindi'?'Write in simple Hindi.':'Write in simple English.';

async function makeQs(id,subject,chapter,topic){
  const old=db.bank[id]||[];
  const out=JSON.parse(await gemini(`CBSE Class 9 ${subject}, NCERT 2026-27, chapter "${chapter}". ${lang(subject)} Write 15 accurate multiple-choice questions${topic?` similar in theme to this student question: "${topic}"`:''}. Do not repeat: ${old.slice(-45).map(x=>x.q).join(' | ')}. Return a JSON array of {"q":string,"options":[4 strings],"answer":index 0-3,"why":short explanation}.`,true));
  const good=out.filter(x=>x.q&&x.options?.length===4&&Number.isInteger(x.answer)&&x.answer>=0&&x.answer<4);
  db.bank[id]=old.concat(good);save();return good;
}

http.createServer(async(req,res)=>{
  // Send file buffers as their original bytes. JSON.stringify(Buffer) turns
  // them into { type: 'Buffer', data: [...] }, which made the frontend show
  // 'type' and 'data' as fake subjects instead of the syllabus.
  const send=(c,v,type='application/json')=>{
    res.writeHead(c,{
      'Content-Type': type + (type.startsWith('text/') || type==='application/json' ? '; charset=utf-8' : ''),
      'Cache-Control': 'no-store'
    });
    if (Buffer.isBuffer(v) || typeof v === 'string') res.end(v);
    else res.end(JSON.stringify(v));
  };
  try{
    if(req.method==='GET'){
      if(req.url==='/api/bank')return send(200,db);
      if(req.url==='/banner.webp'){const b=path.join(FRONTEND,'banner.webp');return fs.existsSync(b)?send(200,fs.readFileSync(b),'image/webp'):send(404,{})}
      const f=req.url==='/syllabus.json'?'syllabus.json':'index.html';
      return send(200,fs.readFileSync(path.join(FRONTEND,f)),f.endsWith('json')?'application/json':'text/html');
    }
    let body='';for await(const c of req){body+=c;if(body.length>5000)return send(413,{error:'Question is too long.'})}
    const {subject,chapter,question,fresh,topic}=JSON.parse(body),id=subject+' / '+chapter;
    if(req.url==='/api/ask'){
      const a=await gemini(`You are AP AI, a Class 9 study helper. Answer the question directly and correctly, in the student's language, in short clear points. If unsure, say so. Student is viewing: ${id}.\nQuestion: ${question}`);
      db.asked.push({q:question,a,id});save();return send(200,{a});
    }
    if(req.url==='/api/notes'){
      db.notes[id]||=await gemini(`CBSE Class 9 ${subject} NCERT 2026-27 chapter "${chapter}". ${lang(subject)} Plain text, no markdown symbols. Give: overview, short notes, important definitions (word meanings and author intro for languages), 5 important questions with answers.`);
      save();return send(200,{text:db.notes[id]});
    }
    if(req.url==='/api/questions'){
      const qs=fresh||!(db.bank[id]?.length>=15)?await makeQs(id,subject,chapter,topic):[...db.bank[id]].sort(()=>Math.random()-.5).slice(0,15);
      return send(200,{qs});
    }
    send(404,{error:'Not found'});
  }catch(e){send(500,{error:e.message})}
}).listen(process.env.PORT||3000,()=>console.log('AP Study Hub: http://localhost:'+(process.env.PORT||3000)));

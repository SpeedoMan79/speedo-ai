/* 5. State (saved on this device only) */
const KEY='speedo-v2'; // only preferences stay on the device; chats live on the server
const MODELS=['Speedo Fast','Speedo Pro','Speedo Max'];
const fresh=()=>({chats:[],current:null,mode:'chat',theme:'dark',model:MODELS[0],last:{chat:null,code:null}});
const $=id=>document.getElementById(id);
const icon=n=>`<svg class="i" aria-hidden="true"><use href="#i-${n}"/></svg>`;
const notice=t=>{$('notice').textContent=t};

/* Stored data is untrusted: keep only well-formed values */
function clean(d){
  if(!d||!Array.isArray(d.chats))throw new Error('Bad saved data');
  const seen=new Set();
  const chats=d.chats.filter(c=>{
    if(!c||!Number.isSafeInteger(c.id)||seen.has(c.id)||!Array.isArray(c.msgs))return false;
    seen.add(c.id);return true;
  }).map(c=>({id:c.id,mode:c.mode==='code'?'code':'chat',title:String(c.title||'Untitled chat'),
    msgs:c.msgs.filter(m=>Array.isArray(m)&&(m[0]==='user'||m[0]==='ai')&&typeof m[1]==='string').map(m=>typeof m[2]==='string'&&m[2]?[m[0],m[1],m[2]]:[m[0],m[1]])}));
  /* Drop pre-written replies saved by earlier versions; real exchanges stay */
  for(const c of chats){
    if(c.id>=1&&c.id<=4)c.msgs.splice(0,2);
    for(let i=c.msgs.length-1;i>=0;i--)if(c.msgs[i][0]==='ai'&&c.msgs[i][1].startsWith('Demo reply:'))c.msgs.splice(Math.max(i-1,0),i?2:1);
  }
  for(let i=chats.length-1;i>=0;i--)if(!chats[i].msgs.length)chats.splice(i,1);
  const mode=d.mode==='code'?'code':'chat';
  const pick=(id,m)=>chats.some(c=>c.id===id&&c.mode===m)?id:null;
  const first=m=>(chats.find(c=>c.mode===m)||{}).id||null;
  const last={};
  for(const m of ['chat','code'])last[m]=d.last&&d.last[m]!==undefined?pick(d.last[m],m):first(m);
  last[mode]=pick(d.current,mode);
  return {chats,mode,current:last[mode],last,theme:d.theme==='light'?'light':'dark',model:MODELS.includes(d.model)?d.model:MODELS[0]};
}
function load(){
  let raw=null;
  try{raw=localStorage.getItem(KEY)}catch(e){notice('Storage is blocked, so chats won’t be saved.');return fresh()}
  if(raw===null)return fresh();
  try{return clean(JSON.parse(raw))}
  catch(e){
    try{localStorage.setItem(KEY+'-backup',raw);notice('Saved chats were damaged. A backup was kept and you can start a new chat.')}
    catch(err){notice('Saved chats were damaged and couldn’t be backed up.')}
    return fresh();
  }
}
let S=load();
let saveFailed=false;
function save(){
  try{localStorage.setItem(KEY,JSON.stringify({...S,chats:[],current:null,last:{chat:null,code:null}}));if(saveFailed){saveFailed=false;notice('')}}
  catch(e){saveFailed=true;notice('Couldn’t save. Storage may be full or blocked.')}
}
const chat=()=>S.chats.find(c=>c.id===S.current);
const drafts={};

/* Server copy of chats. Requests run one after another, so an older save never lands last */
let queue=Promise.resolve();
function server(method,path,body){
  const job=queue.then(async()=>{
    const res=await fetch('/api'+path,{method,body,headers:{'Content-Type':'application/json','X-CSRF-Token':window.auth.csrf}});
    if(res.status===401)window.auth.expired();
    if(!res.ok)throw new Error('Server error');
    return res.json();
  });
  queue=job.catch(()=>{});
  return job;
}
const push=c=>server('PUT','/chats/'+c.id,JSON.stringify({mode:c.mode,title:c.title,msgs:c.msgs}))
  .catch(()=>notice('This chat could not be saved to your account.'));
const TIERS=['fast','pro','max'];
const PLANS={free:1,pro:2,max:3}; // how many models each plan opens
window.applyUser=({name,email,plan,used=0,limit})=>{
  Object.assign(window.auth,{name,plan:plan||'free'});
  const max=limit||{free:100,pro:200,max:500}[plan]||100;
  $('limit').textContent=`${(plan||'free').toUpperCase()} · aaj ${used} / ${max} messages`;$('meter').max=max;$('meter').value=used;
  const open=PLANS[plan]||1;
  [...$('model').options].forEach((o,i)=>{o.value=MODELS[i];o.disabled=i>=open;o.textContent=MODELS[i]+(i>=open?' (upgrade)':'')});
  if(MODELS.indexOf(S.model)>=open)S.model=MODELS[open-1];
  $('who').textContent=name||email;$('mail').textContent=email||'';$('avatar').textContent=(name||email||'?')[0].toUpperCase();
  $('model').value=S.model;
};
window.loadChats=async()=>{
  const {chats}=await server('GET','/chats');
  stop();run=null;
  for(const k in drafts)delete drafts[k];
  S=clean({chats,mode:S.mode,theme:S.theme,model:S.model,current:null,last:{chat:null,code:null}});
  render();
};
const draftKey=()=>S.current||'new-'+S.mode;

/* 6. Rendering */
const esc=t=>String(t).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function highlight(code,lang){
  const comment=/^(python|py|bash|sh|ruby|yaml)$/i.test(lang)?'#.*':'\\/\\/.*|\\/\\*[\\s\\S]*?\\*\\/';
  const re=new RegExp(`(${comment})|("(?:\\\\.|[^"\\\\\\n])*"|'(?:\\\\.|[^'\\\\\\n])*')|\\b(const|let|var|function|return|for|of|in|if|else|while|def|class|import|from|new|True|False|true|false|async|await)\\b|\\b(\\d+(?:\\.\\d+)?)\\b`,'g');
  let out='',last=0;
  for(const m of code.matchAll(re)){
    const cls=m[1]?'c':m[2]?'s':m[3]?'k':'n';
    out+=esc(code.slice(last,m.index))+`<span class="${cls}">${esc(m[0])}</span>`;
    last=m.index+m[0].length;
  }
  return out+esc(code.slice(last));
}
function format(text){
  const fence=/```([^\n`]*)\n([\s\S]*?)(?:```|$)/g;
  let html='',last=0;
  for(const m of text.replace(/\r\n?/g,'\n').matchAll(fence)){
    const lang=m[1].trim().slice(0,30);
    html+=esc(m.input.slice(last,m.index).trim())+`<div class="code"><div><span>${esc(lang||'code')}</span><button type="button" data-copy>Copy</button></div><pre>${highlight(m[2].trimEnd(),lang)}</pre></div>`;
    last=m.index+m[0].length;
  }
  return html+esc(text.replace(/\r\n?/g,'\n').slice(last).trim());
}
const DOTS='<span class="typing" role="status" aria-label="Writing a reply"><b></b><b></b><b></b></span>';
let run=null; // the one reply being generated
function bubble(m,i,all){
  const [who,text,err]=m,live=run&&run.msg===m;
  let body=format(text);
  if(live){if(!text)body=DOTS}
  else if(err){
    body+=`<div class="err">${esc(err)}</div>`;
    if(i===all.length-1)body+=`<button type="button" class="retry" data-retry>${icon('retry')}Retry</button>`;
  }
  if(who==='ai'&&!live&&text)body+='<button type="button" class="act" data-copymsg>Copy</button><button type="button" class="act" data-say>🔊 Suno</button><button type="button" class="act" data-rate="1" aria-label="Achha jawab">👍</button><button type="button" class="act" data-rate="-1" aria-label="Kharab jawab">👎</button>';
  if(who==='ai'&&!live&&!run&&i===all.length-1)body+='<button type="button" class="act" data-regen>Regenerate</button><button type="button" class="act" data-edit>Edit prompt</button>';
  return `<div class="msg ${who}"${live?' id="live"':''}>${body}</div>`;
}
const IDEAS={chat:['आज का खाना क्या बनाऊँ?','Explain inflation in simple words','Plan a 2-day trip to Jaipur'],code:['Debug my JavaScript error','Python में loop समझाओ','Make a responsive navbar']};
const greet=()=>{const h=new Date().getHours(),n=(window.auth?.name||'').split(' ')[0];
  return `Good ${h<12?'morning':h<17?'afternoon':'evening'}${n?', '+esc(n):''}`};
const planText=()=>{const p=window.auth?.plan||'free';return p==='free'?'Free plan · <b>Upgrade</b>':`${p==='max'?'Max':'Pro'} plan`};
function render(){
  const c=chat();
  S.last[S.mode]=S.current;
  document.body.dataset.skin=S.theme;
  $('log').innerHTML=c?c.msgs.map(bubble).join('')
    :`<div class="empty"><div class="hero"><span class="logo">${icon('bolt')}</span><h2>${greet()}</h2><button class="plan" data-upgrade>${planText()}</button></div>${IDEAS.chat.map(x=>`<button data-idea>${x}</button>`).join('')}</div>`;
  $('history').innerHTML=S.chats.map(x=>`<button data-id="${x.id}" class="${x.id===S.current?'on':''}">${icon('chat')}<span>${esc(x.title)}</span></button>`).join('');
  $('theme').value=S.theme;$('model').value=S.model;
  $('input').value=drafts[draftKey()]||'';
  grow();
  $('log').scrollTop=c?$('log').scrollHeight:0;
  save();
}
const bottom=()=>{$('log').scrollTop=$('log').scrollHeight;const m=$('log').lastElementChild;if(m)m.classList.add('new')};

/* 7. Actions */
function newChat(){
  S.mode='chat';delete drafts['new-chat'];
  S.current=null;$('drawer').close();render();$('input').focus();
}
/* The server accepts {mode, messages:[{role, content}]} ending with the user */
function context(c,reply){
  const out=[],end=c.msgs.indexOf(reply);
  let asked=null;
  for(const [who,text,err] of c.msgs.slice(0,end)){
    if(who==='user')asked=text;
    else if(asked&&text.trim()&&!err){
      out.push({role:'user',content:asked},{role:'assistant',content:text});asked=null;
    }
  }
  const latest=c.msgs[end-1];
  out.push({role:'user',content:latest[1]});
  /* Stay within security.js limits and server.js's 256 KB body limit */
  const recent=out.slice(-19);
  let total=recent.reduce((n,m)=>n+m.content.length,0);
  while(recent.length>1&&total>60000)total-=recent.splice(0,2).reduce((n,m)=>n+m.content.length,0);
  return recent;
}

function paint(){
  if(!run||run.frame)return;
  run.frame=requestAnimationFrame(()=>{
    if(!run)return;
    run.frame=0;
    const el=$('live'),log=$('log');
    if(!el)return;
    const atEnd=log.scrollHeight-log.scrollTop-log.clientHeight<80;
    el.innerHTML=run.msg[1]?format(run.msg[1]):DOTS;
    if(atEnd)log.scrollTop=log.scrollHeight;
  });
}

async function generate(c,msg){
  const job=run={msg,ctrl:new AbortController(),frame:0,why:''};
  msg[1]='';msg[2]='The reply was interrupted.'; // stays if the page closes now
  notice('');render();bottom();
  push(c);
  const slow=setTimeout(()=>notice('Waiting for the server. It can take about a minute to wake up.'),8000);
  let idle;
  const watch=()=>{clearTimeout(idle);idle=setTimeout(()=>{job.why='timeout';job.ctrl.abort()},150000)};
  let failure='';
  try{
    watch();
    const res=await fetch('/api/chat',{method:'POST',signal:job.ctrl.signal,
      headers:{'Content-Type':'application/json','X-CSRF-Token':window.auth.csrf},
      body:JSON.stringify({mode:c.mode,model:TIERS[MODELS.indexOf(S.model)],messages:context(c,msg),files:window.filesFor?.(msg)})});
    clearTimeout(slow);notice('');
    if(!res.ok){
      const data=await res.json().catch(()=>null);
      if(res.status===401){window.auth.expired()}
      throw new Error(data?.error?.message||`The server returned error ${res.status}. Try again shortly.`);
    }
    if(!res.headers.get('content-type')?.includes('text/event-stream'))throw new Error('The server sent an unexpected reply.');
    const reader=res.body.getReader(),decoder=new TextDecoder();
    let buffer='',done=false;
    while(!done){
      const chunk=await reader.read();
      if(chunk.done)break;
      watch();
      buffer+=decoder.decode(chunk.value,{stream:true});
      const events=buffer.split('\n\n');
      buffer=events.pop(); // keep any half-received event
      for(const block of events){
        if(!block.startsWith('data: '))continue;
        const event=JSON.parse(block.slice(6));
        if(event.type==='delta'){msg[1]+=event.text;paint()}
        else if(event.type==='done')done=true;
        else if(event.type==='error')throw new Error(event.message);
      }
    }
    if(!done)throw new Error('The connection was lost before the reply finished.');
  }catch(e){
    if(job.why==='stop')failure='Stopped.';
    else if(job.why==='timeout')failure='The server took too long. Please try again.';
    else if(e instanceof TypeError)failure=navigator.onLine?'Couldn’t reach the server. Please try again.':'You’re offline. Reconnect and tap Retry.';
    else if(e instanceof SyntaxError)failure='The reply was damaged in transit. Please try again.';
    else failure=e.message||'The reply failed.';
  }
  clearTimeout(slow);clearTimeout(idle);
  if(failure)msg[2]=failure;else msg.length=2;
  if(run!==job)return;
  cancelAnimationFrame(job.frame);run=null;
  push(c);
  const log=$('log'),top=log.scrollTop,atEnd=log.scrollHeight-top-log.clientHeight<80;
  notice('');render();
  if(!atEnd)log.scrollTop=top;
}
const stop=()=>{if(run){run.why='stop';run.ctrl.abort()}};

/* Returns false, and says why, if a request can't be sent yet */
function ready(){
  if(location.protocol==='file:'){notice('Open the app from your server address, not as a saved file.');return false}
  if(!window.auth?.csrf){window.auth?.expired();return false}
  return true;
}
function send(text){
  let c=chat();
  const max=24000;
  if(text.length>max){notice(`Keep your message under ${max} characters.`);return false}
  if(!ready())return false;
  if(!c){c={id:Date.now(),mode:S.mode,title:Array.from(text.replace(/\s+/g,' ')).slice(0,40).join(''),msgs:[]};S.current=c.id}
  S.chats=[c,...S.chats.filter(x=>x!==c)];
  const reply=['ai',''];
  c.msgs.push(['user',text],reply);
  generate(c,reply);
  return true;
}
function retry(){
  const c=chat();
  if(run){notice('Wait for the current reply, or stop it.');return}
  if(c&&ready())generate(c,c.msgs[c.msgs.length-1]);
}
function grow(){
  const i=$('input'),b=$('send');
  i.style.height='auto';i.style.height=i.scrollHeight+'px';
  b.innerHTML=icon(run?'stop':'send');
  b.setAttribute('aria-label',run?'Stop generating':'Send');
  b.disabled=!run&&!i.value.trim();
}
$('send').addEventListener('click',e=>{if(run){e.preventDefault();stop()}});

$('input').addEventListener('input',()=>{drafts[draftKey()]=$('input').value;grow()});
/* Enter sends with a mouse or trackpad; on touch keyboards it adds a line */
$('input').addEventListener('keydown',e=>{
  if(e.key!=='Enter'||e.isComposing||run)return;
  if(e.ctrlKey||e.metaKey||(!e.shiftKey&&matchMedia('(pointer:fine)').matches)){e.preventDefault();$('form').requestSubmit()}
});
$('form').addEventListener('submit',e=>{e.preventDefault();const t=$('input').value.trim();if(!t||run)return;const key=draftKey();if(send(t)){delete drafts[key];delete drafts[draftKey()];$('input').value='';grow()}});
$('search').oninput=e=>{const q=e.target.value.toLowerCase();[...$('history').children].forEach(b=>b.hidden=!b.textContent.toLowerCase().includes(q))};
const Speech=window.SpeechRecognition||window.webkitSpeechRecognition;
if(Speech){$('mic').hidden=false;$('mic').onclick=()=>{
  const r=new Speech();r.lang='hi-IN';
  r.onresult=e=>{const i=$('input');i.value=drafts[draftKey()]=(i.value+' '+e.results[0][0].transcript).trim();grow()};
  r.onerror=()=>notice('Mic kaam nahi kiya. Permission check karein.');
  notice('Boliye…');r.onend=()=>{if($('notice').textContent==='Boliye…')notice('')};r.start();
}}
$('menu').onclick=()=>$('drawer').showModal();
$('gear').onclick=async()=>{$('settings').showModal();
  try{const res=await fetch('/api/auth/me');if(res.ok)window.applyUser((await res.json()).user)}catch(e){}};
$('new').onclick=$('new2').onclick=newChat;
$('theme').onchange=e=>{S.theme=e.target.value;render()};
$('model').onchange=e=>{S.model=e.target.value;save()};
$('reset').onclick=async e=>{ /* two taps to confirm */
  const b=e.target;
  if(!b.dataset.sure){b.dataset.sure=1;b.textContent='Tap again to delete your chats';return}
  delete b.dataset.sure;b.textContent='Delete all chats';
  for(const k in drafts)delete drafts[k];
  stop();run=null;
  try{await server('DELETE','/chats')}catch(x){notice('Couldn’t delete. Check your connection.');return}
  S={...fresh(),theme:S.theme};notice('');render();$('settings').close();
};
document.addEventListener('click',async e=>{
  const t=e.target.closest('button,dialog');if(!t)return;
  if(t.tagName==='DIALOG'){if(e.target===t){const r=t.getBoundingClientRect();if(e.clientX>r.right||e.clientX<r.left||e.clientY<r.top||e.clientY>r.bottom)t.close()}return}
  if('upgrade'in t.dataset&&(window.auth?.plan||'free')==='free')notice('Upgrade ke liye app admin se baat karein.');
  if('retry'in t.dataset)retry();
  if('close'in t.dataset)t.closest('dialog').close();
  if(t.dataset.id){const c=S.chats.find(x=>x.id==t.dataset.id);S.current=c.id;S.mode=c.mode;$('drawer').close();render()}
  if('idea'in t.dataset){$('input').value=drafts[draftKey()]=t.textContent;grow();$('input').focus()}
  if('copymsg'in t.dataset){
    const i=[...$('log').children].indexOf(t.closest('.msg'));
    try{await navigator.clipboard.writeText(chat().msgs[i][1]);t.textContent='Copied'}catch(err){t.textContent='Copy failed'}
    setTimeout(()=>t.textContent='Copy',1800);
  }
  if('copy'in t.dataset){
    const pre=t.closest('.code').querySelector('pre');
    try{await navigator.clipboard.writeText(pre.textContent);t.textContent='Copied'}
    catch(err){
      getSelection().selectAllChildren(pre);
      let ok=false;try{ok=document.execCommand('copy')}catch(x){}
      t.textContent=ok?'Copied':'Selected, long-press to copy';
    }
    setTimeout(()=>t.textContent='Copy',1800);
  }
});
/* A half-finished reset must not survive closing Settings */
$('settings').addEventListener('close',()=>{delete $('reset').dataset.sure;$('reset').textContent='Delete all chats'});
/* Keep the composer above the on-screen keyboard */
const vv=window.visualViewport;
if(vv)vv.addEventListener('resize',()=>{
  const log=$('log'),atEnd=log.scrollHeight-log.scrollTop-log.clientHeight<60;
  const open=vv.scale===1&&innerHeight-vv.height>120;
  document.querySelector('.app').style.height=open?vv.height+'px':'';
  if(open)scrollTo(0,0);
  if(atEnd&&chat())log.scrollTop=log.scrollHeight;
});
addEventListener('error',()=>notice('Something went wrong. Reload the page.'));
render();

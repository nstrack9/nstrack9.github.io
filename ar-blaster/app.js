'use strict';
const $=id=>document.getElementById(id);
const COLORS={
 red:{label:'แดง',hex:'#ff3348',text:'#fff',hue:355,tol:24},
 blue:{label:'น้ำเงิน',hex:'#2f8cff',text:'#fff',hue:217,tol:40},
 green:{label:'เขียว',hex:'#22c55e',text:'#04150a',hue:140,tol:44},
 yellow:{label:'เหลือง',hex:'#ffd21f',text:'#191006',hue:50,tol:22}
};
const WEAPONS={
 pistol:{label:'ปืนพก',desc:'สมดุล • แรง 50 • 17 นัด',dmg:50,aimDmg:75,mag:17,cooldown:240,reload:1400,auto:false,aimZoom:1.38,recoil:18,vibe:35,sound:1800},
 smg:{label:'ปืนกลเล็ก',desc:'ยิงรัว • แรง 25 • 32 นัด',dmg:25,aimDmg:35,mag:32,cooldown:110,reload:1800,auto:true,aimZoom:1.5,recoil:10,vibe:16,sound:2400},
 shotgun:{label:'ลูกซอง',desc:'แรงมาก • กระจาย • 6 นัด',dmg:125,aimDmg:150,mag:6,cooldown:850,reload:2400,auto:false,aimZoom:1.3,recoil:36,vibe:95,sound:900},
 sniper:{label:'สไนเปอร์',desc:'แรงสุด • ซูมไกล • 5 นัด',dmg:120,aimDmg:250,mag:5,cooldown:1200,reload:2200,auto:false,aimZoom:2.6,recoil:30,vibe:75,sound:650}
};
function myWeapon(){return WEAPONS[me.weapon]||WEAPONS.pistol;}
function updateGun(){if(window.GUNS?.[me.weapon])$('gun').src=window.GUNS[me.weapon];$('gun').alt=WEAPONS[me.weapon]?.label||'ปืน';}
const PEER_PREFIX='ar-blaster-v1-';
const MAX_PLAYERS=4, START_HP=500, MAG=17, GAME_MS=180000, PRACTICE_MS=90000;
let me={id:'p'+Math.random().toString(36).slice(2,10),name:'',color:localStorage.getItem('arColor')||'red',ready:false,hp:START_HP,score:0,kills:0,alive:true,host:false,calib:null,weapon:localStorage.getItem('arWeapon')||'pistol'};
if(!COLORS[me.color])me.color='red';
let room=null,isHost=false,practice=false,peer=null,hostConn=null,connections=new Map(),joinTimer=null;
let stream=null,aiming=false,ammo=17,reloading=false,lastShotAt=0,detectedTargetId=null,seenEventSeq=0;
let audioCtx=null,wakeLock=null,practiceBots=[],practiceTimer=null,rafId=null,hostTick=null,lastHostShot={};
let baseZoom=1,pinchDist=0;
let personModel=null,personModelState='idle',lastPersons=[],personBusy=false,lastCrop=null,lastBest=null,lastDetectedAt=0;

$('nameInput').value=localStorage.getItem('arName')||'';
const params=new URLSearchParams(location.search);
if(params.get('room')){$('joinCode').value=params.get('room').toUpperCase().slice(0,4);$('homeStatus').textContent='เพื่อนเชิญเข้าห้อง '+$('joinCode').value+' — ใส่ชื่อ เลือกสี แล้วกดเข้าห้อง';}

function renderColors(){
 $('colorPicker').innerHTML=Object.entries(COLORS).map(([key,c])=>`<button type="button" class="colorBtn ${me.color===key?'sel':''}" data-color="${key}" style="background:${c.hex};color:${c.text}">${c.label}<small>ใส่สีนี้จริง</small></button>`).join('');
 document.querySelectorAll('.colorBtn').forEach(b=>b.onclick=()=>{me.color=b.dataset.color;me.calib=null;localStorage.removeItem('arCalib');localStorage.setItem('arColor',me.color);renderColors();beep(520,.05,.03);});
}
try{me.calib=JSON.parse(localStorage.getItem('arCalib')||'null');}catch(e){}
renderColors();
if(!WEAPONS[me.weapon])me.weapon='pistol';
renderWeapons();updateGun();updateZoom();

function renderWeapons(){
 document.querySelectorAll('.weaponPicker').forEach(box=>{
  box.innerHTML=Object.entries(WEAPONS).map(([key,w])=>`<button type="button" class="weaponBtn ${me.weapon===key?'sel':''}" data-weapon="${key}"><img src="${window.GUNS?.[key]||''}" alt="${w.label}">${w.label}<small>${w.desc}</small></button>`).join('');
  box.querySelectorAll('.weaponBtn').forEach(b=>b.onclick=()=>{
   me.weapon=b.dataset.weapon;localStorage.setItem('arWeapon',me.weapon);ammo=myWeapon().mag;updateGun();renderWeapons();renderHud();beep(620,.05,.03);
   if(room&&room.phase==='lobby')sendHost({type:'profile',weapon:me.weapon});
  });
 });
}
function show(id){document.querySelectorAll('.screen').forEach(s=>s.classList.toggle('active',s.id===id));window.scrollTo(0,0);}
function cleanName(){let n=$('nameInput').value.trim().slice(0,16);if(!n)n='Guest'+Math.floor(1000+Math.random()*9000);me.name=n;$('nameInput').value=n;localStorage.setItem('arName',n);return n;}
function makeCode(){const chars='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';return Array.from({length:4},()=>chars[Math.floor(Math.random()*chars.length)]).join('');}
function playerById(id){return room?.players.find(p=>p.id===id);}
function myRoomPlayer(){return playerById(me.id);}
function inviteUrl(){return location.origin+location.pathname+'?room='+(room?.code||'');}
function esc(s){return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}

function freshPlayer(p){return{id:p.id,name:p.name,color:p.color,ready:!!p.ready,hp:START_HP,score:0,kills:0,alive:true,host:!!p.host,calib:p.calib||null,weapon:WEAPONS[p.weapon]?p.weapon:'pistol'};}
function newRoom(code){return{code,phase:'lobby',players:[freshPlayer({...me,host:true})],startAt:0,endsAt:0,winnerId:null,feed:[],eventSeq:0,lastEvent:null};}
function resetMatch(){room.players.forEach(p=>{p.hp=START_HP;p.score=0;p.kills=0;p.alive=true;});room.winnerId=null;room.feed=[];ammo=myWeapon().mag;reloading=false;detectedTargetId=null;}
function addFeed(text){room.feed.push(text);room.feed=room.feed.slice(-4);renderFeed();}
function emitEvent(ev){room.eventSeq++;room.lastEvent={seq:room.eventSeq,...ev};}

function broadcast(){if(!isHost||!room)return;const msg={type:'state',room};connections.forEach(c=>{if(c.open)c.send(msg);});}
function sendHost(msg){if(isHost)handleHostMessage(me.id,msg);else if(hostConn?.open)hostConn.send(msg);}

function applyState(next){
 const prevPhase=room?.phase;room=next;
 const mine=myRoomPlayer();if(mine){me.color=mine.color;me.name=mine.name;me.ready=mine.ready;me.calib=mine.calib||null;if(mine.weapon&&mine.weapon!==me.weapon){me.weapon=mine.weapon;updateGun();renderWeapons();}renderColors();}
 if(room.lastEvent&&room.lastEvent.seq>seenEventSeq){seenEventSeq=room.lastEvent.seq;handleEvent(room.lastEvent);}
 renderLobby();renderHud();renderFeed();
 if(room.phase==='lobby'){show('lobbyScreen');}
 else if(room.phase==='countdown'||room.phase==='playing'){
   show('gameScreen');startCamera(false);
   if(prevPhase!==room.phase&&room.phase==='countdown'){ammo=myWeapon().mag;reloading=false;baseZoom=1;updateZoom();}
 }else if(room.phase==='ended'){renderEnd();show('endScreen');}
}

function handleEvent(ev){
 if(ev.targetId===me.id&&ev.kind==='hit'){damageFx();}
 if(ev.shooterId===me.id&&ev.kind==='hit'){hitFx(ev.killed);}
 if(ev.kind==='hit')beep(ev.targetId===me.id?150:880,.08,.05);
}

function renderLobby(){
 if(!room)return;
 $('roomCode').textContent=room.code;$('playerCount').textContent=`ผู้เล่น ${room.players.length}/${MAX_PLAYERS}`;
 $('playerList').innerHTML=room.players.map(p=>`<div class="player"><div class="dot" style="background:${COLORS[p.color].hex}"></div><div><div class="nm">${esc(p.name)} ${p.id===me.id?'(คุณ)':''}</div><div class="meta">สี${COLORS[p.color].label}${p.host?' • หัวห้อง':''}${p.calib?' • เทียบสีแล้ว ✓':''} • ${WEAPONS[p.weapon]?.label||'ปืนพก'}</div></div><span class="pill ${p.ready?'ready':''}">${p.ready?'พร้อม ✓':'รออยู่'}</span></div>`).join('');
 const mine=myRoomPlayer();
 $('readyBtn').textContent=mine?.ready?'ยกเลิกพร้อม':'พร้อมเล่น';
 $('readyBtn').className='btn '+(mine?.ready?'ghost':'green');
 $('calibBtn').textContent=mine?.calib?'🎯 เทียบสีของฉันแล้ว ✓ (กดเทียบใหม่ได้)':'🎯 เทียบสีของฉัน (หันกล้องไปที่เสื้อ/ผ้าสีของตัวเองให้เต็มกลางจอ แล้วกด)';
 $('startBtn').style.display=isHost?'block':'none';
 if(isHost){
  const allReady=room.players.every(p=>p.ready);
  $('startBtn').disabled=!(room.players.length>=2&&allReady);
  $('startBtn').textContent=room.players.length<2?'รอเพื่อนอย่างน้อย 1 คน':(!allReady?'รอทุกคนกดพร้อม':'เริ่มเกม');
  $('lobbyStatus').textContent=room.players.length<2?'ส่งลิงก์เชิญให้เพื่อนเปิดในมือถืออีกเครื่อง':(allReady?'ครบแล้ว กดเริ่มเกมได้เลย':'ให้ทุกคนใส่สีประจำตัวและกดพร้อม');
 }else $('lobbyStatus').textContent='รอหัวห้องเริ่มเกม — เปิดกล้องทดสอบไว้ก่อนได้';
}

function renderHud(){
 if(!room)return;const mine=myRoomPlayer();if(!mine)return;
 $('score').textContent=mine.score;$('hpText').textContent='HP '+Math.max(0,mine.hp);
 $('hpBar').style.height=Math.max(0,Math.min(100,mine.hp/START_HP*100))+'%';
 $('hpBar').style.background=mine.hp<=125?'linear-gradient(0deg,#dc2626,#f97316)':'linear-gradient(0deg,#16a34a,#7CFC00)';
 $('ammo').textContent=ammo;$('ammoMax').textContent=myWeapon().mag;$('modeBox').textContent=(practice?'ซ้อมยิงเป้า':'FREE FOR ALL • '+room.code)+' • '+myWeapon().label;
 $('deadOverlay').style.display=(!mine.alive&&room.phase==='playing')?'flex':'none';
}
function renderFeed(){$('feed').innerHTML=(room?.feed||[]).map(esc).join('<br>');}

function renderEnd(){
 const sorted=[...(room?.players||[])].sort((a,b)=>(b.alive-a.alive)||(b.score-a.score)||(b.hp-a.hp));
 const winner=playerById(room.winnerId)||sorted[0];
 $('winnerText').textContent=winner?'🏆 '+winner.name:'';
 $('endSub').textContent=winner?(winner.id===me.id?'คุณชนะรอบนี้ครับเฮีย!':'ผู้ชนะคือ '+winner.name):'';
 $('ranking').innerHTML=sorted.map((p,i)=>`<div class="rank"><div class="pos">${i+1}</div><div class="dot" style="background:${COLORS[p.color].hex}"></div><div><b>${esc(p.name)} ${p.id===me.id?'(คุณ)':''}</b><div class="muted">สี${COLORS[p.color].label} • เก็บได้ ${p.kills} คน • HP ${Math.max(0,p.hp)}</div></div><span class="pill">${p.score} คะแนน</span></div>`).join('');
 $('rematchBtn').style.display=(isHost||practice)?'block':'none';
 $('backLobbyBtn').textContent=practice?'กลับหน้าแรก':'กลับห้องรอ';
 $('endStatus').textContent=(!isHost&&!practice)?'รอหัวห้องกดเล่นอีกครั้ง หรือกลับห้องรอ':'';renderHud();
}

/* ---------- Host / network ---------- */
function createRoom(attempt=0){
 cleanName();practice=false;isHost=true;me.host=true;me.ready=false;
 if(typeof Peer==='undefined'){$('homeStatus').textContent='โหลดระบบเชื่อมผู้เล่นไม่สำเร็จ เช็กอินเทอร์เน็ตแล้วลองใหม่ หรือซ้อมคนเดียวก่อน';return;}
 const code=makeCode();room=newRoom(code);seenEventSeq=0;
 $('homeStatus').textContent='กำลังสร้างห้อง…';$('createBtn').disabled=true;
 peer=new Peer(PEER_PREFIX+code.toLowerCase(),{debug:0});
 peer.on('open',()=>{$('createBtn').disabled=false;show('lobbyScreen');renderLobby();startHostTick();});
 peer.on('connection',conn=>{
   conn.on('data',msg=>handleHostMessage(conn.peer,msg,conn));
   conn.on('close',()=>removeGuest(conn.peer));
   conn.on('error',()=>removeGuest(conn.peer));
 });
 peer.on('error',err=>{
   $('createBtn').disabled=false;
   if(err.type==='unavailable-id'&&attempt<5){try{peer.destroy();}catch(e){}createRoom(attempt+1);return;}
   $('homeStatus').textContent='สร้างห้องไม่สำเร็จ: '+err.type+' ลองกดสร้างอีกครั้ง';
 });
}
function joinRoom(){
 cleanName();practice=false;isHost=false;me.host=false;me.ready=false;seenEventSeq=0;
 const code=$('joinCode').value.trim().toUpperCase();
 if(code.length!==4){$('homeStatus').textContent='ใส่รหัสห้อง 4 ตัวก่อนครับ';return;}
 if(typeof Peer==='undefined'){$('homeStatus').textContent='โหลดระบบเชื่อมผู้เล่นไม่สำเร็จ เช็กอินเทอร์เน็ตแล้วลองใหม่';return;}
 $('homeStatus').textContent='กำลังเข้าห้อง '+code+'…';$('joinBtn').disabled=true;
 peer=new Peer(undefined,{debug:0});
 peer.on('open',()=>{
  hostConn=peer.connect(PEER_PREFIX+code.toLowerCase(),{reliable:true});
  hostConn.on('open',()=>hostConn.send({type:'join',player:{id:me.id,name:me.name,color:me.color,calib:me.calib,weapon:me.weapon}}));
  hostConn.on('data',msg=>{
   if(msg.type==='state'){clearTimeout(joinTimer);$('joinBtn').disabled=false;applyState(msg.room);}
   if(msg.type==='rejected'){clearTimeout(joinTimer);$('joinBtn').disabled=false;$('homeStatus').textContent=msg.reason;cleanupNetwork();}
  });
  hostConn.on('close',()=>{if(room&&room.phase!=='ended'){$('lobbyStatus').textContent='หัวห้องออกจากเกมแล้ว';$('endStatus').textContent='หัวห้องออกจากเกมแล้ว';}});
  joinTimer=setTimeout(()=>{$('joinBtn').disabled=false;$('homeStatus').textContent='เข้าห้องไม่ได้ — เช็กรหัส และให้หัวห้องเปิดห้องค้างไว้ก่อน';cleanupNetwork();},12000);
 });
 peer.on('error',err=>{$('joinBtn').disabled=false;$('homeStatus').textContent=err.type==='peer-unavailable'?'ไม่พบห้องนี้ เช็กรหัสหรือให้หัวห้องสร้างห้องก่อน':'เชื่อมต่อไม่สำเร็จ: '+err.type;});
}
function handleHostMessage(senderId,msg,conn){
 if(!isHost||!room||!msg)return;
 if(msg.type==='join'){
  if(room.phase!=='lobby'){conn?.send({type:'rejected',reason:'เกมเริ่มไปแล้ว รอรอบถัดไปครับ'});setTimeout(()=>conn?.close(),300);return;}
  if(room.players.length>=MAX_PLAYERS){conn?.send({type:'rejected',reason:'ห้องเต็ม 4 คนแล้วครับ'});setTimeout(()=>conn?.close(),300);return;}
  let p=freshPlayer(msg.player);p.host=false;
  if(room.players.some(x=>x.color===p.color)){
   const free=Object.keys(COLORS).find(c=>!room.players.some(x=>x.color===c));if(free)p.color=free;
  }
  room.players.push(p);if(conn)connections.set(p.id,conn);
  conn?.send({type:'state',room});broadcast();renderLobby();return;
 }
 // Guest peer id differs from player id; find by connection object when available.
 const actor=conn?room.players.find(p=>connections.get(p.id)===conn):myRoomPlayer();
 if(!actor)return;
 if(msg.type==='ready'&&room.phase==='lobby'){actor.ready=!!msg.ready;}
 if(msg.type==='profile'&&msg.calib){actor.calib=msg.calib;}
 if(msg.type==='profile'&&WEAPONS[msg.weapon]){actor.weapon=msg.weapon;}
 if(msg.type==='shot'){applyShot(actor.id,msg.targetId,!!msg.aiming);return;}
 if(msg.type==='leave'){removeGuest(senderId);return;}
 broadcast();renderLobby();renderHud();
}
function removeGuest(peerId){
 if(!isHost||!room)return;
 let removedId=null;connections.forEach((c,pid)=>{if(c.peer===peerId)removedId=pid;});
 if(!removedId)return;connections.delete(removedId);
 const p=playerById(removedId);room.players=room.players.filter(x=>x.id!==removedId);
 if(p)addFeed(p.name+' ออกจากห้อง');
 if(room.phase==='playing')checkEnd();
 broadcast();renderLobby();renderHud();
}
function cleanupNetwork(){
 clearTimeout(joinTimer);connections.forEach(c=>{try{c.close();}catch(e){}});connections.clear();
 try{hostConn?.close();}catch(e){}hostConn=null;try{peer?.destroy();}catch(e){}peer=null;
 clearInterval(hostTick);hostTick=null;
}
function leaveToHome(){
 if(!practice&&!isHost)sendHost({type:'leave'});
 cleanupNetwork();stopCamera();practice=false;isHost=false;room=null;show('homeScreen');
 $('homeStatus').textContent='';$('createBtn').disabled=false;$('joinBtn').disabled=false;
}
function startHostTick(){
 clearInterval(hostTick);
 hostTick=setInterval(()=>{
  if(!isHost||!room)return;
  if(room.phase==='countdown'&&Date.now()>=room.startAt){room.phase='playing';addFeed('เริ่มเกม!');broadcast();applyState(room);}
  if(room.phase==='playing'&&Date.now()>=room.endsAt)finishByTime();
 },250);
}
function hostStart(){
 if(!isHost||room.players.length<2||!room.players.every(p=>p.ready))return;
 resetMatch();room.phase='countdown';room.startAt=Date.now()+3500;room.endsAt=room.startAt+GAME_MS;
 broadcast();applyState(room);requestWakeLock();
}

/* ---------- Shooting ---------- */
function applyShot(shooterId,targetId,aimingShot){
 if(!room||room.phase!=='playing')return;
 const shooter=playerById(shooterId),target=playerById(targetId);
 if(!shooter?.alive||!target?.alive||shooterId===targetId)return;
 const w=WEAPONS[shooter.weapon]||WEAPONS.pistol;
 const now=Date.now();if(now-(lastHostShot[shooterId]||0)<w.cooldown-30)return;lastHostShot[shooterId]=now;
 const dmg=aimingShot?w.aimDmg:w.dmg;target.hp=Math.max(0,target.hp-dmg);shooter.score+=Math.round(dmg/2);
 let killed=false;
 if(target.hp<=0){target.alive=false;shooter.kills++;shooter.score+=100;killed=true;addFeed(`💥 ${shooter.name} เก็บ ${target.name} ได้ +100`);}
 else addFeed(`${shooter.name} (${w.label}) ยิงโดน ${target.name} -${dmg} HP`);
 emitEvent({kind:'hit',shooterId,targetId,damage:dmg,killed});
 if(practice){seenEventSeq=room.eventSeq;handleEvent(room.lastEvent);renderHud();renderFeed();checkPracticeEnd();}
 else{broadcast();applyState(room);checkEnd();}
}
function checkEnd(){
 if(!isHost||practice||!room||room.phase!=='playing')return;
 const alive=room.players.filter(p=>p.alive);
 if(room.players.length>=2&&alive.length<=1){room.phase='ended';room.winnerId=alive[0]?.id||null;broadcast();applyState(room);}
}
function finishByTime(){
 if(!room||room.phase!=='playing')return;
 const sorted=[...room.players].sort((a,b)=>(b.alive-a.alive)||(b.score-a.score)||(b.hp-a.hp));
 room.phase='ended';room.winnerId=sorted[0]?.id||null;
 if(practice){renderEnd();show('endScreen');}else{broadcast();applyState(room);}
}
function fire(){
 initAudio();
 if(!room||room.phase!=='playing')return;
 const mine=myRoomPlayer();if(!mine?.alive)return;
 const w=myWeapon();const now=Date.now();if(now-lastShotAt<w.cooldown||reloading)return;
 if(ammo<=0){reload();return;}
 lastShotAt=now;ammo--;shotFx();renderHud();
 let targetId=practice?practiceTargetAtCrosshair():(detectedTargetId||((lastBest&&Date.now()-lastBest.at<(me.weapon==='shotgun'?900:700)&&lastBest.ratio>=(me.weapon==='shotgun'?.025:.04))?lastBest.id:null));
 if(!practice&&me.weapon==='sniper'&&!aiming&&(!lastBest||lastBest.ratio<.12))targetId=null;
 if(targetId){
   if(practice||isHost)applyShot(me.id,targetId,aiming);
   else sendHost({type:'shot',targetId,aiming});
 }else{
   $('targetLabel').style.display='block';$('targetLabel').textContent=practice?'พลาดเป้า':(me.weapon==='sniper'&&!aiming?'สไนเปอร์ต้องกดค้าง AIM เพื่อซูมก่อนยิง':'ไม่เห็นสีผู้เล่นกลางเป้า');
   setTimeout(()=>{if(!detectedTargetId)$('targetLabel').style.display='none';},650);
 }
 if(ammo===0)setTimeout(reload,380);
}
function reload(){
 if(reloading||ammo===myWeapon().mag||!room||room.phase!=='playing')return;
 reloading=true;$('gun').classList.add('reloading');$('ammo').textContent='…';beep(240,.09,.05);setTimeout(()=>beep(420,.08,.05),650);
 setTimeout(()=>{ammo=myWeapon().mag;reloading=false;$('gun').classList.remove('reloading');renderHud();},myWeapon().reload);
}

/* ---------- Camera + color detection ---------- */
async function startCamera(showPreview){
 try{
  if(!stream){
   stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:720}},audio:false});
  }
  for(const v of [$('cam'),$('preview')]){if(v.srcObject!==stream)v.srcObject=stream;v.play().catch(()=>{});}
  $('fallback').style.display='none';$('camBtn').textContent='กล้องเปิดอยู่ ✓';loadPersonModel();
  if(showPreview)$('preview').style.display='block';
  return true;
 }catch(e){
  $('fallback').style.display='flex';$('camBtn').textContent='เปิดกล้อง';
  const inLine=/Line\//i.test(navigator.userAgent);
  const msg=inLine?'เปิดกล้องใน LINE ไม่ได้ — กดเมนู ⋯ มุมขวาบน แล้วเปิดใน Chrome ครับ':'เปิดกล้องไม่ได้ — กดอนุญาตกล้องในเบราว์เซอร์ก่อนครับ';
  $('fallbackMsg').textContent=msg;$('lineHint').style.display=inLine?'block':'none';
  $('lobbyStatus').textContent=msg;$('homeStatus').textContent=msg;return false;
 }
}
function stopCamera(){stream?.getTracks().forEach(t=>t.stop());stream=null;$('preview').style.display='none';}
function rgbToHsv(r,g,b){r/=255;g/=255;b/=255;const mx=Math.max(r,g,b),mn=Math.min(r,g,b),d=mx-mn;let h=0;
 if(d){if(mx===r)h=((g-b)/d)%6;else if(mx===g)h=(b-r)/d+2;else h=(r-g)/d+4;h*=60;if(h<0)h+=360;}
 return[h,mx?d/mx:0,mx];}
function hueDist(a,b){const d=Math.abs(a-b)%360;return d>180?360-d:d;}
function pixelScore(h,s,v,player){
 const c=COLORS[player.color];
 const targetHue=player.calib?player.calib.h:c.hue;
 const tol=player.calib?30:c.tol;
 const minS=player.calib?Math.max(.14,player.calib.s*.42):.17;
 const minV=player.calib?Math.max(.10,player.calib.v*.35):.13;
 if(s<minS||v<minV)return 0;
 const d=hueDist(h,targetHue);
 return d<=tol?1-d/tol*.65:0;
}
async function loadPersonModel(){
 if(personModelState!=='idle')return;
 if(typeof cocoSsd==='undefined'){personModelState='failed';return;}
 personModelState='loading';
 try{personModel=await cocoSsd.load({base:'lite_mobilenet_v2'});personModelState='ready';}
 catch(e){personModelState='failed';}
}
async function detectPersons(){
 if(personBusy||!personModel||practice||!room||room.phase!=='playing')return;
 const video=$('cam');if(video.readyState<2)return;
 personBusy=true;
 try{
  const preds=await personModel.detect(video,6,.42);
  lastPersons=preds.filter(x=>x.class==='person').map(x=>({bbox:x.bbox,score:x.score,at:Date.now()}));
 }catch(e){/* keep last */}
 personBusy=false;
}
setInterval(detectPersons,360);
function drawScanFrame(){
 const video=$('cam');if(video.readyState<2)return null;
 const cv=$('scanCanvas'),ctx=cv.getContext('2d',{willReadFrequently:true});
 const targetAspect=cv.width/cv.height,srcAspect=video.videoWidth/video.videoHeight;
 let sw,sh,sx,sy;
 if(srcAspect>targetAspect){sh=video.videoHeight;sw=sh*targetAspect;sx=(video.videoWidth-sw)/2;sy=0;}
 else{sw=video.videoWidth;sh=sw/targetAspect;sx=0;sy=(video.videoHeight-sh)/2;}
 const z=Math.max(1,currentZoom());
 if(z>1){const cx0=sx+sw/2,cy0=sy+sh*.46;sw/=z;sh/=z;sx=cx0-sw/2;sy=cy0-sh*.46;
  sx=Math.max(0,Math.min(video.videoWidth-sw,sx));sy=Math.max(0,Math.min(video.videoHeight-sh,sy));}
 ctx.drawImage(video,sx,sy,sw,sh,0,0,cv.width,cv.height);
 lastCrop={sx,sy,sw,sh,cw:cv.width,ch:cv.height};
 return{cv,ctx};
}
function scoreRegion(ctx,opponents,x0,y0,x1,y1){
 x0=Math.max(0,Math.floor(x0));y0=Math.max(0,Math.floor(y0));
 x1=Math.min(144,Math.ceil(x1));y1=Math.min(256,Math.ceil(y1));
 if(x1-x0<4||y1-y0<4)return[];
 const w=x1-x0,h=y1-y0,img=ctx.getImageData(x0,y0,w,h).data;
 const scores=new Map(opponents.map(p=>[p.id,0]));let total=0;
 for(let y=0;y<h;y+=2)for(let x=0;x<w;x+=2){
  total++;const i=(y*w+x)*4;const hsv=rgbToHsv(img[i],img[i+1],img[i+2]);
  for(const p of opponents)scores.set(p.id,scores.get(p.id)+pixelScore(hsv[0],hsv[1],hsv[2],p));
 }
 return opponents.map(p=>({p,ratio:total?scores.get(p.id)/total:0})).sort((a,b)=>b.ratio-a.ratio);
}
function scanTarget(){
 if(practice||!room||room.phase!=='playing'||!stream)return;
 const frame=drawScanFrame();if(!frame)return;
 const{ctx}=frame;const cx=72,cy=256*.46;
 const opponents=room.players.filter(p=>p.id!==me.id&&p.alive);
 if(!opponents.length)return;
 // Person whose box contains the crosshair (fresh detections only)
 let person=null;
 if(personModelState==='ready'&&lastCrop){
  const fresh=lastPersons.filter(x=>Date.now()-x.at<1200);
  for(const x of fresh){
   const[bx,by,bw,bh]=x.bbox;
   const x0=(bx-lastCrop.sx)/lastCrop.sw*144,x1=(bx+bw-lastCrop.sx)/lastCrop.sw*144;
   const y0=(by-lastCrop.sy)/lastCrop.sh*256,y1=(by+bh-lastCrop.sy)/lastCrop.sh*256;
   if(cx>=x0-8&&cx<=x1+8&&cy>=y0-8&&cy<=y1+8){person={x0,y0,x1,y1};break;}
  }
 }
 let scored,lockAt,mode;
 if(person){
  // Torso region of the detected person: color patch can be small here
  const tw=person.x1-person.x0,th=person.y1-person.y0;
  scored=scoreRegion(ctx,opponents,person.x0+tw*.18,person.y0+th*.18,person.x1-tw*.18,person.y0+th*.78);
  lockAt=.035;mode='person';
 }else{
  const r=aiming?17:26;
  scored=scoreRegion(ctx,opponents,cx-r,cy-r,cx+r,cy+r);
  lockAt=personModelState==='ready'?.15:.07;mode='color';
 }
 const best=scored[0],second=scored[1];
 if(best)lastBest={id:best.p.id,ratio:best.ratio,at:Date.now(),mode};
 const pct=best?Math.round(best.ratio*100):0;
 if(best&&best.ratio>=lockAt&&best.ratio>=(second?.ratio||0)*1.3+.012){
  detectedTargetId=best.p.id;lastDetectedAt=Date.now();
  $('crossRing').style.borderColor=COLORS[best.p.color].hex;
  $('targetLabel').style.display='block';
  $('targetLabel').textContent='🎯 '+best.p.name+' • สี'+COLORS[best.p.color].label+' '+pct+'% — ยิงได้เลย';
 }else{
  detectedTargetId=null;$('crossRing').style.borderColor='#fff';
  $('targetLabel').style.display='block';
  $('targetLabel').textContent=person
   ?'เห็นตัวคนแล้ว แต่สีประจำตัวยังไม่ชัด ('+pct+'%) เล็งที่เสื้อ/ผ้าสีของเขา'
   :(best&&pct>=2?'เห็นสี'+COLORS[best.p.color].label+' '+pct+'% เล็งให้อยู่กลางเป้าอีกนิด':'เล็งตัวเพื่อนให้อยู่กลางเป้า');
 }
}
async function calibrateColor(){
 baseZoom=1;aiming=false;updateZoom();
 const ok=await startCamera(true);
 if(!ok)return;
 // let exposure settle
 await new Promise(r=>setTimeout(r,450));
 const frame=drawScanFrame();
 if(!frame){$('lobbyStatus').textContent='กล้องยังไม่พร้อม ลองกดเทียบสีอีกครั้ง';return;}
 const{ctx}=frame;
 const img=ctx.getImageData(42,88,60,80).data;
 let sx=0,sy=0,ss=0,sv=0,n=0;
 for(let i=0;i<img.length;i+=16){
  const[h,s,v]=rgbToHsv(img[i],img[i+1],img[i+2]);
  if(s<.16||v<.10)continue;
  const rad=h*Math.PI/180;sx+=Math.cos(rad)*s;sy+=Math.sin(rad)*s;ss+=s;sv+=v;n++;
 }
 if(n<40){$('lobbyStatus').textContent='เทียบสีไม่สำเร็จ — หันกล้องไปที่เสื้อ/ผ้าสีของตัวเองให้เต็มกลางจอ ใกล้ ๆ แล้วกดใหม่';return;}
 let h=Math.atan2(sy,sx)*180/Math.PI;if(h<0)h+=360;
 me.calib={h:Math.round(h),s:+(ss/n).toFixed(2),v:+(sv/n).toFixed(2)};
 localStorage.setItem('arCalib',JSON.stringify(me.calib));
 sendHost({type:'profile',calib:me.calib});
 if(isHost){const mine=myRoomPlayer();if(mine)mine.calib=me.calib;broadcast();}
 renderLobby();
 $('lobbyStatus').textContent='เทียบสีของฉันสำเร็จ ✓ เพื่อนจะจับตัวเราได้ง่ายขึ้น';
 beep(880,.09,.05);
}
setInterval(scanTarget,120);

/* ---------- Practice ---------- */
function startPractice(){
 cleanName();practice=true;isHost=false;me.ready=true;seenEventSeq=0;cleanupNetwork();
 const botColors=Object.keys(COLORS).filter(c=>c!==me.color);
 room={code:'ซ้อม',phase:'countdown',players:[freshPlayer({...me,host:true}),...botColors.map((c,i)=>({id:'bot'+i,name:'เป้า'+COLORS[c].label,color:c,ready:true,hp:200,score:0,kills:0,alive:true,host:false,weapon:'pistol'}))],startAt:Date.now()+2500,endsAt:Date.now()+2500+PRACTICE_MS,winnerId:null,feed:['ซ้อมยิงเป้าสีที่เคลื่อนที่'],eventSeq:0,lastEvent:null};
 ammo=myWeapon().mag;show('gameScreen');startCamera(false);renderHud();renderFeed();buildPracticeTargets();requestWakeLock();
 setTimeout(()=>{if(practice&&room.phase==='countdown'){room.phase='playing';renderHud();startPracticeBots();}},2500);
}
function buildPracticeTargets(){
 const layer=$('practiceLayer');layer.innerHTML='';practiceBots=[];
 room.players.slice(1).forEach((p,i)=>{
  const el=document.createElement('div');el.className='practiceTarget';el.style.background=COLORS[p.color].hex;el.textContent=p.name;layer.appendChild(el);
  practiceBots.push({p,el,x:.22+i*.28,y:.34+(i%2)*.18,phase:Math.random()*6.28,speed:.55+i*.17});
 });
 cancelAnimationFrame(rafId);
 const tick=t=>{
  practiceBots.forEach((b,i)=>{b.el.style.display=b.p.alive&&practice?'flex':'none';
   const x=b.x+Math.sin(t/1000*b.speed+b.phase)*.13,y=b.y+Math.cos(t/1000*b.speed*1.25+b.phase)*.09;
   b.cx=x*innerWidth;b.cy=y*innerHeight;b.el.style.left=b.cx+'px';b.el.style.top=b.cy+'px';});
  if(practice)rafId=requestAnimationFrame(tick);
 };rafId=requestAnimationFrame(tick);
}
function practiceTargetAtCrosshair(){
 const cx=innerWidth/2,cy=innerHeight*.46;let best=null,bestD=1e9;
 practiceBots.forEach(b=>{if(!b.p.alive)return;const d=Math.hypot(b.cx-cx,b.cy-cy);if(d<58&&d<bestD){best=b.p.id;bestD=d;}});
 return best;
}
function startPracticeBots(){
 clearInterval(practiceTimer);
 practiceTimer=setInterval(()=>{
  if(!practice||room.phase!=='playing')return;
  const alive=practiceBots.filter(b=>b.p.alive);const mine=myRoomPlayer();
  if(alive.length&&mine.alive&&Math.random()<.72){
   const bot=alive[Math.floor(Math.random()*alive.length)].p;const dmg=10+Math.floor(Math.random()*16);
   mine.hp=Math.max(0,mine.hp-dmg);damageFx();addFeed(bot.name+' ยิงสวน -'+dmg+' HP');renderHud();
   if(mine.hp<=0){mine.alive=false;finishByTime();}
  }
 },2600);
}
function checkPracticeEnd(){
 if(!practice)return;
 if(room.players.slice(1).every(p=>!p.alive)){room.phase='ended';room.winnerId=me.id;clearInterval(practiceTimer);renderEnd();show('endScreen');}
}

/* ---------- FX / timer ---------- */
function initAudio(){if(!audioCtx){try{audioCtx=new(window.AudioContext||window.webkitAudioContext)();}catch(e){}}if(audioCtx?.state==='suspended')audioCtx.resume();}
function beep(freq,dur=.08,vol=.04){if(!audioCtx)return;const o=audioCtx.createOscillator(),g=audioCtx.createGain();o.frequency.value=freq;g.gain.setValueAtTime(vol,audioCtx.currentTime);g.gain.exponentialRampToValueAtTime(.001,audioCtx.currentTime+dur);o.connect(g).connect(audioCtx.destination);o.start();o.stop(audioCtx.currentTime+dur);}
function shotFx(){
 const w=myWeapon();initAudio();navigator.vibrate?.(w.vibe);
 $('gun').style.setProperty('--recoil',w.recoil+'px');$('gun').classList.add('recoil');setTimeout(()=>$('gun').classList.remove('recoil'),110);
 const m=$('muzzle');m.classList.remove('flash');void m.offsetWidth;m.classList.add('flash');
 if(audioCtx){const len=audioCtx.sampleRate*.14,buf=audioCtx.createBuffer(1,len,audioCtx.sampleRate),d=buf.getChannelData(0);
  for(let i=0;i<len;i++)d[i]=(Math.random()*2-1)*Math.pow(1-i/len,2);
  const src=audioCtx.createBufferSource(),g=audioCtx.createGain(),f=audioCtx.createBiquadFilter();src.buffer=buf;f.type='lowpass';f.frequency.value=w.sound;g.gain.value=.5;src.connect(f).connect(g).connect(audioCtx.destination);src.start();}
}
function hitFx(killed){const h=$('hitMarker');h.textContent=killed?'✕':'+';h.style.color=killed?'#ffd21f':'#fff';h.classList.remove('pop');void h.offsetWidth;h.classList.add('pop');navigator.vibrate?.(killed?[60,40,80]:25);}
function damageFx(){const d=$('damageFlash');d.style.opacity=1;navigator.vibrate?.(90);setTimeout(()=>d.style.opacity=0,180);}
async function requestWakeLock(){try{wakeLock=await navigator.wakeLock?.request('screen');}catch(e){}}
setInterval(()=>{
 if(!room)return;
 if(room.phase==='countdown'){
  const left=Math.max(0,Math.ceil((room.startAt-Date.now())/1000));
  $('countdown').style.display='flex';$('countdown').textContent=left||'GO!';
 }else $('countdown').style.display='none';
 if(room.phase==='playing'){
  const left=Math.max(0,room.endsAt-Date.now());const s=Math.ceil(left/1000);
  $('timer').textContent=Math.floor(s/60)+':'+String(s%60).padStart(2,'0');
  if(practice&&left<=0)finishByTime();
 }
},200);

/* ---------- Buttons ---------- */
$('createBtn').onclick=()=>{initAudio();createRoom();};
$('joinBtn').onclick=()=>{initAudio();joinRoom();};
$('practiceBtn').onclick=()=>{initAudio();startPractice();};
$('joinCode').addEventListener('input',e=>e.target.value=e.target.value.toUpperCase().replace(/[^A-Z0-9]/g,''));
$('readyBtn').onclick=async()=>{await startCamera(true);const mine=myRoomPlayer();sendHost({type:'ready',ready:!mine.ready});if(isHost){renderLobby();}};
$('startBtn').onclick=hostStart;
$('leaveBtn').onclick=leaveToHome;
$('camTestBtn').onclick=()=>startCamera(true);
$('calibBtn').onclick=calibrateColor;
$('camBtn').onclick=()=>startCamera(false);
$('camBigBtn').onclick=()=>startCamera(false);
/* idle gun sway: steadier while aiming */
(function sway(ts){
 const t=(ts||0)/1000,amp=aiming?1.2:4.5;
 const g=$('gun');
 g.style.setProperty('--swayX',(Math.sin(t*1.15)*amp).toFixed(1)+'px');
 g.style.setProperty('--swayY',(Math.sin(t*1.7+1)*amp*.7).toFixed(1)+'px');
 requestAnimationFrame(sway);
})(0);
if(/Line\//i.test(navigator.userAgent)){$('homeStatus').textContent='⚠️ เปิดจากใน LINE กล้องอาจใช้ไม่ได้ แนะนำกดเมนู ⋯ แล้วเปิดใน Chrome ครับ';}
$('copyBtn').onclick=async()=>{try{await navigator.clipboard.writeText(inviteUrl());$('lobbyStatus').textContent='คัดลอกลิงก์เชิญแล้ว ส่งให้เพื่อนได้เลย';}catch(e){prompt('คัดลอกลิงก์นี้ส่งให้เพื่อน',inviteUrl());}};
$('shareBtn').onclick=async()=>{const data={title:'AR Blaster',text:'เข้าห้องเกม AR Blaster รหัส '+room.code,url:inviteUrl()};if(navigator.share)await navigator.share(data).catch(()=>{});else $('copyBtn').click();};
$('reloadBtn').onclick=reload;
$('zoomInBtn').onclick=()=>{baseZoom=Math.min(3,baseZoom+.25);updateZoom();};
$('zoomOutBtn').onclick=()=>{baseZoom=Math.max(1,baseZoom-.25);updateZoom();};
$('gameScreen').addEventListener('touchmove',e=>{
 if(e.touches.length===2){
  const d=Math.hypot(e.touches[0].clientX-e.touches[1].clientX,e.touches[0].clientY-e.touches[1].clientY);
  if(pinchDist)baseZoom=Math.max(1,Math.min(3,baseZoom*d/pinchDist));
  pinchDist=d;updateZoom();e.preventDefault();
 }
},{passive:false});
$('gameScreen').addEventListener('touchend',()=>pinchDist=0);
$('rematchBtn').onclick=()=>{if(practice)startPractice();else if(isHost)hostStart();};
$('backLobbyBtn').onclick=()=>{
 if(practice){practice=false;clearInterval(practiceTimer);stopCamera();show('homeScreen');return;}
 if(isHost){resetMatch();room.phase='lobby';room.players.forEach(p=>p.ready=false);broadcast();applyState(room);}
 else{show('lobbyScreen');$('lobbyStatus').textContent='รอหัวห้องพากลับห้องรอ…';}
};
$('homeBtn').onclick=leaveToHome;

function currentZoom(){return baseZoom*(aiming?myWeapon().aimZoom:1);}
function updateZoom(){
 const z=currentZoom();
 $('cam').style.transform='scale('+z.toFixed(2)+')';
 $('zoomLabel').textContent='ซูม x'+z.toFixed(1);
 $('scope').style.display=(aiming&&me.weapon==='sniper')?'block':'none';
}
function setAim(on){aiming=on;$('gun').classList.toggle('aiming',on);$('crosshair').classList.toggle('aiming',on);$('aimBtn').classList.toggle('on',on);updateZoom();}
for(const ev of['pointerdown']) $('aimBtn').addEventListener(ev,e=>{e.preventDefault();setAim(true);});
for(const ev of['pointerup','pointercancel','pointerleave']) $('aimBtn').addEventListener(ev,e=>{e.preventDefault();setAim(false);});
let fireHold=null;
$('fireBtn').addEventListener('pointerdown',e=>{e.preventDefault();fire();clearInterval(fireHold);if(myWeapon().auto)fireHold=setInterval(fire,myWeapon().cooldown+10);});
for(const ev of['pointerup','pointercancel','pointerleave']) $('fireBtn').addEventListener(ev,()=>clearInterval(fireHold));
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&room?.phase==='playing')requestWakeLock();});

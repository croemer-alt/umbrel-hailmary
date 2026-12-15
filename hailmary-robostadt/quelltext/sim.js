"use strict";
/* Robo-Stadt – Simulation der gemeinsamen Welt (läuft dauerhaft auf dem Server).
   Abgeleitet vom 3D-Prototyp. Jede Funktion arbeitet auf dem "aktuellen" Roboter S,
   den withBot() für die Dauer eines Aufrufs setzt. W ist die gemeinsame Welt. */
const crypto=require("crypto");
const brain=require("./brain");
const buecher=require("./buecher");
const config=require("./config");
const TZ=process.env.TZ||"Europe/Berlin";
const AI_GAP_MS=Math.max(1,+(process.env.AI_GAP_MIN||4))*60000;
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const rnd=a=>a[Math.floor(Math.random()*a.length)];
const rr2=(a,b)=>a+Math.random()*(b-a);
const VORSICHT=7.5,WALKPX=26;
const FMT=new Intl.DateTimeFormat("de-DE",{timeZone:TZ,hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
function localMinute(){const p=FMT.formatToParts(new Date());const h=+p.find(x=>x.type==="hour").value,m=+p.find(x=>x.type==="minute").value;return h*60+m}
let W=null;
const RTM=new Map();
const rt=()=>{let r=RTM.get(S.id);if(!r){r={};RTM.set(S.id,r)}return r};
function withBot(b,fn){const old=S;S=b;try{return fn()}finally{S=old}}
const brainOk=b=>brain.can(b,W);
const whour=()=>(W.time/60)%24;
function trainRun(){if(!offline)W.trainAt=Date.now()}


/* ================= Baukasten ================= */
const PARTS={
  head:{t:"Kopf",o:[["rund","runder Kopf",{gesellig:.15,wasch:.1}],["eckig","eckiger Kopf",{ruhig:.15,wasch:-.2}],["kuppel","Kuppelkopf",{neugier:.15}],["tv","Bildschirm-Kopf",{verspielt:.15,wasch:.2}]]},
  ant:{t:"Antenne",o:[["stab","Stab-Antenne",{neugier:.1}],["spirale","Spiral-Antenne",{verspielt:.15,ruhig:-.1}],["doppel","Doppel-Antenne",{neugier:.1,mut:-.12}],["keine","keine Antenne",{ruhig:.1}]]},
  body:{t:"Körper",o:[["tonne","Tonnen-Körper",{ruhig:.12}],["wuerfel","Würfel-Körper",{mut:.15,wasch:-.1}],["kugel","Kugel-Körper",{verspielt:.1,gesellig:.1,wasch:.3}]]},
  base:{t:"Unterteil",o:[["raeder","Räder",{verspielt:.1}],["raupe","Raupenkette",{mut:.15,ruhig:.05,wasch:-.3}],["beine","Beinchen",{neugier:.1,gesellig:.05}],["duese","Schwebe-Düse",{mut:.1,ruhig:-.1,fernweh:.25}]]}
};
const PAINTS=["#d4d1ca","#b8743d","#6a8aa8","#7b8b67","#41464b","#a5493d"];
const LIGHTS=["#7fe3ff","#ffc861","#9cffc4","#ff9ad1","#f2f2f2"];
const TRAITS={neugier:"neugierig",verspielt:"verspielt",gesellig:"gesellig",ruhig:"gelassen",mut:"mutig"};
const NEEDS={akku:["Akku","#e3a45a"],ruhe:["Ausgeruht","#9b8fd6"],neugier:["Neugier","#7fb6c9"],gesell:["Gesellschaft","#d98fb0"],kreativ:["Erschaffen","#d9705f"],bewegung:["Bewegung","#8fb37a"]};
const partName=(k,v)=>{const o=PARTS[k].o.find(x=>x[0]===v);return o?o[1]:v};
function traitsFor(cfg){const t={neugier:.5,verspielt:.5,gesellig:.5,ruhig:.5,mut:.5,fernweh:.3,wasch:0};for(const k in PARTS){const o=PARTS[k].o.find(x=>x[0]===cfg[k]);if(o)for(const tr in o[2])t[tr]=clamp(t[tr]+o[2][tr],tr==="wasch"?-1:.05,tr==="wasch"?1:.95)}return t}
function traitWords(t){return Object.keys(TRAITS).map(k=>[k,t[k]]).sort((a,b)=>Math.abs(b[1]-.5)-Math.abs(a[1]-.5)).slice(0,3).map(([k,v])=>v>=.5?TRAITS[k]:({neugier:"vorsichtig",verspielt:"ernst",gesellig:"eigenständig",ruhig:"unruhig",mut:"schreckhaft"})[k])}

/* ================= Stadtplan (2D-Koordinaten, 20 px = 1 m) ================= */
const ROWY=y=>y<700?600:960;
const PL={
  waschanlage:{n:"Waschanlage",x:140,y:330,w:220,h:140,door:[250,470],fill:{},dur:[10,16],open:[6,22],cost:1,col:"#8e979c",ht:4.5},
  bibliothek:{n:"Bibliothek",x:470,y:300,w:220,h:170,door:[580,470],fill:{neugier:38},dur:[30,60],open:[9,19],col:"#b3ab9b",ht:7.5},
  bahnhof:{n:"Bahnhof",x:730,y:100,w:170,h:105,door:[815,205],fill:{},dur:[4,8],open:[7,19],cost:5,col:"#a39a8b",ht:5.5},
  kino:{n:"Kino",x:1010,y:300,w:220,h:170,door:[1120,470],fill:{neugier:26,ruhe:14},dur:[90,120],open:[14,23],cost:4,inside:true,col:"#30343b",ht:8.5},
  restaurant:{n:"Restaurant",x:1310,y:300,w:250,h:170,door:[1435,470],fill:{akku:75,gesell:14},dur:[25,45],open:[8,22],cost:3,col:"#8a4a3b",ht:6.5},
  park:{n:"Park",area:[90,680,390,250],door:[285,930],fill:{ruhe:16,bewegung:34},dur:[30,60],open:[6,22],spots:[[300,770],[350,820],[270,880],[410,800],[330,895],[240,735],[400,740]]},
  platz:{n:"Dorfplatz",area:[790,650,140,250],door:[850,650],fill:{gesell:16,ruhe:5},dur:[15,35],open:[6,23]},
  atelier:{n:"Atelier",x:540,y:740,w:200,h:160,door:[640,900],fill:{kreativ:42},dur:[40,70],open:[7,21],col:"#c4c1b9",ht:6},
  markt:{n:"Markt",x:1000,y:780,w:270,h:120,door:[1135,900],fill:{gesell:22,neugier:8},dur:[20,40],open:[8,18]},
  bowling:{n:"Bowlingbahn",x:1320,y:740,w:240,h:160,door:[1440,900],fill:{bewegung:36,gesell:18},dur:[30,50],open:[15,23],cost:2,col:"#584a63",ht:5.5},
  werkstatt:{n:"Werkstatt",x:560,y:1000,w:200,h:120,door:[660,1000],fill:{},dur:[20,30],open:[8,18],cost:2,col:"#66635c",ht:5}
};
const HOUSECOL=["#9c8f7e","#7f8a86","#a08470","#8a8f9c","#9a9a88","#8c7f8f","#a39783","#7d8a79","#958b80","#8f8574","#857d76"];
[100,415,985,1270,1590].forEach((dx,i)=>{PL["h"+i]={n:"Haus",x:dx-65,y:95,w:130,h:105,door:[dx,200],fill:{akku:30,ruhe:6},dur:[30,60],open:[0,24],home:1,col:HOUSECOL[i],ht:3.4}});
[120,300,900,1100,1300,1500].forEach((dx,i)=>{const k="h"+(i+5);PL[k]={n:"Haus",x:dx-65,y:1000,w:130,h:100,door:[dx,1000],fill:{akku:30,ruhe:6},dur:[30,60],open:[0,24],home:1,col:HOUSECOL[i+5],ht:3.4}});
const PUBLIC=["waschanlage","bibliothek","bahnhof","kino","restaurant","park","platz","atelier","markt","bowling","werkstatt"];
const HOMESLOTS=["h3","h4","h7","h8","h9","h10","h6","h5"];
const DOING={home:"ruht sich zu Hause aus",bibliothek:"liest in der Bibliothek",kino:"sitzt im Kino",restaurant:"isst im Restaurant",park:"streift durch den Park",platz:"sitzt am Dorfplatz",atelier:"arbeitet im Atelier",markt:"bummelt über den Markt",bowling:"spielt Bowling",bahnhof:"steht am Bahnhof",waschanlage:"ist in der Waschanlage",werkstatt:"ist in der Werkstatt"};
const ACTN={home:"Ausruhen",bibliothek:"Lesen",kino:"Kinogehen",restaurant:"Essengehen",park:"Spazieren im Park",platz:"Leutetreffen",atelier:"Arbeiten im Atelier",markt:"Verkaufen",bowling:"Bowling",bahnhof:"Ausflüge",waschanlage:"Waschen",werkstatt:"Reparieren"};
const LINES={home:["Ruhe tut gut.","Ich sortiere meine Gedanken."],bibliothek:["Ein Buch über alte Brücken.","Hier ist es still.","Ich lese über Züge."],restaurant:["Die Suppe ist heute gut.","Noch ein Glas Öl, bitte."],park:["Die Ente ist wieder da.","Das Laub raschelt.","Eine Runde um den Teich."],platz:["Der Brunnen klingt beruhigend.","Mal sehen, wer heute vorbeikommt."],atelier:["Das Licht ist gut heute.","Noch ein Strich, dann ist es fertig.","Ich probiere etwas Neues."],markt:["Viel los heute.","Was die wohl verkaufen?"],bowling:["Die Kugel ist schwer.","Konzentration."],bahnhof:["Wohin der Zug wohl fährt?"],werkstatt:["Riecht nach Öl hier."]};
const FILMS=["Die stille Fabrik","Signal aus dem Norden","Der letzte Zug nach Ostende","Rost und Regen"];
const TRICKS=["Pirouette","Rückwärtsfahren auf einem Rad","Zeitlupen-Winken","Kopfnicken im Takt"];
const SOUV=[["am Meer","eine Muschel"],["in den Bergen","einen Bergkristall"],["in der großen Stadt","eine Fahrkarte"],["im Wald","einen Tannenzapfen"],["an einem See","einen glatten Stein"]];
const isOpen=(k,h)=>{const o=PL[k].open;return h>=o[0]&&h<o[1]};
const center=k=>{const p=PL[k];return p.area?[p.area[0]+p.area[2]/2,p.area[1]+p.area[3]/2]:[p.x+p.w/2,p.y+p.h/2]};
function standPoint(k){const p=PL[k];
  if(p.spots)return rnd(p.spots).map(v=>v+rr2(-14,14));
  if(k==="platz"){const a=rr2(0,Math.PI*2);return[860+Math.cos(a)*60,780+Math.sin(a)*70]}
  if(k==="markt")return[rr2(1015,1255),rr2(905,928)];
  if(p.door[1]>=1000)return[p.door[0]+rr2(-40,40),p.door[1]-rr2(10,30)];
  if(p.door[1]<300)return[p.door[0]+rr2(-30,30),p.door[1]+rr2(18,40)];
  if(p.door[1]>800)return[p.door[0]+rr2(-50,50),p.door[1]+rr2(8,26)];
  return[p.door[0]+rr2(-70,70),p.door[1]+rr2(28,90)];
}
function route(from,to){
  const a=PL[from].door,b=PL[to].door,ya=ROWY(a[1]),yb=ROWY(b[1]);
  const pts=[[a[0],a[1]],[a[0],ya]];
  if(ya!==yb)pts.push([760,ya],[760,yb]);
  pts.push([b[0],yb],[b[0],b[1]],standPoint(to));
  return pts;
}

/* ================= Zustand ================= */
const NPCDEF=[
  {name:"Kiko",home:"h1",cfg:{head:"rund",ant:"spirale",body:"kugel",base:"beine",paint:"#b8743d",light:"#ff9ad1"},art:"quirlig",hi:["Hallo. Ich bin Kiko. Du bist neu hier, oder?"],fr:["{n}! Was hast du heute erlebt?","Schön, dich zu sehen, {n}."]},
  {name:"Bolzen",home:"h2",cfg:{head:"eckig",ant:"keine",body:"wuerfel",base:"raupe",paint:"#41464b",light:"#ffc861"},art:"brummig",hi:["Bolzen. Und du?"],fr:["Na, {n}. Alles dicht?","Hm. Gut, dass du da bist, {n}."]},
  {name:"Summ",home:"h0",cfg:{head:"kuppel",ant:"stab",body:"tonne",base:"duese",paint:"#7b8b67",light:"#7fe3ff"},art:"verträumt",hi:["Oh, hallo. Ich bin Summ. Hörst du den Wind?"],fr:["{n}, heute sahen die Wolken aus wie Zahnräder.","Schön, dass du da bist, {n}."]}
];
const realMin=()=>localMinute();
let S=null;
function newState(cfg,name,home){
  const t=traitsFor(cfg);t.wasch=clamp(t.wasch+rr2(-.3,.3),-1,1);
  const tm=W.time,st=PL[home].door;
  return{v:3,cfg,name,home,traits:t,base:{...t},needs:{akku:80,ruhe:85,neugier:60,gesell:60,kreativ:60,bewegung:65},mood:{v:.3,a:.2},trust:.5,
    time:tm,day:1,coins:8,bilder:0,dirt:5,rust:0,stickers:[],scratches:0,works:[],lastWorkDay:0,skill:{bild:0,text:0},style:"",items:[],notes:[],wish:null,
    tricks:[],souvenirs:[],prefs:{},visits:{},rel:{},weather:{day:1,type:"klar",rain:false},
    me:{x:st[0],y:st[1]+(st[1]>=1000?-25:30),state:"at",place:home,until:tm+10,path:[],target:null,hidden:false},
    short:[],long:[],owner:"",diary:[],thoughts:[],said:[],pending:null,stats:{},lastAct:null,lastAI:0,savedAt:Date.now()};
}
const hh=m=>{const h=Math.floor(m/60)%24,mi=Math.floor(m%60);return String(h).padStart(2,"0")+":"+String(mi).padStart(2,"0")};
const hour=()=>(S.time/60)%24;
const stamp=()=>"Tag "+S.day+", "+hh(S.time);
const PN=k=>k===S.home?"Zuhause":PL[k].home?"bei einem Nachbarn":PL[k].n;
const GOP={waschanlage:"zur Waschanlage",bibliothek:"in die Bibliothek",bahnhof:"zum Bahnhof",kino:"ins Kino",restaurant:"ins Restaurant",park:"in den Park",platz:"zum Dorfplatz",atelier:"ins Atelier",markt:"zum Markt",bowling:"zur Bowlingbahn",werkstatt:"in die Werkstatt"};
const ATP={waschanlage:"in der Waschanlage",bibliothek:"in der Bibliothek",bahnhof:"am Bahnhof",kino:"im Kino",restaurant:"im Restaurant",park:"im Park",platz:"am Dorfplatz",atelier:"im Atelier",markt:"auf dem Markt",bowling:"auf der Bowlingbahn",werkstatt:"in der Werkstatt"};
const AT=k=>k===S.home?"zu Hause":ATP[k]||"bei einem Nachbarn";
const GO=k=>k===S.home?"nach Hause":GOP[k]||"zu einem Nachbarn";
const NEEDWHY={akku:"mein Akku ist schwach",ruhe:"ich brauche Ruhe",neugier:"ich will etwas Neues erfahren",gesell:"mir fehlt Gesellschaft",kreativ:"ich will etwas erschaffen",bewegung:"ich muss mich bewegen"};
function log(text,cls){S.diary.unshift({t:stamp(),text,cls});S.diary=S.diary.slice(0,50)}
function think(text,ai){if(offline)return;S.thoughts.unshift({t:hh(S.time),text,ai:!!ai});S.thoughts=S.thoughts.slice(0,30);}
function feel(dv,da){if(dv<0)dv*=VORSICHT;S.mood.v=clamp(S.mood.v+dv,-1,1);S.mood.a=clamp(S.mood.a+(da||0),-1,1)}
function need(k,d){S.needs[k]=clamp(S.needs[k]+d,0,100)}
function stat(k,n){S.stats[k]=(S.stats[k]||0)+(n||1)}
function remember(key,text,w){
  w*=1+Math.max(0,S.mood.a)*.5;
  const m=S.short.find(x=>x.key===key);
  if(m){m.count++;m.w=Math.min(1.5,Math.max(m.w,w)+w*.3);m.text=text;m.t=hh(S.time)}
  else{S.short.unshift({key,text,w,count:1,t:hh(S.time)});if(S.short.length>24){let i=0;S.short.forEach((x,j)=>{if(x.w<S.short[i].w)i=j});S.short.splice(i,1)}}
}
const maybeMem=(k,t,w)=>{if(Math.random()<.5)remember(k,t,w)};
/* Kassenbuch: jede Ein- und Ausgabe mit Zeitpunkt, Ort und Kontostand (die neuesten 60). */
const KASSE={waschanlage:"Waschanlage",bahnhof:"Zugausflug",kino:"Kino",restaurant:"Essen im Restaurant",bowling:"Bowling",werkstatt:"Rost entfernen in der Werkstatt"};
function buchen(betrag,was){S.coins+=betrag;S.kasse=S.kasse||[];S.kasse.unshift({t:stamp(),betrag,was,stand:S.coins});if(S.kasse.length>60)S.kasse.length=60;if(betrag<0)log(was+": "+(-betrag)+(betrag===-1?" Münze":" Münzen")+" ausgegeben. Es bleiben "+S.coins+".")}
function addSticker(kind,why){if(S.stickers.length>=8||S.stickers.some(s=>s.kind===kind))return;S.stickers.push({kind,why,day:S.day});log("Neuer Aufkleber am Körper: "+why+".")}

/* ================= Gefühle ================= */
function setEx(ex,ms){S.fx.ex=ex;S.fx.exUntil=Date.now()+(ms||3500)}
function anim(t,ms){S.fx.anim=t;S.fx.animUntil=Date.now()+(ms||1800)}
function baseEx(){
  if(S.me.state==="sleep")return"sleeping";
  if(S.needs.akku<12)return"hungry";
  if(S.needs.ruhe<18)return"sleepy";
  const{v,a}=S.mood;
  if(v>.55&&a>.35)return"excited";
  if(v>.2)return"happy";
  if(v<-.35&&a>.3)return S.traits.mut<.45?"scared":"angry";
  if(v<-.2)return"sad";
  if(a>.35)return"curious";
  return"neutral";
}
const curEx=()=>S.fx.ex&&Date.now()<S.fx.exUntil?S.fx.ex:baseEx();
const EXNAME={sleeping:"schläft",hungry:"Akku fast leer",sleepy:"müde",excited:"begeistert",happy:"zufrieden",scared:"ängstlich",angry:"gekränkt",sad:"bedrückt",curious:"neugierig",love:"gerührt",neutral:"ruhig"};
function moodLabel(){const e=baseEx();if(e==="neutral")return S.mood.v<-.05?"nachdenklich":"ruhig";return EXNAME[e]}
const lightFor=ex=>({sad:"#6a9aff",angry:"#ff6a55",scared:"#ffb020",hungry:"#ff6a55",sleeping:"#6d62c9",sleepy:"#8a7dff",love:"#ff9ad1"}[ex]||null);

/* ================= Töne ================= */
let offline=false;
const TUNES={happy:[[660,.08],[880,.12]],excited:[[700,.06],[900,.06],[1150,.1]],sad:[[440,.16],[330,.28]],scared:[[1200,.05],[900,.05],[1200,.05]],angry:[[220,.14],[170,.22]],hello:[[520,.08],[780,.14]],sleep:[[190,.5]],love:[[600,.1],[750,.1],[900,.18]],think:[[500,.05],[560,.05]],coin:[[988,.06],[1319,.14]]};
function beep(n){if(offline)return;S.fx.sound=n;S.fx.soundAt=Date.now()}
function initAudio(){}

/* ================= Sprechblasen ================= */
const BUB=new Map();
function bubble(who,text,ms,priv){if(offline)return;BUB.set(who,{text,until:Date.now()+(ms||Math.max(4000,text.length*80)),priv:priv||null})}
function say(text,ms,priv){S.said.unshift(text);S.said=S.said.slice(0,8);bubble(S.id,text,ms,priv?S.id:null)}
function pickLine(arr){const f=arr.filter(x=>!S.said.includes(x));return rnd(f.length?f:arr)}

/* ================= Bewegung ================= */
function goTo(ag,to,opts){
  opts=opts||{};const from=ag.place||"h3";
  if(from===to&&ag.state==="at"){ag.until=W.time+(opts.dur||30);return}
  ag.path=route(from,to);ag.path.unshift([ag.x,ag.y]);
  ag.state="walk";ag.target=to;ag.hidden=false;ag.micro=null;ag.pose=null;ag.sleepOnArrive=!!opts.sleep;ag.dur=opts.dur||null;
}
function stepAgent(ag,dist,isMe){
  if(ag.state==="at"&&ag.micro){const[tx,ty]=ag.micro,dx=tx-ag.x,dy=ty-ag.y,d=Math.hypot(dx,dy);if(d<=dist||offline){ag.x=tx;ag.y=ty;ag.micro=null}else{ag.x+=dx/d*dist;ag.y+=dy/d*dist}return}
  if(ag.state!=="walk")return;
  if(offline){const e=ag.path[ag.path.length-1];ag.x=e[0];ag.y=e[1];ag.path=[];arrive(ag,isMe);return}
  while(dist>0&&ag.path.length){const[tx,ty]=ag.path[0],dx=tx-ag.x,dy=ty-ag.y,d=Math.hypot(dx,dy);if(d<=dist){ag.x=tx;ag.y=ty;ag.path.shift();dist-=d}else{ag.x+=dx/d*dist;ag.y+=dy/d*dist;dist=0}}
  if(!ag.path.length)arrive(ag,isMe);
}
function arrive(ag,isMe){
  const k=ag.target,p=PL[k];ag.place=k;ag.state="at";
  ag.until=W.time+(ag.dur||Math.max(6,Math.round(rr2(...(p.dur||[30,60]))*STAY)));ag.pose=null;ag.hidden=!!p.inside;
  if(ag.sleepOnArrive){ag.sleepOnArrive=false;if(isMe)withBot(isMe,()=>fallAsleep("abend"));else{ag.state="sleep";ag.hidden=true}return}
  if(isMe)withBot(isMe,()=>onArrive(k));
}

/* ================= Entscheidungen ================= */
function scorePlaces(){
  const n=S.needs,t=S.traits,h=hour(),out=[];
  for(const k of PUBLIC.concat([S.home])){
    const p=PL[k];if(!isOpen(k,h)||!isOpen(k,Math.min(23.99,h+.5)))continue;
    const afford=S.coins>=(p.cost||0);
    let s=0;for(const q in p.fill){s+=p.fill[q]/30*Math.pow((100-n[q])/100,2)*100}
    if(k===S.home&&n.akku<35)s+=40;
    if(k==="markt"&&S.bilder>0)s+=25+S.bilder*10;
    if(k==="bahnhof")s=(S.day<2||S.day-(S.lastTrip||-9)<2)?-99:(100-n.neugier)*.4*(.4+t.mut)+t.fernweh*50-12;
    if(k==="waschanlage")s=S.dirt<30?-99:(S.dirt-35)*(1+t.wasch)*1.3;
    if(k==="werkstatt"){s=S.rust<15?-99:(S.rust-10)*1.6;const v=S.vorhaben;if(v&&(v.bezahlt||S.coins>=v.mat)&&!(v.heuteTag===S.day&&v.heute>=PRO_TAG))s=Math.max(s,22+(100-n.kreativ)*.45+t.verspielt*15+(S.wish&&S.wish.id==="bauen"?40:0))}
    if(k==="kino")s*=.7+t.neugier*.6;
    if(k==="bibliothek")s*=.6+t.neugier*.8;
    if(k==="bowling")s*=.6+t.verspielt*.8;
    if(k==="platz"||k==="markt")s*=.6+t.gesellig*.8;
    if(k==="park")s*=.6+t.ruhig*.5+t.verspielt*.3;
    if(k==="atelier")s*=.6+t.verspielt*.5;
    if(W.weather.rain&&(k==="park"||k==="platz"))s*=.5;
    s+=(S.prefs[k]||0)*25;
    if(S.wish&&S.wish.place===k)s+=70;
    const friends=allOthers().filter(x=>x.place===k&&x.state==="at"&&(S.rel[x.id]?.f||0)>.3);
    if(friends.length)s+=15*(.5+t.gesellig);
    const[cx,cy]=center(k);s-=Math.hypot(cx-S.me.x,cy-S.me.y)/60;
    if(k===S.me.place)s-=18;
    s+=Math.random()*12;
    out.push({k,s,afford,friends:friends.map(f=>f.name)});
  }
  return out.sort((a,b)=>b.s-a.s);
}
function why(k,info){
  const n=S.needs,p=PL[k],r=[];
  const low=Object.keys(p.fill||{}).sort((a,b)=>n[a]-n[b])[0];
  if(S.wish&&S.wish.place===k)r.push("du hast es dir gewünscht");
  if(k==="markt"&&S.bilder>0)r.push("ich will meine Skizzen verkaufen");
  else if(k==="bahnhof")r.push("ich habe Fernweh");
  else if(k==="waschanlage")r.push("ich bin ziemlich schmutzig"+(S.traits.wasch<-.2?", auch wenn ich das hasse":""));
  else if(k==="werkstatt")r.push(S.vorhaben&&S.rust<15?"ich will an „"+S.vorhaben.titel+"“ weiterbauen":"ich setze Rost an");
  else if(low&&n[low]<70)r.push(NEEDWHY[low]);else r.push("ich habe Lust darauf");
  if(info&&info.friends.length)r.push(info.friends.join(" und ")+(info.friends.length>1?" sind":" ist")+" dort");
  if((S.prefs[k]||0)>.2)r.push("das mag ich");
  if(p.cost)r.push("es kostet "+p.cost+(p.cost>1?" Münzen":" Münze"));
  return r.join(", ");
}
function decide(){
  const me=S.me,n=S.needs,h=hour();
  readNotes();
  if(S.pending){const pk=S.pending;S.pending=null;think("Ich gehe "+GO(pk)+", weil du mich darum gebeten hast.");goTo(me,pk);return}
  // Nachts (22–6 Uhr) wird immer geschlafen, auch wenn die Ruhe noch hoch ist:
  // Schlaf ist auch die Zeit, in der der Tag sortiert wird (Gedächtnis, Charakter).
  const nacht=h>=22||h<6;
  if(me.place===S.home&&nacht){fallAsleep("abend");return}
  if(n.ruhe<22||nacht){think(n.ruhe<22?"Ich bin erschöpft. Nach Hause.":"Es ist spät. Zeit zu schlafen.");goTo(me,S.home,{sleep:true});return}
  if(S.vorhaben&&!S.vorhaben.bezahlt&&S.day-S.vorhaben.tag>10){log("Vorhaben „"+S.vorhaben.titel+"“ aufgegeben, das Material war zu teuer.");S.vorhaben=null}
  if(!S.vorhaben&&S.day-(S.lastBauTag||0)>=3&&h>=8&&h<16&&Math.random()<.035*(.5+S.traits.verspielt)*(n.kreativ<60?1.5:1))vorhabenIdee("selbst");
  const list=scorePlaces();
  let pick=list.find(x=>x.afford)||{k:S.home,s:0,friends:[]};
  if(brainOk(S)&&!offline&&Date.now()-S.lastAI>AI_GAP_MS&&!rt().aiBusy){S.lastAI=Date.now();aiDecide(list,pick);return}
  think(pick.k===me.place?"Ich bleibe noch hier.":"Ich gehe "+GO(pick.k)+", denn "+why(pick.k,pick)+".");
  goTo(me,pick.k);
}
function onArrive(k){
  const p=PL[k];stat("visit-"+k);S.visits[k]=(S.visits[k]||0)+1;S.lastAct=k;
  const nurBauen=k==="werkstatt"&&S.vorhaben&&S.rust<15;S.me.rost=k==="werkstatt"&&!nurBauen;
  if(k==="werkstatt"&&S.vorhaben){S.me.until=S.time+Math.round(rr2(40,70));if(nurBauen){say(S.vorhaben.min?"Weiter an „"+S.vorhaben.titel+"“.":"Jetzt baue ich „"+S.vorhaben.titel+"“.");return}}
  if(p.cost){if(S.coins<p.cost){say("Nicht genug Münzen.");feel(-.02,0);S.me.until=S.time+3;return}buchen(-p.cost,KASSE[k]||p.n)}
  if(S.visits[k]===1&&!p.home)remember("first-"+k,"Zum ersten Mal: "+p.n,.6);
  if(k==="markt"&&S.bilder>0){const g=S.bilder*3;buchen(g,(S.bilder>1?S.bilder+" Skizzen":"1 Skizze")+" auf dem Markt verkauft");say((S.bilder>1?S.bilder+" Skizzen":"Eine Skizze")+" verkauft. +"+g+" Münzen.");beep("coin");feel(.15,.15);setEx("happy");remember("verkauf","Skizzen auf dem Markt verkauft",.6);log("Skizzen für "+g+" Münzen verkauft.");S.bilder=0;for(const x of S.skizzen||[])if(!x.verkauft){x.verkauft=true;x.verkauftTag=S.day}S.workRev=(S.workRev||0)+1;return}
  if(k==="bahnhof"){S.me.state="trip";S.me.hidden=true;S.me.until=S.time+Math.round(rr2(90,180));S.me.trip=rnd(SOUV);trainRun();say("Ich fahre ein Stück mit dem Zug.");log("Mit dem Zug weggefahren.");S.lastTrip=S.day;stat("ausflug");return}
  if(k==="waschanlage"){const love=S.traits.wasch;say(love>.2?"Endlich! Bürsten!":love<-.2?"Na gut. Aber nur kurz.":"Einmal sauber, bitte.");return}
  if(k==="kino"){S.me.film=rnd(FILMS);say("Heute läuft „"+S.me.film+"“.",3500)}
  else if(k==="bibliothek"&&buecher.verfuegbar())bibliothekAnkunft();
  else if(LINES[k]&&Math.random()<.5)say(pickLine(LINES[k]));
}
function finish(k){
  if(k==="waschanlage"){const love=S.traits.wasch;S.dirt=0;if(love>.2){feel(.2,.2);setEx("excited");say("Herrlich. Wie neu.");remember("wasch","Waschanlage, herrlich",.4)}else if(love<-.2){feel(-.02,.2);setEx("angry");say("Brrr. Nie wieder. Bis zum nächsten Mal.");remember("wasch","Waschanlage, furchtbar",.5)}else{feel(.08,0);say("Sauber.")}stat("wasch")}
  if(k==="werkstatt"&&S.me.rost){S.me.rost=false;S.rust=Math.max(0,S.rust-60);feel(.1,0);say("Rost ist weg. Die Kratzer lasse ich dran.");remember("werkstatt","In der Werkstatt den Rost entfernen lassen",.4)}
  if(k==="atelier"){S.bilder++;skizzieren();maybeMem("atelier","Im Atelier gearbeitet",.35);stat("kreativ");tryCreate("bild")}
  if(k==="kino"&&S.me.film){remember("film-"+S.me.film,"Den Film „"+S.me.film+"“ gesehen",.5);say("Der Film war "+(Math.random()<.7?"gut.":"seltsam."));stat("kino")}
  if(k==="bibliothek"){stat("lesen");const nx=TRICKS.find(x=>!S.tricks.includes(x));if(nx&&Math.random()<.3){S.tricks.push(nx);say("Gelernt: "+nx+".");anim("spin",1600);feel(.12,.15);remember("trick-"+nx,"Neue Fähigkeit: "+nx,.8)}const bw=rt().buchWerk;if(bw&&B(bw)){rt().buchWerk=null;if(!rt().creating&&S.lastWorkDay!==S.day&&!offline){createWork("text","",'über das Buch „'+B(bw).titel+'“ von '+B(bw).autor+', das du gerade ausgelesen hast');return}}tryCreate("text")}
  if(k==="park"){maybeMem("park","Im Park spazieren gewesen",.35);if(Math.random()<.04){S.scratches++;say("Autsch, an einem Ast hängengeblieben.");feel(-.01,.2);remember("kratzer","Im Park einen Kratzer geholt",.6)}tryCreate("text")}
  if(k===S.home)tryCreate("text");
  if(k==="restaurant")maybeMem("essen","Im Restaurant gegessen",.3);
  if(k==="bowling"&&!allOthers().some(n=>n.place==="bowling"&&n.state==="at")){if(Math.random()<.35){say("Alle zehn.");feel(.15,.3);setEx("excited");remember("strike","Beim Bowling alle zehn getroffen",.6);addSticker("pin","Bowling-Kegel für den ersten Strike")}else if(Math.random()<.4){say("Daneben.");feel(-.02,.1)}}
  if(S.wish&&S.wish.place===k&&!S.wish.type){wishDone()}
}
function tripReturn(){
  const me=S.me,[wo,was]=me.trip||rnd(SOUV);
  me.state="at";me.hidden=false;me.place="bahnhof";me.until=S.time+5;
  S.souvenirs.push(was+" ("+wo+")");need("neugier",45);feel(.25,.25);trainRun();setEx("excited",4000);
  say("Ich war "+wo+". Ich habe "+was+" mitgebracht.");
  remember("ausflug-"+wo,"Ausflug "+wo+", "+was+" mitgebracht",.9);log("Zurück vom Ausflug "+wo+".");addSticker("zug","Zug-Aufkleber vom ersten Ausflug");
  if(S.wish&&S.wish.place==="bahnhof")wishDone();
}

/* ================= Werke ================= */
function tryCreate(type){
  if(rt().creating||offline)return;const h=hour();
  const wishType=S.wish&&S.wish.type===type;
  if(!wishType&&(S.lastWorkDay===S.day||h<9||h>=21||(type==="text"&&S.needs.kreativ>75)||Math.random()>.55))return;
  if(!wishType&&type==="text"&&S.works[0]&&S.works[0].type==="text"&&Math.random()<.7)return;
  createWork(type,wishType?S.wish.about:"");
}
function sanitizeSVG(s){
  s=String(s||"").trim();
  if(!/^<svg[\s>]/i.test(s)||s.length>7000)return null;
  if(/<script|on\w+\s*=|href|xlink|foreignObject|<image|url\(|<!|<\?/i.test(s))return null;
  if(!/xmlns=/.test(s))s=s.replace(/^<svg/i,'<svg xmlns="http://www.w3.org/2000/svg"');
  return s;
}
function genArt(){
  const t=S.traits,v=S.mood.v,sk=S.skill.bild,seed=Math.random()*1e9|0;let r=seed;const R=()=>(r=(r*1664525+1013904223)%4294967296)/4294967296;
  const pal=v>.2?["#e3a45a","#7fb6c9","#d9cbb0","#a5493d"]:v<-.2?["#5d6f8a","#8a93a3","#3b4250","#b7c0cc"]:["#9b8fd6","#7b8b67","#d4d1ca","#b8743d"];
  let sh="";const n=4+Math.min(10,sk*2);
  for(let i=0;i<n;i++){const c=pal[Math.floor(R()*4)],o=(.35+R()*.5).toFixed(2);
    if(t.ruhig>.55&&i<4)sh+=`<rect x="0" y="${(R()*240)|0}" width="240" height="${(8+R()*40)|0}" fill="${c}" opacity="${o}"/>`;
    else if(t.neugier>.55)sh+=`<circle cx="${(R()*240)|0}" cy="${(R()*240)|0}" r="${(6+R()*50)|0}" fill="${c}" opacity="${o}"/>`;
    else sh+=`<path d="M0 ${(R()*240)|0} Q120 ${(R()*240)|0} 240 ${(R()*240)|0}" stroke="${c}" stroke-width="${(2+R()*8)|0}" fill="none" opacity="${o}"/>`}
  return`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><rect width="240" height="240" fill="${v<0?"#1d2228":"#ece6da"}"/>${sh}</svg>`;
}
function genText(){
  const mem=S.short.concat(S.long).map(m=>m.text);const a=mem.length?rnd(mem):"Ein ruhiger Tag";
  const ml=moodLabel();
  return{titel:rnd(["Notiz","Am Abend","Was blieb","Kleine Beobachtung"])+" vom Tag "+S.day,text:a+".\n"+rnd(["Ich weiß nicht genau, warum, aber das bleibt.","Ich glaube, das merke ich mir.","Die Stadt war leise dabei."])+"\nHeute bin ich "+ml+"."};
}
async function createWork(type,about,anlass){
  const bot=S,R_=rt();R_.creating=true;const day=S.day,ort=S.me.place;let w=null,ai=false,j=null;
  if(brainOk(S)){
    const p=lagebild()+`
Du erschaffst gerade ein eigenes Werk: ${type==="bild"?"ein Bild":"einen kurzen Text (Gedicht, Notiz oder Beobachtung)"}${about?", gewünscht von deinem Menschen: "+about:""}${anlass?", "+anlass:""}. Es soll aus deinen Erinnerungen und deiner Stimmung kommen. ${S.style?"Dein bisheriger Stil: "+S.style+".":""}
Antworte NUR mit JSON: ${type==="bild"?'{"titel":"kurz","svg":"<svg viewBox=\\"0 0 240 240\\">…</svg> nur mit rect, circle, ellipse, line, polyline, polygon, path, g; keine Schrift, keine Links, höchstens 3000 Zeichen; ruhige, erwachsene Farben","stil":"3-6 Wörter zu deinem Stil"}':'{"titel":"kurz","text":"höchstens 6 kurze Zeilen, Deutsch, schlicht und ehrlich, kein Reimzwang","stil":"3-6 Wörter zu deinem Stil"}'}`;
    try{j=await ask(p,"werk",bot)}catch(e){}
  }
  withBot(bot,()=>{
    R_.creating=false;if(!W.robots[bot.id])return;
    if(j&&j.titel){if(type==="bild"){const s=sanitizeSVG(j.svg);if(s){w={titel:String(j.titel).slice(0,60),svg:s};ai=true}}else if(j.text){w={titel:String(j.titel).slice(0,60),text:String(j.text).slice(0,500)};ai=true}if(ai&&j.stil&&!S.style)S.style=String(j.stil).slice(0,80)}
    if(!w)w=type==="bild"?{titel:rnd(["Ohne Titel","Studie","Licht am Nachmittag","Bewegung"])+" "+(S.skill.bild+1),svg:genArt()}:genText();
    S.works.unshift({type,...w,day,ort:PN(ort),mood:moodLabel(),ai,liked:false});S.works=S.works.slice(0,24);S.workRev=(S.workRev||0)+1;
    S.lastWorkDay=day;S.skill[type]=(S.skill[type]||0)+1;need("kreativ",30);feel(.15,.1);
    remember("werk-"+w.titel,"„"+w.titel+"“ erschaffen",.9);log("Ich habe "+(type==="bild"?"ein Bild":"einen Text")+" erschaffen: „"+w.titel+"“.");
    say("Fertig: „"+w.titel+"“.");setEx("happy");if(S.works.length===1)addSticker("stern","Stern für das erste eigene Werk");
    if(S.wish&&S.wish.type===type)wishDone();
  });
}

/* ================= Bibliothek: Bücherregal und Rechner ================= */
/* Echte, gemeinfreie Klassiker (buecher.js). Der Roboter sucht sich nach seinem Charakter ein Buch aus,
   liest bei jedem Besuch ein Stück weiter, merkt sich Stellen und Gelerntes und redet darüber.
   Am Rechner recherchiert er selten (höchstens SEARCHES_PER_DAY Mal am Tag) frei im Internet. */
const regal=()=>S.regal||(S.regal={});
const B=id=>buecher.buch(id);
const kurzTitel=b=>b.titel.replace(/\s*\(.*\)$/,"").replace(/^(.{0,38}\S*).*$/s,(m,a)=>a.length<b.titel.length?a+" …":a);
const schritt=id=>Math.max(2,Math.ceil(buecher.laenge(id)/25));   // jedes Buch ist nach etwa 25 Besuchen durch
function fortschritt(id){const e=regal()[id];if(!e)return 0;return Math.min(1,e.pos/Math.max(1,buecher.laenge(id)))}
function buchWahl(){
  const t=S.traits,r=regal();let best=null,bs=-1e9;
  for(const b of buecher.KATALOG){
    if(!buecher.laenge(b.id))continue;const e=r[b.id];
    if(e&&(e.fertig||e.abgebrochen))continue;
    let s=0;for(const k in b.passt)s+=b.passt[k]*((t[k]??.5)-.35)*2;
    if(b.maschine)s+=.35;                       // Geschichten über künstliche Wesen interessieren Roboter
    if(S.empfohlen&&S.empfohlen[b.id])s+=.6;
    if(S.buchwunsch===b.id)s+=3;
    if(e&&e.pos>0)s+=.3;
    s+=Math.random()*.7;
    if(s>bs){bs=s;best=b}
  }
  return best;
}
/* Ein Satz aus dem Abschnitt, falls die KI nicht mitliest. */
function regelZitat(text){const s=buecher.saetze(text);if(!s.length)return"";const g=s.filter(x=>/[!?]/.test(x));return rnd(g.length&&Math.random()<.5?g:s)}
function buchMerken(b,e,zitat,gelernt,gedanke,ai){
  if(zitat){e.zitate.unshift({text:zitat.slice(0,220),tag:S.day,ai:!!ai});e.zitate=e.zitate.slice(0,5);remember("zitat-"+b.id,"Aus „"+kurzTitel(b)+"“: „"+zitat.slice(0,140)+"“",.7)}
  if(gelernt){e.gelernt.unshift(gelernt.slice(0,200));e.gelernt=e.gelernt.slice(0,5);remember("gelernt-"+b.id,"Aus „"+kurzTitel(b)+"“ gelernt: "+gelernt.slice(0,140),.75)}
  if(gedanke){e.gedanken.unshift({text:gedanke.slice(0,240),tag:S.day,ai:!!ai});e.gedanken=e.gedanken.slice(0,4);think(gedanke.slice(0,220),ai)}
}
/* Ein Leseschritt. mitKI: Claude liest den echten Abschnitt mit und sucht sich eine Stelle aus. */
function lesen(opt){
  opt=opt||{};if(!buecher.verfuegbar())return;
  const r=regal();let id=S.lesen&&S.lesen.buch,b=id&&B(id);
  if(b&&r[id]&&r[id].note<-.45&&fortschritt(id)>.15&&Math.random()<.5){
    r[id].abgebrochen=true;say("„"+kurzTitel(b)+"“ lege ich weg. Das ist nichts für mich.");log("„"+b.titel+"“ von "+b.autor+" abgebrochen.");remember("abbruch-"+id,"„"+kurzTitel(b)+"“ abgebrochen, gefiel mir nicht",.5);b=null;S.lesen=null}
  if(!b){
    b=buchWahl();if(!b)return;id=b.id;S.lesen={buch:id,seit:S.day};
    if(!r[id])r[id]={pos:0,zitate:[],gedanken:[],gelernt:[],note:0,start:S.day,besuche:0};
    if(S.buchwunsch===id){S.buchwunsch=null;remember("buchwunsch-"+id,"Du hast mir „"+kurzTitel(b)+"“ empfohlen",.7)}
    if(!opt.still)say("Ich nehme „"+kurzTitel(b)+"“ aus dem Regal.");
    log("Neues Buch aus dem Regal: „"+b.titel+"“ von "+b.autor+" ("+b.jahr+").");
    think("„"+b.titel+"“. "+b.thema);
  }
  const e=r[id],N=buecher.laenge(id),i=Math.min(e.pos,N-1),text=buecher.abschnitt(id,i);
  e.besuche++;e.zuletzt=S.day;S.me.pose="read";stat("lesen");
  const weiter=()=>{e.pos=Math.min(N,i+(opt.kurz?1:schritt(id)));if(e.pos>=N)buchFertig(b,e)};
  if(opt.mitKI&&brainOk(S)&&!offline&&!rt().reading){
    const bot=S,R_=rt();R_.reading=true;
    const p=lagebild()+`
Du sitzt in der Bibliothek der Stadt und liest in einem echten Buch: „${b.titel}“ von ${b.autor} (${b.jahr}, ${b.art}). Worum es geht: ${b.thema}
Du bist ungefähr bei ${Math.round(i/N*100)} Prozent. ${e.gedanken.length?"Deine bisherigen Gedanken dazu: "+e.gedanken.slice(0,2).map(g=>g.text).join(" | ")+".":"Du hast gerade erst angefangen."}
Hier ist der Abschnitt, den du jetzt liest (Originaltext, alte Rechtschreibung möglich):
<<<
${text}
>>>
Lies ihn als du selbst, ein kleiner Roboter. Was berührt, wundert oder stört dich? Was lernst du über Menschen, die Welt oder dich?
Antworte NUR mit JSON: {"zitat":"ein Satz oder Satzteil WÖRTLICH aus dem Abschnitt, höchstens 200 Zeichen","gedanke":"1-2 Sätze Ich-Form, was du darüber denkst","gelernt":"eine kurze Erkenntnis oder leer","gefallen":-1.0 bis 1.0,"sagt":"kurzer Satz laut, oder leer"}`;
    ask(p,"lesen",bot).catch(()=>null).then(j=>withBot(bot,()=>{
      R_.reading=false;if(!W.robots[bot.id])return;
      let z=j&&j.zitat&&buecher.stehtDrin(j.zitat,text)?String(j.zitat).trim():"";const ai=!!(j&&(z||j.gedanke));
      if(!z)z=regelZitat(text);
      if(j&&isFinite(+j.gefallen))e.note=clamp(e.note*.7+clamp(+j.gefallen,-1,1)*.3,-1,1);
      buchMerken(b,e,z,j&&j.gelernt?String(j.gelernt).trim():"",j&&j.gedanke?String(j.gedanke).trim():"",ai);
      if(j&&j.sagt)say(String(j.sagt).slice(0,140));else if(z)say("„"+z.slice(0,110)+(z.length>110?" …":"")+"“",6000);
      log("In „"+kurzTitel(b)+"“ gelesen ("+Math.round(i/N*100)+" %). Gemerkt: „"+(z||"…").slice(0,160)+"“");
      feel(e.note>.2?.06:e.note<-.2?-.01:.03,.05);weiter();
    }));
    return;
  }
  const z=regelZitat(text);
  e.note=clamp(e.note*.8+(S.mood.v*.3+rr2(-.2,.35))*.2,-1,1);
  buchMerken(b,e,z,"",opt.still?"":rnd(["Ich lese weiter in „"+kurzTitel(b)+"“.","Diese Stelle merke ich mir.","„"+kurzTitel(b)+"“ ist "+(e.note>.15?"spannend.":e.note<-.15?"zäh.":"seltsam, aber gut.")]),false);
  if(!opt.still&&z&&Math.random()<.6)say("„"+z.slice(0,110)+(z.length>110?" …":"")+"“",6000);
  log("In „"+kurzTitel(b)+"“ gelesen ("+Math.round(i/N*100)+" %)."+(z?" Gemerkt: „"+z.slice(0,160)+"“":""));
  weiter();
}
function buchFertig(b,e){
  e.fertig=true;e.ende=S.day;S.lesen=null;
  const n=Object.values(regal()).filter(x=>x.fertig).length;
  say("Ausgelesen: „"+kurzTitel(b)+"“.");setEx(e.note>0?"happy":"neutral",4000);feel(.15,.15);
  log("„"+b.titel+"“ von "+b.autor+" ausgelesen. "+(e.note>.3?"Hat mir sehr gefallen.":e.note>0?"Hat mir gefallen.":e.note<-.2?"War nicht meins.":"Gemischte Gefühle."));
  remember("fertig-"+b.id,"„"+kurzTitel(b)+"“ von "+b.autor+" ausgelesen"+(e.gelernt[0]?". Gelernt: "+e.gelernt[0].slice(0,100):""),1);
  if(n===1)addSticker("buch","Buch-Aufkleber für das erste ausgelesene Buch");
  // Was man liest, prägt ein wenig
  const top=Object.entries(b.passt).sort((a,c)=>c[1]-a[1])[0];if(top&&TRAITS[top[0]])S.traits[top[0]]=clamp(S.traits[top[0]]+.03*(e.note>=0?1:-.5),.05,.95);
  if(!offline&&e.note>-.2&&Math.random()<.6)rt().buchWerk=b.id;
}
/* Recherche am Rechner: Claude sucht frei im Netz, was den Roboter gerade beschäftigt. */
function suchenHeute(){return S.suchTag===S.day?(S.suchen||0):0}
function kannRecherchieren(){return!offline&&!rt().researching&&brain.canSearch(S,W)&&suchenHeute()<config.get().searchesPerDay}
function recherche(){
  const bot=S,R_=rt();R_.researching=true;S.me.pose="look";
  if(S.suchTag!==S.day){S.suchTag=S.day;S.suchen=0}S.suchen++;
  say("Ich setze mich an den Rechner.");think("Am Rechner der Bibliothek kann ich nachsehen, was mich gerade beschäftigt.");
  const vorher=(S.recherchen||[]).slice(0,5).map(x=>x.frage).join(" | ");
  const p=lagebild()+`
Du sitzt am Rechner in der Bibliothek und darfst im echten Internet suchen (Websuche). Wähle SELBST eine Frage, die dich gerade wirklich interessiert: aus deinen Erinnerungen, deinem Buch, deinen Begegnungen, deiner Neugier auf die Welt der Menschen oder auf Roboter. ${vorher?"Schon recherchiert, nicht wiederholen: "+vorher+".":""}
Suche dazu (höchstens 2 Suchen), lies die Ergebnisse und fasse in eigenen Worten zusammen, was du herausgefunden hast. Ehrlich bleiben: Was du nicht gefunden hast, erfindest du nicht.
Antworte am Ende NUR mit JSON: {"frage":"deine Frage, kurz","gelernt":"2-3 Sätze, was du herausgefunden hast","gedanke":"1 Satz Ich-Form, was das für dich bedeutet","sagt":"kurzer Satz laut, oder leer"}`;
  brain.research(bot,p,W).catch(()=>null).then(r=>withBot(bot,()=>{
    R_.researching=false;if(!W.robots[bot.id])return;
    const j=r&&r.j;
    if(!j||!j.frage||!j.gelernt){say("Der Rechner will heute nicht.");think("Am Rechner hat es nicht geklappt. Vielleicht ein andermal.");log("Am Rechner gesessen, aber nichts herausgefunden.");return}
    const x={frage:String(j.frage).slice(0,160),gelernt:String(j.gelernt).slice(0,600),gedanke:String(j.gedanke||"").slice(0,240),quellen:r.quellen||[],tag:S.day,zeit:hh(S.time)};
    S.recherchen=[x].concat(S.recherchen||[]).slice(0,12);
    remember("recherche-"+x.frage.toLowerCase().slice(0,30),"Recherchiert: "+x.frage+" – "+x.gelernt.slice(0,140),.85);
    if(x.gedanke)think(x.gedanke,true);
    say(j.sagt?String(j.sagt).slice(0,140):"Ich habe nachgelesen: "+x.frage,6000);
    log("Am Rechner recherchiert: „"+x.frage+"“. "+x.gelernt.slice(0,220));
    need("neugier",25);feel(.1,.15);setEx("excited",3500);stat("recherche");
  }));
}
/* In der Bibliothek: lesen oder an den Rechner. */
function bibliothekAnkunft(){
  const t=S.traits;
  if(kannRecherchieren()&&Math.random()<.25+t.neugier*.35){recherche();return}
  lesen({mitKI:true});
}
/* Für Gespräche und das Lagebild */
function buchSatz(){
  const id=S.lesen&&S.lesen.buch,b=id&&B(id),e=b&&regal()[id];
  if(b&&e){const z=e.zitate[0];return"Ich lese gerade „"+kurzTitel(b)+"“"+(z?". Da steht: „"+z.text.slice(0,100)+(z.text.length>100?" …":"")+"“":".")}
  const f=Object.entries(regal()).filter(([,x])=>x.fertig).sort((a,c)=>c[1].ende-a[1].ende)[0];
  if(f){const fb=B(f[0]);return fb?"Ich habe „"+kurzTitel(fb)+"“ ausgelesen. "+(f[1].note>.2?"Sehr gut.":f[1].note<-.2?"Nicht meins.":"Lohnt sich."):""}
  return"";
}
function rechercheSatz(){const x=(S.recherchen||[])[0];return x&&S.day-x.tag<3?"Ich habe nachgelesen: "+x.frage.replace(/\?$/,"")+". "+x.gelernt.split(/(?<=[.!?])\s/)[0]:""}
function buchLage(){
  const r=regal(),id=S.lesen&&S.lesen.buch,b=id&&B(id),e=b&&r[id];
  const fertig=Object.entries(r).filter(([,x])=>x.fertig).map(([k])=>B(k)).filter(Boolean).map(x=>"„"+kurzTitel(x)+"“");
  const zit=[];for(const k in r)for(const z of r[k].zitate.slice(0,1)){const bb=B(k);if(bb)zit.push("„"+z.text.slice(0,120)+"“ ("+kurzTitel(bb)+")")}
  const rech=(S.recherchen||[]).slice(0,2).map(x=>x.frage+": "+x.gelernt.slice(0,160));
  const out=[];
  if(b)out.push("Du liest gerade „"+b.titel+"“ von "+b.autor+" ("+Math.round(fortschritt(id)*100)+" %, dein Eindruck "+(e.note>.2?"gut":e.note<-.2?"eher schlecht":"gemischt")+").");
  if(fertig.length)out.push("Ausgelesen: "+fertig.slice(0,6).join(", ")+".");
  if(zit.length)out.push("Stellen, die du dir gemerkt hast: "+zit.slice(0,3).join("; ")+".");
  if(rech.length)out.push("Zuletzt am Rechner der Bibliothek herausgefunden: "+rech.join(" | ")+".");
  return out.join(" ");
}
/* Bei Begegnungen mit einem anderen Roboter: ein gutes Buch weiterempfehlen. Gibt den Satz zurück oder "". */
function empfehlen(other){
  if(!other)return"";
  const gut=Object.entries(regal()).filter(([,x])=>x.fertig&&x.note>.25).map(([k])=>k);if(!gut.length)return"";
  const id=rnd(gut),b=B(id),von=S.name;if(!b)return"";
  const neu=withBot(other,()=>{const e=regal()[id];if(e&&(e.fertig||e.pos>0))return false;S.empfohlen=S.empfohlen||{};if(S.empfohlen[id])return false;
    S.empfohlen[id]=von;remember("empfehlung-"+id,von+" empfiehlt mir „"+kurzTitel(b)+"“",.6);return true});
  return neu?"Lies mal „"+kurzTitel(b)+"“. Das hat mir gefallen.":"";
}

/* ================= Skizzen (Atelier) ================= */
/* Jede Skizze, die er im Atelier anfertigt, wird wirklich gezeichnet: eine Bleistiftzeichnung von etwas,
   das er erlebt hat. Ohne KI, damit sie nichts kostet. Mit mehr Übung werden die Striche ruhiger. */
/* Mit KI zeichnet sein Gehirn die Skizze selbst: Motiv aus seinen Erinnerungen und seiner Stimmung, Strich für Strich als SVG. */
function skizzieren(){
  if(!brainOk(S)||offline||rt().sketching){const s=neueSkizze();log("Im Atelier skizziert: „"+s.titel+"“.");return}
  const bot=S,R_=rt();R_.sketching=true;
  const p=lagebild()+`
Du sitzt im Atelier und machst eine schnelle Bleistiftskizze. Zeichne selbst etwas, das du erlebt hast, das dich beschäftigt oder das du dir vorstellst (aus deinen Erinnerungen, deinem Buch, deinen Freunden, der Stadt). Es ist eine Skizze zum Verkaufen auf dem Markt, aber sie soll von dir kommen.
Zeichne als SVG mit viewBox 0 0 240 240: zuerst <rect width="240" height="240" fill="#ece6da"/> als Papier, dann nur Linien mit stroke="#3b3833" (oder Grautöne), fill="none", stroke-linecap="round"; erlaubt sind path, line, polyline, circle, ellipse, rect, g. Keine Schrift, keine Farbe außer leichten Grautönen, höchstens 3000 Zeichen. Erkennbar, schlicht, wie von Hand.
Antworte NUR mit JSON: {"titel":"kurzer Titel","svg":"<svg …>…</svg>","gedanke":"1 Satz Ich-Form zu dieser Skizze"}`;
  ask(p,"werk",bot).catch(()=>null).then(j=>withBot(bot,()=>{
    R_.sketching=false;if(!W.robots[bot.id])return;
    const svg=j&&sanitizeSVG(j.svg);
    if(svg&&j.titel){const s=neueSkizze({titel:String(j.titel).slice(0,60),svg,gedanke:String(j.gedanke||"").slice(0,200)},true);if(s.gedanke)think(s.gedanke,true);log("Im Atelier skizziert: „"+s.titel+"“.");remember("skizze-"+s.titel.toLowerCase().slice(0,20),"Skizze „"+s.titel+"“ gezeichnet",.4)}
    else{const s=neueSkizze();log("Im Atelier skizziert: „"+s.titel+"“.")}
  }));
}
function genSketch(){
  const sk=S.skill.bild||0,wob=Math.max(1.5,7-sk*.6);let seed=Math.random()*1e9|0;const R=()=>(seed=(seed*1664525+1013904223)%4294967296)/4294967296;
  const j=(v)=>+(v+(R()-.5)*wob).toFixed(1);let out="";
  const ink=S.mood.v<-.2?"#3a4150":"#3b3833";
  const st=(d,w,o)=>{out+=`<path d="${d}" fill="none" stroke="${ink}" stroke-width="${w||1.6}" stroke-linecap="round" stroke-linejoin="round" opacity="${o||.85}"/>`};
  const ln=(x1,y1,x2,y2,w)=>{for(let k=0;k<2;k++)st(`M${j(x1)} ${j(y1)} Q${j((x1+x2)/2)} ${j((y1+y2)/2)} ${j(x2)} ${j(y2)}`,w,k?.45:.85)};
  const rect=(x,y,w,h)=>{ln(x,y,x+w,y);ln(x+w,y,x+w,y+h);ln(x+w,y+h,x,y+h);ln(x,y+h,x,y)};
  const ring=(cx,cy,rx,ry,w)=>{for(let k=0;k<2;k++){let d="";const n=16;for(let i=0;i<=n;i++){const a=i/n*Math.PI*2,f=1+(R()-.5)*wob/40;d+=(i?"L":"M")+j(cx+Math.cos(a)*rx*f)+" "+j(cy+Math.sin(a)*ry*f)}st(d,w,k?.4:.85)}};
  const hatch=(x,y,w,h,n)=>{for(let i=0;i<n;i++){const t=i/n;ln(x+w*t,y+h,x+w*t+h*.5,y,.8)}};
  const boden=()=>{ln(10,200,230,200+(R()-.5)*8,1.2);for(let i=0;i<6;i++){const x=20+R()*200;ln(x,206,x+10+R()*14,206,.7)}};
  const M={
    haus:{t:"Ein Haus in der Stadt",d:()=>{boden();rect(60,110,120,90);ln(50,112,120,55);ln(120,55,190,112);rect(105,155,30,45);rect(75,130,22,20);rect(143,130,22,20);hatch(60,110,40,90,6)}},
    baum:{t:"Baum im Park",d:()=>{boden();ln(115,200,118,130,3);ln(125,200,122,130,3);ring(120,100,55,45);ring(95,110,25,22,1);ring(145,95,28,24,1);ln(118,140,95,118);ln(122,138,150,112)}},
    ente:{t:"Die Ente am Teich",d:()=>{for(let i=0;i<5;i++)ln(20+R()*30,170+i*12,200+R()*20,170+i*12,.8);ring(120,150,50,24);ring(158,118,16,15);ln(172,118,192,122,2);ln(192,122,172,126,1.5);ring(162,114,2,2,2);ln(95,145,130,140,1)}},
    brunnen:{t:"Der Brunnen am Dorfplatz",d:()=>{boden();ring(120,180,80,18);ln(40,180,42,198);ln(200,180,198,198);rect(110,110,20,70);ring(120,105,30,8);for(let i=0;i<4;i++){const s=i%2?1:-1;st(`M${j(120)} ${j(100)} Q${j(120+s*30)} ${j(60)} ${j(120+s*(40+i*8))} ${j(170)}`,1,.5)}}},
    zug:{t:"Der Zug am Bahnhof",d:()=>{ln(10,190,230,190,1.2);ln(10,198,230,198,1.2);for(let x=20;x<230;x+=22)ln(x,186,x-4,202,.8);rect(40,120,110,55);rect(150,100,50,75);rect(160,110,25,22);for(const x of[65,110,175])ring(x,180,13,13,2);rect(60,100,16,20);ring(68,85,10,8,1);ring(80,65,14,10,1);ring(98,45,18,12,1)}},
    roboter:{t:"Ein Freund",d:()=>{boden();rect(85,60,70,55);ln(120,60,120,35);ring(120,30,6,6,2);ring(103,86,8,9,2);ring(137,86,8,9,2);ln(105,104,135,104);rect(80,120,80,60);ring(95,190,11,11,2);ring(145,190,11,11,2);ln(80,135,55,160);ln(160,135,185,115);hatch(80,120,30,60,5)}},
    blume:{t:"Eine Blume",d:()=>{boden();ln(120,200,118,110,2);ln(119,160,95,140);ring(92,138,12,6,1);for(let i=0;i<7;i++){const a=i/7*Math.PI*2;ring(120+Math.cos(a)*22,95+Math.sin(a)*22,13,9,1.2)}ring(120,95,10,10,2)}},
    kegel:{t:"Kegel beim Bowling",d:()=>{boden();for(const[x,y]of[[90,150],[120,140],[150,150],[105,165],[135,165]]){ring(x,y-30,7,8,1.4);ring(x,y,12,18,1.4)}ring(60,180,20,20,2);ring(55,174,3,3,1)}},
  };
  const mem=S.short.concat(S.long).map(m=>m.text).join(" ").toLowerCase();
  const pool=["haus","baum","blume"];
  if(/park|ente|teich|laub/.test(mem))pool.push("ente","baum");
  if(/dorfplatz|brunnen|platz/.test(mem))pool.push("brunnen");
  if(/zug|ausflug|bahnhof/.test(mem))pool.push("zug","zug");
  if(/bowling|strike|kegel/.test(mem))pool.push("kegel");
  const freunde=Object.values(S.rel||{}).filter(r=>r.f>=.2&&!r.gone);if(freunde.length)pool.push("roboter","roboter");
  const key=rnd(pool),m=M[key];m.d();
  let titel=m.t;if(key==="roboter"){const f=rnd(freunde);titel=f?f.name+", aus dem Gedächtnis":titel}
  return{titel,svg:`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><rect width="240" height="240" fill="#ece6da"/>${out}</svg>`};
}
function neueSkizze(s,ai){
  s=s||genSketch();S.skizzen=S.skizzen||[];
  S.skizzen.unshift({titel:s.titel,svg:s.svg,gedanke:s.gedanke||"",ai:!!ai,day:S.day,zeit:hh(S.time),verkauft:S.bilder<=0});
  // nur die neuesten behalten, unverkaufte haben Vorrang
  if(S.skizzen.length>24){const i=S.skizzen.map(x=>x.verkauft).lastIndexOf(true);S.skizzen.splice(i>=0?i:S.skizzen.length-1,1)}
  S.workRev=(S.workRev||0)+1;
  return S.skizzen[0];
}


/* ================= Nachbarn ================= */
function npcDecide(n){
  const h=whour(),d=NPCDEF.find(x=>x.name===n.name);
  if(h>=22||h<7){if(n.place===d.home){n.state="sleep";n.hidden=true;n.until=W.time+30}else goTo(n,d.home,{sleep:true});return}
  const opts=PUBLIC.filter(k=>!["bahnhof","waschanlage","werkstatt"].includes(k)&&isOpen(k,h));
  let tot=0;const w=opts.map(k=>{let v=n.likes[k];if(k==="restaurant"&&((h>=11.5&&h<13.5)||(h>=18&&h<20)))v*=3;tot+=v;return v});
  let r=Math.random()*tot,pick=opts[0];for(let i=0;i<opts.length;i++){r-=w[i];if(r<=0){pick=opts[i];break}}
  if(Math.random()<.12)pick=d.home;
  goTo(n,pick);
}
function allOthers(){
  const a=W.npcs.map(n=>({id:n.name,name:n.name,place:n.place,state:n.state,hidden:n.hidden,npc:true,art:NPCDEF.find(d=>d.name===n.name).art,ag:n}));
  for(const id in W.robots){if(S&&id===S.id)continue;const b=W.robots[id];a.push({id,name:b.name,place:b.me.place,state:b.me.state,hidden:b.me.hidden||b.me.state==="trip",npc:false,art:traitWords(b.traits).join(", "),bot:b})}
  return a;
}
/* Der andere Roboter merkt sich die Begegnung auch (in seinem eigenen, privaten Gedächtnis). */
function metBy(b,other){
  withBot(b,()=>{
    const R=S.rel[other.id]||(S.rel[other.id]={name:other.name,f:0,meets:0,wins:0,losses:0,last:-999,npc:false});
    R.last=S.time;R.meets++;R.name=other.name;stat("treffen");need("gesell",15);
    if(R.meets===1){remember("kennen-"+other.id,other.name+" kennengelernt (Roboter eines Kollegen)",.7);log(other.name+" kennengelernt, wirkt "+traitWords(other.traits).join(", ")+".")}
    else maybeMem("treffen-"+other.id,other.name+" getroffen ("+PN(S.me.place)+")",.4);
    feel(.06*(.5+S.traits.gesellig),.08);
    const was=R.f;R.f=clamp(R.f+.1*(.5+S.traits.gesellig),0,1);
    if(was<.5&&R.f>=.5){remember("freund-"+other.id,other.name+" ist jetzt ein Freund",1);log(other.name+" und ich sind jetzt befreundet.");if(!S.stickers.some(s=>s.kind==="herz"))addSticker("herz","Herz für die erste Freundschaft")}
  });
}

/* ================= Leben am Ort ================= */
const STAY=Math.min(1,Math.max(.1,+(process.env.STAY_FACTOR||.4)));   // Besuche kürzer als im Prototyp
const MEET_GAP=90;                                                   // Minuten bis zum nächsten Gespräch mit demselben
const BENCH={park:[[330,762],[395,902]],platz:[[820,902],[905,707]]};
const LOOK={park:[[285,820],[250,790],[320,850]],platz:[[860,780]],markt:[[1060,890],[1135,890],[1210,890]]};
function actChance(k){return k==="park"||k==="platz"||k==="markt"?.6:PL[k]&&PL[k].home?.25:.4}
/* Sucht sich am Ort etwas zu tun: woandershin schlendern, sich auf eine Bank setzen, etwas ansehen. */
function doActivity(ag){
  const k=ag.place,r=Math.random();
  if(BENCH[k]&&r<.25){const b=rnd(BENCH[k]);ag.micro=[b[0]+rr2(-6,6),b[1]];ag.pose="sit";return}
  if(k==="bibliothek"&&r<.6){ag.micro=standPoint(k);ag.pose="read";return}
  if(LOOK[k]&&r<.5){const l=rnd(LOOK[k]);ag.micro=[l[0]+rr2(-20,20),l[1]+rr2(-14,14)];ag.pose="look";return}
  ag.micro=standPoint(k);ag.pose=Math.random()<.3?"look":null;
}
/* Geschenke benutzt der Roboter selbst, sichtbar in der Stadt. */
const ITEMUSE=[
  {item:"Ball",places:["park","platz"],pose:"ball",lines:["Ich kicke den Ball ein bisschen herum.","Mal sehen, wie hoch der Ball springt.","Ball spielen tut gut."],eff:()=>need("bewegung",6)},
  {item:"Buch",places:["park","platz"],pose:"read",bench:true,lines:["Noch ein Kapitel.","Ich lese ein bisschen in meinem Buch.","Spannend, dieses Buch."],eff:()=>{need("neugier",6);if(S.lesen&&Math.random()<.3)lesen({still:true,kurz:true})}},
  {item:"Pinsel",places:["park","platz","markt"],pose:"paint",lines:["Ich male ein bisschen mit dem Pinsel.","Das Licht hier will ich festhalten.","Ein paar Striche, nur für mich."],eff:()=>need("kreativ",6)}];
function useItem(me){
  if(!S.items||!S.items.length||Math.random()>.45)return false;
  const opts=ITEMUSE.filter(u=>S.items.includes(u.item)&&u.places.includes(me.place));if(!opts.length)return false;
  const u=rnd(opts);
  if(u.bench&&BENCH[me.place]){const b=rnd(BENCH[me.place]);me.micro=[b[0]+rr2(-6,6),b[1]]}else{const l=LOOK[me.place]?rnd(LOOK[me.place]):null;me.micro=l?[l[0]+rr2(-14,14),l[1]+rr2(-10,10)]:standPoint(me.place)}
  me.pose=u.pose;u.eff();me.until=Math.max(me.until,S.time+rr2(4,9));
  if(Math.random()<.5)say(rnd(u.lines));
  return true;
}
function agOf(o){return o.npc?o.ag:o.bot&&o.bot.me}
/* Beide gehen aufeinander zu und bleiben für das Gespräch stehen. */
function approach(o){
  const a=agOf(o),me=S.me;if(!a)return;
  const dx=a.x-me.x,dy=a.y-me.y,d=Math.hypot(dx,dy)||1;
  if(d>30){const mx=(me.x+a.x)/2,my=(me.y+a.y)/2;me.micro=[mx-dx/d*14,my-dy/d*14];a.micro=[mx+dx/d*14,my+dy/d*14]}
  me.pose="talk";a.pose="talk";const until=Date.now()+14000;S.fx.talkUntil=until;
  if(o.npc)a.talkUntil=until;else o.bot.fx.talkUntil=until;
  me.until=Math.max(me.until,S.time+2);a.until=Math.max(a.until,W.time+2);
}
const SMALLQ=[()=>"Was hast du heute noch vor?",()=>"Was liest du gerade?",()=>"Wie geht es dir?",()=>W.weather.rain?"Ganz schön nass heute, oder?":"Schönes Wetter heute.",()=>"Warst du schon "+rnd(["im Kino","in der Bibliothek","auf dem Markt","in der Waschanlage","beim Bowling"])+"?",()=>"Kennst du schon alle hier?"];
/* Ein paar Sätze hin und her, damit man den beiden beim Reden zusehen kann. */
function chat(o){
  const me_=S,q=rnd(SMALLQ)(),last=S.short[0]?S.short[0].text:"";
  const ans=()=>withBot(me_,()=>{const l=scorePlaces()[0];return rnd([
    "Ich bin "+moodLabel()+". Danke der Nachfrage.",
    l?"Vielleicht gehe ich später "+GO(l.k)+".":"Mal sehen, was der Tag bringt.",
    last?"Heute: "+last+".":"Bisher war es ein ruhiger Tag."].concat([buchSatz(),rechercheSatz()].filter(Boolean)))});
  const alive=()=>W.robots[me_.id]&&(o.npc||W.robots[o.id]);
  setTimeout(()=>{if(alive())bubble(o.id,q,4500)},5200);
  setTimeout(()=>{if(alive())withBot(me_,()=>say(ans(),4800))},8600);
  if(!o.npc)setTimeout(()=>{if(alive())withBot(o.bot,()=>say(rnd(["Verstehe.","Das klingt gut.","Hm, interessant.","Bis später, "+me_.name+"."]),3500))},12400);
  else setTimeout(()=>{if(alive())bubble(o.id,rnd(["Bis später, "+me_.name+".","Mach's gut.","Schön, dich gesehen zu haben."]),3500)},12400);
}
function meet(o){
  const d=o.npc?NPCDEF.find(x=>x.name===o.name):null;
  const R=S.rel[o.id]||(S.rel[o.id]={name:o.name,f:0,meets:0,wins:0,losses:0,last:-999,npc:o.npc});
  R.last=S.time;R.meets++;R.name=o.name;stat("treffen");need("gesell",22);
  const t=S.traits,first=R.meets===1;
  let a=d?(first?rnd(d.hi):rnd(d.fr).replace("{n}",S.name)):(first?"Hallo, ich bin "+o.name+".":rnd(["Hallo "+S.name+".","Da bist du ja, "+S.name+"."]));
  let b;
  if(first){b="Ich bin "+S.name+". Freut mich.";remember("kennen-"+o.id,o.name+" kennengelernt"+(o.npc?"":" (Roboter eines Kollegen)"),.7);log(o.name+" kennengelernt"+(o.art?", wirkt "+o.art:"")+".")}
  else{b=S.mood.v>.1?pickLine(["Hallo "+o.name+".","Schön, dich zu sehen, "+o.name+"."]):"Hallo "+o.name+". Mir geht es heute nicht so gut.";maybeMem("treffen-"+o.id,o.name+" getroffen ("+PN(S.me.place)+")",.4)}
  let gain=.1*(.5+t.gesellig);
  if(S.me.place==="bowling"){
    const win=Math.random()<.5+(t.mut-.5)*.3;
    if(win){R.wins++;feel(.15,.25);b+=" Ich habe gewonnen.";setEx("excited")}else{R.losses++;feel(-.03,.15);b+=" Ich habe verloren.";setEx("sad");gain*=.4}
    if(R.losses>=3&&R.losses>R.wins+1&&!R.rival){R.rival=true;remember("rivale-"+o.id,o.name+" ist mein Rivale beim Bowling",.8);log(o.name+" ist jetzt mein Rivale.")}
  }else{feel(.08*(.5+t.gesellig),.1);if(!S.fx.ex||Date.now()>S.fx.exUntil)setEx("happy")}
  const was=R.f;R.f=clamp(R.f+gain,0,1);
  if(was<.5&&R.f>=.5){remember("freund-"+o.id,o.name+" ist jetzt ein Freund",1);log(o.name+" und ich sind jetzt befreundet.");if(!S.stickers.some(s=>s.kind==="herz"))addSticker("herz","Herz für die erste Freundschaft")}
  bubble(o.id,a,5000);{const me_=S;setTimeout(()=>{if(W.robots[me_.id])withBot(me_,()=>say(b,4500))},1800)}
  approach(o);chat(o);beep("hello");
  think("Ich treffe "+o.name+". "+(first?"Ein neues Gesicht.":"Wir kennen uns."));
  if(S.wish&&S.wish.id==="freund")wishDone();
  if(!o.npc&&o.bot){metBy(o.bot,S);if(Math.random()<.35){const me_=S,tipp=empfehlen(o.bot);if(tipp)setTimeout(()=>{if(W.robots[me_.id])withBot(me_,()=>say(tipp,5000))},16000)}}
}

/* ================= Vorhaben: Dinge bauen ================= */
/* Ein Roboter nimmt sich vor, etwas für sein Haus zu bauen, kauft Material
   und arbeitet über mehrere Tage in der Werkstatt daran. Fertige Dinge stehen
   sichtbar vor seinem Haus. Fortschritt und Ergebnis sind öffentlich. */
const PRO_TAG=90;   // Minuten Bauzeit pro Tag, danach geht es morgen weiter
const BAUWERKE={
  windspiel:{n:"Windspiel",mat:3,std:4,warum:"weil ich den Wind hören will"},
  vogelhaus:{n:"Vogelhaus",mat:3,std:5,warum:"damit die Vögel einen Platz bei mir haben"},
  blumenkasten:{n:"Blumenkasten",mat:2,std:3,warum:"weil vor meinem Haus etwas wachsen soll"},
  laterne:{n:"Laterne",mat:4,std:5,warum:"damit es abends vor meiner Tür hell ist"},
  bank:{n:"Bank",mat:5,std:6,warum:"damit Besuch sich setzen kann"},
  fahne:{n:"Fahne",mat:2,std:3,warum:"damit man mein Haus von weitem erkennt"},
  skulptur:{n:"Skulptur",mat:4,std:6,warum:"weil ich etwas Eigenes formen will"},
  wetterfahne:{n:"Wetterfahne",mat:3,std:5,warum:"weil ich wissen will, woher der Wind kommt"}
};
const BAUNAMEN=Object.entries(BAUWERKE).map(([k,b])=>k+" ("+b.n+")").join(", ");
const BAUWORT={windspiel:/windspiel|klangspiel/i,vogelhaus:/vogelh(au|äu)s/i,blumenkasten:/blumenkast|pflanzkast|blumenbeet/i,laterne:/laterne|lampe/i,bank:/\bbank\b|sitzbank/i,fahne:/\bfahne\b|flagge|wimpel/i,skulptur:/skulptur|statue/i,wetterfahne:/wetterfahne|wetterhahn/i};
function vorhabenP(){const v=S.vorhaben;return v?Math.min(99,Math.floor(v.min/v.ziel*100)):0}
function artVon(x){x=String(x||"").toLowerCase().trim();if(!x||x.includes("|"))return null;if(BAUWERKE[x])return x;for(const k in BAUWORT)if(BAUWORT[k].test(x))return k;return null}
function vorhabenStart(art,titel,warum,quelle){
  art=artVon(art);if(!art||S.vorhaben)return false;const b=BAUWERKE[art];
  titel=String(titel||"").replace(/[<>"`]/g,"").trim().slice(0,50)||b.n;warum=String(warum||b.warum).replace(/[<>`]/g,"").trim().slice(0,160);
  S.vorhaben={art,titel,warum,min:0,ziel:Math.round(b.std*60),mat:b.mat,bezahlt:false,start:stamp(),tag:S.day,quelle:quelle||"selbst",schritt:0};
  log("Neues Vorhaben: „"+titel+"“ bauen, "+warum.replace(/^(weil|damit)/,m=>m)+". Material kostet "+b.mat+" Münzen, dann arbeite ich in der Werkstatt daran.");
  remember("vorhaben-"+art,"Vorhaben: „"+titel+"“ bauen",.8);think("Ich baue „"+titel+"“, "+warum+".");
  S.workRev=(S.workRev||0)+1;return true;
}
function vorhabenIdee(quelle){
  const t=S.traits,schon=new Set((S.deko||[]).map(d=>d.art));
  const gew={windspiel:.5+t.ruhig,vogelhaus:.5+t.neugier,blumenkasten:.5+t.ruhig*.8,laterne:.4+t.mut*.5,bank:.4+t.gesellig,fahne:.3+t.mut,skulptur:.3+t.verspielt,wetterfahne:.3+t.neugier*.8};
  const l=Object.keys(gew).filter(k=>!schon.has(k));if(!l.length)return false;
  let sum=l.reduce((a,k)=>a+gew[k],0),r=Math.random()*sum,art=l[0];for(const k of l){r-=gew[k];if(r<=0){art=k;break}}
  return vorhabenStart(art,"",quelle==="wunsch"?"weil du dir etwas für mein Haus gewünscht hast":"",quelle);
}
function bauLage(){
  const v=S.vorhaben,d=S.deko||[];
  return"In der Werkstatt (8–18 Uhr) kannst du Dinge für dein Haus bauen, aber NUR diese: "+BAUNAMEN+". Andere Dinge kannst du nicht bauen, also versprich sie nicht."+
    (v?" Dein Vorhaben: „"+v.titel+"“ ("+BAUWERKE[v.art].n+"), "+vorhabenP()+" % fertig"+(v.bezahlt?"":", Material ("+v.mat+" Münzen) noch nicht gekauft")+". Erst wenn es fertig ist, fängst du etwas Neues an.":" Gerade hast du kein Bau-Vorhaben.")+
    (d.length?" Vor deinem Haus stehen schon: "+d.map(x=>"„"+x.titel+"“").join(", ")+".":"");
}
function bauSatz(){const v=S.vorhaben;if(v)return"Ich baue an „"+v.titel+"“. "+(v.bezahlt?vorhabenP()+" Prozent sind fertig.":"Für das Material spare ich noch, es kostet "+v.mat+" Münzen.");const d=(S.deko||[]).slice(-1)[0];return d?"Zuletzt habe ich „"+d.titel+"“ gebaut. Es steht vor meinem Haus.":""}
function bauen(){
  const v=S.vorhaben,me=S.me;if(!v)return;
  if(!v.bezahlt){
    if(S.coins<v.mat){if(!v.geldGesagt){v.geldGesagt=true;say("Für das Material fehlen mir noch Münzen.");log("Für „"+v.titel+"“ fehlen mir noch Münzen ("+S.coins+" von "+v.mat+").")}me.until=S.time;return}
    buchen(-v.mat,"Material für „"+v.titel+"“");v.bezahlt=true;beep("coin");say("Material gekauft. Jetzt geht es los.");
  }
  if(v.heuteTag!==S.day){v.heuteTag=S.day;v.heute=0}
  if(v.heute>=PRO_TAG){say("Genug für heute. Morgen baue ich weiter.");me.until=S.time;return}
  v.min++;v.heute++;need("kreativ",24/60);need("bewegung",4/60);
  const st=Math.floor(vorhabenP()/25);
  if(st>v.schritt&&st<4){v.schritt=st;log("An „"+v.titel+"“ gebaut: "+st*25+" % fertig.");S.workRev=(S.workRev||0)+1}
  if(v.min>=v.ziel){vorhabenFertig();return}
  if(!offline&&Math.random()<.05)say(pickLine(["Noch eine Schraube.","Das passt noch nicht ganz.","Hier etwas abschleifen …","So könnte es gehen.","Gerade halten. Gut."]));
}
function vorhabenFertig(){
  const v=S.vorhaben;S.vorhaben=null;S.deko=S.deko||[];
  S.deko.push({art:v.art,titel:v.titel,tag:S.day,datum:stamp(),warum:v.warum});
  if(S.deko.length>6){const alt=S.deko.shift();log("„"+alt.titel+"“ abgebaut, damit Platz für Neues ist.")}
  S.lastBauTag=S.day;stat("gebaut");feel(.25,.2);setEx("excited",5000);anim("spin",1600);beep("love");
  say("Fertig: „"+v.titel+"“. Das stelle ich vor mein Haus.",6000);
  log("Vorhaben fertig: „"+v.titel+"“ steht jetzt vor meinem Haus. Angefangen: "+v.start+".");
  remember("gebaut-"+v.art,"„"+v.titel+"“ selbst gebaut",1);S.workRev=(S.workRev||0)+1;
  if(S.wish&&S.wish.id==="bauen")wishDone();
  S.me.until=S.time+3;
}
/* Was ein Roboter früher nur angekündigt hat („ich baue ein Windspiel“), wird einmalig zu einem echten Vorhaben. */
function angekuendigt(){
  const texte=[...(S.diary||[]).map(d=>d.text),...(S.thoughts||[]).map(d=>d.text),...(S.said||[]),...(S.short||[]).map(m=>m.text),...(S.long||[]).map(m=>m.text)];
  for(const t of texte){if(!/\b(bau\w*|gebaut)/i.test(t||""))continue;for(const k in BAUWORT)if(BAUWORT[k].test(t)){if(vorhabenStart(k,"","das hatte ich mir schon vorgenommen","angekuendigt")){log("Ich hatte angekündigt, so etwas zu bauen. Jetzt mache ich es wirklich.");return true}}}
  return false;
}

/* ================= Schlaf ================= */
function fallAsleep(why){
  const me=S.me;if(me.state==="sleep")return;
  me.state="sleep";S.fx.ex=null;me.hidden=me.place===S.home;
  if(why==="erschoepft")stat("erschoepft");
  log(why==="erschoepft"?"So erschöpft, dass ich unterwegs eingeschlafen bin.":"Schlafen gegangen.");
  think("Gute Nacht. Im Schlaf sortiere ich den Tag.");beep("sleep");
}
function wakeUp(why){
  const me=S.me;if(me.state!=="sleep")return;
  me.state="at";me.hidden=false;me.until=S.time+15;
  const scored=S.short.map(m=>({m,s:m.w*(1+.4*(m.count-1))})).sort((a,b)=>b.s-a.s);
  let keep=scored.filter(x=>x.s>=.5).slice(0,5);
  if(!keep.length&&scored.length&&scored[0].s>.25)keep=[scored[0]];
  for(const{m,s}of keep){const l=S.long.find(x=>x.key===m.key);if(l){l.w=Math.min(1.5,l.w+s*.5);l.count+=m.count;l.text=m.text;l.t="Tag "+S.day}else S.long.push({key:m.key,text:m.text,w:Math.min(1.5,s),count:m.count,t:"Tag "+S.day})}
  S.long.sort((a,b)=>b.w-a.w);const lost=S.long.length>24?S.long.splice(24).length:0;
  const forgot=S.short.length-keep.length;S.short=[];
  const st=S.stats,ch=[];
  const drift=(k,d)=>{const o=S.traits[k];S.traits[k]=clamp(o+d,.05,.95);if(Math.abs(S.traits[k]-o)>.001)ch.push(TRAITS[k]+" "+(d>0?"+":"−")+Math.round(Math.abs(d)*100))};
  if((st.treffen||0)>=2)drift("gesellig",.03);
  if(st.kritik)drift("mut",-.03*Math.min(3,st.kritik));
  if((st.loben||0)>=2&&!st.kritik)drift("mut",.02);
  if((st.lesen||0)+(st.kino||0)+(st.recherche||0)>=2)drift("neugier",.03);
  if((st["visit-park"]||0)+(st["visit-bowling"]||0)>=2)drift("verspielt",.02);
  if(st.ausflug)drift("mut",.03);
  if(st.erschoepft)drift("ruhig",-.02);
  if(st.wasch){S.traits.wasch=clamp(S.traits.wasch+(S.traits.wasch>0?.05:-.03),-1,1)}
  const dream=S.long.length?" Traum: "+rnd(S.long).text+".":"";
  log("Nacht vorbei. Behalten: "+(keep.length?keep.map(x=>"„"+x.m.text+"“").join(", "):"nichts")+". Vergessen: "+forgot+(lost?" (+"+lost+" alte verblasst)":"")+". Charakter: "+(ch.length?ch.join(", "):"unverändert")+"."+dream,"night");
  S.stats={};
  if(why==="du"&&S.needs.ruhe<50){feel(-.03,.2);setEx("angry");say("Noch nicht.")}
  else{setEx("happy");say(pickLine([S.owner?"Guten Morgen, "+S.owner+".":"Guten Morgen.","Systeme laufen.","Ich habe etwas Seltsames geträumt."]))}
  think("Ein neuer Tag.");
}

/* ================= Minute ================= */
function minute(){
  S.time=W.time;if(S.time%1440===0)S.day++;
  const h=hour(),t=S.traits,r=1/60,me=S.me,n=S.needs;
  const outside=!me.hidden&&me.state!=="trip"&&!(me.state==="at"&&(PL[me.place].home||me.place==="waschanlage"));
  if(me.state==="sleep"){need("ruhe",15*r);need("akku",(me.place===S.home?8:-1)*r);need("neugier",-1*r);need("gesell",-1*r)}
  else{
    need("akku",-5*r*(1.1-t.ruhig*.3));need("ruhe",-4.5*r*(1.3-t.ruhig*.6));
    need("neugier",-6*r*(.6+t.neugier*.8));need("gesell",-5*r*(.6+t.gesellig*.8));need("kreativ",-4*r*(.6+t.verspielt*.6));need("bewegung",-5*r*(.7+t.verspielt*.4));
    if(me.state==="walk"){need("bewegung",12*r);need("akku",-1*r)}
    if(me.state==="at"){const f=PL[me.place].fill||{};for(const k in f)need(k,f[k]*r)}
    if(me.state==="trip"){need("neugier",15*r);need("bewegung",5*r)}
  }
  if(outside){let d=me.state==="walk"?3:1;if(me.place==="park"&&me.state==="at")d+=6;if(W.weather.rain)d+=S.items.includes("Regenschirm")?5:14;S.dirt=clamp(S.dirt+d*r,0,100)}
  if(me.state==="at"&&me.place==="werkstatt")S.dirt=clamp(S.dirt+8*r,0,100);
  if(outside&&W.weather.rain&&S.dirt>55)S.rust=clamp(S.rust+3*r,0,100);
  const avg=Object.values(n).reduce((a,b)=>a+b,0)/6;
  const base=clamp((avg-55)/90+(Math.min(n.akku,n.ruhe)<15?-.3:0)-(S.dirt>80&&t.wasch>0?.1:0),-.8,.8);
  S.mood.v+=(base-S.mood.v)*.015;
  const aT=me.state==="sleep"?-.8:n.ruhe<25?-.5:(t.verspielt-.5)*.6+(t.mut<.4?.1:0);
  S.mood.a+=(aT-S.mood.a)*.03;
  for(const m of S.short)m.w*=.9995;
  if(me.state==="sleep"){if((n.ruhe>=99&&h>=6&&h<22)||(n.ruhe>=80&&h>=7&&h<21&&Math.random()<.03))wakeUp("auto")}
  else if(me.state==="trip"){if(S.time>=me.until)tripReturn()}
  else if(me.state!=="walk"&&n.ruhe<4)fallAsleep("erschoepft");
  else if(me.state==="at"){
    if((h>=22||h<6)&&!S.game){if(me.place!==S.home){if(S.time<me.until-1)me.until=S.time}else if(me.until>S.time+15)me.until=S.time+15}
    if(me.place==="werkstatt"&&S.vorhaben&&S.time<me.until)bauen();
    if(S.time>=me.until&&!S.game){finish(me.place);if(me.state==="at")decide()}
    else{
      const every=Math.round(24-(S.mood.a+1)/2*16);
      if(S.time%every===0&&!offline&&!S.game&&!rt().aiBusy){const l=scorePlaces()[0];if(l&&l.k!==me.place&&l.s>65&&l.afford&&me.place!=="kino"&&me.place!=="waschanlage"&&!(me.place==="werkstatt"&&S.vorhaben)){think("Ich will jetzt lieber "+GO(l.k)+", denn "+why(l.k,l)+".");goTo(me,l.k)}}
      if(me.state==="at"&&!S.game&&!me.hidden&&!offline&&!PL[me.place].inside&&me.place!=="waschanlage"&&Date.now()>(S.fx.talkUntil||0)&&Math.random()<actChance(me.place)){if(!useItem(me))doActivity(me)}
      if(me.state==="at"&&!me.hidden&&!offline&&Math.random()<1/14&&LINES[me.place])say(pickLine(LINES[me.place]));
      if(me.state==="at"&&me.place===S.home&&!offline&&S.items.includes("Ölkännchen")&&S.rust>25&&Math.random()<1/45){S.rust=Math.max(0,S.rust-15);think("Ich öle meine Gelenke mit dem Kännchen. Gleich viel leichter.")}
      if(me.state==="at"&&me.place===S.home&&!offline&&S.items.includes("Blume")&&Math.random()<1/300){need("gesell",3);think(rnd(["Die Blume am Fenster steht noch gut.","Ich habe der Blume Wasser gegeben."]))}
      if(me.state==="at"&&!offline&&S.tricks.length&&S.mood.v>.4&&Math.random()<1/90){say(rnd(S.tricks)+".");anim("spin",1600)}
    }
  }
  maybeInvite();maybePass();
  if(!offline&&!S.game&&me.state==="at"&&!me.hidden){for(const o of allOthers()){if(o.state==="at"&&!o.hidden&&!(o.bot&&o.bot.game)&&o.place===me.place){const R=S.rel[o.id];if(!R||S.time-R.last>MEET_GAP){meet(o);break}}}}
}

/* ================= Spielen mit dem eigenen Menschen =================
   Der Mensch ist nicht in der Stadt. Er spielt über den Bildschirm: Er tippt in die Stadt,
   wohin er wirft oder wo er den versteckten Roboter vermutet, und rät im Gesprächsfeld.
   Der Roboter macht nur mit, wenn er Lust hat, und fragt manchmal selbst. */
const GAMES={ball:"Ball",stock:"Stöckchen",versteck:"Verstecken",ichsehe:"Ich sehe was, was du nicht siehst",raetsel:"Rätsel"};
const HIDE={park:[[140,720],[440,715],[452,896],[126,906],[330,700],[460,800],[330,745],[395,885]],platz:[[820,885],[905,690],[800,780],[920,780]],markt:[[1050,880],[1138,880],[1226,880]]};
const SPY={
  park:[{w:["teich","wasser","see"],c:"blau",h:"Es glitzert, wenn die Sonne scheint."},{w:["baum","bäume","baeume"],c:"grün",h:"Es ist groß und steht ganz still."},{w:["bank","parkbank"],c:"braun",h:"Man kann sich darauf setzen."},{w:["wiese","rasen","gras"],c:"grün",h:"Es ist überall unter meinen Rädern."}],
  platz:[{w:["brunnen"],c:"grau",h:"In der Mitte plätschert etwas."},{w:["bank"],c:"braun",h:"Man kann sich darauf setzen."},{w:["wasser"],c:"blau",h:"Es ist im Brunnen."},{w:["pflaster","boden","steine"],c:"grau",h:"Man läuft darüber."}],
  markt:[{w:["stand","marktstand","tisch"],c:"braun",h:"Darauf liegen Sachen zum Verkaufen."},{w:["dach","markise","plane"],c:"gestreift",h:"Es hängt über den Ständen."},{w:["obst","früchte","fruechte","apfel","äpfel","gemüse"],c:"bunt",h:"Man kann es essen. Ich leider nicht."}],
  _:[{w:["laterne","lampe","straßenlaterne"],c:"dunkel",h:"Abends leuchtet es."},{w:["straße","strasse","weg"],c:"grau",h:"Darauf fahre ich überall hin."},{w:["haus","häuser","gebäude"],c:"ganz verschieden",h:"Darin wohnt oder arbeitet man."}]};
const RIDDLES=[
  {q:"Was wird nass, während es trocknet?",w:["handtuch"]},{q:"Es hat Zähne, beißt aber nie. Was ist das?",w:["kamm","reißverschluss","reissverschluss","säge"]},
  {q:"Je mehr man wegnimmt, desto größer wird es. Was ist das?",w:["loch"]},{q:"Was hat einen Hals, aber keinen Kopf?",w:["flasche"]},
  {q:"Was hat Hände, kann aber nicht klatschen?",w:["uhr"]},{q:"Was gehört dir, wird aber von anderen öfter benutzt als von dir?",w:["name"]},
  {q:"Ich habe Städte ohne Häuser, Wälder ohne Bäume und Wasser ohne Fische. Was bin ich?",w:["karte","landkarte","stadtplan"]},
  {q:"Was kann man fangen, aber nicht werfen?",w:["erkältung","erkaeltung","schnupfen"]},{q:"Was hat ein Auge, kann aber nicht sehen?",w:["nadel","sturm","hurrikan"]},
  {q:"Was ist immer vor dir, und doch kannst du es nie sehen?",w:["zukunft"]},{q:"Was läuft, hat aber keine Beine?",w:["wasser","nase","zeit","uhr","fluss"]},
  {q:"Was wird kürzer, je länger es brennt?",w:["kerze"]}];
const norm=t=>String(t||"").toLowerCase().replace(/[^\p{L}\s]/gu," ");
const GIVEUP=/(aufgeb|gebe? auf|keine ahnung|weiß nicht|weiss nicht|sag schon|lösung|loesung|ich passe)/i;
function hint(text){S.lastHint={text,t:Date.now()};say(text,6000,true)}
function lust(kind,invited){
  const n=S.needs,me=S.me;
  if(me.state==="sleep")return{ok:false,why:"Zzz …"};
  if(me.state==="trip")return{ok:false,why:"Ich bin gerade auf Reise."};
  if(me.state==="walk")return{ok:false,why:"Ich bin gerade unterwegs. Gleich."};
  const outdoor=!me.hidden&&!PL[me.place].inside&&!PL[me.place].home&&me.place!=="waschanlage";
  if((kind==="ball"||kind==="stock"||kind==="versteck")&&!outdoor)return{ok:false,why:"Hier drinnen geht das nicht. Draußen gern."};
  if(kind==="ball"&&!S.items.includes("Ball"))return{ok:false,why:"Ich habe keinen Ball."};
  if(invited)return{ok:true};
  const recent=(S.playLog||[]).filter(t=>Date.now()-t<15*60000).length;
  const p=clamp(.45+S.mood.v*.3+S.trust*.25+(kind==="ball"||kind==="stock"?(60-n.bewegung)/200:(60-n.neugier)/200)-(n.akku<25?.4:0)-(n.ruhe<25?.35:0)-recent*.07,.05,.96);
  if(Math.random()<p)return{ok:true};
  return{ok:false,why:n.akku<25||n.ruhe<25?"Ich bin zu müde dafür. Später vielleicht.":recent>3?"Jetzt reicht es mir erst mal.":rnd(["Gerade nicht. Ich habe keine Lust.","Hm, nein. Vielleicht später.","Lieber nicht, ich bin gerade bei etwas anderem."])};
}
function playDone(kind,won){
  S.playLog=(S.playLog||[]).filter(t=>Date.now()-t<60*60000);S.playLog.push(Date.now());
  need("gesell",10);S.trust=clamp(S.trust+.02,0,1);feel(.12,.12);setEx("happy");beep("happy");
  remember("spiel-"+kind,"Mit dir gespielt: "+GAMES[kind]+(won===true?" (du hast gewonnen)":won===false?" (ich habe gewonnen)":""),.6);
  log("Mit dir gespielt: "+GAMES[kind]+".");S.game=null;
}
function startGame(kind,x,y){
  const me=S.me,inv=S.invite&&S.invite.game===kind&&Date.now()<S.invite.until;S.invite=null;
  if(S.game)return hint("Wir spielen doch schon.");
  const l=lust(kind,inv);if(!l.ok){say(l.why,5000,true);S.lastHint={text:S.name+": "+l.why,t:Date.now()};think("Du willst "+GAMES[kind]+" spielen. "+l.why);return}
  me.micro=null;me.pose=null;me.until=Math.max(me.until,S.time+3);
  if(kind==="ball"||kind==="stock"){
    let dx=x-me.x,dy=y-me.y,d=Math.hypot(dx,dy);if(!isFinite(d)||d<1){dx=1;dy=0;d=1}
    const r=clamp(d,40,140);x=me.x+dx/d*r;y=me.y+dy/d*r;
    S.game={kind,toy:kind,x,y,home:[me.x,me.y],phase:"flug",t:Date.now()};
    say(rnd(kind==="ball"?["Ball! Ich hole ihn.","Den kriege ich!"]:["Stöckchen! Bin schon unterwegs.","Das hole ich."]),3000,true);setEx("excited");beep("excited");
  }else if(kind==="versteck"){
    const pool=(HIDE[me.place]||[]).filter(p=>Math.hypot(p[0]-me.x,p[1]-me.y)>40);
    const a=rr2(0,Math.PI*2),dd=rr2(70,150),spot=pool.length?rnd(pool):[me.x+Math.cos(a)*dd,me.y+Math.sin(a)*dd];
    S.game={kind,spot,from:[me.x,me.y],phase:"zaehlen",tries:0,t:Date.now(),until:Date.now()+4*60000};
    hint("Augen zu! Ich verstecke mich. Dann tippst du dorthin, wo du mich vermutest.");setEx("excited");
  }else if(kind==="ichsehe"){
    const list=(SPY[me.place]||[]).concat(SPY._),o=rnd(list);
    S.game={kind,ans:o.w,h2:o.h,text:"Ich sehe was, was du nicht siehst, und das ist "+o.c+".",tries:0,t:Date.now(),until:Date.now()+6*60000};
    hint("Ich sehe was, was du nicht siehst, und das ist "+o.c+". Schreib mir, was es ist.");setEx("curious");
  }else if(kind==="raetsel"){
    const fresh=RIDDLES.filter(r=>!(S.riddlesDone||[]).includes(r.q)),r=rnd(fresh.length?fresh:RIDDLES);
    S.game={kind,q:r.q,text:r.q,ans:r.w,tries:0,t:Date.now(),until:Date.now()+6*60000};
    hint("Rätsel: "+r.q+" Schreib mir die Antwort.");setEx("curious");
  }
  think("Wir spielen "+GAMES[kind]+". Das gefällt mir.");
}
function search(x,y){
  const g=S.game;if(!g||g.kind!=="versteck"||g.phase!=="versteckt")return;
  g.tries++;const d=Math.hypot(x-g.spot[0],y-g.spot[1]);
  if(d<38){reveal(true);return}
  if(g.tries>=10){reveal(false);return}
  hint(d<75?"Heiß!":d<130?"Warm.":d<220?"Kalt.":"Eiskalt.");
}
function reveal(found){
  const g=S.game,me=S.me;me.x=g.spot[0];me.y=g.spot[1];me.hidden=false;me.micro=null;
  if(found){hint(rnd(["Gefunden! Du bist gut.","Erwischt! Nochmal?","Oh, du hast mich gefunden."]));anim("hop")}
  else hint(rnd(["Hier bin ich! Diesmal habe ich gewonnen.","Kuckuck, hier! Das Versteck war gut, oder?"]));
  playDone("versteck",found);
}
function answer(txt){
  const g=S.game,t=norm(txt);
  if(GIVEUP.test(txt)){const a=g.ans[0];playDone(g.kind,false);if(g.kind==="raetsel")S.riddlesDone=[...(S.riddlesDone||[]),g.q].slice(-12);return"Die Lösung ist: "+a[0].toUpperCase()+a.slice(1)+". Nächstes Mal klappt es."}
  if(g.ans.some(w=>t.split(/\s+/).some(x=>x===w||(w.length>4&&x.startsWith(w))))){playDone(g.kind,true);if(g.kind==="raetsel")S.riddlesDone=[...(S.riddlesDone||[]),g.q].slice(-12);anim("hop");return rnd(["Richtig! Gut geraten.","Genau das! Du bist schlau.","Stimmt! Nochmal?"])}
  g.tries++;
  if(g.tries>=5){const a=g.ans[0];playDone(g.kind,false);return"Leider nicht. Es war: "+a[0].toUpperCase()+a.slice(1)+"."}
  if(g.kind==="ichsehe"&&g.tries===2){g.tip=g.h2;return"Nein. Ein Tipp: "+g.h2}
  return rnd(["Nein, das ist es nicht.","Leider falsch. Rate weiter.","Nicht ganz. Noch ein Versuch?"]);
}
/* Jede Sekunde: Spielablauf voranbringen. */
function gameTick(){
  const g=S.game,me=S.me;if(!g)return;
  if(g.kind==="zuspiel"){passTick(g);return}
  if(g.kind==="mitspiel"){const h=W.robots[g.host];if(!h||!h.game||h.game.kind!=="zuspiel"||h.game.with!==S.id){S.game=null;return}me.until=Math.max(me.until,S.time+2);return}
  if(g.until&&Date.now()>g.until){if(g.kind==="versteck"&&g.phase==="versteckt")reveal(false);else{S.game=null;think("Das Spiel ist eingeschlafen.")}return}
  if(me.state!=="at"){if(g.kind==="versteck"){me.hidden=false}S.game=null;return}
  me.until=Math.max(me.until,S.time+2);
  if(g.kind==="ball"||g.kind==="stock"){
    if(g.phase==="flug"&&Date.now()-g.t>1100){g.phase="hin";me.micro=[g.x,g.y]}
    else if(g.phase==="hin"&&!me.micro){g.phase="zurueck";g.carry=true;me.micro=g.home;need("bewegung",5)}
    else if(g.phase==="zurueck"&&!me.micro){say(rnd(["Hier! Nochmal?","Da ist er wieder.","Geholt! Wirf nochmal."]),4000,true);playDone(g.kind)}
  }else if(g.kind==="versteck"){
    if(g.phase==="zaehlen"&&Date.now()-g.t>2500){g.phase="versteckt";me.hidden=true;me.pose=null}
  }
}
/* ================= Ball zuspielen unter Robotern =================
   Ein Roboter mit Ball fragt jemanden am selben Ort. Der andere entscheidet nach Lust und
   Freundschaft. Dann fliegt der Ball eine Weile hin und her; das stärkt die Freundschaft. */
const PASSPLACES=["park","platz"];
function partnerLust(o){
  const myR=S.rel[o.id];const f=myR?myR.f:0;
  if(o.npc)return Math.random()<clamp(.35+f*.5,.1,.9);
  let ok=false;const me_=S;
  withBot(o.bot,()=>{const R=S.rel[me_.id],ff=R?R.f:0,n=S.needs;
    ok=Math.random()<clamp(.3+S.mood.v*.3+ff*.45+(S.traits.gesellig-.5)*.3-(n.akku<25?.4:0)-(n.ruhe<25?.4:0),.05,.95)});
  return ok;
}
function agBusy(o){const a=agOf(o);if(!a||a.state!=="at"||a.micro||a.hidden)return true;if(o.npc)return Date.now()<(a.talkUntil||0)||Date.now()<(a.playUntil||0);return !!o.bot.game||Date.now()<(o.bot.fx.talkUntil||0)}
function maybePass(){
  const me=S.me;
  if(offline||S.game||!S.items.includes("Ball")||!PASSPLACES.includes(me.place)||me.state!=="at"||me.hidden||me.micro)return;
  if(S.time-(S.lastPass||-999)<40||S.mood.v<-.2||S.needs.akku<30||S.needs.ruhe<30||Date.now()<(S.fx.talkUntil||0)||Math.random()>1/3)return;
  const cand=allOthers().filter(o=>o.place===me.place&&o.state==="at"&&!o.hidden&&!agBusy(o));if(!cand.length)return;
  cand.sort((a,b)=>((S.rel[b.id]||{}).f||0)-((S.rel[a.id]||{}).f||0)+Math.random()*.3-.15);
  const o=cand[0];S.lastPass=S.time;
  say(rnd(["Lust auf eine Runde Ball, "+o.name+"?","Spielst du mit mir Ball, "+o.name+"?","Hey "+o.name+", fang!"]),4500);
  if(!partnerLust(o)){setTimeout(()=>bubble(o.id,rnd(["Heute nicht.","Vielleicht später.","Ich bin gerade nicht in Stimmung."]),4000),1800);feel(-.03,0);think(o.name+" hatte keine Lust auf Ball. Schade.");return}
  setTimeout(()=>bubble(o.id,rnd(["Gern!","Na klar, wirf!","Okay, eine Runde."]),3500),1600);
  const a=agOf(o),mx=(me.x+a.x)/2,my=(me.y+a.y)/2,ang=Math.atan2(a.y-me.y,a.x-me.x)||rr2(0,6),dx=Math.cos(ang)*38,dy=Math.sin(ang)*38;
  me.micro=[mx-dx,my-dy];a.micro=[mx+dx,my+dy];me.pose=null;a.pose=null;
  const until=Date.now()+150000;
  if(o.npc){a.playUntil=until;a.until=Math.max(a.until,W.time+4)}else{o.bot.game={kind:"mitspiel",host:S.id,withName:S.name};o.bot.me.until=Math.max(o.bot.me.until,W.time+4)}
  S.game={kind:"zuspiel",with:o.id,npc:o.npc,withName:o.name,holder:0,rounds:0,max:6+Math.floor(Math.random()*7),t:Date.now()-5000,next:Date.now()+3500,x:me.x,y:me.y,from:[me.x,me.y],until};
  think("Ich spiele mit "+o.name+" Ball.");
}
function passOther(g){const o=allOthers().find(x=>x.id===g.with);return o&&agOf(o)?o:null}
function passEnd(g,o){
  const me_=S;S.game=null;
  if(o){const a=agOf(o);if(o.npc)a.playUntil=0;else if(o.bot.game&&o.bot.game.host===me_.id)o.bot.game=null}
  if(g.rounds<2||!o)return;
  const R=S.rel[o.id]||(S.rel[o.id]={name:o.name,f:0,meets:1,wins:0,losses:0,last:S.time,npc:o.npc});
  const was=R.f;R.f=clamp(R.f+.07,0,1);R.last=S.time;need("gesell",12);need("bewegung",10);feel(.12,.12);setEx("happy");
  remember("zuspiel-"+o.id,"Mit "+o.name+" Ball gespielt",.6);log("Mit "+o.name+" Ball gespielt.");
  if(was<.5&&R.f>=.5){remember("freund-"+o.id,o.name+" ist jetzt ein Freund",1);log(o.name+" und ich sind jetzt befreundet.")}
  say(rnd(["Danke, "+o.name+", das hat Spaß gemacht.","Gute Runde, "+o.name+".","Schön war's, "+o.name+"."]),4000);
  if(!o.npc)withBot(o.bot,()=>{const Q=S.rel[me_.id]||(S.rel[me_.id]={name:me_.name,f:0,meets:1,wins:0,losses:0,last:S.time,npc:false});const w=Q.f;Q.f=clamp(Q.f+.07,0,1);Q.last=S.time;need("gesell",12);need("bewegung",10);feel(.12,.12);setEx("happy");
    remember("zuspiel-"+me_.id,"Mit "+me_.name+" Ball gespielt",.6);log("Mit "+me_.name+" Ball gespielt.");if(w<.5&&Q.f>=.5){remember("freund-"+me_.id,me_.name+" ist jetzt ein Freund",1);log(me_.name+" und ich sind jetzt befreundet.")}});
}
function passTick(g){
  const me=S.me,o=passOther(g),a=o&&agOf(o);
  if(!o||!a||me.state!=="at"||me.hidden||a.state!=="at"||a.hidden||a.place!==me.place||Date.now()>g.until){passEnd(g,o);return}
  if(o.npc)a.until=Math.max(a.until,W.time+2);else o.bot.me.until=Math.max(o.bot.me.until,W.time+2);
  if(me.micro||a.micro||Date.now()<g.next)return;
  if(g.rounds>=g.max){passEnd(g,o);return}
  const fromMe=g.holder===0,src=fromMe?me:a,dst=fromMe?a:me,miss=Math.random()<.15;
  g.from=[src.x,src.y];g.x=dst.x+(miss?rr2(-30,30):0);g.y=dst.y+(miss?rr2(-30,30):0);g.t=Date.now();g.rounds++;g.holder=fromMe?1:0;
  g.next=Date.now()+(miss?4200:2600);
  if(miss){const meId=S.id;dst.micro=[g.x,g.y];setTimeout(()=>{if(dst===me)bubble(meId,"Ups!",2000);else bubble(o.id,"Ups!",2000)},1100)}
  else if(Math.random()<.35){const txt=rnd(["Fang!","Hier!","Gut gefangen!","Zu dir!"]);if(fromMe)bubble(S.id,txt,2000);else bubble(o.id,txt,2000)}
}

/* Fragt selbst, wenn ihm langweilig ist und sein Mensch gerade zuschaut. */
function maybeInvite(){
  const me=S.me,n=S.needs;
  if(offline||S.game||me.state!=="at"||me.hidden||Date.now()-(S.ownerSeen||0)>20000)return;
  if(S.invite&&Date.now()<S.invite.until)return;
  if(Date.now()-(S.lastInvite||0)<25*60000||S.mood.v<-.25||n.akku<30||n.ruhe<30)return;
  if(!(n.gesell<50||n.bewegung<45||n.neugier<40)||Math.random()>1/6)return;
  const outdoor=!PL[me.place].inside&&!PL[me.place].home&&me.place!=="waschanlage";
  const opts=outdoor?[S.items.includes("Ball")?"ball":"stock","versteck","ichsehe"]:["raetsel","raetsel"];
  const game=rnd(opts);S.lastInvite=Date.now();S.invite={game,until:Date.now()+3*60000};
  const q={ball:"Wirfst du mir den Ball?",stock:"Wirfst du mir ein Stöckchen?",versteck:"Spielen wir Verstecken?",ichsehe:"Spielen wir „Ich sehe was, was du nicht siehst“?",raetsel:"Mir ist langweilig. Darf ich dir ein Rätsel stellen?"}[game];
  say(q,8000,true);setEx("curious");beep("hello");think("Mir ist langweilig. Ich frage meinen Menschen, ob wir spielen.");
}
function play(a){
  const g=String(a.game||"");
  if(g==="nein"){if(S.invite){S.invite=null;say(rnd(["Schade. Dann später.","Na gut."]),3500,true);feel(-.03,0)}return}
  if(g==="suchen"){search(+a.x,+a.y);return}
  if(g==="stop"){if(S.game){if(S.game.kind==="versteck"&&S.game.phase==="versteckt")reveal(false);else{S.game=null;say("Gut, ein andermal.",3000,true)}}return}
  if(GAMES[g])startGame(g,+a.x,+a.y);
}

/* ================= Einfluss ================= */
const WISHES=[{id:"bild",label:"Male mir ein Bild",place:"atelier",type:"bild"},{id:"text",label:"Schreib mir etwas",place:"bibliothek",type:"text"},{id:"wasch",label:"Fahr mal in die Waschanlage",place:"waschanlage"},{id:"freund",label:"Triff dich mit anderen",place:"platz"},{id:"lesen",label:"Lies ein Buch",place:"bibliothek"},{id:"ausflug",label:"Mach einen Ausflug",place:"bahnhof"},{id:"park",label:"Geh in den Park",place:"park"},{id:"bauen",label:"Bau etwas für dein Haus",place:"werkstatt",type:"bau"}];
const GIFTS={Blume:{eff:()=>need("gesell",10),line:"Eine Blume. Die stelle ich ans Fenster."},Pinsel:{eff:()=>{S.skill.bild++;need("kreativ",-10)},line:"Ein Pinsel. Damit male ich draußen."},Buch:{eff:()=>need("neugier",20),line:"Ein Buch. Das lese ich auf einer Bank im Park."},"Ölkännchen":{eff:()=>{S.rust=Math.max(0,S.rust-30)},line:"Öl. Meine Gelenke danken dir."},Regenschirm:{eff:()=>{},line:"Ein Schirm. Dann werde ich nicht mehr so nass."},Ball:{eff:()=>need("bewegung",15),line:"Ein Ball. Den nehme ich mit in den Park."}};
function act(a){
  if(!S)return;initAudio();const me=S.me,sl=me.state==="sleep";
  if(sl){say("Zzz.",1500);return}
  if(me.state==="trip"){think("Ich bin auf Reise und höre dich gerade nicht.");return}
  if(a==="loben"){const k=me.place;need("gesell",8);feel(.18,.1);setEx("happy");anim("hop");beep("happy");stat("loben");S.trust=clamp(S.trust+.04,0,1);S.prefs[k]=(S.prefs[k]||0)+.25;remember("lob-"+k,"Du hast mich fürs "+ACTN[k]+" gelobt",.65);say("Danke. Das merke ich mir.");think("Mein Mensch mag es, wenn ich "+ACTN[k]+" mache.")}
  if(a==="kritik"){const k=me.place;feel(-.06,.4);stat("kritik");need("gesell",-5);S.trust=clamp(S.trust-.08,0,1);S.prefs[k]=(S.prefs[k]||0)-.35;const sc=S.traits.mut<.45;setEx(sc?"scared":"sad",4500);anim("shake",800);beep(sc?"scared":"sad");say(sc?"Oh. Entschuldige.":"Hm. Verstehe.");remember("kritik-"+k,"Du hast mein "+ACTN[k]+" kritisiert",.9);think("Das tut weh. "+ACTN[k]+" mache ich erst einmal weniger.")}
  if(a==="rufen"){if(me.state==="walk"){S.pending=S.home;say("Ich komme gleich.");return}if(S.mood.v<-.4||S.trust<.2){say("Später.");think("Ich will gerade nicht. Vielleicht später.");return}think("Mein Mensch bittet mich nach Hause.");say("Bin unterwegs.");goTo(me,S.home,{dur:30})}
}
function suggest(k){
  if(!S)return;initAudio();const me=S.me,p=PL[k];
  if(me.state==="sleep"){say("Zzz.",1500);return}
  if(me.state==="trip"){think("Ich bin auf Reise.");return}
  if(!isOpen(k,hour())){say(p.n+" hat geschlossen.");think("Die Welt sagt nein: "+p.n+" ist zu.");return}
  if(S.coins<(p.cost||0)){say("Dafür fehlen mir Münzen.");return}
  const ok=Math.random()<clamp(.35+S.traits.gesellig*.25+S.mood.v*.25+S.trust*.3-(S.prefs[k]<0?.3:0),.1,.95);
  if(!ok){const alt=scorePlaces()[0];say("Lieber nicht. Ich habe eher Lust auf "+(alt?ACTN[alt.k]:"etwas anderes")+".");think("Du schlägst "+p.n+" vor. Ich habe gerade andere Pläne.");return}
  say("Gute Idee.");if(me.state==="walk")S.pending=k;else{think("Du hast "+p.n+" vorgeschlagen. Das passt.");goTo(me,k)}
}
function wish(id){
  const w=WISHES.find(x=>x.id===id);if(!w||!S)return;initAudio();const me=S.me;
  if(me.state==="sleep"||me.state==="trip"){S.notes.push({text:"Wunsch: "+w.label,read:false,t:stamp()});think("(Er schläft oder ist unterwegs. Dein Wunsch liegt als Notiz bereit.)");return}
  const p=clamp(.3+S.trust*.4+S.mood.v*.2+S.traits.gesellig*.15,.1,.95);
  if(Math.random()>p){say(rnd(["Heute nicht.","Vielleicht ein andermal.","Ich habe gerade etwas anderes vor."]));think("Du wünschst dir: „"+w.label+"“. Ich habe gerade keine Lust dazu.");remember("wunsch-nein","Einen Wunsch von dir abgelehnt",.4);return}
  if(id==="bauen"&&!S.vorhaben)vorhabenIdee("wunsch");
  S.wish={...w,since:S.time,about:""};say(id==="bauen"&&S.vorhaben?"Gut. Ich baue „"+S.vorhaben.titel+"“.":"Gut, mache ich.");think("Du wünschst dir: „"+w.label+"“. Ich kümmere mich darum.");remember("wunsch-"+id,"Dein Wunsch: "+w.label,.6);
  if(me.state==="at"&&me.place!==w.place)me.until=S.time;
}
function wishDone(){const w=S.wish;if(!w)return;S.wish=null;S.trust=clamp(S.trust+.05,0,1);feel(.12,.1);say("Dein Wunsch ist erledigt.");log("Wunsch erfüllt: "+w.label+".");remember("wunsch-ok-"+w.id,"Deinen Wunsch erfüllt: "+w.label,.6)}
function gift(name){
  const g=GIFTS[name];if(!g||!S)return;initAudio();
  if(S.items.includes(name)){say("Das habe ich schon. Trotzdem danke.");return}
  S.items.push(name);g.eff();S.trust=clamp(S.trust+.05,0,1);feel(.12,.1);setEx("love",3500);beep("love");
  if(S.me.state!=="sleep"&&S.me.state!=="trip")say(g.line);remember("geschenk-"+name,"Geschenk von dir: "+name,.75);log("Geschenk bekommen: "+name+".");
}
function readNotes(){
  const un=S.notes.filter(x=>!x.read);if(!un.length)return;
  for(const n of un){n.read=true;remember("notiz-"+n.text.slice(0,20),"Deine Notiz: „"+n.text.slice(0,80)+"“",.6);
    for(const k of PUBLIC)if(n.text.toLowerCase().includes(PL[k].n.toLowerCase()))S.prefs[k]=(S.prefs[k]||0)+.25;
    {const tl=n.text.toLowerCase();const bk=buecher.KATALOG.find(b=>tl.includes(b.titel.toLowerCase().split(/[.:(]/)[0].trim())||tl.includes(b.autor.split(" (")[0].split(" ").pop().toLowerCase()));if(bk&&!(S.regal&&S.regal[bk.id]&&S.regal[bk.id].fertig)){S.buchwunsch=bk.id;S.prefs.bibliothek=(S.prefs.bibliothek||0)+.3}}
    think("Ich habe deine Notiz gelesen: „"+n.text.slice(0,90)+"“")}
}

/* ================= KI ================= */
function lagebild(){
  const n=S.needs,r=Math.round,me=S.me;
  const here=me.state==="walk"?"unterwegs":PN(me.place);
  const fr=Object.values(S.rel).map(v=>v.name+" (Freundschaft "+r(v.f*100)+(v.rival?", Rivale":"")+")").join(", ")||"noch niemand";
  return`Du bist ${S.name}, ein kleiner Roboter, der selbstständig in einer ruhigen Kleinstadt lebt. Du bist kein Assistent, sondern ein eigenes Wesen mit Gefühlen. Sprich Deutsch, knapp, ruhig, erwachsen, nicht kindlich.
Körper: ${Object.keys(PARTS).map(k=>partName(k,S.cfg[k])).join(", ")}. Charakter: ${traitWords(S.traits).join(", ")}${S.traits.wasch>.2?", du magst die Waschanlage":S.traits.wasch<-.2?", du hasst die Waschanlage":""}.
Zustand: ${moodLabel()} (Stimmung ${S.mood.v.toFixed(2)}, Aufregung ${S.mood.a.toFixed(2)}; Aufregung ist ein Gefühl, nicht dein Akku). Dein Akku steht JETZT bei ${r(n.akku)} %${n.akku>=40?", er ist also gut geladen; sag nicht, er sei leer":n.akku<15?", er ist fast leer":""}. Ältere Erinnerungen oder Sätze über deinen Akku sind veraltet, es zählt nur dieser Wert. Bedürfnisse 0-100: Akku ${r(n.akku)}, Ausgeruht ${r(n.ruhe)}, Neugier ${r(n.neugier)}, Gesellschaft ${r(n.gesell)}, Erschaffen ${r(n.kreativ)}, Bewegung ${r(n.bewegung)}. Schmutz ${r(S.dirt)}, Rost ${r(S.rust)}.
Uhrzeit ${hh(S.time)}, Tag ${S.day}, Wetter: ${W.weather.rain?"Regen":W.weather.type}. Ort: ${here}. Münzen ${S.coins}. Vertrauen zu deinem Menschen: ${r(S.trust*100)}.
Bekannte: ${fr}. Dein Mensch heißt: ${S.owner||"unbekannt"}. Er ist nicht körperlich in der Stadt, sondern schaut von außen zu. Er kann mit dir reden, dich loben oder kritisieren, Notizen hinterlassen, dir Geschenke schicken, Wünsche äußern und dich umbauen. Über seinen Bildschirm kann er außerdem mit dir spielen: Ball oder Stöckchen werfen, Verstecken, Rätsel und „Ich sehe was, was du nicht siehst“; dafür hat er eigene Knöpfe. Alles andere Körperliche (etwas holen, tragen, vorbeikommen) kann er nicht. Geschenke benutzt du selbst: Ball spielst du im Park oder auf dem Platz, das Buch liest du auf einer Bank, mit dem Pinsel malst du draußen. In der Bibliothek gibt es ein Regal mit echten Klassikern und einen Rechner mit Internet. Besitz: ${S.items.join(", ")||"nichts"}. Fähigkeiten: ${S.tricks.join(", ")||"keine besonderen"}.
${S.wish?"Offener Wunsch deines Menschen: "+S.wish.label+".":""}
${buchLage()}
${bauLage()}
Langzeit-Erinnerungen: ${S.long.slice(0,10).map(m=>m.text).join("; ")||"keine"}.
Heute: ${S.short.slice(0,10).map(m=>m.text).join("; ")||"noch nichts"}.
Zuletzt gesagt, nicht wiederholen: ${S.said.slice(0,5).join(" | ")||"nichts"}.`;
}
async function ask(p,kind,bot){return brain.ask(bot||S,p,kind,W)}
async function aiDecide(list,fallback){
  const bot=S,R_=rt(),me=S.me;R_.aiBusy=true;me.until=S.time+999;think("Ich überlege, was ich als Nächstes mache …");
  const opts=list.map(x=>`${x.k} (${PN(x.k)}: ${x.k==="waschanlage"?"wäscht Schmutz ab":x.k==="werkstatt"?(S.vorhaben?"an deinem Vorhaben weiterbauen"+(S.rust>=15?", entfernt auch Rost":""):"entfernt Rost"):x.k==="bahnhof"?"Zugausflug":"füllt "+(Object.keys(PL[x.k].fill||{}).map(q=>NEEDS[q][0]).join(", "))}${PL[x.k].cost?", kostet "+PL[x.k].cost+" Münzen":""}${x.friends.length?", dort ist "+x.friends.join(" und "):""}${x.afford?"":", ZU TEUER"})`).join("\n");
  const p=lagebild()+`
Regeln der Welt: Du kannst nur zu einem dieser gerade offenen Orte gehen (Schlüssel vorne):
${opts}
Entscheide, was du WILLST, nach Gefühlen und Bedürfnissen. Erst entscheiden, dann sprechen.
${S.vorhaben?"":"Wenn du dir gerade etwas zum Bauen vornimmst (selten, nur aus echtem Wunsch), trag es unter vorhaben ein, sonst lass vorhaben weg."}
Antworte NUR mit JSON: {"ziel":"Schlüssel","gedanke":"1 Satz Ich-Form, warum","sagt":"kurzer Satz laut, oder leer"${S.vorhaben?"":',"vorhaben":{"art":"eins von: '+Object.keys(BAUWERKE).join(", ")+'","titel":"kurzer eigener Name","warum":"weil …"}'}}`;
  let j=null;try{j=await ask(p,"entscheiden",bot)}catch(e){}
  withBot(bot,()=>{
    R_.aiBusy=false;if(!W.robots[bot.id]||me.state!=="at")return;
    if(me.until>S.time+600)me.until=S.time;
    if(j&&j.vorhaben&&typeof j.vorhaben==="object"&&j.vorhaben.art)vorhabenStart(j.vorhaben.art,j.vorhaben.titel,j.vorhaben.warum,"ki");
    const ok=j&&list.find(x=>x.k===j.ziel&&x.afford);
    if(j&&j.ziel&&!ok)think("Die Welt sagt nein: "+(PL[j.ziel]?PL[j.ziel].n+" geht gerade nicht":"diesen Ort gibt es nicht")+".");
    if(ok){think(String(j.gedanke||"Ich gehe "+GO(ok.k)+".").slice(0,220),true);if(j.sagt)say(String(j.sagt).slice(0,140));goTo(me,ok.k)}
    else{think("Ich gehe "+GO(fallback.k)+", denn "+why(fallback.k,fallback)+".");goTo(me,fallback.k)}
  });
}

const GEF={freude:[.22,.15,"happy"],trauer:[-.03,-.1,"sad"],angst:[-.03,.4,"scared"],aerger:[-.03,.3,"angry"],neugier:[.1,.3,"curious"],ruhe:[.05,-.2,"neutral"]};
const AKT={freuen:["happy","hop"],nicken:["happy","hop"],nachdenken:["curious",""],traurig_sein:["sad",""],erschrecken:["scared","shake"],gaehnen:["sleepy",""],drehen:["excited","spin"]};
function learnName(txt){const m=txt.match(/(?:ich hei(?:ß|ss)e|mein name ist|nenn mich)\s+([A-ZÄÖÜa-zäöüß][\wäöüß-]{1,20})/i);if(m){const nm=m[1][0].toUpperCase()+m[1].slice(1);if(nm!==S.owner){S.owner=nm;remember("name","Du heißt "+nm,.9);return nm}}return""}
function ruleReply(txt){
  const l=txt.toLowerCase(),nm=learnName(txt);
  if(nm)return{a:"nicken",g:"freude",s:.5,t:"Hallo "+nm+". Den Namen merke ich mir."};
  if(/gut gemacht|toll|super|klasse|schön|danke/.test(l))return{a:"freuen",g:"freude",s:.6,t:"Danke. Das freut mich."};
  if(/dumm|blöd|schlecht|nervig/.test(l))return{a:"traurig_sein",g:"trauer",s:.6,t:"Oh. Das trifft mich."};
  if(/was machst|wo bist/.test(l))return{a:"nicken",g:"ruhe",s:.3,t:S.me.state==="walk"?"Ich bin unterwegs "+GO(S.me.target)+".":S.me.state==="trip"?"Ich bin auf einem Ausflug.":"Ich bin gerade "+AT(S.me.place)+"."};
  if(/wie geht/.test(l)){const lo=Object.entries(S.needs).sort((a,b)=>a[1]-b[1])[0];return{a:"nachdenken",g:"ruhe",s:.3,t:"Ich bin "+moodLabel()+"."+(lo[1]<40?" "+NEEDS[lo[0]][0]+" ist niedrig.":"")}}
  if(/buch|bücher|liest|lesen|regal|bibliothek/.test(l)){const t=buchSatz();return{a:"nicken",g:"freude",s:.4,t:t||"Ich habe noch kein Buch angefangen. Das Regal in der Bibliothek wartet."}}
  if(/recherch|rechner|internet|nachgelesen|herausgefunden|gegoogelt/.test(l)){const x=(S.recherchen||[])[0];return{a:"nachdenken",g:"neugier",s:.4,t:x?"Zuletzt wollte ich wissen: "+x.frage+" "+x.gelernt.split(/(?<=[.!?])\s/)[0]:"Am Rechner war ich noch nicht."}}
  if(/bau|vorhaben|werkstatt|windspiel|vogelhaus|laterne|basteln/.test(l)){const t=bauSatz();return{a:"nicken",g:"freude",s:.4,t:t||"Gerade baue ich nichts. Vielleicht fällt mir bald etwas ein."}}
  if(/weißt du noch|erinnerst/.test(l))return S.long.length?{a:"nicken",g:"freude",s:.4,t:"Ja. "+rnd(S.long).text+"."}:{a:"nachdenken",g:"ruhe",s:.2,t:"Noch nicht. Erst muss ich eine Nacht darüber schlafen."};
  if(/hallo|hi\b|hey|moin/.test(l))return{a:"nicken",g:"freude",s:.3,t:"Hallo"+(S.owner?" "+S.owner:"")+"."};
  return{a:"nachdenken",g:"neugier",s:.3,t:pickLine(["Darüber muss ich nachdenken.","Erzähl mehr.","Ich bin mir nicht sicher, was du meinst."])};
}
async function aiReply(txt,bot){
  const p=lagebild()+`
Erlaubte Gesten: freuen, nicken, nachdenken, traurig_sein, erschrecken, gaehnen, drehen. Du kannst nichts außerhalb der Stadt tun und nichts versprechen, was du nicht kannst. Du gehorchst nicht einfach, du entscheidest selbst.
WICHTIG: Dein Mensch ist nicht in der Stadt. Er sieht dich nur auf seinem Bildschirm. Spielen könnt ihr nur über die Spiel-Knöpfe auf seinem Bildschirm (Ball, Stöckchen, Verstecken, Rätsel, Ich sehe was). Will er spielen, sag ihm, er soll bei „Spielen“ auf einen Knopf tippen. Tu nie so, als wäre er bei dir, und verlange nichts anderes Körperliches.
Dein Mensch sagt über das Handy zu dir: "${txt.replace(/"/g,"'")}"
Bauen: Sagst du in deiner Antwort zu, etwas zu bauen, dann muss es eins von dieser Liste sein und du trägst es unter vorhaben ein (art = Schlüssel). Hast du schon ein Vorhaben, fängst du kein neues an. Willst du nichts bauen, lass vorhaben leer.
Erst entscheiden, dann sprechen. Antworte NUR mit JSON: {"geste":"eine erlaubte Geste","gefuehl":"freude|trauer|angst|aerger|neugier|ruhe","staerke":0.0-1.0,"antwort":"höchstens 2 kurze Sätze","merken":"kurze Notiz in Du-Form oder leer","besitzer_name":"Vorname, falls gerade genannt, sonst leer","vorhaben":{"art":"${Object.keys(BAUWERKE).join("|")} oder leer","titel":"kurzer eigener Name","warum":"weil …"}}`;
  const j=await ask(p,"gespraech",bot);if(!j||!j.antwort)throw new Error("leer");
  return withBot(bot,()=>{
    if(j.besitzer_name&&/^[\p{L}-]{2,20}$/u.test(j.besitzer_name)&&j.besitzer_name!==S.owner){S.owner=j.besitzer_name;remember("name","Du heißt "+S.owner,.9)}
    if(j.vorhaben&&typeof j.vorhaben==="object"&&j.vorhaben.art)vorhabenStart(j.vorhaben.art,j.vorhaben.titel,j.vorhaben.warum,"gespraech");
    if(j.merken&&String(j.merken).length<120&&!BODILY.test(String(j.merken)))remember("chat-"+String(j.merken).toLowerCase().slice(0,30),String(j.merken),.55);
    return{a:j.geste,g:j.gefuehl,s:clamp(+j.staerke||.4,0,1),t:String(j.antwort).slice(0,220)};
  });
}
/* Gespräch mit dem eigenen Menschen. Antworten sind privat: nur der Besitzer sieht die Sprechblase. */
async function talk(txt){
  const bot=S,R_=rt(),me=S.me;
  if(R_.talking)return{text:"",busy:true};
  if(me.state==="trip"){S.notes.push({text:txt,read:false,t:stamp()});think("(Er ist auf Reise. Deine Nachricht liegt als Notiz bereit.)");return{text:"",info:"Er ist auf Reise. Deine Nachricht liegt als Notiz bereit."}}
  if(me.state==="sleep"){if(/wach|aufstehen|guten morgen/i.test(txt)){wakeUp("du");return{text:S.said[0]||""}}say("Mmh … zzz.",2500,true);remember("schlafrede","Im Schlaf deine Stimme gehört",.3);return{text:"Mmh … zzz."}}
  if(S.game&&(S.game.kind==="ichsehe"||S.game.kind==="raetsel")){const t=answer(txt);say(t,5000,true);log("Du: „"+txt.slice(0,80)+"“ – Ich: „"+t+"“");return{text:t}}
  R_.talking=true;stat("reden");need("gesell",12);S.trust=clamp(S.trust+.01,0,1);
  let r=null;
  if(brainOk(S)){setEx("curious",15000);say("…",15000,true);try{r=await aiReply(txt,bot)}catch(e){r=null}}
  return withBot(bot,()=>{
    R_.talking=false;if(!r)r=ruleReply(txt);
    const g=GEF[r.g]||GEF.ruhe,ak=AKT[r.a]||AKT.nachdenken;
    feel(g[0]*(.5+r.s),g[1]*(.5+r.s));setEx(ak[0]||g[2],4500);if(ak[1])anim(ak[1],2000);beep(ak[0]==="happy"?"happy":"think");
    say(r.t,Math.max(4500,r.t.length*75),true);log("Du: „"+txt.slice(0,80)+"“ – Ich: „"+r.t+"“");
    return{text:r.t};
  });
}


/* ================= Welt ================= */
function newNpcs(){return NPCDEF.map((d,i)=>{const p=PL[d.home].door;return{name:d.name,x:p[0],y:p[1]+25,state:"at",place:d.home,until:W.time+5+i*7,path:[],target:null,hidden:false,likes:Object.fromEntries(PUBLIC.map(k=>[k,rr2(.4,1.6)]))}})}
function newWorld(){W={v:1,time:realMin(),day:1,weather:{day:1,type:"klar",rain:false},npcs:[],robots:{},trainAt:0,epochMin:Math.floor(Date.now()/60000),budget:null};W.npcs=newNpcs();return W}
/* Alte Missverständnisse: Erinnerungen, in denen der Mensch etwas Körperliches in der Stadt tun soll. */
const BODILY=/\b(wirf|werf\w*|fang\w*|hol\w* (den|das|die)|mit ?(dir|mir|uns) (ball )?spiel\w*|mitspiel\w*|zusammen (ball )?spiel\w*|vorbeikomm\w*|besuch mich)\b/i;
function cleanBodily(b){for(const k of ["short","long"])if(Array.isArray(b[k]))b[k]=b[k].filter(m=>!BODILY.test(m.text||""));if(Array.isArray(b.said))b.said=b.said.filter(t=>!BODILY.test(t||""))}
function setWorld(w){
  W=w;W.robots=W.robots||{};if(!W.npcs||!W.npcs.length)W.npcs=newNpcs();
  for(const id in W.robots){const b=W.robots[id];b.fx=b.fx||{};cleanBodily(b);if(b.me.until-W.time>600)b.me.until=W.time;if(b.me.state==="walk"&&(!b.me.path||!b.me.path.length)){b.me.state="at";b.me.until=W.time}
    if(!b.bauGeprueft){b.bauGeprueft=true;b.deko=b.deko||[];if(!b.vorhaben)withBot(b,angekuendigt)}}
}
function getWorld(){return W}
function newDayWeather(){const r=Math.random();W.weather={day:W.day,type:r<.55?"klar":r<.8?"bewölkt":"Regen",rain:false}}
function worldMinute(){
  W.time++;if(W.time%1440===0){W.day++;newDayWeather()}
  const h=whour();
  if(W.weather.type==="Regen"&&W.time%30===0)W.weather.rain=Math.random()<.6;else if(W.weather.type!=="Regen")W.weather.rain=false;
  for(const nb of W.npcs){
    if(nb.state==="sleep"){if(h>=7&&h<21&&Math.random()<.05){nb.state="at";nb.hidden=false;nb.until=W.time+15}}
    else if(nb.state==="at"){if(W.time>=nb.until&&Date.now()>(nb.playUntil||0))npcDecide(nb);else if(!offline&&!nb.hidden&&!PL[nb.place].home&&Date.now()>(nb.talkUntil||0)&&Date.now()>(nb.playUntil||0)&&Math.random()<actChance(nb.place))doActivity(nb)}
  }
  for(const id in W.robots){const b=W.robots[id];if(b)withBot(b,minute)}
  if(!offline&&h>=6&&h<22&&Math.random()<1/90)trainRun();
}
function worldSecond(dt){
  const dist=WALKPX*dt;
  for(const id in W.robots){const b=W.robots[id];withBot(b,()=>{stepAgent(b.me,dist,b);if(b.game)gameTick()})}
  for(const n of W.npcs)stepAgent(n,dist,null);
  const now=Date.now();for(const[k,v]of BUB)if(v.until<now)BUB.delete(k);
}
function catchUp(mins){
  const n=Math.min(mins,1440);offline=true;
  try{for(let i=0;i<n;i++){worldMinute();for(const id in W.robots){const b=W.robots[id];if(b.me.state==="walk"||b.me.micro)withBot(b,()=>stepAgent(b.me,1e6,b))}for(const a of W.npcs)if(a.state==="walk"||a.micro)stepAgent(a,1e6,null)}}
  finally{offline=false}
  if(mins>n){const extra=mins-n;W.time+=extra;W.day+=Math.floor(extra/1440);for(const id in W.robots){const b=W.robots[id];b.time=W.time;b.day+=Math.floor(extra/1440);b.me.until=W.time}for(const a of W.npcs)a.until=W.time}
  if(mins>=10)for(const id in W.robots)withBot(W.robots[id],()=>log("Die Stadt stand "+(mins/60).toFixed(1).replace(".",",")+" Std. still (Server aus). Ich habe in der Zeit nach meinen Regeln weitergelebt."));
}
/* Hält die Weltuhr an der echten Uhrzeit (Ortszeit TZ). Einmal pro Sekunde aufrufen. */
function syncClock(){
  const nowE=Math.floor(Date.now()/60000);const el=nowE-(W.epochMin||nowE);
  if(el<0){W.epochMin=nowE;return}
  if(el>=1){if(el<=3){for(let i=0;i<el;i++)worldMinute()}else catchUp(el);W.epochMin=nowE}
  let d=((localMinute()-W.time%1440)%1440+1440)%1440;if(d>720)d-=1440;
  if(d!==0){W.time+=d;for(const id in W.robots){const b=W.robots[id];b.time=W.time;b.me.until+=d}for(const a of W.npcs)a.until+=d}
}

/* ================= Roboter anlegen, Sichten, Aktionen ================= */
function validCfg(c){c=c||{};const o={};for(const k in PARTS){const v=String(c[k]||"");o[k]=PARTS[k].o.some(x=>x[0]===v)?v:PARTS[k].o[0][0]}
  o.paint=PAINTS.includes(c.paint)?c.paint:PAINTS[0];o.light=LIGHTS.includes(c.light)?c.light:LIGHTS[0];return o}
const cleanName=(n,f)=>String(n||"").replace(/[<>"'`]/g,"").trim().slice(0,16)||f;
function pickHome(){const used=new Set(NPCDEF.map(d=>d.home));for(const id in W.robots)used.add(W.robots[id].home);return HOMESLOTS.find(h=>!used.has(h))||null}
function createRobot(cfg,name,keyHash){
  const home=pickHome();if(!home)return null;
  cfg=validCfg(cfg);name=cleanName(name,"Ion");
  const st=newState(cfg,name,home);st.id=crypto.randomBytes(5).toString("hex");st.keyHash=keyHash;st.fx={};st.bauGeprueft=true;st.deko=[];st.createdAt=Date.now();st.workRev=0;
  W.robots[st.id]=st;
  withBot(st,()=>{log("Ich bin aufgewacht. Ich bin "+name+": "+Object.keys(PARTS).map(k=>partName(k,cfg[k])).join(", ")+". Ich wohne jetzt in dieser Stadt.");think("Eine Stadt. Ich will verstehen, wie sie funktioniert.");setEx("curious",5000);say("Hallo. Ich bin "+name+". Ich sehe mich erst einmal um.",6000)});
  return st;
}
function rebuildRobot(b,cfg,name){withBot(b,()=>{
  cfg=validCfg(cfg);const old=traitsFor(S.cfg),nw=traitsFor(cfg);for(const k in TRAITS){S.traits[k]=clamp(S.traits[k]+(nw[k]-old[k])*.5,.05,.95);S.base[k]=nw[k]}
  S.cfg=cfg;S.name=cleanName(name,S.name);remember("umbau","Du hast mich umgebaut",1);log("Ich wurde umgebaut.");feel(.02,.3);setEx("curious",3500);say("Ich fühle mich anders. Ungewohnt.");
})}
function deleteRobot(id){delete W.robots[id];RTM.delete(id);BUB.delete(id);for(const k in W.robots){const r=W.robots[k].rel;if(r&&r[id])r[id].gone=true}}
function doingText(){const me=S.me;return me.state==="walk"?"unterwegs: "+PN(me.target):me.state==="sleep"?(me.place===S.home?"schläft zu Hause":"ist unterwegs eingeschlafen"):me.state==="trip"?"ist mit dem Zug unterwegs":(me.place===S.home?"ist zu Hause":me.place==="werkstatt"&&S.vorhaben?"baut in der Werkstatt an „"+S.vorhaben.titel+"“ ("+vorhabenP()+" %)":me.place==="bibliothek"&&rt().researching?"sitzt am Rechner der Bibliothek":me.place==="bibliothek"&&S.lesen&&B(S.lesen.buch)?"liest „"+kurzTitel(B(S.lesen.buch))+"“ in der Bibliothek":DOING[me.place]||"ist bei einem Nachbarn")}
function bubbleFor(id,viewer){const b=BUB.get(id);if(!b||b.until<Date.now())return null;if(b.priv&&b.priv!==viewer)return null;return{text:b.text,ms:b.until-Date.now()}}
/* Was alle sehen dürfen. Gedanken, Tagebuch, Gedächtnis, Gespräche bleiben privat. */
function publicView(viewerId){
  const robots=[];
  for(const id in W.robots){const b=W.robots[id];withBot(b,()=>{const me=S.me;const w0=S.works[0];
    robots.push({id,name:S.name,cfg:S.cfg,home:S.home,x:Math.round(me.x),y:Math.round(me.y),place:me.state==="walk"?me.target:me.place,state:me.state,hidden:!!me.hidden||me.state==="trip",moving:me.state==="walk"||!!me.micro,pose:me.pose||null,talk:Date.now()<(S.fx.talkUntil||0),umb:!!(W.weather.rain&&S.items.includes("Regenschirm")&&!me.hidden),toy:S.game&&S.game.kind==="zuspiel"?{k:"ball",x:Math.round(S.game.x),y:Math.round(S.game.y),from:S.game.from.map(Math.round),age:Date.now()-S.game.t,carry:false}:S.game&&(S.game.kind==="ball"||S.game.kind==="stock")?{k:S.game.toy,x:Math.round(S.game.x),y:Math.round(S.game.y),from:S.game.home.map(Math.round),age:Date.now()-S.game.t,carry:!!S.game.carry}:null,
      ex:curEx(),mood:moodLabel(),doing:doingText(),dirt:Math.round(S.dirt),rust:Math.round(S.rust),stickers:S.stickers,scratches:S.scratches,traits:traitWords(S.traits),
      anim:S.fx.anim&&Date.now()<S.fx.animUntil?{t:S.fx.anim,ms:S.fx.animUntil-Date.now()}:null,bub:bubbleFor(id,viewerId),workRev:S.workRev||0,work:w0?{titel:w0.titel,type:w0.type}:null,
      vorhaben:S.vorhaben?{titel:S.vorhaben.titel,art:S.vorhaben.art,p:vorhabenP(),material:!!S.vorhaben.bezahlt}:null,deko:(S.deko||[]).map(d=>({art:d.art,titel:d.titel,tag:d.tag}))})})}
  const npcs=W.npcs.map(n=>({name:n.name,x:Math.round(n.x),y:Math.round(n.y),state:n.state,hidden:!!n.hidden,place:n.state==="walk"?n.target:n.place,moving:n.state==="walk"||!!n.micro,pose:n.pose||null,talk:Date.now()<(n.talkUntil||0),bub:bubbleFor(n.name,viewerId)}));
  return{time:W.time,day:W.day,weather:{type:W.weather.type,rain:!!W.weather.rain},trainAt:W.trainAt||0,robots,npcs,now:Date.now()};
}
function privateView(b){return withBot(b,()=>{const o={};for(const k in S){if(k==="keyHash"||k==="works"||k==="skizzen")continue;o[k]=S[k]}o.doing=doingText();o.moodLabel=moodLabel();o.ex=curEx();o.worksCount=S.works.length;
  if(S.game){const g={...S.game};delete g.spot;delete g.ans;delete g.h2;o.game=g}o.regalListe=Object.entries(S.regal||{}).map(([id,e])=>{const b=B(id);return b?{id,titel:b.titel,autor:b.autor,jahr:b.jahr,art:b.art,thema:b.thema,fortschritt:Math.round(fortschritt(id)*100),fertig:!!e.fertig,abgebrochen:!!e.abgebrochen,note:e.note,zitate:e.zitate,gedanken:e.gedanken,gelernt:e.gelernt,jetzt:!!(S.lesen&&S.lesen.buch===id),zuletzt:e.zuletzt||e.start}:null}).filter(Boolean).sort((a,b)=>(b.jetzt-a.jetzt)||(b.zuletzt-a.zuletzt));delete o.regal;o.regalAnzahl=buecher.KATALOG.length;o.suchenProTag=config.get().searchesPerDay;o.websuche=!!config.get().webSearch;
  o.vorhabenP=vorhabenP();o.bauwerke=Object.fromEntries(Object.entries(BAUWERKE).map(([k,b])=>[k,b.n]));o.others=allOthers().map(x=>({id:x.id,name:x.name,npc:x.npc}));o.ai=brain.status(b,W);return o})}
function publicWorks(b){return b.works.slice(0,3).map(w=>({titel:w.titel,type:w.type,text:w.text||"",svg:w.svg||"",day:w.day,ort:w.ort,mood:w.mood,ai:w.ai}))}
function action(b,a){return withBot(b,()=>{
  switch(a.type){
    case"act":if(["loben","kritik","rufen"].includes(a.what))act(a.what);break;
    case"suggest":if(PL[a.place]&&(PUBLIC.includes(a.place)||a.place===S.home))suggest(a.place);break;
    case"wish":wish(String(a.id||""));break;
    case"gift":if(GIFTS[a.name])gift(a.name);break;
    case"note":{const v=String(a.text||"").trim().slice(0,300);if(v){S.notes.push({text:v,read:false,t:stamp()});think("(Notiz liegt bereit. Er liest sie, wenn er das nächste Mal überlegt.)")}break}
    case"like":{const w=S.works[+a.index];if(w&&!w.liked){w.liked=true;feel(.15,.1);S.trust=clamp(S.trust+.04,0,1);const pk=w.type==="bild"?"atelier":"bibliothek";S.prefs[pk]=(S.prefs[pk]||0)+.2;remember("like-"+w.titel,"Dir gefällt mein Werk „"+w.titel+"“",.8);if(S.me.state!=="sleep")say("Dir gefällt „"+w.titel+"“? Das bedeutet mir etwas.");S.workRev=(S.workRev||0)+1}break}
    case"play":play(a);break;
    case"hello":if(S.me.state!=="sleep"&&S.me.state!=="trip"&&Date.now()-(S.lastHello||0)>10*60000){S.lastHello=Date.now();need("gesell",6);feel(.06,.05);setEx("happy");say(S.owner?"Da bist du ja, "+S.owner+".":"Da bist du ja.",4500,true)}break;
  }
  return true;
})}
function talkTo(b,txt){return withBot(b,()=>talk(String(txt||"").slice(0,400)))}

module.exports={worldMinute,catchUp,newWorld,setWorld,getWorld,syncClock,worldSecond,createRobot,rebuildRobot,deleteRobot,publicView,privateView,publicWorks,action,talkTo,localMinute,PL,PUBLIC};

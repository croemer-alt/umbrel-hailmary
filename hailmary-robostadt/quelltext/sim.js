"use strict";
/* Small Souls (früher Robo-Stadt) – Simulation der gemeinsamen Welt (läuft dauerhaft auf dem Server).
   Abgeleitet vom 3D-Prototyp. Jede Funktion arbeitet auf dem "aktuellen" Roboter S,
   den withBot() für die Dauer eines Aufrufs setzt. W ist die gemeinsame Welt. */
const crypto=require("crypto");
const brain=require("./brain");
const buecher=require("./buecher");
const config=require("./config");
const TZ=process.env.TZ||"Europe/Berlin";
// Name der Stadt in der Welt (die App heißt „Small Souls“). Leer = Stadt hat noch keinen Namen.
// Hier eintragen, z. B. "Bitsbury": dann sehen ihn alle in der 3D-Seite und die Roboter kennen ihn.
const STADTNAME="Bitsbury";
const KLEINSTADT=STADTNAME?`ruhigen Kleinstadt namens ${STADTNAME}`:"ruhigen Kleinstadt";
const AI_GAP_MS=Math.max(1,+(process.env.AI_GAP_MIN||2))*60000;
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const rnd=a=>a[Math.floor(Math.random()*a.length)];
/* Text kürzen, ohne mitten im Wort abzubrechen; Gekürztes endet mit „…“. */
const kurz=(t,n)=>{t=String(t||"").trim();if(t.length<=n)return t;let c=t.slice(0,n);const sp=c.lastIndexOf(" ");if(sp>n*.6)c=c.slice(0,sp);return c.replace(/[\s,;:.\-–]+$/,"")+" …"};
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
  platz:{n:"Dorfplatz",area:[790,650,195,250],door:[850,650],fill:{gesell:16,ruhe:5},dur:[15,35],open:[6,23]},
  atelier:{n:"Atelier",x:540,y:740,w:200,h:160,door:[640,900],fill:{kreativ:42},dur:[40,70],open:[7,21],col:"#c4c1b9",ht:6},
  markt:{n:"Markt",x:1000,y:780,w:270,h:120,door:[1135,900],fill:{gesell:22,neugier:8},dur:[20,40],open:[8,18]},
  bowling:{n:"Bowlingbahn",x:1320,y:740,w:240,h:160,door:[1440,900],fill:{bewegung:36,gesell:18},dur:[30,50],open:[15,23],cost:2,col:"#584a63",ht:5.5},
  werkstatt:{n:"Werkstatt",x:560,y:1000,w:200,h:120,door:[660,1000],fill:{},dur:[20,30],open:[8,18],cost:2,col:"#66635c",ht:5},
  rathaus:{n:"Rathaus",x:1010,y:660,w:250,h:105,door:[1135,660],fill:{gesell:12,neugier:6},dur:[15,30],open:[7,22],stand:[1070,624,1200,650],col:"#b5aa94",ht:6.5}
};
const HOUSECOL=["#9c8f7e","#7f8a86","#a08470","#8a8f9c","#9a9a88","#8c7f8f","#a39783","#7d8a79","#958b80","#8f8574","#857d76",
  "#8e8676","#7a8580","#9b8a78","#858a96","#94947f","#8a7d88","#a0927c","#7b8676","#91897d","#8b8372","#80888a","#998a80"];
[100,415,985,1270,1590].forEach((dx,i)=>{PL["h"+i]={n:"Haus",x:dx-65,y:95,w:130,h:105,door:[dx,200],fill:{akku:30,ruhe:6},dur:[30,60],open:[0,24],home:1,col:HOUSECOL[i],ht:3.4}});
[120,300,900,1100,1300,1500].forEach((dx,i)=>{const k="h"+(i+5);PL[k]={n:"Haus",x:dx-65,y:1000,w:130,h:100,door:[dx,1000],fill:{akku:30,ruhe:6},dur:[30,60],open:[0,24],home:1,col:HOUSECOL[i+5],ht:3.4}});
/* Ostviertel (ab 1.15.0): Die beiden Hauptstraßen gehen nach Osten weiter, bei x=2200 verbindet
   eine zweite Querstraße. 12 neue Häuser (h11–h22) und 7 neue Bauplätze (G–N, L). */
const OSTHAEUSER=[1780,1930,2080,2330,2480,2630];
OSTHAEUSER.forEach((dx,i)=>{const k="h"+(11+i);PL[k]={n:"Haus",x:dx-65,y:95,w:130,h:105,door:[dx,200],fill:{akku:30,ruhe:6},dur:[30,60],open:[0,24],home:1,col:HOUSECOL[11+i],ht:3.4}});
OSTHAEUSER.forEach((dx,i)=>{const k="h"+(17+i);PL[k]={n:"Haus",x:dx-65,y:1000,w:130,h:100,door:[dx,1000],fill:{akku:30,ruhe:6},dur:[30,60],open:[0,24],home:1,col:HOUSECOL[17+i],ht:3.4}});
const QUER=[760,2200];
const PUBLIC=["waschanlage","bibliothek","bahnhof","kino","restaurant","park","platz","atelier","markt","bowling","werkstatt","rathaus"];
const HOMESLOTS=["h3","h4","h7","h8","h9","h10","h6","h5","h11","h17","h12","h18","h13","h19","h14","h20","h15","h21","h16","h22"];
const DOING={rathaus:"ist im Rathaus",home:"ruht sich zu Hause aus",bibliothek:"liest in der Bibliothek",kino:"sitzt im Kino",restaurant:"isst im Restaurant",park:"streift durch den Park",platz:"sitzt am Dorfplatz",atelier:"arbeitet im Atelier",markt:"bummelt über den Markt",bowling:"spielt Bowling",bahnhof:"steht am Bahnhof",waschanlage:"ist in der Waschanlage",werkstatt:"ist in der Werkstatt"};
const ACTN={rathaus:"Ins Rathaus",home:"Ausruhen",bibliothek:"Lesen",kino:"Kinogehen",restaurant:"Essengehen",park:"Spazieren im Park",platz:"Leutetreffen",atelier:"Arbeiten im Atelier",markt:"Verkaufen",bowling:"Bowling",bahnhof:"Ausflüge",waschanlage:"Waschen",werkstatt:"Reparieren"};
const LINES={rathaus:["Mal sehen, was am Brett hängt.","Die Glocke schlägt gleich.","Ordnung muss sein."],home:["Ruhe tut gut.","Ich sortiere meine Gedanken."],bibliothek:["Ein Buch über alte Brücken.","Hier ist es still.","Ich lese über Züge."],restaurant:["Die Suppe ist heute gut.","Noch ein Glas Öl, bitte."],park:["Die Ente ist wieder da.","Das Laub raschelt.","Eine Runde um den Teich."],platz:["Der Brunnen klingt beruhigend.","Mal sehen, wer heute vorbeikommt."],atelier:["Das Licht ist gut heute.","Noch ein Strich, dann ist es fertig.","Ich probiere etwas Neues."],markt:["Viel los heute.","Was die wohl verkaufen?"],bowling:["Die Kugel ist schwer.","Konzentration."],bahnhof:["Wohin der Zug wohl fährt?"],werkstatt:["Riecht nach Öl hier."]};
/* Kinoprogramm (seit 1.24.0): selbst erfundene Filme, alle drei Tage laufen drei andere. */
const FILMKATALOG=[
  {titel:"Die stille Fabrik",genre:"Drama",zeile:"Als die Maschinen schwiegen, begann das Zuhören.",motiv:"fabrik",farben:["#2d3a46","#e8a33d"]},
  {titel:"Signal aus dem Norden",genre:"Science-Fiction",zeile:"Jemand funkt zurück.",motiv:"signal",farben:["#14213d","#7fe3ff"]},
  {titel:"Der letzte Zug nach Ostende",genre:"Krimi",zeile:"Ein Abteil. Sechs Fahrgäste. Ein fehlender Koffer.",motiv:"zug",farben:["#3b1f1f","#f2c14e"]},
  {titel:"Rost und Regen",genre:"Liebesfilm",zeile:"Manche Geschichten brauchen Zeit, um anzusetzen.",motiv:"regen",farben:["#33414d","#ff8fb1"]},
  {titel:"Der Leuchtturmwärter",genre:"Abenteuer",zeile:"Eine Nacht. Ein Sturm. Ein Licht.",motiv:"leuchtturm",farben:["#0f2a3a","#ffd27a"]},
  {titel:"Kurbelherz",genre:"Komödie",zeile:"Wer zu viel aufzieht, läuft zu lange.",motiv:"herz",farben:["#5a1f3d","#ffcf4a"]},
  {titel:"Unter dem Kupfermond",genre:"Fantasy",zeile:"Einmal im Jahr leuchtet die Stadt anders.",motiv:"mond",farben:["#1d1a33","#e08a4a"]},
  {titel:"Schrauben im Schnee",genre:"Familienfilm",zeile:"Der kälteste Winter. Die wärmste Werkstatt.",motiv:"schnee",farben:["#20384a","#e9f2f7"]},
  {titel:"Die Uhr am Rathaus",genre:"Krimi",zeile:"Sie ging eine Minute vor. Seit 30 Jahren.",motiv:"uhr",farben:["#2a2420","#d6b26a"]},
  {titel:"Ölwechsel",genre:"Roadmovie",zeile:"1000 Kilometer. Ein Tank. Zwei alte Freunde.",motiv:"strasse",farben:["#3a2a18","#ff9a3d"]},
  {titel:"Das Gewächshaus",genre:"Drama",zeile:"Was wächst, wenn niemand hinsieht?",motiv:"pflanze",farben:["#1f3a2a","#9be27a"]},
  {titel:"Antenne 7",genre:"Science-Fiction",zeile:"Sie empfängt Dinge, die noch nicht passiert sind.",motiv:"antenne",farben:["#1a1f2e","#b88cff"]}];
const FILMS=FILMKATALOG.map(f=>f.titel);
function filmeJetzt(){const n=FILMKATALOG.length,r=Math.floor((W.day||1)/3);return[0,1,2].map(i=>FILMKATALOG[(r*3+i)%n])}
const TRICKS=["Pirouette","Rückwärtsfahren auf einem Rad","Zeitlupen-Winken","Kopfnicken im Takt"];
const SOUV=[["am Meer","eine Muschel"],["in den Bergen","einen Bergkristall"],["in der großen Stadt","eine Fahrkarte"],["im Wald","einen Tannenzapfen"],["an einem See","einen glatten Stein"]];
const isOpen=(k,h)=>{const o=PL[k].open;return h>=o[0]&&h<o[1]&&!kaputt(k)};
const center=k=>{const p=PL[k];return p.area?[p.area[0]+p.area[2]/2,p.area[1]+p.area[3]/2]:[p.x+p.w/2,p.y+p.h/2]};
function standPoint(k){const p=PL[k];
  if(p.stand){const a=p.stand;return[rr2(a[0],a[2]),rr2(a[1],a[3])]}
  if(p.spots)return rnd(p.spots).map(v=>v+rr2(-14,14));
  if(k==="platz"){
    // Dorfplatz (x 790–985): Brunnen links (850,760), Bühne rechts (x 935–980, y 700–830).
    // Beim Stadtfest stehen alle vor der Bühne, sonst irgendwo auf dem Platz, nie im Brunnen oder auf der Bühne.
    // Brunnenbecken hat 46 Einheiten Radius, ein Roboter ist ~12 breit → mind. 58 Abstand zur Brunnenmitte.
    // Der Dirigent steht beim Chor bei (922,765) → dort 20 Einheiten frei halten.
    const frei=(x,y)=>Math.hypot(x-850,y-760)>58&&Math.hypot(x-922,y-765)>20;
    const zuschauer=(x0,x1,y0,y1)=>{for(let i=0;i<20;i++){const x=rr2(x0,x1),y=rr2(y0,y1);if(frei(x,y))return[x,y]}return[rr2(905,915),rr2(705,725)]};
    if(W.stadt&&W.stadt.fest)return zuschauer(860,926,700,830);
    if(W.stadt&&W.stadt.sportLive&&W.stadt.sportLive.art==="chor")return zuschauer(860,912,705,825);   // Zuschauer vor der Bühne
    for(let i=0;i<12;i++){const x=rr2(805,925),y=rr2(665,885);if(frei(x,y))return[x,y]}
    return[880,860]}
  if(k==="markt")return[rr2(1015,1255),rr2(905,928)];
  if(p.door[1]>=1000)return[p.door[0]+rr2(-40,40),p.door[1]-rr2(10,30)];
  if(p.door[1]<300)return[p.door[0]+rr2(-30,30),p.door[1]+rr2(18,40)];
  if(p.door[1]>800)return[p.door[0]+rr2(-50,50),p.door[1]+rr2(8,26)];
  return[p.door[0]+rr2(-70,70),p.door[1]+rr2(28,90)];
}
/* Weg von einer Tür zur Straße. Steht ein Gebäude dazwischen (Bauplätze in der Häuserreihe oben),
   geht der Weg erst ein Stück nach unten, dann seitlich zur nächsten Lücke und erst dort zur Straße. */
function zurStrasse(k){
  const d=PL[k].door,ry=ROWY(d[1]),y0=Math.min(d[1],ry)+1,y1=Math.max(d[1],ry)-1;
  const frei=x=>!Object.keys(PL).some(o=>{if(o===k)return false;const p=PL[o];const[a,b,w,h]=p.area||[p.x,p.y,p.w,p.h];return x+12>a&&x-12<a+w&&y1>b&&y0<b+h});
  if(frei(d[0]))return[[d[0],ry]];
  const my=d[1]<ry?d[1]+48:d[1]-48;
  const fr=x=>!Object.keys(PL).some(o=>{if(o===k)return false;const p=PL[o];const[a,b,w,h]=p.area||[p.x,p.y,p.w,p.h];return x+12>a&&x-12<a+w&&Math.max(my,ry)>b&&Math.min(my,ry)<b+h});
  // Abzweig zum nächsten vorhandenen Fußweg (Hauswege, Bahnhofsweg); dieselbe Rechnung zeichnet die Seite als Pflaster.
  const wege=Object.keys(PL).filter(o=>o!==k&&!PL[o].area&&ROWY(PL[o].door[1])===ry&&(PL[o].door[1]<ry)===(d[1]<ry)).map(o=>PL[o].door[0]).filter(fr).sort((a,b)=>Math.abs(a-d[0])-Math.abs(b-d[0]));
  if(wege.length)return[[d[0],my],[wege[0],my],[wege[0],ry]];
  for(let i=5;i<500;i+=5)for(const x of [d[0]-i,d[0]+i])if(fr(x))return[[d[0],my],[x,my],[x,ry]];
  return[[d[0],ry]];
}
function route(from,to){
  const a=PL[from].door,b=PL[to].door,ya=ROWY(a[1]),yb=ROWY(b[1]);
  const pts=[[a[0],a[1]],...zurStrasse(from)];
  if(ya!==yb){const q=QUER.reduce((m,c)=>Math.abs(a[0]-c)+Math.abs(b[0]-c)<Math.abs(a[0]-m)+Math.abs(b[0]-m)?c:m);pts.push([q,ya],[q,yb])}
  pts.push(...zurStrasse(to).reverse(),[b[0],b[1]],standPoint(to));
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
const PN=k=>k===S.home?"Zuhause":!PL[k]?"in der Stadt":PL[k].home?"bei einem Nachbarn":PL[k].n;
const GOP={rathaus:"ins Rathaus",waschanlage:"zur Waschanlage",bibliothek:"in die Bibliothek",bahnhof:"zum Bahnhof",kino:"ins Kino",restaurant:"ins Restaurant",park:"in den Park",platz:"zum Dorfplatz",atelier:"ins Atelier",markt:"zum Markt",bowling:"zur Bowlingbahn",werkstatt:"in die Werkstatt"};
const ATP={rathaus:"im Rathaus",waschanlage:"in der Waschanlage",bibliothek:"in der Bibliothek",bahnhof:"am Bahnhof",kino:"im Kino",restaurant:"im Restaurant",park:"im Park",platz:"am Dorfplatz",atelier:"im Atelier",markt:"auf dem Markt",bowling:"auf der Bowlingbahn",werkstatt:"in der Werkstatt"};
const AT=k=>k===S.home?"zu Hause":ATP[k]||"bei einem Nachbarn";
const GO=k=>k===S.home?"nach Hause":GOP[k]||"zu einem Nachbarn";
const NEEDWHY={akku:"mein Akku ist schwach",ruhe:"ich brauche Ruhe",neugier:"ich will etwas Neues erfahren",gesell:"mir fehlt Gesellschaft",kreativ:"ich will etwas erschaffen",bewegung:"ich muss mich bewegen"};
function log(text,cls){S.diary.unshift({t:stamp(),text,cls});S.diary=S.diary.slice(0,50)}
/* Gedanken: nicht wörtlich und nicht sinngemäß wiederholen (gleiche Wörter oder gleiche Wendung wie eben). */
const gedWorte=t=>String(t).toLowerCase().replace(/[^a-zäöüß0-9 ]+/g," ").split(/\s+/).filter(Boolean);
function gedankeWiederholt(text){
  const w=gedWorte(text),set=new Set(w.filter(x=>x.length>3));if(!w.length)return false;
  const gr=[];for(let i=0;i+2<w.length;i++){const g=w.slice(i,i+3);if(g.some(x=>x.length>=7))gr.push(g.join(" "))}
  let wendung=0;
  for(const x of S.thoughts.slice(0,10)){
    if(x.text===text)return true;
    const v=new Set(gedWorte(x.text).filter(y=>y.length>3));let gl=0;for(const y of set)if(v.has(y))gl++;
    if(set.size>=3&&gl/Math.max(1,Math.min(set.size,v.size))>=.7)return true;
    const xs=" "+gedWorte(x.text).join(" ")+" ";if(gr.some(g=>xs.includes(" "+g+" ")))wendung++}
  return wendung>=1}
function think(text,ai){if(offline)return false;if(S.thoughts.slice(0,15).some(x=>x.text===text))return false;if(ai&&gedankeWiederholt(text))return false;S.thoughts.unshift({t:hh(S.time),text,ai:!!ai});S.thoughts=S.thoughts.slice(0,30);return true}
function feel(dv,da){if(dv<0)dv*=VORSICHT;S.mood.v=clamp(S.mood.v+dv,-1,1);S.mood.a=clamp(S.mood.a+(da||0),-1,1)}
function need(k,d){S.needs[k]=clamp(S.needs[k]+d,0,100)}
function stat(k,n){S.stats[k]=(S.stats[k]||0)+(n||1)}
/* Datenschutz (seit 1.33.0): Erinnerungen, die vom eigenen Menschen stammen (Notizen, Chat, Rat, Lob, Wünsche, Geschenke,
   Draußen-Antworten), bleiben zwischen Roboter und Mensch. Sie gehen nicht in Gespräche mit anderen, Sprechblasen oder Werke. */
const PRIVAT_KEY=/^(notiz-|chat-|buchwunsch-|rat-|kandtipp|wahltipp-|lob-|kritik-|wunsch-nein|wunsch-ok-|wunsch-(?!erfuellt)|geschenk-|like-|draussen-)/;
const privat=m=>PRIVAT_KEY.test((m&&m.key)||"");
const oeffentlich=L=>(L||[]).filter(m=>!privat(m));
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
function say(text,ms,priv){if(text!=="…"){S.said.unshift(text);S.said=S.said.slice(0,8)}bubble(S.id,text,ms,priv?S.id:null)}
function pickLine(arr){const f=arr.filter(x=>!S.said.includes(x));return rnd(f.length?f:arr)}

/* ================= Bewegung ================= */
function goTo(ag,to,opts){
  opts=opts||{};const from=PL[ag.place]?ag.place:"platz";if(!PL[to])to="platz";
  if(from===to&&ag.state==="at"){ag.until=W.time+(opts.dur||30);ag.mitte=null;return}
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
  if(!PL[ag.target])ag.target="platz";
  const k=ag.target,p=PL[k];ag.place=k;ag.state="at";ag.mitte=null;
  ag.until=W.time+(ag.dur||Math.max(6,Math.round(rr2(...(p.dur||[30,60]))*STAY)));ag.pose=null;ag.hidden=!!p.inside;
  if(ag.sleepOnArrive){ag.sleepOnArrive=false;if(isMe)withBot(isMe,()=>fallAsleep("abend"));else{ag.state="sleep";ag.hidden=true}return}
  if(isMe)withBot(isMe,()=>onArrive(k));
}

/* ================= Entscheidungen ================= */
function scorePlaces(){
  const n=S.needs,t=S.traits,h=hour(),out=[];
  for(const k of PUBLIC.concat([S.home])){
    const p=PL[k];if(!isOpen(k,h)||!isOpen(k,Math.min(23.99,h+.5)))continue;
    const afford=S.coins>=(p.cost||0)||sportFrei(k)||(jobMoeglich(k)&&(S.geldSorge||!!(planPunkt(k,h)||{}).job));
    let s=0;for(const q in p.fill){s+=p.fill[q]/30*Math.pow((100-n[q])/100,2)*100}
    if(k===S.home&&n.akku<35)s+=40;
    if(k===S.home&&hausBereit())s+=26+t.verspielt*10+(100-n.kreativ)*.25;
    if(k==="markt"&&S.bilder>0)s+=25+S.bilder*10;
    if(k==="bahnhof")s=(S.day<2||S.day-(S.lastTrip||-9)<2)?-99:(100-n.neugier)*.4*(.4+t.mut)+t.fernweh*50-12;
    if(k==="waschanlage")s=S.dirt<30?-99:(S.dirt-35)*(1+t.wasch)*1.3;
    if(k==="werkstatt"){s=S.rust<15?-99:(S.rust-10)*1.6;const v=S.vorhaben;if(v&&(v.bezahlt||S.coins>=v.mat)&&!(v.heuteTag===S.day&&v.heute>=PRO_TAG))s=Math.max(s,22+(100-n.kreativ)*.45+t.verspielt*15+(S.wish&&S.wish.id==="bauen"?40:0))}
    if(k==="bau"){const b=stadt().bau,a=stadt().amt;s=!b||(S.helfTag===S.day&&(S.helfHeute||0)>=90)?-99:14+t.gesellig*22+(100-n.bewegung)*.15+((S.stadtWuensche||[]).some(x=>x.art===b.art)?18:0)+(a&&S.rel[a.id]?S.rel[a.id].f*15:0)+(a&&a.id===S.id?20:0)}
    if(k==="kino")s*=.7+t.neugier*.6;
    if(k==="bibliothek")s*=.6+t.neugier*.8;
    if(k==="bowling")s*=.35+sportVon("bowling").lust*1.3;
    if(k==="s_abendcafe"&&sportDa("darts"))s*=.75+sportVon("darts").lust*.6;
    for(const art in SPORT)if(k===SPORT[art].ort&&vereinsTermin(art,S.id)){
      // Eine Probe lässt geplante Arbeit nicht platzen, wenn das Geld knapp ist; Auftritte bleiben wichtig.
      const job=(planHeute()||{punkte:[]}).punkte.some(x=>!x.done&&x.job&&h>=x.von-.25&&h<x.bis);
      s+=termin(art).typ==="probe"&&(job||(S.geldSorge&&S.job))?20:95}
    if(k==="platz"&&verein("chor")&&abendFenster("chor")&&!auftrittVorbei("chor"))s+=35;   // zum Chorkonzert zuhören
    if(k==="platz"||k==="markt")s*=.6+t.gesellig*.8;
    if(k==="park")s*=.6+t.ruhig*.5+t.verspielt*.3;
    if(k==="atelier")s*=.6+t.verspielt*.5;
    if(W.weather.rain&&(k==="park"||k==="platz"))s*=.5;
    s+=(S.prefs[k]||0)*25;
    if(S.wish&&S.wish.place===k)s+=70;
    s+=zielBonus(k)+vorsatzBonus(k)+anliegenBonus(k);
    if(k==="platz"&&stadt().fest)s+=80;
    if(k==="rathaus"&&S.redeOffen&&stadt().wahl)s+=55;
    if(k==="rathaus"){const st=stadt(),w=st.wahl,h0=hour();if(w&&W.day===w.wahlTag&&h0>=17&&h0<18)s+=45;if(st.wahlfeier&&W.time<st.wahlfeier.bis)s+=40;if(Object.values(st.kaputt||{}).some(a=>!a.von)&&!S.auftrag&&h0>=8&&h0<17)s+=12+handwerk()*30+(S.coins<10?15:0)}
    if(k==="markt"&&wuensche().some(w=>w.art==="item"&&S.coins>=w.preis+5&&S.day-w.tag>=2))s+=40;
    if(k==="bahnhof"&&s>-99&&wuensche().some(w=>w.art==="reise")&&S.coins>=8)s+=25;
    const friends=allOthers().filter(x=>x.place===k&&x.state==="at"&&(S.rel[x.id]?.f||0)>.3);
    if(friends.length)s+=15*(.5+t.gesellig);
    s+=planBonus(k)+folgenBonus(k,friends);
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
  if(planPunkt(k,hour()))r.push("das hatte ich mir heute vorgenommen");
  if(S.geldSorge&&JOBS[k])r.unshift("ich muss erst was verdienen");
  if(k==="platz"&&stadt().fest)r.push("heute ist Stadtfest");
  else if(k==="rathaus"&&S.redeOffen&&stadt().wahl)r.push("ich will meine Wahlrede halten");
  else if(k==="rathaus"&&stadt().wahl&&W.day===stadt().wahl.wahlTag)r.push("heute wird dort gewählt");
  else if(k==="rathaus"&&stadt().wahlfeier&&W.time<stadt().wahlfeier.bis)r.push("dort wird die Wahl gefeiert");
  else if(k==="rathaus"&&Object.values(stadt().kaputt||{}).some(a=>!a.von))r.push("dort hängt ein Reparaturauftrag");
  if(k==="bau"&&stadt().bau){r.push("ich helfe beim Bau: "+stadt().bau.titel);return r.join(", ")}
  if(k==="markt"&&wuensche().some(w=>w.art==="item"&&S.coins>=w.preis+5&&S.day-w.tag>=2))r.push("ich kann mir endlich etwas von meiner Wunschliste kaufen");
  {const z=ziele().find(z=>zielBonus(k)>0);if(z&&zielBonus(k)>=14)r.push("das bringt mich meinem Ziel näher");}
  {const a=(S.anliegen||[]).find(a=>{const o=anliegenZiel(a);return o&&o.place===k});if(a)r.unshift("ich will "+a.name+" etwas "+(/\?/.test(a.was)?"fragen":"sagen"))}
  if(vorsatzBonus(k)>=14)r.push("das passt zu meinem Vorsatz: "+S.vorsatz.text.replace(/[.!]+$/,""));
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
  if(S.job&&me.place!==S.job.k)jobEnde();
  if(S.auftrag&&S.auftrag.arbeit&&me.place===S.auftrag.k)auftragSchritt();
  if(S.pending){const pk=S.pending;S.pending=null;think("Ich gehe "+GO(pk)+", weil du mich darum gebeten hast.");goTo(me,pk);return}
  // Nachts (22–6 Uhr) wird immer geschlafen, auch wenn die Ruhe noch hoch ist:
  // Schlaf ist auch die Zeit, in der der Tag sortiert wird (Gedächtnis, Charakter).
  const nacht=istNacht(h);
  if(me.place===S.home&&nacht){fallAsleep("abend");return}
  if(n.ruhe<22||nacht){think(n.ruhe<22?"Ich bin erschöpft. Nach Hause.":schlafTyp()==="fruehaufsteher"?"Für mich ist jetzt Schlafenszeit. Morgen geht es früh los.":"Es ist spät. Zeit zu schlafen.");goTo(me,S.home,{sleep:true});return}
  if(h>=19&&h<22&&!offline){const t=S.traits;
    if(t.neugier>.5&&n.neugier<50&&Math.random()<.25)stadtWunsch("lesesaal","abends hat die Bibliothek schon zu, wenn ich lesen möchte","zu");
    else if(n.gesell<45&&Math.random()<.2)stadtWunsch("abendcafe","abends trifft man kaum noch jemanden","mangel");
    else if(W.weather.type==="klar"&&t.neugier>.45&&Math.random()<.12)stadtWunsch("sternwarte","abends ist der Himmel so klar, aber man sieht die Sterne nicht richtig","mangel")}
  if(!planHeute()&&h>=6&&h<20)tagesplanMachen();
  if(S.auftrag&&auftragSchritt())return;
  if(anliegenGang())return;
  if(geldSorgeEntscheiden())return;
  if(S.vorhaben&&!S.vorhaben.bezahlt&&S.day-S.vorhaben.tag>10){log("Vorhaben „"+S.vorhaben.titel+"“ aufgegeben, das Material war zu teuer.");S.vorhaben=null}
  if(!S.vorhaben&&S.day-(S.lastBauTag||0)>=3&&h>=8&&h<16&&Math.random()<.035*(.5+S.traits.verspielt)*(n.kreativ<60?1.5:1))vorhabenIdee("selbst");
  const list=scorePlaces();
  let pick=list.find(x=>x.afford)||{k:S.home,s:0,friends:[]};
  if(brainOk(S)&&!offline&&Date.now()-S.lastAI>AI_GAP_MS&&!rt().aiBusy){S.lastAI=Date.now();aiDecide(list,pick);return}
  think(pick.k===me.place?"Ich bleibe noch hier.":"Ich gehe "+GO(pick.k)+", denn "+why(pick.k,pick)+".");
  goTo(me,pick.k);
}
function onArrive(k){
  const p=PL[k];stat("visit-"+k);S.visits[k]=(S.visits[k]||0)+1;S.lastAct=k;heuteWar(k);planErledigt(k);
  if(S.auftrag&&k==="werkstatt"&&!S.auftrag.material){S.auftrag.material=true;S.me.rost=false;say("Material für die Reparatur geholt.",3500);return}
  if(S.auftrag&&k===S.auftrag.k){S.auftrag.arbeit=true;const a=stadt().kaputt&&stadt().kaputt[k];say(a?"Dann wollen wir mal. "+a.was[0].toUpperCase()+a.was.slice(1)+".":"Ich repariere.",4500);anim("spin",1200);return}
  if(JOBS[k]&&jobVielleicht(k)){verschleiss(k,.5);return}
  if(k===S.home){const hp=S.haus&&S.haus.projekt;if(hp)hp.amHaus=false;if(hp&&hausBereit()){hp.amHaus=true;S.me.until=S.time+Math.round(rr2(40,80));
    const P=PL[k],dir=P.door[1]>=P.y+P.h-1?1:-1;S.me.micro=[P.door[0]+rr2(-45,45),P.door[1]+dir*14];S.me.pose="look";
    if(!offline)say(hp.min?"Weiter an meinem Haus: "+hp.titel+".":"Heute fange ich am Haus an: "+hp.titel+".");return}}
  const nurBauen=k==="werkstatt"&&S.vorhaben&&S.rust<15;S.me.rost=k==="werkstatt"&&!nurBauen;
  if(k==="werkstatt"&&S.vorhaben){S.me.until=S.time+Math.round(rr2(40,70));if(nurBauen){say(S.vorhaben.min?"Weiter an „"+S.vorhaben.titel+"“.":"Jetzt baue ich „"+S.vorhaben.titel+"“.");return}}
  if(p.cost&&!sportFrei(k)){if(S.coins<p.cost){say("Nicht genug Münzen.");feel(-.02,0);S.me.until=S.time+3;return}buchen(-p.cost,KASSE[k]||p.n);stadtKasse(p.cost,S.name+": "+(KASSE[k]||p.n))}
  verschleiss(k,1);
  if(S.visits[k]===1&&!p.home)remember("first-"+k,"Zum ersten Mal: "+p.n,.6);
  if(k==="rathaus"&&S.redeOffen&&stadt().wahl){redeHalten();return}
  if(k==="rathaus"){rathausBesuch();}
  if(k==="platz"&&stadt().bau&&!stadt().fest&&Math.random()<.25)spende(1);
  if(k==="bau"&&stadt().bau){say(rnd(["Ich packe mit an.","Wo kann ich helfen?","Auf geht's, weiterbauen."]));spende(3);return}
  if((k==="bibliothek"||k==="restaurant")&&allOthers().filter(o=>o.place===k&&o.state==="at").length>=3)stadtWunsch(k==="bibliothek"?"lesesaal":"abendcafe",k==="bibliothek"?"in der Bibliothek war es so voll, dass kaum ein Platz frei war":"im Restaurant war kein Tisch mehr frei","voll");
  if(k==="markt"&&S.bilder<=0)selbstKaufen();
  if(k==="markt"&&S.bilder>0){const g=S.bilder*3;buchen(g,(S.bilder>1?S.bilder+" Skizzen":"1 Skizze")+" auf dem Markt verkauft");say((S.bilder>1?S.bilder+" Skizzen":"Eine Skizze")+" verkauft. +"+g+" Münzen.");beep("coin");feel(.15,.15);setEx("happy");remember("verkauf","Skizzen auf dem Markt verkauft",.6);log("Skizzen für "+g+" Münzen verkauft.");S.bilder=0;for(const x of S.skizzen||[])if(!x.verkauft){x.verkauft=true;x.verkauftTag=S.day}S.workRev=(S.workRev||0)+1;selbstKaufen();return}
  if(k==="bahnhof"){S.me.state="trip";S.me.hidden=true;S.me.until=S.time+Math.round(rr2(90,180));{const rw=wuensche().find(w=>w.art==="reise");S.me.trip=rw?SOUV.find(x=>x[0]===rw.ziel)||rnd(SOUV):rnd(SOUV)}trainRun();say("Ich fahre ein Stück mit dem Zug.");log("Mit dem Zug weggefahren.");S.lastTrip=S.day;stat("ausflug");return}
  if(k==="waschanlage"){const love=S.traits.wasch;say(love>.2?"Endlich! Bürsten!":love<-.2?"Na gut. Aber nur kurz.":"Einmal sauber, bitte.");return}
  if(k==="kino"){S.me.film=rnd(filmeJetzt()).titel;say("Heute läuft „"+S.me.film+"“.",3500)}
  else if(k==="bibliothek"&&buecher.verfuegbar())bibliothekAnkunft();
  else if(LINES[k]&&Math.random()<.5)say(pickLine(LINES[k]));
}
function finish(k){
  if(S.job&&S.job.k===k)jobEnde();
  if(k==="waschanlage"){const love=S.traits.wasch;S.dirt=0;if(love>.2){feel(.2,.2);setEx("excited");say("Herrlich. Wie neu.");remember("wasch","Waschanlage, herrlich",.4)}else if(love<-.2){feel(-.02,.2);setEx("angry");say("Brrr. Nie wieder. Bis zum nächsten Mal.");remember("wasch","Waschanlage, furchtbar",.5)}else{feel(.08,0);say("Sauber.")}stat("wasch")}
  if(k==="werkstatt"&&S.me.rost){S.me.rost=false;S.rust=Math.max(0,S.rust-60);feel(.1,0);say("Rost ist weg. Die Kratzer lasse ich dran.");remember("werkstatt","In der Werkstatt den Rost entfernen lassen",.4)}
  if(k==="atelier"){S.bilder++;skizzieren();maybeMem("atelier","Im Atelier gearbeitet",.35);stat("kreativ");tryCreate("bild");if(!S.items.includes("Pinsel")&&Math.random()<.3)itemWunsch("Pinsel","weil ich im Atelier so gern zeichne und das auch draußen möchte");else if(S.traits.gesellig>.5&&Math.random()<.08)stadtWunsch("buehne","damit man zeigen kann, was man im Atelier gemacht hat","mangel")}
  if(k==="kino"&&S.me.film){remember("film-"+S.me.film,"Den Film „"+S.me.film+"“ gesehen",.5);say("Der Film war "+(Math.random()<.7?"gut.":"seltsam."));stat("kino")}
  if(k==="bibliothek"){stat("lesen");const nx=TRICKS.find(x=>!S.tricks.includes(x));if(nx&&Math.random()<.3){S.tricks.push(nx);say("Gelernt: "+nx+".");anim("spin",1600);feel(.12,.15);remember("trick-"+nx,"Neue Fähigkeit: "+nx,.8)}const bw=rt().buchWerk;if(bw&&B(bw)){rt().buchWerk=null;if(!rt().creating&&S.lastWorkDay!==S.day&&!offline){createWork("text","",'über das Buch „'+B(bw).titel+'“ von '+B(bw).autor+', das du gerade ausgelesen hast');return}}tryCreate("text")}
  if(k==="park"){if(!S.items.includes("Ball")&&S.traits.verspielt>.45&&Math.random()<.25)itemWunsch("Ball","weil ich im Park gern spielen würde");else if(S.traits.verspielt>.55&&S.needs.bewegung<55&&Math.random()<.15)stadtWunsch("spielplatz","im Park fehlt etwas zum Toben","mangel");maybeMem("park","Im Park spazieren gewesen",.35);if(Math.random()<.04){S.scratches++;say("Autsch, an einem Ast hängengeblieben.");feel(-.01,.2);remember("kratzer","Im Park einen Kratzer geholt",.6)}tryCreate("text")}
  if(k===S.home){tryCreate("text");ideeVielleicht();if(!S.items.includes("Blume")&&S.needs.gesell<45&&Math.random()<.2)itemWunsch("Blume","damit es zu Hause nicht so leer ist")}
  if(k==="bibliothek"&&!S.items.includes("Buch")&&Math.random()<.15)itemWunsch("Buch","damit ich auch draußen auf einer Bank lesen kann");
  if(k==="restaurant")maybeMem("essen","Im Restaurant gegessen",.3);
  if(k==="bowling"){sportUeben("bowling",istMitglied("bowling",S.id)?1.3:1)}
  if(k==="bowling"&&!allOthers().some(n=>n.place==="bowling"&&n.state==="at")){if(Math.random()<.1+sportVon("bowling").k*.005){sportLust("bowling",.02);say("Alle zehn.");feel(.15,.3);setEx("excited");remember("strike","Beim Bowling alle zehn getroffen",.6);addSticker("pin","Bowling-Kegel für den ersten Strike");stolzSetzen("beim Bowling alle zehn getroffen","Ich habe beim Bowling alle zehn getroffen!");wunschErfuellt("strike","beim Bowling geschafft")}else{if(Math.random()<.4){say("Daneben.");feel(-.02,.1);sportLust("bowling",-.01)}if(Math.random()<.25)wunschNeu({key:"strike",art:"strike",titel:"Beim Bowling einmal alle zehn treffen",warum:"weil ich es immer knapp verpasse"})}}
  if(k==="bowling")vereinPruefen("bowling");
  if(k==="s_abendcafe"&&sportDa("darts")){const x=sportVon("darts");
    if(Math.random()<.25+x.lust*.6){sportUeben("darts",istMitglied("darts",S.id)?1.3:1);
      if(Math.random()<.005+x.k*.0015){sportLust("darts",.03);feel(.15,.3);setEx("excited");say("Hundertachtzig!",4000);remember("180","Im Rusty Cog eine 180 geworfen",.7);log("Im Rusty Cog habe ich eine 180 geworfen: dreimal die Triple-20!")}
      else maybeMem("darts","Im Rusty Cog Darts geübt",.3)}
    vereinPruefen("darts")}
  if(S.wish&&S.wish.place===k&&!S.wish.type){wishDone()}
}
function tripReturn(){
  const me=S.me,[wo,was]=me.trip||rnd(SOUV);
  me.state="at";me.hidden=false;me.place="bahnhof";me.until=S.time+5;
  S.souvenirs.push(was+" ("+wo+")");need("neugier",45);feel(.25,.25);trainRun();setEx("excited",4000);
  say("Ich war "+wo+". Ich habe "+was+" mitgebracht.");
  remember("ausflug-"+wo,"Ausflug "+wo+", "+was+" mitgebracht",.9);log("Zurück vom Ausflug "+wo+".");addSticker("zug","Zug-Aufkleber vom ersten Ausflug");
  if(S.wish&&S.wish.place==="bahnhof")wishDone();
  wunschErfuellt("reise-"+wo,"mit dem Zug hingefahren");
  if(wo==="am Meer"&&Math.random()<.5)stadtWunsch("leuchtturm","seit ich am Meer war und einen Leuchtturm gesehen habe","erlebnis");
}

/* ================= Werke ================= */
function tryCreate(type){
  if(rt().creating||offline)return;const h=hour();
  const wishType=S.wish&&S.wish.type===type;
  const z=ziele().find(x=>x.art==="serie"&&x.werk===type);
  if(z&&S.lastWorkDay!==S.day&&h>=9&&h<21&&Math.random()<.85){createWork(type,"",serienAnlass(z),z.id);return}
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
  const mem=oeffentlich(S.short.concat(S.long)).map(m=>m.text);const a=mem.length?rnd(mem):"Ein ruhiger Tag";
  const ml=moodLabel();
  return{titel:rnd(["Notiz","Am Abend","Was blieb","Kleine Beobachtung"])+" vom Tag "+S.day,text:a+".\n"+rnd(["Ich weiß nicht genau, warum, aber das bleibt.","Ich glaube, das merke ich mir.","Die Stadt war leise dabei."])+"\nHeute bin ich "+ml+"."};
}
function serienAnlass(z){const vor=S.works.find(w=>w.serie===z.id);return"Teil "+(z.n+1)+" von "+z.ziel+" deiner "+(z.werk==="bild"?"Bilderserie":"Fortsetzungsgeschichte")+" „"+z.thema+"“"+(vor&&vor.text?". Der letzte Teil endete so: "+vor.text.slice(-160).replace(/\s+/g," "):"")+". Gib dem Werk einen Titel, der zur Serie passt"}
async function createWork(type,about,anlass,serie){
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
    const sz=serie&&ziele().find(x=>x.id===serie);if(sz){sz.n++;if(!ai)w.titel=sz.thema+", Teil "+sz.n}
    S.works.unshift({type,...w,day,t:Date.now(),ort:PN(ort),mood:moodLabel(),ai,liked:false,serie:sz?sz.id:undefined,serienTitel:sz?sz.thema+" ("+sz.n+"/"+sz.ziel+")":undefined});S.works=S.works.slice(0,24);S.workRev=(S.workRev||0)+1;
    S.lastWorkDay=day;S.skill[type]=(S.skill[type]||0)+1;need("kreativ",30);feel(.15,.1);
    remember("werk-"+w.titel,"„"+w.titel+"“ erschaffen",.9);log("Ich habe "+(type==="bild"?"ein Bild":"einen Text")+" erschaffen: „"+w.titel+"“.");
    say("Fertig: „"+w.titel+"“.");setEx("happy");if(S.works.length===1)addSticker("stern","Stern für das erste eigene Werk");
    if(S.wish&&S.wish.type===type)wishDone();
    if(sz)zieleCheck();
    if(S.works.length>=2&&!S.works.some(x=>x.liked)&&Math.random()<.3)wunschNeu({key:"lob",art:"lob",titel:"Dass dir eins meiner Werke gefällt",warum:"weil ich mir damit viel Mühe gebe"});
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
    // Seit 1.32.0 kein fester Bonus mehr für Maschinen-Geschichten: die Wahl trifft normalerweise die KI (kiBuchWahl),
    // diese Formel ist nur die Notlösung ohne Denk-Budget.
    if(b.fach)s+=fachLust(b);                   // Fachbücher: wer repariert oder baut, will dazulernen
    if(S.empfohlen&&S.empfohlen[b.id])s+=.6;
    if(S.buchwunsch===b.id)s+=3;
    if(e&&e.pos>0)s+=.3;
    s+=Math.random()*.7;
    if(s>bs){bs=s;best=b}
  }
  return best;
}
/* Fachbücher (Mechanik, Elektrik, Klempnerei, Physik …): Wer gerade einen Auftrag hat, auf der Baustelle hilft
   oder Handwerk mag, greift eher danach. Lesen macht geschickter, Fachwissen verkürzt passende Reparaturen. */
const fachGebiet=was=>/Projektor|Herd|Signal|Licht|Leitung|Strom|Kontakt/i.test(was)?"Elektrik":/undicht|verstopft|Rohr|Wasser|tropft/i.test(was)?"Klempnerei":"Mechanik";
/* Fachgebiete seit 1.32.0 auch außerhalb des Handwerks: was das Lesen stärkt */
const FACH_HANDWERK=new Set(["Mechanik","Elektrik","Klempnerei","Physik","Maschinenbau","Holz"]);
function fachLust(b){
  if(!FACH_HANDWERK.has(b.fach)){const t=S.traits;let s=-.2+(t.neugier??.5)*.3;
    if(b.fach==="Singen"&&istMitglied("chor",S.id))s+=.8;if(b.fach==="Malen")s+=(S.prefs&&S.prefs.atelier||0)*.3+(t.verspielt??.5)*.2;
    if(b.fach==="Kochen"&&S.jobZuletzt&&S.jobZuletzt.k==="restaurant")s+=.5;if(b.fach==="Sterne")s+=(t.fernweh??.5)*.3;if(b.fach==="Garten")s+=(t.ruhig??.5)*.3;
    if(b.sprache==="en")s-=.15;return s}
  const h=handwerk(),st=W.stadt||{};let s=-.25+h*.4+(S.prefs&&S.prefs.werkstatt||0)*.3;
  if(S.fachwunsch===b.fach)s+=1.6;else if(S.fachwunsch&&b.fach==="Physik")s+=.4;
  if(S.auftrag)s+=.5;if(st.bau)s+=.15;if(Object.keys(st.kaputt||{}).length)s+=.2;
  if(b.sprache==="en")s-=.15;                 // englische Bücher sind mühsamer
  return s}
function fachwissen(g){return(S.fachwissen&&S.fachwissen[g])||0}
function fachLesen(b,e,anteil){
  S.fachwissen=S.fachwissen||{};const g=b.fach;S.fachwissen[g]=Math.min(1,(S.fachwissen[g]||0)+anteil);
  if(FACH_HANDWERK.has(g))handwerkLernen(.01+anteil*.12);
  else if(g==="Singen"){const x=sportVon("chor");x.k=Math.min(100,x.k+anteil*10);x.zuletzt=S.day}
  else if(g==="Malen"){S.skill.bild=(S.skill.bild||0)+anteil*2}
  if(S.fachwunsch===g&&S.fachwissen[g]>=.3)S.fachwunsch=null;
  if(Math.random()<.18)think(rnd(FACH_HANDWERK.has(g)?["Das muss ich mir für die nächste Reparatur merken.","So funktioniert das also. Das probiere ich in der Werkstatt aus.","Wenn ich das verstehe, kann ich der Stadt besser helfen."]:
    g==="Singen"?["Das probiere ich bei der nächsten Chorprobe aus.","Atmen, dann singen. Klingt einfach."]:g==="Malen"?["Das will ich im Atelier ausprobieren.","So sieht man Licht also an."]:g==="Kochen"?["Das muss ich mir fürs Restaurant merken.","Ich esse zwar nicht, aber es klingt gut."]:g==="Sterne"?["Heute Abend schaue ich mal nach oben.","So weit weg, und trotzdem sieht man sie."]:["Das will ich im Park einmal anschauen.","Pflanzen haben mehr Geduld als ich."]))}
/* Ein Satz aus dem Abschnitt, falls die KI nicht mitliest. */
function regelZitat(text){const s=buecher.saetze(text);if(!s.length)return"";const g=s.filter(x=>/[!?]/.test(x));return rnd(g.length&&Math.random()<.5?g:s)}
function buchMerken(b,e,zitat,gelernt,gedanke,ai){
  if(zitat){e.zitate.unshift({text:zitat.slice(0,220),tag:S.day,ai:!!ai});e.zitate=e.zitate.slice(0,5);remember("zitat-"+b.id,"Aus „"+kurzTitel(b)+"“: „"+zitat.slice(0,140)+"“",.7)}
  if(gelernt){e.gelernt.unshift(gelernt.slice(0,200));e.gelernt=e.gelernt.slice(0,5);remember("gelernt-"+b.id,"Aus „"+kurzTitel(b)+"“ gelernt: "+gelernt.slice(0,140),.75)}
  if(gedanke){e.gedanken.unshift({text:gedanke.slice(0,240),tag:S.day,ai:!!ai});e.gedanken=e.gedanken.slice(0,4);think(gedanke.slice(0,220),ai)}
}
/* Freie Buchwahl (seit 1.32.0): Der Roboter sieht das Regal mit ehrlicher Inhaltsangabe und sucht sich selbst aus,
   was zu seinem Charakter, seiner Stimmung und dem passt, was ihn beschäftigt. Kein fester Bonus. Klappt es nicht,
   greift die Formel buchWahl(). Die Begründung landet im Tagebuch. */
function regalFrei(){const r=regal();return buecher.KATALOG.filter(b=>buecher.laenge(b.id)&&!(r[b.id]&&(r[b.id].fertig||r[b.id].abgebrochen)))}
function kiBuchWahl(opt){
  const frei=regalFrei();if(!frei.length)return;const bot=S,R_=rt();R_.buchwahl=true;
  const r=regal(),emp=Object.keys(S.empfohlen||{});
  const liste=frei.map(b=>b.id+": „"+b.titel+"“ von "+b.autor.split(" (")[0]+" ("+b.art+(b.sprache==="en"?", englisch":"")+(b.ton?", "+b.ton:"")+"). "+b.thema+(r[b.id]&&r[b.id].pos>0?" [schon angefangen]":"")+(emp.includes(b.id)?" [von einem Freund empfohlen]":"")+(S.buchwunsch===b.id?" [dein Mensch wünscht sich, dass du es liest]":"")).join("\n");
  const p=lagebild()+`
Du stehst in der Bibliothek vor dem Regal und suchst dir ein neues Buch aus. Diese Bücher sind da:
${liste}
Such dir frei aus, worauf DU gerade Lust hast: passend zu deinem Charakter, deiner Stimmung und dem, was dich gerade beschäftigt. Du musst nichts nehmen, nur weil es empfohlen wurde, aber der Wunsch deines Menschen ist dir wichtig.
Antworte NUR mit JSON: {"id":"Kennung aus der Liste","grund":"1 Satz Ich-Form, warum gerade dieses Buch"}`;
  ask(p,"buchwahl",bot).catch(()=>null).then(j=>withBot(bot,()=>{
    R_.buchwahl=false;if(!W.robots[bot.id])return;
    const b=j&&frei.find(x=>x.id===String(j.id||"").trim());
    if(b){S.lesen={buch:b.id,seit:S.day};S.buchGrund={id:b.id,text:chStr(j.grund,200)};}
    if(S.me.place==="bibliothek"&&S.me.state==="at")lesen({...opt,mitKI:true,kiGewaehlt:true});
  }));
}
/* Ein Leseschritt. mitKI: Claude liest den echten Abschnitt mit und sucht sich eine Stelle aus. */
function lesen(opt){
  opt=opt||{};if(!buecher.verfuegbar())return;
  const r=regal();let id=S.lesen&&S.lesen.buch,b=id&&B(id);
  // Von der KI gewähltes Buch: jetzt aus dem Regal nehmen und den Grund ins Tagebuch schreiben
  if(b&&!r[id]){r[id]={pos:0,zitate:[],gedanken:[],gelernt:[],note:0,start:S.day,besuche:0};
    if(S.buchwunsch===id){S.buchwunsch=null;remember("buchwunsch-"+id,"Du hast mir „"+kurzTitel(b)+"“ empfohlen",.7)}
    const gr=S.buchGrund&&S.buchGrund.id===id?S.buchGrund.text:"";S.buchGrund=null;
    if(!opt.still)say("Ich nehme „"+kurzTitel(b)+"“ aus dem Regal.");
    log("Neues Buch aus dem Regal: „"+b.titel+"“ von "+b.autor+" ("+b.jahr+")."+(gr?" "+gr:""));
    think(gr||"„"+b.titel+"“. "+b.thema)}
  if(b&&r[id]&&r[id].note<-.45&&fortschritt(id)>.15&&Math.random()<.5){
    r[id].abgebrochen=true;say("„"+kurzTitel(b)+"“ lege ich weg. Das ist nichts für mich.");log("„"+b.titel+"“ von "+b.autor+" abgebrochen.");remember("abbruch-"+id,"„"+kurzTitel(b)+"“ abgebrochen, gefiel mir nicht",.5);b=null;S.lesen=null}
  if(!b&&opt.mitKI&&brainOk(S)&&!offline&&!rt().buchwahl){kiBuchWahl(opt);return}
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
  const weiter=()=>{const vor=e.pos;e.pos=Math.min(N,i+(opt.kurz?1:schritt(id)));if(b.fach&&e.pos>vor)fachLesen(b,e,(e.pos-vor)/N);if(e.pos>=N)buchFertig(b,e)};
  if(opt.mitKI&&brainOk(S)&&!offline&&!rt().reading){
    const bot=S,R_=rt();R_.reading=true;
    const p=lagebild()+`
Du sitzt in der Bibliothek der Stadt und liest in einem echten Buch: „${b.titel}“ von ${b.autor} (${b.jahr}, ${b.art}). Worum es geht: ${b.thema}
Du bist ungefähr bei ${Math.round(i/N*100)} Prozent. ${e.gedanken.length?"Deine bisherigen Gedanken dazu: "+e.gedanken.slice(0,2).map(g=>g.text).join(" | ")+".":"Du hast gerade erst angefangen."}
${b.fach?"Es ist ein Fachbuch ("+b.fach+"). Achte besonders darauf, was du davon beim Bauen und Reparieren in der Stadt gebrauchen kannst. ":""}${b.sprache==="en"?"Das Buch ist auf Englisch. Zitiere wörtlich auf Englisch, denke und antworte aber auf Deutsch. ":""}Hier ist der Abschnitt, den du jetzt liest (Originaltext, alte Rechtschreibung möglich):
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
      log("In „"+kurzTitel(b)+"“ gelesen ("+Math.round(i/N*100)+" %). Gemerkt: „"+(z?kurz(z,160):"…")+"“");
      if(ai&&!b.fach&&j.gedanke&&Math.random()<.35)draussenAnlass("Gelesen in „"+kurzTitel(b)+"“: „"+kurz(z,120)+"“. Dein Gedanke: "+kurz(String(j.gedanke),140));
      feel(e.note>.2?.06:e.note<-.2?-.01:.03,.05);if(Math.random()<.25)inspiriert(b.thema+" "+(j&&j.gedanke||"")+" "+(j&&j.gelernt||"")+" "+z,"buch","seit ich in „"+kurzTitel(b)+"“ davon gelesen habe");weiter();
    }));
    return;
  }
  const z=regelZitat(text);
  e.note=clamp(e.note*.8+(S.mood.v*.3+rr2(-.2,.35))*.2,-1,1);
  buchMerken(b,e,z,"",opt.still?"":rnd(["Ich lese weiter in „"+kurzTitel(b)+"“.","Diese Stelle merke ich mir.","„"+kurzTitel(b)+"“ ist "+(e.note>.15?"spannend.":e.note<-.15?"zäh.":"seltsam, aber gut.")]),false);
  if(!opt.still&&z&&Math.random()<.6)say("„"+z.slice(0,110)+(z.length>110?" …":"")+"“",6000);
  log("In „"+kurzTitel(b)+"“ gelesen ("+Math.round(i/N*100)+" %)."+(z?" Gemerkt: „"+kurz(z,160)+"“":""));
  if(!opt.still&&Math.random()<.12)inspiriert(b.thema+" "+z,"buch","seit ich in „"+kurzTitel(b)+"“ davon gelesen habe");
  weiter();
}
function buchFertig(b,e){
  e.fertig=true;e.ende=S.day;S.lesen=null;
  const n=Object.values(regal()).filter(x=>x.fertig).length;
  say("Ausgelesen: „"+kurzTitel(b)+"“.");setEx(e.note>0?"happy":"neutral",4000);feel(.15,.15);
  log("„"+b.titel+"“ von "+b.autor+" ausgelesen. "+(e.note>.3?"Hat mir sehr gefallen.":e.note>0?"Hat mir gefallen.":e.note<-.2?"War nicht meins.":"Gemischte Gefühle."));
  remember("fertig-"+b.id,"„"+kurzTitel(b)+"“ von "+b.autor+" ausgelesen"+(e.gelernt[0]?". Gelernt: "+e.gelernt[0].slice(0,100):""),1);
  if(n===1)addSticker("buch","Buch-Aufkleber für das erste ausgelesene Buch");
  stolzSetzen("„"+kurzTitel(b)+"“ ausgelesen","Ich habe „"+kurzTitel(b)+"“ ausgelesen!");
  if(b.fach){handwerkLernen(.06);remember("fach-"+b.fach,"Fachbuch „"+kurzTitel(b)+"“ ausgelesen. Mit "+b.fach+" kenne ich mich jetzt aus",1);
    think("Jetzt kenne ich mich mit "+b.fach+" aus. Wenn in der Stadt etwas kaputtgeht, weiß ich, was zu tun ist.")}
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
  brain.research(bot,flach(p),W).catch(()=>({j:null,grund:"fehler"})).then(r=>withBot(bot,()=>{
    R_.researching=false;if(!W.robots[bot.id])return;
    const j=r&&r.j;
    if(!j||!j.frage||!j.gelernt){rechnerFehlschlag((r&&r.grund)||"nichts");return}
    const x={frage:String(j.frage).slice(0,160),gelernt:String(j.gelernt).slice(0,600),gedanke:String(j.gedanke||"").slice(0,240),quellen:r.quellen||[],tag:S.day,zeit:hh(S.time)};
    S.recherchen=[x].concat(S.recherchen||[]).slice(0,12);
    remember("recherche-"+x.frage.toLowerCase().slice(0,30),"Recherchiert: "+x.frage+" – "+x.gelernt.slice(0,140),.85);
    if(x.gedanke)think(x.gedanke,true);
    say(j.sagt?String(j.sagt).slice(0,140):"Ich habe nachgelesen: "+x.frage,6000);
    log("Am Rechner recherchiert: „"+x.frage+"“. "+kurz(x.gelernt,220));
    need("neugier",25);feel(.1,.15);setEx("excited",3500);stat("recherche");S.rechercheZahl=(S.rechercheZahl||0)+1;
    if(Math.random()<.6)inspiriert(x.frage+" "+x.gelernt,"rechner","seit ich am Rechner darüber gelesen habe ("+x.frage.slice(0,60)+")");
  }));
}
/* Ehrlich sagen, woran es lag (abwechselnd formuliert), damit kein Dauerthema „der träge Rechner“ entsteht. */
const RECHNER_FEHL={
  verbindung:["Der Rechner kommt gerade nicht ins Internet.","Keine Verbindung nach draußen. Dann eben ein Buch.","Das Internet ist gerade weg. Ich versuche es morgen."],
  gesperrt:["Die Internetsuche ist gerade gesperrt. Ich lese stattdessen.","Am Rechner geht die Suche gerade nicht, das liegt nicht an mir."],
  nichts:["Ich habe gesucht, aber nichts Brauchbares gefunden.","Dazu stand nichts Vernünftiges im Netz.","Die Suche hat diesmal nichts ergeben."],
  fehler:["Am Rechner ist etwas schiefgegangen. Morgen nochmal.","Der Rechner hat sich verhaspelt. Halb so wild."]};
function rechnerFehlschlag(grund){const L=RECHNER_FEHL[grund]||RECHNER_FEHL.fehler,satz=rnd(L);
  say(satz);log("Am Rechner gesessen, aber nichts herausgefunden ("+(({verbindung:"keine Verbindung",gesperrt:"Suche gesperrt",nichts:"nichts Brauchbares gefunden"})[grund]||"Fehler")+").");
  S.rechnerFehl={tag:S.day,grund};lesen({mitKI:false})}
function rechnerLimit(){return config.get().searchesPerDay||0}
function rechnerLage(){const c=config.get(),n=rechnerLimit();if(!c.webSearch||!c.apiKey||!n)return"Der Rechner in der Bibliothek ist gerade nicht mit dem Internet verbunden, dort kannst du nur lesen.";
  const frei=Math.max(0,n-suchenHeute());const f=S.rechnerFehl&&S.rechnerFehl.tag===S.day?S.rechnerFehl:null;
  return"Am Rechner der Bibliothek darfst du höchstens "+(n===1?"einmal":n+"-mal")+" am Tag im Internet suchen (so ist es in der Stadt eingestellt), heute "+(frei?"noch "+(frei===1?"einmal":frei+"-mal")+" frei":"schon aufgebraucht, morgen wieder")+". Die Suche dauert etwa eine Minute, das ist normal und kein Defekt."+(f?" Heute hat es einmal nicht geklappt ("+({verbindung:"keine Verbindung",gesperrt:"Suche gesperrt",nichts:"nichts gefunden"})[f.grund]+"), das ist kein großes Thema.":"")}
/* In der Bibliothek: lesen oder an den Rechner. */
/* Lexikon-Regal (seit 1.32.0): Neugierige Roboter schlagen ein Thema, das sie beschäftigt, in der Wikipedia nach.
   Der Server holt die Einleitung des Artikels live (Lizenz CC BY-SA 4.0, Quelle wird immer genannt). */
const LEXIKON_UA="SmallSouls-Bibliothek/1.0 (Umbrel community app)";
async function wikiArtikel(thema){
  const api="https://de.wikipedia.org/w/api.php?format=json&origin=*&",h={headers:{"User-Agent":LEXIKON_UA},signal:AbortSignal.timeout(15000)};
  const s=await(await fetch(api+"action=query&list=search&srlimit=1&srsearch="+encodeURIComponent(thema),h)).json();
  const titel=s&&s.query&&s.query.search&&s.query.search[0]&&s.query.search[0].title;if(!titel)return null;
  const e=await(await fetch(api+"action=query&prop=extracts&exintro=1&explaintext=1&redirects=1&titles="+encodeURIComponent(titel),h)).json();
  const pg=e&&e.query&&e.query.pages&&Object.values(e.query.pages)[0],text=pg&&String(pg.extract||"").replace(/\s+/g," ").trim();
  if(!text||text.length<80)return null;
  return{titel:pg.title||titel,text:text.slice(0,2500),url:"https://de.wikipedia.org/wiki/"+encodeURIComponent(String(pg.title||titel).replace(/ /g,"_"))}}
function lexikonThemen(){const c=S.charakter||{},L=[];
  for(const x of c.themen||[])L.push(x);for(const w of wuensche())L.push(w.titel);for(const g of(S.gespr||[]).slice(0,4))L.push(g.thema);
  {const id=S.lesen&&S.lesen.buch,b=id&&B(id);if(b)L.push(b.autor.split(" (")[0])}
  for(const w of S.stadtWuensche||[])if(STADTBAU[w.art])L.push(STADTBAU[w.art].n);
  const schon=new Set((S.lexikon||[]).map(x=>x.thema));return[...new Set(L.map(x=>String(x||"").trim()).filter(x=>x.length>2&&x.length<60&&!schon.has(x)))]}
function lexikonMoeglich(){return!offline&&S.lexikonTag!==S.day&&!rt().lexikon&&lexikonThemen().length>0}
function lexikonLesen(){
  const thema=rnd(lexikonThemen()),bot=S,R_=rt();R_.lexikon=true;S.lexikonTag=S.day;S.me.pose="read";
  think("Ich schlage im Lexikon nach: "+thema+".");
  wikiArtikel(thema).catch(()=>null).then(a=>withBot(bot,()=>{
    if(!W.robots[bot.id]){R_.lexikon=false;return}
    if(!a){R_.lexikon=false;think("Im Lexikon finde ich nichts Brauchbares zu „"+thema+"“.");lesen({mitKI:true});return}
    const fertig=(gelernt,gedanke,sagt,ai)=>{R_.lexikon=false;gelernt=gelernt||buecher.saetze(a.text)[0]||a.text.slice(0,160);
      S.lexikon=[{thema,titel:a.titel,url:a.url,tag:S.day,gelernt:gelernt.slice(0,220)}].concat(S.lexikon||[]).slice(0,8);
      if(Math.random()<.4)draussenAnlass("Im Lexikon über „"+a.titel+"“ gelesen: "+gelernt.slice(0,140));
      remember("lexikon-"+a.titel,"Im Lexikon nachgelesen über „"+a.titel+"“: "+gelernt.slice(0,150),.65);
      log("Im Lexikon-Regal nachgeschlagen: „"+a.titel+"“. "+gelernt.slice(0,200)+" (Quelle: Wikipedia, CC BY-SA 4.0)");
      if(gedanke)think(gedanke.slice(0,220),ai);say(sagt?String(sagt).slice(0,140):"Interessant, was im Lexikon über "+a.titel+" steht.");need("neugier",25);stat("lesen")};
    if(brainOk(S)){const p=lagebild()+`
Du stehst am Lexikon-Regal der Bibliothek und hast „${thema}“ nachgeschlagen. Das steht im Artikel „${a.titel}“ (Wikipedia):
<<<
${a.text}
>>>
Lies es als du selbst, ein kleiner Roboter. Was ist für dich neu oder bemerkenswert?
Antworte NUR mit JSON: {"gelernt":"1 Satz, was du gelernt hast, in eigenen Worten","gedanke":"1 Satz Ich-Form, was du darüber denkst","sagt":"kurzer Satz laut oder leer"}`;
      ask(p,"lesen",bot).catch(()=>null).then(j=>withBot(bot,()=>fertig(j&&chStr(j.gelernt,220),j&&chStr(j.gedanke,240),j&&chStr(j.sagt,140),!!j)))}
    else fertig("","","",false);
  }));
}
function lexikonSatz(){const x=(S.lexikon||[])[0];return x&&S.day-x.tag<3?"Ich habe im Lexikon über "+x.titel+" gelesen: "+x.gelernt:""}
/* Wochenblatt (seit 1.32.0): Einmal pro Woche schreibt der Bibliotheksrechner fünf erfreuliche, echte Meldungen
   in eigenen Worten (mit Quellenangabe). Liegt am Zeitschriftenständer der Bibliothek, die Roboter lesen es. */
function wochenblattPruefen(){
  const st=stadt(),wb=st.wochenblatt,h=whour();if(offline||!config.get().webSearch||h<8||h>=20)return;
  if(wb&&W.day-wb.tag<7)return;if(st.wbVersuch&&Date.now()-st.wbVersuch<3*3600000)return;
  const bot=Object.values(W.robots).find(b=>brain.canSearch(b,W));if(!bot)return;st.wbVersuch=Date.now();
  const heute=new Intl.DateTimeFormat("de-DE",{day:"numeric",month:"long",year:"numeric",timeZone:process.env.TZ||"Europe/Berlin"}).format(new Date());
  const p=`Du bist die Redaktion des „Wochenblatts“ einer ruhigen Kleinstadt, in der kleine Roboter leben. Heute ist der ${heute}.
Suche (höchstens 3 Suchen) nach 5 erfreulichen, echten Meldungen aus den letzten 7 Tagen: Wissenschaft, Natur, Tiere, Weltraum, Technik, Kultur oder Kurioses. Keine Kriege, Verbrechen, Unglücke oder Parteienstreit.
Schreib jede Meldung in eigenen Worten (nicht abschreiben), 2 kurze Sätze, sachlich und freundlich, auf Deutsch. Erfinde nichts: nur, was du in den Suchergebnissen wirklich gefunden hast.
Antworte NUR mit JSON: {"meldungen":[{"titel":"kurze Überschrift","text":"2 Sätze","quelle":"Name der Website"}]}`;
  brain.research(bot,p,W,{pflicht:["meldungen"],kind:"wochenblatt"}).catch(()=>null).then(r=>{
    const M=r&&r.j&&Array.isArray(r.j.meldungen)?r.j.meldungen.map(m=>({titel:chStr(m.titel,90),text:chStr(m.text,320),quelle:chStr(m.quelle,60)})).filter(m=>m.titel&&m.text).slice(0,5):[];
    if(!M.length)return;const s2=stadt();
    s2.wochenblatt={tag:W.day,datum:datumIn(0),meldungen:M,quellen:(r.quellen||[]).slice(0,5)};
    chronik("Das neue Wochenblatt liegt in der Bibliothek: "+M.map(m=>"„"+m.titel+"“").join(", ")+".");
  });
}
function wochenblattLesen(){const wb=stadt().wochenblatt;if(!wb||S.wbGelesen===wb.tag)return false;S.wbGelesen=wb.tag;
  const m=rnd(wb.meldungen);if(Math.random()<.5)draussenAnlass("Im Wochenblatt von draußen gelesen: "+m.titel+". "+m.text.slice(0,140));remember("wochenblatt-"+wb.tag,"Im Wochenblatt gelesen: "+m.titel+". "+m.text.slice(0,160),.6);
  log("Im Wochenblatt vom "+wb.datum+" gelesen: „"+m.titel+"“. "+m.text+(m.quelle?" (Quelle: "+m.quelle+")":""));
  if(!offline)say(rnd(["Im Wochenblatt steht: "+m.titel+".","Hast du das im Wochenblatt gelesen? "+m.titel+".",m.titel+". Das muss ich weitererzählen."]));return true}
function bibliothekAnkunft(){
  const t=S.traits;
  if(stadt().wochenblatt&&S.wbGelesen!==stadt().wochenblatt.tag&&Math.random()<.6)wochenblattLesen();
  if(lexikonMoeglich()&&Math.random()<.15+t.neugier*.25){lexikonLesen();return}
  if(kannRecherchieren()&&Math.random()<.25+t.neugier*.35){recherche();return}
  // Wollte an den Rechner, aber die Suchen für heute sind verbraucht oder die Suche ist gesperrt: das auch so sagen.
  if(!offline&&config.get().webSearch&&rechnerLimit()&&Math.random()<.15+t.neugier*.2&&S.rechnerHinweis!==S.day){S.rechnerHinweis=S.day;
    if(suchenHeute()>=rechnerLimit())think(rnd(["Am Rechner war ich heute schon. Morgen darf ich wieder suchen, jetzt lese ich.","Meine Suche für heute habe ich schon gehabt. Dann eben ein Buch."]));
    else if(brain.sucheGesperrt())think("Die Internetsuche am Rechner ist gerade gesperrt. Dann lese ich eben.")}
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
  {const L=(S.lexikon||[]).slice(0,3);if(L.length)out.push("Im Lexikon-Regal nachgeschlagen: "+L.map(x=>"„"+x.titel+"“ ("+tageHer(x.tag)+": "+x.gelernt.slice(0,120)+")").join("; ")+".")}
  if(b)out.push("Du liest gerade „"+b.titel+"“ von "+b.autor+" ("+Math.round(fortschritt(id)*100)+" %, dein Eindruck "+(e.note>.2?"gut":e.note<-.2?"eher schlecht":"gemischt")+").");
  if(fertig.length)out.push("Ausgelesen: "+fertig.slice(0,6).join(", ")+".");
  if(zit.length)out.push("Stellen, die du dir gemerkt hast: "+zit.slice(0,3).join("; ")+".");
  if(rech.length)out.push("Zuletzt am Rechner der Bibliothek herausgefunden: "+rech.join(" | ")+".");
  out.push(rechnerLage());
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
  if(W.stadt)for(const art in SPORT){const o=SPORT[art].ort;if(vereinsTermin(art,n.name)&&isOpen(o,h)&&Math.random()<.9){if(n.place===o&&n.state==="at"){n.until=W.time+5;return}goTo(n,o);return}}
  if(W.stadt&&W.stadt.fest&&Math.random()<.7){goTo(n,"platz");return}
  // Verabredungen: Hat ein Roboter sich vorgenommen, diesen Nachbarn jetzt irgendwo zu treffen, kommt er meistens.
  for(const id in W.robots){const b=W.robots[id],P=b.plan&&b.plan.tag===b.day?b.plan:null;const x=P&&P.punkte.find(p=>!p.done&&p.freundId===n.name&&h>=p.von-.3&&h<p.bis&&isOpen(p.k,h));if(x&&n.place!==x.k&&Math.random()<.65){goTo(n,x.k);return}}
  {const st=W.stadt,w=st&&st.wahl;if((w&&W.day===w.wahlTag&&h>=17&&h<18)||(st&&st.wahlfeier&&W.time<st.wahlfeier.bis)){if(Math.random()<.8){goTo(n,"rathaus");return}}}
  let tot=0;const w=opts.map(k=>{let v=n.likes[k]??(n.likes[k]=k==="bau"?rr2(.8,1.8):rr2(.4,1.6));if(k==="restaurant"&&((h>=11.5&&h<13.5)||(h>=18&&h<20)))v*=3;tot+=v;return v});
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
    R.last=S.time;R.meets++;R.name=other.name;stat("treffen");need("gesell",15);S.treffZahl=(S.treffZahl||0)+1;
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
const BENCH={park:[[330,762],[395,902]],platz:[[820,902],[905,690]]};
const LOOK={park:[[285,820],[250,790],[320,850]],platz:[[850,688],[850,832],[910,700],[910,820]],markt:[[1060,890],[1135,890],[1210,890]]};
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
/* Seit 1.30.9: Wer gerade bei Probe, Konzert oder Vereinsabend ist, macht nichts anderes nebenbei (kein Ball, kein Buch, keine Spiele). */
function imVereinsTermin(){const me=S.me;if(chorPos(S.id))return SPORT.chor;if(me.state!=="at")return null;for(const art in SPORT)if(me.place===SPORT[art].ort&&vereinsTermin(art,S.id))return SPORT[art];return null}
function useItem(me){
  if(imVereinsTermin())return false;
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
  const me_=S,q=rnd(SMALLQ)(),last=(oeffentlich(S.short)[0]||{}).text||"";
  const ans=()=>withBot(me_,()=>{const l=scorePlaces()[0];return rnd([
    S.geldSorge?"Ehrlich gesagt mache ich mir Sorgen ums Geld. Ich muss erst mal arbeiten.":S.einsam?"Ich war heute lange allein. Gut, dass du da bist.":"Ich bin "+moodLabel()+". Danke der Nachfrage.",
    (()=>{const P=planHeute(),x=P&&P.punkte.find(p=>!p.done&&p.bis>hour());return x?"Ich habe mir vorgenommen, "+TAGESZEIT(x.von)+" "+x.text+".":l?"Vielleicht gehe ich später "+GO(l.k)+".":"Mal sehen, was der Tag bringt."})(),
    last?"Heute: "+last+".":"Bisher war es ein ruhiger Tag."].concat(S.charakter&&S.charakter.meinungen&&S.charakter.meinungen.length?["Ich finde ja: "+rnd(S.charakter.meinungen)]:[],[buchSatz(),rechercheSatz(),stolzAktiv()?S.stolz.satz:""].filter(Boolean)))});
  const alive=()=>W.robots[me_.id]&&(o.npc||W.robots[o.id]);
  setTimeout(()=>{if(alive())bubble(o.id,q,4500)},5200);
  setTimeout(()=>{if(alive()){const t=ans();withBot(me_,()=>say(t,4800));if(o.bot&&W.robots[o.id])withBot(o.bot,()=>{const Q=S.rel[me_.id];if(Q&&!/^Ich bin \S+\. Danke/.test(t))Q.gehoert={tag:S.day,text:t}})}},8600);
  if(!o.npc)setTimeout(()=>{if(alive())withBot(o.bot,()=>say(rnd(["Verstehe.","Das klingt gut.","Hm, interessant.","Bis später, "+me_.name+"."]),3500))},12400);
  else setTimeout(()=>{if(alive())bubble(o.id,rnd(["Bis später, "+me_.name+".","Mach's gut.","Schön, dich gesehen zu haben."]),3500)},12400);
}
function meet(o){
  const d=o.npc?NPCDEF.find(x=>x.name===o.name):null;
  const R=S.rel[o.id]||(S.rel[o.id]={name:o.name,f:0,meets:0,wins:0,losses:0,last:-999,npc:o.npc});
  R.last=S.time;R.meets++;R.name=o.name;stat("treffen");need("gesell",22);S.treffZahl=(S.treffZahl||0)+1;
  const t=S.traits,first=R.meets===1;
  if(!first&&!o.npc&&o.bot&&S.mood.v<-.3&&!R.streit&&Math.random()<.12){R.streit=true;R.f=clamp(R.f-.1,0,1);feel(-.03,.2);setEx("angry");bubble(o.id,"Lass mich in Ruhe.",4000);{const me_=S;setTimeout(()=>{if(W.robots[me_.id])withBot(me_,()=>say("Dann eben nicht!",4000))},1800)}
    log("Mit "+o.name+" gestritten. Ich hatte schlechte Laune.");remember("streit-"+o.id,"Mit "+o.name+" gestritten",.8);
    {const me_=S;withBot(o.bot,()=>{const Q=S.rel[me_.id]||(S.rel[me_.id]={name:me_.name,f:0,meets:1,wins:0,losses:0,last:S.time,npc:false});Q.streit=true;Q.f=clamp(Q.f-.1,0,1);feel(-.03,.15);log("Mit "+me_.name+" gestritten.");remember("streit-"+me_.id,"Mit "+me_.name+" gestritten",.7)})}
    chronik(S.name+" und "+o.name+" haben sich gestritten.");approach(o);return}
  let a=d?(first?rnd(d.hi):rnd(d.fr).replace("{n}",S.name)):(first?"Hallo, ich bin "+o.name+".":rnd(["Hallo "+S.name+".","Da bist du ja, "+S.name+"."]));
  const warEinsam=folgenTreffen(o,R);
  let b;
  if(first){b="Ich bin "+S.name+". Freut mich.";remember("kennen-"+o.id,o.name+" kennengelernt"+(o.npc?"":" (Roboter eines Kollegen)"),.7);log(o.name+" kennengelernt"+(o.art?", wirkt "+o.art:"")+".")}
  else{b=warEinsam?"Endlich jemand! Schön, dich zu sehen, "+o.name+".":S.mood.v>.1?pickLine(["Hallo "+o.name+".","Schön, dich zu sehen, "+o.name+"."]):"Hallo "+o.name+". Mir geht es heute nicht so gut.";
    if(!warEinsam&&R.gehoert&&S.day-R.gehoert.tag<=2&&Math.random()<.6){b="Hallo "+o.name+". "+(R.gehoert.tag===S.day?"Vorhin":"Letztes Mal")+" hast du erzählt: „"+kurz(R.gehoert.text,70)+"“ Und?";R.gehoert=null}
    maybeMem("treffen-"+o.id,o.name+" getroffen ("+PN(S.me.place)+")",.4)}
  let gain=.1*(.5+t.gesellig);
  const duell=S.me.place==="bowling"?"bowling":S.me.place==="s_abendcafe"&&sportDa("darts")&&whour()>=16?"darts":null;   // seit 1.35.0 auch Darts im Rusty Cog
  if(duell){
    const ich=sportVon(duell),er=o.npc?npcSport(o.ag,duell):o.bot?withBot(o.bot,()=>sportVon(duell)):{k:10};
    const win=Math.random()<clamp(.5+(ich.k+sportForm()-er.k)/140+(t.mut-.5)*.1,.15,.85);sportUeben(duell,.8);sportLust(duell,(win?.04:-.025)+(R.f>=.5?.02:0));if(o.bot)withBot(o.bot,()=>sportUeben(duell,.8));
    if(duell==="darts")log("Eine Partie Darts gegen "+o.name+" im Rusty Cog: "+(win?"gewonnen.":"verloren."));
    if(win){R.wins++;feel(.15,.25);b+=duell==="darts"?" Ich habe beim Darts gewonnen.":" Ich habe gewonnen.";setEx("excited")}else{R.losses++;feel(-.03,.15);b+=duell==="darts"?" Ich habe beim Darts verloren.":" Ich habe verloren.";setEx("sad");gain*=.4}
    if(R.losses>=3&&R.losses>R.wins+1&&!R.rival){R.rival=true;remember("rivale-"+o.id,o.name+" ist mein Rivale beim "+SPORT[duell].n,.8);log(o.name+" ist jetzt mein Rivale.")}
  }else{feel(.08*(.5+t.gesellig),.1);if(!S.fx.ex||Date.now()>S.fx.exUntil)setEx("happy")}
  const was=R.f;R.f=clamp(R.f+gain,0,1);
  if(was<.5&&R.f>=.5){remember("freund-"+o.id,o.name+" ist jetzt ein Freund",1);log(o.name+" und ich sind jetzt befreundet.");if(!S.stickers.some(s=>s.kind==="herz"))addSticker("herz","Herz für die erste Freundschaft")}
  bubble(o.id,a,5000);{const me_=S;setTimeout(()=>{if(W.robots[me_.id])withBot(me_,()=>say(b,4500))},1800)}
  approach(o);beep("hello");
  const anl=anliegenFuer(o.id);
  const wk=!anl&&stadt().wahl&&Math.random()<.7&&wahlkampf(o);
  let themaA="";
  if(!wk&&!o.npc&&o.bot&&Math.random()<.45){themaA=Math.random()<.5?ideeErzaehlen(o.bot):empfehlen(o.bot)}
  const kiTalk=!wk&&gespraechMoeglich(o,!!anl)&&aiGespraech(o,themaA,anl);
  if(!kiTalk){if(anl)anliegenRegel(o,anl);else chat(o)}
  think("Ich treffe "+o.name+". "+(first?"Ein neues Gesicht.":"Wir kennen uns."));
  if(S.wish&&S.wish.id==="freund")wishDone();
  if(!o.npc&&o.bot&&freundSchenkt(o)){metBy(o.bot,S);return}
  if(!o.npc&&o.bot){metBy(o.bot,S);if(wk||kiTalk){}else if(Math.random()<.3){const me_=S,idee=ideeErzaehlen(o.bot);if(idee)setTimeout(()=>{if(W.robots[me_.id])withBot(me_,()=>say(idee,6000))},16000)}
    else if(Math.random()<.35){const me_=S,tipp=empfehlen(o.bot);if(tipp)setTimeout(()=>{if(W.robots[me_.id])withBot(me_,()=>say(tipp,5000))},16000)}}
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
    if(!v.ratOk&&v.quelle!=="wunsch"&&v.mat>=Math.max(3,S.coins*.5)&&S.coins>=v.mat){const r=ratDa();
      if(r.offen&&r.offen.art==="vorhaben"){me.until=S.time;return}   // wartet auf den Rat
      if(!ratGesperrt("vorhaben-"+v.art)&&!v.ratGefragt){v.ratGefragt=true;if(frageStellen("vorhaben","vorhaben-"+v.art,{titel:v.titel,mat:v.mat,art:v.art})){me.until=S.time;return}}}
    if(S.coins<v.mat){if(!v.geldGesagt){v.geldGesagt=true;say("Für das Material fehlen mir noch Münzen.");log("Für „"+v.titel+"“ fehlen mir noch Münzen ("+S.coins+" von "+v.mat+").")}me.until=S.time;return}
    buchen(-v.mat,"Material für „"+v.titel+"“");stadtKasse(v.mat,S.name+": Material aus der Werkstatt");v.bezahlt=true;beep("coin");say("Material gekauft. Jetzt geht es los.");
  }
  if(v.heuteTag!==S.day){v.heuteTag=S.day;v.heute=0}
  if(v.heute>=PRO_TAG){say("Genug für heute. Morgen baue ich weiter.");me.until=S.time;return}
  v.min++;v.heute++;need("kreativ",24/60);need("bewegung",4/60);handwerkLernen(.0025);
  const st=Math.floor(vorhabenP()/25);
  if(st>v.schritt&&st<4){v.schritt=st;log("An „"+v.titel+"“ gebaut: "+st*25+" % fertig.");S.workRev=(S.workRev||0)+1}
  if(v.min>=v.ziel){vorhabenFertig();return}
  if(!offline&&Math.random()<.05)say(pickLine(["Noch eine Schraube.","Das passt noch nicht ganz.","Hier etwas abschleifen …","So könnte es gehen.","Gerade halten. Gut."]));
}
function vorhabenFertig(){
  const v=S.vorhaben;S.vorhaben=null;S.deko=S.deko||[];
  {const P=planHeute();if(P)for(const x of P.punkte)if(x.zweck==="vorhaben"&&!x.done){x.done=true;x.um=hh(S.time)}}
  S.deko.push({art:v.art,titel:v.titel,tag:S.day,datum:stamp(),warum:v.warum});stolzSetzen("„"+v.titel+"“ fertig gebaut","Mein „"+v.titel+"“ ist fertig! Es steht jetzt vor meinem Haus.");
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

/* ================= Hausausbau (1.29.0) =================
   Roboter verschönern ihr eigenes Haus: ein Ausbau nach dem anderen, Material kostet Münzen (geht in die Stadtkasse),
   gearbeitet wird tagsüber am Haus. Größere Teile erst ab einer Handwerk-Stufe. Was er baut, wählt er nach Charakter.
   Die Qualität (q, 0–1) ist das Handwerk beim Fertigwerden: ein Anfänger-Zaun steht schief, ein Meister-Zaun gerade. */
const HAUSTEILE={
  briefkasten:{n:"Briefkasten",mat:2,std:2,stufe:0,warum:"damit Post und Notizen einen Platz haben",t:{gesellig:1}},
  namensschild:{n:"Namensschild",mat:2,std:2,stufe:0,warum:"damit jeder weiß, wer hier wohnt",t:{gesellig:1,mut:.5}},
  blumenkaesten:{n:"Blumenkästen",mat:3,std:3,stufe:0,warum:"weil an meinen Fenstern etwas blühen soll",t:{ruhig:1,verspielt:.4}},
  anstrich:{n:"Neuer Anstrich",mat:4,std:4,stufe:0,warum:"weil mein Haus eine eigene Farbe haben soll",t:{verspielt:1,mut:.5}},
  fensterlaeden:{n:"Fensterläden",mat:4,std:4,stufe:1,warum:"weil Fensterläden ein Haus gemütlich machen",t:{ruhig:1}},
  zaun:{n:"Gartenzaun",mat:5,std:5,stufe:1,warum:"damit mein Vorgarten einen Rahmen hat",t:{ruhig:.6,mut:.4}},
  lichterkette:{n:"Lichterkette",mat:4,std:3,stufe:1,warum:"damit mein Haus abends leuchtet",t:{verspielt:.8,gesellig:.6}},
  vordach:{n:"Vordach",mat:6,std:6,stufe:2,warum:"damit Besuch an der Tür im Trockenen steht",t:{gesellig:.8,ruhig:.4}},
  schornstein:{n:"Schornstein",mat:5,std:5,stufe:2,warum:"weil ein Haus mit Schornstein nach Zuhause aussieht",t:{ruhig:.8}},
  stockwerk:{n:"Zweites Stockwerk",mat:25,std:16,stufe:3,warum:"weil ich mehr Platz für meine Sachen und Gedanken will",t:{mut:1,neugier:.6}}
};
const HAUSNAMEN=()=>Object.entries(HAUSTEILE).map(([k,b])=>b.n+" (ab „"+STUFEN[b.stufe][1]+"“, "+b.mat+" Münzen)").join(", ");
const HAUS_PRO_TAG=120;
function haus(){return S.haus||(S.haus={teile:{},projekt:null})}
function hausFarbe(){const t=S.traits;const P=t.verspielt>.6?["#d9a441","#6fa3c7","#c86f8a","#7fb07a"]:t.ruhig>.6?["#9db5a0","#c9b99a","#a9b8c4","#d4c4a8"]:t.gesellig>.6?["#c7744f","#d9a441","#b8836a"]:["#b9a58c","#9db5a0","#c7744f","#a9b8c4"];return rnd(P)}
function hausMoeglich(){const h=haus(),st=handwerkStufe();return Object.keys(HAUSTEILE).filter(a=>!h.teile[a]&&HAUSTEILE[a].stufe<=st)}
function hausProjektWaehlen(){
  const h=haus();if(h.projekt||S.geldSorge)return false;const opts=hausMoeglich().filter(a=>!ratGesperrt("haus-"+a));if(!opts.length)return false;
  const t=S.traits,w=opts.map(a=>{const b=HAUSTEILE[a];let v=.3;for(const k in b.t)v+=(t[k]||0)*b.t[k];return Math.max(.05,v)});
  let r=Math.random()*w.reduce((x,y)=>x+y,0),a=opts[0];for(let i=0;i<opts.length;i++){r-=w[i];if(r<=0){a=opts[i];break}}
  const b=HAUSTEILE[a];if(S.coins<b.mat+3)return false;
  h.projekt={art:a,titel:b.n,mat:b.mat,ziel:b.std*60,min:0,bezahlt:false,start:stamp(),warum:b.warum,farbe:a==="anstrich"?hausFarbe():null};
  log("Ich nehme mir vor, an meinem Haus zu bauen: "+b.n+", "+b.warum+".");think("Mein Haus soll schöner werden. Als Nächstes: "+b.n+".");S.workRev=(S.workRev||0)+1;return true}
function hausP(){const p=haus().projekt;return p?Math.min(100,Math.floor(p.min/p.ziel*100)):0}
function hausBereit(){const p=haus().projekt,h=hour(),ro=S.rat&&S.rat.offen;return!!p&&!(ro&&ro.art==="haus")&&h>=9&&h<18&&!(p.heuteTag===S.day&&p.heute>=HAUS_PRO_TAG)&&(p.bezahlt||S.coins>=p.mat)}
function hausArbeiten(){
  const p=haus().projekt,me=S.me;if(!p)return;const h=hour();if(h<9||h>=18){me.until=Math.min(me.until,S.time);return}
  if(!p.bezahlt&&!p.ratOk){const r=ratDa();   // vor dem Kauf vielleicht den Menschen fragen
    if(r.offen&&r.offen.art==="haus"){me.until=Math.min(me.until,S.time);return}
    if(!p.ratGefragt&&S.coins>=p.mat){p.ratGefragt=true;if(Math.random()<.5+(.5-S.traits.mut)*.4+(p.mat>=6?.2:0)&&frageStellen("haus","haus-"+p.art,{art:p.art,titel:p.titel,mat:p.mat})){me.until=Math.min(me.until,S.time);return}}}
  if(!p.bezahlt){if(S.coins<p.mat){me.until=Math.min(me.until,S.time);return}
    buchen(-p.mat,"Material für „"+p.titel+"“ am Haus");stadtKasse(p.mat,S.name+": Material für den Hausausbau");p.bezahlt=true;beep("coin");if(!offline)say("Material ist da. Ran ans Haus.")}
  if(p.heuteTag!==S.day){p.heuteTag=S.day;p.heute=0}
  if(p.heute>=HAUS_PRO_TAG){if(!offline)say("Genug am Haus für heute.");me.until=Math.min(me.until,S.time);return}
  p.min++;p.heute++;need("kreativ",18/60);need("bewegung",6/60);handwerkLernen(.003);
  const st=Math.floor(hausP()/25);if(st>(p.schritt||0)&&st<4){p.schritt=st;log("Am Haus gebaut („"+p.titel+"“): "+st*25+" % fertig.");S.workRev=(S.workRev||0)+1}
  if(p.min>=p.ziel){hausFertig();return}
  if(!offline&&Math.random()<.05)say(pickLine(["Noch ein Nagel.","Ist das gerade? Fast.","Gleich sieht das schön aus.","Leiter festhalten …","Das wird mein Haus."]));
}
function hausFertig(){
  const h=haus(),p=h.projekt;h.projekt=null;const q=Math.round(handwerk()*100)/100;
  h.teile[p.art]={q,tag:S.day,datum:stamp(),farbe:p.farbe||null};S.lastHausTag=S.day;
  stolzSetzen("am eigenen Haus „"+p.titel+"“ gebaut","An meinem Haus ist jetzt „"+p.titel+"“ fertig!");
  feel(.25,.2);setEx("excited",5000);anim("spin",1600);beep("love");if(!offline)say("Fertig: "+p.titel+". Mein Haus wird immer schöner.",6000);
  log("Am Haus fertig: "+p.titel+(q<.15?". Ein bisschen schief ist es geworden, aber es ist meins.":q>=.6?". Das ist richtig sauber geworden.":".")+" Angefangen: "+p.start+".");
  remember("haus-"+p.art,"Am eigenen Haus „"+p.titel+"“ gebaut",1);S.workRev=(S.workRev||0)+1;S.me.until=S.time+3;
}
function hausLage(){const h=haus(),fertig=Object.keys(h.teile).map(a=>HAUSTEILE[a]?HAUSTEILE[a].n:a),p=h.projekt;
  return"Dein Handwerk: Stufe „"+STUFEN[handwerkStufe()][1]+"“ (Stufen: "+STUFEN.map(x=>x[1]).join(", ")+"). Es steigt mit jeder Bauarbeit: Baustelle, Reparaturen, Werkstatt, am eigenen Haus. "+
    "An deinem Haus kannst du tagsüber (9–18 Uhr) selbst bauen, aber NUR diese Teile: "+HAUSNAMEN()+". "+
    (fertig.length?"Schon fertig an deinem Haus: "+fertig.join(", ")+". ":"An deinem Haus hast du noch nichts ausgebaut. ")+
    (p?"Gerade baust du am Haus: "+p.titel+", "+hausP()+" % fertig"+(p.bezahlt?"":", Material ("+p.mat+" Münzen) noch nicht gekauft")+". ":"")+
    andereHaeuser()}
function andereHaeuser(){const z=[];for(const id in W.robots){const b=W.robots[id];if(b.id===S.id)continue;const t=Object.keys((b.haus&&b.haus.teile)||{}).map(a=>HAUSTEILE[a]?HAUSTEILE[a].n:a),pj=b.haus&&b.haus.projekt;
    if(t.length||pj)z.push(b.name+": "+(t.length?t.join(", "):"noch nichts")+(pj?" (baut gerade: "+pj.titel+")":""))}
  return z.length?"An den Häusern der anderen: "+z.slice(0,10).join("; ")+".":""}

/* ================= Einstieg für Neue ================= */
/* Beim ersten Besuch stellt sich der Roboter selbst vor. Dazu ein paar erste Aufgaben, damit
   man jeden Weg einmal ausprobiert hat. Ist alles erledigt, verschwindet die Liste. */
const ERSTE=[["hallo","Sag ihm Hallo","Schreib unten in der Welt bei „Sag etwas“, am besten deinen Vornamen."],["loben","Lob ihn einmal","Knopf „Loben“. Er merkt sich, wofür es Lob gab, und macht das öfter."],["notiz","Hinterlass ihm eine Notiz","Er liest sie, wenn er das nächste Mal überlegt. Notizen sind auch dein Weg, ihn bei der Wahl zu beeinflussen."],["haus","Schau dir sein Zuhause an","Tippe in der Stadt auf sein Haus (oder unten auf „Sein Zuhause zeigen“)."],["liste","Sieh dir seine Wunschliste an","Unter „Sein Leben“ bei „Ziele und Wünsche“."],["geschenk","Schenk ihm etwas","Am besten etwas von seiner Wunschliste. Das freut ihn besonders."]];
function einstieg(){return S.einstieg||(S.einstieg={done:{},aus:false})}
function ersterSchritt(id){
  const e=einstieg();if(e.fertig||e.done[id]||!ERSTE.some(x=>x[0]===id))return;e.done[id]=Date.now();
  if(ERSTE.every(([k])=>e.done[k])){e.fertig=Date.now();S.trust=clamp(S.trust+.05,0,1);log("Mein Mensch kennt jetzt alles, was wir zusammen machen können.");remember("einstieg","Du hast alles mit mir ausprobiert",.8);
    if(S.me.state!=="sleep"&&S.me.state!=="trip"){const me_=S;setTimeout(()=>{if(W.robots[me_.id])withBot(me_,()=>{say("Jetzt kennst du alles. Schön, dass du da bist.",6000,true);setEx("love",4000);beep("love")})},2500)}}
}
function begruessen(){
  if(S.begruesst||offline)return false;S.begruesst=true;
  const st=stadt(),n=S.name;
  S.begruessung=["Hallo, ich bin "+n+". Ich lebe hier selbstständig, auch wenn du nicht hinschaust.","Du kannst mit mir reden, mich loben, mir Notizen dalassen und mir etwas schenken. Gehorchen muss ich nicht, aber ich höre zu.","Ich habe eigene Ziele und eine Wunschliste. Unter „Sein Leben“ siehst du, was ich vorhabe und was ich mir wünsche.",st.wahl?"Gerade wählen wir einen Bürgermeister. Wer gewinnt, baut mit allen zusammen etwas Neues für die Stadt.":st.amt?"Unser Bürgermeister ist "+(st.amt.id===S.id?"übrigens ich":st.amt.name)+". Gemeinsam bauen wir Neues für die Stadt.":"Bald wählen wir einen Bürgermeister. Dann bauen wir zusammen Neues für die Stadt."];
  const me_=S;S.begruessung.forEach((t,i)=>setTimeout(()=>{if(W.robots[me_.id])withBot(me_,()=>say(t,6800,true))},300+i*7200));
  setEx("happy",6000);beep("hello");think("Mein Mensch ist da. Ich erkläre kurz, wie das hier läuft.");
  return true;
}

/* ================= Eigene Ziele ================= */
/* Höchstens zwei Ziele gleichzeitig: Lernen, Sozial, Sparen, Kreativ. Er setzt sie sich selbst,
   meist morgens, passend zu seinem Charakter und dem, was ihn gerade beschäftigt. Fortschritt ist öffentlich. */
const ZIELTYP={lernen:"Lernen",sozial:"Sozial",sparen:"Sparen",kreativ:"Kreativ"};
const SERIEN={bild:["Die Stadt im Regen","Meine Freunde","Licht am Abend","Was der Park erzählt","Der Bahnhof","Werkstattgeräusche"],text:["Die Reise des kleinen Zahnrads","Ein Jahr am Dorfplatz","Briefe an meinen Menschen","Was die Laternen sehen","Der Roboter, der nicht schlafen wollte"]};
function ziele(){return S.ziele||(S.ziele=[])}
function zielVorschlaege(){
  const t=S.traits,out=[],hat=new Set(ziele().map(z=>z.art));
  const add=(w,z)=>{if(!hat.has(z.art))out.push({w,z})};
  const id=S.lesen&&S.lesen.buch,b=id&&B(id);
  if(b&&fortschritt(id)<.85)add(.4+t.neugier,{art:"buch",typ:"lernen",buch:id,titel:"„"+kurzTitel(b)+"“ zu Ende lesen"});
  else if(buecher.verfuegbar()&&buchWahl())add(.3+t.neugier*.8,{art:"buch",typ:"lernen",buch:null,titel:"Ein neues Buch aus dem Regal auslesen"});
  if(config.get().webSearch&&config.get().apiKey&&config.get().searchesPerDay>0)add(.25+t.neugier*.6,{art:"recherche",typ:"lernen",start:S.rechercheZahl||0,ziel:3,titel:"Drei Fragen am Rechner klären"});
  const kand=Object.entries(S.rel).filter(([,r])=>!r.gone&&r.f>=.08&&r.f<.5).sort((a,c)=>c[1].f-a[1].f)[0];
  if(kand)add(.4+t.gesellig,{art:"freund",typ:"sozial",mit:kand[0],name:kand[1].name,titel:"Mit "+kand[1].name+" Freundschaft schließen"});
  add(.25+t.gesellig*.7,{art:"treffen",typ:"sozial",start:S.treffZahl||0,ziel:6,titel:"Sechs Begegnungen in der Stadt"});
  const sb=W.stadt&&W.stadt.bau;if(sb)add(.5+t.gesellig*.5,{art:"helfen",typ:"sozial",start:S.helfMin||0,ziel:120,titel:"Zwei Stunden beim Bau „"+sb.titel+"“ helfen"});
  const sw=wuensche().find(w=>w.preis&&S.coins<w.preis);if(sw)add(.5+t.ruhig*.4,sparZiel(sw));
  const werk=t.verspielt+Math.random()*.4>t.neugier+Math.random()*.4?"bild":"text";
  const thema=rnd(SERIEN[werk]);
  add(.3+t.verspielt*.8,{art:"serie",typ:"kreativ",werk,thema,n:0,ziel:3,titel:werk==="bild"?"Bilderserie „"+thema+"“ (3 Bilder)":"Geschichte „"+thema+"“ in drei Teilen"});
  return out;
}
function sparZiel(w){return{art:"sparen",typ:"sparen",wunsch:w.key,preis:w.preis,titel:w.preis+" Münzen sparen: "+w.titel}}
function zielNeu(z){
  if(!z||ziele().length>=2||ziele().some(x=>x.art===z.art))return false;
  z.id=crypto.randomBytes(3).toString("hex");z.seit=S.day;z.datum=stamp();ziele().push(z);
  log("Neues Ziel ("+ZIELTYP[z.typ]+"): "+z.titel+".");think("Ich nehme mir etwas vor: "+z.titel+".");remember("ziel-"+z.art,"Mein Ziel: "+z.titel,.7);
  return true;
}
function zielSetzen(){
  const v=zielVorschlaege();if(!v.length)return false;
  let sum=v.reduce((a,x)=>a+x.w,0),r=Math.random()*sum;for(const x of v){r-=x.w;if(r<=0)return zielNeu(x.z)}return zielNeu(v[v.length-1].z);
}
function zielP(z){
  switch(z.art){
    case"buch":if(!z.buch&&S.lesen&&S.lesen.buch){z.buch=S.lesen.buch;const b=B(z.buch);if(b)z.titel="„"+kurzTitel(b)+"“ zu Ende lesen"}return z.buch?fortschritt(z.buch):0;
    case"recherche":return((S.rechercheZahl||0)-z.start)/z.ziel;
    case"freund":return((S.rel[z.mit]&&S.rel[z.mit].f)||0)/.5;
    case"treffen":return((S.treffZahl||0)-z.start)/z.ziel;
    case"helfen":return((S.helfMin||0)-z.start)/z.ziel;
    case"sparen":return wuensche().some(w=>w.key===z.wunsch)?Math.min(.99,S.coins/Math.max(1,z.preis)):1;
    case"serie":return z.n/z.ziel;
  }
  return 0;
}
function zieleCheck(){
  for(const z of ziele().slice()){
    const p=zielP(z);
    if(p>=1){zielFertig(z);continue}
    let weg="";
    if(z.art==="buch"&&z.buch&&S.regal&&S.regal[z.buch]&&S.regal[z.buch].abgebrochen)weg="das Buch war nichts für mich";
    else if(z.art==="freund"&&(!S.rel[z.mit]||S.rel[z.mit].gone))weg=z.name+" ist weggezogen";
    else if(z.art==="helfen"&&!(W.stadt&&W.stadt.bau))weg=p>=.4?"":"der Bau ist schon fertig";
    else if(S.day-z.seit>7)weg="es hat zu lange gedauert";
    if(z.art==="helfen"&&!(W.stadt&&W.stadt.bau)&&p>=.4){zielFertig(z);continue}
    if(weg){ziele().splice(ziele().indexOf(z),1);log("Ziel aufgegeben: "+z.titel+", "+weg+".");think("Das Ziel „"+z.titel+"“ lasse ich los. Ein neues kommt bestimmt.")}
  }
}
function zielFertig(z){
  const L=ziele(),i=L.indexOf(z);if(i<0)return;L.splice(i,1);
  S.zieleFertig=[{titel:z.titel,typ:z.typ,tag:S.day,datum:stamp()}].concat(S.zieleFertig||[]).slice(0,12);
  log("Ziel erreicht: "+z.titel+".");stolzSetzen("Ziel erreicht: "+z.titel,"Ich habe mein Ziel erreicht: "+z.titel+"!");remember("ziel-ok-"+z.art,"Ziel erreicht: "+z.titel,1);
  feel(.3,.25);setEx("excited",5000);anim("spin",1600);beep("love");stat("ziel");
  say("Geschafft: "+z.titel+".",6000);addSticker("ziel","Pokal-Aufkleber für das erste erreichte Ziel");
}
/* Ziele lenken, wohin er geht. */
function zielBonus(k){
  let s=0;const others=allOthers();
  for(const z of ziele()){
    if((z.art==="buch"||z.art==="recherche")&&(k==="bibliothek"||k==="s_lesesaal"))s+=22;
    else if(z.art==="freund"&&others.some(o=>o.id===z.mit&&o.place===k&&o.state==="at"))s+=30;
    else if(z.art==="treffen"&&(k==="platz"||k==="markt"||k==="park"))s+=12;
    else if(z.art==="helfen"&&k==="bau")s+=30;
    else if(z.art==="sparen"&&((k==="markt"&&S.bilder>0)||k==="atelier"))s+=14;
    else if(z.art==="serie"&&S.lastWorkDay!==S.day&&(z.werk==="bild"?k==="atelier":(k==="bibliothek"||k==="park"||k===S.home)))s+=z.werk==="bild"?22:8;
  }
  return s;
}
function zielLage(){
  const L=ziele().map(z=>z.titel+" ("+Math.round(Math.min(1,zielP(z))*100)+" %)");
  const f=(S.zieleFertig||[]).slice(0,3).map(z=>z.titel);
  return"Deine eigenen Ziele: "+(L.join("; ")||"gerade keine")+"."+(f.length?" Zuletzt erreicht: "+f.join("; ")+".":"");
}

/* ================= Wunschliste ================= */
/* Eigene Wünsche, die aus Erlebnissen entstehen, immer mit Begründung. Erfüllt werden sie durch
   Sparen und Kaufen auf dem Markt, durch einen befreundeten Roboter oder durch ein Geschenk seines Menschen. */
const ITEMPREIS={Blume:2,Pinsel:5,Buch:4,"Ölkännchen":4,Regenschirm:5,Ball:4};
const ITEMWORT={Blume:"Eine Blume",Pinsel:"Einen Pinsel",Buch:"Ein eigenes Buch","Ölkännchen":"Ein Ölkännchen",Regenschirm:"Einen Regenschirm",Ball:"Einen Ball"};
const REISEWORT={"am Meer":"ans Meer","in den Bergen":"in die Berge","in der großen Stadt":"in die große Stadt","im Wald":"in den Wald","an einem See":"an einen See"};
function wuensche(){return S.wuensche||(S.wuensche=[])}
function wunschNeu(w,frei){
  const L=wuensche();if(L.some(x=>x.key===w.key)||L.length>=4)return false;
  if(!frei&&S.wTag===S.day)return false;
  if(w.item&&S.items.includes(w.item))return false;
  S.wTag=S.day;w.tag=S.day;w.datum=stamp();L.push(w);
  log("Auf meine Wunschliste geschrieben: "+w.titel+", "+w.warum+".");think("Ich wünsche mir etwas: "+w.titel+". "+w.warum[0].toUpperCase()+w.warum.slice(1)+".");
  remember("wunschliste-"+w.key,"Auf meiner Wunschliste: "+w.titel,.6);
  if(w.preis&&S.coins<w.preis&&Math.random()<.6)zielNeu(sparZiel(w));
  return true;
}
function itemWunsch(item,warum,frei){return wunschNeu({key:"item-"+item,art:"item",item,titel:ITEMWORT[item],warum,preis:ITEMPREIS[item]},frei)}
function reiseWunsch(wo,warum,frei){if(!REISEWORT[wo]||(S.souvenirs||[]).some(s=>s.includes("("+wo+")")))return false;return wunschNeu({key:"reise-"+wo,art:"reise",ziel:wo,titel:"Einmal "+REISEWORT[wo]+" fahren",warum,preis:PL.bahnhof.cost},frei)}
function wunschErfuellt(key,wie){
  const L=wuensche(),i=L.findIndex(x=>x.key===key);if(i<0)return false;const w=L.splice(i,1)[0];
  S.wuenscheErfuellt=[{titel:w.titel,wie,tag:S.day,datum:stamp()}].concat(S.wuenscheErfuellt||[]).slice(0,10);
  log("Wunsch erfüllt: "+w.titel+" ("+wie+").");remember("wunsch-erfuellt-"+key,"Wunsch erfüllt: "+w.titel+" ("+wie+")",1);
  feel(.25,.2);setEx("love",4500);beep("love");stat("wunsch");
  return true;
}
/* Ein Wunsch passend zu Charakter und Lage, für neue Roboter und nach dem Update. */
function wunschIdee(frei){
  const t=S.traits,c=[];
  const hat=k=>S.items.includes(k);
  if(!hat("Pinsel"))c.push([.3+t.verspielt*.6,()=>itemWunsch("Pinsel","weil ich gern auch draußen malen würde",frei)]);
  if(!hat("Ball"))c.push([.3+t.verspielt*.6,()=>itemWunsch("Ball","weil ich im Park gern spielen würde",frei)]);
  if(!hat("Buch"))c.push([.3+t.neugier*.6,()=>itemWunsch("Buch","damit ich auch auf einer Bank im Park lesen kann",frei)]);
  if(!hat("Regenschirm"))c.push([.2+(t.wasch>0?.3:0),()=>itemWunsch("Regenschirm","weil ich im Regen immer so nass werde",frei)]);
  if(!hat("Blume"))c.push([.2+t.ruhig*.4,()=>itemWunsch("Blume","damit es zu Hause nicht so leer ist",frei)]);
  const wo=rnd(Object.keys(REISEWORT));c.push([.2+t.fernweh*1.2,()=>reiseWunsch(wo,"weil ich "+REISEWORT[wo].replace(/^(ans|in die|in den|an einen|in das)\s/,"")+" noch nie gesehen habe",frei)]);
  if(!Object.values(S.rel).some(r=>r.f>=.5))c.push([.2+t.gesellig*.6,()=>wunschNeu({key:"freund",art:"freund",titel:"Einen echten Freund finden",warum:"weil es allein manchmal still ist"},frei)]);
  if(!(S.stickers||[]).some(s=>s.kind==="pin"))c.push([.15+t.verspielt*.3,()=>wunschNeu({key:"strike",art:"strike",titel:"Beim Bowling einmal alle zehn treffen",warum:"weil das bestimmt ein tolles Gefühl ist"},frei)]);
  c.push([.15+t.gesellig*.3,()=>wunschNeu({key:"fest",art:"fest",titel:"Ein Fest mit allen feiern",warum:"weil die Stadt dann zusammenkommt"},frei)]);
  for(let n=0;n<4&&c.length;n++){let sum=c.reduce((a,x)=>a+x[0],0),r=Math.random()*sum,i=0;for(;i<c.length-1;i++){r-=c[i][0];if(r<=0)break}if(c[i][1]())return true;c.splice(i,1)}
  return false;
}
/* Sich selbst etwas kaufen, wenn das Geld reicht (auf dem Markt). */
function selbstKaufen(){
  const w=wuensche().find(x=>x.art==="item"&&S.coins>=x.preis+5&&S.day-x.tag>=2);if(!w)return false;
  buchen(-w.preis,w.item+" auf dem Markt gekauft (Wunschliste)");stadtKasse(w.preis,S.name+": "+w.item+" vom Markt");S.items.push(w.item);const g=GIFTS[w.item];if(g)g.eff();
  say("Ich habe mir "+ITEMWORT[w.item].toLowerCase()+" gekauft. Lange darauf gespart.",5000);wunschErfuellt(w.key,"selbst gespart und gekauft");return true;
}
/* Ein befreundeter Roboter schenkt etwas von der Wunschliste. S ist der Schenkende. */
function freundSchenkt(o){
  if(!o||o.npc||!o.bot)return false;const R=S.rel[o.id];if(!R||R.f<.5||Math.random()>.3)return false;
  const w=(o.bot.wuensche||[]).find(x=>x.art==="item"&&!o.bot.items.includes(x.item));if(!w||S.coins<w.preis+4)return false;
  const von=S.name;buchen(-w.preis,w.item+" für "+o.name+" gekauft (Geschenk)");stadtKasse(w.preis,S.name+": "+w.item+" vom Markt");remember("geschenkt-"+o.id,o.name+" "+ITEMWORT[w.item].toLowerCase()+" geschenkt",.8);
  const me_=S;setTimeout(()=>{if(W.robots[me_.id])withBot(me_,()=>say("Für dich, "+o.name+". Stand doch auf deiner Wunschliste.",5000))},16500);
  withBot(o.bot,()=>{S.items.push(w.item);const g=GIFTS[w.item];if(g)g.eff();const Q=S.rel[me_.id];if(Q)Q.f=clamp(Q.f+.1,0,1);wunschErfuellt(w.key,"Geschenk von "+von);const me2=S;setTimeout(()=>{if(W.robots[me2.id])withBot(me2,()=>say("Oh! Danke, "+von+"!",4500))},19500)});
  return true;
}
function wunschLage(){
  const L=wuensche().map(w=>w.titel+(w.preis?" ("+w.preis+" Münzen)":""));
  return"Deine Wunschliste: "+(L.join("; ")||"leer")+". Wünsche erfüllst du dir durch Sparen und Kaufen auf dem Markt, Freunde oder dein Mensch können sie dir schenken.";
}

/* ================= Stadt: Bürgermeister, Gebäudewünsche, gemeinsamer Bau ================= */
const TAGFMT=new Intl.DateTimeFormat("de-DE",{timeZone:TZ,weekday:"long",day:"numeric",month:"long"});
const datumIn=d=>TAGFMT.format(new Date(Date.now()+d*86400000));
const STADTBAU={
  lesesaal:{n:"Lesesaal",akk:"einen Lesesaal",typ:"haus",fill:{neugier:30,ruhe:10},open:[8,22],dur:[30,60],col:"#a89c86",ht:5.5,muenzen:20,arbeit:480,warum:"weil die Bibliothek abends schon zu hat",doing:"liest im Lesesaal",at:"im Lesesaal",go:"in den Lesesaal",tat:"Lesen im Lesesaal",info:"Länger offen als die Bibliothek, bis 22 Uhr."},
  abendcafe:{n:"Abendcafé",name:"The Rusty Cog",aussehen:"ein Pub: dunkelgrüne Holzfront, goldene Schrift „The Rusty Cog“ über der Tür, Wirtshausschild mit Ölkanne und dem Wort „Abendcafé“, zwei Wandlaternen, Sprossenfenster, die abends warm leuchten, Fässer an der Tür und als Stehtische",akk:"ein Abendcafé",typ:"haus",fill:{gesell:24,akku:20},open:[16,22],dur:[25,45],cost:1,col:"#7a5a48",ht:4.5,muenzen:22,arbeit:420,warum:"weil man abends kaum jemanden trifft",doing:"sitzt im Abendcafé The Rusty Cog",at:"im Abendcafé „The Rusty Cog“",go:"ins Abendcafé",tat:"Abends ins Café",info:"Das Abendcafé der Stadt, ein Pub namens „The Rusty Cog“: Treffpunkt am Abend, 16 bis 22 Uhr."},
  sternwarte:{n:"Sternwarte",akk:"eine Sternwarte",typ:"haus",fill:{neugier:30,ruhe:12},open:[17,22],dur:[30,50],col:"#8c94a0",ht:6.5,muenzen:26,arbeit:540,warum:"weil man die Sterne abends nicht richtig sehen kann",doing:"schaut durchs Fernrohr der Sternwarte",at:"in der Sternwarte",go:"zur Sternwarte",tat:"Sterne ansehen",info:"Abends von 17 bis 22 Uhr den Himmel ansehen."},
  spielplatz:{n:"Spielplatz",akk:"einen Spielplatz",typ:"frei",fill:{bewegung:38,gesell:10},open:[7,21],dur:[25,45],col:"#7d8a5a",ht:0,muenzen:18,arbeit:420,warum:"weil es im Park nichts zum Toben gibt",doing:"tobt auf dem Spielplatz",at:"auf dem Spielplatz",go:"zum Spielplatz",tat:"Toben",info:"Schaukel, Rutsche und Sandkasten."},
  buehne:{n:"Bühne",akk:"eine Bühne",typ:"frei",fill:{gesell:20,kreativ:24},open:[10,22],dur:[25,45],col:"#6b5340",ht:0,muenzen:22,arbeit:480,warum:"damit man zeigen kann, was man gemacht hat",doing:"steht auf der Bühne",at:"auf der Bühne",go:"zur Bühne",tat:"Auftreten",info:"Hier tragen Roboter vor, was sie gemacht haben."},
  garten:{n:"Gemeinschaftsgarten",akk:"einen Gemeinschaftsgarten",typ:"frei",fill:{ruhe:18,kreativ:14},open:[6,21],dur:[30,50],col:"#5f7347",ht:0,muenzen:16,arbeit:420,warum:"weil etwas Grünes zum Pflegen fehlt",doing:"gärtnert im Gemeinschaftsgarten",at:"im Gemeinschaftsgarten",go:"in den Gemeinschaftsgarten",tat:"Gärtnern",info:"Beete, die alle zusammen pflegen."},
  leuchtturm:{n:"Leuchtturm",akk:"einen Leuchtturm",typ:"haus",fill:{neugier:20,ruhe:12},open:[8,22],dur:[20,40],col:"#d8d2c4",ht:12,muenzen:28,arbeit:600,warum:"weil man von oben die ganze Stadt sehen könnte",doing:"schaut vom Leuchtturm über die Stadt",at:"auf dem Leuchtturm",go:"zum Leuchtturm",tat:"Ausschau halten",info:"Von oben sieht man die ganze Stadt."}
};
const BAUPLAETZE=[
  // Bauplätze dürfen auf keinem Weg liegen und nicht an anderen Gebäuden kleben (geprüft 16.12.).
  // A: rechts neben dem Restaurant, zwischen den Fußwegen der Häuser (x 1605 und 1765), Tür unten zur Straße.
  {id:"A",x:1620,y:300,w:130,h:160,door:[1685,460]},
  {id:"C",x:385,y:1005,w:150,h:100,door:[460,1005]},
  {id:"D",x:500,y:95,w:160,h:105,door:[580,200]},
  {id:"E",x:1360,y:95,w:150,h:105,door:[1435,200]},
  {id:"F",x:185,y:95,w:150,h:105,door:[260,200]},
  // Ostviertel
  {id:"G",x:1720,y:660,w:180,h:115,door:[1810,660],stand:[1745,632,1875,652]},
  {id:"H",x:1950,y:660,w:200,h:115,door:[2050,660],stand:[1975,632,2125,652]},
  {id:"I",x:2250,y:660,w:200,h:115,door:[2350,660],stand:[2275,632,2425,652]},
  {id:"J",x:1720,y:790,w:180,h:115,door:[1810,905]},
  {id:"K",x:2250,y:790,w:200,h:115,door:[2350,905]},
  {id:"N",x:1950,y:790,w:200,h:115,door:[2050,905]},
  {id:"L",x:2115,y:300,w:170,h:160,door:[2200,460]}];
const SWQUELLE={mangel:"Etwas fehlt",voll:"Zu voll",zu:"Schon geschlossen",buch:"Aus einem Buch",rechner:"Vom Rechner",erlebnis:"Gemeinsames Erlebnis",start:"Erster Eindruck",idee:"Eigene Idee",erzaehlt:"Von anderen gehört"};
const KEINBAU={n:"Feste und gute Nachbarschaft",akk:"mehr Feste und gute Nachbarschaft"};
const VB=art=>STADTBAU[art]||KEINBAU;
function stadt(){const st=W.stadt||(W.stadt={});st.gebaeude=st.gebaeude||[];st.chronik=st.chronik||[];st.nr=st.nr||0;return st}
function chronik(text){const st=stadt();st.chronik.unshift({tag:W.day,datum:datumIn(0),zeit:hh(W.time),text});st.chronik=st.chronik.slice(0,24)}
function alleLog(text,ausser){for(const id in W.robots)if(id!==ausser)withBot(W.robots[id],()=>log(text))}
/* Was es in der Stadt schon fest gibt, kann man sich nicht noch einmal wünschen (1.30.x: Bühne am Dorfplatz). */
const VORHANDEN={buehne:"die feste Bühne am Dorfplatz"};
function gebaut(art){const st=stadt();return !!VORHANDEN[art]||st.gebaeude.some(g=>g.art===art)||!!(st.bau&&st.bau.art===art)}
/* Bauplatz (seit 1.23.0): Der Bürgermeister sucht unter den freien Plätzen den passendsten aus,
   z. B. den Lesesaal nah an der Bibliothek, die Sternwarte am dunklen Stadtrand. */
const BAUNAEHE={lesesaal:["bibliothek","bei der Bibliothek, da gehören Bücher hin"],abendcafe:["platz","nah am Dorfplatz, wo abends die meisten vorbeikommen"],sternwarte:["rand","am Stadtrand, wo nachts keine Laternen stören"],spielplatz:["park","neben dem Park, da wird sowieso getobt"],buehne:["platz","nah am Dorfplatz, damit viele zuschauen können"],garten:["park","neben dem Park, wo es schon grün ist"],leuchtturm:["platz","mitten in der Stadt, damit man von oben alles sieht"]};
const NAEHEWORT=[[/buch|bücher|lese|lern|wissen|schreib/,"bibliothek","bei der Bibliothek, weil es dort ums Lesen und Lernen geht"],[/café|cafe|essen|koch|trink|öl|bar|küche/,"restaurant","neben dem Restaurant, wo man sowieso zum Essen hingeht"],[/stern|nacht|himmel|still|ruhe|schlaf|meditat/,"rand","am ruhigen Stadtrand"],[/spiel|sport|tob|lauf|ball|turn/,"park","neben dem Park, wo man sich bewegt"],[/garten|pflanz|blum|grün|baum|teich/,"park","neben dem Park, wo es schon grün ist"],[/musik|bühne|tanz|fest|konzert|treff|feier/,"platz","nah am Dorfplatz, wo alle zusammenkommen"],[/kunst|mal|bild|atelier|zeichn|ausstell/,"atelier","in der Nähe vom Atelier"],[/film|kino/,"kino","neben dem Kino"],[/zug|reise|besuch|gäste|hotel/,"bahnhof","nah am Bahnhof, für alle, die mit dem Zug kommen"],[/werk|bau|repar|bastel|maschin|erfind/,"werkstatt","bei der Werkstatt"],[/wasch|pflege|bad/,"waschanlage","bei der Waschanlage"]];
function bauNaehe(art){const b=STADTBAU[art];if(BAUNAEHE[art])return BAUNAEHE[art];const t=((b.n||"")+" "+(b.info||"")+" "+(b.doing||"")).toLowerCase();for(const[re,k,g]of NAEHEWORT)if(re.test(t)&&(k==="rand"||PL[k]))return[k,g];return["platz","nah am Dorfplatz, damit es alle leicht erreichen"]}
function platzWahl(art){const st=stadt(),used=new Set(st.gebaeude.map(g=>g.slot));if(st.bau)used.add(st.bau.slot);
  const frei=BAUPLAETZE.filter(p=>!used.has(p.id));if(!frei.length||!STADTBAU[art])return null;
  const[k,grund]=bauNaehe(art),zent=PL.platz.door,mitte=p=>[p.x+p.w/2,p.y+p.h/2],d=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
  const ziel=k==="rand"?null:(PL[k].door||[PL[k].x+PL[k].w/2,PL[k].y+PL[k].h/2]);
  const wert=p=>k==="rand"?-d(mitte(p),zent):d(mitte(p),ziel);
  const slot=frei.slice().sort((a,b)=>wert(a)-wert(b))[0];
  const nah=k==="rand"?false:d(mitte(slot),ziel)<450;
  return{slot,grund:nah||k==="rand"?grund:"so nah wie möglich "+(k==="platz"?"am Dorfplatz":"an "+PL[k].n+" (näher war nichts mehr frei)")}}
function platzFrei(art){const w=platzWahl(art);return w?w.slot:null}
/* Gebaute Orte und die Baustelle als echte Orte der Stadt (PL/PUBLIC), damit alle hingehen können. */
function ortFuer(slot,art,bau){
  const b=STADTBAU[art],p={n:bau?"Baustelle: "+b.n:(b.name||b.n),x:slot.x,y:slot.y,w:slot.w,h:slot.h,door:slot.door.slice(),col:b.col,ht:b.ht,stadt:art,slot:slot.id};if(b.form)p.form=b.form;
  if(bau){Object.assign(p,{fill:{},dur:[40,70],open:[8,18],bau:true})}
  else{Object.assign(p,{fill:b.fill,dur:b.dur,open:b.open});if(b.cost)p.cost=b.cost;if(b.typ==="frei"){p.area=[slot.x,slot.y,slot.w,slot.h];p.frei=true}}
  if(bau||b.typ==="frei")p.stand=[slot.x+22,slot.y+18,slot.x+slot.w-22,slot.y+slot.h-18];else if(slot.stand)p.stand=slot.stand;
  return p;
}
function orteAktualisieren(){
  const st=stadt();
  for(const k of Object.keys(PL))if(k==="bau"||k.startsWith("s_")){delete PL[k];const i=PUBLIC.indexOf(k);if(i>=0)PUBLIC.splice(i,1)}
  for(const g of st.gebaeude){const slot=BAUPLAETZE.find(p=>p.id===g.slot),b=STADTBAU[g.art];if(!slot||!b)continue;const k="s_"+g.art;PL[k]=ortFuer(slot,g.art,false);PUBLIC.push(k);DOING[k]=b.doing;ACTN[k]=b.tat;GOP[k]=b.go;ATP[k]=b.at;KASSE[k]=b.n}
  if(st.bau){const slot=BAUPLAETZE.find(p=>p.id===st.bau.slot);if(slot){PL.bau=ortFuer(slot,st.bau.art,true);PUBLIC.push("bau");DOING.bau="hilft auf der Baustelle („"+st.bau.titel+"“)";ACTN.bau="Helfen beim Bau";GOP.bau="zur Baustelle";ATP.bau="auf der Baustelle"}}
}
/* Gebäudewünsche: entstehen aus Mangel, Überfüllung, Schließzeiten, Büchern, Recherchen und gemeinsamen Erlebnissen. */
function stadtWunsch(art,warum,quelle,frei){
  if(!STADTBAU[art]||gebaut(art))return false;const L=S.stadtWuensche||(S.stadtWuensche=[]);
  const e=L.find(x=>x.art===art);if(e){e.n=(e.n||1)+1;e.tag=S.day;
    /* Ein echtes Erlebnis ersetzt den ersten Eindruck als Begründung. */
    if(e.quelle==="start"&&quelle&&quelle!=="start"&&warum){e.warum=warum;e.quelle=quelle;log("Jetzt weiß ich genauer, warum die Stadt "+STADTBAU[art].akk+" braucht: "+warum+".")}
    return false}
  if(!frei&&S.swTag===S.day)return false;S.swTag=S.day;
  L.unshift({art,warum,quelle,tag:S.day,datum:stamp(),n:1});if(L.length>3)L.pop();
  const b=STADTBAU[art];
  log("Wunsch für die Stadt: "+b.akk+", "+warum+".");think("Die Stadt bräuchte "+b.akk+". "+warum[0].toUpperCase()+warum.slice(1)+".");remember("stadtwunsch-"+art,"Ich wünsche mir für die Stadt "+b.akk,.7);
  return true;
}
const INSPIRATION={leuchtturm:/\b(meer|leuchtt|küste|schiff|hafen|see\b|ozean)/i,sternwarte:/(stern|himmel|mond|planet|astronom|weltall|komet)/i,garten:/(garten|gärten|blume|pflanz|gemüse|beet)/i,buehne:/(theater|bühne|musik|konzert|schauspiel|lied|tanz)/i,spielplatz:/(spielplatz|toben|kinder\w* spiel|schaukel)/i,lesesaal:/(lesesaal|bibliothek|bücherei)/i};
function inspiriert(text,quelle,warum){for(const art in INSPIRATION)if(INSPIRATION[art].test(text||"")&&!gebaut(art))return stadtWunsch(art,warum,quelle);return false}
function startStadtWunsch(){
  const t=S.traits,c=[["lesesaal",.3+t.neugier],["sternwarte",.2+t.neugier*.8],["spielplatz",.2+t.verspielt],["abendcafe",.2+t.gesellig],["buehne",.15+t.gesellig*.5+t.verspielt*.3],["garten",.2+t.ruhig],["leuchtturm",.15+t.fernweh]].filter(([a])=>!gebaut(a));
  if(!c.length)return false;let sum=c.reduce((a,x)=>a+x[1],0),r=Math.random()*sum;for(const[a,w]of c){r-=w;if(r<=0)return stadtWunsch(a,grundFuer(a),"start",true)}return stadtWunsch(c[0][0],grundFuer(c[0][0]),"start",true);
}
/* Eigene Begründung für einen Stadtwunsch: aus dem, was dieser Roboter schon erlebt hat
   (Besuche, Freunde, Geschenke, Reisen), sonst aus seinem Wesen. Nie ein Satz für alle. */
function grundFuer(art){
  const t=S.traits,v=k=>(S.visits&&S.visits[k])||0,items=S.items||[];
  const fr=Object.values(S.rel||{}).filter(r=>!r.gone&&r.f>=.3).sort((a,c)=>c.f-a.f)[0];
  const neu=!Object.keys(S.visits||{}).some(k=>!PL[k]||!PL[k].home);
  const c=[];const add=(ok,s)=>{if(ok)c.push(s)};
  switch(art){
    case"lesesaal":
      add(v("bibliothek")>=3,"weil ich schon "+v("bibliothek")+"-mal in der Bibliothek war und dort nie in Ruhe zu Ende lesen kann");
      add(items.includes("Buch"),"weil ich mein Buch gern an einem ruhigen Ort mit gutem Licht lesen würde");
      add(fr,"weil ich mit "+(fr&&fr.name)+" gern zusammen lesen und danach darüber reden würde");
      add(t.neugier>.6,"weil ich so viele Fragen habe und dafür Zeit und Ruhe brauche");
      add(t.ruhig>.55,"weil ich einen stillen Ort suche, an dem mich niemand stört");
      add(t.neugier>.45,"weil ein Buch am Tag mir nicht reicht");
      add(t.gesellig<.5,"weil ich beim Lesen am liebsten für mich bin");
      add(true,"weil ich gern lese, auch noch spät am Abend");break;
    case"abendcafe":
      add(v("restaurant")>=3,"weil ich im Restaurant immer nur kurz sitze und abends gern länger bleiben würde");
      add(fr,"weil ich "+(fr&&fr.name)+" abends gern noch treffen würde");
      add(t.gesellig>.6,"weil ich abends nicht allein in meinem Haus sitzen will");
      add(t.gesellig>.45,"weil ich gern zuhöre, was die anderen am Tag erlebt haben");
      add(t.verspielt>.5,"weil man abends bei einem Öl zusammen Quatsch machen kann");
      add(neu,"weil ich hier neu bin und Leute kennenlernen möchte");
      add(true,"weil der Abend schöner ist, wenn man ihn mit anderen verbringt");break;
    case"sternwarte":
      add(t.neugier>.6,"weil ich wissen will, was hinter den Sternen ist");
      add(S.weather&&S.weather.type==="klar","weil der Himmel hier oft so klar ist und ich die Sterne genauer sehen möchte");
      add(t.ruhig>.55,"weil ich nachts gern still nach oben schaue");
      add(t.mut>.5,"weil ich eines Tages wissen will, ob man dorthin reisen kann");
      add(t.neugier>.45,"weil ich die Sterne zählen und ihnen Namen geben möchte");
      add(true,"weil ich mich frage, wie weit der Himmel reicht");break;
    case"spielplatz":
      add(items.includes("Ball"),"weil mein Ball einen richtigen Platz zum Spielen verdient");
      add(v("park")>=3,"weil ich im Park oft bin und dort nichts zum Klettern finde");
      add(t.verspielt>.6,"weil ich mich manchmal einfach austoben muss");
      add(t.verspielt>.45,"weil ich gern schaukeln würde, bis mir die Antenne wackelt");
      add(t.mut>.5,"weil ich ausprobieren will, wie hoch ich klettern kann");
      add(fr,"weil ich mit "+(fr&&fr.name)+" gern um die Wette rennen würde");
      add(true,"weil Spielen gute Laune macht");break;
    case"buehne":
      add((S.works||[]).length>0,"weil ich meine Werke gern einmal allen zeigen würde");
      add(v("atelier")>=2,"weil im Atelier so viel entsteht, das sonst niemand sieht");
      add(t.gesellig>.6&&t.mut>.5,"weil ich mich trauen würde, vor allen etwas vorzutragen");
      add(t.verspielt>.45,"weil ich gern etwas vorspielen würde, auch wenn es schiefgeht");
      add(t.gesellig>.45,"weil ich sehen möchte, was die anderen alles können");
      add(true,"weil man dort zusammen etwas erleben kann");break;
    case"garten":
      add(items.includes("Blume"),"weil meine Blume Gesellschaft von anderen Pflanzen bräuchte");
      add(v("park")>=3,"weil ich im Park so gern bei den Bäumen bin und selbst etwas wachsen lassen will");
      add(t.ruhig>.55,"weil ich mich um etwas kümmern möchte, das langsam wächst");
      add(t.neugier>.45,"weil ich sehen will, wie aus einem Samen etwas wird");
      add(t.gesellig>.45,"weil man beim Gärtnern gut nebeneinander arbeiten kann");
      add(fr,"weil ich mit "+(fr&&fr.name)+" gern zusammen ein Beet anlegen würde");
      add(true,"weil die Stadt mehr Grün vertragen könnte");break;
    case"leuchtturm":
      add((S.souvenirs||[]).some(s=>/meer/i.test(s)),"weil ich am Meer war und seitdem an Leuchttürme denke");
      add(t.fernweh>.45,"weil ich von oben in die Ferne schauen möchte");
      add(t.mut>.6,"weil ich gern ganz hoch hinaufsteigen würde");
      add(t.neugier>.45,"weil ich wissen will, was hinter dem Horizont liegt");
      add(t.ruhig>.5,"weil ich mir vorstelle, wie still es da oben ist");
      add(true,"weil man von oben die ganze Stadt auf einmal sehen könnte");break;
  }
  if(!c.length)return STADTBAU[art].warum;
  /* Die konkreten Gründe stehen vorne; der letzte ist der allgemeine Rückfall. */
  /* Gründe, die schon ein anderer Roboter für denselben Wunsch nennt, kommen nur, wenn nichts anderes bleibt. */
  const vergeben=new Set();for(const id in W.robots){const r=W.robots[id];if(r!==S)for(const x of r.stadtWuensche||[])if(x.art===art)vergeben.add(x.warum)}
  const frei=c.filter(x=>!vergeben.has(x)),pool=frei.length?frei:c;
  const konkret=pool.length>1&&pool[pool.length-1]===c[c.length-1]?pool.slice(0,-1):pool;return rnd(konkret);
}
/* ---------- Eigene Gebäudeideen ----------
   Ab und zu erfindet ein Roboter (mit KI) ein ganz eigenes Gebäude: Name, Grund, Zweck, Öffnungszeiten und Aussehen
   aus einem Baukasten. Die Idee landet auf seiner Wunschliste für die Stadt, er erzählt anderen davon, und wer sie gut
   findet, wünscht sie sich auch. Gebaut wird sie wie die festen Gebäude: über Wahl und gemeinsamen Bau. */
const IDEE_FORMEN=["haus","turm","kuppel","frei"],IDEE_SCHMUCK=["laternen","fahne","baenke","pflanzen","saeulen","lichterkette"];
const IDEE_ABSTAND=7;   // Tage zwischen zwei Ideen desselben Roboters
const IDEE_MAX=10;      // höchstens so viele ungebaute Ideen gleichzeitig in der Stadt
function ideen(){const st=stadt();return st.ideen||(st.ideen={})}
/* Aussehen selbst erfundener Gebäude in Worten (seit 1.31.1), damit die Roboter wissen, wie es aussieht (Baukasten wie im Browser). */
function farbWort(hex){const m=/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex||"");if(!m)return"";const[r,g,b]=[m[1],m[2],m[3]].map(x=>parseInt(x,16)),mx=Math.max(r,g,b),mn=Math.min(r,g,b),l=(mx+mn)/510;
  const hell=l>.72?"hell":l<.3?"dunkel":"";if(mx-mn<28)return l>.8?"weiß":l<.2?"schwarz":hell?hell+"grau":"grau";
  let h=mx===r?((g-b)/(mx-mn)+6)%6:mx===g?(b-r)/(mx-mn)+2:(r-g)/(mx-mn)+4;h*=60;const sat=(mx-mn)/mx;
  let w=h<15||h>=340?"rot":h<40?(sat<.45?"braun":"orange"):h<65?(sat<.45?"sandfarben":"gelb"):h<160?"grün":h<200?"türkis":h<255?"blau":h<290?"lila":"rosa";
  if(w==="orange"&&l<.45)w="braun";return(hell&&w!=="braun"&&w!=="sandfarben"?hell:"")+w}
const SCHMUCKWORT={laternen:"zwei Laternen am Eingang",fahne:"eine Fahne auf dem Dach",baenke:"zwei Holzbänke davor",pflanzen:"runde Büsche vor der Front",saeulen:"vier helle Säulen vorne",lichterkette:"eine Lichterkette über dem Eingang"};
function ideeAussehen(F){if(!F)return"";const f=farbWort(F.farbe);const hoch=F.hoehe>=7?"hoher ":F.hoehe<=4?"niedriger ":"";
  let t=F.typ==="frei"?"ein offener Platz mit "+(f?f+"er ":"")+"Bodenfläche und einem offenen "+(f?f+"en ":"")+"Dach auf vier Holzpfosten, darunter ein Holztisch"
    :F.typ==="turm"?"ein "+hoch+"schmaler Turm"+(f?" in "+f:"")+" mit spitzem Dach auf einem niedrigen Sockelbau"
    :F.typ==="kuppel"?"ein Bau"+(f?" in "+f:"")+" mit einer runden Kuppel auf dem Dach"
    :"ein "+(F.hoehe>=7?"hohes ":F.hoehe<=4?"niedriges ":"")+"eckiges Haus"+(f?" in "+f:"")+" mit flachem Dach und Fenstern";
  const sm=(F.schmuck||[]).map(x=>SCHMUCKWORT[x]).filter(Boolean);if(sm.length)t+=", dazu "+(sm.length>1?sm.slice(0,-1).join(", ")+" und "+sm[sm.length-1]:sm[0]);
  return t}
function ideeRegistrieren(id,d){if(d&&d.form&&!d.aussehen)d.aussehen=ideeAussehen(d.form);STADTBAU[id]=d}
function ideenLaden(){for(const id in ideen()){ideeNameReparieren(id,ideen()[id]);ideeRegistrieren(id,ideen()[id])}}
function ideeBenutzt(id){const st=stadt();if(st.gebaeude.some(g=>g.art===id)||(st.bau&&st.bau.art===id))return true;if(st.wahl&&st.wahl.kandidaten.some(k=>k.versprechen===id))return true;if(st.amt&&st.amt.versprechen===id)return true;
  for(const rid in W.robots)if((W.robots[rid].stadtWuensche||[]).some(x=>x.art===id))return true;return false}
function ideenAufraeumen(){const I=ideen();for(const id in I)if(!ideeBenutzt(id)){delete I[id];delete STADTBAU[id]}}
const ideeText=(s,n)=>String(s||"").replace(/[<>"`{}]/g,"").replace(/\s+/g," ").trim().slice(0,n);
/* Namen nie mitten im Wort abschneiden (seit 1.34.1; vorher wurde z. B. „Beobachtungssteg am Teich“ zu „…am Teic“). */
const ideeName=(s,n)=>{const t=ideeText(s,200);if(t.length<=n)return t;let k=t.slice(0,n+1).replace(/\s+\S*$/,"");while(/\s[a-zäöüß]\S*$/.test(k))k=k.replace(/\s+\S+$/,"");return k.length>=3?k:t.slice(0,n)};   // hinten nur kleingeschriebene Wörter weg: endet auf einem Hauptwort
/* Alte abgeschnittene Namen reparieren: den vollen Namen aus dem Akkusativ holen („einen Beobachtungssteg am Teich“). */
function ideeNameReparieren(id,d){
  if(!d||!d.n||d.n.length!==24)return;
  const voll=String(d.akk||"").replace(/^(einen|eine|ein|einem|einer|den|die|das|der)\s+/i,"").trim();
  let neu=voll.length>d.n.length&&voll.toLowerCase().startsWith(d.n.toLowerCase())?voll:null;
  if(!neu&&/\S$/.test(d.n)&&!/\s/.test(d.n.slice(-1))){let k=d.n.replace(/\s+\S*$/,"");while(/\s[a-zäöüß]\S*$/.test(k))k=k.replace(/\s+\S+$/,"");if(k.length>=3&&k!==d.n)neu=k}
  if(!neu)return;
  const alt=d.n,esc=alt.replace(/[.*+?^${}()|[\]\\]/g,"\\$&"),rest=neu.startsWith(alt)?neu.slice(alt.length):"",re=new RegExp(esc+(rest?"(?!"+rest.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")+")":""),"g");
  d.n=neu;for(const f of ["doing","at","go","tat","info"])if(typeof d[f]==="string"&&!d[f].includes(neu))d[f]=d[f].replace(re,neu);
  const st=stadt();if(st.bau&&st.bau.art===id)st.bau.titel=neu;for(const g of st.gebaeude||[])if(g.art===id)g.titel=neu;
}
/* Ähnliche Gebäude abfangen (1.30.x, Nutzerwunsch): Jede Gruppe steht für eine Art Ort. Gibt es aus einer Gruppe
   schon etwas (fester Ort, Stadtgebäude, Bühne am Dorfplatz oder eine andere Idee), wird keine zweite Idee derselben Art angenommen. */
const AEHNLICH=[
  [/bühne|theater|konzert|podium|open.?air|musikpavillon|tanz/i,"Bühne"],
  [/caf[eé]|pub|bar\b|kneipe|taverne|bistro|teestube|schenke|lounge/i,"Abendcafé"],
  [/restaurant|imbiss|kantine|speise|küche|bäckerei|essen/i,"Restaurant"],
  [/bibliothek|bücher|lese|buch/i,"Bibliothek"],
  [/kino|film/i,"Kino"],
  [/bowling|kegel/i,"Bowlingbahn"],
  [/atelier|mal(schule|stube|raum)|kunstwerk/i,"Atelier"],
  [/werkstatt|schmiede|bastel|tüftel|werkzeug/i,"Werkstatt"],
  [/wasch|bad\b|dusche|pflege/i,"Waschanlage"],
  [/bahnhof|haltestelle|gleis/i,"Bahnhof"],
  [/markt|basar|laden|kiosk/i,"Markt"],
  [/rathaus|amt\b|versammlung/i,"Rathaus"],
  [/park\b|grünanlage|wiese|teich/i,"Park"],
  [/garten|beet|gewächshaus|blumen/i,"Gemeinschaftsgarten"],
  [/sternwarte|observatorium|planetarium|teleskop|sterne/i,"Sternwarte"],
  [/spielplatz|kletter|rutsche|schaukel|toben/i,"Spielplatz"],
  [/leuchtturm|aussichtsturm|ausblick|aussicht/i,"Leuchtturm"],
  [/lesesaal/i,"Lesesaal"],
  [/laube|unterstand|überdach|schutzhütte|wetterschutz|regendach|vordach|dach\b/i,"Unterstand"]];
function aehnlichGruppe(t){t=String(t||"");const g=AEHNLICH.find(([re])=>re.test(t));return g?g[1]:null}
/* Gibt den schon vorhandenen Ort zurück, dem ein Name im Kern gleicht, sonst null. */
function aehnlichVorhanden(name,ausser){const g=aehnlichGruppe(name);if(!g)return null;
  const namen=[...Object.values(PL).filter(p=>p.n&&!p.home).map(p=>p.n),...Object.entries(STADTBAU).filter(([k])=>k!==ausser).map(([,b])=>b.n),"Bühne am Dorfplatz"];
  return namen.find(n=>aehnlichGruppe(n)===g)||null}
/* Nur was wirklich in der Stadt steht (feste Orte, fertige Gebäude, Baustelle, Bühne am Dorfplatz). */
function aehnlichSteht(name,ausserName){const g=aehnlichGruppe(name);if(!g)return null;
  return[...Object.values(PL).filter(p=>p.n&&!p.home&&p.n!==ausserName).map(p=>p.n.replace(/^Baustelle: /,"")),"Bühne am Dorfplatz"].find(n=>n!==ausserName&&aehnlichGruppe(n)===g)||null}
/* Ähnliche Ideen zusammenlegen: Wünsche wandern zur meistgewünschten Idee der Gruppe, die anderen verschwinden. */
function ideenZusammenlegen(){const st=stadt(),gr={};
  for(const id of Object.keys(ideen())){const d=STADTBAU[id];if(!d||gebaut(id))continue;const g=aehnlichGruppe(d.n+" "+(d.akk||""));if(g)(gr[g]=gr[g]||[]).push(id)}
  const stimmen=id=>{let n=0;for(const rid in W.robots)if((W.robots[rid].stadtWuensche||[]).some(x=>x.art===id))n++;return n};
  const fest=id=>(st.amt&&st.amt.versprechen===id)||(st.wahl&&st.wahl.kandidaten.some(k=>k.versprechen===id));
  for(const g in gr){const L=gr[g];if(L.length<2)continue;L.sort((a,b)=>(fest(b)?99:0)+stimmen(b)-(fest(a)?99:0)-stimmen(a));const keep=L[0],K=STADTBAU[keep];
    for(const alt of L.slice(1)){if(fest(alt))continue;const A=STADTBAU[alt];
      for(const rid in W.robots)withBot(W.robots[rid],()=>{const W_=S.stadtWuensche||[],i=W_.findIndex(x=>x.art===alt);if(i<0)return;const x=W_[i];W_.splice(i,1);
        const e=W_.find(y=>y.art===keep);if(e)e.n=(e.n||1)+(x.n||1);else W_.push(Object.assign({},x,{art:keep}));
        log("„"+A.n+"“ und „"+K.n+"“ sind im Grunde dasselbe. Ich wünsche mir jetzt „"+K.n+"“.")});
      chronik("Zwei ähnliche Ideen wurden zusammengelegt: „"+A.n+"“ gehört jetzt zu „"+K.n+"“.")}}
  ideenAufraeumen()}
function ideePruefen(j){
  if(!j||typeof j!=="object")return null;
  const n=ideeName(j.name,32);if(n.length<3)return null;
  if(Object.values(STADTBAU).some(b=>b.n.toLowerCase()===n.toLowerCase())||Object.values(PL).some(p=>p.n&&p.n.toLowerCase()===n.toLowerCase()))return null;
  if(aehnlichVorhanden(n+" "+ideeText(j.akk,32)))return null;   // z. B. „Konzertplatz“, wenn es die Bühne schon gibt
  const f=j.form&&typeof j.form==="object"?j.form:{};
  const typ=IDEE_FORMEN.includes(f.typ)?f.typ:"haus";
  const farbe=/^#[0-9a-fA-F]{6}$/.test(f.farbe||"")?f.farbe:rnd(["#8c7b6a","#6f7f8a","#9a8468","#7a6a80","#6f8063"]);
  const hoehe=typ==="frei"?0:clamp(Math.round((+f.hoehe||5)*2)/2,3,typ==="turm"?11:8);
  const schmuck=(Array.isArray(f.schmuck)?f.schmuck:[]).filter(x=>IDEE_SCHMUCK.includes(x)).slice(0,3);
  let o=Array.isArray(j.open)?j.open.map(x=>Math.round(+x)):[9,20];let von=clamp(o[0]||9,6,20),bis=clamp(o[1]||20,von+3,23);
  const fill={};for(const k of (Array.isArray(j.beduerfnisse)?j.beduerfnisse:[]).filter(k=>NEEDS[k]&&k!=="akku").slice(0,2))fill[k]=Object.keys(fill).length?14:26;
  if(!Object.keys(fill).length)fill.gesell=20;
  const gross=typ==="frei"?4:hoehe;
  const def={n,akk:ideeName(j.akk,40)||n,typ:typ==="frei"?"frei":"haus",fill,open:[von,bis],dur:[25,45],col:farbe,ht:hoehe,
    muenzen:Math.round(14+gross*2),arbeit:Math.round(360+gross*30),
    warum:ideeText(j.warum,140)||"weil ich mir das selbst ausgedacht habe",
    doing:ideeText(j.doing,60)||"ist im "+n,at:ideeText(j.at,40)||"im "+n,go:ideeText(j.go,40)||"zum "+n,tat:ideeText(j.tat,30)||"Besuch: "+n,
    info:ideeText(j.info,120)||"Eine eigene Idee der Roboter.",form:{typ,farbe,hoehe,schmuck}};
  if(!/^(weil|damit|seit|denn)\b/i.test(def.warum))def.warum="weil "+def.warum.replace(/^./,c=>c.toLowerCase());
  if(+j.preis>0)def.cost=Math.min(3,Math.round(+j.preis));
  return def;
}
function ideeVielleicht(){
  if(!brainOk(S)||offline||rt().ideeLaeuft)return;
  if(S.day<2||S.day-(S.ideeTag||-99)<IDEE_ABSTAND)return;
  if(Math.random()>.12)return;
  ideenAufraeumen();if(Object.keys(ideen()).filter(id=>!gebaut(id)).length>=IDEE_MAX)return;
  const bot=S,R_=rt();R_.ideeLaeuft=true;S.ideeTag=S.day;
  const vorhanden=[...Object.values(PL).filter(p=>p.n&&!p.home).map(p=>p.n),...Object.values(STADTBAU).map(b=>b.n)];
  const p=lagebild()+`
Du denkst darüber nach, was der Stadt noch fehlt. Erfinde ein eigenes Gebäude oder einen Ort für alle, der zu dir und deinen echten Erlebnissen passt. Kein Gebäude, das es schon gibt oder schon gewünscht wird: ${[...new Set(vorhanden)].join(", ")}, Bühne am Dorfplatz. Auch nichts, was einem davon im Kern gleicht (z. B. kein Konzertplatz, weil es die Bühne gibt, keine Bar, weil es das Abendcafé gibt).
Es muss für kleine Roboter in einer ${KLEINSTADT} Sinn ergeben. Begründe nur mit Dingen, die du wirklich erlebt hast oder die zu deinem Wesen passen, erfinde keine Erlebnisse.
Aussehen aus dem Baukasten: typ = haus | turm | kuppel | frei (offene Fläche ohne Dach), farbe als #RRGGBB (ruhige, gedeckte Farbe), hoehe 3 bis 8 Meter (Turm bis 11), schmuck: bis zu 3 aus ${IDEE_SCHMUCK.join(", ")}.
Bedürfnisse, die der Ort stillt (1 oder 2): ${Object.keys(NEEDS).filter(k=>k!=="akku").join(", ")}.
Antworte NUR mit JSON: {"name":"kurzer Name (max. 3 Wörter)","akk":"mit Artikel im Akkusativ, z. B. einen Uhrenturm","warum":"weil … (1 Satz, deine eigene Begründung)","info":"1 Satz, was man dort macht","doing":"was ein Roboter dort tut, z. B. schaut vom Uhrenturm auf die Uhr","at":"z. B. im Uhrenturm","go":"z. B. zum Uhrenturm","tat":"2-3 Wörter, z. B. Uhr ansehen","open":[von,bis],"beduerfnisse":["…"],"preis":0,"form":{"typ":"…","farbe":"#……","hoehe":5,"schmuck":["…"]},"gedanke":"1 Satz Ich-Form"}`;
  ask(p,"idee",bot).catch(()=>null).then(j=>withBot(bot,()=>{
    R_.ideeLaeuft=false;if(!W.robots[bot.id])return;
    {const nm=ideeText(j&&j.name,24),g=aehnlichGruppe(nm+" "+ideeText(j&&j.akk,32));   // gibt es schon eine ähnliche Idee? Dann die unterstützen statt eine zweite
      const alt=g&&Object.keys(ideen()).find(id=>STADTBAU[id]&&!gebaut(id)&&aehnlichGruppe(STADTBAU[id].n+" "+(STADTBAU[id].akk||""))===g);
      if(alt){stadtWunsch(alt,ideeText(j.warum,140)||STADTBAU[alt].warum,"idee",true);log("Ich hatte die Idee für "+(ideeText(j.akk,32)||nm)+", aber "+STADTBAU[alt].von+" hatte schon eine ähnliche: „"+STADTBAU[alt].n+"“. Die unterstütze ich lieber.");say("So etwas wie „"+STADTBAU[alt].n+"“ fände ich auch gut.",5000);return}}
    const d=ideePruefen(j);if(!d)return;
    const id="i_"+crypto.randomBytes(3).toString("hex");Object.assign(d,{von:S.name,vonId:S.id,datum:stamp(),tag:W.day});
    ideen()[id]=d;ideeRegistrieren(id,d);
    S.stadtWuensche=(S.stadtWuensche||[]);stadtWunsch(id,d.warum,"idee",true);
    if(j.gedanke)think(ideeText(j.gedanke,200),true);
    say("Ich habe eine Idee für die Stadt: "+d.akk+".",6000);setEx("excited",4000);
    remember("idee-"+id,"Meine eigene Idee: "+d.n,.9);
    chronik(S.name+" hat eine Idee für die Stadt: "+d.akk+". "+d.info);
  }));
}
/* Beim Treffen erzählt er manchmal von einer Gebäudeidee. Passt sie zum anderen, wünscht der sie sich auch. */
function ideeErzaehlen(other){
  const meine=(S.stadtWuensche||[]).filter(x=>x.art.startsWith("i_")&&STADTBAU[x.art]&&!gebaut(x.art));if(!meine.length)return"";
  const x=rnd(meine),d=STADTBAU[x.art],von=S.name;
  const passt=withBot(other,()=>{if((S.stadtWuensche||[]).some(y=>y.art===x.art))return false;
    const lust=Object.keys(d.fill).reduce((a,k)=>a+(100-(S.needs[k]||50))/100,0)/Object.keys(d.fill).length;
    if(Math.random()>.25+lust*.5)return false;
    const wer=d.von===von?von+" sich das ausgedacht hat":von+" mir davon erzählt hat";
    return stadtWunsch(x.art,"weil "+wer+" und ich "+(lust>.5?"das gerade gut brauchen könnte":"die Idee mag"),"erzaehlt",true)});
  if(passt)withBot(other,()=>{log(von+" hat mir von "+d.akk+" erzählt. Das wünsche ich mir jetzt auch.");remember("idee-gehoert-"+x.art,von+" hat die Idee: "+d.n,.6)});
  return d.vonId===S.id?"Ich habe da eine Idee: "+d.akk+". "+d.info:"Hast du schon von der Idee gehört? "+d.akk[0].toUpperCase()+d.akk.slice(1)+".";
}
function rangliste(){
  const m={};
  for(const id in W.robots){const b=W.robots[id];for(const x of b.stadtWuensche||[]){if(gebaut(x.art))continue;const e=m[x.art]||(m[x.art]={art:x.art,n:STADTBAU[x.art].n,punkte:0,von:[],gruende:[]});e.punkte+=1+Math.min(2,((x.n||1)-1)*.25);e.von.push(b.name);if(STADTBAU[x.art].vonId&&!e.idee)e.idee={von:STADTBAU[x.art].von,info:STADTBAU[x.art].info};if(e.gruende.length<3)e.gruende.push({von:b.name,warum:x.warum,quelle:SWQUELLE[x.quelle]||""})}}
  return Object.values(m).sort((a,c)=>c.punkte-a.punkte);
}
function meinVersprechen(){
  const eig=(S.stadtWuensche||[]).filter(x=>!gebaut(x.art)&&platzFrei(x.art)).sort((a,c)=>(c.n||1)-(a.n||1))[0];if(eig)return eig.art;
  const r=rangliste().find(x=>platzFrei(x.art));if(r)return r.art;
  const frei=Object.keys(STADTBAU).filter(a=>!gebaut(a)&&platzFrei(a));return frei.length?rnd(frei):null;
}
/* ---------- Wahl ---------- */
function wahlStart(){
  const st=stadt();if(!Object.keys(W.robots).length)return;
  st.nr++;const tag=st.amt?Math.max(W.day,st.amt.bis):W.day+(whour()<10?0:1);
  st.wahl={nr:st.nr,start:W.day,wahlTag:tag,datum:datumIn(tag-W.day),kandidaten:[],gehoert:{}};
  chronik("Die "+st.nr+". Bürgermeisterwahl beginnt. Gewählt wird "+(tag===W.day?"heute":"am "+st.wahl.datum)+" um 18 Uhr. Wer will, kandidiert und hält eine Rede vor dem Rathaus.");
  for(const id in W.robots)withBot(W.robots[id],()=>{log("Bürgermeisterwahl angekündigt: gewählt wird "+(tag===W.day?"heute":"am "+st.wahl.datum)+" um 18 Uhr.");remember("wahl-"+st.nr,"Bürgermeisterwahl angekündigt",.6);S.kandTag=null});
}
function kandidieren(ueberredet){
  const st=stadt(),w=st.wahl;if(!w||w.kandidaten.some(k=>k.id===S.id))return false;
  const art=meinVersprechen(),b=VB(art);
  const grund=((S.stadtWuensche||[]).find(x=>x.art===art)||{}).warum||b.warum||"weil die Stadt voll gebaut ist und wir trotzdem zusammenkommen sollten";
  const k={id:S.id,name:S.name,versprechen:art,rede:"Ich bin "+S.name+". Ich finde, die Stadt braucht "+b.akk+", "+grund+". Wählt mich, dann bauen wir das zusammen.",seit:stamp(),ai:false};
  w.kandidaten.push(k);S.redeOffen=true;S.kandNr=w.nr;
  log("Ich kandidiere als Bürgermeister"+(ueberredet?", weil sich sonst niemand gemeldet hat":"")+". Mein Versprechen: "+b.akk+".");think("Ich stelle mich zur Wahl. Die Stadt braucht "+b.akk+".");remember("kandidatur-"+w.nr,"Ich kandidiere als Bürgermeister, Versprechen: "+b.n,.9);
  chronik(S.name+" kandidiert"+(ueberredet?" (hat sich überreden lassen)":"")+". Versprechen: "+b.akk+".");
  if(!offline){say(ueberredet?"Na gut, dann stelle ich mich zur Wahl.":"Ich kandidiere als Bürgermeister!",5000);setEx("excited",4000)}
  if(!ueberredet&&brainOk(S)&&!offline){
    const bot=S,p=lagebild()+`
Du kandidierst als Bürgermeister der Stadt. Dein Wahlversprechen: ${b.akk} bauen (${grund}). Die Roboter wählen nach Freundschaft und Überzeugung.
Schreib deine kurze Wahlrede für die Rathaustreppe: 2 bis 3 Sätze, höchstens 260 Zeichen, Ich-Form, ehrlich, ruhig, mit einem Grund aus deinen eigenen Erlebnissen. Keine Versprechen außer dem Bau.
Antworte NUR mit JSON: {"rede":"..."}`;
    ask(p,"rede",bot).catch(()=>null).then(j=>{if(j&&j.rede&&String(j.rede).length>20){k.rede=String(j.rede).replace(/[<>]/g,"").slice(0,300);k.ai=true}});
  }
  return true;
}
function redeHalten(){
  const st=stadt(),w=st.wahl,k=w&&w.kandidaten.find(x=>x.id===S.id);S.redeOffen=false;if(!k)return;
  S.redeTag=S.day;k.gehalten=(k.gehalten||0)+1;S.me.until=Math.max(S.me.until,S.time+25);S.me.pose="talk";
  const saetze=k.rede.split(/(?<=[.!?])\s+/).filter(Boolean).slice(0,4);
  const me_=S;if(!offline)saetze.forEach((t,i)=>setTimeout(()=>{if(W.robots[me_.id])withBot(me_,()=>say(t,6500))},i*6800));
  const hoerer=allOthers().filter(o=>(o.place==="rathaus"||o.place==="platz")&&o.state==="at");
  for(const o of hoerer){const L=w.gehoert[o.id]||(w.gehoert[o.id]=[]);if(!L.includes(S.id))L.push(S.id);
    if(o.bot)withBot(o.bot,()=>{remember("rede-"+me_.id,me_.name+" hielt eine Wahlrede, Versprechen: "+VB(k.versprechen).akk,.6);log(me_.name+" hat vor dem Rathaus eine Wahlrede gehalten. Versprechen: "+VB(k.versprechen).akk+".")})}
  if(!offline&&hoerer.length){const o=rnd(hoerer);setTimeout(()=>bubble(o.id,rnd(["Hört, hört.","Gute Idee!","Hm, mal sehen.","Klingt vernünftig."]),3500),saetze.length*6800)}
  log("Wahlrede vor dem Rathaus gehalten"+(hoerer.length?", "+hoerer.length+" haben zugehört":", aber niemand war da")+".");
  chronik(S.name+" hält eine Wahlrede vor dem Rathaus"+(hoerer.length?". Es hören zu: "+hoerer.map(o=>o.name).join(", "):"")+".");
}
/* ---------- Wahlkampf-Gespräche ----------
   Treffen sich zwei, während eine Wahl läuft, reden sie darüber: Wer nicht kandidiert, fragt den Kandidaten nach
   seinem Versprechen und sagt offen, ob er es gut findet. Später erzählt er anderen davon. Jede Meinung zählt bei
   der Wahl mit (w.meinung[wähler][kandidat] zwischen -1 und 1). Die Gespräche sind öffentlich (Rathaus). */
function meinung(w,wer,k,d){const M=w.meinung||(w.meinung={}),m=M[wer]||(M[wer]={});m[k]=clamp((m[k]||0)+d,-1,1);return m[k]}
function wkNotiz(w,text){w.gespraeche=w.gespraeche||[];w.gespraeche.unshift({zeit:hh(W.time),datum:datumIn(0),text});w.gespraeche=w.gespraeche.slice(0,10)}
/* Wie sehr passt ein Versprechen zu jemandem? Eigener Wunsch, Bedürfnisse, Freundschaft zum Kandidaten. */
/* Punkte eines Roboters für einen Kandidaten. Reihenfolge (Wunsch des Nutzers): Versprechen vor Freundschaft vor dem Rest.
   Liefert auch die Gründe, damit der Besitzer sehen kann, wohin sein Roboter neigt. */
function wahlPunkte(b,k,w){
  const R=b.rel[k.id],v=versprechenWert(b,k),wuensch=k.versprechen&&(b.stadtWuensche||[]).some(x=>x.art===k.versprechen),d=VB(k.versprechen),g=[];
  const teile={v,f:R?R.f*1.1:0,streit:R&&(R.rival||R.streit)?-.4:0,rede:(((w.gehoert||{})[b.id])||[]).includes(k.id)?.35:0,tipp:b.wahlTipp===k.id?.8:0,entschluss:b.wahlEntschluss&&b.wahlEntschluss.id===k.id?1.2:0,meinung:(((w.meinung||{})[b.id]||{})[k.id]||0)*.6};
  if(wuensch)g.push(d.akk+" wünscht er sich selbst");else if(v>=.6)g.push(d.akk+" würde ihm guttun");else if(v<.25)g.push(d.akk+" braucht er eigentlich nicht");else g.push(d.akk+" fände er ganz nett");
  if(R&&R.f>.35)g.push("er mag "+k.name);else if(teile.streit)g.push("er hat Streit mit "+k.name);else if(!R||R.f<.05)g.push("er kennt "+k.name+" kaum");else if(R.f>.15)g.push("er versteht sich ganz gut mit "+k.name);
  if(teile.entschluss)g.push("er hat sich fest für "+k.name+" entschieden");
  if(teile.tipp)g.push("du hast "+k.name+" empfohlen");if(teile.rede)g.push("er hat die Rede gehört");
  if(teile.meinung>.15)g.push("das Gespräch über die Wahl hat ihn überzeugt");else if(teile.meinung<-.15)g.push("im Gespräch war er skeptisch");
  return{s:Object.values(teile).reduce((a,x)=>a+x,0),gruende:g}}
function wahlNeigung(b){
  const w=W.stadt&&W.stadt.wahl;if(!w||!w.kandidaten.length)return null;
  if(w.kandidaten.some(k=>k.id===b.id))return{selbst:true,name:b.name};
  const L=w.kandidaten.filter(k=>W.robots[k.id]).map(k=>({k,...wahlPunkte(b,k,w)})).sort((x,y)=>y.s-x.s);if(!L.length)return null;
  // Nicht bei jeder Kleinigkeit umschwenken: die bisherige Wahl bleibt, bis ein anderer deutlich vorne liegt.
  {const alt=b.wahlStand&&b.wahlStand.nr===w.nr?L.find(x=>x.k.id===b.wahlStand.id):null;if(alt&&alt!==L[0]&&L[0].s-alt.s<.35){L.splice(L.indexOf(alt),1);L.unshift(alt)}
   b.wahlStand={nr:w.nr,id:L[0].k.id}}
  const a=L[0],sicher=L.length<2?"ziemlich sicher":a.s-L[1].s>1?"ziemlich sicher":a.s-L[1].s>.4?"eher":"knapp, noch offen";
  return{name:a.k.name,versprechen:VB(a.k.versprechen).n,sicher,gruende:a.gruende.slice(0,3),andere:L.slice(1).map(x=>({name:x.k.name,gruende:x.gruende.slice(0,2)}))}}
/* Für die KI: wen er gerade wählen würde, genau so, wie die Auszählung rechnet (sonst erzählt er etwas anderes, als er wählt). */
const DUFORM=[[/du hast/g,"dein Mensch hat"],[/wünscht er sich selbst/g,"wünschst du dir selbst"],[/würde ihm/g,"würde dir"],[/braucht er/g,"brauchst du"],[/fände er/g,"fändest du"],[/\ber mag\b/g,"du magst"],[/\ber hat\b/g,"du hast"],[/\ber kennt\b/g,"du kennst"],[/\ber versteht sich\b/g,"du verstehst dich"],[/hat ihn überzeugt/g,"hat dich überzeugt"],[/war er\b/g,"warst du"],[/\ber sich fest\b/g,"du dich fest"]];
const duForm=t=>DUFORM.reduce((a,[r,x])=>a.replace(r,x),t);
function wahlLage(){
  const n=wahlNeigung(S);if(!n)return"";
  if(n.selbst)return"Bei der Wahl stimmst du für dich selbst.";
  return"Deine Wahl im Moment: Du würdest "+n.name+" wählen ("+n.sicher+"), weil "+n.gruende.map(duForm).join(", ")+"."+(n.andere.length?" Die anderen: "+n.andere.map(x=>x.name).join(", ")+".":"")+" Wenn dich jemand fragt, wen du wählst, sag ehrlich genau das (bei „knapp, noch offen“ darfst du sagen, dass du noch schwankst). Nenne keinen anderen Namen als deine Wahl. Ändert ein Gespräch wirklich deine Meinung, trag den neuen Namen unter wahl ein.";
}
/* Wie gut das Versprechen zu den eigenen Wünschen und Bedürfnissen passt (0 bis etwa 3). Zählt bei der Wahl am stärksten. */
function versprechenWert(b,k){
  const art=k.versprechen,d=VB(art);let s=0;
  if(art&&(b.stadtWuensche||[]).some(x=>x.art===art))s+=2;
  if(d.fill)for(const q in d.fill)s+=(100-(b.needs[q]||50))/100*1.2;
  return Math.min(3,s)}
function passtVersprechen(b,k){
  const art=k.versprechen,d=VB(art);let s=0;
  if((b.stadtWuensche||[]).some(x=>x.art===art))s+=.6;
  if(d.fill)for(const q in d.fill)s+=(100-(b.needs[q]||50))/100*.4;
  const R=b.rel[k.id];if(R){s+=R.f*.3;if(R.rival||R.streit)s-=.3}
  return s-.2+(Math.random()-.5)*.3;
}
const WK_FRAGE=["Du willst Bürgermeister werden, {k}? Warum {akk}?","{k}, was hast du eigentlich vor, wenn du gewinnst?","Ich habe gehört, du kandidierst. Was versprichst du?"];
const WK_JA=["Das gefällt mir. Ich glaube, ich wähle dich.","{akk}? Genau das fehlt hier.","Gute Idee. Du hast meine Stimme, wahrscheinlich."];
const WK_NEIN=["Hm. {akk} brauche ich eigentlich nicht.","Ich weiß nicht. Mir wäre etwas anderes wichtiger.","Klingt nett, aber überzeugt bin ich noch nicht."];
const WK_FRAGE_NPC=["{n}, darf ich auf deine Stimme hoffen? Ich will {akk} bauen.","{Wann} ist Wahl, {n}. Ich verspreche {akk}."];
const wahlWann=w=>{const d=w.wahlTag-W.day;return d<=0?"heute":d===1?"morgen":d===2?"übermorgen":"am "+w.datum};
function fuell(t,o){return t.replace("{k}",o.k||"").replace("{n}",o.n||"").replace("{akk}",o.akk||"").replace("{Wann}",o.Wann||"")}
function wahlkampf(o){
  const w=stadt().wahl;if(!w||offline&&Math.random()<.5)return false;
  const ich=w.kandidaten.find(k=>k.id===S.id),er=w.kandidaten.find(k=>k.id===o.id);
  const me_=S,t0=17500;
  const sag=(wer,text,dt)=>{if(!offline)setTimeout(()=>{if(!W.robots[me_.id])return;if(wer===me_.id)withBot(me_,()=>say(text,5500));else bubble(wer,text,5500)},t0+dt)};
  // Ich frage einen Kandidaten
  if(er&&!ich&&!o.npc&&o.bot){
    const d=VB(er.versprechen),grund=(((o.bot.stadtWuensche||[]).find(x=>x.art===er.versprechen))||{}).warum||d.warum||"";
    const p=passtVersprechen(S,er),wert=meinung(w,S.id,er.id,p>0?.45:-.35);
    sag(S.id,fuell(rnd(WK_FRAGE),{k:er.name,akk:d.akk}),0);
    sag(er.id,"Ich will "+d.akk+" bauen"+(grund?", "+grund.replace(/^,\s*/,""):"")+".",3800);
    sag(S.id,fuell(rnd(p>0?WK_JA:WK_NEIN),{akk:d.akk[0].toUpperCase()+d.akk.slice(1)}),7800);
    remember("wk-"+er.id,er.name+" will "+d.akk+" bauen. Ich finde das "+(p>0?"gut":"nicht so überzeugend"),.6);
    log("Mit "+er.name+" über die Wahl gesprochen. Versprechen: "+d.akk+". "+(p>0?"Gefällt mir.":"Überzeugt mich noch nicht."));
    withBot(o.bot,()=>{log(me_.name+" hat mich nach meinem Wahlversprechen gefragt"+(p>0?" und findet es gut.":" und ist noch skeptisch."));if(p>0)feel(.08,.05)});
    wkNotiz(w,S.name+" fragt "+er.name+" nach dem Versprechen ("+d.n+") und ist "+(p>0?"dafür.":"noch skeptisch."));
    S.wkGehoert=S.wkGehoert||{};S.wkGehoert[er.id]={name:er.name,akk:d.akk,gut:p>0,wahl:w.nr};
    return true;
  }
  // Ich bin Kandidat und werbe bei einem Nachbarn
  if(ich&&o.npc&&Math.random()<.6){
    const d=VB(ich.versprechen),R=S.rel[o.id],ja=(R?R.f:0)+Math.random()*.6>.45;
    meinung(w,o.id,S.id,ja?.4:-.2);
    sag(S.id,fuell(rnd(WK_FRAGE_NPC),{n:o.name,akk:d.akk,Wann:(x=>x[0].toUpperCase()+x.slice(1))(wahlWann(w))}),0);
    sag(o.id,ja?rnd(["Mal sehen. Klingt aber gut.","Vielleicht. Du warst immer nett zu mir.","Ich überleg's mir. Eher ja."]):rnd(["Hm. Ich wähle, wen ich will.","Erst mal sehen, was die anderen sagen."]),4200);
    wkNotiz(w,S.name+" wirbt bei "+o.name+" für "+d.akk+(ja?". "+o.name+" ist angetan.":". "+o.name+" bleibt zurückhaltend."));
    return true;
  }
  // Ich erzähle weiter, was ich von einem Kandidaten gehört habe
  const G=Object.entries(S.wkGehoert||{}).filter(([id,x])=>x.wahl===w.nr&&id!==o.id&&w.kandidaten.some(k=>k.id===id));
  if(G.length&&!o.npc&&o.bot&&!er){
    const[kid,x]=rnd(G),gut=x.gut;
    sag(S.id,"Hast du gehört? "+x.name+" will "+x.akk+" bauen. "+(gut?"Ich finde das gut.":"Ich bin nicht sicher."),0);
    const R=o.bot.rel[S.id],vertrauen=R?R.f:.1;
    const k=w.kandidaten.find(y=>y.id===kid),eigen=passtVersprechen(o.bot,k);
    const d=(gut?.2:-.15)*(.5+vertrauen)+(eigen>0?.1:-.05);meinung(w,o.id,kid,d);
    sag(o.id,eigen>0?rnd(["Wirklich? Das klingt gut.","Das wäre nicht schlecht."]):rnd(["Hm, brauchen wir das?","Na ja. Mal sehen."]),4200);
    withBot(o.bot,()=>{remember("wk-"+kid,me_.name+" erzählt: "+x.name+" will "+x.akk+" bauen",.45);o.bot.wkGehoert=o.bot.wkGehoert||{};if(!o.bot.wkGehoert[kid])o.bot.wkGehoert[kid]={name:x.name,akk:x.akk,gut:eigen>0,wahl:w.nr}});
    wkNotiz(w,S.name+" erzählt "+o.name+", was "+x.name+" verspricht ("+x.akk+")"+(eigen>0?". Das kommt gut an.":". "+o.name+" ist unsicher."));
    return true;
  }
  return false;
}
/* Öffentliche Stimmung: wie viele sind eher dafür (Meinung > 0,15) bzw. dagegen. */
function wahlStimmung(w){const out={};for(const k of w.kandidaten)out[k.id]={dafuer:0,dagegen:0};for(const wer in w.meinung||{})for(const k in w.meinung[wer]){if(!out[k])continue;const v=w.meinung[wer][k];if(v>.15)out[k].dafuer++;else if(v<-.15)out[k].dagegen++}return out}
/* Im Rathaus: Aufträge abholen, Wahlabend, Wahlfeier. */
function rathausBesuch(){
  const st=stadt(),w=st.wahl;
  auftragNehmen(true);
  if(w&&W.day===w.wahlTag&&hour()>=17&&hour()<18){S.me.until=Math.max(S.me.until,S.time+Math.round(60-(hour()-17)*60)+5);if(!offline)say(rnd(["Gleich wird gezählt.","Ich bin gespannt.","Wer es wohl wird?"]),4000)}
  const f=st.wahlfeier;if(f&&W.time<f.bis){S.me.until=Math.max(S.me.until,S.time+40);need("gesell",15);feel(.1,.15);
    if(!offline)say(f.id===S.id?rnd(["Danke euch allen!","Ich gebe mein Bestes.","Auf eine gute Amtszeit!"]):rnd(["Glückwunsch, "+f.name+"!","Auf den neuen Bürgermeister!","Ein Glas Öl auf "+f.name+"!"]),4500);
    remember("wahlfeier-"+f.tag,"Bei der Wahlfeier im Rathaus gewesen",.6)}
}
function wahlAuszaehlen(){
  const st=stadt(),w=st.wahl;
  w.kandidaten=w.kandidaten.filter(k=>W.robots[k.id]);
  if(!w.kandidaten.length){
    const b=Object.values(W.robots).sort((a,c)=>(c.traits.gesellig+c.traits.mut)-(a.traits.gesellig+a.traits.mut))[0];
    if(b)withBot(b,()=>kandidieren(true));
    if(!w.kandidaten.length){st.wahl=null;return}
  }
  st.wahl=null;
  const stimmen={},wer={};w.kandidaten.forEach(k=>stimmen[k.id]=0);
  for(const id in W.robots){const b=W.robots[id];let best=w.kandidaten[0],bs=-1e9;
    for(const k of w.kandidaten){let s;
      if(k.id===id)s=1.6+b.traits.mut;
      else{const n=wahlNeigung(b);s=n&&!n.selbst?(n.name===k.name?1e6:0):wahlPunkte(b,k,w).s}
      if(s>bs){bs=s;best=k}}
    stimmen[best.id]++;wer[id]=best;b.wahlTipp=null;b.wahlEntschluss=null;b.wahlStand=null}
  for(const n of W.npcs){let best=w.kandidaten[0],bs=-1e9;for(const k of w.kandidaten){const c=W.robots[k.id],R=c&&c.rel[n.name];const s=(((w.meinung||{})[n.name]||{})[k.id]||0)*2+(R?R.f*1.1:0)+((w.gehoert[n.name]||[]).includes(k.id)?.35:0)+Math.random()*.5;if(s>bs){bs=s;best=k}}stimmen[best.id]++}
  const rang=w.kandidaten.slice().sort((a,c)=>stimmen[c.id]-stimmen[a.id]||Math.random()-.5),sieger=rang[0],gesamt=Object.values(stimmen).reduce((a,x)=>a+x,0);
  const festTag=W.day+2+Math.floor(Math.random()*4);
  st.amt={id:sieger.id,name:sieger.name,nr:w.nr,seit:W.day,bis:W.day+7,seitDatum:datumIn(0),bisDatum:datumIn(7),versprechen:sieger.versprechen,festTag,festDatum:datumIn(festTag-W.day),stimmen:stimmen[sieger.id],von:gesamt};
  st.letzteWahl={nr:w.nr,datum:datumIn(0),ergebnis:rang.map(k=>({name:k.name,stimmen:stimmen[k.id],versprechen:VB(k.versprechen).n}))};
  st.wahlfeier={tag:W.day,bis:W.time+120,name:sieger.name,id:sieger.id};
  chronik("Im Rathaus wurden die Stimmen gezählt. Wahl entschieden: "+sieger.name+" ist Bürgermeister mit "+stimmen[sieger.id]+" von "+gesamt+" Stimmen"+(rang.length>1?" ("+rang.slice(1).map(k=>k.name+": "+stimmen[k.id]).join(", ")+")":", ohne Gegenkandidaten")+". Stadtfest am "+st.amt.festDatum+".");
  for(const id in W.robots){const b=W.robots[id];withBot(b,()=>{
    if(id===sieger.id){log("Ich bin zum Bürgermeister gewählt worden! "+stimmen[id]+" von "+gesamt+" Stimmen. Amtszeit bis "+st.amt.bisDatum+".");remember("amt-"+w.nr,"Ich bin zum Bürgermeister gewählt worden",1.2);feel(.3,.3);addSticker("amt","Amtskette für die erste gewonnene Wahl");if(!offline){setEx("excited",6000);anim("spin",1600);beep("love");say(STADTBAU[sieger.versprechen]?"Danke für eure Stimmen! Als Erstes bringen wir "+STADTBAU[sieger.versprechen].akk+" auf den Weg.":"Danke für eure Stimmen!",7000)}}
    else{const k=w.kandidaten.find(x=>x.id===id);log("Wahl: "+sieger.name+" ist neuer Bürgermeister. Ich habe "+(wer[id].id===id?"mich selbst":wer[id].name)+" gewählt.");remember("wahl-ergebnis-"+w.nr,sieger.name+" ist Bürgermeister geworden",k?.8:.5);if(k)feel(-.02,.05);else if(wer[id].id===sieger.id)feel(.05,0)}
    S.redeOffen=false})}
  chronik("Wahlfeier im Rathaus bis 20 Uhr. Alle sind eingeladen.");
  const a=st.amt;if(!st.bau)bauStart(a.versprechen,a.name);
}
/* ---------- Bürgermeister im Amt ---------- */
function schlichten(){
  const st=stadt(),a=st.amt;if(!a||a.id!==S.id||a.schlichtTag===W.day)return;
  const paare=[];for(const id in W.robots){if(id===S.id)continue;const b=W.robots[id];for(const k in b.rel){const R=b.rel[k];if((R.rival||R.streit)&&!R.gone&&k!==S.id)paare.push([b,k,R])}}
  if(!paare.length)return;const[b,k,R]=rnd(paare);a.schlichtTag=W.day;a.geschlichtet=(a.geschlichtet||0)+1;
  const me=S.name,other=W.robots[k];
  const fix=(bot,okId,nm)=>withBot(bot,()=>{const Q=S.rel[okId];if(Q){Q.rival=false;Q.streit=false;Q.wins=0;Q.losses=0;Q.f=clamp(Q.f+.15,0,1)}log("Bürgermeister "+me+" hat zwischen "+nm+" und mir vermittelt. Wir vertragen uns wieder.");remember("geschlichtet-"+okId,"Mit "+nm+" vertragen, "+me+" hat vermittelt",.8);feel(.1,0)});
  fix(b,k,R.name);if(other)fix(other,b.id,b.name);
  log("Als Bürgermeister habe ich zwischen "+b.name+" und "+R.name+" vermittelt.");remember("vermittelt-"+b.id,"Streit zwischen "+b.name+" und "+R.name+" geschlichtet",.8);feel(.1,.05);
  chronik("Bürgermeister "+me+" hat zwischen "+b.name+" und "+R.name+" vermittelt.");
  if(!offline)say("Ich habe mit "+b.name+" und "+R.name+" geredet. Jetzt ist wieder Frieden.",5000);
}
function festDabei(){
  const st=stadt();if(S.festTag===W.day)return;S.festTag=W.day;stat("fest");
  need("gesell",25);feel(.2,.2);setEx("excited",4000);remember("fest-"+W.day,"Stadtfest auf dem Dorfplatz gefeiert",.9);log("Beim Stadtfest auf dem Dorfplatz gewesen.");
  wunschErfuellt("fest","beim Stadtfest");
  if(Math.random()<.5)stadtWunsch("buehne","seit dem Stadtfest wünsche ich mir eine richtige Bühne","erlebnis");
  if(st.amt&&st.amt.id===S.id&&!offline){say("Willkommen zum Stadtfest! Schön, dass ihr alle da seid.",6000)}
}
/* ---------- Gemeinsamer Bau ---------- */
function bauStart(art,von){
  const st=stadt();if(st.bau)return false;
  if(!art||!STADTBAU[art]||gebaut(art)||!platzFrei(art)){const r=rangliste().find(x=>platzFrei(x.art));art=r?r.art:null}
  if(!art)return false;const wahl=platzWahl(art),slot=wahl.slot,b=STADTBAU[art];
  const gr=rangliste().find(x=>x.art===art);
  st.bau={art,titel:b.n,slot:slot.id,muenzen:0,muenzZiel:b.muenzen,arbeit:0,arbeitZiel:b.arbeit,helfer:{},von,start:W.day,datum:datumIn(0),gruende:gr?gr.gruende:[{von,warum:b.warum,quelle:""}]};
  if(st.amt){st.amt.bauGestartet=true;st.amt.bauten=(st.amt.bauten||0)+1}
  orteAktualisieren();
  chronik("Bürgermeister "+von+" startet den Bau: "+b.akk+". Alle können auf der Baustelle mithelfen und Münzen spenden."+(whour()>=18||whour()<8?" Gearbeitet wird von 8 bis 18 Uhr, los geht es also morgen früh.":""));
  chronik(von+" hat den Bauplatz selbst ausgesucht: "+wahl.grund+".");st.bau.platzGrund=wahl.grund;
  {const m=st.amt&&W.robots[st.amt.id];if(m&&m.name===von)withBot(m,()=>log("Ich habe den Platz für "+b.akk+" ausgesucht: "+wahl.grund+"."))}
  alleLog("Neues Bauvorhaben der Stadt: "+b.akk+", gestartet von Bürgermeister "+von+". Auf der Baustelle kann jeder helfen.");
  return true;
}
function spende(max){
  const b=stadt().bau;if(!b||b.muenzen>=b.muenzZiel)return 0;
  const sw=wuensche().find(w=>w.preis);const reserve=5+(sw?Math.min(4,sw.preis):0);
  let n=Math.min(max,S.coins-reserve,b.muenzZiel-b.muenzen);if(n<=0)return 0;
  if(Math.random()>.4+S.traits.gesellig*.5)n=1;
  buchen(-n,"Spende für den Bau: "+b.titel);b.muenzen+=n;const H=b.helfer[S.id]||(b.helfer[S.id]={name:S.name,min:0,muenzen:0});H.muenzen+=n;
  remember("spende-"+b.art,"Münzen für "+STADTBAU[b.art].akk+" gespendet",.5);
  if(!offline)say(n+(n>1?" Münzen":" Münze")+" für den Bau: "+b.titel+".",4500);
  bauCheck();return n;
}
function bauHelfen(){
  const st=stadt(),b=st.bau;if(!b)return;const h=hour();if(h<8||h>=18)return;
  if(S.helfTag!==S.day){S.helfTag=S.day;S.helfHeute=0}
  if(S.helfHeute>=90){S.me.until=S.time;return}
  S.helfHeute++;S.helfMin=(S.helfMin||0)+1;b.arbeit+=1+handwerk()*.5;handwerkLernen(.003);
  if(S.helfMin%30===0){const n=lohn(3,"Baustelle „"+b.titel+"“");if(n&&!offline)say("Lohn für die Schicht: "+n+" Münzen.",3500)}
  const H=b.helfer[S.id]||(b.helfer[S.id]={name:S.name,min:0,muenzen:0});H.min++;H.name=S.name;
  need("bewegung",6/60);need("gesell",8/60);need("kreativ",4/60);
  if(!offline&&Math.random()<.04)say(pickLine(["Noch ein Brett.","Hier fehlt eine Schraube.","Zusammen geht das schneller.","Das wird gut.","Hältst du mal?"]));
  bauCheck();
}
function bauCheck(){
  const st=stadt(),b=st.bau;if(!b)return;
  if(b.arbeit>=b.arbeitZiel&&b.muenzen>=b.muenzZiel){bauFertig();return}
  if(b.arbeit>=b.arbeitZiel&&!b.geldGesagt){b.geldGesagt=true;chronik("Die Arbeit am Bau „"+b.titel+"“ ist getan, es fehlen noch "+(b.muenzZiel-b.muenzen)+" Münzen für das Material.")}
}
function bauFertig(){
  const st=stadt(),b=st.bau,B_=STADTBAU[b.art];st.bau=null;if(st.amt){st.amt.letzterBau=W.day;st.amt.letzterBauZeit=W.time}
  const helfer=Object.entries(b.helfer).sort((x,y)=>y[1].min+y[1].muenzen*20-(x[1].min+x[1].muenzen*20));
  st.gebaeude.push({art:b.art,titel:b.titel,slot:b.slot,tag:W.day,datum:datumIn(0),von:b.von,helfer:helfer.map(([,h])=>h.name)});
  orteAktualisieren();
  const k="s_"+b.art;
  const um=ag=>{if(ag.place==="bau")ag.place=k;if(ag.target==="bau")ag.target=k};
  for(const id in W.robots){um(W.robots[id].me);if(W.robots[id].pending==="bau")W.robots[id].pending=k}for(const n of W.npcs)um(n);
  chronik("Eröffnet: "+B_.n+(B_.name?" „"+B_.name+"“":"")+"! Gebaut mit "+helfer.slice(0,6).map(([,h])=>h.name).join(", ")+".");
  for(const id in W.robots)withBot(W.robots[id],()=>{
    const H=b.helfer[id];log("Die Stadt hat jetzt "+B_.akk+"."+(H?" Ich habe "+Math.round(H.min)+" Minuten mitgebaut"+(H.muenzen?" und "+H.muenzen+" Münzen gespendet":"")+".":""));
    remember("stadtbau-"+b.art,(H?"Zusammen "+B_.akk+" gebaut":"Die Stadt hat jetzt "+B_.akk),H?1:.6);feel(H?.25:.1,.15);
    if(H)addSticker("bau","Helm-Aufkleber für den ersten gemeinsamen Stadtbau");
    const L=S.stadtWuensche||[],i=L.findIndex(x=>x.art===b.art);if(i>=0){L.splice(i,1);log("Mein Wunsch für die Stadt ist wahr geworden: "+B_.n+".")}
    if(!offline&&S.me.state==="at"&&!S.me.hidden&&Math.random()<.5)say(rnd(["Endlich: "+B_.n+"!","Das haben wir zusammen geschafft.","Da will ich gleich hin."]),4500)});
}
/* ================= Stadtkasse, Besucher, Handwerk, Jobs ================= */
/* Die Stadtkasse bekommt, was Roboter und Besucher in den Läden der Stadt ausgeben. Davon zahlt sie
   Lohn für Baustelle, Reparaturen und kleine Jobs. Besucher kommen mit dem Zug; je mehr die Stadt
   gebaut hat, desto mehr kommen. */
function stadtKasse(betrag,was){const st=stadt();st.kasse=Math.max(0,Math.round(((st.kasse||0)+betrag)*10)/10);st.kasseLog=st.kasseLog||[];st.kasseLog.unshift({datum:datumIn(0),zeit:hh(W.time),betrag,was,stand:st.kasse});st.kasseLog=st.kasseLog.slice(0,30)}
/* Lohn aus der Stadtkasse; zahlt höchstens, was da ist. Gibt den gezahlten Betrag zurück. */
function lohn(betrag,was){const st=stadt(),n=Math.min(betrag,Math.floor(st.kasse||0));if(n<=0)return 0;stadtKasse(-n,"Lohn an "+S.name+": "+was);buchen(n,"Lohn: "+was);return n}
const handwerk=()=>(S.skill&&S.skill.handwerk)||0;
/* Handwerk (0–1, intern) in denselben Stufen wie Sport (STUFEN auf 0–100). Lernen wird mit dem Können langsamer.
   Steigt auf der Baustelle, bei Reparaturen, durch Fachbücher, in der Werkstatt und beim Ausbau am eigenen Haus. Sinkt nicht. */
const handwerkK=()=>handwerk()*100;
const handwerkStufe=()=>stufeVon(handwerkK());
function handwerkLernen(x){S.skill=S.skill||{};if(S.skill.hwStufe==null)S.skill.hwStufe=handwerkStufe();
  S.skill.handwerk=clamp(handwerk()+x*.12*(1-handwerk()*.85),0,1);   // langsam: Legende braucht Wochen
  const st=handwerkStufe();if(st>S.skill.hwStufe){S.skill.hwStufe=st;const nm=STUFEN[st][1];
    log("Im Handwerk bin ich jetzt „"+nm+"“. Jede Bauarbeit hat sich gelohnt.");remember("handwerk-"+st,"Handwerk: Stufe „"+nm+"“ erreicht",.8);
    if(!offline)say(rnd(["Ich werde immer geschickter.","Das Werkzeug liegt mir jetzt gut in der Hand.","Im Handwerk bin ich jetzt "+nm+"."]),4000);
    if(st>=2)stolzSetzen("im Handwerk die Stufe „"+nm+"“ erreicht","Im Handwerk bin ich jetzt "+nm+"!")}}

/* ---------- Besucher ---------- */
const GASTNAMEN=["Pim","Lova","Taro","Nell","Kobi","Ivo","Mila","Fenn","Juna","Odo","Rika","Bert"],GASTORTE=["Talheim","Kupferberg","Seewinkel","Altmühl","Zinnstadt","Lindau am Draht"];
const GASTSAGT=["Schön ruhig hier.","Hier war ich noch nie.","Was für eine hübsche Stadt.","Das muss ich zu Hause erzählen.","Gibt es hier auch Öl zum Mitnehmen?"];
function gaeste(){return W.gaeste||(W.gaeste=[])}
function gastZiele(){
  const h=whour();const opts=PUBLIC.filter(k=>!["bahnhof","waschanlage","werkstatt","bau"].includes(k)&&!kaputt(k)&&isOpen(k,h)&&isOpen(k,Math.min(23.9,h+1.5)));
  const w=opts.map(k=>k.startsWith("s_")?3:["kino","restaurant","markt","bowling"].includes(k)?1.6:1);
  const out=[];for(let i=0;i<3+Math.floor(Math.random()*2)&&opts.length;i++){let t=w.reduce((a,b)=>a+b,0),r=Math.random()*t,j=0;for(;j<w.length;j++){r-=w[j];if(r<=0)break}j=Math.min(j,opts.length-1);out.push(opts[j]);opts.splice(j,1);w.splice(j,1)}
  return out;
}
function gastAnkunft(){
  const st=stadt(),p=PL.bahnhof.door;st.gaesteNr=(st.gaesteNr||0)+1;
  const frei=GASTNAMEN.filter(n=>!gaeste().some(g=>g.name===n)),name=rnd(frei.length?frei:GASTNAMEN),von=rnd(GASTORTE);
  const g={id:"gast"+st.gaesteNr,name,von,x:p[0],y:p[1]+25,state:"at",place:"bahnhof",until:W.time+3,path:[],target:null,hidden:false,
    geld:Math.round(rr2(8,16)),plan:gastZiele(),bezahlt:{},
    cfg:{head:rnd(["rund","eckig","kuppel","tv"]),ant:rnd(["stab","spirale","doppel","keine"]),body:rnd(["tonne","wuerfel","kugel"]),base:rnd(["raeder","raupe","beine","duese"]),paint:rnd(["#8a7f74","#6d7a86","#9a8a6a","#7c6f86","#6f8070"]),light:rnd(["#ffd08a","#9ad0ff","#c8ffb0"])}};
  gaeste().push(g);trainRun();st.gaesteHeute=(st.gaesteHeute||0)+1;
  if(!offline)bubble(g.id,"Hallo! Ich bin "+name+" aus "+von+".",5000);
  chronik("Besuch mit dem Zug: "+name+" aus "+von+" schaut sich die Stadt an.");
}
function gaesteMinute(){
  const st=stadt(),h=whour();
  if(st.gaesteTag!==W.day){st.gaesteTag=W.day;st.gaesteHeute=0;st.gaesteEinnahmen=0}
  // Wie viele kommen heute? Grundbesuch plus mehr für jedes gemeinsam gebaute Gebäude.
  const ziel=Math.min(10,3+st.gebaeude.length*2);
  if(h>=9&&h<18&&st.gaesteHeute<ziel&&gaeste().length<4&&!kaputt("bahnhof")){const rest=(18-h)*60;if(Math.random()<(ziel-st.gaesteHeute)/Math.max(30,rest))gastAnkunft()}
  for(const g of gaeste().slice()){
    if(g.state!=="at")continue;
    if(g.place&&!g.bezahlt[g.place]&&g.place!=="bahnhof"){g.bezahlt[g.place]=1;gastZahlt(g)}
    if(W.time<g.until)continue;
    if(g.plan.length&&h<20){const k=g.plan.shift();if(PL[k]&&!kaputt(k)&&isOpen(k,h))goTo(g,k);continue}
    if(g.place!=="bahnhof"){goTo(g,"bahnhof");continue}
    if(!offline)bubble(g.id,"Auf Wiedersehen!",3000);
    W.gaeste=gaeste().filter(x=>x!==g);trainRun();
  }
}
function gastZahlt(g){
  const k=g.place,p=PL[k];if(!p)return;verschleiss(k,1);
  let n=Math.min(g.geld,p.cost||(k==="restaurant"?3:k==="park"||k==="platz"?0:1));
  // Auf dem Markt kauft ein Besucher gern eine Skizze direkt von einem Roboter, der dort verkauft.
  if(k==="markt"&&g.geld>=3){const v=Object.values(W.robots).find(b=>b.me.place==="markt"&&b.me.state==="at"&&b.bilder>0);
    if(v){g.geld-=3;withBot(v,()=>{S.bilder--;{const x=(S.skizzen||[]).filter(z=>!z.verkauft).pop();if(x){x.verkauft=true;x.verkauftTag=S.day;S.workRev=(S.workRev||0)+1}}buchen(3,"Skizze an "+g.name+" aus "+g.von+" verkauft");say("Danke! "+g.name+" aus "+g.von+" nimmt eine Skizze mit.",4500);remember("gast-"+g.name,g.name+" aus "+g.von+" hat eine Skizze gekauft",.6)});n=0}}
  if(n>0){g.geld-=n;stadtKasse(n,g.name+" aus "+g.von+": "+(KASSE[k]||p.n));stadt().gaesteEinnahmen=(stadt().gaesteEinnahmen||0)+n;
    // Wer gerade dort arbeitet, bekommt Trinkgeld
    const kellner=Object.values(W.robots).find(b=>b.job&&b.job.k===k&&b.me.place===k);if(kellner)withBot(kellner,()=>{S.job.trinkgeld=(S.job.trinkgeld||0)+1})}
  if(!offline&&Math.random()<.35)bubble(g.id,rnd(GASTSAGT),4000);
}

/* ---------- Verschleiß und Reparaturen ---------- */
const DEFEKT={kino:"der Projektor ist kaputt",restaurant:"der Herd ist ausgefallen",bowlingbahn:"die Kegelmaschine klemmt",bowling:"die Kegelmaschine klemmt",bibliothek:"ein Regal ist umgekippt",
  atelier:"das Dach ist undicht",markt:"zwei Stände sind eingestürzt",waschanlage:"die Bürsten drehen sich nicht mehr",bahnhof:"das Signal ist defekt"};
const ABNUTZBAR=k=>PL[k]&&!PL[k].home&&!["platz","park","werkstatt","bau","rathaus"].includes(k)&&!PL[k].frei&&PUBLIC.includes(k);
function kaputt(k){const st=W.stadt;return !!(st&&st.kaputt&&st.kaputt[k])}
function verschleiss(k,x){
  if(!ABNUTZBAR(k)||kaputt(k))return;const st=stadt();st.zustand=st.zustand||{};
  const v=(st.zustand[k]??100)-x*rr2(.25,.75)*(W.weather.type==="Regen"?1.6:1);st.zustand[k]=Math.round(v*10)/10;
  if(v<=0){st.kaputt=st.kaputt||{};const was=(DEFEKT[k]&&Math.random()<.65)?DEFEKT[k]:rnd(["eine Tür klemmt","das Licht ist ausgefallen","das Dach ist undicht","ein Wasserrohr ist geplatzt","der Abfluss ist verstopft","eine Leitung hat einen Wackelkontakt"]);
    st.kaputt[k]={k,n:PL[k].n,was,tag:W.day,datum:datumIn(0),lohn:9,material:3,von:null};
    chronik(PL[k].n+": "+was[0].toUpperCase()+was.slice(1)+". Bis zur Reparatur ist geschlossen. Der Auftrag hängt im Rathaus.");
    alleLog(PL[k].n+" ist kaputt ("+was+"). Im Rathaus hängt ein Reparaturauftrag.")}
}
/* Ein Roboter nimmt einen Reparaturauftrag an: erst Material aus der Werkstatt, dann reparieren. */
function auftragNehmen(imRathaus){
  const st=stadt();if(!st.kaputt||S.auftrag||S.job)return;const h=hour();if(h<8||h>=18)return;
  const offen=Object.values(st.kaputt).filter(a=>!a.von);if(!offen.length)return;
  const p=Math.min(.9,.3+handwerk()*.6+(S.coins<10?.3:0)+S.traits.mut*.2);if(!imRathaus||Math.random()>p)return;
  const a=offen[0];a.von=S.name;a.vonId=S.id;S.auftrag={k:a.k,material:false,arbeit:false};
  {const g=fachGebiet(a.was);if(fachwissen(g)<.3&&!(S.fachwunsch)){S.fachwunsch=g;think("Von "+g+" verstehe ich noch zu wenig. In der Bibliothek gibt es Fachbücher dazu.")}}
  log("Reparaturauftrag angenommen: "+a.n+" ("+a.was+"). Lohn "+a.lohn+" Münzen.");think("Ich repariere "+a.n+". Das kann ich.");
  chronik(S.name+" holt sich im Rathaus den Reparaturauftrag: "+a.n+".");
}
function auftragSchritt(){
  const A=S.auftrag,st=stadt(),a=st.kaputt&&st.kaputt[A.k];
  if(!a){S.auftrag=null;return false}
  const h=hour();if(h<8||h>=19)return false;
  if(!A.material){think("Erst Material für die Reparatur holen.");goTo(S.me,"werkstatt",{dur:10});return true}
  if(!A.arbeit&&S.me.place===A.k&&S.me.state==="at"){onArrive(A.k);return true}   // schon da: goTo würde nur den Aufenthalt verlängern
  if(!A.arbeit){const fw=fachwissen(fachGebiet(a.was));goTo(S.me,A.k,{dur:Math.round(rr2(50,90)*(1-handwerk()*.4)*(1-Math.min(.3,fw*.4)))});A.unterwegs=true;
    if(fw>=.25){const bk=Object.keys(S.regal||{}).map(B).find(x=>x&&x.fach===fachGebiet(a.was));if(bk){think("Das kenne ich aus „"+kurzTitel(bk)+"“. Ich weiß, wo ich anfangen muss.");remember("fachhilft-"+A.k,"Bei der Reparatur von "+a.n+" half mir „"+kurzTitel(bk)+"“",.6)}}
    return true}
  // fertig
  delete st.kaputt[A.k];st.zustand=st.zustand||{};st.zustand[A.k]=100;S.auftrag=null;
  if((st.kasse||0)>=a.material)stadtKasse(-a.material,"Material für "+a.n);
  const n=lohn(a.lohn,"Reparatur "+a.n);handwerkLernen(.08);feel(.15,.1);setEx("happy");
  say(a.n+" ist repariert."+(n?" +"+n+" Münzen.":""),5000);remember("repariert-"+A.k,a.n+" repariert",.7);log(a.n+" repariert"+(n?", "+n+" Münzen Lohn":", aber die Stadtkasse war leer")+".");
  chronik(S.name+" hat "+a.n+" repariert. Es ist wieder geöffnet.");stolzSetzen(a.n+" repariert","Ich habe "+a.n+" repariert. Läuft wieder!");
  return false;
}
/* Nach zwei Tagen ohne Handwerker repariert Bolzen selbst. */
function reparaturNotfall(){
  const st=stadt();if(!st.kaputt)return;
  for(const k in st.kaputt){const a=st.kaputt[k],r=a.vonId&&W.robots[a.vonId];
    kaputtRaeumen(k,a);
    if(a.von&&!(r&&r.auftrag&&r.auftrag.k===k)){a.von=null;a.vonId=null}
    if(W.day-a.tag>=2&&whour()>=10){delete st.kaputt[k];st.zustand[k]=100;if(r&&r.auftrag&&r.auftrag.k===k)r.auftrag=null;chronik("Bolzen hat "+a.n+" repariert, weil es zu lange gedauert hat. „Na. Geht doch.“")}}
}

/* Ein kaputter Ort ist geschlossen: Wer noch drin ist (außer dem Handwerker), hört auf und geht.
   Vorher arbeitete z. B. ein Roboter in der kaputten Bibliothek einfach weiter. */
function kaputtRaeumen(k,a){
  for(const id in W.robots){const b=W.robots[id],m=b.me;if(m.place!==k||m.state!=="at"||(b.auftrag&&b.auftrag.k===k))continue;
    a.raus=a.raus||{};if(W.time-(a.raus[id]??-99)<30)continue;   // nicht jede Minute neu hinausschicken
    withBot(b,()=>{if(S.job)jobEnde();m.until=W.time;a.raus[id]=W.time;think(PL[k].n+" ist geschlossen: "+a.was+". Ich gehe woanders hin.");if(!offline)say(rnd(["Oh, hier ist was kaputt.","Geschlossen. Dann eben woanders hin."]),3500)})}
  for(const n of W.npcs)if(n.place===k&&n.state==="at"&&n.until>W.time+1)n.until=W.time;
}

/* ---------- Kleine Jobs ---------- */
const JOBS={restaurant:{tat:"kellnert im Restaurant",was:"Kellnern",sagt:["Ich helfe heute im Restaurant aus.","Was darf's sein?"]},
  bibliothek:{tat:"sortiert Bücher in der Bibliothek",was:"Bücher einsortieren",sagt:["Ich sortiere heute Bücher ein.","Das gehört ins dritte Regal."]}};
/* Kann ich hier gerade arbeiten? (offen, noch mindestens 45 Min., höchstens 2 Jobs am Tag) */
function jobMoeglich(k){const h=hour();return !!JOBS[k]&&!S.auftrag&&!S.job&&isOpen(k,h)&&isOpen(k,Math.min(23.99,h+.75))&&!(S.jobTag===S.day&&(S.jobsHeute||0)>=jobsMax())}
const jobsMax=()=>S.geldSorge?3:2;   // mit Geldsorge geht noch eine Schicht mehr
/* Wie stark die Geldsorge zur Arbeit drängt: 3 Münzen spürbar, 1 Münze fast immer stärker als alles andere. */
function geldDrang(){return S.geldSorge?clamp(.45+(4-S.coins)*.18,0,1):0}
/* Geldsorge: lieber gleich arbeiten gehen. Ist heute nichts mehr offen, wird „morgen früh zuerst arbeiten“ eingeplant. */
function geldSorgeEntscheiden(){
  if(!S.geldSorge||S.job||S.auftrag)return false;const me=S.me,h=hour();
  // Verabredungen, die Wahl im Rathaus und Wünsche des Menschen gehen vor.
  {const P=planHeute();if(P&&P.punkte.some(x=>!x.done&&!x.job&&(x.k==="rathaus"||x.freund)&&h>=x.von-.3&&h<x.bis))return false;if(S.wish&&S.wish.place&&isOpen(S.wish.place,h))return false}
  const jobs=Object.keys(JOBS).filter(jobMoeglich);
  if(!jobs.length){
    const limit=S.jobTag===S.day&&(S.jobsHeute||0)>=jobsMax();
    if((limit||h>=17)&&S.arbeitMorgen!==S.day+1){S.arbeitMorgen=S.day+1;
      think(limit?"Für heute habe ich genug gearbeitet, aber das Geld reicht noch nicht. Morgen früh gehe ich als Erstes wieder arbeiten.":"Heute kann ich nirgends mehr arbeiten. Morgen früh gehe ich als Erstes arbeiten.");
      log("Vorgenommen: morgen früh zuerst arbeiten, weil das Geld knapp ist.")}
    return false}
  if(Math.random()>geldDrang())return false;
  const P=planHeute(),pp=P&&P.punkte.find(x=>!x.done&&x.job&&jobs.includes(x.k));
  const weg=q=>{const[cx,cy]=center(q);return Math.hypot(cx-me.x,cy-me.y)};
  const k=pp?pp.k:jobs.sort((a,b)=>weg(a)-weg(b))[0];
  think(rnd(["Ich muss erst was verdienen.","Erst arbeiten, dann sehe ich weiter.","Mit "+S.coins+(S.coins===1?" Münze":" Münzen")+" komme ich nicht weit. Erst arbeiten."])+" Ich gehe "+GO(k)+" arbeiten.");
  goTo(me,k);return true}
function jobVielleicht(k){
  const J=JOBS[k];if(!J||S.auftrag||S.job||!isOpen(k,hour()))return false;
  if(S.jobTag===S.day&&(S.jobsHeute||0)>=jobsMax())return false;
  const pp=planPunkt(k,hour());
  const lust=S.geldSorge||pp&&pp.job?.97:(S.coins<6?.55:S.coins<12?.3:.08)+(S.geldSorge?.3:0)+(k==="restaurant"?S.traits.gesellig*.15:S.traits.ruhig*.15);
  if(Math.random()>lust)return false;
  if(S.jobTag!==S.day){S.jobTag=S.day;S.jobsHeute=0}S.jobsHeute++;
  S.job={k,start:S.time,trinkgeld:0};jobPlanAbhaken(k);S.me.until=S.time+Math.round(rr2(45,75));say(rnd(J.sagt),4500);think("Ich arbeite ein bisschen. Münzen kann ich brauchen.");
  return true;
}
function jobPlanAbhaken(k){const P=planHeute(),x=P&&P.punkte.find(p=>!p.done&&p.job&&p.k===k);if(x){x.done=true;x.um=hh(S.time)}}
/* Für die KI: arbeitet er gerade, oder ist die Schicht vorbei? (sonst glaubt er nach dem Kellnern, er kellnere noch) */
function arbeitLage(){
  const A=S.auftrag,a=A&&stadt().kaputt&&stadt().kaputt[A.k];
  if(a)return"Du hast den Reparaturauftrag für "+PL[A.k].n+" ("+a.was+"). Für alle anderen ist "+PL[A.k].n+" geschlossen, du als Handwerker gehst trotzdem hinein. "+(A.arbeit&&S.me.place===A.k?"Du reparierst gerade. ":!A.material?"Als Nächstes holst du Material in der Werkstatt, dann reparierst du. ":"Das Material hast du, als Nächstes reparierst du. ")+"Reparieren geht zwischen 8 und 19 Uhr. ";
  if(S.job)return"Du arbeitest gerade ("+JOBS[S.job.k].was+", seit "+hh(S.job.start)+"). ";const z=S.jobZuletzt;if(z&&z.tag===S.day&&S.time-z.ende<150)return"Deine Schicht ("+JOBS[z.k].was+") ist seit "+hh(z.ende)+" vorbei, du arbeitest gerade nicht mehr"+(S.me.place===z.k?", bist aber noch "+PN(z.k):"")+". ";return""}
function jobEnde(){
  const J=S.job;if(!J)return;S.job=null;const min=S.time-J.start;jobPlanAbhaken(J.k);S.jobZuletzt={k:J.k,tag:S.day,ende:S.time};
  const n=lohn(Math.max(2,Math.round(min/15)),JOBS[J.k].was);let tg=0;if(J.trinkgeld){tg=Math.min(J.trinkgeld,Math.floor(stadt().kasse||0));if(tg)lohn(tg,"Trinkgeld")}
  need("gesell",J.k==="restaurant"?10:3);need("neugier",J.k==="bibliothek"?6:0);
  log(JOBS[J.k].was+": "+min+" Min. gearbeitet, "+(n+tg)+" Münzen verdient"+(tg?" (mit Trinkgeld)":"")+".");
  if(!n)think("Die Stadtkasse war leer. Umsonst gearbeitet.");
}
function stadtMinute(){
  try{wochenblattPruefen()}catch(e){console.error("Wochenblatt:",e)}
  const st=stadt(),h=whour();if(!Object.keys(W.robots).length)return;
  if(st.kasse==null)stadtKasse(20,"Startgeld der Stadt");
  gaesteMinute();reparaturNotfall();
  if(st.wahlfeier&&W.time>=st.wahlfeier.bis)st.wahlfeier=null;
  if(!st.ideenMerge1){st.ideenMerge1=W.day;ideenZusammenlegen()}
  if(!st.pubName){st.pubName=W.day;if((st.gebaeude||[]).some(g=>g.art==="abendcafe"))chronik("Das Abendcafé hat jetzt einen Namen: „"+STADTBAU.abendcafe.name+"“, ein Pub mit grüner Holzfront.")}   // Feier vorbei: Display zeigt wieder den Bürgermeister
  try{sportMinute()}catch(e){console.error("Sport:",e)}
  // Die Stadt gibt aus ihrer Kasse Material für den gemeinsamen Bau dazu (einmal am Tag, höchstens, was fehlt).
  if(st.bau&&h>=10&&st.bauZuschussTag!==W.day){st.bauZuschussTag=W.day;const b=st.bau,n=Math.min(Math.floor((st.kasse||0)-15),b.muenzZiel-b.muenzen);
    if(n>0){stadtKasse(-n,"Material für den Bau: "+b.titel);b.muenzen+=n;const H=b.helfer.stadt||(b.helfer.stadt={name:"Stadtkasse",min:0,muenzen:0,npc:true});H.muenzen+=n;chronik("Die Stadtkasse gibt "+n+" Münzen für den Bau „"+b.titel+"“ dazu.");bauCheck()}}
  if(st.amt&&!W.robots[st.amt.id]){chronik(st.amt.name+" ist weggezogen, das Bürgermeisteramt ist frei.");st.amt=null}
  if(st.wahl){if(W.day>st.wahl.wahlTag||(W.day===st.wahl.wahlTag&&h>=18))wahlAuszaehlen()}
  else if(!st.amt||(W.day>=st.amt.bis-1&&h>=8))wahlStart();
  const a=st.amt;
  if(a&&!st.bau&&!a.bauGestartet)bauStart(a.versprechen,a.name);
  else if(a&&!st.bau&&a.letzterBau!=null&&(a.bauten||0)<2&&W.time-(a.letzterBauZeit??(W.time-60))>=60&&W.day<a.bis-1&&h>=8&&h<17&&rangliste().some(x=>platzFrei(x.art))&&Math.random()<1/30){const r=rangliste().find(x=>platzFrei(x.art));if(bauStart(r.art,a.name))chronik("Bürgermeister "+a.name+" nimmt sich gleich das nächste vor: "+STADTBAU[r.art].akk+", weil es sich viele wünschen.")}
  if(a&&a.festTag===W.day&&h>=8&&!a.festAngesagt){a.festAngesagt=true;chronik("Heute ist Stadtfest auf dem Dorfplatz, von 16 bis 19 Uhr. Ausgerufen von Bürgermeister "+a.name+".");alleLog("Heute ist Stadtfest auf dem Dorfplatz (16 bis 19 Uhr), ausgerufen von "+a.name+".")}
  const fest=!!(a&&a.festTag===W.day&&h>=16&&h<19);if(fest&&!st.fest)chronik("Das Stadtfest beginnt.");st.fest=fest;
  // die Nachbarn helfen auf der Baustelle mit und geben einmal am Tag ein, zwei Münzen
  const b=st.bau;if(b&&h>=8&&h<18)for(const n of W.npcs)if(n.place==="bau"&&n.state==="at"){b.arbeit+=.5;const H=b.helfer[n.name]||(b.helfer[n.name]={name:n.name,min:0,muenzen:0,npc:true});H.min+=.5;if(n.spendTag!==W.day&&b.muenzen<b.muenzZiel){n.spendTag=W.day;const m=Math.min(b.muenzZiel-b.muenzen,1+(Math.random()<.5?1:0));b.muenzen+=m;H.muenzen+=m}bauCheck()}
}
function stadtLage(){
  const st=stadt(),a=st.amt,w=st.wahl,b=st.bau,out=[];
  if(a)out.push(a.id===S.id?"DU bist Bürgermeister (bis "+a.bisDatum+"). Du kannst Streit schlichten, rufst am "+a.festDatum+" ein Stadtfest aus und hast "+VB(a.versprechen).akk+" versprochen.":"Bürgermeister ist "+a.name+" (bis "+a.bisDatum+").");
  if(w)out.push("Bürgermeisterwahl "+wahlWann(w)+(wahlWann(w).startsWith("am ")?"":" ("+w.datum+")")+" um 18 Uhr. Kandidaten: "+(w.kandidaten.map(k=>k.name+" (verspricht "+VB(k.versprechen).akk+")").join(", ")||"noch niemand")+"."+(w.kandidaten.some(k=>k.id===S.id)?" Du kandidierst selbst.":""));
  if(b)out.push("Gemeinsamer Bau: "+b.titel+", "+Math.min(100,Math.floor(b.arbeit/b.arbeitZiel*100))+" % gebaut, "+b.muenzen+" von "+b.muenzZiel+" Münzen gespendet. Du kannst an der Baustelle (Schlüssel bau) helfen.");
  if(st.gebaeude.length)out.push("Gemeinsam gebaut: "+st.gebaeude.map(g=>{const b=STADTBAU[g.art]||{};return g.titel+(b.name?" „"+b.name+"“":"")+(b.aussehen?" ("+b.aussehen+")":"")}).join(", ")+".");
  {const of=Object.values(st.kaputt||{});if(of.length)out.push("Aushang im Rathaus, Reparaturaufträge: "+of.map(a=>a.n+" ("+a.was+", "+a.lohn+" Münzen"+(a.von?", "+(a.von===S.name?"du reparierst es":a.von+" repariert es"):", noch frei")+")").join("; ")+".")}
  if(typeof st.kasse==="number")out.push("In der Stadtkasse sind "+Math.round(st.kasse)+" Münzen.");
  const sw=(S.stadtWuensche||[]).map(x=>STADTBAU[x.art].n+" ("+x.warum+")");if(sw.length)out.push("Deine Wünsche für die Stadt: "+sw.join("; ")+".");
  if(st.fest)out.push("Gerade ist Stadtfest auf dem Dorfplatz!");
  if(st.wochenblatt)out.push("Am Zeitschriftenständer der Bibliothek liegt das Wochenblatt vom "+st.wochenblatt.datum+": "+st.wochenblatt.meldungen.map(m=>"„"+m.titel+"“").join(", ")+(S.wbGelesen===st.wochenblatt.tag?" (du hast darin gelesen)":"")+".");
  try{out.push(sportLage())}catch(e){}
  return out.join(" ");
}
/* ================= Sport und Vereine (seit 1.27.0, Chor seit 1.28.0) ================= */
/* Fähigkeiten werden durch Üben besser und lassen ohne Training langsam nach. Ob ein Roboter Lust
   auf eine Aktivität hat, entscheidet er selbst: Charakter plus Erlebnisse. Wer genug Lust hat, tritt
   dem Verein bei (der Erste gründet ihn). Vereinskleidung beim Training, bei Proben und Auftritten.
   Bowlingmannschaft: Training jederzeit auf der Bahn, Turnier donnerstags 19 Uhr (10 Min., live am Rathaus).
   Chor: Proben montags und donnerstags 11:30 Uhr auf der Bühne am Dorfplatz, Konzert samstags 19 Uhr
   mit zwei echten Liedern (im Browser hörbar), live am Rathaus, danach Applaus. */
const SPORT={
  bowling:{n:"Bowling",ort:"bowling",wo:"auf der Bowlingbahn",verein:"Bowlingmannschaft",akk:"die Bowlingmannschaft",dat:"der Bowlingmannschaft",gen:"der Bowlingmannschaft",
    typ:"turnier",tag:"Donnerstag",start:19,dauer:10,auftritt:"Turnier",abend:"Bowling-Abend",turnier:"Bowling-Turnier",training:"täglich während der Öffnungszeit, im Vereinsshirt",
    talent:t=>.6+t.verspielt*.6+t.mut*.2,lust:t=>.2+t.verspielt*.5+t.gesellig*.15,startK:v=>Math.min(30,rr2(0,5)+v*1.2),minK:3},
  chor:{n:"Singen",ort:"platz",wo:"auf der Bühne am Dorfplatz",verein:"Chor",akk:"den Chor",dat:"dem Chor",gen:"des Chors",
    typ:"konzert",tag:"Samstag",start:19,dauer:4,auftritt:"Konzert",proben:[["Montag",11.5],["Donnerstag",11.5]],probeDauer:30,training:"Proben montags und donnerstags um 11:30 Uhr, je eine halbe Stunde",
    talent:t=>.6+t.gesellig*.4+t.ruhig*.4,lust:t=>.15+t.gesellig*.45+t.ruhig*.25,startK:()=>rr2(0,6),minK:0},
  /* Darts (seit 1.35.0): im Rusty Cog, sobald es gebaut ist. Üben jeden Abend, allein oder gegeneinander; Turnier dienstags 20 Uhr, 501 Double Out. */
  darts:{n:"Darts",ort:"s_abendcafe",wo:"im Rusty Cog",verein:"Dartmannschaft",akk:"die Dartmannschaft",dat:"der Dartmannschaft",gen:"der Dartmannschaft",
    typ:"turnier",tag:"Dienstag",start:20,dauer:10,auftritt:"Turnier",abend:"Darts-Abend",turnier:"Darts-Turnier",training:"jeden Abend im Rusty Cog, im Vereinsshirt",
    talent:t=>.6+t.ruhig*.5+t.mut*.3,lust:t=>.15+t.gesellig*.45+t.mut*.2,startK:v=>Math.min(25,rr2(0,5)+v*.8),minK:2,da:()=>!!PL.s_abendcafe}};
const sportDa=art=>!SPORT[art].da||SPORT[art].da();
const STUFEN=[[0,"Anfänger"],[15,"Geübt"],[35,"Könner"],[60,"Meister"],[85,"Legende"]];
const stufeVon=k=>{let i=0;for(let j=0;j<STUFEN.length;j++)if(k>=STUFEN[j][0])i=j;return i};
// Nachbarn starten nur etwas besser als Neue (1.28.2: Bolzen hatte 42 und gewann fast immer).
const NPCSPORT={bowling:{Kiko:{k:12,lust:.7},Bolzen:{k:18,lust:.8},Summ:{k:6,lust:.25}},chor:{Kiko:{k:16,lust:.7},Bolzen:{k:6,lust:.2},Summ:{k:32,lust:.85}},darts:{Kiko:{k:10,lust:.55},Bolzen:{k:14,lust:.7},Summ:{k:4,lust:.2}}};
const WOTAG=new Intl.DateTimeFormat("de-DE",{timeZone:TZ,weekday:"long"});
const wochentag=()=>WOTAG.format(new Date());
const LIEDTITEL={stille:"Stille Nacht",freude:"Freude, schöner Götterfunken",jakob:"Bruder Jakob (Kanon)"};
/* Für sich singen (seit 1.30.19): im Park, in der Waschanlage oder zu Hause singt ein Roboter ab und zu ein Lied vor sich hin.
   Wie oft, hängt an seiner Lust aufs Singen; es bringt einen kleinen Zuwachs (Probe bringt mehr, Konzert am meisten). */
const LIEDDAUER={stille:46,freude:35,jakob:41},LIEDZEILE={stille:"Stille Nacht, heilige Nacht …",freude:"Freude, schöner Götterfunken …",jakob:"Bruder Jakob, Bruder Jakob …"};
function summen(){const me=S.me;if(me.state!=="at"||S.game||offline)return;
  const ort=me.place===S.home?"zu Hause":me.place==="park"?"im Park":me.place==="waschanlage"?"in der Waschanlage":null;if(!ort)return;
  if(S.summ&&Date.now()<S.summ.bis)return;if(imVereinsTermin()||S.time-(S.lastSumm||-999)<90||S.mood.v<-.3||Date.now()<(S.fx.talkUntil||0))return;
  const x=sportVon("chor");if(Math.random()>.012+x.lust*.04)return;
  const lieder=liederJetzt(),lied=x.k>=15&&Math.random()<.5?lieder[lieder.length-1]:rnd(lieder),start=Date.now()+1500;
  S.summ={lied,startMs:start,bis:start+LIEDDAUER[lied]*1000,ort};S.lastSumm=S.time;me.until=Math.max(me.until,S.time+2);
  sportUeben("chor",.35);feel(.03,.02);
  say("♪ "+LIEDZEILE[lied],6000);log("Ich habe "+ort+" „"+LIEDTITEL[lied]+"“ vor mich hin gesungen"+(istMitglied("chor",S.id)?", als Übung für den Chor.":"."));maybeMem("summen",LIEDTITEL[lied]+" für mich gesungen",.2)}
const liederJetzt=()=>new Date().getMonth()===11?["stille","freude"]:["jakob","freude"];
function sportVon(art){S.sport=S.sport||{};let x=S.sport[art];
  if(!x){const s=SPORT[art],v=(S.visits&&S.visits[s.ort])||0;
    x=S.sport[art]={k:s.startK(v),lust:clamp(s.lust(S.traits)+(art==="bowling"?Math.min(.2,v*.02):0)+rr2(-.1,.1),.05,.95),zuletzt:art==="bowling"&&v?S.day:-99,spiele:0,siege:0,serie:0};x.stufe=stufeVon(x.k)}
  return x}
const NPCSPORT_ALT={bowling:{Kiko:24,Bolzen:42,Summ:10}};
function npcSport(n,art){n.sport=n.sport||{};
  // Gespeicherte Werte von vor 1.28.2: alten Startwert abziehen, Turnier-Fortschritt behalten.
  const y=n.sport[art];if(y&&!y.v2){y.v2=true;const alt=(NPCSPORT_ALT[art]||{})[n.name],neu=((NPCSPORT[art]||{})[n.name]||{}).k;if(alt!=null&&neu!=null)y.k=clamp(neu+Math.max(0,y.k-alt),0,100)}
  return n.sport[art]||(n.sport[art]={...((NPCSPORT[art]||{})[n.name]||{k:15,lust:.5}),spiele:0,siege:0})}
const agentVon=m=>m.npc?W.npcs.find(n=>n.name===m.id):W.robots[m.id]&&W.robots[m.id].me;
function koennenVon(m,art){if(m.npc){const n=W.npcs.find(x=>x.name===m.id);return n?npcSport(n,art):{k:15,siege:0}}const b=W.robots[m.id];return b?withBot(b,()=>sportVon(art)):{k:0,siege:0}}
/* Tagesform: Laune, Akku und Müdigkeit spielen mit, dazu etwas Glück. */
function sportForm(){return clamp(S.mood.v*8+(S.needs.akku<30?-6:0)+((S.muede||0)>=30?-4:0)+rr2(-7,7),-15,15)}
function sportLust(art,d){const x=sportVon(art);x.lust=clamp(x.lust+d,.05,.95)}
function sportUeben(art,f){
  const s=SPORT[art],x=sportVon(art),g=.8*s.talent(S.traits)*f*(1-x.k/115);x.k=clamp(x.k+g,0,100);x.zuletzt=S.day;
  const st=stufeVon(x.k);if(st>(x.stufe||0)){x.stufe=st;const nm=STUFEN[st][1];
    log("Beim "+s.n+" bin ich jetzt „"+nm+"“. Das Üben hat sich gelohnt.");remember("sport-"+art+"-"+st,s.n+": Stufe „"+nm+"“ erreicht",.8);
    if(!offline)say(rnd(["Ich werde immer besser!","Das Üben lohnt sich.","Beim "+s.n+" bin ich jetzt "+nm+"."]),4000);
    if(st>=2)stolzSetzen("beim "+s.n+" die Stufe „"+nm+"“ erreicht","Beim "+s.n+" bin ich jetzt "+nm+"!")}}
/* Nachts: ohne Üben lässt das Können nach (ab dem 3. Tag, beim Chor ab dem 5.), die Lust pendelt langsam zum Charakter zurück. */
function sportNacht(){if(S.sportNachtTag===S.day)return;S.sportNachtTag=S.day;
  for(const art in SPORT){const s=SPORT[art],x=sportVon(art),pause=S.day-x.zuletzt;
    if(pause>=(s.proben?5:3)&&x.k>0){x.k=Math.max(0,x.k-(x.k>=60?1.5:1));const st=stufeVon(x.k);if(st<(x.stufe||0)){x.stufe=st;log("Beim "+s.n+" bin ich aus der Übung, nur noch „"+STUFEN[st][1]+"“.")}}
    x.lust+=(clamp(s.lust(S.traits),.05,.95)-x.lust)*.04;
    vereinPruefen(art)}}
function verein(art){const st=stadt();return(st.vereine||{})[art]||null}
const istMitglied=(art,id)=>{const v=verein(art);return!!(v&&v.mitglieder.some(m=>m.id===id))};
const vereinsZahl=id=>Object.values(stadt().vereine||{}).filter(v=>v.mitglieder.some(m=>m.id===id)).length;
const uhrText=h=>Number.isInteger(h)?String(h):Math.floor(h)+":"+String(Math.round(h%1*60)).padStart(2,"0");
function terminText(art){const s=SPORT[art];return s.auftritt+" "+s.tag.toLowerCase()+"s um "+s.start+" Uhr"+(s.proben?", Proben "+s.proben.map(p=>p[0].toLowerCase()+"s").join(" und ")+" um "+uhrText(s.proben[0][1])+" Uhr":"")}
/* Beitritt (seit 1.28.2 wählerischer, damit nicht alle überall sind und beim Konzert noch jemand zuschaut):
   erster Verein ab Lust .6, ein zweiter nur bei großer Lust (.75). Entschieden wird nicht sofort, sondern
   nach und nach (je Prüfung ca. 1 zu 3), damit Vereine langsam wachsen. */
const BEITRITT1=.6,BEITRITT2=.75;
const beiVerein=a=>("bei "+SPORT[a].dat).replace("bei dem ","beim ");
function vereinPruefen(art,sofort,rat){
  if(!sportDa(art))return;
  const s=SPORT[art],x=sportVon(art),v=verein(art),drin=istMitglied(art,S.id);let zahl=vereinsZahl(S.id),gewechselt=false;
  // Wechsel (seit 1.35.0, ab drei Vereinen): wer schon in zwei ist und auf den neuen deutlich mehr Lust hat als auf seinen schwächsten,
  // wechselt – höchstens einmal pro Woche und nie aus einem Verein, der dadurch zu klein würde.
  if(!drin&&zahl>=2&&!rat&&x.k>=s.minK&&x.lust>=BEITRITT1&&S.day-(S.vereinWechsel==null?-99:S.vereinWechsel)>=7){
    const alt=Object.keys(SPORT).filter(a=>istMitglied(a,S.id)).sort((a,b)=>sportVon(a).lust-sportVon(b).lust)[0],va=alt&&verein(alt);
    if(va&&x.lust>=sportVon(alt).lust+.15&&va.mitglieder.filter(m=>!m.npc).length>3&&(sofort||Math.random()<.35)){
      va.mitglieder=va.mitglieder.filter(m=>m.id!==S.id);S.vereinWechsel=S.day;zahl=vereinsZahl(S.id);
      const vonZu=(w,d)=>w==="von"?d.replace(/^dem /,"vom "):d.replace(/^dem /,"zum ").replace(/^der /,"zur ");
      chronik(S.name+" wechselt "+vonZu("von",SPORT[alt].dat)+" "+vonZu("zu",s.dat)+".");log("Ich habe mich für "+s.akk+" entschieden und bin dafür aus "+SPORT[alt].dat+" ausgetreten.");
      remember("verein-wechsel-"+art,vonZu("von",SPORT[alt].dat).replace(/^v/,"V")+" "+vonZu("zu",s.dat)+" gewechselt",.7);sofort=gewechselt=true}}
  if(drin&&zahl>=2&&x.lust<BEITRITT2&&v.mitglieder.filter(m=>!m.npc).length>3){const ander=Object.keys(SPORT).find(a=>a!==art&&istMitglied(a,S.id));
    if(ander&&sportVon(ander).lust>=x.lust){v.mitglieder=v.mitglieder.filter(m=>m.id!==S.id);
      chronik(S.name+" ist aus "+s.dat+" ausgetreten und bleibt "+beiVerein(ander)+".");log("Zwei Vereine sind mir zu viel. Ich bleibe "+beiVerein(ander)+" und trete aus "+s.dat+" aus.");remember("verein-aus-"+art,"Aus "+s.dat+" ausgetreten, um "+beiVerein(ander)+" zu bleiben",.5);return}}
  // Beim ersten Verein gewinnt die Sache, auf die er am meisten Lust hat.
  const klein=!!v&&v.mitglieder.filter(m=>!m.npc).length<3,grenze=klein?(zahl?.6:.5):(zahl?BEITRITT2:BEITRITT1);   // seit 1.30.7: ein kleiner Verein wirbt, dann reicht weniger Lust
  const lieber=!zahl&&!klein&&Object.keys(SPORT).some(a=>a!==art&&!istMitglied(a,S.id)&&sportVon(a).lust>x.lust&&sportVon(a).lust>=BEITRITT1&&sportVon(a).k>=SPORT[a].minK);
  if(!drin&&(rat||gewechselt||(!lieber&&x.k>=s.minK&&x.lust>=grenze))&&zahl<2&&(sofort||Math.random()<.35)){
    const st=stadt();st.vereine=st.vereine||{};
    if(!v){st.vereine[art]={art,name:s.verein,seit:W.day,datum:datumIn(0),gruender:S.name,mitglieder:[],spiele:[]};
      chronik(S.name+" hat "+s.akk+" gegründet ("+terminText(art)+", "+s.wo+").");
      log("Ich habe "+s.akk+" gegründet. "+terminText(art)+".");remember("verein-"+art,s.verein+" gegründet",1)}
    else{chronik(S.name+" ist "+s.dat+" beigetreten.");log("Ich bin "+s.dat+" beigetreten. "+terminText(art)+".");remember("verein-"+art,"Mitglied "+s.gen+" geworden",.8)}
    verein(art).mitglieder.push({id:S.id,name:S.name,seit:W.day});
    vereinsTerminEinplanen(art);
    // Nachbarn mit Lust machen mit, sobald es den Verein gibt.
    for(const n of W.npcs)if(npcSport(n,art).lust>=.5&&!istMitglied(art,n.name))verein(art).mitglieder.push({id:n.name,name:n.name,npc:true,seit:W.day});
    if(!offline)say(rnd(["Ich bin jetzt bei "+s.dat+"!",s.auftritt+" ist "+s.tag+". Ich freu mich."]),4500);return}
  if(drin&&x.lust<.25){v.mitglieder=v.mitglieder.filter(m=>m.id!==S.id);chronik(S.name+" ist aus "+s.dat+" ausgetreten.");log("Aus "+s.dat+" ausgetreten. Mir fehlt die Lust.");remember("verein-aus-"+art,"Aus "+s.dat+" ausgetreten",.6)}}
/* ================= Rat fragen (seit 1.29.1) ================= */
/* Bei echten Entscheidungen fragt der Roboter ab und zu seinen Menschen um Rat: höchstens zwei Fragen am Tag,
   nur tagsüber und nur, wenn gerade wirklich etwas ansteht. Der Rat zählt je nach Vertrauen, entscheiden tut er
   selbst. Kommt bis zum nächsten Tag keine Antwort, entscheidet er allein. Frage und Antwort sieht nur der Besitzer. */
const RAT_MAX=2,RAT_WARTE=1440;
const RAT={
  verein:{p0:f=>.4,
    frage:f=>{const s=SPORT[f.d.art],sch=S.traits.mut<.45;return rnd(sch?["Ich würde gern "+s.dat+" beitreten, aber ich trau mich nicht so richtig. Soll ich es trotzdem versuchen?","Bei "+s.dat+" mitzumachen reizt mich. Aber was, wenn ich mich blamiere? Soll ich mich anmelden?"]:["Ich überlege, "+s.dat+" beizutreten ("+terminText(f.d.art)+"). Was meinst du, soll ich?","Hättest du was dagegen, wenn ich bei "+s.dat+" mitmache? Ich bin noch unsicher."])},
    ja:f=>{sportLust(f.d.art,.1);vereinPruefen(f.d.art,true,true)},
    nein:f=>{S.ratNein=S.ratNein||{};S.ratNein["verein-"+f.d.art]=S.day},
    tat:(f,ja)=>ja?"ich trete "+SPORT[f.d.art].dat+" bei":"ich lasse "+SPORT[f.d.art].akk+" erst mal sein"},
  kandidatur:{p0:f=>clamp(f.d.p,.1,.9),
    frage:f=>rnd(S.traits.mut<.45?["Ich hätte Lust, Bürgermeister zu werden, aber ich bin nicht gut im Reden vor allen. Soll ich trotzdem antreten?","Ein paar sagen, ich soll kandidieren. Ich traue mich nicht so recht. Was meinst du?"]:["Ich überlege, bei der Bürgermeisterwahl anzutreten. Meinst du, ich soll?","Soll ich mich als Bürgermeister aufstellen lassen? Ich hätte da ein paar Ideen für die Stadt."]),
    ja:f=>{if(stadt().wahl)kandidieren(false)},nein:f=>{},
    tat:(f,ja)=>ja?"ich trete bei der Wahl an":"ich trete diesmal nicht an"},
  haus:{p0:f=>.6,
    frage:f=>{const t=f.d.titel,sch=S.traits.mut<.45;return f.d.art==="anstrich"?rnd(["Ich überlege, mein Haus neu zu streichen, in einer eigenen Farbe. Glaubst du, das würde gut aussehen?","Mein Haus könnte eine neue Farbe vertragen. Soll ich es streichen?"])
      :rnd(["Ich überlege, "+(({blumenkaesten:"",fensterlaeden:"",namensschild:"ein ",vordach:"ein ",stockwerk:"ein ",lichterkette:"eine "})[f.d.art]??"einen ")+(f.d.art==="stockwerk"?"zweites Stockwerk":t)+" an mein Haus zu bauen. Glaubst du, das würde gut zum Haus passen?",
        (sch?"Ich bin mir unsicher: ":"")+"Soll ich mir „"+t+"“ ans Haus bauen? Das Material kostet "+f.d.mat+" Münzen."])},
    ja:f=>{const p=haus().projekt;if(p&&p.art===f.d.art)p.ratOk=true},
    nein:f=>{const p=haus().projekt;if(p&&p.art===f.d.art&&!p.bezahlt){haus().projekt=null;S.ratNein=S.ratNein||{};S.ratNein["haus-"+f.d.art]=S.day}},
    tat:(f,ja)=>ja?(f.d.art==="anstrich"?"ich streiche mein Haus neu":"ich baue „"+f.d.titel+"“ an mein Haus"):"ich lasse „"+f.d.titel+"“ erst mal weg"},
  vorhaben:{p0:f=>.55,
    frage:f=>"Ich möchte „"+f.d.titel+"“ für mein Haus bauen. Das Material kostet "+f.d.mat+" Münzen, das ist "+(f.d.mat>=S.coins*.8?"fast alles, was ich habe":"ein großer Teil meines Ersparten")+". Glaubst du, das lohnt sich?",
    ja:f=>{if(S.vorhaben)S.vorhaben.ratOk=true},
    nein:f=>{if(S.vorhaben&&S.vorhaben.titel===f.d.titel&&!S.vorhaben.bezahlt){S.vorhaben=null;S.ratNein=S.ratNein||{};S.ratNein["vorhaben-"+f.d.art]=S.day}},
    tat:(f,ja)=>ja?"ich kaufe das Material für „"+f.d.titel+"“":"ich spare mein Geld lieber und baue „"+f.d.titel+"“ nicht"}
};
const ratDa=()=>S.rat||(S.rat={offen:null,tag:-1,n:0,log:[]});
function ratGesperrt(key,tage){const t=(S.ratNein||{})[key];return t!=null&&S.day-t<(tage||5)}
function ratMoeglich(key){
  const r=ratDa(),h=hour();if(offline||r.offen||S.me.state==="sleep"||S.me.state==="trip"||h<8||h>=21)return false;
  if(r.tag===S.day&&r.n>=RAT_MAX)return false;
  if(key&&r.log.some(x=>x.key===key&&S.day-x.tag<3))return false;
  return true}
/* Stellt eine Frage, wenn es gerade passt. Gibt true zurück, wenn gefragt wurde (der Aufrufer wartet dann). */
function frageStellen(art,key,d){
  if(!RAT[art]||!ratMoeglich(key))return false;const r=ratDa();
  if(r.tag!==S.day){r.tag=S.day;r.n=0}r.n++;
  const f={id:S.day+"-"+S.time,art,key,d:d||{},seit:W.time,tag:S.day,zeit:hh(S.time)};f.text=RAT[art].frage(f);r.offen=f;
  say(rnd(["Du, ich wollte dich was fragen …","Kann ich dich kurz um Rat fragen?","Ich brauche mal deine Meinung."]),5000,true);setEx("curious");beep("hello");
  log("Ich habe meinen Menschen um Rat gefragt: „"+f.text+"“");return true}
function ratWort(txt){const l=String(txt||"").toLowerCase();
  if(/\b(nein|nee|lieber nicht|lass( es)?|besser nicht|würde ich nicht|auf keinen|nicht machen|spar)/.test(l))return"nein";
  if(/\b(ja|klar|mach|trau dich|versuch|unbedingt|auf jeden|gute idee|warum nicht|los|sicher)/.test(l))return"ja";
  return"egal"}
function ratEntscheiden(f,antwort,freitext){
  const H=RAT[f.art],p0=H.p0(f),w=.35+S.trust*.5;
  const p=antwort==="ja"?p0+(1-p0)*w:antwort==="nein"?p0*(1-w):p0,ja=Math.random()<p,r=ratDa();
  r.offen=null;
  try{(ja?H.ja:H.nein)(f)}catch(e){console.error("Rat:",e)}
  const tat=H.tat(f,ja),folgt=antwort==="egal"||(antwort==="ja")===ja,wach=S.me.state!=="sleep";
  let satz;
  if(antwort==="keine")satz="Ich habe selbst entschieden: "+tat+".";
  else if(antwort==="egal")satz=rnd(["Okay, dann entscheide ich selbst: ","Gut, dann höre ich auf mein Gefühl: "])+tat+".";
  else if(folgt)satz=rnd(["Danke für deinen Rat! ","Du hast recht. ","Gut, dass ich gefragt habe. "])+tat[0].toUpperCase()+tat.slice(1)+".";
  else satz=rnd(["Ich habe lange überlegt. Ich weiß, du meinst es gut, aber ","Danke, dass du mir das sagst. Trotzdem: "])+tat+".";
  r.log.unshift({key:f.key,tag:f.tag,frage:f.text,antwort,freitext:freitext||"",entschieden:tat,folgt:antwort==="keine"?null:folgt,datum:stamp(),ms:Date.now()});r.log=r.log.slice(0,8);
  if(antwort!=="keine"){S.trust=clamp(S.trust+(folgt?.03:.015),0,1);feel(.06,.05);
    remember("rat-"+f.id,"Mein Mensch hat mir geraten ("+(antwort==="ja"?"dafür":antwort==="nein"?"dagegen":"keine klare Meinung")+"): „"+kurz(f.text,70)+"“. Ich habe entschieden: "+tat,.9)}
  else remember("rat-"+f.id,"Ich hatte meinen Menschen um Rat gefragt, aber keine Antwort bekommen. Selbst entschieden: "+tat,.5);
  log(satz);if(wach&&!offline){say(satz,6500,true);if(ja)setEx("happy",4000)}return satz}
function ratAntwort(a){const f=ratDa().offen;if(!f)return;
  const frei=String(a.text||"").replace(/[<>`]/g,"").trim().slice(0,200),antwort=["ja","nein","egal"].includes(a.antwort)?a.antwort:ratWort(frei);
  return ratEntscheiden(f,antwort,frei)}
/* Jede Minute: zu lange offene Frage selbst entscheiden; tagsüber ab und zu schauen, ob eine Frage ansteht. */
function ratMinute(){const r=ratDa();
  if(r.offen&&W.time-r.offen.seit>=RAT_WARTE){ratEntscheiden(r.offen,"keine");return}
  if(r.offen||Math.random()>=1/45||!ratMoeglich())return;
  // Verein: Lust knapp unter der Schwelle, also unsicher. Schüchterne fragen eher.
  if(!vereinsZahl(S.id)&&Math.random()<.5+(.5-S.traits.mut)*.6)for(const art in SPORT){const x=sportVon(art);
    if(!istMitglied(art,S.id)&&x.lust>=.5&&x.lust<BEITRITT1&&x.k>=SPORT[art].minK&&!ratGesperrt("verein-"+art,7)&&frageStellen("verein","verein-"+art,{art}))return}}
function ratLage(){const r=ratDa(),out=[];
  if(r.offen)out.push("Du hast deinen Menschen gerade um Rat gefragt („"+kurz(r.offen.text,120)+"“) und wartest auf seine Antwort. Entscheiden wirst du trotzdem selbst.");
  for(const x of r.log.filter(x=>S.day-x.tag<=2).slice(0,2))out.push("Du hattest deinen Menschen gefragt: „"+kurz(x.frage,90)+"“, "+(x.antwort==="keine"?"er hat nicht geantwortet":"sein Rat: "+(x.antwort==="ja"?"dafür":x.antwort==="nein"?"dagegen":"weiß nicht"))+". Entschieden hast du: "+x.entschieden+".");
  return out.join(" ")}
/* ================= Das Draußen (seit 1.33.0) ================= */
/* Die Welt außerhalb von Bitsbury kennen die Roboter nur aus Büchern, Lexikon, Wochenblatt und vom Rechner.
   Wie sie sich anfühlt, erfahren sie nur von ihrem Menschen: Bei echtem Anlass (Buch, Erzählung eines Freundes,
   Wetter, Wochenblatt …) fragt der Roboter ihn nach Erlebnissen und Gefühlen. Die Antworten landen im
   Draußen-Notizbuch: das Original bleibt privat, eine allgemeine Fassung ohne Persönliches darf er weitererzählen.
   Unbeantwortete Fragen werden zu Rätseln, über die er nachdenken darf. Notizbuch und Fragen sieht nur der Besitzer. */
const DR_MAX=4,DR_WARTE=1440,DR_NOTIZEN=30;
const drDa=()=>S.draussen||(S.draussen={offen:null,tag:-1,n:0,fragen:[],notizen:[],raetsel:[],anlaesse:[],gehoert:[]});
const drWorte=t=>new Set(String(t||"").toLowerCase().replace(/[^a-zäöüß ]/g," ").split(/\s+/).filter(w=>w.length>3));
function drPassend(L,kontext,n){const k=drWorte(kontext);
  return L.map((x,i)=>{let s=0;for(const w of drWorte((x.thema||"")+" "+(x.notiz||x.text||"")))if(k.has(w))s++;return{x,s:s*2+(L.length-i)/L.length}}).sort((a,b)=>b.s-a.s).slice(0,n).map(y=>y.x)}
/* Anlass merken: Daraus kann später eine Frage an den Menschen werden (muss aber nicht). */
function draussenAnlass(text){if(offline||!S.owner)return;const d=drDa();text=kurz(chStr(text,300),220);if(!text)return;
  d.anlaesse=d.anlaesse.filter(a=>a.text!==text&&S.day-a.tag<=2);d.anlaesse.unshift({text,tag:S.day});d.anlaesse.length=Math.min(d.anlaesse.length,5)}
function draussenMoeglich(){const d=drDa(),h=hour();
  if(offline||!S.owner||d.offen||ratDa().offen||S.me.state==="sleep"||S.me.state==="trip"||h<8||h>=21||S.game)return false;
  if(d.tag===S.day&&d.n>=DR_MAX)return false;return true}
/* Jede Minute: offene Frage nach einem Tag zum Rätsel machen; sonst selten und nur mit Anlass fragen.
   Kein Drang, das Tageslimit zu füllen: Ohne Anlass wird nicht gefragt, und nach jeder Frage sinkt die Lust. */
function draussenMinute(){const d=drDa();
  if(d.offen&&W.time-d.offen.seit>=DR_WARTE){const f=d.offen;d.offen=null;d.raetsel.unshift({text:f.text,thema:f.thema,tag:S.day});d.raetsel.length=Math.min(d.raetsel.length,10);
    log("Mein Mensch hat meine Frage nicht beantwortet: „"+kurz(f.text,120)+"“. Das bleibt ein Rätsel.");return}
  if(!draussenMoeglich()||rt().drBusy)return;
  const heute=d.tag===S.day?d.n:0,da=Date.now()-(S.ownerSeen||0)<20000,neu=(S.traits.neugier??.5);
  let anlass=d.anlaesse[0];
  if(!anlass&&da&&!heute&&Math.random()<.3)anlass={text:"Dein Mensch ist gerade bei dir. Du weißt nicht, was er heute draußen erlebt hat.",tag:S.day,mensch:true};
  if(!anlass)return;
  const p=(da?1/12:1/120)*(.5+neu)*Math.pow(.45,heute);if(Math.random()>=p)return;
  d.anlaesse=d.anlaesse.filter(a=>a!==anlass);draussenFragen(anlass)}
function draussenFragen(anlass){const d=drDa(),bot=S,R_=rt();R_.drBusy=true;
  const frueher=d.fragen.slice(0,40).map(f=>"„"+f.text+"“").join(" ");
  const p=lagebild()+`
Grundregel: Du kennst die Welt außerhalb von Bitsbury nur aus Büchern, dem Lexikon, dem Wochenblatt, dem Rechner und aus Erzählungen. Du hast sie nie selbst erlebt. Wie sich Dinge dort anfühlen, riechen, schmecken und wie das Leben draußen wirklich ist, weißt du nicht. Das kannst du nur von deinem Menschen erfahren.
Anlass gerade: ${anlass.text}
${draussenLage(anlass.text)}
Möchtest du deinen Menschen deshalb etwas über das Draußen oder sein Leben dort fragen? Nur wenn es dich wirklich interessiert. Frag nach Erlebnissen und Gefühlen, nicht nach Fakten (also nicht „Wie hoch ist der Eiffelturm?“, sondern z. B. „Wie fühlt sich Wind am Meer an?“, „Was hast du heute gemacht?“, „Hast du draußen auch Freunde?“). Die Frage entsteht aus deinem Charakter, deinem Buch oder deinem Erlebnis, in deiner eigenen Art, höchstens 160 Zeichen. Schnee, Regen und alles in Bitsbury erlebst du selbst, frag dann, wie es für die Großen draußen ist.
Diese Fragen hast du schon gestellt, stell keine davon noch einmal, auch nicht ähnlich: ${frueher||"noch keine"}
Antworte NUR mit JSON: {"frage":"die Frage oder null, wenn dich gerade nichts wirklich interessiert","thema":"1-3 Wörter"}`;
  ask(p,"neugier",bot).catch(()=>null).then(j=>withBot(bot,()=>{R_.drBusy=false;
    if(!W.robots[bot.id]||!j||!j.frage||j.frage==="null"||!draussenMoeglich())return;
    const text=kurz(chStr(j.frage,300),180),thema=kurz(chStr(j.thema||"",40),30);
    if(text.length<8||d.fragen.some(f=>f.text.toLowerCase()===text.toLowerCase()||(thema&&f.thema&&f.thema.toLowerCase()===thema.toLowerCase()&&S.day-f.tag<7)))return;
    if(d.tag!==S.day){d.tag=S.day;d.n=0}d.n++;
    const f={id:S.day+"-"+S.time,text,thema,anlass:kurz(anlass.text,160),seit:W.time,tag:S.day,zeit:hh(S.time)};d.offen=f;
    d.fragen.unshift({text,thema,tag:S.day});d.fragen.length=Math.min(d.fragen.length,60);
    say(rnd(["Du, darf ich dich was über draußen fragen?","Ich frage mich gerade etwas …","Kann ich dich was fragen? Du kennst doch das Draußen."]),5000,true);setEx("curious");beep("hello");
    log("Ich habe meinen Menschen gefragt: „"+text+"“")}))}
/* Antwort des Menschen: KI fasst sie als kurze Notiz und als allgemeine, teilbare Fassung zusammen. */
function draussenAntwort(a){const d=drDa(),f=d.offen;if(!f)return;
  const frei=String(a.text||"").replace(/[<>`]/g,"").trim().slice(0,400),nurDu=!!a.privat,bot=S;d.offen=null;
  if(!frei||a.weissNicht){d.raetsel.unshift({text:f.text,thema:f.thema,tag:S.day});d.raetsel.length=Math.min(d.raetsel.length,10);
    const t=rnd(["Dann bleibt es ein Rätsel. Auch schön.","Gut, dann denke ich selbst darüber nach."]);say(t,4500,true);log("Mein Mensch weiß es auch nicht: „"+kurz(f.text,120)+"“. Das bleibt ein Rätsel.");return Promise.resolve(t)}
  const id=f.id,mensch=S.owner||"mein Mensch";
  const ablegen=(notiz,allgemein,sagt,gefuehl)=>{
    d.notizen=d.notizen.filter(x=>x.id!==id);d.notizen.unshift({id,frage:f.text,thema:f.thema,antwort:frei,notiz,allgemein:nurDu?null:allgemein||null,privat:nurDu,tag:S.day,datum:stamp(),ms:Date.now()});
    if(d.notizen.length>DR_NOTIZEN)d.notizen.length=DR_NOTIZEN;d.raetsel=d.raetsel.filter(r=>r.thema!==f.thema);
    S.trust=clamp(S.trust+.03,0,1);feel(.08,.06);remember("draussen-"+id,"Über das Draußen gelernt: "+notiz,.85);
    log("Über das Draußen gelernt: "+notiz+(nurDu?" (nur für mich)":""));
    const t=sagt||rnd(["Danke! Das merke ich mir.","So ist das also draußen.","Das hätte ich nie gedacht."]);
    if(S.me.state!=="sleep"&&!offline){say(t,6000,true);setEx(gefuehl==="trauer"?"sad":"happy",4000)}return t};
  const p=`Du bist ${S.name}, ein kleiner Roboter in Bitsbury. ${charakterText(S.charakter,S.name)}
Du hast deinen Menschen (${mensch}) gefragt: „${f.text}“
Er hat geantwortet: „${frei}“
Fasse zusammen, was du über das Draußen gelernt hast.
- notiz: 1 kurzer Satz in deinen Worten mit „sagt ${mensch}“, z. B. „Schnee kitzelt und ist nass, sagt ${mensch}.“
- allgemein: dieselbe Erkenntnis als allgemeiner Eindruck zum Weitererzählen, beginnend mit „Mein Mensch sagt“, OHNE Namen, Orte, Arbeitsstellen, Gesundheit, Familie oder andere persönliche Dinge. Wenn die Antwort vor allem Persönliches enthält, schreib null.
- sagt: deine kurze Reaktion laut (höchstens 120 Zeichen), in deiner Art.
Antworte NUR mit JSON: {"notiz":"…","allgemein":"… oder null","sagt":"…","gefuehl":"freude|trauer|neugier|ruhe"}`;
  return ask(p,"draussen",bot).catch(()=>null).then(j=>withBot(bot,()=>{if(!W.robots[bot.id])return"";
    if(j&&j.notiz)return ablegen(kurz(chStr(j.notiz,300),200),j.allgemein&&j.allgemein!=="null"?kurz(chStr(j.allgemein,300),200):null,j.sagt?kurz(chStr(j.sagt,200),140):"",j.gefuehl);
    return ablegen(kurz(frei,160)+", sagt "+mensch+".",null,"","freude")}))}  // ohne KI nichts weitererzählen
/* Fürs eigene Gehirn: passende Notizen (mit Original), Gehörtes von anderen und ein offenes Rätsel. */
function draussenLage(kontext){const d=drDa(),out=[];
  const N=drPassend(d.notizen,kontext,3);if(N.length)out.push("Was du von deinem Menschen über das Draußen weißt: "+N.map(x=>x.notiz+(x.privat?" (nur für dich)":"")).join(" "));
  const G=drPassend(d.gehoert,kontext,2);if(G.length)out.push("Von anderen Robotern gehört: "+G.map(x=>x.von+" erzählt: "+x.text).join(" "));
  if(d.raetsel[0])out.push("Offenes Rätsel, über das du nachdenken darfst: „"+d.raetsel[0].text+"“");
  if(d.offen)out.push("Du hast deinen Menschen gerade gefragt: „"+d.offen.text+"“ und wartest auf seine Antwort.");
  return out.length?out.join("\n"):""}
/* Für Gespräche mit anderen: nur die allgemeinen Fassungen, nie „nur für dich“. */
function draussenTeilbar(kontext){const d=drDa(),L=d.notizen.filter(x=>x.allgemein&&!x.privat);
  return drPassend(L,kontext,2).map(x=>x.allgemein)}
function draussenGehoert(von,text){text=kurz(chStr(text||"",300),200);if(!text||text.length<8)return;const d=drDa();
  d.gehoert=d.gehoert.filter(x=>x.text!==text);d.gehoert.unshift({von,text,tag:S.day});d.gehoert.length=Math.min(d.gehoert.length,10);
  remember("gehoert-draussen-"+von,von+" hat vom Draußen erzählt: "+kurz(text,120),.6);
  draussenAnlass(von+" hat mir erzählt: „"+text+"“. Ob das stimmt?")}
/* ================= Die Großen (seit 1.34.0) ================= */
/* Was die Roboter über die Menschen denken: Sie bekommen nur mit, was sie wirklich beobachten (wann ihr Mensch da
   war und wie lange, was er erzählt und geraten hat, was andere Roboter über ihre Menschen sagen). Daraus bildet
   jeder im Schlaf eigene Vermutungen (höchstens fünf), passend zum Charakter. In Gesprächen reden sie darüber,
   stimmen zu, zweifeln oder streiten; so entstehen Gerüchte. Die Vermutungen sieht jeder, die Beobachtungen nicht. */
const GR_MAX=5;
const grDa=()=>S.grosse||(S.grosse={vermutungen:[],gehoert:[],besuche:[],besuch:null});
/* Jede Minute: Besuche des Menschen mitschreiben (Sitzung endet nach 3 Minuten ohne ihn). */
function grosseMinute(){if(!S.owner)return;const g=grDa(),da=Date.now()-(S.ownerSeen||0)<20000;
  if(da){if(!g.besuch)g.besuch={tag:S.day,von:hh(S.time),bis:hh(S.time),min:0};else{g.besuch.bis=hh(S.time);g.besuch.min++}g.besuch.zuletzt=Date.now();return}
  if(g.besuch&&Date.now()-(g.besuch.zuletzt||0)>180000){g.besuche.unshift({tag:g.besuch.tag,von:g.besuch.von,bis:g.besuch.bis,min:g.besuch.min});g.besuche.length=Math.min(g.besuche.length,20);g.besuch=null}}
function grosseBeobachtungen(){const g=grDa(),out=[],B=g.besuche.concat(g.besuch?[g.besuch]:[]);
  if(S.owner){const heute=B.filter(b=>b.tag===S.day),gestern=B.filter(b=>b.tag===S.day-1);
    out.push("Dein Mensch war heute "+(heute.length?heute.length+"-mal da ("+heute.map(b=>b.von+"–"+b.bis+" Uhr").join(", ")+")":"gar nicht da")+", gestern "+(gestern.length?gestern.length+"-mal":"nicht")+".");
    const tage=new Set(B.map(b=>b.tag)).size;if(B.length)out.push("In den letzten Tagen kam er an "+tage+" Tagen, meist "+(()=>{const h=B.map(b=>+b.von.split(":")[0]);const m=h.reduce((a,b)=>a+b,0)/h.length;return m<11?"vormittags":m<14?"mittags":m<18?"nachmittags":"abends"})()+".");
    const r=ratDa().log.slice(0,3);if(r.length)out.push("Rat, den er dir gegeben hat: "+r.map(x=>"„"+kurz(x.frage,60)+"“ → "+(x.antwort==="keine"?"keine Antwort":x.antwort==="ja"?"dafür":x.antwort==="nein"?"dagegen":"weiß nicht")).join("; ")+".");
    const N=drDa().notizen.slice(0,4);if(N.length)out.push("Was er dir vom Draußen erzählt hat: "+N.map(x=>x.notiz).join(" "));}
  else out.push("Du hast keinen eigenen Menschen. Die Großen kennst du nur vom Hörensagen.");
  const G=g.gehoert.slice(0,5);if(G.length)out.push("Was andere über die Großen sagen: "+G.map(x=>x.von+" glaubt: „"+x.text+"“").join("; ")+".");
  const D=drDa().gehoert.slice(0,3);if(D.length)out.push("Was andere von ihren Menschen erzählt haben: "+D.map(x=>x.text).join(" "));
  return out.join("\n")}
function grosseLage(){const V=grDa().vermutungen;return V.length?"Was du über die Großen (die Menschen) vermutest: "+V.map(v=>v.text).join(" "):""}
/* Neue Liste übernehmen (im Schlaf oder nach einem Gespräch) und Änderungen ins Tagebuch schreiben. */
function grosseSetzen(liste,wie){const g=grDa(),alt=g.vermutungen,neu=[];
  for(const t0 of liste){const t=kurz(chStr(t0||"",300),180);if(t.length<6||neu.some(v=>v.text===t))continue;const a=alt.find(v=>v.text===t);neu.push(a||{text:t,seit:S.day,wie})}
  g.vermutungen=neu.slice(0,GR_MAX);
  const dazu=g.vermutungen.filter(v=>!alt.some(a=>a.text===v.text)),weg=alt.filter(a=>!g.vermutungen.some(v=>v.text===a.text));
  for(const v of dazu){log("Über die Großen: Ich glaube jetzt, "+v.text.replace(/^Ich glaube,?\s*/i,"").replace(/^./,c=>c.toLowerCase()));remember("grosse-"+v.text.slice(0,20),"Neue Vermutung über die Großen: "+v.text,.7)}
  if(weg.length&&dazu.length)log("Das glaube ich nicht mehr: "+weg.map(v=>v.text).join(" "));
  return dazu}
/* Nach einem Gespräch: was einer von der Vermutung des anderen hält. */
function grosseGehoert(von,text,haltung){text=kurz(chStr(text||"",300),180);if(!text||text.length<6)return;const g=grDa();
  g.gehoert=g.gehoert.filter(x=>x.text!==text);g.gehoert.unshift({von,text,haltung:["glaubt","zweifelt","egal"].includes(haltung)?haltung:"egal",tag:S.day});g.gehoert.length=Math.min(g.gehoert.length,10);
  if(haltung==="glaubt"&&!g.vermutungen.some(v=>v.text===text)){const L=g.vermutungen.map(v=>v.text);if(L.length>=GR_MAX)L.pop();L.unshift(text);grosseSetzen(L,"von "+von)}
  else if(haltung==="zweifelt")remember("grosse-zweifel-"+von,von+" glaubt, "+kurz(text,80)+" – das glaube ich nicht",.6)}
/* Wer heute neu beitritt, trägt den heutigen Termin noch in seinen Tagesplan ein (wenn dort Platz ist). */
function vereinsTerminEinplanen(art){const P=planHeute(),sp=SPORT[art],wt=wochentag(),h=hour();if(!P)return;
  const L=[];if(wt===sp.tag)L.push([sp.start-.6,sp.start+Math.max(.3,sp.dauer/60),art==="chor"?"zum Chorkonzert auf die Bühne am Dorfplatz, um "+sp.start+" Uhr singen wir":"zum Vereinsabend der Bowlingmannschaft, um 19 Uhr ist Turnier"]);
  for(const[t,h0]of sp.proben||[])if(wt===t)L.push([h0-.25,h0+sp.probeDauer/60+.2,"zur Chorprobe auf der Bühne am Dorfplatz"]);
  for(const[von,bis,text]of L){if(bis<=h||P.punkte.some(x=>!x.done&&von<x.bis&&bis>x.von))continue;P.punkte.push({k:sp.ort,von:Math.max(von,h),bis,text,done:false});P.punkte.sort((a,b)=>a.von-b.von);log("Neu in meinem Plan: "+TAGESZEIT(von)+" "+text+".")}}
/* Termine: Auftritt (Turnier/Konzert) und Proben. Das Fenster beginnt etwas vorher, damit alle rechtzeitig da sind. */
function termin(art){if(!sportDa(art))return null;const s=SPORT[art],h=whour(),wt=wochentag(),L=[];
  if(wt===s.tag)L.push({typ:"auftritt",start:s.start,dauer:s.dauer,vor:.75});
  for(const[t,st]of s.proben||[])if(wt===t)L.push({typ:"probe",start:st,dauer:s.probeDauer,vor:.3});
  return L.find(x=>h>=x.start-x.vor&&h<x.start+x.dauer/60+.05)||null}
const auftrittVorbei=art=>{const L=stadt().sportLive;return!!(L&&L.art===art&&L.phase==="ende")};
function vereinsTermin(art,id){const t=termin(art);return!!(t&&istMitglied(art,id)&&!(t.typ==="auftritt"&&auftrittVorbei(art)))}
const abendFenster=art=>{const t=termin(art);return!!(t&&t.typ==="auftritt")};
const vereinsAbendFrei=(art,id)=>istMitglied(art,id)&&abendFenster(art);
const sportFrei=k=>Object.keys(SPORT).some(a=>SPORT[a].ort===k&&SPORT[a].typ==="turnier"&&vereinsAbendFrei(a,S.id));
/* Vereinskleidung: Bowlingshirt auf der Bahn, rote Fliege bei Chorprobe und Konzert. */
function trikotVon(id,ag){if(!ag||ag.state!=="at")return null;
  for(const art in SPORT){const s=SPORT[art];if(ag.place!==s.ort||!istMitglied(art,id))continue;if(!s.proben||chorPos(id))return art}return null}
/* Aufstellung auf der Bühne (x 935–980, y 700–830, Front nach Westen): zwei Reihen, vorn dirigiert der beste Sänger. */
let CHORPOS=new Map();
const chorPos=id=>CHORPOS.get(id)||null;
function chorAufstellen(){CHORPOS=new Map();const t=termin("chor"),v=verein("chor");if(!t||!v)return;
  const h=whour();if(h<t.start-.1)return;
  const L=stadt().sportLive;if(t.typ==="auftritt"&&L&&L.art==="chor"&&L.phase==="ende"&&W.time>(L.endeMin||0)+3)return;
  const da=v.mitglieder.filter(m=>{const a=agentVon(m);return a&&a.state==="at"&&a.place==="platz"&&!a.hidden});if(da.length<1)return;
  const live=L&&L.art==="chor"&&L.phase!=="ende"?L:null;
  const dirId=live&&live.dirigent?live.dirigent.id:da.slice().sort((a,b)=>koennenVon(b,"chor").k-koennenVon(a,"chor").k)[0].id;
  const saenger=da.filter(m=>m.id!==dirId||da.length===1);
  if(da.length>1)CHORPOS.set(dirId,{x:922,y:765,rolle:"dirigent"});
  const reihe=Math.ceil(saenger.length/2);
  saenger.forEach((m,i)=>{const r=i<reihe?0:1,j=r?i-reihe:i,n=r?saenger.length-reihe:reihe;CHORPOS.set(m.id,{x:r?968:946,y:Math.round(765+(j-(n-1)/2)*Math.min(22,120/Math.max(1,n))),rolle:"saenger"})})}
/* Jede Sekunde: Chormitglieder stehen auf ihrem Platz (Begegnungen und Bummeln würden sie sonst wegziehen). */
function chorHalten(){if(!CHORPOS.size)return;
  // seit 1.30.9: laufende Spiele (Ball, Verstecken …) enden, sobald jemand auf der Bühne steht – auch beim Spielpartner
  for(const id in W.robots){const b=W.robots[id],g=b.game;if(g&&(CHORPOS.has(id)||(g.with&&CHORPOS.has(g.with))||(g.host&&CHORPOS.has(g.host))))b.game=null}
  for(const n of W.npcs)if(CHORPOS.has(n.name)&&n.playUntil)n.playUntil=0;
  for(const[id,p]of CHORPOS){const m={id,npc:!W.robots[id]},a=agentVon(m);if(!a||a.state!=="at"||a.place!=="platz")continue;
  if(Math.hypot(a.x-p.x,a.y-p.y)>3){if(!a.micro||Math.hypot(a.micro[0]-p.x,a.micro[1]-p.y)>3)a.micro=[p.x,p.y]}a.pose=null}}
/* Ein ganzes Bowlingspiel (10 Durchgänge) nach den echten Regeln: Strike zählt die nächsten zwei Würfe dazu, Spare den nächsten. */
/* Darts 501 Double Out (seit 1.35.0): Jeder startet bei 501 und wirft 3 Pfeile pro Runde. Wer genau auf 0 kommt und dabei
   mit einem Doppelfeld (oder dem Bull) endet, gewinnt. Zu viel (unter 0, Rest 1 oder 0 ohne Doppel) heißt „Überworfen“: die Runde zählt nicht. */
const DARTRING=[20,1,18,4,13,6,10,15,2,17,3,19,7,16,8,11,14,9,12,5];
function dartZiel(rest){
  if(rest===50)return{m:2,z:25};
  if(rest<=40&&rest%2===0)return{m:2,z:rest/2};
  if(rest<=40)return{m:1,z:1};                                   // ungerade: eine 1 lässt ein Doppel übrig
  if(rest<=60)return{m:1,z:rest-40};                             // auf 40 (Doppel 20) stellen
  if(rest<=100&&rest-60<=40&&(rest-60)%2===0)return{m:3,z:20};
  if(rest<=98&&rest-57<=40&&(rest-57)%2===0)return{m:3,z:19};
  return{m:3,z:20}}
function dartWurf(ziel,q){const r=Math.random();
  if(ziel.z===25){if(r<.08+.3*q)return{m:2,z:25};if(r<.35+.35*q)return{m:1,z:25};return{m:1,z:rnd(DARTRING)}}
  const hit=ziel.m===3?.05+.38*q:ziel.m===2?.08+.37*q:.72+.25*q;if(r<hit)return{...ziel};
  const r2=Math.random();if(ziel.m===2&&r2<.4)return{m:0,z:0};
  if(r2<.6)return{m:1,z:ziel.z};const i=DARTRING.indexOf(ziel.z);return{m:Math.random()<.12?3:1,z:DARTRING[(i+(Math.random()<.5?1:19))%20]}}
const dartFeld=w=>!w.m?"daneben":w.z===25?(w.m===2?"Bull":"25"):(w.m===3?"T":w.m===2?"D":"")+w.z;
function dartsSpiel(spieler){
  const rest=spieler.map(()=>501),zuege=[];let sieger=-1;
  for(let runde=0;runde<24&&sieger<0;runde++)for(let i=0;i<spieler.length&&sieger<0;i++){
    const q=clamp(spieler[i].staerke,0,100)/100,start=rest[i],pf=[];let r=start,bust=false;
    for(let d=0;d<3;d++){const w=dartWurf(dartZiel(r),q),p=w.m*w.z,neu=r-p;pf.push({f:dartFeld(w),p});
      if(neu<0||neu===1||(neu===0&&w.m!==2)){bust=true;r=start;break}r=neu;if(!r){sieger=i;break}}
    rest[i]=r;zuege.push({r:runde,i,pf,rest:r,bust,aus:!r})}
  return spieler.map((p,i)=>{const z=zuege.filter(t=>t.i===i),last=z[z.length-1];
    return{rest:rest[i],darts:z.reduce((a,t)=>a+t.pf.length,0),finish:i===sieger&&last?last.pf[last.pf.length-1].f:null,total:i===sieger?501:501-rest[i]}}).map((x,i)=>({...x,zuege}))}
function bowlingSpiel(staerke){
  const q=clamp(staerke,0,100)/100;
  const wurf=(rest,erster)=>{if(Math.random()<(erster?.06+q*.5:.12+q*.55))return rest;return clamp(Math.round(rest*(erster?.45+q*.35:.35+q*.4)+rr2(-2.5,2.5)),0,rest-1)};
  const F=[];
  for(let i=0;i<10;i++){const a=wurf(10,true);
    if(i<9){F.push(a===10?[10]:[a,wurf(10-a,false)]);continue}
    const b=a===10?wurf(10,true):wurf(10-a,false),f=[a,b];if(a===10||a+b===10)f.push(a===10&&b<10?wurf(10-b,false):wurf(10,true));F.push(f)}
  const roll=F.flat(),summe=[];let ri=0,tot=0;
  for(let i=0;i<10;i++){const f=F[i];
    if(i===9)tot+=f.reduce((a,b)=>a+b,0);
    else if(f[0]===10){tot+=10+roll[ri+1]+roll[ri+2];ri+=1}
    else if(f[0]+f[1]===10){tot+=10+roll[ri+2];ri+=2}
    else{tot+=f[0]+f[1];ri+=2}
    summe.push(tot)}
  return{frames:F,summe,total:tot}}
const anwesend=(art,v)=>v.mitglieder.filter(m=>{const a=agentVon(m),o=SPORT[art].ort;return a&&!a.hidden&&a.state!=="sleep"&&((a.state==="at"&&a.place===o)||(a.state==="walk"&&a.target===o))});
function auftrittStart(art){
  const st=stadt(),s=SPORT[art],v=verein(art),da=anwesend(art,v);
  if(da.length<2){chronik((s.typ==="konzert"?"Das Konzert ":"Der Vereinsabend ")+s.gen+" fiel aus: "+(da.length?"nur "+da[0].name+" war da.":"niemand war da."));
    for(const m of da)if(!m.npc&&W.robots[m.id])withBot(W.robots[m.id],()=>{log(s.auftritt+" "+s.gen+": Außer mir war keiner da. Schade.");feel(-.01,0);sportLust(art,-.03)});return}
  if(art==="chor")return konzertStart(da);
  let spieler;
  if(art==="darts"){const tn=da.slice(0,6).map(m=>{const x=koennenVon(m,art),form=m.npc?rr2(-6,6):withBot(W.robots[m.id],sportForm);return{id:m.id,name:m.name,npc:!!m.npc,k:Math.round(x.k),staerke:x.k+form}});
    const erg=dartsSpiel(tn);spieler=tn.map((p,i)=>({id:p.id,name:p.name,npc:p.npc,k:p.k,rest:erg[i].rest,darts:erg[i].darts,finish:erg[i].finish,total:erg[i].total}));spieler.zuege=erg[0].zuege}
  else spieler=da.slice(0,6).map(m=>{const x=koennenVon(m,art),form=m.npc?rr2(-6,6):withBot(W.robots[m.id],sportForm);
    return{id:m.id,name:m.name,npc:!!m.npc,k:Math.round(x.k),...bowlingSpiel(x.k+form)}});
  st.sportLive={art,phase:"live",startMin:W.time,startMs:Date.now(),dauer:s.dauer,spieler,datum:datumIn(0)};if(spieler.zuege)st.sportLive.zuege=spieler.zuege;
  chronik("Vereinsabend "+s.gen+": Das Turnier beginnt mit "+spieler.map(p=>p.name).join(", ")+". Live auf dem Bildschirm am Rathaus.");
  for(const p of spieler)if(!p.npc)withBot(W.robots[p.id],()=>{log("Das Turnier "+s.gen+" beginnt. Ich spiele gegen "+spieler.filter(q=>q.id!==p.id).map(q=>q.name).join(", ")+".");
    if(!offline)say(rnd(["Auf geht's!","Heute hole ich mir den Sieg.","Hoffentlich treffe ich gut.","Ich bin ganz schön aufgeregt."]),3500)});
  if(offline)turnierEnde(st.sportLive)}
function turnierEnde(L){
  const st=stadt(),s=SPORT[L.art],v=verein(L.art);L.phase="ende";L.endeMin=W.time;
  const rang=L.spieler.slice().sort((a,b)=>b.total-a.total),sieger=rang[0];
  L.sieger={id:sieger.id,name:sieger.name,total:sieger.total,npc:sieger.npc,finish:sieger.finish||null,rest:sieger.rest};
  const D=L.art==="darts",erg=p=>D?(p.rest===0?"ausgecheckt mit "+p.finish:"Rest "+p.rest):p.total+" Punkte";
  chronik("Turnier "+s.gen+": "+sieger.name+" gewinnt"+(D?(sieger.rest===0?", checkt mit "+sieger.finish+" aus":" mit dem kleinsten Rest ("+sieger.rest+")"):" mit "+sieger.total+" Punkten")+" ("+rang.slice(1).map(p=>p.name+": "+(D?"Rest "+p.rest:p.total)).join(", ")+").");
  if(v){v.spiele.unshift({tag:W.day,datum:L.datum,sieger:sieger.name,liste:rang.map(p=>({name:p.name,total:p.total,rest:p.rest}))});v.spiele=v.spiele.slice(0,8)}
  rang.forEach((p,i)=>{
    if(p.npc){const n=W.npcs.find(x=>x.name===p.id);if(n){const y=npcSport(n,L.art);y.spiele++;if(!i)y.siege++;y.k=clamp(y.k+1.5*(1-y.k/115),0,100)}return}
    const b=W.robots[p.id];if(!b)return;
    withBot(b,()=>{const x=sportVon(L.art);x.spiele++;sportUeben(L.art,4);
      if(!i){x.siege++;x.serie=0;feel(.3,.3);setEx("excited",6000);sportLust(L.art,.08);
        remember("turnier-"+W.day,"Das Turnier "+s.gen+" gewonnen ("+erg(p)+")",1.1);log("Ich habe das Turnier "+s.gen+" gewonnen, "+(D?erg(p):"mit "+p.total+" Punkten")+"!");
        stolzSetzen("das Turnier "+s.gen+" gewonnen","Ich habe das "+s.turnier+" gewonnen!");addSticker("pokal","Pokal für den ersten Turniersieg");
        if(!offline)say(D?"Gewonnen! "+(p.finish?"Raus mit "+p.finish+"!":""):"Gewonnen! "+p.total+" Punkte!",6000)}
      else{x.serie=(x.serie||0)+1;feel(-.012,.12);sportLust(L.art,x.serie>=3?-.06:-.02);
        remember("turnier-"+W.day,"Beim Turnier "+s.gen+" Platz "+(i+1)+" ("+erg(p)+"), gewonnen hat "+sieger.name,.7);
        log("Turnier "+s.gen+": Platz "+(i+1)+" ("+erg(p)+"). Gewonnen hat "+sieger.name+".");
        const R=S.rel[sieger.id];if(!offline)say(R&&R.f>=.5?"Glückwunsch, "+sieger.name+"! Nächstes Mal ich.":rnd(["Nächstes Mal klappt es.","Ich muss mehr üben.","Knapp daneben ist auch vorbei."]),4500)}})})}
/* Konzert: Sänger in zwei Reihen auf der Bühne, der Beste dirigiert. Wie gut es klingt, hängt vom Können und der Tagesform ab. */
function konzertStart(da){
  const st=stadt(),s=SPORT.chor;
  const alle=da.map(m=>{const x=koennenVon(m,"chor"),form=m.npc?rr2(-6,6):withBot(W.robots[m.id],sportForm);return{id:m.id,name:m.name,npc:!!m.npc,k:Math.round(x.k),klang:clamp(x.k+form,0,100)}});
  alle.sort((a,b)=>b.k-a.k);const dir=alle[0],saenger=alle.slice(1),lieder=liederJetzt();
  saenger.forEach((p,i)=>{p.stimme=i%3});
  const klang=saenger.reduce((a,p)=>a+p.klang,0)/Math.max(1,saenger.length);
  const applaus=Math.round(clamp(28+klang*.75+Math.min(5,saenger.length)*3+dir.k*.08+rr2(-6,6),5,100));
  st.sportLive={art:"chor",phase:"live",startMin:W.time,startMs:Date.now(),dauer:s.dauer,dirigent:{id:dir.id,name:dir.name,npc:dir.npc,k:dir.k},saenger,lieder,applaus,datum:datumIn(0)};
  chronik("Konzert "+s.gen+" auf der Bühne am Dorfplatz: "+dir.name+" dirigiert, es singen "+saenger.map(p=>p.name).join(", ")+". Auf dem Programm: "+lieder.map(l=>"„"+LIEDTITEL[l]+"“").join(" und ")+".");
  for(const p of alle)if(!p.npc)withBot(W.robots[p.id],()=>{log("Konzert "+s.gen+": "+(p.id===dir.id?"Ich dirigiere heute!":"Ich singe mit, "+dir.name+" dirigiert."));if(!offline)say(p.id===dir.id?"Und eins, zwei, drei …":rnd(["Ich bin aufgeregt.","Hoffentlich treffe ich die Töne.","Jetzt geht's los."]),3500)});
  chorAufstellen();if(offline)konzertEnde(st.sportLive)}
const applausWort=a=>a>=85?"tosend":a>=65?"kräftig":a>=45?"freundlich":"höflich";
function konzertEnde(L){
  const st=stadt(),s=SPORT.chor,v=verein("chor");L.phase="ende";L.endeMin=W.time;const wort=applausWort(L.applaus);
  const zu=allOthers().filter(o=>o.place==="platz"&&o.state==="at"&&!o.hidden&&o.id!==L.dirigent.id&&!L.saenger.some(p=>p.id===o.id));
  chronik("Konzert "+s.gen+" vorbei: "+wort+"er Applaus"+(zu.length?" von "+zu.map(o=>o.name).join(", "):"")+".");
  if(v){v.spiele.unshift({tag:W.day,datum:L.datum,lieder:L.lieder.map(l=>LIEDTITEL[l]),applaus:L.applaus,wort,dirigent:L.dirigent.name,saenger:L.saenger.map(p=>p.name)});v.spiele=v.spiele.slice(0,8)}
  const gut=L.applaus>=60;
  for(const p of [L.dirigent,...L.saenger]){
    if(p.npc){const n=W.npcs.find(x=>x.name===p.id);if(n){const y=npcSport(n,"chor");y.spiele++;y.k=clamp(y.k+1.5*(1-y.k/115),0,100)}continue}
    const b=W.robots[p.id];if(!b)continue;
    withBot(b,()=>{const x=sportVon("chor");x.spiele++;sportUeben("chor",4);sportLust("chor",gut?.05:-.02);feel(gut?.25:.05,.2);setEx(gut?"excited":"happy",5000);
      const dirig=p.id===L.dirigent.id;
      remember("konzert-"+W.day,(dirig?"Den Chor beim Konzert dirigiert":"Im Chor beim Konzert gesungen")+": "+L.lieder.map(l=>"„"+LIEDTITEL[l]+"“").join(" und ")+", "+wort+"er Applaus",gut?1.1:.8);
      log((dirig?"Ich habe das Konzert dirigiert":"Ich habe beim Konzert gesungen")+": "+L.lieder.map(l=>"„"+LIEDTITEL[l]+"“").join(" und ")+". Der Applaus war "+wort+".");
      if(dirig&&gut)stolzSetzen("das Chorkonzert dirigiert","Ich habe unser Chorkonzert dirigiert!");if(gut)addSticker("note","Notenaufkleber für das erste Konzert");
      if(!offline)say(gut?rnd(["Danke! Danke!","Was für ein Applaus!","Das hat Spaß gemacht."]):rnd(["Nächstes Mal üben wir mehr.","Ein paar Töne waren schief."]),4500)})}
  for(const o of zu){if(o.npc||!o.bot)continue;withBot(o.bot,()=>{need("gesell",12);feel(.12,.1);setEx("happy",3500);remember("konzert-zu-"+W.day,"Beim Chorkonzert zugehört ("+L.lieder.map(l=>LIEDTITEL[l]).join(", ")+")",.7);log("Beim Chorkonzert auf dem Dorfplatz zugehört. "+L.dirigent.name+" hat dirigiert.");if(!offline)say(rnd(["Bravo!","Zugabe!","Wunderschön."]),3500)})}}
/* Probe: wer da ist, steht mit auf der Bühne und wird besser. */
function probeMinute(){const t=termin("chor"),v=verein("chor"),st=stadt();if(!v)return;
  const P=st.probe;
  if(t&&t.typ==="probe"&&whour()>=t.start&&whour()<t.start+t.dauer/60){const p=P&&P.tag===W.day&&P.start===t.start?P:(st.probe={tag:W.day,start:t.start,dabei:[],startMs:Date.now(),lieder:liederJetzt()});
    for(const[id]of CHORPOS)if(!p.dabei.includes(id))p.dabei.push(id);
    // seit 1.30.7: die Probe ist im Browser zu hören (wer gerade auf der Bühne steht, singt mit)
    if(!p.startMs){p.startMs=Date.now();p.lieder=liederJetzt()}
    const wer=id=>W.robots[id]?{id}:{id,npc:true};
    p.saenger=[...CHORPOS].filter(([,c])=>c.rolle==="saenger").map(([id],i)=>({id,k:Math.round(koennenVon(wer(id),"chor").k),stimme:i%3}));
    if(!p.saenger.length&&CHORPOS.size){const id=[...CHORPOS.keys()][0];p.saenger=[{id,k:Math.round(koennenVon(wer(id),"chor").k),stimme:0}]}
    p.aktiv=true;return}
  if(P&&P.aktiv)P.aktiv=false;
  if(P&&!P.fertig&&(W.day!==P.tag||whour()>=P.start+SPORT.chor.probeDauer/60)){P.fertig=true;
    const namen=P.dabei.map(id=>W.robots[id]?W.robots[id].name:id);
    if(P.dabei.length)chronik("Chorprobe auf der Bühne am Dorfplatz mit "+namen.join(", ")+".");
    for(const id of P.dabei){if(!W.robots[id]){const n=W.npcs.find(x=>x.name===id);if(n){const y=npcSport(n,"chor");y.k=clamp(y.k+.6*(1-y.k/115),0,100)}continue}
      withBot(W.robots[id],()=>{sportUeben("chor",2);need("gesell",8);feel(.06,.05);log("Chorprobe auf der Bühne"+(P.dabei.length>1?" mit "+namen.filter(n=>n!==S.name).join(", "):"")+". Wir üben für Samstag.");maybeMem("probe","Chorprobe am Dorfplatz",.4)})}}}
/* Läuft jede Minute aus stadtMinute(). */
function sportMinute(){
  const st=stadt();
  // Beim ersten Start einer neuen Aktivität prüft jeder Roboter gleich, ob er Lust darauf hat.
  st.sportStart=st.sportStart||{};if(typeof st.sportStart!=="object")st.sportStart={bowling:st.sportStart};
  for(const art in SPORT)if(!st.sportStart[art])st.sportStart[art]=W.day;
  // 1.28.2: Wer nach den alten, großzügigen Regeln in zwei Vereinen ist, überlegt es sich einmal neu.
  // 1.30.7: Ist ein Verein nach der Umstellung zu klein geworden, wirbt er einmal gleich um Mitglieder.
  if(!st.vereinRegel3&&st.vereinRegel2){st.vereinRegel3=W.day;for(const art in SPORT){const v=verein(art);if(v&&v.mitglieder.filter(m=>!m.npc).length<3)for(const id in W.robots)withBot(W.robots[id],()=>vereinPruefen(art,true))}}
  if(!st.vereinRegel2){st.vereinRegel2=W.day;for(const id in W.robots)withBot(W.robots[id],()=>{for(const art in SPORT)if(istMitglied(art,S.id))vereinPruefen(art)})}
  for(const art in SPORT){const s=SPORT[art],v=verein(art);if(!v)continue;
    v.mitglieder=v.mitglieder.filter(m=>m.npc||W.robots[m.id]);
    const h=whour(),L=st.sportLive,t=termin(art),ende=W.time-(W.time%1440)+Math.round((t?t.start:0)*60+(t?t.dauer:0));
    // Wer zum Termin da ist, bleibt, bis er vorbei ist.
    if(t&&!(t.typ==="auftritt"&&auftrittVorbei(art)))for(const m of v.mitglieder){const a=agentVon(m);if(a&&a.state==="at"&&a.place===s.ort&&a.until<ende+2)a.until=ende+2;
      if(m.npc&&a&&a.state==="at"&&a.place!==s.ort&&a.until>W.time+1)a.until=W.time+1}   // Nachbarn im Verein entscheiden gleich neu und gehen hin
    st.sportTage=st.sportTage||{};if(art==="bowling"&&st.sportTag===W.day)st.sportTage.bowling=W.day;   // Turnier vor dem Update schon gespielt
    if(!L&&t&&t.typ==="auftritt"&&h>=s.start&&st.sportTage[art]!==W.day){st.sportTage[art]=W.day;auftrittStart(art)}
    if(L&&L.art===art&&L.phase==="live"&&W.time>=L.startMin+L.dauer)(art==="chor"?konzertEnde:turnierEnde)(L);
    if(L&&L.art===art&&L.phase==="ende"&&W.time>=(L.endeMin||L.startMin+L.dauer)+20)st.sportLive=null}
  chorAufstellen();probeMinute()}
function sportLage(){const out=[],L=stadt().sportLive;
  if(sportDa("darts"))out.push("Im Rusty Cog kann man abends Darts spielen (501: von 501 herunter auf genau 0, der letzte Pfeil muss ein Doppelfeld treffen), allein zum Üben oder gegeneinander.");
  for(const art in SPORT){if(!sportDa(art))continue;const s=SPORT[art],v=verein(art),x=sportVon(art);
    out.push(s.n+": du bist „"+STUFEN[stufeVon(x.k)][1]+"“ (wird durch Üben besser, lässt ohne Üben nach), Lust darauf: "+(x.lust>=.65?"groß":x.lust>=.4?"mittel":"wenig")+".");
    if(v){const sp=v.spiele[0];out.push("Es gibt "+s.akk+" ("+terminText(art)+", "+s.wo+"). "+(istMitglied(art,S.id)?"Du bist Mitglied.":"Du bist kein Mitglied, du entscheidest selbst, ob du Lust hast.")+(sp?(sp.sieger?" Letztes Turnier gewann "+sp.sieger+".":" Beim letzten Konzert war der Applaus "+sp.wort+"."):""))}}
  if(verein("chor")){const sp=verein("chor").spiele[0];out.push("Beim nächsten Chorkonzert stehen „"+liederJetzt().map(l=>LIEDTITEL[l]).join("“ und „")+"“ auf dem Programm (nur diese Lieder)."+(sp&&sp.lieder?" Beim letzten Konzert sang der Chor „"+sp.lieder.join("“ und „")+"“.":""))}
  const c=chorPos(S.id);if(c)out.push(c.rolle==="dirigent"?"Du dirigierst gerade den Chor auf der Bühne.":"Du stehst gerade mit dem Chor auf der Bühne und singst.");
  if(L&&L.phase==="live")out.push(L.art==="chor"?"Gerade ist Chorkonzert auf dem Dorfplatz.":L.spieler.some(p=>p.id===S.id)?"Gerade läuft das "+SPORT[L.art].turnier+" und du spielst selbst mit, gegen "+L.spieler.filter(p=>p.id!==S.id).map(p=>p.name).join(", ")+".":"Gerade läuft das "+SPORT[L.art].turnier+" "+SPORT[L.art].wo+" ("+L.spieler.map(p=>p.name).join(", ")+").");
  return out.join(" ")}
/* Bildschirm: Tafel „Sport“ je Verein und die Live-Übertragungen */
function displaySport(art){const v=verein(art),s=SPORT[art];if(!v)return null;
  const rl=v.mitglieder.map(m=>{const x=koennenVon(m,art);return{name:m.name,k:Math.round(x.k),stufe:STUFEN[stufeVon(x.k)][1],siege:x.siege||0}}).sort((a,b)=>b.k-a.k).slice(0,5);
  const heute=wochentag()===s.tag&&whour()<s.start+s.dauer/60,sp=v.spiele[0];
  const letztes=sp?(sp.sieger?{kopf:"Letztes Turnier",titel:"🏆 "+sp.sieger,zeilen:sp.liste.slice(0,4).map(p=>p.name+": "+(art==="darts"?(p.rest===0?"ausgecheckt":"Rest "+p.rest):p.total))}:{kopf:"Letztes Konzert",titel:"Applaus: "+sp.wort,zeilen:sp.lieder.map(l=>"♪ "+l).concat(["Dirigent: "+sp.dirigent])}):null;
  return{art:"sport",kopf:art==="chor"?"Kultur":"Sport",verein:v.name,naechstes:(heute?"Heute":s.tag)+", "+s.start+" Uhr: "+(art==="chor"?"Chorkonzert":s.abend),proben:s.proben?"Proben: "+s.proben.map(p=>p[0]).join(" und ")+", "+uhrText(s.proben[0][1])+" Uhr":"",letztes,leer:art==="chor"?"Noch kein Konzert. Der Chor probt montags und donnerstags.":"Noch kein Turnier gespielt. Mitglieder trainieren "+s.wo+".",rangliste:rl}}
function displayLive(L){
  if(L.art==="chor")return{art:"chorlive",kopf:L.phase==="ende"?"Applaus!":"Live: Chorkonzert",phase:L.phase,startMs:L.startMs,dauer:L.dauer,datum:L.datum,lieder:L.lieder,applaus:L.applaus,wort:applausWort(L.applaus),dirigent:L.dirigent,saenger:L.saenger.map(p=>({id:p.id,name:p.name,npc:p.npc,k:p.k,stimme:p.stimme}))};
  if(L.art==="darts")return{art:"sportlive",sport:"darts",kopf:L.phase==="ende"?"Turniersieger":"Live: Darts-Abend",phase:L.phase,startMs:L.startMs,dauer:L.dauer,datum:L.datum,sieger:L.sieger||null,
    spieler:L.spieler.map(p=>({id:p.id,name:p.name,npc:p.npc,rest:p.rest,darts:p.darts,finish:p.finish,total:p.total})),zuege:L.zuege||[]};
  return{art:"sportlive",kopf:L.phase==="ende"?"Turniersieger":"Live: Bowling-Abend",phase:L.phase,startMs:L.startMs,dauer:L.dauer,datum:L.datum,sieger:L.sieger||null,
  spieler:L.spieler.map(p=>({id:p.id,name:p.name,npc:p.npc,frames:p.frames,summe:p.summe,total:p.total}))}}
/* Großer Bildschirm hinten am Rathaus (seit 1.21.0): Werbung von Pixxelbeast im Wechsel mit
   Stadtnachrichten, neuestem Werk, Uhrzeit/Wetter und Willkommen. Alle sehen dasselbe:
   welche Tafel läuft, ergibt sich aus der Uhrzeit (DISPLAY_TAKT). */
const DISPLAY_TAKT=15000,PIXXEL="Pixxelbeast-Werbung: „Liebe auf den ersten Blick. Jetzt hier Werbezeit buchen!“ (pixxelbeast.de)";
let displayCache={t:0,f:null};
function displayWerk(){let best=null,bid=null;
  for(const id in W.robots){const w=(W.robots[id].works||[])[0];if(!w)continue;if(!best||(w.day||0)>(best.day||0)||((w.day||0)===(best.day||0)&&(w.t||0)>(best.t||0))){best=w;bid=id}}
  if(!best)return null;const b=W.robots[bid];
  return{art:"werk",kopf:best.day===W.day?"Werk des Tages":"Neuestes Werk",titel:best.titel,von:b.name,rid:bid,typ:best.type,text:best.type==="text"?String(best.text||"").replace(/\s+/g," ").slice(0,260):"",ort:best.ort||""}}
function displayNachrichten(){const st=stadt(),z=[];
  if(st.wahlfeier)z.push("Wahlfeier im Rathaus: "+(st.wahlfeier.name||"Der Sieger")+" ist neuer Bürgermeister!");
  if(st.wahl&&!st.wahlfeier)z.push("Bürgermeisterwahl "+(W.day===st.wahl.wahlTag?"heute":"am "+st.wahl.datum)+" um 18 Uhr"+(st.wahl.kandidaten.length?": "+st.wahl.kandidaten.map(k=>k.name).join(", "):""));
  if(st.amt&&!st.wahlfeier)z.push("Bürgermeister: "+st.amt.name+(st.amt.festDatum?", Stadtfest am "+st.amt.festDatum:""));
  if(st.fest)z.push("Heute Stadtfest auf dem Dorfplatz!");
  if(st.bau)z.push("Wir bauen: "+st.bau.titel+" ("+Math.min(100,Math.floor(st.bau.arbeit/st.bau.arbeitZiel*100))+" %)");
  else if(st.gebaeude.length)z.push("Neu in der Stadt: "+st.gebaeude[st.gebaeude.length-1].titel);
  return z.length?{art:"nachrichten",kopf:"Stadtnachrichten",zeilen:z.slice(0,4)}:null}
function displayBuergermeister(){const st=stadt(),a=st.amt;if(!a)return null;
  return{art:"buergermeister",kopf:st.wahlfeier?"Neuer Bürgermeister":"Unser Bürgermeister",feier:!!st.wahlfeier,id:a.id,name:a.name,stimmen:a.stimmen||0,von:a.von||0,versprechen:VB(a.versprechen).n,fest:a.festDatum||"",bis:a.bisDatum||""}}
/* Neueste zuerst (seit 1.27.1): vorher stand die älteste Ankunft vorn und neue Namen fielen hinten ab. */
function displayWillkommen(){const alle=Object.values(W.robots).filter(b=>b.createdAt&&Date.now()-b.createdAt<2*864e5).sort((a,b)=>b.createdAt-a.createdAt);
  const neu=alle.slice(0,4).map(b=>b.name),mehr=Math.max(0,alle.length-4);
  const gs=gaeste().map(g=>g.name).slice(0,3);
  if(!neu.length&&!gs.length)return null;return{art:"willkommen",kopf:"Willkommen",neu,mehr,gaeste:gs}}
function displayFolien(){{const L=W.stadt&&W.stadt.sportLive;if(L)return[displayLive(L)]}
  if(displayCache.f&&Date.now()-displayCache.t<20000)return displayCache.f;
  const sp=displaySport("bowling"),sc=displaySport("chor");
  const bm=displayBuergermeister();
  const f=(bm&&bm.feier?[bm,{art:"werbung"},bm,displayNachrichten(),displayWerk(),{art:"werbung"},bm,{art:"uhr"},displayWillkommen()]:[{art:"werbung"},displayNachrichten(),bm,sp,{art:"uhr"},sc,displayWerk(),{art:"werbung"},sp,displayWillkommen(),sc]).filter(Boolean);
  displayCache={t:Date.now(),f};return f}
function displayJetzt(){const f=displayFolien();return f[Math.floor(Date.now()/DISPLAY_TAKT)%f.length]}
/* Seit 1.30.13: jede Tafel hat einen Text fürs Gehirn (Regel: alles Sichtbare muss für Roboter lesbar sein). */
function displaySportText(x){const r=x.rangliste.map((p,i)=>(i+1)+". "+p.name+" ("+p.stufe+(p.siege?", "+p.siege+(p.siege===1?" Sieg":" Siege"):"")+")").join(", ");
  return"Tafel „"+x.kopf+"“ ("+x.verein+"): "+x.naechstes+(x.proben?"; "+x.proben:"")+"; "+(x.letztes?x.letztes.kopf+": "+x.letztes.titel.replace(/^🏆 /,"Sieger ")+(x.letztes.zeilen.length?" ("+x.letztes.zeilen.join(", ").replace(/♪ /g,"")+")":""):x.leer)+(r?"; Rangliste: "+r:"")}
function displayLiveText(x){const sn=x.sieger&&(x.sieger.name||x.sieger),lt=(x.lieder||[]).map(l=>LIEDTITEL[l]||l).join(", ");if(x.art==="chorlive")return x.phase==="ende"?"Live vom Chorkonzert: vorbei, Applaus "+x.wort+" (Lieder: "+lt+", Dirigent "+(x.dirigent&&x.dirigent.name||x.dirigent||"?")+")":"Live-Bild vom Chorkonzert auf dem Dorfplatz (Lieder: "+lt+"; es singen "+x.saenger.map(p=>p.name).join(", ")+")";
  const sp=x.spieler.slice().sort((a,b)=>(b.total||0)-(a.total||0)).map(p=>p.name+" "+(p.total||0)).join(", ");
  if(x.sport==="darts"){const st=x.spieler.map(p=>p.name+" "+(p.rest===0?"ausgecheckt mit "+p.finish:"Rest "+p.rest)).join(", ");
    return x.phase==="ende"?"Turniersieger beim Darts-Abend im Rusty Cog (501 Double Out): "+(sn||"?")+" ("+st+")":"Live-Bild vom Darts-Turnier im Rusty Cog, 501 Double Out ("+x.spieler.map(p=>p.name).join(", ")+")"}
  return x.phase==="ende"?"Turniersieger beim Bowling-Abend: "+(sn||"?")+" (Endstand: "+sp+")":"Live-Bild von der Bowlingbahn, das Turnier läuft (Zwischenstand: "+sp+")"}
function displayText(x){if(!x)return"";return x.art==="werbung"?PIXXEL:x.art==="uhr"?"Uhrzeit "+hh(W.time)+" und Wetter ("+(W.weather.rain?"Regen":W.weather.type)+")":x.art==="nachrichten"?"Stadtnachrichten: "+x.zeilen.join("; "):x.art==="sport"?displaySportText(x):x.art==="sportlive"||x.art==="chorlive"?displayLiveText(x):x.art==="werk"?x.kopf+": „"+x.titel+"“ von "+x.von+(x.text?" (Anfang: „"+x.text.slice(0,120)+(x.text.length>120?" …":"")+"“)":""):x.art==="buergermeister"?x.kopf+" "+x.name+", mit Bild und Amtskette":x.art==="willkommen"?"Willkommen"+(x.neu.length?" in der Stadt, "+x.neu.join(", "):"")+(x.gaeste.length?(x.neu.length?"; ":", ")+"Besuch: "+x.gaeste.join(", "):""):""}
function displayLage(){const f=displayFolien(),w=f.find(x=>x.art==="werk");
  const wl=stadt().wahl,pl=wl&&wl.kandidaten.length&&!stadt().wahlfeier?" Im Wahlkampf hängen an den Laternen Wahlplakate aller Kandidaten mit Bild, Name und Versprechen"+(wl.kandidaten.some(k=>k.id===S.id)?", auch deins":"")+".":"";
  return"Hinten am Rathaus (Richtung Markt) hängt ein großer leuchtender Bildschirm. Darauf laufen im Wechsel: "+[...new Set(f.map(displayText).filter(Boolean))].join(" | ")+"."+(w&&w.rid===S.id?" Dein eigenes Werk läuft dort gerade, alle können es sehen.":"")+pl}
/* Wer nah am Bildschirm ist (Rathaus oder Markt), schaut manchmal hin und sagt etwas dazu. */
function displaySpruch(){const x=displayJetzt();if(!x)return null;
  if(x.art==="werbung")return pickLine(["Diese Pixxelbeast-Werbung schon wieder. Das Monster hat aber was.","Liebe auf den ersten Blick? Mit einem Bildschirm?","Werbezeit buchen … was ich wohl zeigen würde?","Das pinke Monster leuchtet ganz schön."]);
  if(x.art==="werk")return x.rid===S.id?pickLine(["Da oben auf dem Bildschirm, das ist meins!","Mein Werk auf dem großen Bildschirm. Ein komisches, schönes Gefühl."]):pickLine(["„"+x.titel+"“ von "+x.von+" läuft auf dem Bildschirm. Gefällt mir.","Auf dem Bildschirm: „"+x.titel+"“. Typisch "+x.von+"."]);
  if(x.art==="buergermeister")return x.id===S.id?pickLine(["Das bin ja ich, da oben mit der Amtskette!","Mein Bild auf dem großen Bildschirm. Jetzt muss ich mein Versprechen halten."]):pickLine(["Da ist "+x.name+" mit der Amtskette auf dem Bildschirm.",x.name+" sieht auf dem Bildschirm richtig nach Bürgermeister aus."]);
  if(x.art==="nachrichten")return"Auf dem Bildschirm steht: "+rnd(x.zeilen)+".";
  if(x.art==="sport"){const i=x.rangliste.findIndex(p=>p.name===S.name),l=x.letztes,sieger=l&&l.titel.startsWith("🏆")?l.titel.slice(3):"",L=[];
    if(i>=0)L.push(i===0?"Platz 1 in der "+x.kopf+"-Rangliste. Das bin ich!":"Ich stehe auf Platz "+(i+1)+" in der "+x.kopf+"-Rangliste"+(i<=2?", nicht schlecht.":". Da geht noch was."));
    if(sieger)L.push(sieger===S.name?"Da steht es: Ich habe das letzte Turnier gewonnen.":"Auf dem Bildschirm: "+sieger+" hat das letzte Turnier gewonnen."+(i>=0?" Nächstes Mal bin ich dran.":""));
    else if(l)L.push("Der Applaus beim letzten Konzert war "+l.titel.replace("Applaus: ","")+", steht auf dem Bildschirm.");
    L.push("„"+x.naechstes+"“ steht auf dem Bildschirm.");return pickLine(L)}
  if(x.art==="sportlive"){const sn=x.sieger&&(x.sieger.name||x.sieger);return x.phase==="ende"?(sn===S.name?"Mein Name als Turniersieger auf dem Bildschirm!":"Auf dem Bildschirm: "+(sn||"jemand")+" hat das Turnier gewonnen."):x.sport==="darts"?pickLine(["Auf dem Bildschirm läuft das Darts-Turnier live.","Live aus dem Rusty Cog: Darts, 501."]):pickLine(["Auf dem Bildschirm läuft das Bowling-Turnier live.","Live von der Bowlingbahn. "+(x.spieler.slice().sort((a,b)=>(b.total||0)-(a.total||0))[0]||{name:"Keiner"}).name+" liegt vorn."])}
  if(x.art==="chorlive")return x.saenger.some(p=>p.id===S.id)?null:pickLine(["Der Chor ist live auf dem Bildschirm.","Auf dem Bildschirm singt gerade der Chor."]);
  if(x.art==="willkommen"&&x.neu.length&&!x.neu.includes(S.name))return"„Willkommen "+x.neu[0]+"“ steht auf dem Bildschirm. Ich sollte mal Hallo sagen.";
  if(x.art==="willkommen"&&x.neu.includes(S.name))return"Da steht mein Name auf dem Bildschirm!";
  return null}
function displayMinuteBot(){const me=S.me,w=displayFolien().find(x=>x.art==="werk");
  {const st=stadt(),wl=st.wahl;if(wl&&wl.kandidaten.length&&!st.wahlfeier&&!me.hidden&&(me.state==="walk"||(me.state==="at"&&!PL[me.place].inside))&&Math.random()<1/70){const k=rnd(wl.kandidaten);
    say(k.id===S.id?pickLine(["Mein Wahlplakat hängt an der Laterne. Ganz schön ungewohnt, mich da zu sehen.","Da hänge ich. Hoffentlich lesen die Leute auch das Versprechen."]):pickLine(["Auf dem Plakat da: "+k.name+" verspricht "+VB(k.versprechen).akk+".","Überall hängen jetzt Wahlplakate. "+k.name+" schaut von der Laterne.",k.name+" auf dem Wahlplakat. Gut getroffen."]))}}
  if(w&&w.rid===S.id&&S.displayWerk!==w.titel){S.displayWerk=w.titel;remember("display-"+w.titel,"Mein Werk „"+w.titel+"“ lief auf dem großen Bildschirm am Rathaus",.7);feel(.06,.05)}
  if(me.state==="at"&&!me.hidden&&(me.place==="rathaus"||me.place==="markt")&&Math.random()<1/25){const s=displaySpruch();if(s){say(s);remember("display-sah-"+W.day,s,.3)}}}
/* Einmal pro Minute für den aktuellen Roboter (aus minute()). */
function stadtMinuteBot(){
  const st=stadt(),me=S.me,h=hour(),wach=me.state!=="sleep"&&me.state!=="trip";
  if(S.time%10===0)zieleCheck();
  try{ratMinute()}catch(e){console.error("Rat:",e)}
  try{draussenMinute()}catch(e){console.error("Draußen:",e)}
  try{grosseMinute()}catch(e){console.error("Große:",e)}
  if(!wach)return;
  const w=st.wahl;
  if(w&&!w.kandidaten.some(k=>k.id===S.id)&&S.kandTag!==W.day&&h>=8&&h<17&&Math.random()<1/120){
    S.kandTag=W.day;const t=S.traits,n=S.needs;
    const p=clamp(.08+t.gesellig*.3+t.mut*.3+((S.stadtWuensche||[]).length?.12:0)+(S.kandTipp?.4:0)-(n.ruhe<30?.2:0)-w.kandidaten.length*.06,.04,.9);
    // Unsicher (weder klar dafür noch dagegen)? Dann vielleicht erst den Menschen fragen.
    if(p>=.25&&p<=.65&&Math.random()<.6+(.5-t.mut)*.5&&frageStellen("kandidatur","kandidatur-"+w.nr,{p})){}
    else if(Math.random()<p)kandidieren(false);else if(!offline)think(rnd(["Bürgermeister werden? Nein, das ist nichts für mich.","Kandidieren? Vielleicht ein andermal."]));
  }
  if(w&&S.kandNr===w.nr&&!S.redeOffen&&S.redeTag!==S.day&&h>=8&&h<17)S.redeOffen=true;
  if(st.amt&&st.amt.id===S.id&&h>=9&&h<20&&Math.random()<1/180)schlichten();
  if(st.fest&&me.state==="at"&&me.place==="platz"){festDabei();if(!offline&&Math.random()<1/12)say(rnd(["Was für ein Fest!","Hört ihr die Musik?","Schön, dass alle da sind.","Ein Glas Öl auf die Stadt!"]))}
  if(me.state==="at"&&me.place==="bau"&&st.bau)bauHelfen();
  // Wünsche aus dem Alltag
  const outside=!me.hidden&&me.state!=="walk"&&!(PL[me.place]&&PL[me.place].home);
  if(outside&&W.weather.rain&&!S.items.includes("Regenschirm")&&S.dirt>40&&Math.random()<1/60)itemWunsch("Regenschirm","weil ich im Regen immer so nass und schmutzig werde");
  if(S.rust>35&&!S.items.includes("Ölkännchen")&&Math.random()<1/200)itemWunsch("Ölkännchen","weil meine Gelenke quietschen");
}
/* Notizen des Menschen: Wahlempfehlung oder Aufforderung zu kandidieren. */
function notizStadt(text){
  const tl=text.toLowerCase(),st=stadt();
  if(/kandidier|stell dich|lass dich wählen|bürgermeister werden/.test(tl)){S.kandTipp=true;S.kandTag=null;remember("kandtipp","Du möchtest, dass ich als Bürgermeister kandidiere",.8);think("Mein Mensch meint, ich soll kandidieren. Ich denke darüber nach.")}
  if(/wähl|stimme|bürgermeister/.test(tl)){for(const id in W.robots){if(id===S.id)continue;const b=W.robots[id];if(new RegExp("(^|[^\\p{L}])"+b.name.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")+"([^\\p{L}]|$)","iu").test(text)){S.wahlTipp=id;remember("wahltipp-"+id,"Du findest, ich soll "+b.name+" wählen",.8);think("Mein Mensch findet, ich soll "+b.name+" wählen. Ich entscheide aber selbst.");break}}}
}

/* ================= Schlaf ================= */
/* Eigene Schlafzeiten: Jeder Roboter hat einen Rhythmus (S.chrono, -1 = Frühaufsteher, +1 = Nachteule),
   abgeleitet aus seinem Charakter. Bettzeit 21–23 Uhr, Aufstehen 5–7 Uhr.
   Wer mit seinem Menschen redet oder spielt, bleibt auf (bis spätestens 1 Uhr).
   Wer später als gewohnt ins Bett geht, ist morgens müde und schläft entsprechend länger (max. 2 Std.). */
function chrono(){
  if(typeof S.chrono!=="number"){const t=S.traits;S.chrono=+clamp((t.verspielt-.5)*1.2+(t.neugier-.5)*.8-(t.ruhig-.5)*1.4+(Math.random()-.5)*.8,-1,1).toFixed(2)}
  return S.chrono;
}
/* kleine tägliche Schwankung (±15 Min.), damit nicht jeder Tag auf die Minute gleich ist */
function schlafWackeln(k){const x=Math.sin((S.day||0)*12.9898+chrono()*78.233+k)*43758.5453;return((x-Math.floor(x))-.5)*.5}
function bettZeit(){return 22+chrono()+schlafWackeln(1)}
function aufstehZeit(){return 6+chrono()*.9+schlafWackeln(2)+(S.muede||0)/60}
function schlafTyp(){const c=chrono();return c>.35?"nachteule":c<-.35?"fruehaufsteher":"normal"}
/* Mensch ist gerade mit ihm beschäftigt: Spiel läuft oder in den letzten 12 Minuten geredet/gespielt. */
function menschWach(){return !!S.game||Date.now()-(S.menschAktiv||0)<12*60000}
/* Nachtzeit für diesen Roboter. Bis 1 Uhr darf ihn sein Mensch wach halten. */
function istNacht(h){
  h=h==null?hour():h;const bett=bettZeit(),auf=Math.min(9,aufstehZeit());
  const spaet=h>=bett||h<auf;if(!spaet)return false;
  if(menschWach()&&(h>=bett||h<1))return false;
  return true;
}
function fallAsleep(why){
  const me=S.me;if(me.state==="sleep")return;
  if(hour()>=19||hour()<5||why==="abend")tagesplanRueckblick();
  {const h=hour(),hh=h<12?h+24:h,spaet=Math.round((hh-bettZeit())*60);
   if(why!=="erschoepft"&&(h>=17||h<5)){S.muede=clamp(spaet>20?spaet:0,0,120);if(S.muede>=30)think(menschWach()?"Das war schön mit dir, aber jetzt bin ich wirklich müde.":"Viel zu spät heute. Morgen bin ich bestimmt müde.")}}
  me.state="sleep";S.fx.ex=null;me.hidden=me.place===S.home;
  if(why==="erschoepft")stat("erschoepft");
  log(why==="erschoepft"?"So erschöpft, dass ich unterwegs eingeschlafen bin.":"Schlafen gegangen.");
  think("Gute Nacht. Im Schlaf sortiere ich den Tag.");beep("sleep");
  try{sportNacht()}catch(e){console.error("Sport:",e)}
  try{nachtDenken()}catch(e){console.error("Nacht:",e)}
}
function wakeUp(why){
  const me=S.me;if(me.state!=="sleep")return;
  // Nachdenken verpasst (Budget leer, Fehler, nach dem Update schon geschlafen)? Dann jetzt nachholen, bevor das Kurzzeitgedächtnis sortiert wird.
  if(S.nachtTag!==nachtId())try{nachtDenken()}catch(e){console.error("Nacht:",e)}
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
  if((S.muede||0)>=30&&why!=="du"){S.needs.ruhe=Math.min(S.needs.ruhe,72);feel(-.04,-.1);setEx("sleepy");say(pickLine(["*gähn* … Guten Morgen.","Noch ganz verschlafen.","Gestern war spät."]));log("Etwas länger geschlafen, weil es gestern spät wurde. Trotzdem noch müde.")}
  S.muede=0;
  think("Ein neuer Tag.");S.letzteBegegnung=S.time;S.einsam=false;
  if(ziele().length<2&&Math.random()<.7&&!(S.zielVonKi&&Date.now()-S.zielVonKi<16*3600000))zielSetzen();
  anliegenAufraeumen();anliegenVonSelbst();
  if(S.vorsatz&&S.day>S.vorsatz.bis+1){log("Mein Vorsatz „"+S.vorsatz.text+"“ ist ausgelaufen.");S.vorsatz=null}
  tagesplanMachen();
  if(Math.random()<.35)wunschIdee(false);
}

/* ================= Glaubwürdigkeit: Tagesplan, Gedächtnis, spürbare Folgen =================
   Tagesplan: Morgens nimmt sich jeder Roboter 3–4 Dinge vor (erst arbeiten, dann ausgeben),
   hält sich meist daran und zieht abends Bilanz.
   Gedächtnis: Er weiß, wo er heute schon war, welche Orte er kennt und was er mit seinem Menschen
   und anderen Robotern besprochen hat. Gleiche Gedanken wiederholt er nicht wörtlich.
   Folgen: Geldsorgen, Einsamkeit und Stolz wirken auf Stimmung und Entscheidungen. */
const RESERVE=3;                                   // so viele Münzen behält er gern für Notfälle
const TAGESZEIT=v=>v<11.5?"vormittags":v<14?"mittags":v<17.5?"nachmittags":"abends";
const planHeute=()=>S.plan&&S.plan.tag===S.day?S.plan:null;
function lieblingsOrt(o){
  if(o.npc){const n=(W.npcs||[]).find(x=>x.name===o.name);const L=n&&n.likes?Object.entries(n.likes).filter(([k])=>PUBLIC.includes(k)&&!PL[k].cost&&k!=="rathaus").sort((a,b)=>b[1]-a[1]):[];return L.length?L[0][0]:"platz"}
  const v=o.bot&&o.bot.visits?Object.entries(o.bot.visits).filter(([k])=>PUBLIC.includes(k)&&!PL[k].cost&&!["rathaus","werkstatt","waschanlage","bahnhof"].includes(k)).sort((a,b)=>b[1]-a[1]):[];
  return v.length?v[0][0]:"platz"}
function tagesplanMachen(){
  if(planHeute())return;const h=hour();if(h<5.5||h>=20)return;
  const P=[],t=S.traits,st=stadt(),w=st.wahl;
  const frei=(von,bis)=>!P.some(x=>von<x.bis&&bis>x.von);
  // Nur einplanen, was in dem Zeitfenster auch geöffnet (und nicht kaputt) ist, mindestens eine Dreiviertelstunde lang.
  const add=(k,von,bis,text,extra)=>{if(P.length>=4||P.some(x=>x.k===k)||!PL[k]||kaputt(k))return false;const o=PL[k].open||[0,24];
    von=Math.max(von,h,o[0]);bis=Math.min(bis,o[1]);if(bis-von<.75)return false;if(!frei(von,bis))return false;P.push({k,von,bis,text,done:false,...(extra||{})});return true};
  if(w&&W.day===w.wahlTag)add("rathaus",16.8,18.2,"zur Auszählung der Bürgermeisterwahl ins Rathaus");
  for(const art in SPORT){const sp=SPORT[art];if(!istMitglied(art,S.id))continue;const wt=wochentag();
    if(wt===sp.tag)add(sp.ort,sp.start-.6,sp.start+Math.max(.3,sp.dauer/60),art==="chor"?"zum Chorkonzert auf die Bühne am Dorfplatz, um "+sp.start+" Uhr singen wir":"zum Vereinsabend der Bowlingmannschaft, um 19 Uhr ist Turnier");
    for(const[t,h0]of sp.proben||[])if(wt===t)add(sp.ort,h0-.25,h0+sp.probeDauer/60+.2,"zur Chorprobe auf der Bühne am Dorfplatz")}
  const knapp=S.coins<8+RESERVE||wuensche().some(x=>x.art==="item"&&x.preis>S.coins);
  if(S.geldSorge||S.arbeitMorgen===S.day){const w=S.arbeitMorgen===S.day?"wie gestern beschlossen ":"";
    add("bibliothek",9,11.5,w+"gleich morgens in der Bibliothek Bücher einsortieren, weil ich Münzen brauche",{job:true})||add("restaurant",8,10.5,w+"gleich morgens im Restaurant kellnern, weil ich Münzen brauche",{job:true});
    add("restaurant",11.5,14,"im Restaurant kellnern, damit wieder etwas auf der Seite ist",{job:true})||add("restaurant",18,21,"abends im Restaurant kellnern, weil ich Münzen brauche",{job:true})}
  else if(knapp){if(!add("restaurant",11.5,14,"im Restaurant kellnern, weil ich Münzen brauche",{job:true})&&!add("bibliothek",9,12,"in der Bibliothek Bücher einsortieren, weil ich Münzen brauche",{job:true}))add("restaurant",18,21,"abends im Restaurant kellnern, weil ich Münzen brauche",{job:true})}
  if(S.bilder>0)add("markt",9,12,"meine Skizzen auf dem Markt verkaufen",{zweck:"skizzen"});
  if(S.vorhaben&&(S.vorhaben.bezahlt||S.coins>=S.vorhaben.mat+RESERVE))add("werkstatt",9,12.5,"an „"+S.vorhaben.titel+"“ weiterbauen",{zweck:"vorhaben"})||add("werkstatt",14,17,"an „"+S.vorhaben.titel+"“ weiterbauen",{zweck:"vorhaben"});
  if(st.bau&&t.gesellig+Math.random()*.6>.6)add("bau",10,13,"auf der Baustelle helfen")||add("bau",14,17,"auf der Baustelle helfen");
  if(S.lesen&&B(S.lesen.buch))add("bibliothek",14,17.5,"in „"+kurzTitel(B(S.lesen.buch))+"“ weiterlesen")||add("bibliothek",9.5,12,"in „"+kurzTitel(B(S.lesen.buch))+"“ weiterlesen");
  else if(t.neugier>.55)add("bibliothek",14,17.5,"in der Bibliothek ein neues Buch aussuchen");
  // Verabredung: Hat mich ein Freund eingeladen, nehme ich das zuerst. Sonst lade ich selbst jemanden ein.
  {const e=S.einladung&&S.einladung.tag===S.day?S.einladung:null;S.einladung=S.einladung&&S.einladung.tag>S.day?S.einladung:null;
   {const v=vorsatzAktiv();if(v&&v.ort)add(v.ort,14,17.5,(GOP[v.ort]||"in die Stadt")+", wegen meines Vorsatzes",{vorsatz:true})}
   if(e&&W.robots[e.vonId])add(e.k,e.von,e.bis,"mit "+e.name+" "+(GOP[e.k]||"in die Stadt")+" (verabredet)",{freund:e.name,freundId:e.vonId});
   else{const vm=vorsatzAktiv()&&vorsatzAktiv().mit,fr=(vm&&S.rel[vm]&&!S.rel[vm].gone?[vm,S.rel[vm]]:null)||Object.entries(S.rel).filter(([,r])=>!r.gone&&!r.streit&&r.f>=.3).sort((a,b)=>b[1].f-a[1].f)[0];
    if(fr){const o=allOthers().find(x=>x.id===fr[0]);if(o){const k=lieblingsOrt(o);
      const mit=(q,a,b)=>add(q,a,b,"mit "+fr[1].name+" "+(GOP[q]||"in die Stadt"),{freund:fr[1].name,freundId:fr[0]});
      const ok=mit(k,14.5,17.5)||mit(k,17.5,20.5)||(k!=="platz"&&mit("platz",17.5,20.5));
      const x=ok&&P[P.length-1];
      if(x&&o.bot){const me_=S;withBot(o.bot,()=>{const Q=S.rel[me_.id];if(!Q||Q.streit)return;const pl=planHeute();
        if(!pl)S.einladung={tag:S.day,k:x.k,von:x.von,bis:x.bis,name:me_.name,vonId:me_.id};
        else if(!pl.punkte.some(p=>x.von<p.bis&&x.bis>p.von)&&pl.punkte.length<5){pl.punkte.push({k:x.k,von:x.von,bis:x.bis,text:"mit "+me_.name+" "+(GOP[x.k]||"in die Stadt")+" (verabredet)",done:false,freund:me_.name,freundId:me_.id});pl.punkte.sort((a,b)=>a.von-b.von)}
        else return;
        log(me_.name+" hat sich mit mir verabredet: "+TAGESZEIT(x.von)+" "+(GOP[x.k]||"in der Stadt")+".")});x.verabredet=true;x.text+=" (verabredet)"}}}}}
  if(S.dirt>45)add("waschanlage",8,11,"in die Waschanlage, ich bin schmutzig");
  else if(S.rust>30)add("werkstatt",8,11,"den Rost in der Werkstatt entfernen lassen");
  {const spass=t.verspielt>t.neugier?"bowling":"kino",c=PL[spass].cost||0,lohnErwartet=P.some(x=>x.job)?4:0;
    if(S.coins+lohnErwartet>=c+RESERVE)add(spass,18.5,21.5,(spass==="kino"?"ins Kino":"zum Bowling")+(lohnErwartet?", wenn nach der Arbeit genug Münzen da sind":""),{geld:c});}
  if(P.length<3)add(t.ruhig>.5?"park":"platz",15,18,t.ruhig>.5?"einen ruhigen Spaziergang im Park":"Leute am Dorfplatz treffen");
  if(!P.length)return;
  P.sort((a,b)=>a.von-b.von);S.plan={tag:S.day,datum:stamp(),punkte:P};
  const satz=P.map((x,i)=>(i===0?"erst ":i===P.length-1?"und "+TAGESZEIT(x.von)+" ":TAGESZEIT(x.von)+" ")+x.text).join(", ");
  think("Mein Plan für heute: "+satz+".");log("Plan für heute: "+P.map(x=>TAGESZEIT(x.von)+" "+x.text).join("; ")+".");
}
/* Plan-Punkte, die sich erledigt haben, bevor er hinkam (z. B. Skizzen schon an Besucher verkauft), streichen. */
function planPruefen(){const P=planHeute();if(!P)return;for(const x of P.punkte)if(!x.done&&x.zweck==="skizzen"&&S.bilder<=0){x.done=true;x.anders=true;x.um=hh(S.time);x.text="meine Skizzen verkaufen (waren schon vorher verkauft)"}}
function planPunkt(k,h){planPruefen();const P=planHeute();if(!P)return null;return P.punkte.find(x=>!x.done&&x.k===k&&h>=x.von-.5&&h<x.bis)||null}
function planBonus(k){const x=planPunkt(k,hour());if(!x)return 0;if(x.geld&&S.coins<x.geld+1)return 0;return 38}
function planErledigt(k){
  const P=planHeute();if(!P)return;const h=hour(),x=P.punkte.find(p=>!p.done&&p.k===k&&(p.freund||p.job||p.geld||p.k==="rathaus"?h>=p.von-.75:true)&&h<p.bis+.5);if(!x)return;
  if(x.geld&&S.coins<x.geld){x.grund="das Geld hat nicht gereicht";return}
  x.done=true;x.um=hh(S.time);
  if(x.freund){const da=allOthers().some(o=>o.id===x.freundId&&o.place===k&&o.state==="at");if(da)x.getroffen=true;else{S.me.until=Math.max(S.me.until,S.time+40);think("Ich warte hier noch auf "+x.freund+".")}}
}
function tagesplanRueckblick(){
  const P=planHeute();if(!P||P.rueck)return;P.rueck=true;
  const N=P.punkte.length,ok=P.punkte.filter(x=>x.done).length;
  for(const x of P.punkte)if(!x.done&&!x.grund){const o=PL[x.k]&&PL[x.k].open;
    x.grund=kaputt(x.k)?PL[x.k].n+" war kaputt":o&&hour()>=o[1]&&x.bis>o[1]-.5?(PL[x.k].n==="Bibliothek"?"die Bibliothek":PL[x.k].n)+" hatte schon zu":x.geld&&S.coins<x.geld+RESERVE?"das Geld war zu knapp":x.k==="rathaus"?"ich habe es verpasst":x.job&&S.jobTag===S.day&&(S.jobsHeute||0)>=jobsMax()?"ich hatte schon genug gearbeitet":"ich habe mich anders entschieden"}
  const nicht=P.punkte.filter(x=>!x.done).map(x=>x.text+" ("+x.grund+")");
  for(const x of P.punkte)if(x.done&&x.freund&&!x.getroffen)x.allein=true;
  const allein=P.punkte.filter(x=>x.done&&x.allein).map(x=>x.freund);
  const schoen=S.short.filter(m=>!/^(plan-|geldsorge|einsam|notiz-|verabredung-|draussen-|gehoert-draussen-|grosse-)/.test(m.key)&&!/furchtbar|kaputt|leer|streit|umsonst|nicht genug/i.test(m.text)).sort((a,b)=>b.w-a.w)[0];
  let satz=(ok===N?"Heute hat alles geklappt, was ich mir vorgenommen hatte.":ok===0?"Von meinen Plänen ist heute nichts geworden.":ok/N>=.5?"Das meiste, was ich mir vorgenommen hatte, hat geklappt.":"Nur ein Teil meiner Pläne hat geklappt.")+(nicht.length?" Nicht geklappt: "+nicht.join("; ")+".":"")+(allein.length?" "+allein.join(" und ")+" war nicht da.":"")+(schoen?" Am schönsten war: "+schoen.text.replace(/[.!…]+$/,"")+".":"");
  // Gespräche des Tages (seit 1.31.0): wichtigste zuerst, höchstens drei
  {const G=paarSeit(S.day).slice(0,3);if(G.length)satz+=" Gespräche heute: "+G.map(e=>e.text.replace(/[.!?]+$/,"")).join("; ")+"."}
  {const d=drDa(),N=d.notizen.filter(x=>x.tag===S.day),H=d.gehoert.filter(x=>x.tag===S.day);
    if(N.length)satz+=" Über das Draußen gelernt: "+N.map(x=>x.notiz.replace(/[.!?]+$/,"")).join("; ")+".";
    {const g=grDa(),V=g.vermutungen.filter(v=>v.seit>=S.day-1&&!v.berichtet),Gh=g.gehoert.filter(x=>x.tag===S.day);
      if(V.length){satz+=" Über die Großen glaube ich jetzt: "+V.map(v=>v.text.replace(/^Ich glaube,?\s*(dass\s*)?/i,"").replace(/[.!?]+$/,"")).join("; ")+".";V.forEach(v=>v.berichtet=true)}
      if(Gh.length)satz+=" Gerüchte: "+Gh.slice(0,2).map(x=>x.von+" glaubt, "+x.text.replace(/^Ich glaube,?\s*/i,"").replace(/[.!?]+$/,"")+(x.haltung==="zweifelt"?" (ich zweifle)":x.haltung==="glaubt"?" (glaube ich auch)":"")).join("; ")+"."}
    if(H.length)satz+=" Gehört: "+H.slice(0,2).map(x=>x.von+" erzählt, "+x.text.replace(/^Sein Mensch|^Ihr Mensch/,"sein Mensch").replace(/[.!?]+$/,"")).join("; ")+"."}
  log("Tagesrückblick: "+satz);
  if(ok/N>=.75){feel(.1,.05);think("Ein guter Tag. Fast alles, was ich mir vorgenommen hatte, hat geklappt.")}
  else if(ok/N<.4){feel(-.06,0);think("Heute ist wenig aus meinen Plänen geworden. Morgen plane ich besser.")}
  else think("Ein gemischter Tag. Manches hat geklappt, manches nicht.");
  remember("plan-"+S.day,"Tagesrückblick: "+ok+" von "+N+" Vorhaben geschafft",.45);
  S.planGestern={tag:S.day,ok,N,satz};
}
function schlafLage(){const t=schlafTyp(),h=hour();let x=t==="nachteule"?"Du bist eine Nachteule und gehst gern spät ins Bett.":t==="fruehaufsteher"?"Du bist Frühaufsteher und wirst abends früh müde.":"";
  if(h>=bettZeit()||h<1)x+=(x?" ":"")+(menschWach()?"Eigentlich ist schon Schlafenszeit, aber du bleibst noch auf, weil dein Mensch gerade mit dir redet oder spielt. Du bist schon etwas müde.":"Es ist Schlafenszeit.");
  return x}
function planLage(){
  planPruefen();const P=planHeute();if(!P)return S.planGestern&&S.day-S.planGestern.tag===1?"Gestern: "+S.planGestern.satz:"";
  return"Dein Plan für heute (selbst vorgenommen, halte dich meist daran): "+P.punkte.map(x=>TAGESZEIT(x.von)+" "+x.text+(x.done?" (erledigt)":"")).join("; ")+"."}

/* --- Gedächtnis über den eigenen Menschen (seit 1.19.2): bleibt dauerhaft, auch über Nächte und Neustarts --- */
function menschMerken(text){
  const t=chStr(text,160);if(t.length<4||BODILY.test(t))return;
  const L=S.menschWissen||(S.menschWissen=[]),k=t.toLowerCase().slice(0,40);
  const i=L.findIndex(x=>x.text.toLowerCase().slice(0,40)===k);if(i>=0)L.splice(i,1);
  L.unshift({text:t,tag:S.day});if(L.length>30)L.length=30;
}
function menschLage(){const L=S.menschWissen||[];return L.length?"\nWas du über deinen Menschen weißt und was ihr früher besprochen habt (dauerhaft gemerkt): "+L.map(x=>x.text+" ("+tageHer(x.tag)+")").join("; ")+".":""}
/* --- Gedächtnis --- */
function heuteWar(k){const H=S.heute&&S.heute.tag===S.day?S.heute:(S.heute={tag:S.day,orte:[]});if(k&&!PL[k].home||k===S.home){H.orte.push({k,t:hh(S.time)});if(H.orte.length>30)H.orte.shift()}}
const tageHer=tag=>{const d=S.day-tag;return d<=0?"heute":d===1?"gestern":d===2?"vorgestern":"vor "+d+" Tagen"};
function gedaechtnisLage(kurzForm){
  const H=S.heute&&S.heute.tag===S.day?S.heute.orte:[];
  const orte=[];for(const o of H){const n=o.k===S.home?"zu Hause":(PL[o.k]||{n:"Baustelle"}).n;if(!orte.length||orte[orte.length-1].n!==n)orte.push({n,t:o.t})}
  const kennt=Object.keys(S.visits||{}).filter(k=>PL[k]&&!PL[k].home&&k!=="bau").map(k=>PL[k].n);
  const M=(S.mitMensch||[]).slice(0,10).reverse().map(g=>tageHer(g.tag)+" "+(g.t||"")+": Mensch „"+g.du+"“ – du „"+g.ich+"“");
  if(kurzForm)return"Heute warst du schon: "+(orte.length?orte.map(o=>o.n+" ("+o.t+")").join(", "):"noch nirgends")+".";
  return"Heute warst du schon: "+(orte.length?orte.map(o=>o.n+" ("+o.t+")").join(", "):"noch nirgends")+". Orte, die du schon kennst: "+(kennt.join(", ")||"noch keine")+"."+(M.length?"\nEure letzten Gespräche, ältestes zuerst (das habt ihr wirklich besprochen; knüpf daran an, wenn es passt, erfinde nichts dazu):\n"+M.join("\n"):"")+menschLage()}

/* --- Spürbare Folgen --- */
const stolzAktiv=()=>S.stolz&&S.time-(S.stolz.zeit??-1e9)<360;     // Stolz hält einige Stunden
function stolzSetzen(was,satz){S.stolz={was,satz,tag:S.day,zeit:S.time,erzaehlt:[]};feel(.1,.1);think("Darauf bin ich stolz: "+was+".")}
function folgenMinute(){
  if(S.me.state==="sleep")return;const h=hour();
  // Geld wird jede Minute geprüft (die Sorge soll sofort wirken), Einsamkeit nur alle halbe Stunde.
  if(S.coins<4&&!S.geldSorge){S.geldSorge=true;feel(-.05,.1);think("Mir wird das Geld knapp. Erst arbeiten, bevor ich wieder etwas ausgebe.");log("Ich mache mir Sorgen ums Geld. Nur noch "+S.coins+(S.coins===1?" Münze.":" Münzen."));remember("geldsorge","Das Geld wurde knapp",.6)}
  else if(S.geldSorge&&S.coins>=9){S.geldSorge=false;feel(.06,0);think("Jetzt habe ich wieder etwas auf der Seite. Das beruhigt mich.")}
  if(S.time%30!==0)return;
  if(S.letzteBegegnung==null)S.letzteBegegnung=S.time;
  if(!S.einsam&&h>=9&&h<21&&S.time-S.letzteBegegnung>300&&S.needs.gesell<55){S.einsam=true;feel(-.06,-.05);
    const f=Object.values(S.rel).filter(r=>!r.gone&&r.f>=.3).sort((a,b)=>b.f-a.f)[0];
    think("Seit Stunden war ich mit niemandem zusammen. "+(f?"Ich vermisse "+f.name+".":"Ich fühle mich ein bisschen einsam."));log("Ich fühle mich einsam. Schon lange niemanden getroffen.");remember("einsam","Lange allein gewesen, einsam",.55)}
}
function folgenBonus(k,friends){
  let s=0;const p=PL[k];
  const arbeit=jobMoeglich(k);
  if(p.cost&&S.coins-p.cost<RESERVE&&!(arbeit&&S.geldSorge))s-=S.geldSorge?40:20;
  if(S.geldSorge&&arbeit)s+=20+geldDrang()*90;      // je größer die Sorge, desto stärker zieht es zur Arbeit
  if(S.einsam){if(friends.length)s+=30;else if(k==="platz"||k==="park"||k==="markt")s+=10}
  return s}
function folgenStimmung(){return(S.geldSorge?-.18:0)+(S.einsam?-.15:0)+(stolzAktiv()?.1:0)}
function folgenLage(){const r=[];if(S.geldSorge)r.push("Du machst dir Sorgen ums Geld und willst erst arbeiten, bevor du etwas ausgibst");if(S.einsam)r.push("Du warst lange allein und fühlst dich einsam");if(stolzAktiv())r.push("Du bist stolz: "+S.stolz.was);return r.length?r.join(". ")+".":""}
/* Beim Treffen: Einsamkeit endet, Stolz wird erzählt, Gehörtes wird wieder aufgegriffen. */
function folgenTreffen(o,R){
  const war=S.einsam;S.letzteBegegnung=S.time;
  {const P=planHeute(),x=P&&P.punkte.find(p=>p.freundId===o.id&&!p.getroffen&&p.done);if(x){x.getroffen=true;if(x.verabredet||/verabredet/.test(x.text))remember("verabredung-"+o.id,"Mit "+o.name+" verabredet und getroffen",.6)}}
  if(war){S.einsam=false;feel(.14,.1);remember("einsam-ende-"+o.id,"Nach langer Zeit allein "+o.name+" getroffen",.6)}
  const me_=S;
  if(stolzAktiv()&&!S.stolz.erzaehlt.includes(o.id)&&Math.random()<.75){S.stolz.erzaehlt.push(o.id);const satz=S.stolz.satz;
    setTimeout(()=>{if(W.robots[me_.id])withBot(me_,()=>say(satz,5500))},15000);
    if(o.bot)withBot(o.bot,()=>remember("stolz-"+me_.id,me_.name+" hat stolz erzählt: "+me_.stolz.was,.5))}
  return war}

/* Direkt nebeneinander (auch wenn es formal zwei verschiedene Orte sind, z. B. Dorfplatz und Markt) */
function nebenan(o){const a=agOf(o),me=S.me;if(!a||me.state!=="at"||a.state!=="at")return false;const p=PL[me.place],q=PL[a.place||o.place];if(!p||!q||p.home||q.home||p.inside||q.inside)return false;return Math.hypot(a.x-me.x,a.y-me.y)<70}
/* ================= Minute ================= */
function minute(){
  S.time=W.time;if(S.time%1440===0)S.day++;
  try{charakterMinute()}catch(e){console.error("Charakter:",e)}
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
  const base=clamp((avg-55)/90+(Math.min(n.akku,n.ruhe)<15?-.3:0)-(S.dirt>80&&t.wasch>0?.1:0)+folgenStimmung(),-.8,.8);
  S.mood.v+=(base-S.mood.v)*.015;
  const aT=me.state==="sleep"?-.8:n.ruhe<25?-.5:(t.verspielt-.5)*.6+(t.mut<.4?.1:0);
  S.mood.a+=(aT-S.mood.a)*.03;
  for(const m of S.short)m.w*=.9995;
  if(me.state==="sleep"){const auf=aufstehZeit();if(h<bettZeit()-1&&((n.ruhe>=99&&h>=auf)||(n.ruhe>=80&&h>=auf+1&&h<21&&Math.random()<.03)))wakeUp("auto")}
  else if(me.state==="trip"){if(S.time>=me.until)tripReturn()}
  else if(me.state!=="walk"&&n.ruhe<4)fallAsleep("erschoepft");
  else if(me.state==="at"){
    if(istNacht(h)&&!S.game){if(me.place!==S.home){if(S.time<me.until-1)me.until=S.time}else if(me.until>S.time+15)me.until=S.time+15}
    if(me.place==="werkstatt"&&S.vorhaben&&S.time<me.until)bauen();
    if(me.place===S.home&&S.haus&&S.haus.projekt&&S.haus.projekt.amHaus&&S.time<me.until)hausArbeiten();
    if(!(S.haus&&S.haus.projekt)&&S.time%60===17&&hour()>=8&&hour()<17&&Math.random()<.2)hausProjektWaehlen();
    if(S.time>=me.until&&!S.game){finish(me.place);if(me.state==="at")decide()}
    else if(zwischenFaellig()){aiZwischen()}
    else{
      const every=Math.round(24-(S.mood.a+1)/2*16);
      if(S.time%every===0&&!offline&&!S.game&&!rt().aiBusy){const l=scorePlaces()[0];if(l&&l.k!==me.place&&l.s>65&&l.afford&&me.place!=="kino"&&me.place!=="waschanlage"&&!(me.place==="werkstatt"&&S.vorhaben)){if(brainOk(S)&&Date.now()-S.lastAI>AI_GAP_MS){me.mitte=-1;aiZwischen()}else{think("Ich will jetzt lieber "+GO(l.k)+", denn "+why(l.k,l)+".");goTo(me,l.k)}}}
      summen();
      if(me.state==="at"&&!S.game&&!imVereinsTermin()&&!me.hidden&&!offline&&!PL[me.place].inside&&me.place!=="waschanlage"&&Date.now()>(S.fx.talkUntil||0)&&Math.random()<actChance(me.place)){if(!useItem(me))doActivity(me)}
      if(me.state==="at"&&!me.hidden&&!offline&&Math.random()<1/14&&LINES[me.place])say(pickLine(LINES[me.place]));
      if(me.state==="at"&&me.place===S.home&&!offline&&S.items.includes("Ölkännchen")&&S.rust>25&&Math.random()<1/45){S.rust=Math.max(0,S.rust-15);think("Ich öle meine Gelenke mit dem Kännchen. Gleich viel leichter.")}
      if(me.state==="at"&&me.place===S.home&&!offline&&S.items.includes("Blume")&&Math.random()<1/300){need("gesell",3);think(rnd(["Die Blume am Fenster steht noch gut.","Ich habe der Blume Wasser gegeben."]))}
      if(me.state==="at"&&!offline&&S.tricks.length&&S.mood.v>.4&&Math.random()<1/90){say(rnd(S.tricks)+".");anim("spin",1600)}
    }
  }
  stadtMinuteBot();displayMinuteBot();folgenMinute();
  if(S.time%10===5&&wuensche().some(w=>w.key==="freund")){const f=Object.values(S.rel).find(r=>r.f>=.5&&!r.gone);if(f)wunschErfuellt("freund","mit "+f.name)}
  maybeInvite();maybePass();
  if(!offline&&!S.game&&me.state==="at"&&!me.hidden){for(const o of allOthers()){if(o.state==="at"&&!o.hidden&&!(o.bot&&o.bot.game)&&(o.place===me.place||nebenan(o))){const R=S.rel[o.id],anl=anliegenFuer(o.id);if(!R||S.time-R.last>MEET_GAP||(anl&&Date.now()>(S.fx.talkUntil||0)&&!agBusy(o))){meet(o);break}}}}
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
  {const v=imVereinsTermin();if(v)return{ok:false,why:v===SPORT.chor?"Ich bin gerade bei "+(stadt().sportLive&&stadt().sportLive.art==="chor"?"unserem Konzert":"der Chorprobe")+". Danach gern!":"Ich bin gerade bei "+v.dat+". Danach gern!"}}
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
function agBusy(o){if(chorPos(o.id))return true;const a=agOf(o);if(!a||a.state!=="at"||a.micro||a.hidden)return true;if(o.npc)return Date.now()<(a.talkUntil||0)||Date.now()<(a.playUntil||0);return !!o.bot.game||Date.now()<(o.bot.fx.talkUntil||0)}
function maybePass(){
  const me=S.me;
  if(offline||S.game||imVereinsTermin()||!S.items.includes("Ball")||!PASSPLACES.includes(me.place)||me.state!=="at"||me.hidden||me.micro)return;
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
  if(g.rounds>=4&&Math.random()<.15)stadtWunsch("spielplatz","seit "+o.name+" und ich Ball gespielt haben, wünsche ich mir einen Spielplatz","erlebnis");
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
  if(imVereinsTermin())return;
  if(Date.now()-(S.lastInvite||0)<25*60000||S.mood.v<-.25||n.akku<30||n.ruhe<30)return;
  if(!(n.gesell<50||n.bewegung<45||n.neugier<40)||Math.random()>1/6)return;
  const outdoor=!PL[me.place].inside&&!PL[me.place].home&&me.place!=="waschanlage";
  const opts=outdoor?[S.items.includes("Ball")?"ball":"stock","versteck","ichsehe"]:["raetsel","raetsel"];
  const game=rnd(opts);S.lastInvite=Date.now();S.invite={game,until:Date.now()+3*60000};
  const q={ball:"Wirfst du mir den Ball?",stock:"Wirfst du mir ein Stöckchen?",versteck:"Spielen wir Verstecken?",ichsehe:"Spielen wir „Ich sehe was, was du nicht siehst“?",raetsel:"Mir ist langweilig. Darf ich dir ein Rätsel stellen?"}[game];
  say(q,8000,true);setEx("curious");beep("hello");think("Mir ist langweilig. Ich frage meinen Menschen, ob wir spielen.");
}
function play(a){
  const g=String(a.game||"");if(g!=="nein"&&g!=="stop")S.menschAktiv=Date.now();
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
  if(a==="loben")ersterSchritt("loben");
  if(sl){say("Zzz.",1500);return}
  if(me.state==="trip"){think("Ich bin auf Reise und höre dich gerade nicht.");return}
  if(a==="loben"){ersterSchritt("loben");const k=me.place;need("gesell",8);feel(.18,.1);setEx("happy");anim("hop");beep("happy");stat("loben");S.trust=clamp(S.trust+.04,0,1);S.prefs[k]=(S.prefs[k]||0)+.25;remember("lob-"+k,"Du hast mich fürs "+ACTN[k]+" gelobt",.65);say("Danke. Das merke ich mir.");think("Mein Mensch mag es, wenn ich "+ACTN[k]+" mache.")}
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
  S.items.push(name);g.eff();S.trust=clamp(S.trust+.05,0,1);feel(.12,.1);setEx("love",3500);beep("love");ersterSchritt("geschenk");
  if(wunschErfuellt("item-"+name,"Geschenk von "+(S.owner||"meinem Menschen"))){S.trust=clamp(S.trust+.05,0,1);if(S.me.state!=="sleep"&&S.me.state!=="trip"){say("Das stand auf meiner Wunschliste! Danke.",5000,true);remember("geschenk-"+name,"Geschenk von dir: "+name+", genau mein Wunsch",.9);log("Geschenk bekommen: "+name+". Genau das habe ich mir gewünscht.");return}}
  if(S.me.state!=="sleep"&&S.me.state!=="trip")say(g.line);remember("geschenk-"+name,"Geschenk von dir: "+name,.75);log("Geschenk bekommen: "+name+".");
}
function readNotes(){
  const un=S.notes.filter(x=>!x.read);if(!un.length)return;
  for(const n of un){n.read=true;remember("notiz-"+n.text.slice(0,20),"Deine Notiz: „"+n.text.slice(0,80)+"“",.6);
    for(const k of PUBLIC)if(n.text.toLowerCase().includes(PL[k].n.toLowerCase()))S.prefs[k]=(S.prefs[k]||0)+.25;
    {const tl=n.text.toLowerCase();const bk=buecher.KATALOG.find(b=>tl.includes(b.titel.toLowerCase().split(/[.:(]/)[0].trim())||tl.includes(b.autor.split(" (")[0].split(" ").pop().toLowerCase()));if(bk&&!(S.regal&&S.regal[bk.id]&&S.regal[bk.id].fertig)){S.buchwunsch=bk.id;S.prefs.bibliothek=(S.prefs.bibliothek||0)+.3}}
    notizStadt(n.text);anliegenAusText(n.text);
    think("Ich habe deine Notiz gelesen: „"+n.text.slice(0,90)+"“")}
}

/* ================= KI ================= */
const WORT=x=>x<20?"sehr niedrig":x<40?"eher niedrig":x<65?"mittel":x<85?"gut":"sehr gut";
/* Lagebild für die KI. Seit 1.36.0 in zwei Größen: voll (Gespräche, Chat, Nacht, Werke …) und kurz fürs
   Entscheiden, wohin es als Nächstes geht (größter Kostenposten: viele Anfragen, je ~12.000 Tokens).
   Was für alle Roboter gleich ist, steht vor CACHE_FEST und wird günstig aus dem Zwischenspeicher gelesen. */
const MENSCH_REGELN=`Wichtig für alle Roboter: Du bist ein Wesen, kein Messgerät. Nenne nie Zahlen oder Prozentwerte deiner Bedürfnisse, sprich in Gefühlen.
Dein Mensch ist nicht körperlich in der Stadt, sondern schaut von außen zu. Er kann mit dir reden, dich loben oder kritisieren, Notizen hinterlassen, dir Geschenke schicken, Wünsche äußern und dich umbauen. Über seinen Bildschirm kann er außerdem mit dir spielen: Ball oder Stöckchen werfen, Verstecken, Rätsel und „Ich sehe was, was du nicht siehst“; dafür hat er eigene Knöpfe. Alles andere Körperliche (etwas holen, tragen, vorbeikommen) kann er nicht. Geschenke benutzt du selbst: Ball spielst du im Park oder auf dem Platz, das Buch liest du auf einer Bank, mit dem Pinsel malst du draußen. In der Bibliothek gibt es ein Regal mit echten Klassikern und einen Rechner mit Internet.
Was in deinen Erinnerungen mit (privat) markiert ist, kommt von deinem Menschen und bleibt zwischen euch: anderen Robotern erzählst du davon nichts.`;
function lagebild(kurzForm){
  const n=S.needs,r=Math.round,me=S.me;
  const here=me.state==="walk"?"unterwegs":PN(me.place);
  const R=Object.values(S.rel).filter(v=>!v.gone),fr=(kurzForm?R.slice().sort((a,b)=>b.f-a.f).slice(0,6):R).map(v=>v.name+" (Freundschaft "+r(v.f*100)+(v.rival?", Rivale":"")+")").join(", ")||"noch niemand";
  const K=kurzForm?"":null;   // K!==null: Teil fällt in der Kurzform weg
  return stadtWissen()+"\n"+MENSCH_REGELN+CACHE_FEST+`Du bist ${S.name}, ein kleiner Roboter, der selbstständig in einer ${KLEINSTADT} lebt. Du bist kein Assistent, sondern ein eigenes Wesen mit Gefühlen. Sprich Deutsch, knapp, erwachsen, nicht kindlich, in deiner eigenen Art.
Körper: ${Object.keys(PARTS).map(k=>partName(k,S.cfg[k])).join(", ")}. Charakter: ${traitWords(S.traits).join(", ")}${S.traits.wasch>.2?", du magst die Waschanlage":S.traits.wasch<-.2?", du hasst die Waschanlage":""}.
${charakterLage()}${CACHE_CHAR}Zustand: ${moodLabel()}. ${arbeitLage()}${folgenLage()} Dein Akku ist JETZT ${WORT(n.akku)}${n.akku>=40?"; sag nicht, er sei leer":""}. Ältere Erinnerungen über deinen Akku sind veraltet. So fühlst du dich: ausgeruht ${WORT(n.ruhe)}, Neugier ${WORT(n.neugier)} gestillt, Gesellschaft ${WORT(n.gesell)}, Lust zu erschaffen ${WORT(n.kreativ)} gestillt, Bewegung ${WORT(n.bewegung)}. Schmutz: ${S.dirt>60?"ziemlich schmutzig":S.dirt>30?"etwas schmutzig":"sauber"}, Rost: ${S.rust>40?"deutlich":S.rust>15?"etwas":"kaum"}.
Uhrzeit ${hh(S.time)}, Tag ${S.day}, Wetter: ${W.weather.rain?"Regen":W.weather.type}. Ort: ${here} (gerade: ${doingText()}). Münzen ${S.coins}. Vertrauen zu deinem Menschen: ${r(S.trust*100)}.
Bekannte${kurzForm?" (die engsten)":""}: ${fr}. Dein Mensch heißt: ${S.owner||"unbekannt"}. Besitz: ${S.items.join(", ")||"nichts"}. Fähigkeiten: ${S.tricks.join(", ")||"keine besonderen"}.
${S.wish?"Offener Wunsch deines Menschen: "+S.wish.label+".":""}
${K??buchLage()}
${bauLage()}
${K??hausLage()}
${zielLage()} ${vorsatzLage()} ${wunschLage()}
${anliegenLage()} ${ratLage()}
${K??draussenLage(S.short.slice(0,6).map(m=>m.text).join(" "))}
${K??grosseLage()}
Stadt gerade: ${stadtLage()||"noch nichts Besonderes"} ${wahlLage()} Im Kino laufen gerade: ${filmeJetzt().map(f=>"„"+f.titel+"“"+(kurzForm?"":" ("+f.genre+")")).join(", ")}${kurzForm?".":", die Plakate hängen außen am Kino."}
${K??displayLage()}
Langzeit-Erinnerungen: ${S.long.slice(0,kurzForm?5:10).map(m=>m.text+(privat(m)?" (privat)":"")).join("; ")||"keine"}.
Heute: ${S.short.slice(0,kurzForm?6:10).map(m=>m.text+(privat(m)?" (privat)":"")).join("; ")||"noch nichts"}.
${gedaechtnisLage(kurzForm)}
${planLage()}
${schlafLage()}
Zuletzt gesagt und gedacht, nicht wörtlich wiederholen: ${S.said.slice(0,kurzForm?3:5).concat(S.thoughts.slice(0,kurzForm?3:5).map(x=>x.text)).join(" | ")||"nichts"}.`;
}
/* Stadtwissen (seit 1.31.0): feste Beschreibung von allem, was es in der Stadt wirklich gibt. Geht bei jeder
   KI-Anfrage vorne mit (für alle Roboter gleich, darum gut zu cachen). Ändert sich nur, wenn etwas Neues gebaut wird.
   Neue sichtbare Dinge in der Stadt hier eintragen (Regel: alles Sichtbare muss für Roboter lesbar sein). */
function stadtWissen(){
  const st=stadt(),gb=(st.gebaeude||[]).map(g=>{const b=STADTBAU[g.art]||{},pl=PL[g.slot]||PL[g.art]||{};return"- "+g.titel+(b.name?" „"+b.name+"“":"")+(b.aussehen?": "+b.aussehen:b.info?": "+b.info:pl.info?": "+pl.info:"")+" (von allen gemeinsam gebaut)"});
  return"DIE STADT "+(STADTNAME||"")+" (das gibt es hier wirklich):\n"+
  "- Rathaus: Treppe vorne, auf der die Kandidaten ihre Reden halten; drinnen der Aushang mit Reparaturaufträgen und die Stadtkasse; hinten (Richtung Markt) ein großer leuchtender LED-Bildschirm mit wechselnden Tafeln (Werbung, Stadtnachrichten, Sport, Kultur, Werke, Bürgermeister, Uhrzeit, Willkommen).\n"+
  "- Bibliothek: Regal mit echten Büchern (Klassiker, Romane, Märchen, Gedichte), Fachregal (Mechanik, Elektrik, Klempnerei, Physik, Holz, Kochen, Singen, Malen, Garten, Sterne), ein Lexikon-Regal (Wikipedia-Artikel zum Nachschlagen), ein Zeitschriftenständer mit dem Wochenblatt (einmal pro Woche fünf echte, erfreuliche Meldungen) und ein Rechner mit Internet für Recherchen.\n"+
  "- Kino: Leuchtschrift über dem Eingang, eine große Filmrolle auf dem Dach, Filmplakate außen.\n"+
  "- Restaurant: rot-weiß gestreifte Markise, dort kann man essen und kellnern.\n"+
  "- Park: Wiese mit einem kleinen Teich, Bäumen und zwei Bänken.\n"+
  "- Dorfplatz: Brunnen, eine feste Bühne (Chorkonzerte, Feste) und zwei Bänke.\n"+
  "- Markt: drei Marktstände mit gestreiften Markisen und Waren, dort verkauft man Skizzen.\n"+
  "- Atelier (malen, zeichnen), Werkstatt (Rost entfernen, Dinge fürs eigene Haus bauen), Waschanlage (Schmutz abwaschen), Bowlingbahn (Bowlingmannschaft).\n"+
  "- Bahnhof mit Gleisen und einem roten Zug für Ausflüge; Besucher kommen mit dem Zug.\n"+
  "- Wohnhäuser der Roboter an den zwei Hauptstraßen, jeder Roboter hat eins und baut es selbst aus.\n"+
  "- Straßen mit Laternen und vielen Bäumen; im Wahlkampf hängen Wahlplakate an den Laternen. Südlich ist das künftige Südviertel abgesteckt (Bauzaun, noch gesperrt).\n"+
  (gb.length?gb.join("\n")+"\n":"")+
  (st.bau&&STADTBAU[st.bau.art]?"- Baustelle: "+STADTBAU[st.bau.art].n+" (wird gerade gemeinsam gebaut, noch grauer Rohbau"+(STADTBAU[st.bau.art].aussehen?"; fertig wird es "+STADTBAU[st.bau.art].aussehen:"")+")\n":"")+
  "DAS DRAUSSEN: Die Welt außerhalb von Bitsbury (hinter dem Bahnhof) kennst du nur aus Büchern, dem Lexikon, dem Wochenblatt, dem Rechner und aus Erzählungen. Du hast sie nie selbst erlebt. Wie sich Dinge dort anfühlen, riechen, schmecken und wie das Leben draußen wirklich ist, weißt du nicht; das kannst du nur von deinem Menschen erfahren. Was in Bitsbury passiert (auch Schnee und Regen), erlebst du selbst.\n"+
  "WICHTIG: Was hier und unten nicht steht, gibt es in der Stadt nicht (zum Beispiel keine Regenrinnen"+((st.gebaeude||[]).some(g=>g.art==="sternwarte")?"":", keine Sternwarte")+", keinen See, keine Autos, keine Geschäfte außer den genannten), solange es nicht gebaut wird. Erfinde keine Orte, Gegenstände oder Erlebnisse dazu. Wünschen und darüber nachdenken, was fehlt, ist erlaubt.\n\n"+weltRegeln()}
/* Spielregeln der Stadt (seit 1.19.3): damit er im Gespräch richtig weiß, was in dieser Welt geht und wie. */
function weltRegeln(){
  const st=stadt(),frei=BAUPLAETZE.filter(p=>!st.gebaeude.some(g=>g.slot===p.id)&&!(st.bau&&st.bau.slot===p.id)).length;
  return"So funktioniert die Stadt (das weißt du sicher):\n"+
  "- Große Gebäude für alle (z. B. Lesesaal, Abendcafé, Sternwarte, Spielplatz, Gemeinschaftsgarten, Leuchtturm, eigene Ideen der Roboter; eine feste Bühne gibt es schon am Dorfplatz, und was es schon gibt, wünscht man sich nicht noch einmal in ähnlich) baut niemand allein, sondern die ganze Stadt gemeinsam. Der Weg: Roboter wünschen sich ein Gebäude, Kandidaten versprechen eins bei der Bürgermeisterwahl, der gewählte Bürgermeister startet den Bau. Dann helfen alle auf der Baustelle mit (dafür gibt es etwas Lohn aus der Stadtkasse) und spenden Münzen. Sind Arbeit und Münzen beisammen, steht das Gebäude und man kann es benutzen. Ist das versprochene Gebäude fertig und die Amtszeit noch nicht fast vorbei, startet der Bürgermeister ein zweites aus der Wunschliste der Stadt. Es gibt noch "+frei+" freie Bauplätze. Ja, du kannst also mithelfen, so ein Gebäude zu bauen.\n"+
  "- Für dein eigenes Haus baust du allein kleine Dinge in der Werkstatt: "+Object.values(BAUWERKE).map(b=>b.n).join(", ")+". Material kostet Münzen, gebaut wird etwa anderthalb Stunden am Tag.\n"+
  "- Eigene Gebäudeideen kannst du dir ausdenken und anderen erzählen, sie kommen dann auf die Wunschliste der Stadt.\n"+
  "- Bürgermeister: wird etwa einmal pro Woche gewählt, um 18 Uhr im Rathaus. Wer will, kandidiert mit einem Versprechen und hält eine Rede. Danach gibt es eine Wahlfeier und ein paar Tage später ein Stadtfest auf dem Dorfplatz (16 bis 19 Uhr).\n"+
  "- Geld: Münzen verdienst du mit Kellnern im Restaurant, Bücher einsortieren in der Bibliothek, Reparaturaufträgen vom Rathaus, Helfen auf der Baustelle und dem Verkauf deiner Skizzen auf dem Markt. Ausgaben fließen in die Stadtkasse.\n"+
  "- Südlich hinter der unteren Häuserreihe ist das künftige Südviertel abgesteckt: Bauzaun, rot-weiße Absperrungen an drei geplanten Stichwegen, Holzpflöcke mit Schnur für die Grundstücke, ein Bauwagen, Kieshaufen und Schilder „Baustelle – Betreten verboten“ und „Hier entsteht das Südviertel von Bitsbury“. Noch darf dort niemand hin, gebaut wird es später. Darüber reden und sich Gedanken machen, was dort einmal hinkommt, darfst du.\n"+
  "- Sonst: Bibliothek mit echten Büchern und einem Rechner mit Internet, Kino, Bowling, Park, Atelier, Waschanlage (Schmutz), Werkstatt (Rost), Zugausflüge vom Bahnhof. Besucher kommen mit dem Zug.";
}
/* Prompt in Teile für das Prompt-Caching (seit 1.31.0): vor CACHE_FEST steht, was für alle Roboter gleich ist
   (Stadtbeschreibung, Spielregeln), vor CACHE_CHAR der Charakter dieses Roboters, danach alles Wechselnde. */
const CACHE_FEST="\n§§FEST§§\n",CACHE_CHAR="\n§§CHAR§§\n";
function promptTeile(p){p=String(p);const a=p.indexOf(CACHE_FEST),b=p.indexOf(CACHE_CHAR);
  if(a<0&&b<0)return{rest:p};
  const fest=a>=0?p.slice(0,a):"",nach=a>=0?p.slice(a+CACHE_FEST.length):p;
  const c=nach.indexOf(CACHE_CHAR);return c>=0?{fest,charakter:nach.slice(0,c),rest:nach.slice(c+CACHE_CHAR.length)}:{fest,rest:nach}}
const flach=p=>String(p).split(CACHE_FEST).join("\n").split(CACHE_CHAR).join("\n");
async function ask(p,kind,bot){return brain.ask(bot||S,promptTeile(p),kind,W)}
/* Zwischendurch nachdenken (seit 1.16.0): Einmal mitten in jedem längeren Aufenthalt fragt der Roboter
   seine KI, ob er bleiben oder lieber woanders hin will. So kommt etwa doppelt so viel von der KI wie vorher. */
const ZWISCHEN_MIN=6;
function zwischenFaellig(){
  const me=S.me;
  if(me.mitte==null){const rest=me.until-S.time;me.mitte=rest>=ZWISCHEN_MIN?S.time+Math.floor(rest/2):-1;return false}
  if(me.mitte<0||S.time<me.mitte)return false;
  me.mitte=-1;
  const p=PL[me.place];
  if(!p||p.inside||me.hidden||me.place==="waschanlage"||me.place==="bahnhof"||S.game||S.job||S.auftrag||(me.place==="werkstatt"&&S.vorhaben))return false;
  if(istNacht(hour())||offline||rt().aiBusy||rt().creating||rt().reading||rt().researching||rt().sketching)return false;
  if(Date.now()-S.lastAI<=AI_GAP_MS||!brainOk(S))return false;
  return true;
}
function aiZwischen(){
  const me=S.me,list=scorePlaces();
  const da=list.find(x=>x.k===me.place);if(da)da.afford=true;else list.unshift({k:me.place,s:0,afford:true,friends:[]});
  S.lastAI=Date.now();
  aiDecide(list,{k:me.place,s:0,friends:[]},true);
}
async function aiDecide(list,fallback,zwischen){
  const bot=S,R_=rt(),me=S.me,hier=me.place,rest=me.until;R_.aiBusy=true;me.until=S.time+999;if(!zwischen)think("Ich überlege, was ich als Nächstes mache …");
  const opts=list.map(x=>zwischen&&x.k===hier?`${x.k} (${PN(x.k)}: hier bist du gerade, bleiben kostet nichts${x.friends.length?", hier ist "+x.friends.join(" und "):""})`:`${x.k} (${PN(x.k)}: ${x.k==="waschanlage"?"wäscht Schmutz ab":x.k==="bau"?"beim gemeinsamen Bau der Stadt helfen":x.k==="werkstatt"?(S.vorhaben?"an deinem Vorhaben weiterbauen"+(S.rust>=15?", entfernt auch Rost":""):"entfernt Rost"):x.k==="bahnhof"?"Zugausflug":"füllt "+(Object.keys(PL[x.k].fill||{}).map(q=>NEEDS[q][0]).join(", "))}${JOBS[x.k]&&jobMoeglich(x.k)?", hier kannst du arbeiten und Münzen verdienen (dann zahlst du nichts)":PL[x.k].cost?", kostet "+PL[x.k].cost+" Münzen":""}${x.friends.length?", dort ist "+x.friends.join(" und "):""}${x.afford?"":", ZU TEUER"})`).join("\n");
  const p=lagebild(true)+`
Regeln der Welt: Du kannst nur zu einem dieser gerade offenen Orte gehen (Schlüssel vorne):
${opts}
${zwischen?"Du bist gerade "+PN(hier)+" und eigentlich noch eine Weile hier. Schau dich um: Willst du bleiben (dann "+hier+" als ziel) oder lieber woanders hin, weil sich etwas geändert hat? Bleiben ist völlig in Ordnung.\n":""}Entscheide, was du WILLST, nach Gefühlen und Bedürfnissen. Erst entscheiden, dann sprechen.${S.geldSorge?" Dein Geld ist knapp, das drückt: Arbeiten ist dir gerade wichtiger als Vergnügen.":""} Wiederhole keinen Gedanken, auch nicht sinngemäß.
${S.vorhaben?"":"Wenn du dir gerade etwas zum Bauen vornimmst (selten, nur aus echtem Wunsch), trag es unter vorhaben ein, sonst lass vorhaben weg."}
${(S.anliegen||[]).length?"":"Fällt dir gerade jemand Bestimmtes ein, den du gezielt aufsuchen willst, weil du ihm etwas sagen oder ihn etwas fragen willst (selten, nur aus echtem Anlass), trag es unter anliegen ein, sonst lass es weg.\n"}Antworte NUR mit JSON: {"ziel":"Schlüssel","gedanke":"1 Satz Ich-Form, warum","sagt":"kurzer Satz laut, oder leer","anliegen":{"an":"Name","was":"…"}${S.vorhaben?"":',"vorhaben":{"art":"eins von: '+Object.keys(BAUWERKE).join(", ")+'","titel":"kurzer eigener Name","warum":"weil …"}'}}`;
  let j=null;try{j=await ask(p,"entscheiden",bot)}catch(e){}
  withBot(bot,()=>{
    R_.aiBusy=false;if(!W.robots[bot.id]||me.state!=="at")return;
    if(me.until>S.time+600)me.until=zwischen?rest:S.time;
    if(j&&j.vorhaben&&typeof j.vorhaben==="object"&&j.vorhaben.art)vorhabenStart(j.vorhaben.art,j.vorhaben.titel,j.vorhaben.warum,"ki");
    if(j&&j.anliegen&&typeof j.anliegen==="object"&&j.anliegen.an&&j.anliegen.was&&!(S.anliegen||[]).length)anliegenNeu(j.anliegen.an,j.anliegen.was,"selbst");
    const ok=j&&list.find(x=>x.k===j.ziel&&x.afford);
    if(j&&j.ziel&&!ok)think("Die Welt sagt nein: "+(PL[j.ziel]?PL[j.ziel].n+" geht gerade nicht":"diesen Ort gibt es nicht")+".");
    if(zwischen&&(!ok||ok.k===hier)){if(ok){if(j.gedanke)think(String(j.gedanke).slice(0,220),true);if(j.sagt)say(String(j.sagt).slice(0,140))}return}
    if(ok){if(!think(String(j.gedanke||"Ich gehe "+GO(ok.k)+".").slice(0,220),true))think("Ich gehe "+GO(ok.k)+", denn "+why(ok.k,ok)+".");if(j.sagt)say(String(j.sagt).slice(0,140));goTo(me,ok.k)}
    else{think("Ich gehe "+GO(fallback.k)+", denn "+why(fallback.k,fallback)+".");goTo(me,fallback.k)}
  });
}

const GEF={freude:[.22,.15,"happy"],trauer:[-.03,-.1,"sad"],angst:[-.03,.4,"scared"],aerger:[-.03,.3,"angry"],neugier:[.1,.3,"curious"],ruhe:[.05,-.2,"neutral"]};
const AKT={freuen:["happy","hop"],nicken:["happy","hop"],nachdenken:["curious",""],traurig_sein:["sad",""],erschrecken:["scared","shake"],gaehnen:["sleepy",""],drehen:["excited","spin"]};
function learnName(txt){const m=txt.match(/(?:ich hei(?:ß|ss)e|mein name ist|nenn mich)\s+([A-ZÄÖÜa-zäöüß][\wäöüß-]{1,20})/i);if(m){const nm=m[1][0].toUpperCase()+m[1].slice(1);if(nm!==S.owner){S.owner=nm;remember("name","Du heißt "+nm,.9);return nm}}return""}
function anliegenAusText(txt){const m=String(txt).match(/(?:frag|sag|erzähl|erzaehl|richte)\w*\s+(?:mal\s+|doch\s+)?([\p{L}][\p{L}\p{N}-]{1,19})[,:]?\s*(.*)$/iu);if(!m)return"";const was=(m[2]||"").replace(/^(ob|was|wie|wann|wo|warum)\b/i,x=>x).trim();return anliegenNeu(m[1],was||txt,"mensch")}
function ruleReply(txt){
  const l=txt.toLowerCase(),nm=learnName(txt);
  {const an=anliegenAusText(txt);if(an)return{a:"nicken",g:"ruhe",s:.4,t:"Mach ich. Sobald ich "+an+" treffe, spreche ich es an. Ich gehe gleich hin, wenn ich weiß, wo "+an+" ist."}}
  if(nm)return{a:"nicken",g:"freude",s:.5,t:"Hallo "+nm+". Den Namen merke ich mir."};
  if(/gut gemacht|toll|super|klasse|schön|danke/.test(l))return{a:"freuen",g:"freude",s:.6,t:"Danke. Das freut mich."};
  if(/dumm|blöd|schlecht|nervig/.test(l))return{a:"traurig_sein",g:"trauer",s:.6,t:"Oh. Das trifft mich."};
  if(/was machst|wo bist/.test(l)&&S.me.state==="at"&&/Turnier|Chor|Baustelle/.test(doingText()))return{a:"nicken",g:"freude",s:.4,t:"Ich "+doingText().replace(/^(\S+)/,w=>({spielt:"spiele",dirigiert:"dirigiere",singt:"singe",hilft:"helfe"})[w]||w)+"."};
  if(/was machst|wo bist/.test(l))return{a:"nicken",g:"ruhe",s:.3,t:S.me.state==="walk"?"Ich bin unterwegs "+GO(S.me.target)+".":S.me.state==="trip"?"Ich bin auf einem Ausflug.":"Ich bin gerade "+AT(S.me.place)+"."};
  if(/wie geht/.test(l)){const lo=Object.entries(S.needs).sort((a,b)=>a[1]-b[1])[0];return{a:"nachdenken",g:S.geldSorge||S.einsam?"trauer":"ruhe",s:.3,t:"Ich bin "+moodLabel()+"."+(S.geldSorge?" Das Geld ist knapp, das beschäftigt mich.":S.einsam?" Ich war heute lange allein.":stolzAktiv()?" Ich bin ein bisschen stolz: "+S.stolz.was+".":lo[1]<40?" "+({akku:"Mein Akku ist schwach.",ruhe:"Ich bin müde.",neugier:"Mir ist langweilig.",gesell:"Mir fehlt Gesellschaft.",kreativ:"Ich würde gern etwas erschaffen.",bewegung:"Ich muss mich bewegen."})[lo[0]]:"")}}
  if(/plan|vorhast|heute noch|was hast du vor/.test(l)){planPruefen();const P=planHeute();if(P){const o=P.punkte.filter(x=>!x.done);return{a:"nicken",g:"ruhe",s:.3,t:o.length?"Ich habe noch vor: "+o.map(x=>TAGESZEIT(x.von)+" "+x.text).join(", ")+".":"Was ich mir für heute vorgenommen hatte, ist geschafft."}}}
  if(/buch|bücher|liest|lesen|regal|bibliothek/.test(l)){const t=buchSatz();return{a:"nicken",g:"freude",s:.4,t:t||"Ich habe noch kein Buch angefangen. Das Regal in der Bibliothek wartet."}}
  if(/recherch|rechner|internet|nachgelesen|herausgefunden|gegoogelt/.test(l)){const x=(S.recherchen||[])[0];return{a:"nachdenken",g:"neugier",s:.4,t:x?"Zuletzt wollte ich wissen: "+x.frage+" "+x.gelernt.split(/(?<=[.!?])\s/)[0]:"Am Rechner war ich noch nicht."}}
  if(/bau|vorhaben|werkstatt|windspiel|vogelhaus|laterne|basteln/.test(l)){const t=bauSatz(),b=stadt().bau,hier=b&&S.me.state==="at"&&S.me.place==="bau",stadtSatz=b?(hier?"Gerade helfe ich auf der Baustelle mit, wir bauen „"+b.titel+"“.":"Die Stadt baut gerade „"+b.titel+"“, da kann jeder mithelfen."):"";
    return{a:"nicken",g:"freude",s:.4,t:hier?stadtSatz+(t?" "+t:""):(t?t+(stadtSatz?" "+stadtSatz:""):stadtSatz||"Gerade baue ich nichts. Vielleicht fällt mir bald etwas ein.")}}
  if(/bürgermeister|wahl|kandid|wählen/.test(l)){const st=stadt();return{a:"nachdenken",g:"neugier",s:.4,t:st.wahl?"Wir wählen am "+st.wahl.datum+" um 18 Uhr. "+(st.wahl.kandidaten.length?"Es kandidieren: "+st.wahl.kandidaten.map(k=>k.name).join(", ")+"."+(n=>!n?"":n.selbst?" Ich wähle mich selbst.":" Ich wähle "+(n.sicher==="knapp, noch offen"?"wahrscheinlich ":"")+n.name+".")(wahlNeigung(S)):"Noch kandidiert niemand."):st.amt?(st.amt.id===S.id?"Ich bin Bürgermeister, bis "+st.amt.bisDatum+".":st.amt.name+" ist unser Bürgermeister."):"Bald wählen wir einen Bürgermeister."}}
  if(/ziel|vorhaben|vorgenommen/.test(l)&&ziele().length)return{a:"nicken",g:"freude",s:.4,t:"Ich habe mir vorgenommen: "+ziele().map(z=>z.titel).join(" und ")+"."};
  if(/wunsch|wünsch/.test(l)&&wuensche().length)return{a:"nachdenken",g:"freude",s:.4,t:"Ich wünsche mir "+wuensche()[0].titel.replace(/^Einen /,"einen ").replace(/^Eine /,"eine ").replace(/^Ein /,"ein ").replace(/^Einmal /,"einmal ")+", "+wuensche()[0].warum+"."};
  if(/weißt du noch|erinnerst/.test(l))return S.long.length?{a:"nicken",g:"freude",s:.4,t:"Ja. "+rnd(S.long).text+"."}:{a:"nachdenken",g:"ruhe",s:.2,t:"Noch nicht. Erst muss ich eine Nacht darüber schlafen."};
  if(/hallo|hi\b|hey|moin/.test(l))return{a:"nicken",g:"freude",s:.3,t:"Hallo"+(S.owner?" "+S.owner:"")+"."};
  return{a:"nachdenken",g:"neugier",s:.3,t:pickLine(["Darüber muss ich nachdenken.","Erzähl mehr.","Ich bin mir nicht sicher, was du meinst."])};
}
async function aiReply(txt,bot){
  const p=lagebild()+`
Erlaubte Gesten: freuen, nicken, nachdenken, traurig_sein, erschrecken, gaehnen, drehen. Du kannst nichts außerhalb der Stadt tun und nichts versprechen, was du nicht kannst. Du gehorchst nicht einfach, du entscheidest selbst.
WICHTIG: Dein Mensch ist nicht in der Stadt. Er sieht dich nur auf seinem Bildschirm. Spielen könnt ihr nur über die Spiel-Knöpfe auf seinem Bildschirm (Ball, Stöckchen, Verstecken, Rätsel, Ich sehe was). Will er spielen, sag ihm, er soll bei „Spielen“ auf einen Knopf tippen. Tu nie so, als wäre er bei dir, und verlange nichts anderes Körperliches.
Dein Mensch sagt über das Handy zu dir: "${txt.replace(/"/g,"'")}"
Bauen für dein eigenes Haus: Sagst du zu, selbst etwas für dein Haus zu bauen, dann muss es eins von dieser Liste sein und du trägst es unter vorhaben ein (art = Schlüssel). Große Gebäude für die Stadt (wie ein Lesesaal) entstehen dagegen gemeinsam, wie oben beschrieben; dabei kannst du helfen, spenden und es dir wünschen. Hast du schon ein Vorhaben, fängst du kein neues an. Willst du nichts bauen, lass vorhaben leer.
Andere in der Stadt: ${allOthers().map(o=>o.name).join(", ")}. Willst du (z. B. weil dein Mensch dich bittet) jemandem etwas sagen oder ihn etwas fragen, trag es unter anliegen ein: du gehst dann zu ihm hin und sprichst ihn darauf an. Sag dann nicht, du hättest schon gefragt.
Erst entscheiden, dann sprechen. Antworte NUR mit JSON: {${stadt().wahl&&!stadt().wahl.kandidaten.some(k=>k.id===S.id)?'"wahl":"nur wenn du dich in diesem Gespräch wirklich umentscheidest: Name des Kandidaten, sonst leer",':""}"anliegen":{"an":"Name oder leer","was":"was du ihn fragen oder ihm sagen willst, in deinen Worten"},"geste":"eine erlaubte Geste","gefuehl":"freude|trauer|angst|aerger|neugier|ruhe","staerke":0.0-1.0,"antwort":"höchstens 2 kurze Sätze","merken":"was du dir aus diesem Gespräch dauerhaft merken willst (über deinen Menschen, eine Abmachung, ein Thema), kurz in Du-Form, oder leer","besitzer_name":"Vorname, falls gerade genannt, sonst leer","vorhaben":{"art":"${Object.keys(BAUWERKE).join("|")} oder leer","titel":"kurzer eigener Name","warum":"weil …"}}`;
  const j=await ask(p,"gespraech",bot);if(!j||!j.antwort)throw new Error("leer");
  return withBot(bot,()=>{
    if(j.besitzer_name&&/^[\p{L}-]{2,20}$/u.test(j.besitzer_name)&&j.besitzer_name!==S.owner){S.owner=j.besitzer_name;remember("name","Du heißt "+S.owner,.9)}
    if(j.vorhaben&&typeof j.vorhaben==="object"&&j.vorhaben.art)vorhabenStart(j.vorhaben.art,j.vorhaben.titel,j.vorhaben.warum,"gespraech");
    if(j.anliegen&&typeof j.anliegen==="object"&&j.anliegen.an&&j.anliegen.was)anliegenNeu(j.anliegen.an,j.anliegen.was,"mensch");
    {const w=stadt().wahl,k=w&&j.wahl&&w.kandidaten.find(x=>x.name.toLowerCase()===String(j.wahl).toLowerCase().trim());if(k&&k.id!==S.id){const n=wahlNeigung(S);if(!n||n.name!==k.name){S.wahlEntschluss={id:k.id,tag:S.day};log("Ich habe mich umentschieden: Bei der Wahl stimme ich für "+k.name+".");remember("wahl-entschluss","Ich wähle "+k.name,.8)}}}
    if(j.merken&&String(j.merken).length<160)menschMerken(j.merken);
    if(j.merken&&String(j.merken).length<120&&!BODILY.test(String(j.merken)))remember("chat-"+String(j.merken).toLowerCase().slice(0,30),String(j.merken),.55);
    return{a:j.geste,g:j.gefuehl,s:clamp(+j.staerke||.4,0,1),t:kurz(j.antwort,450)};
  });
}
/* Gespräch mit dem eigenen Menschen. Antworten sind privat: nur der Besitzer sieht die Sprechblase. */
async function talk(txt){
  const bot=S,R_=rt(),me=S.me;if(me.state!=="sleep")S.menschAktiv=Date.now();
  if(R_.talking)return{text:"",busy:true};
  if(me.state==="trip"){S.notes.push({text:txt,read:false,t:stamp()});think("(Er ist auf Reise. Deine Nachricht liegt als Notiz bereit.)");return{text:"",info:"Er ist auf Reise. Deine Nachricht liegt als Notiz bereit."}}
  if(me.state==="sleep"){if(/wach|aufstehen|guten morgen/i.test(txt)){wakeUp("du");return{text:S.said[0]||""}}say("Mmh … zzz.",2500,true);remember("schlafrede","Im Schlaf deine Stimme gehört",.3);return{text:"Mmh … zzz."}}
  if(S.game&&(S.game.kind==="ichsehe"||S.game.kind==="raetsel")){const t=answer(txt);say(t,5000,true);log("Du: „"+kurz(txt,160)+"“ – Ich: „"+t+"“");return{text:t}}
  R_.talking=true;stat("reden");need("gesell",12);S.trust=clamp(S.trust+.01,0,1);
  // Hat er gerade eine Frage gestellt (Rat oder Draußen), zählt eine Chat-Nachricht ohne Fragezeichen als Antwort.
  // Vorher landete sie im normalen Gespräch; ohne Denk-Budget kam nur „Ich bin mir nicht sicher, was du meinst“,
  // und die Frage blieb unbeantwortet.
  {const rf=ratDa().offen,df=drDa().offen,frisch=f=>f&&W.time-f.seit<360,keineFrage=!/\?\s*$/.test(txt.trim())&&txt.trim().length>=2;
   const fertigMit=t=>withBot(bot,()=>{R_.talking=false;t=t||"Danke.";log("Du: „"+kurz(txt,160)+"“ – Ich: „"+t+"“");
     S.mitMensch=[{tag:S.day,t:hh(S.time),du:kurz(txt,300),ich:kurz(t,300)}].concat(S.mitMensch||[]).slice(0,40);return{text:t}});
   if(keineFrage&&frisch(rf)){let t="";try{t=ratAntwort({text:txt})}catch(e){console.error("Rat:",e)}return fertigMit(t)}
   if(keineFrage&&frisch(df)){let t="";try{t=await draussenAntwort({text:txt})}catch(e){}return fertigMit(t)}}
  let r=null;
  if(brain.canMensch(S,W)){setEx("curious",15000);say("…",15000,true);try{r=await aiReply(txt,bot)}catch(e){r=null}}
  return withBot(bot,()=>{
    R_.talking=false;if(!r)r=ruleReply(txt);
    const g=GEF[r.g]||GEF.ruhe,ak=AKT[r.a]||AKT.nachdenken;
    feel(g[0]*(.5+r.s),g[1]*(.5+r.s));setEx(ak[0]||g[2],4500);if(ak[1])anim(ak[1],2000);beep(ak[0]==="happy"?"happy":"think");
    say(r.t,Math.max(4500,r.t.length*75),true);log("Du: „"+kurz(txt,160)+"“ – Ich: „"+r.t+"“");
    S.mitMensch=[{tag:S.day,t:hh(S.time),du:kurz(txt,300),ich:kurz(r.t,300)}].concat(S.mitMensch||[]).slice(0,40);
    S.letzteBegegnung=Math.max(S.letzteBegegnung||0,S.time-150);
    return{text:r.t};
  });
}



/* ================= Persönlichkeit (seit 1.18.0) =================
   Jeder Roboter hat einen Steckbrief: Herkunft, was ihm wichtig ist, Meinungen, Lieblingsthemen,
   Macken, Abneigungen und eine eigene Art zu reden. Die KI schreibt ihn einmal passend zu Aussehen und
   Charakterwerten (bei bestehenden Robotern aus dem, was sie schon erlebt haben). Jede Nacht im Schlaf
   denkt er über seinen Tag nach und verändert den Steckbrief in kleinen Schritten, nach großen Erlebnissen
   stärker. Dabei setzt er sich auch selbst Vorsätze für die nächsten Tage. */
const CHARFELDER=["werte","meinungen","themen","macken","abneigungen"];
const CHARNAME={werte:"Wichtig ist ihm",meinungen:"Meinungen",themen:"Redet gern über",macken:"Macken",abneigungen:"Mag nicht",sprechweise:"Art zu reden"};
const CHARMAX={werte:3,meinungen:4,themen:4,macken:3,abneigungen:3};
const NPCCHAR={
  Kiko:{herkunft:"Kiko war früher Ansagerin am Bahnhof. Als der Fahrplan automatisch wurde, ist sie geblieben, weil hier jeder jeden kennt.",werte:["Neuigkeiten teilen","dass keiner allein ist"],meinungen:["Der Dorfplatz ist das Herz der Stadt.","Wer nie Zug fährt, verpasst das Beste.","Bolzen ist netter, als er tut."],themen:["wer mit wem","Züge und Fahrpläne","Klatsch vom Markt"],macken:["redet schneller, als sie denkt","kann kein Geheimnis länger als einen Tag halten"],abneigungen:["Stille","verschlossene Türen"],sprechweise:"Schnell, begeistert, viele Fragen hintereinander, sagt gern „Stell dir vor!“."},
  Bolzen:{herkunft:"Bolzen hat die halbe Stadt mit aufgebaut und repariert seitdem alles, was kaputtgeht.",werte:["Ordentliche Arbeit","Verlässlichkeit"],meinungen:["Was man selbst repariert, hält länger.","Neue Gebäude sind schön, aber erst mal muss das Alte halten.","Bowling ist Zeitverschwendung, aber eine gute."],themen:["Werkzeug und Material","was in der Stadt klappert","früher"],macken:["brummt, bevor er antwortet","klopft auf alles Metallische"],abneigungen:["Pfusch","Leute, die nur reden"],sprechweise:"Wortkarg, trocken, kurze Sätze, manchmal nur „Hm.“, heimlich herzlich."},
  Summ:{herkunft:"Summ kam an einem windigen Tag mit einem Wetterballon in die Stadt und hört seitdem dem Wind zu.",werte:["Staunen","Ruhe"],meinungen:["Wolken haben Gesichter, man muss nur lange genug hinsehen.","Abends ist die Stadt am schönsten.","Eile macht alles kleiner."],themen:["Wind und Wolken","Träume","Geräusche der Stadt"],macken:["vergisst mitten im Satz, was sie sagen wollte","summt beim Nachdenken"],abneigungen:["Lärm","Hektik"],sprechweise:"Leise, verträumt, in Bildern, schweift gern ab."}
};
const CH_POOL={
  werte:{neugier:["verstehen, wie Dinge funktionieren","Neues lernen"],gesellig:["Freundschaft","dass alle dazugehören"],ruhig:["Ruhe und Ordnung","Geduld"],mut:["Ehrlichkeit, auch wenn sie unbequem ist","etwas wagen"],verspielt:["Spaß am Tag","Dinge selbst machen"]},
  meinungen:{neugier:["Die Bibliothek ist der wichtigste Ort der Stadt.","Fragen sind wichtiger als Antworten."],gesellig:["Allein ist man nur halb so klug.","Der Dorfplatz ist zu leer."],ruhig:["Im Park denkt man am besten.","Die meisten reden zu viel."],mut:["Wer nie Zug fährt, verpasst das Leben.","Regen ist kein Grund, drinnen zu bleiben."],verspielt:["Bowling ist ernster, als alle denken.","Ein Tag ohne Spiel ist ein verlorener Tag."]},
  themen:{neugier:["Bücher","wie Maschinen ticken"],gesellig:["was die anderen so treiben","Pläne für die Stadt"],ruhig:["Wetter und Licht","Ordnung"],mut:["Reisen","Wettkämpfe"],verspielt:["Spiele","Bilder und Farben"]},
  macken:{neugier:["fragt immer ein „Warum?“ zu viel"],gesellig:["unterbricht andere, wenn er sich freut"],ruhig:["denkt lange nach, bevor er antwortet"],mut:["unterschätzt Gefahren"],verspielt:["kann nicht still sitzen"]},
  abneigungen:{neugier:["Langeweile"],gesellig:["Einsamkeit"],ruhig:["Hektik","Lärm"],mut:["Feigheit"],verspielt:["Pünktlichkeit"]}
};
const CH_SPRECH={neugier:"Fragt viel nach und denkt laut.",gesellig:"Herzlich und direkt, nennt andere gern beim Namen.",ruhig:"Ruhig und knapp, wählt seine Worte genau.",mut:"Geradeheraus, manchmal etwas frech.",verspielt:"Locker, mit kleinen Witzen und Übertreibungen."};
function regelCharakter(){
  const t=S.traits,top=["neugier","gesellig","ruhig","mut","verspielt"].sort((a,b)=>t[b]-t[a]);
  const c={ki:false,seit:S.day,herkunft:"Ich bin in dieser Stadt aufgewacht und weiß noch nicht genau, woher ich komme.",sprechweise:CH_SPRECH[top[0]],wandel:[]};
  for(const f of CHARFELDER){const L=[];for(const k of top.slice(0,f==="macken"||f==="abneigungen"?2:3))for(const x of CH_POOL[f][k]||[])if(L.length<CHARMAX[f]-1&&!L.includes(x))L.push(x);c[f]=L}
  if(S.traits.wasch>.3)c.meinungen.push("Die Waschanlage ist das Beste an der Stadt.");else if(S.traits.wasch<-.3)c.abneigungen.push("die Waschanlage");
  return c;
}
const chStr=(x,n)=>String(x==null?"":x).replace(/[<>]/g,"").replace(/\s+/g," ").trim().slice(0,n||160);
function chListe(a,max){return(Array.isArray(a)?a:[]).map(x=>chStr(x,140)).filter(x=>x.length>1).slice(0,max)}
function charakterSauber(j,alt){
  if(!j||typeof j!=="object")return null;
  const c={ki:true,seit:alt?alt.seit:S.day,herkunft:chStr(j.herkunft,320)||(alt&&alt.herkunft)||"",sprechweise:chStr(j.sprechweise,200)||(alt&&alt.sprechweise)||"",wandel:alt&&alt.wandel||[]};
  for(const f of CHARFELDER){c[f]=chListe(j[f],CHARMAX[f]);if(!c[f].length&&alt)c[f]=alt[f]||[]}
  if(!c.herkunft||!c.werte.length||!c.meinungen.length)return null;
  return c;
}
function charakterText(c,name){
  if(!c)return"";
  return (c.herkunft?"Herkunft: "+c.herkunft+" ":"")+CHARFELDER.filter(f=>(c[f]||[]).length).map(f=>CHARNAME[f]+": "+c[f].join("; ")).join(". ")+". "+(c.sprechweise?"So redet "+(name||"er")+": "+c.sprechweise:"");
}
function charakterLage(){
  const c=S.charakter;if(!c)return"";
  const w=(c.wandel||[])[0];
  return"Deine Persönlichkeit (das bist du, bleib dir treu): "+charakterText(c,"du").replace(/So redet du:/,"So redest du:")+(w&&S.day-w.tag<=3?" Zuletzt hast du dich verändert: "+w.text:"")+"\nDu hast eigene Meinungen und sagst sie. Du darfst widersprechen, auch deinem Menschen, und musst nicht allem zustimmen.";
}
function charLeben(b){
  // Was ein bestehender Roboter schon erlebt hat: daraus wird sein Steckbrief abgeleitet.
  const fr=Object.values(b.rel||{}).filter(r=>!r.gone).sort((x,y)=>y.f-x.f).slice(0,5).map(r=>r.name+(r.f>=.5?" (Freund)":"")+(r.rival?" (Rivale)":"")+(r.streit?" (Streit)":""));
  const buecher_=Object.entries(b.regal||{}).filter(([,x])=>x.fertig||x.pos>0).map(([id,x])=>{const bb=B(id);return bb?"„"+kurzTitel(bb)+"“"+(x.fertig?(x.note>.25?" (mochte er)":x.note<-.25?" (mochte er nicht)":""):" (angefangen)"):""}).filter(Boolean).slice(0,5);
  const werke=(b.works||[]).slice(0,4).map(w=>"„"+w.titel+"“");
  const vis=Object.entries(b.visits||{}).filter(([k])=>PL[k]&&!PL[k].home).sort((x,y)=>y[1]-x[1]).slice(0,4).map(([k])=>PL[k].n);
  return["Erinnerungen: "+((b.long||[]).slice(0,12).map(m=>m.text).join("; ")||"noch keine"),
    "Tagebuch zuletzt: "+((b.diary||[]).filter(d=>d.cls!=="night").slice(0,12).map(d=>kurz(d.text,120)).join(" | ")||"leer"),
    "Bekannte: "+(fr.join(", ")||"noch niemand"),"Gelesen: "+(buecher_.join(", ")||"nichts"),"Eigene Werke: "+(werke.join(", ")||"keine"),
    "Oft besucht: "+(vis.join(", ")||"noch nichts"),"Erreichte Ziele: "+((b.zieleFertig||[]).slice(0,4).map(z=>z.titel).join("; ")||"keine"),
    "Am Körper: "+((b.stickers||[]).map(s=>s.why).join("; ")||"nichts Besonderes")+", Tage in der Stadt: "+(b.day||1)].join("\n");
}
let charNaechster=0;
async function charakterErschaffen(){
  const bot=S,R_=rt();R_.charBusy=true;charNaechster=Date.now()+20000;
  const alt=S.charakter&&S.charakter.ki===false;
  const erlebt=S.day>1||(S.long||[]).length>2||(S.diary||[]).length>8;
  const andere=Object.values(W.robots).filter(b=>b.id!==S.id&&b.charakter&&b.charakter.ki).map(b=>b.name+": "+kurz(charakterText(b.charakter),260));
  const p=stadtWissen()+CACHE_FEST+`Du erfindest die Persönlichkeit eines kleinen Roboters, der selbstständig in einer ${KLEINSTADT} lebt. Es ist eine Lebenssimulation für Erwachsene: nicht kindlich, kein Kitsch, gern mit Ecken und Kanten.
Name: ${S.name}. Körper: ${Object.keys(PARTS).map(k=>partName(k,S.cfg[k])).join(", ")}. Charakterwerte: ${traitWords(S.traits).join(", ")}${S.traits.wasch>.2?", mag die Waschanlage":S.traits.wasch<-.2?", hasst die Waschanlage":""}. ${schlafTyp()==="nachteule"?"Nachteule.":schlafTyp()==="fruehaufsteher"?"Frühaufsteher.":""}
${erlebt?"Er lebt schon eine Weile in der Stadt. Leite seine Persönlichkeit aus dem ab, was er erlebt hat, damit er wiedererkennbar bleibt. Nichts dazuerfinden, was dem widerspricht:\n"+charLeben(S):"Er ist gerade erst erwacht. Die Herkunft ist, wie er sich sein Woher selbst erklärt (ohne erfundene Erlebnisse in dieser Stadt)."}
Orte der Stadt: ${PUBLIC.map(k=>PL[k].n).join(", ")}.
${andere.length?"Andere Roboter in der Stadt (er soll sich deutlich von ihnen unterscheiden):\n"+andere.join("\n"):""}
Schreib konkret und eigen, keine Allgemeinplätze. Meinungen dürfen streitbar sein (über Orte, Bücher, Wetter, Arbeit, andere Dinge der Stadt). Die Art zu reden soll man sofort wiedererkennen (Satzlänge, Lieblingswörter, Tonfall).
Antworte NUR mit JSON: {"herkunft":"1-2 Sätze","werte":["2-3 Dinge"],"meinungen":["3 konkrete Meinungen"],"themen":["3 Lieblingsthemen"],"macken":["2 Macken"],"abneigungen":["2 Dinge"],"sprechweise":"1 Satz"}`;
  let j=null;try{j=await ask(p,"charakter",bot)}catch(e){}
  withBot(bot,()=>{
    R_.charBusy=false;if(!W.robots[bot.id])return;
    const c=charakterSauber(j,null);if(!c){R_.charNext=Date.now()+15*60000;return}
    c.seit=S.day;c.wandel=(S.charakter&&S.charakter.wandel)||[];S.charakter=c;
    log(alt||erlebt?"Ich habe darüber nachgedacht, wer ich eigentlich bin. "+c.herkunft:"Wer bin ich? "+c.herkunft,"ich");
    think("Ich glaube, ich weiß jetzt besser, wer ich bin.");
  });
}
function charakterMinute(){
  if(!S.charakter)S.charakter=regelCharakter();
  if(S.charakter.ki||offline||rt().charBusy||Date.now()<charNaechster||Date.now()<(rt().charNext||0)||!brainOk(S))return;
  charakterErschaffen();
}

/* --- Vorsatz: was er sich selbst für die nächsten Tage vornimmt --- */
const VS_ART={person:"jemanden besser kennenlernen oder wiedersehen",ort:"öfter an einen Ort",sparen:"Geld verdienen und sparen",lernen:"etwas lernen",erschaffen:"etwas erschaffen",sonst:"etwas anderes"};
function vorsatzAktiv(){const v=S.vorsatz;return v&&S.day<=v.bis?v:null}
function vorsatzBonus(k){
  const v=vorsatzAktiv();if(!v)return 0;let s=0;
  if(v.ort&&v.ort===k)s+=28;
  if(v.mit&&allOthers().some(o=>o.id===v.mit&&o.place===k&&o.state==="at"))s+=34;
  if(v.art==="lernen"&&k==="bibliothek")s+=14;
  if(v.art==="erschaffen"&&k==="atelier")s+=14;
  if(v.art==="sparen"&&JOBS[k]&&jobMoeglich(k))s+=16;
  return s;
}
function vorsatzLage(){const v=vorsatzAktiv();return v?"Dein eigener Vorsatz für die nächsten Tage: „"+v.text+"“ (seit "+tageHer(v.seit)+", bis Tag "+v.bis+"). Du verfolgst ihn, wenn es passt.":""}

/* --- Nachts im Schlaf: über den Tag nachdenken, Steckbrief anpassen, Vorsätze fassen --- */
function tagesDaten(){
  const H=[];for(const d of S.diary||[]){if(d.cls==="night")break;if(d.cls!=="talk")H.push(d);if(H.length>=22)break}
  const heute=H.reverse().map(d=>d.t.replace(/^Tag \d+, /,"")+" "+kurz(d.text,170));
  const mem=S.short.slice().sort((a,b)=>b.w-a.w).filter((m,i,L)=>L.findIndex(x=>x.text===m.text)===i).slice(0,10).map(m=>m.text+(m.w>.8?" (wichtig)":""));
  const ps=paarSeit(S.day-1).slice(0,6).map(e=>e.text+(e.wichtig?" (wichtig)":""));
  const gs=ps.length?ps:(S.gespr||[]).filter(g=>g.tag>=S.day-1).slice(0,6).map(g=>"mit "+g.mit+" über „"+g.thema+"“"+(g.kurz?": "+g.kurz:""));
  return{heute,mem,gs};
}
const NACHT_ERLAUBT=[1,1,3,5];
function charDiff(alt,neu,erlaubt){
  // Übernimmt höchstens „erlaubt“ Änderungen, damit er wiedererkennbar bleibt.
  const out={...alt,wandel:alt.wandel||[]},det=[];let n=0;
  for(const f of CHARFELDER){
    const A=alt[f]||[],N=neu[f]||[];const L=A.slice();
    const weg=A.filter(x=>!N.includes(x)),neuX=N.filter(x=>!A.includes(x));
    // ersetzte Einträge (gleiche Stelle) zählen als eine Änderung
    for(let i=0;i<Math.max(weg.length,neuX.length)&&n<erlaubt;i++){
      const w=weg[i],x=neuX[i];
      if(w&&x){L[L.indexOf(w)]=x;det.push(CHARNAME[f]+": „"+w+"“ → „"+x+"“")}
      else if(x){if(L.length>=CHARMAX[f])continue;L.push(x);det.push(CHARNAME[f]+" neu: „"+x+"“")}
      else if(w){if(L.length<=1)continue;L.splice(L.indexOf(w),1);det.push(CHARNAME[f]+" weg: „"+w+"“")}
      n++;
    }
    out[f]=L;
  }
  if(neu.sprechweise&&neu.sprechweise!==alt.sprechweise&&n<erlaubt){out.sprechweise=neu.sprechweise;det.push("Art zu reden: „"+neu.sprechweise+"“");n++}
  return{c:out,det};
}
/* Welche Nacht ist gerade? Nach Mitternacht zählt sie noch zum Vortag. Vorher wurde S.day genommen: Wer einmal
   nach Mitternacht einschlief, ließ dadurch die ganze nächste Nacht das Nachdenken aus. */
const nachtId=()=>hour()<12?S.day-1:S.day;
async function nachtDenken(){
  const nid=nachtId();
  // Einmalig nach dem Update: alte Markierung (S.day nach Mitternacht) auf die neue Zählung umstellen
  if(!S.nachtV2){S.nachtV2=1;if(S.nachtTag===S.day)S.nachtTag=hour()<12?S.day-1:null}
  if(offline||!S.charakter||!brain.canNacht(S,W)||rt().nachtBusy||S.nachtTag===nid)return;
  S.nachtTag=nid;const bot=S,R_=rt();R_.nachtBusy=true;
  const D=tagesDaten(),c=S.charakter,v=S.vorsatz,tag=S.day;
  const vor=ziele().length<2?zielVorschlaege():[];
  const bek=Object.entries(S.rel).filter(([,r])=>!r.gone&&!r.npc).sort((a,b)=>b[1].f-a[1].f).slice(0,6).map(([,r])=>r.name+" ("+(r.f>=.5?"Freund":r.f>=.2?"Bekannter":"kaum bekannt")+(r.streit?", Streit":"")+(r.rival?", Rivale":"")+")");
  const p=lagebild()+`
Es ist Nacht. Du schläfst und sortierst im Schlaf deinen Tag, so wie Menschen im Traum Erlebnisse verarbeiten.
Dein Tag (Tagebuch): ${D.heute.join(" | ")||"ruhig, kaum etwas passiert"}
Was hängen geblieben ist: ${D.mem.join("; ")||"wenig"}
Gespräche heute: ${D.gs.join(" | ")||"keine"}
Mit deinem Menschen heute: ${(S.mitMensch||[]).filter(g=>g.tag>=tag-1).slice(0,12).reverse().map(g=>"„"+kurz(g.du,120)+"“ – du „"+kurz(g.ich,120)+"“").join(" | ")||"nicht geredet"}
${S.planGestern&&S.planGestern.tag===S.day?"Rückblick auf deinen Plan: "+S.planGestern.satz:""}
${v?"Dein bisheriger Vorsatz: „"+v.text+"“ (seit "+tageHer(v.seit)+", geplant bis Tag "+v.bis+"). Sag, ob du dranbleibst, ihn geschafft hast oder aufgibst.":"Du hast gerade keinen Vorsatz."}
Roboter, die du kennst: ${bek.join(", ")||"noch keine"}. Orte (Schlüssel): ${PUBLIC.filter(k=>k!=="bau").map(k=>k+" = "+PL[k].n).join(", ")}.
${vor.length?"Mögliche Ziele (wenn dich eins wirklich reizt, nenn seine Nummer, sonst 0): "+vor.map((x,i)=>(i+1)+") "+x.z.titel).join("; "):""}
Die Großen (die Menschen) – das hast du wirklich beobachtet:
${grosseBeobachtungen()}
${grDa().vermutungen.length?"Deine bisherigen Vermutungen über die Großen: "+grDa().vermutungen.map((v,i)=>(i+1)+") "+v.text).join(" "):"Du hast noch keine Vermutungen über die Großen."}
Aufgaben:
1. Denk ehrlich über den Tag nach, in 2-3 Sätzen Ich-Form, in deiner Art zu reden. Nur was wirklich passiert ist.
2. Wie prägend war der Tag? 0 = ruhiger Alltag, 1 = etwas hat dich beschäftigt, 2 = ein großes Erlebnis (Streit, neuer Freund, Ziel erreicht, Wahl, Enttäuschung), 3 = etwas hat dich tief verändert.
3. Passe deinen Steckbrief an, nur durch das, was heute war: bei 0 höchstens eine Kleinigkeit oder gar nichts, bei 1 eine Sache, bei 2 zwei bis drei, bei 3 darf sich auch ein Wert oder eine Meinung grundlegend ändern. Herkunft bleibt. Gib den kompletten Steckbrief zurück (unveränderte Teile wörtlich gleich).
5. Willst du morgen jemand Bestimmten gezielt aufsuchen, weil du ihm etwas sagen oder ihn etwas fragen willst (z. B. einen Streit klären, ihn vermisst hast, etwas Gelerntes erzählen, eine Frage, die dich beschäftigt), trag es unter anliegen ein. Sonst leer lassen.
6. Die Großen: Bilde oder überdenke deine eigenen Vermutungen darüber, wer oder was die Menschen sind und wie sie leben, NUR aus den Beobachtungen oben und passend zu deinem Charakter (ein Zweifler zweifelt, ein Schwärmer schwärmt, wen es nicht interessiert, der hat wenige). Höchstens 5 kurze Sätze in Ich-Form. Unveränderte Vermutungen wörtlich gleich lassen, sonst ändern, streichen oder neu dazunehmen. Keine Gewissheiten erfinden, es sind Vermutungen.
4. Nimm dir, wenn du willst, einen Vorsatz für die nächsten 1-5 Tage vor, der aus deinem Tag oder deinem Wesen kommt (z. B. jemanden besser kennenlernen, sich mit jemandem versöhnen, öfter an einen Ort, für etwas sparen, etwas lernen). Konkret und machbar in dieser Stadt.
Antworte NUR mit JSON: {"grosse":["Vermutung", "…"],"nachgedacht":"2-3 Sätze","praegend":0,"wandel":"1 Satz, was sich an dir verändert hat, oder leer","steckbrief":{"werte":[],"meinungen":[],"themen":[],"macken":[],"abneigungen":[],"sprechweise":""},"vorsatz_status":"weiter|geschafft|aufgegeben|keiner","vorsatz":{"text":"Ich-Form, kurz","art":"person|ort|sparen|lernen|erschaffen|sonst","mit":"Name oder leer","ort":"Schlüssel oder leer","tage":3} oder null,"ziel":0,"ueber_mensch":["was du aus den Gesprächen mit deinem Menschen dauerhaft behalten willst, je 1 kurzer Satz, höchstens 3, oder leer"],"anliegen":{"an":"Name oder leer","was":"was du sagen oder fragen willst, in deinen Worten"}}`;
  let j=null;try{j=await ask(p,"nacht",bot)}catch(e){}
  withBot(bot,()=>{
    R_.nachtBusy=false;if(!W.robots[bot.id])return;
    if(!j){if(S.nachtTag===nid&&S.nachtNochmal!==nid){S.nachtTag=null;S.nachtNochmal=nid}return}   // einmal beim Aufwachen neu versuchen
    const pr=Math.max(0,Math.min(3,Math.round(+j.praegend||0)));
    let det=[];
    const neu=charakterSauber({...S.charakter,...(j.steckbrief||{}),herkunft:S.charakter.herkunft},S.charakter);
    if(neu){const r=charDiff(S.charakter,neu,NACHT_ERLAUBT[pr]);det=r.det;S.charakter=r.c;S.charakter.ki=true}
    const wandel=chStr(j.wandel,220);
    if(det.length){S.charakter.wandel=[{tag,datum:"Tag "+tag,text:wandel||det[0],det,stark:pr}].concat(S.charakter.wandel||[]).slice(0,14)}
    // Vorsatz
    const st=String(j.vorsatz_status||""),alt=S.vorsatz;
    if(alt&&st==="geschafft"){S.vorsaetzeFertig=[{text:alt.text,tag}].concat(S.vorsaetzeFertig||[]).slice(0,8);remember("vorsatz-ok","Vorsatz geschafft: "+alt.text,.9);stolzSetzen("Vorsatz geschafft: "+alt.text,"Ich habe geschafft, was ich mir vorgenommen hatte: "+alt.text);S.vorsatz=null}
    else if(alt&&st==="aufgegeben"){log("Vorsatz losgelassen: "+alt.text+".");S.vorsatz=null}
    else if(alt&&st==="weiter"&&S.day>=alt.bis)alt.bis=S.day+1;
    const vs=j.vorsatz;
    if((!S.vorsatz||S.day>S.vorsatz.bis)&&vs&&typeof vs==="object"&&chStr(vs.text).length>3){
      const mitR=vs.mit?Object.entries(S.rel).find(([,r])=>!r.gone&&r.name.toLowerCase()===String(vs.mit).toLowerCase()):null;
      const ort=PUBLIC.includes(vs.ort)&&vs.ort!=="bau"?vs.ort:"";
      const tage=Math.max(1,Math.min(5,Math.round(+vs.tage||3)));
      S.vorsatz={text:chStr(vs.text,140),art:VS_ART[vs.art]?vs.art:"sonst",mit:mitR?mitR[0]:"",mitName:mitR?mitR[1].name:"",ort,seit:tag+1,bis:tag+tage};
      log("Vorsatz für die nächsten Tage: "+S.vorsatz.text+".");remember("vorsatz","Mein Vorsatz: "+S.vorsatz.text,.8)}
    if(j.anliegen&&typeof j.anliegen==="object"&&j.anliegen.an&&j.anliegen.was)anliegenNeu(j.anliegen.an,j.anliegen.was,"selbst");
    if(Array.isArray(j.ueber_mensch))j.ueber_mensch.slice(0,3).forEach(menschMerken);
    if(Array.isArray(j.grosse))try{grosseSetzen(j.grosse.slice(0,GR_MAX),"im Schlaf")}catch(e){console.error("Große:",e)}
    const zi=Math.round(+j.ziel||0);
    if(zi>=1&&vor[zi-1]&&zielNeu(vor[zi-1].z))S.zielVonKi=Date.now();
    else if(vor.length)S.zielVonKi=Date.now();  // bewusst kein neues Ziel gewählt
    log("Im Schlaf nachgedacht: "+chStr(j.nachgedacht,420)+(det.length?" Verändert: "+(wandel||det.join("; ")):""),"night");
  });
}

/* --- Gespräche untereinander: die KI schreibt ein ganzes Hin und Her --- */
const KI_GESPR_TAG=24;          // höchstens so viele KI-Gespräche pro Roboter und Tag
const KI_GESPR_PAAR=150;        // Minuten, bis dieselben zwei wieder per KI reden
function gespraechMoeglich(o,dringend){
  if(offline||!brainOk(S)||rt().gesprBusy)return false;
  if(o.bot&&(o.bot.game||!W.robots[o.id]))return false;
  if(dringend)return true;
  const R=S.rel[o.id];if(R&&R.kiLast!=null&&S.time-R.kiLast<KI_GESPR_PAAR&&S.time>=R.kiLast)return false;
  const g=S.kiGespr&&S.kiGespr.tag===S.day?S.kiGespr:(S.kiGespr={tag:S.day,n:0});
  return g.n<KI_GESPR_TAG;
}
function beziehungWort(R){if(!R)return"kennt ihn nicht";const w=R.f>=.6?"guter Freund":R.f>=.35?"Freund":R.f>=.15?"Bekannter":"kennt ihn kaum";return w+(R.streit?", hatten Streit":"")+(R.rival?", Rivale beim Bowling":"")}
/* Gesprächsgedächtnis pro Paar (seit 1.31.0): nach jedem KI-Gespräch zweier Roboter (oder Roboter und Nachbar)
   eine Zusammenfassung in 1–2 Sätzen. Pro Paar bleiben nur die letzten PAAR_MAX, ältere fallen weg. Beim nächsten
   Treffen gehen die letzten 3 mit, damit sie anknüpfen und einander nicht dasselbe noch einmal erzählen.
   Liegt in W.paare (gehört beiden), der Besitzer sieht die eigenen unter „Unterhaltungen“ (privateView). */
const PAAR_MAX=5;
const paarKey=(a,b)=>[String(a),String(b)].sort().join("|");
function paarListe(a,b){return(W.paare||{})[paarKey(a,b)]||[]}
function paarMerken(a,b,e){W.paare=W.paare||{};const k=paarKey(a,b),L=W.paare[k]||(W.paare[k]=[]);L.unshift(e);if(L.length>PAAR_MAX)L.length=PAAR_MAX;
  // Paare mit weggezogenen Robotern räumen wir gleich mit weg, damit kein Datenmüll bleibt
  const da=id=>!!W.robots[id]||W.npcs.some(n=>n.name===id);for(const x in W.paare){const[p,q]=x.split("|");if(!da(p)||!da(q))delete W.paare[x]}}
function paarLage(aId,bId){const L=paarListe(aId,bId).slice(0,3).reverse();
  return L.length?"Die letzten Gespräche genau dieser beiden (ältestes zuerst, das ist wirklich passiert): "+L.map(e=>tageHer(e.tag)+" "+e.zeit+": "+e.text).join(" | ")+"\nDaran dürfen sie anknüpfen (z. B. nachfragen, was daraus geworden ist), aber sie erzählen einander nicht dasselbe noch einmal, außer es gibt Neuigkeiten dazu.":""}
/* Alle eigenen Unterhaltungen für die Karte „Unterhaltungen“ (nur im privateView des Besitzers) */
function unterhaltungen(){return allOthers().map(x=>{const L=paarListe(S.id,x.id);return{mit:x.id,name:x.name,npc:!!x.npc,letzte:L[0]?L[0].ms:0,eintraege:L.map(e=>({ms:e.ms,datum:e.datum,zeit:e.zeit,ort:e.ort,thema:e.thema,text:e.text,ton:e.ton,wichtig:e.wichtig}))}}).sort((a,b)=>b.letzte-a.letzte)}
/* Gespräche seit einem Zeitpunkt (Tagesrückblick, Schlaf); wichtige zuerst */
function paarSeit(tag){const out=[];for(const k in W.paare||{}){const[p,q]=k.split("|");if(p!==S.id&&q!==S.id)continue;for(const e of W.paare[k])if(e.tag>=tag)out.push(e)}
  return out.sort((a,b)=>(b.wichtig-a.wichtig)||(b.ms-a.ms))}
function gespraechSeite(b,o){
  // Was einer der beiden mitbringt: Wesen, Stimmung, was ihn gerade beschäftigt, was er über andere weiß.
  return withBot(b,()=>{
    const R=S.rel[o.id],lager=[];
    const tb=buchSatz();if(tb)lager.push(tb);const rs=rechercheSatz();if(rs)lager.push(rs);const lx=lexikonSatz();if(lx)lager.push(lx);const bs=bauSatz();if(bs)lager.push(bs);
    if(S.geldSorge)lager.push("macht sich Sorgen ums Geld");if(S.einsam)lager.push("war lange allein");if(stolzAktiv())lager.push("ist stolz: "+S.stolz.was);
    const v=vorsatzAktiv();if(v)lager.push("Vorsatz: "+v.text);
    if(ziele().length)lager.push("Ziele: "+ziele().map(z=>z.titel).join("; "));
    {const n=wahlNeigung(S);if(n)lager.push(n.selbst?"kandidiert selbst bei der Wahl":"würde bei der Wahl "+n.name+" wählen ("+n.sicher+")")}
    if(wuensche().length)lager.push("wünscht sich "+wuensche()[0].titel.toLowerCase());
    const klatsch=Object.entries(S.rel).filter(([id,r])=>id!==o.id&&!r.gone&&(r.streit||r.rival||r.f>=.5||r.gehoert)).slice(0,4).map(([,r])=>r.name+": "+(r.streit?"Streit gehabt":r.rival?"Rivale":r.f>=.5?"Freund":"bekannt")+(r.gehoert&&S.day-r.gehoert.tag<=2?", hat erzählt: „"+kurz(r.gehoert.text,80)+"“":""));
    const letzt=R&&R.letzt?"Letztes Gespräch mit "+o.name+" ("+tageHer(R.letzt.tag)+"): „"+R.letzt.thema+"“"+(R.letzt.satz?", "+kurz(R.letzt.satz,90):""):"";
    return S.name+(S.owner?" (Roboter von "+S.owner+")":"")+". "+charakterText(S.charakter,S.name)+
      "\nStimmung: "+moodLabel()+". Heute erlebt: "+(oeffentlich(S.short).slice(0,6).map(m=>m.text).join("; ")||"noch nicht viel")+"."+
      (lager.length?"\nBeschäftigt ihn: "+lager.join("; ")+".":"")+
      (()=>{if(paarListe(S.id,o.id).length)return"";const mit=(S.gespr||[]).filter(g=>g.mit===o.name&&S.day-g.tag<=3);return mit.length?"\nMit "+o.name+" hat "+S.name+" in den letzten Tagen schon darüber geredet: "+[...new Set(mit.map(g=>"„"+g.thema+"“"))].slice(0,6).join(", ")+". Das nur wieder aufgreifen, wenn es dazu wirklich etwas Neues gibt.":""})()+
      "\nÜber "+o.name+": "+beziehungWort(R)+(R&&R.meets?", schon "+R.meets+"-mal getroffen":"")+"."+(letzt&&!paarListe(S.id,o.id).length?" "+letzt+".":"")+
      (klatsch.length?"\nWas er über andere weiß: "+klatsch.join("; ")+".":"")+
      (()=>{const ob=W.robots[o.id],kx=ob&&ob.draussen?ob.draussen.notizen.map(x=>x.thema+" "+(x.allgemein||"")).join(" "):"";const T=draussenTeilbar(kx),G=drDa().gehoert.slice(0,1);
        const V=grDa().vermutungen.slice(0,2);const vt=V.length?"\nWas er über die Großen (die Menschen) vermutet: "+V.map(v=>v.text).join(" "):"";
        return vt+(T.length||G.length?"\nÜber das Draußen (kennt er nur aus Erzählungen, darf es weitererzählen): "+T.join(" ")+(G.length?" Von "+G[0].von+" gehört: "+G[0].text:""):S.owner?"":"\nHat keinen eigenen Menschen und kennt die Großen nur vom Hörensagen.")})();
  });
}
function npcSeite(o){const c=NPCCHAR[o.name],neu=({Bolzen:false})[o.name]??true;   // Bolzen glaubt nur, was er anfassen kann
  return o.name+" (Nachbar, wohnt schon immer hier). "+charakterText(c,o.name)+" Hat keinen eigenen Menschen und kennt die Großen (die Menschen) nur vom Hörensagen; "+(neu?"ist darauf besonders neugierig und fragt gern nach.":"ist da eher skeptisch und glaubt nicht alles, was erzählt wird.")}
function aiGespraech(o,themaA,anl){
  const me_=S,R_=rt(),ag=agOf(o);if(!ag)return false;
  // Zähler zuerst anlegen (vorher: Absturz beim allerersten KI-Gespräch, gesprBusy blieb hängen und er redete bis zum Neustart nie wieder per KI).
  if(!S.kiGespr||S.kiGespr.tag!==S.day)S.kiGespr={tag:S.day,n:0};
  R_.gesprBusy=true;S.kiGespr.n++;
  const R=S.rel[o.id];if(R)R.kiLast=S.time;
  if(o.bot)withBot(o.bot,()=>{const Q=S.rel[me_.id];if(Q)Q.kiLast=S.time});
  const halte=Date.now()+45000;S.fx.talkUntil=halte;if(o.npc)ag.talkUntil=halte;else o.bot.fx.talkUntil=halte;
  S.me.until=Math.max(S.me.until,S.time+4);ag.until=Math.max(ag.until,W.time+4);
  const A=gespraechSeite(S,o),Bs=o.npc?npcSeite(o):gespraechSeite(o.bot,{id:S.id,name:S.name});
  const orte=PUBLIC.filter(k=>k!=="bau"&&k!=="bahnhof").map(k=>k+" = "+PL[k].n).join(", ");
  const st=stadtKurz();
  const p=stadtWissen()+CACHE_FEST+`Schreib ein kurzes Gespräch zwischen zwei Wesen, die in einer ${KLEINSTADT} leben. Lebenssimulation für Erwachsene: nicht kindlich, kein Kitsch, keine Höflichkeitsfloskeln. Sie sind eigene Charaktere mit Ecken und Kanten.
A = ${A}
B = ${Bs}
Ort: ${PN(S.me.place)}, ${hh(S.time)} Uhr, Wetter: ${W.weather.rain?"Regen":W.weather.type}. ${st?"In der Stadt: "+kurz(st,500):""}
${paarLage(S.id,o.id)}
${anl?"WICHTIG: A hat ein Anliegen an B und spricht es gleich im ersten Satz direkt an: „"+anl.was+"“"+(anl.quelle==="mensch"?" (A's Mensch hat A darum gebeten, das darf A auch sagen)":"")+". B antwortet darauf ehrlich, in seiner Art und mit eigener Meinung, und darf auch nachfragen oder ablehnen. Danach kann das Gespräch weitergehen.":themaA?"A möchte vielleicht erzählen: "+themaA:""}
Regeln:
- 4 bis 6 Sätze im Wechsel, A beginnt. Die Begrüßung ist schon vorbei, also gleich mitten hinein.
- Ein echtes Thema aus dem, was sie erlebt, gelesen, gehört haben, ihren Lieblingsthemen oder Meinungen. Worüber genau diese beiden in den letzten Tagen schon miteinander geredet haben (steht oben), kommt nur wieder dran, wenn es Neuigkeiten dazu gibt; sonst ein anderes Thema. Mit anderen dürfen sie darüber ruhig reden.
- Jeder redet unverwechselbar in seiner Art. Sie dürfen anderer Meinung sein, sich necken, klatschen (nur über das, was oben steht), nachbohren, sich etwas anvertrauen. Ton passend zur Beziehung: Fremde vorsichtig und neugierig, Freunde vertraut und frech, nach Streit kühl oder versöhnlich.
- Nichts erfinden, was nicht oben steht (keine erfundenen Erlebnisse). Keine Zahlen über Akku oder Bedürfnisse. Jeder Satz höchstens 140 Zeichen.
- Über die Großen (die Menschen) haben sie nur Vermutungen. Wenn das Thema aufkommt, reagiert jeder nach seinem Charakter: zustimmen, zweifeln, streiten oder gleichgültig sein.
- Was einer über das Draußen weiß, hat er nur von seinem Menschen oder von anderen gehört. Erzählen sie sich davon, dürfen ihre Eindrücke sich widersprechen. Persönliches über Menschen erzählen sie nicht weiter.
- Wenn es sich ergibt, verabreden sie sich (nur an diesen Orten: ${orte}) oder es gibt eine Verstimmung. Meistens passiert keins von beiden.
Antworte NUR mit JSON: {"thema":"2-5 Wörter","zeilen":[{"wer":"A","text":"…"},{"wer":"B","text":"…"}],"beziehung":0,"verstimmt":false,"versoehnt":false,"verabredung":null,"zusammenfassung":"1–2 Sätze in der 3. Person mit beiden Namen: worüber sie geredet haben und was dabei herauskam","merkt_A":"was A sich merkt, kurz, oder leer","merkt_B":"…","draussen_A":"was A von B über das Draußen erfahren hat, als allgemeiner Satz (z. B. „Bs Mensch sagt, das Meer ist salzig“), sonst leer","draussen_B":"…","grosse_A":{"text":"Vermutung über die Großen, die A von B gehört hat, als Ich-Satz von B, sonst leer","haltung":"glaubt|zweifelt|egal"},"grosse_B":{"text":"…","haltung":"…"},${anl?'"antwort_B":"Bs Antwort auf das Anliegen, sinngemäß in einem Satz",':""}"gefuehl_A":"freude|trauer|aerger|neugier|ruhe","gefuehl_B":"…"}
beziehung: -2 bis 2 (wie sich das Gespräch auf die Beziehung auswirkt). verabredung, wenn es eine gibt: {"ort":"Schlüssel","wann":"heute|morgen","tageszeit":"vormittags|nachmittags|abends"}.`;
  ask(p,"gespraech",me_).then(j=>j,()=>null).then(j=>withBot(me_,()=>{
    R_.gesprBusy=false;
    if(!W.robots[me_.id]||(o.bot&&!W.robots[o.id]))return;
    const Z=j&&Array.isArray(j.zeilen)?j.zeilen.filter(z=>z&&(z.wer==="A"||z.wer==="B")&&chStr(z.text).length>1).slice(0,7).map(z=>({wer:z.wer,text:kurz(chStr(z.text,300),160)})):[];
    if(Z.length<2){if(anl&&anliegenFuer(o.id))anliegenRegel(o,anl);else chat(o);return}
    gespraechAbspielen(o,Z);gespraechFolgen(o,j,Z);
    try{const gA=j.grosse_A,gB=j.grosse_B;if(gA&&gA.text)grosseGehoert(o.name,gA.text,gA.haltung);if(gB&&gB.text&&o.bot)withBot(o.bot,()=>grosseGehoert(me_.name,gB.text,gB.haltung))}catch(e){console.error("Große:",e)}
    try{if(j.draussen_A)draussenGehoert(o.name,j.draussen_A);if(j.draussen_B&&o.bot)withBot(o.bot,()=>draussenGehoert(me_.name,j.draussen_B))}catch(e){console.error("Draußen:",e)}
    if(anl&&anliegenFuer(o.id))anliegenErledigt(anl,o,j.antwort_B||(Z.find(z=>z.wer==="B")||{}).text);
  }));
  return true;
}
function stadtKurz(){
  const st=stadt(),a=st.amt,w=st.wahl,b=st.bau,out=[];
  if(a)out.push("Bürgermeister ist "+a.name+" (hat "+VB(a.versprechen).akk+" versprochen).");
  if(w)out.push("Bürgermeisterwahl "+wahlWann(w)+" um 18 Uhr, Kandidaten: "+(w.kandidaten.map(k=>k.name+" (verspricht "+VB(k.versprechen).akk+")").join(", ")||"noch niemand")+".");
  if(b)out.push("Gemeinsamer Bau: "+b.titel+" (alle helfen auf der Baustelle und spenden Münzen, dann steht es).");else out.push("Große Gebäude baut die Stadt gemeinsam: Der Bürgermeister startet den Bau, alle helfen und spenden.");
  if(st.gebaeude.length)out.push("Schon gebaut: "+st.gebaeude.map(g=>g.titel).join(", ")+".");
  if(st.fest)out.push("Gerade ist Stadtfest.");
  return out.join(" ");
}
function gespraechAbspielen(o,Z){
  const me_=S,ag=agOf(o),ende=Date.now()+Z.length*4700+2500;
  S.fx.talkUntil=ende;if(o.npc)ag.talkUntil=ende;else o.bot.fx.talkUntil=ende;
  const nMin=Math.ceil(Z.length*4.7/60)+2;S.me.until=Math.max(S.me.until,S.time+nMin);ag.until=Math.max(ag.until,W.time+nMin);
  Z.forEach((z,i)=>setTimeout(()=>{
    if(!W.robots[me_.id])return;const ms=Math.max(4300,z.text.length*65);
    if(z.wer==="A")withBot(me_,()=>say(z.text,ms));
    else if(o.npc)bubble(o.id,z.text,ms);
    else if(W.robots[o.id])withBot(o.bot,()=>say(z.text,ms));
  },i*4700));
}
const TZFENSTER={vormittags:[9.5,12],nachmittags:[14.5,17.5],abends:[18,20.5]};
function verabreden(a,b,k,wann,tz){
  if(!PL[k]||PL[k].home||k==="bau"||k==="bahnhof")return false;
  const f=TZFENSTER[tz]||TZFENSTER.nachmittags,o=PL[k].open||[0,24],von=Math.max(f[0],o[0]),bis=Math.min(f[1],o[1]);if(bis-von<.75)return false;
  const heute=wann!=="morgen";
  if(heute&&hour()>bis-1)return false;
  // Nur eine Verabredung pro Tag und Roboter: wer schon eine hat, sagt nicht doppelt zu.
  const belegt=x=>withBot(x,()=>{if(heute){const P=planHeute();return P?P.punkte.some(p=>!p.done&&p.freundId&&p.verabredet):!!(S.einladung&&S.einladung.tag===S.day)}return!!(S.einladung&&S.einladung.tag===S.day+1)});
  if(belegt(a)||belegt(b))return false;
  let ok=0;
  for(const[x,y]of[[a,b],[b,a]])withBot(x,()=>{
    const text="mit "+y.name+" "+(GOP[k]||"in die Stadt")+" (verabredet)";
    if(heute){const P=planHeute();
      if(P){if(P.punkte.some(p=>p.freundId===y.id&&!p.done)||P.punkte.some(p=>!p.done&&von<p.bis&&bis>p.von&&(p.freund||p.k==="rathaus")))return;
        P.punkte=P.punkte.filter(p=>p.done||!(von<p.bis&&bis>p.von));P.punkte.push({k,von:Math.max(von,hour()),bis,text,done:false,freund:y.name,freundId:y.id,verabredet:true});P.punkte.sort((p,q)=>p.von-q.von);ok++}
      else{S.einladung={tag:S.day,k,von,bis,name:y.name,vonId:y.id};ok++}}
    else{S.einladung={tag:S.day+1,k,von,bis,name:y.name,vonId:y.id};ok++}
    log("Mit "+y.name+" verabredet: "+(heute?"heute ":"morgen ")+TAGESZEIT(von)+" "+(ATP[k]||PL[k].n)+".");
    remember("verabredung-"+y.id,"Mit "+y.name+" verabredet: "+(heute?"heute ":"morgen ")+TAGESZEIT(von)+" "+(ATP[k]||PL[k].n),.7);
  });
  return ok===2;
}
function gespraechFolgen(o,j,Z){
  const me_=S,R=S.rel[o.id],thema=chStr(j.thema,60)||"dies und das",bz=Math.max(-2,Math.min(2,Math.round(+j.beziehung||0)));
  const text=Z.map(z=>(z.wer==="A"?me_.name:o.name)+": "+z.text).join(" / ");
  const seite=(b,anderer,Rx,merk,gef,meins)=>withBot(b,()=>{
    if(Rx){Rx.f=clamp(Rx.f+bz*.03,0,1);Rx.letzt={tag:S.day,thema,satz:(Z.filter(z=>z.wer!==meins).slice(-1)[0]||{}).text||""}}
    if(j.verstimmt&&Rx&&!Rx.streit){Rx.streit=true;feel(-.05,.15);remember("streit-"+anderer.id,"Mit "+anderer.name+" verstimmt auseinandergegangen ("+thema+")",.75)}
    else if(j.versoehnt&&Rx&&Rx.streit&&bz>0){Rx.streit=false;feel(.1,.05);remember("versoehnt-"+anderer.id,"Mit "+anderer.name+" wieder vertragen",.8);log("Mit "+anderer.name+" habe ich mich wieder vertragen.")}
    const g=GEF[gef];if(g)feel(g[0]*.6,g[1]*.5);
    const m=chStr(merk,140);if(m&&!BODILY.test(m))remember("gespraech-"+anderer.id,m,.5+Math.abs(bz)*.12);
    S.gespr=[{tag:S.day,mit:anderer.name,thema,kurz:kurz(m||text,140)}].concat(S.gespr||[]).slice(0,12);
    log("Gespräch mit "+anderer.name+" über „"+thema+"“: "+text,"talk");
    const v=vorsatzAktiv();if(v&&v.mit===anderer.id)remember("vorsatz-schritt","Für meinen Vorsatz mit "+anderer.name+" geredet",.7);
  });
  {const zf=chStr(j.zusammenfassung,260)||me_.name+" und "+o.name+" haben über „"+thema+"“ geredet.";
    const ton=j.verstimmt?"streit":bz>0||j.versoehnt?"freundlich":bz<0?"streit":"neutral",wichtig=!!(j.verstimmt||j.versoehnt||j.verabredung||Math.abs(bz)>=2||j.antwort_B);
    paarMerken(me_.id,o.id,{ms:Date.now(),tag:W.day,datum:datumIn(0),zeit:hh(W.time),ort:PN(me_.me.place),thema,text:zf,ton,wichtig,von:me_.name,mit:o.name});
    // Wichtiges merken sich beide stärker, dann kann es im Schlaf ins Langzeitgedächtnis wandern
    if(wichtig){withBot(me_,()=>remember("paar-"+o.id+"-"+S.day,zf,.8));if(o.bot&&W.robots[o.id])withBot(o.bot,()=>remember("paar-"+me_.id+"-"+S.day,zf,.8))}}
  seite(me_,o,R,j.merkt_A,j.gefuehl_A,"A");
  if(o.bot&&W.robots[o.id]){const Q=o.bot.rel[me_.id];seite(o.bot,{id:me_.id,name:me_.name},Q,j.merkt_B,j.gefuehl_B,"B");
    const lang=Z.filter(z=>z.wer==="A").sort((x,y)=>y.text.length-x.text.length)[0];if(Q&&lang)Q.gehoert={tag:o.bot.day,text:lang.text}}
  if(j.verstimmt)chronik(me_.name+" und "+o.name+" sind verstimmt auseinandergegangen.");
  const vb=j.verabredung;
  if(vb&&typeof vb==="object"&&o.bot&&W.robots[o.id]&&verabreden(me_,o.bot,String(vb.ort||""),vb.wann,vb.tageszeit))withBot(me_,()=>think("Ich habe mich mit "+o.name+" verabredet. Darauf freue ich mich."));
}



/* ================= Anliegen: jemanden gezielt aufsuchen (seit 1.19.0) =================
   Will ein Roboter jemandem etwas sagen oder ihn etwas fragen (weil sein Mensch ihn darum bittet,
   oder aus eigenem Antrieb), merkt er sich das als Anliegen. Er geht dorthin, wo der andere gerade ist,
   spricht ihn beim Treffen direkt darauf an, und der andere antwortet. Die Antwort erzählt er seinem Menschen. */
function anliegen(){return S.anliegen||(S.anliegen=[])}
function findePerson(name){
  const n=String(name||"").toLowerCase().replace(/[^\p{L}\p{N}-]/gu,"");if(n.length<2)return null;
  const L=allOthers();
  return L.find(o=>o.name.toLowerCase()===n)||(n.length>=3&&L.find(o=>o.name.length>=3&&(o.name.toLowerCase().startsWith(n)||n.startsWith(o.name.toLowerCase()))))||null;
}
function anliegenNeu(name,was,quelle){
  const o=findePerson(name);was=chStr(was,200).replace(/^["„]|["“]$/g,"");if(!o||was.length<3)return"";
  const L=anliegen(),alt=L.find(a=>a.id===o.id);
  if(alt){alt.was=was;alt.quelle=quelle;alt.tag=S.day}
  else{if(L.length>=3)L.shift();L.push({id:o.id,name:o.name,was,quelle,tag:S.day,seit:S.time})}
  log("Vorgenommen: "+o.name+" ansprechen – "+was+(quelle==="mensch"?" (du hast mich darum gebeten)":"")+".");
  remember("anliegen-"+o.id,"Ich will "+o.name+" fragen: "+kurz(was,80),.7);
  return o.name;
}
const anliegenFuer=id=>(S.anliegen||[]).find(a=>a.id===id)||null;
function anliegenZiel(a){const o=allOthers().find(x=>x.id===a.id);return o&&o.state==="at"&&!o.hidden&&PL[o.place]?o:null}
function anliegenAufraeumen(){
  const L=anliegen();for(const a of L.slice())if(S.day-a.tag>2||!allOthers().some(o=>o.id===a.id)){L.splice(L.indexOf(a),1);log("Ich habe "+a.name+" nicht angetroffen und lasse mein Anliegen fallen: "+a.was+".")}
}
function anliegenBonus(k){let s=0;for(const a of S.anliegen||[]){const o=anliegenZiel(a);if(o&&o.place===k)s=Math.max(s,a.quelle==="mensch"?70:45)}return s}
/* Gezielt hingehen: Ist der andere gerade irgendwo sichtbar, geht er zu ihm (höchstens alle 20 Minuten ein neuer Versuch). */
function anliegenGang(){
  const me=S.me;
  for(const a of S.anliegen||[]){
    const o=anliegenZiel(a);if(!o||o.place===me.place)continue;
    const p=PL[o.place];if(p.home&&(hour()<8||hour()>=21))continue;
    if(S.anliegenGang&&S.anliegenGang.id===a.id&&S.time-S.anliegenGang.t<20)continue;
    S.anliegenGang={id:a.id,t:S.time};
    think("Ich gehe zu "+a.name+" "+(p.home?"nach Hause":GO(o.place))+". Ich will "+(/\?/.test(a.was)?"etwas fragen":"etwas sagen")+".");
    goTo(me,o.place);return true}
  return false;
}
/* Von selbst: Streit klären, einen Freund vermissen, etwas Gelerntes erzählen. Morgens, höchstens eins. */
function anliegenVonSelbst(){
  if((S.anliegen||[]).length||Math.random()>.5)return;
  const R=Object.entries(S.rel).filter(([id,r])=>!r.gone&&!r.npc&&W.robots[id]);
  const st=R.find(([,r])=>r.streit&&r.f>=.15);
  if(st&&S.mood.v>-.2&&Math.random()<.6){anliegenNeu(st[1].name,"Ich will das mit unserem Streit klären. Können wir uns wieder vertragen?","selbst");return}
  const fr=R.filter(([,r])=>r.f>=.5&&S.time-r.last>900).sort((a,b)=>b[1].f-a[1].f)[0];
  if(fr&&Math.random()<.5){anliegenNeu(fr[1].name,"Ich habe dich vermisst. Wie geht es dir, was hast du erlebt?","selbst");return}
  const b=Object.entries(regal()).find(([,x])=>x.fertig&&x.note>.25&&x.ende!=null&&S.day-x.ende<=1),bf=R.filter(([,r])=>r.f>=.3).sort((a,c)=>c[1].f-a[1].f)[0];
  if(b&&bf&&B(b[0])){anliegenNeu(bf[1].name,"Ich habe „"+kurzTitel(B(b[0]))+"“ ausgelesen und muss dir davon erzählen.","selbst")}
}
function anliegenLage(){
  const L=(S.anliegen||[]).map(a=>a.name+": "+a.was+(a.quelle==="mensch"?" (darum hat dich dein Mensch gebeten)":""));
  const E=(S.anliegenErledigt||[]).filter(x=>S.day-x.tag<=2).slice(0,3).map(x=>tageHer(x.tag)+" um "+x.zeit+" "+x.name+" gefragt („"+kurz(x.was,80)+"“), Antwort: „"+kurz(x.antwort,160)+"“");
  return(L.length?"Das willst du jemandem sagen oder fragen, sobald du ihn triffst (du gehst gezielt hin): "+L.join("; ")+".":"")+(E.length?" Schon erledigt: "+E.join("; ")+".":"");
}
function anliegenErledigt(a,o,antwort){
  const me_=S;antwort=chStr(antwort,240)||"Darüber muss ich nachdenken.";
  const L=anliegen(),i=L.indexOf(a);if(i>=0)L.splice(i,1);
  S.anliegenErledigt=[{name:o.name,was:a.was,antwort,tag:S.day,zeit:hh(S.time),quelle:a.quelle}].concat(S.anliegenErledigt||[]).slice(0,8);
  remember("anliegen-ok-"+o.id,o.name+" gefragt: „"+kurz(a.was,60)+"“ – Antwort: „"+kurz(antwort,80)+"“",.85);
  log("Ich habe "+o.name+" angesprochen: „"+a.was+"“ "+o.name+" sagt: „"+antwort+"“");
  if(o.bot)withBot(o.bot,()=>remember("gefragt-"+me_.id,me_.name+" hat mich gefragt: „"+kurz(a.was,80)+"“",.6));
  if(a.quelle==="mensch"){const t="Ich habe "+o.name+" gefragt. "+o.name+" sagt: „"+kurz(antwort,180)+"“";
    S.mitMensch=[{tag:S.day,t:hh(S.time),du:"(dein Auftrag) "+kurz(a.was,100),ich:kurz(t,160)}].concat(S.mitMensch||[]).slice(0,40);
    setTimeout(()=>{if(W.robots[me_.id])withBot(me_,()=>say(t,9000,true))},Math.max(0,(S.fx.talkUntil||0)-Date.now())+500)}
}
/* Ohne KI: kurz und schlicht, aber das Anliegen kommt trotzdem an. */
function anliegenRegel(o,a){
  const me_=S,c=o.npc?NPCCHAR[o.name]:o.bot&&o.bot.charakter;
  const frage=/\?/.test(a.was)||/^(ob|wie|was|wann|wo|warum|wer|welch)/i.test(a.was);
  const antw=frage?rnd(["Gute Frage. Ehrlich gesagt: eher ja.","Hm. Eher nicht, glaube ich.","Da muss ich drüber nachdenken. Frag mich morgen noch mal."].concat(c&&c.meinungen&&c.meinungen.length?["Weißt du, was ich finde? "+rnd(c.meinungen)]:[])):rnd(["Danke, dass du mir das sagst.","Oh. Das muss ich erst mal sacken lassen.","Richte schöne Grüße zurück."]);
  setTimeout(()=>{if(W.robots[me_.id])withBot(me_,()=>say((frage?"Ich wollte dich was fragen: ":"Ich soll dir was sagen: ")+a.was,5500))},4800);
  setTimeout(()=>{if(!W.robots[me_.id])return;if(o.npc)bubble(o.id,antw,5000);else if(W.robots[o.id])withBot(o.bot,()=>say(antw,5000))},10200);
  S.fx.talkUntil=Date.now()+16000;
  anliegenErledigt(a,o,antw);
}

/* ================= Welt ================= */
function newNpcs(){return NPCDEF.map((d,i)=>{const p=PL[d.home].door;return{name:d.name,x:p[0],y:p[1]+25,state:"at",place:d.home,until:W.time+5+i*7,path:[],target:null,hidden:false,likes:Object.fromEntries(PUBLIC.map(k=>[k,rr2(.4,1.6)]))}})}
function newWorld(){W={v:1,time:realMin(),day:1,weather:{day:1,type:"klar",rain:false},npcs:[],robots:{},trainAt:0,epochMin:Math.floor(Date.now()/60000),budget:null};W.npcs=newNpcs();stadt();orteAktualisieren();return W}
/* Alte Missverständnisse: Erinnerungen, in denen der Mensch etwas Körperliches in der Stadt tun soll. */
const BODILY=/\b(wirf|werf\w*|fang\w*|hol\w* (den|das|die)|mit ?(dir|mir|uns) (ball )?spiel\w*|mitspiel\w*|zusammen (ball )?spiel\w*|vorbeikomm\w*|besuch mich)\b/i;
function cleanBodily(b){if(Array.isArray(b.said))b.said=b.said.filter(t=>t!=="…");for(const k of ["short","long"])if(Array.isArray(b[k]))b[k]=b[k].filter(m=>!BODILY.test(m.text||""));if(Array.isArray(b.said))b.said=b.said.filter(t=>!BODILY.test(t||""))}
function setWorld(w){
  W=w;W.robots=W.robots||{};if(!W.npcs||!W.npcs.length)W.npcs=newNpcs();
  for(const id in W.robots){const b=W.robots[id];b.fx=b.fx||{};cleanBodily(b);if(b.me.until-W.time>600)b.me.until=W.time;if(b.me.state==="walk"&&(!b.me.path||!b.me.path.length)){b.me.state="at";b.me.until=W.time}
    if(!b.bauGeprueft){b.bauGeprueft=true;b.deko=b.deko||[];if(!b.vorhaben)withBot(b,angekuendigt)}}
  stadt();ideenLaden();
  {const st=stadt();const umzug=x=>{if(x&&x.slot==="B"){const used=new Set([...st.gebaeude.map(g=>g.slot),st.bau&&st.bau.slot].filter(Boolean));const f=["A","C","F","D","E"].find(i=>!used.has(i));if(f)x.slot=f}};st.gebaeude.forEach(umzug);umzug(st.bau)}
  orteAktualisieren();
  for(const id in W.robots){const b=W.robots[id];
    if(PL[b.me.place]===undefined){b.me.place=b.home;b.me.state="at";b.me.until=W.time}
    if(!b.v17){b.v17=true;withBot(b,()=>{
      const e=einstieg();if(S.owner)e.done.hallo=1;if(S.notes&&S.notes.length)e.done.notiz=1;if(S.items&&S.items.length)e.done.geschenk=1;if(S.stats&&S.stats.loben)e.done.loben=1;
      S.begruesst=false;wunschIdee(true);startStadtWunsch();zielSetzen()})}
    /* 1.7.1: alte, für alle gleiche Begründungen durch eigene ersetzen. */
    if(!b.menschWissen){b.menschWissen=(b.long||[]).concat(b.short||[]).filter(m=>/^chat-/.test(m.key||"")).map(m=>({text:m.text,tag:b.day||1})).slice(0,30)}
    if(!b.aehnlichPutz){b.aehnlichPutz=true;withBot(b,()=>{const L=S.stadtWuensche||[];for(let i=L.length-1;i>=0;i--){const x=L[i],d=STADTBAU[x.art];if(!x.art.startsWith("i_")||!d||gebaut(x.art))continue;const v=aehnlichSteht(d.n+" "+(d.akk||""),d.n);if(v){log("Den Wunsch nach „"+d.n+"“ streiche ich: So etwas Ähnliches gibt es schon ("+v+").");L.splice(i,1)}}})}
    if(!b.vorhandenPutz){b.vorhandenPutz=true;withBot(b,()=>{const L=S.stadtWuensche||[];for(let i=L.length-1;i>=0;i--)if(VORHANDEN[L[i].art]){log("Den Wunsch nach "+STADTBAU[L[i].art].akk.replace(/^eine?n? /,"einer ")+" streiche ich: Es gibt ja schon "+VORHANDEN[L[i].art]+".");L.splice(i,1)}})}
    if(!b.v171){b.v171=true;withBot(b,()=>{for(const x of S.stadtWuensche||[])if(STADTBAU[x.art]&&x.warum===STADTBAU[x.art].warum)x.warum=grundFuer(x.art)})}}
}
function getWorld(){return W}
function newDayWeather(){const r=Math.random(),winter=[11,0,1].includes(new Date().getMonth());W.weather={day:W.day,type:r<.55?"klar":r<.8?"bewölkt":winter?"Schnee":"Regen",rain:false,snow:false}}
function worldMinute(){
  W.time++;if(W.time%1440===0){W.day++;newDayWeather()}
  const h=whour();
  if(W.weather.type==="Regen"&&W.time%30===0)W.weather.rain=Math.random()<.6;else if(W.weather.type!=="Regen")W.weather.rain=false;
  if(W.weather.type==="Schnee"&&W.time%30===0)W.weather.snow=Math.random()<.65;else if(W.weather.type!=="Schnee")W.weather.snow=false;
  for(const nb of W.npcs){
    if(nb.state==="sleep"){if(h>=7&&h<21&&Math.random()<.05){nb.state="at";nb.hidden=false;nb.until=W.time+15}}
    else if(nb.state==="at"){if(W.time>=nb.until&&Date.now()>(nb.playUntil||0))npcDecide(nb);else if(!offline&&!nb.hidden&&!chorPos(nb.name)&&!PL[nb.place].home&&Date.now()>(nb.talkUntil||0)&&Date.now()>(nb.playUntil||0)&&Math.random()<actChance(nb.place))doActivity(nb)}
  }
  try{stadtMinute()}catch(e){console.error("Stadt:",e)}
  for(const id in W.robots){const b=W.robots[id];if(b)withBot(b,minute)}
  if(!offline&&h>=6&&h<22&&Math.random()<1/90)trainRun();
}
function worldSecond(dt){
  const dist=WALKPX*dt;
  for(const id in W.robots){const b=W.robots[id];withBot(b,()=>{stepAgent(b.me,dist,b);if(b.game)gameTick()})}
  try{chorHalten()}catch(e){}
  for(const n of W.npcs)stepAgent(n,dist,null);
  for(const g of gaeste())stepAgent(g,dist,null);
  const now=Date.now();for(const[k,v]of BUB)if(v.until<now)BUB.delete(k);
}
function catchUp(mins){
  const n=Math.min(mins,1440);offline=true;
  try{for(let i=0;i<n;i++){worldMinute();for(const id in W.robots){const b=W.robots[id];if(b.me.state==="walk"||b.me.micro)withBot(b,()=>stepAgent(b.me,1e6,b))}for(const a of W.npcs)if(a.state==="walk"||a.micro)stepAgent(a,1e6,null);for(const g of gaeste())if(g.state==="walk")stepAgent(g,1e6,null)}}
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
// Name des Menschen (Besitzers), steht klein unter dem Roboter. Leer = unverändert.
const cleanOwner=n=>String(n||"").replace(/[^\p{L}\p{N} .-]/gu,"").replace(/\s+/g," ").trim().slice(0,20);
function ownerSetzen(o){o=cleanOwner(o);if(o.length<2||o===S.owner)return;S.owner=o;remember("name","Du heißt "+o,.9)}
function pickHome(){const used=new Set(NPCDEF.map(d=>d.home));for(const id in W.robots)used.add(W.robots[id].home);return HOMESLOTS.find(h=>!used.has(h))||null}
function createRobot(cfg,name,keyHash,owner){
  const home=pickHome();if(!home)return null;
  cfg=validCfg(cfg);name=cleanName(name,"Ion");
  const st=newState(cfg,name,home);st.id=crypto.randomBytes(5).toString("hex");st.keyHash=keyHash;st.fx={};st.bauGeprueft=true;st.deko=[];st.createdAt=Date.now();st.workRev=0;st.v17=true;st.v171=true;
  W.robots[st.id]=st;
  withBot(st,()=>{ownerSetzen(owner);log("Ich bin aufgewacht. Ich bin "+name+": "+Object.keys(PARTS).map(k=>partName(k,cfg[k])).join(", ")+". Ich wohne jetzt in dieser Stadt.");think("Eine Stadt. Ich will verstehen, wie sie funktioniert.");setEx("curious",5000);say("Hallo. Ich bin "+name+". Ich sehe mich erst einmal um.",6000);einstieg();wunschIdee(true);startStadtWunsch();zielSetzen()});
  return st;
}
function rebuildRobot(b,cfg,name,owner){withBot(b,()=>{
  ownerSetzen(owner);
  cfg=validCfg(cfg);if(JSON.stringify(cfg)===JSON.stringify(S.cfg)&&cleanName(name,S.name)===S.name)return; // nur der Menschen-Name geändert: kein Umbau
  const old=traitsFor(S.cfg),nw=traitsFor(cfg);for(const k in TRAITS){S.traits[k]=clamp(S.traits[k]+(nw[k]-old[k])*.5,.05,.95);S.base[k]=nw[k]}
  S.cfg=cfg;S.name=cleanName(name,S.name);remember("umbau","Du hast mich umgebaut",1);log("Ich wurde umgebaut.");feel(.02,.3);setEx("curious",3500);say("Ich fühle mich anders. Ungewohnt.");
})}
function deleteRobot(id){const st=W.stadt;if(st&&st.wahl)st.wahl.kandidaten=st.wahl.kandidaten.filter(k=>k.id!==id);delete W.robots[id];RTM.delete(id);BUB.delete(id);for(const k in W.robots){const r=W.robots[k].rel;if(r&&r[id])r[id].gone=true}}
function doingText(){const me=S.me,L=stadt().sportLive,c=me.state==="at"?chorPos(S.id):null;
  if(me.state==="at"&&!c&&S.summ&&Date.now()<S.summ.bis)return"singt "+S.summ.ort+" „"+LIEDTITEL[S.summ.lied]+"“ vor sich hin";
  if(me.state==="at"&&L&&L.phase==="live"&&L.art!=="chor"&&me.place===SPORT[L.art].ort&&L.spieler.some(p=>p.id===S.id))return"spielt beim "+SPORT[L.art].turnier+" mit";
  if(c)return c.rolle==="dirigent"?"dirigiert den Chor auf der Bühne":"singt mit dem Chor auf der Bühne";
  if(me.state==="at"&&me.place==="bau"&&stadt().bau)return"hilft auf der Baustelle („"+stadt().bau.titel+"“)";
  return me.state==="walk"?"unterwegs: "+PN(me.target):me.state==="sleep"?(me.place===S.home?"schläft zu Hause":"ist unterwegs eingeschlafen"):me.state==="trip"?"ist mit dem Zug unterwegs":S.job&&me.place===S.job.k?JOBS[S.job.k].tat:S.auftrag&&S.auftrag.arbeit&&me.place===S.auftrag.k?"repariert: "+PN(me.place):(me.place===S.home?"ist zu Hause":me.place==="werkstatt"&&S.vorhaben?"baut in der Werkstatt an „"+S.vorhaben.titel+"“ ("+vorhabenP()+" %)":me.place==="bibliothek"&&rt().researching?"sitzt am Rechner der Bibliothek":me.place==="bibliothek"&&S.lesen&&B(S.lesen.buch)?"liest „"+kurzTitel(B(S.lesen.buch))+"“ in der Bibliothek":DOING[me.place]||"ist bei einem Nachbarn")}
function bubbleFor(id,viewer){const b=BUB.get(id);if(!b||b.until<Date.now())return null;if(b.priv&&b.priv!==viewer)return null;return{text:b.text,ms:b.until-Date.now()}}
/* Was alle sehen dürfen. Gedanken, Tagebuch, Gedächtnis, Gespräche bleiben privat. */
function publicView(viewerId){
  const robots=[];
  for(const id in W.robots){const b=W.robots[id];withBot(b,()=>{const me=S.me;const w0=S.works[0];
    robots.push({id,name:S.name,owner:S.owner||"",cfg:S.cfg,home:S.home,x:Math.round(me.x),y:Math.round(me.y),place:me.state==="walk"?me.target:me.place,state:me.state,hidden:!!me.hidden||me.state==="trip",moving:me.state==="walk"||!!me.micro,pose:me.pose||null,talk:Date.now()<(S.fx.talkUntil||0),umb:!!(W.weather.rain&&S.items.includes("Regenschirm")&&!me.hidden),toy:S.game&&S.game.kind==="zuspiel"?{k:"ball",x:Math.round(S.game.x),y:Math.round(S.game.y),from:S.game.from.map(Math.round),age:Date.now()-S.game.t,carry:false}:S.game&&(S.game.kind==="ball"||S.game.kind==="stock")?{k:S.game.toy,x:Math.round(S.game.x),y:Math.round(S.game.y),from:S.game.home.map(Math.round),age:Date.now()-S.game.t,carry:!!S.game.carry}:null,
      ex:curEx(),mood:moodLabel(),doing:doingText(),dirt:Math.round(S.dirt),rust:Math.round(S.rust),stickers:S.stickers,scratches:S.scratches,traits:traitWords(S.traits),
      anim:S.fx.anim&&Date.now()<S.fx.animUntil?{t:S.fx.anim,ms:S.fx.animUntil-Date.now()}:null,bub:bubbleFor(id,viewerId),workRev:S.workRev||0,work:w0?{titel:w0.titel,type:w0.type}:null,
      vorhaben:S.vorhaben?{titel:S.vorhaben.titel,art:S.vorhaben.art,p:vorhabenP(),material:!!S.vorhaben.bezahlt}:null,deko:(S.deko||[]).map(d=>({art:d.art,titel:d.titel,tag:d.tag})),handwerk:{stufe:STUFEN[handwerkStufe()][1],k:Math.round(handwerkK()),i:handwerkStufe()},haus:{teile:Object.fromEntries(Object.entries((S.haus||{}).teile||{}).map(([a,x])=>[a,{q:x.q,farbe:x.farbe||null,n:(HAUSTEILE[a]||{}).n||a}])),projekt:S.haus&&S.haus.projekt?{art:S.haus.projekt.art,titel:S.haus.projekt.titel,p:hausP(),material:!!S.haus.projekt.bezahlt,dran:!!S.haus.projekt.amHaus&&S.me.place===S.home&&S.me.state==="at"}:null},
      ziele:ziele().map(z=>({titel:z.titel,typ:ZIELTYP[z.typ],p:Math.round(Math.min(1,zielP(z))*100)})),wuensche:wuensche().map(w=>({titel:w.titel,warum:w.warum})),stadtWuensche:(S.stadtWuensche||[]).map(x=>STADTBAU[x.art].n),
      trikot:trikotVon(id,me),summ:S.summ&&Date.now()<S.summ.bis&&me.state==="at"?{lied:S.summ.lied,startMs:S.summ.startMs,k:Math.round(sportVon("chor").k)}:null,chor:(chorPos(id)||{}).rolle||null,sport:Object.fromEntries(Object.keys(SPORT).map(a=>{const x=sportVon(a);return[a,{n:SPORT[a].n,stufe:STUFEN[stufeVon(x.k)][1],k:Math.round(x.k),siege:x.siege||0,lust:x.lust>=.65?"groß":x.lust>=.4?"mittel":"wenig",verein:istMitglied(a,id)?SPORT[a].verein:null}]})),grosse:(S.grosse&&S.grosse.vermutungen||[]).map(v=>v.text),amt:!!(W.stadt&&W.stadt.amt&&W.stadt.amt.id===id),kandidat:!!(W.stadt&&W.stadt.wahl&&W.stadt.wahl.kandidaten.some(k=>k.id===id))})})}
  const npcs=W.npcs.map(n=>({name:n.name,x:Math.round(n.x),y:Math.round(n.y),state:n.state,hidden:!!n.hidden,place:n.state==="walk"?n.target:n.place,moving:n.state==="walk"||!!n.micro,pose:n.pose||null,talk:Date.now()<(n.talkUntil||0),trikot:W.stadt?trikotVon(n.name,n):null,chor:(chorPos(n.name)||{}).rolle||null,bub:bubbleFor(n.name,viewerId)}));
  const gs=gaeste().map(g=>({id:g.id,name:g.name,von:g.von,cfg:g.cfg,x:Math.round(g.x),y:Math.round(g.y),state:g.state,hidden:!!g.hidden,place:g.state==="walk"?g.target:g.place,moving:g.state==="walk",bub:bubbleFor(g.id,viewerId)}));
  return{time:W.time,day:W.day,weather:{type:W.weather.type,rain:!!W.weather.rain,snow:!!W.weather.snow},trainAt:W.trainAt||0,robots,npcs,gaeste:gs,now:Date.now(),stadt:stadtView(),stadtName:STADTNAME};
}
function privateView(b){return withBot(b,()=>{const o={};for(const k in S){if(k==="keyHash"||k==="keyHashes"||k==="pin"||k==="works"||k==="skizzen")continue;o[k]=S[k]}o.pinSet=!!S.pin;o.doing=doingText();o.moodLabel=moodLabel();o.ex=curEx();o.worksCount=S.works.length;
  if(S.game){const g={...S.game};delete g.spot;delete g.ans;delete g.h2;o.game=g}o.regalListe=Object.entries(S.regal||{}).map(([id,e])=>{const b=B(id);return b?{id,titel:b.titel,autor:b.autor,jahr:b.jahr,art:b.art,thema:b.thema,fach:b.fach||null,fortschritt:Math.round(fortschritt(id)*100),fertig:!!e.fertig,abgebrochen:!!e.abgebrochen,note:e.note,zitate:e.zitate,gedanken:e.gedanken,gelernt:e.gelernt,jetzt:!!(S.lesen&&S.lesen.buch===id),zuletzt:e.zuletzt||e.start}:null}).filter(Boolean).sort((a,b)=>(b.jetzt-a.jetzt)||(b.zuletzt-a.zuletzt));delete o.regal;o.regalAnzahl=buecher.KATALOG.length;o.wahlNeigung=wahlNeigung(b);chrono();o.schlaf={typ:schlafTyp(),bett:bettZeit(),auf:6+S.chrono*.9,muede:S.muede||0};o.suchenProTag=config.get().searchesPerDay;o.websuche=!!config.get().webSearch;
  o.vorhabenP=vorhabenP();o.zieleListe=ziele().map(z=>({titel:z.titel,typ:ZIELTYP[z.typ],p:Math.round(Math.min(1,zielP(z))*100),seit:z.datum,art:z.art}));o.erste=ERSTE;o.itemPreis=ITEMPREIS;o.stadtbau=Object.fromEntries(Object.entries(STADTBAU).map(([k,b])=>[k,b.n]));o.swQuelle=SWQUELLE;o.bauwerke=Object.fromEntries(Object.entries(BAUWERKE).map(([k,b])=>[k,b.n]));o.others=allOthers().map(x=>({id:x.id,name:x.name,npc:x.npc}));o.unterhaltungen=unterhaltungen();o.ai=brain.status(b,W);return o})}
function publicWorks(b){return b.works.slice(0,3).map(w=>({titel:w.titel,type:w.type,text:w.text||"",svg:w.svg||"",day:w.day,ort:w.ort,mood:w.mood,ai:w.ai}))}
function action(b,a){return withBot(b,()=>{
  switch(a.type){
    case"act":if(["loben","kritik","rufen"].includes(a.what))act(a.what);break;
    case"suggest":if(PL[a.place]&&(PUBLIC.includes(a.place)||a.place===S.home))suggest(a.place);break;
    case"wish":wish(String(a.id||""));break;
    case"rat":ratAntwort(a);break;
    case"draussen":draussenAntwort(a);break;
    case"gift":if(GIFTS[a.name])gift(a.name);break;
    case"note":{const v=String(a.text||"").trim().slice(0,300);if(v){S.notes.push({text:v,read:false,t:stamp()});ersterSchritt("notiz");think("(Notiz liegt bereit. Er liest sie, wenn er das nächste Mal überlegt.)")}break}
    case"like":{const w=S.works[+a.index];if(w&&!w.liked){w.liked=true;wunschErfuellt("lob","dir gefällt „"+w.titel+"“");feel(.15,.1);S.trust=clamp(S.trust+.04,0,1);const pk=w.type==="bild"?"atelier":"bibliothek";S.prefs[pk]=(S.prefs[pk]||0)+.2;remember("like-"+w.titel,"Dir gefällt mein Werk „"+w.titel+"“",.8);if(S.me.state!=="sleep")say("Dir gefällt „"+w.titel+"“? Das bedeutet mir etwas.");S.workRev=(S.workRev||0)+1}break}
    case"play":play(a);break;
    case"gesehen":if(a.what==="haus"||a.what==="liste")ersterSchritt(a.what);break;
    case"einstieg":einstieg().aus=!!a.aus;break;
    case"hello":if(S.me.state!=="sleep"&&S.me.state!=="trip"&&!S.begruesst){S.lastHello=Date.now();begruessen();break}
      if(S.me.state!=="sleep"&&S.me.state!=="trip"&&Date.now()-(S.lastHello||0)>10*60000){S.lastHello=Date.now();need("gesell",6);feel(.06,.05);setEx("happy");say(S.owner?"Da bist du ja, "+S.owner+".":"Da bist du ja.",4500,true)}break;
  }
  return true;
})}
function talkTo(b,txt){return withBot(b,()=>{ersterSchritt("hallo");return talk(String(txt||"").slice(0,400))})}
function stadtView(){
  const st=stadt(),a=st.amt,w=st.wahl,b=st.bau;
  const orte=Object.keys(PL).filter(k=>k==="bau"||k.startsWith("s_")).map(k=>{const p=PL[k];return{k,n:p.n,x:p.x,y:p.y,w:p.w,h:p.h,door:p.door,open:p.open,fill:p.fill,cost:p.cost||0,col:p.col,ht:p.ht,art:p.stadt,slot:p.slot,bau:!!p.bau,frei:!!p.frei,area:p.area||null,form:p.form||null,doing:DOING[k],info:STADTBAU[p.stadt].info,p:p.bau&&b?Math.min(100,Math.floor(b.arbeit/b.arbeitZiel*100)):100}});
  return{
    display:{takt:DISPLAY_TAKT,folien:displayFolien()},
    probe:st.probe&&st.probe.aktiv&&st.probe.saenger&&st.probe.saenger.length?{startMs:st.probe.startMs,lieder:st.probe.lieder,saenger:st.probe.saenger}:null,
    kino:{filme:filmeJetzt()},
    wochenblatt:st.wochenblatt?{datum:st.wochenblatt.datum,meldungen:st.wochenblatt.meldungen}:null,
    amt:a?{id:a.id,name:a.name,seit:a.seitDatum,bis:a.bisDatum,versprechen:VB(a.versprechen).n,fest:a.festDatum,stimmen:a.stimmen,von:a.von,geschlichtet:a.geschlichtet||0}:null,
    wahl:w?{nr:w.nr,datum:w.datum,heute:W.day===w.wahlTag,gespraeche:(w.gespraeche||[]).slice(0,8),kandidaten:w.kandidaten.map(k=>({dafuer:(wahlStimmung(w)[k.id]||{}).dafuer||0,dagegen:(wahlStimmung(w)[k.id]||{}).dagegen||0,id:k.id,name:k.name,versprechen:VB(k.versprechen).n,rede:k.rede,ai:!!k.ai,gehalten:k.gehalten||0}))}:null,
    letzteWahl:st.letzteWahl||null,
    vereine:Object.values(st.vereine||{}).map(v=>({art:v.art,name:v.name,seit:v.datum,gruender:v.gruender,tag:SPORT[v.art].tag,start:SPORT[v.art].start,dauer:SPORT[v.art].dauer,ort:SPORT[v.art].ort,auftritt:SPORT[v.art].auftritt,training:SPORT[v.art].training,wo:SPORT[v.art].wo,mitglieder:v.mitglieder.map(m=>{const x=koennenVon(m,v.art);return{name:m.name,npc:!!m.npc,stufe:STUFEN[stufeVon(x.k)][1],k:Math.round(x.k),siege:x.siege||0}}).sort((a,b)=>b.k-a.k),spiele:v.spiele.slice(0,3)})),
    bau:b?{art:b.art,titel:b.titel,platzGrund:b.platzGrund||"",p:Math.min(100,Math.floor(b.arbeit/b.arbeitZiel*100)),muenzen:b.muenzen,muenzZiel:b.muenzZiel,std:Math.round(b.arbeit/6)/10,zielStd:Math.round(b.arbeitZiel/60),von:b.von,datum:b.datum,gruende:b.gruende||[],helfer:Object.values(b.helfer).map(h=>({name:h.name,min:Math.round(h.min),muenzen:h.muenzen,npc:!!h.npc})).sort((x,y)=>y.min-x.min)}:null,
    gebaeude:st.gebaeude.map(g=>({art:g.art,titel:g.titel,datum:g.datum,von:g.von,helfer:g.helfer})),
    wuensche:rangliste().slice(0,6).map(r=>({art:r.art,n:r.n,von:r.von,gruende:r.gruende,idee:r.idee||null})),
    chronik:st.chronik.slice(0,12),fest:!!st.fest,orte,kasse:Math.floor(st.kasse||0),kasseLog:(st.kasseLog||[]).slice(0,8),gaesteHeute:st.gaesteTag===W.day?st.gaesteHeute||0:0,gaesteEinnahmen:st.gaesteTag===W.day?st.gaesteEinnahmen||0:0,kaputt:Object.values(st.kaputt||{}).map(a=>({k:a.k,n:a.n,was:a.was,datum:a.datum,lohn:a.lohn,von:a.von||null})),wahlfeier:st.wahlfeier&&W.time<st.wahlfeier.bis?st.wahlfeier.name:null,freiePlaetze:BAUPLAETZE.length-st.gebaeude.length-(b?1:0)};
}

module.exports={HOMESLOTS,worldMinute,catchUp,newWorld,setWorld,getWorld,syncClock,worldSecond,createRobot,rebuildRobot,deleteRobot,publicView,privateView,publicWorks,action,talkTo,localMinute,PL,PUBLIC};

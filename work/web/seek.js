/* ===== Amuze walkthrough — deterministic timeline driver =====
   window.seek(t) sets the entire stage for time t (seconds).        */
(() => {
const $ = id => document.getElementById(id);
const clamp = (v,a,b) => v<a?a:v>b?b:v;
const lerp = (a,b,p) => a+(b-a)*p;
const easeOutCubic = p => 1-Math.pow(1-p,3);
const easeInOutCubic = p => p<.5 ? 4*p*p*p : 1-Math.pow(-2*p+2,3)/2;
const seg = (t,t0,d) => clamp((t-t0)/d,0,1);

/* ---------- screens / transitions ---------- */
const TRANS = [
  {kind:'xfade', a:'s-home',    b:'s-explore', t0:13.0, d:.55},
  {kind:'push',  a:'s-explore', b:'s-detail',  t0:20.0, d:.60},
  {kind:'pop',   a:'s-detail',  b:'s-explore', t0:27.0, d:.60},
  {kind:'xfade', a:'s-explore', b:'s-account', t0:28.0, d:.55},
  {kind:'push',  a:'s-account', b:'s-report',  t0:34.5, d:.60},
  {kind:'pop',   a:'s-report',  b:'s-account', t0:41.5, d:.60},
  {kind:'push',  a:'s-account', b:'s-library', t0:43.0, d:.60},
];
const IDS = ['s-home','s-explore','s-detail','s-account','s-report','s-library'];

function screenState(t){
  const st = {}; IDS.forEach(i=>st[i]={op:0,tx:0});
  st['s-home'] = {op:1, tx:0};
  for (const tr of TRANS){
    if (t < tr.t0) break;
    const p = easeInOutCubic(seg(t, tr.t0, tr.d));
    if (tr.kind==='xfade'){ st[tr.a]={op:1-p,tx:0}; st[tr.b]={op:p,tx:0}; }
    else if (tr.kind==='push'){ st[tr.a]={op:1,tx:-30*p}; st[tr.b]={op:1,tx:100*(1-p)}; }
    else { st[tr.a]={op:1,tx:100*p}; st[tr.b]={op:1,tx:-30*(1-p)}; }
    if (t < tr.t0 + tr.d) break;
  }
  return st;
}

/* ---------- camera keyframes (on #phone) ---------- */
/* s=scale  x,y=translate in screen-space units  ry,rx=degrees  f=framed(0/1) */
const CAM = [
  {t: 5.40, s:.40, x:  0, y:   0, ry:-26, rx: 9, f:1},
  {t: 8.20, s:.66, x:  0, y:   0, ry: -8, rx: 3, f:1},
  {t: 9.40, s:.90, x:  0, y:   0, ry:  0, rx: 0, f:0},
  {t:13.00, s:.90, x:  0, y:   0, ry:  0, rx: 0, f:0},
  {t:20.00, s:.90, x:  0, y:   0, ry:  0, rx: 0, f:0},
  {t:27.00, s:.90, x:  0, y:   0, ry:  0, rx: 0, f:0},
  {t:28.50, s:.90, x:  0, y:   0, ry:  0, rx: 0, f:0},
  {t:31.00, s:1.12,x:  0, y: 350, ry:  0, rx: 0, f:0},  // account: zoom author+banner
  {t:34.00, s:1.15,x:  0, y:-150, ry:  0, rx: 0, f:0},  // account: creator rows
  {t:35.10, s:1.15,x:  0, y:-150, ry:  0, rx: 0, f:0},
  {t:37.50, s:1.12,x:  0, y: 400, ry:  0, rx: 0, f:0},  // report: top rows
  {t:41.00, s:1.12,x:  0, y:-350, ry:  0, rx: 0, f:0},  // report: bottom rows
  {t:42.10, s:1.10,x:  0, y:-100, ry:  0, rx: 0, f:0},
  {t:44.00, s:1.10,x:  0, y: 450, ry:  0, rx: 0, f:0},  // library: top card
  {t:47.50, s:1.10,x:  0, y:  50, ry:  0, rx: 0, f:0},  // library: account&security
  {t:50.50, s:1.10,x:  0, y:-500, ry:  0, rx: 0, f:0},  // library: support + logout
  {t:52.00, s: .90,x:  0, y:   0, ry:  0, rx: 0, f:0},
];
function camAt(t){
  let k0=CAM[0], k1=CAM[CAM.length-1], p=1;
  if (t<=CAM[0].t){ k0=k1=CAM[0]; p=0; }
  else for (let i=0;i<CAM.length-1;i++){
    if (t<=CAM[i+1].t){ k0=CAM[i]; k1=CAM[i+1]; p=easeInOutCubic((t-k0.t)/(k1.t-k0.t)); break; }
  }
  return {s:lerp(k0.s,k1.s,p), x:lerp(k0.x,k1.x,p), y:lerp(k0.y,k1.y,p),
          ry:lerp(k0.ry,k1.ry,p), rx:lerp(k0.rx,k1.rx,p), f:p<.5?k0.f:k1.f};
}

/* ---------- content scrolls ---------- */
function scrollAt(t){
  const home = -1180 * easeInOutCubic(seg(t, 7.6, 5.0));
  const ex   = -660  * easeInOutCubic(seg(t,14.2, 5.0));
  const det  = -540  * easeInOutCubic(seg(t,21.2, 5.0));
  return {home, ex, det};
}

/* ---------- ripples (viewport coords) ---------- */
const RIPS = [
  {t:13.00, x:730, y:2325},
  {t:20.00, x:540, y:1420},
  {t:26.00, x:340, y:2330},
  {t:27.00, x: 80, y: 170, w:1},
  {t:28.00, x:945, y:2325},
  {t:34.50, x:540, y:1210},
  {t:41.50, x: 80, y: 170},
  {t:43.00, x:540, y:1855},
];

/* ---------- main ---------- */
const intro=$('intro'), outro=$('outro'), phone=$('phone'), bgB=$('bgBlack'),
      ripple=$('ripple'), iline=$('iline'), itg=$('itg'), oline=$('oline'), otg=$('otg');

window.seek = function(t){
  /* screens */
  const st = screenState(t);
  for (const id of IDS){
    const el = document.getElementById(id), s = st[id];
    el.style.opacity = s.op;
    el.style.visibility = s.op > .001 ? 'visible' : 'hidden';
    el.style.transform = `translateX(${s.tx}%)`;
  }
  /* content scrolls */
  const sc = scrollAt(t);
  $('home-scroll').style.transform = `translateY(${sc.home}px)`;
  $('ex-scroll').style.transform   = `translateY(${sc.ex}px)`;
  $('d-scroll').style.transform    = `translateY(${sc.det}px)`;

  /* camera */
  const c = camAt(t);
  const wob = (t>9.4 && t<52) ? Math.sin(t*.55)*7 : 0;
  const wobR= (t>9.4 && t<52) ? Math.sin(t*.38)*.7 : 0;
  phone.classList.toggle('framed', c.f===1);
  phone.style.transform =
    `translate(-50%,-50%) scale(${c.s}) translate(${c.x+wob}px,${c.y}px) rotateY(${c.ry+wobR}deg) rotateX(${c.rx}deg)`;

  /* ripple */
  let r = null;
  for (const e of RIPS) if (t>=e.t && t<e.t+.55){ r=e; break; }
  if (r){
    const a = (t-r.t)/.55;
    ripple.style.left = r.x+'px'; ripple.style.top = r.y+'px';
    ripple.style.opacity = Math.sin(Math.PI*a)*.95;
    ripple.style.transform = `scale(${.35 + a*1.5})`;
    ripple.classList.toggle('white', !!r.w);
  } else ripple.style.opacity = 0;

  /* intro (0 – 5.6) */
  const iOp = t<5.0 ? 1 : 1-easeOutCubic(seg(t,5.0,.6));
  intro.style.opacity = iOp;
  intro.style.visibility = iOp>.001?'visible':'hidden';
  const lg = easeOutCubic(seg(t,.15,.9));
  intro.firstElementChild.style.opacity = lg;
  intro.firstElementChild.style.transform = `scale(${lerp(.72,1,lg)})`;
  iline.style.width = (440*easeInOutCubic(seg(t,.9,1.4)))+'px';
  itg.style.opacity = easeOutCubic(seg(t,1.7,.9));
  itg.style.letterSpacing = lerp(16,6,easeOutCubic(seg(t,1.7,1.6)))+'px';

  /* outro (52 – 57) */
  bgB.style.opacity = easeOutCubic(seg(t,51.8,1.6));
  const oOp = easeOutCubic(seg(t,53.2,.8));
  outro.style.opacity = oOp;
  outro.style.visibility = oOp>.001?'visible':'hidden';
  outro.firstElementChild.style.opacity = easeOutCubic(seg(t,53.4,.9));
  outro.firstElementChild.style.transform = `scale(${lerp(.8,1,easeOutCubic(seg(t,53.4,.9)))})`;
  oline.style.width = (440*easeInOutCubic(seg(t,53.9,1.2)))+'px';
  otg.style.opacity = easeOutCubic(seg(t,54.4,.9));

  /* phone exits during outro */
  if (t>51.8){
    const p = easeInOutCubic(seg(t,51.8,1.6));
    phone.style.transform =
      `translate(-50%,-50%) scale(${lerp(.90,.3,p)}) translate(0,${lerp(0,-120,p)}px)`;
    phone.style.opacity = 1-p;
  } else phone.style.opacity = 1;
};
window.DURATION = 57.0;
seek(0);
})();

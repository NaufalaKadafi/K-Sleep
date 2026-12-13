(function(){
  "use strict";

  // ---------- state ----------
  var LS_KEY = "ksleep.v1";
  var state = { topics: [], bedtime:"23:30", wake:"07:00", library:[], studyHistory:[], nightHistory:[], maxNight:6 };
  var uid = 1;
  var editingId = null;
  var lastNightSummary = null;
  var viewDate = null; // which day the queue is showing (yyyy-mm-dd); set in init

  // ---------- audio signature ("QR code for sound") ----------
  // Each topic name is hashed into a deterministic, unique earcon: a short motif
  // (pitch sequence + rhythm + timbre) that is ALWAYS the same for the same name,
  // so the cue at study matches the cue replayed in sleep. Same input -> same code.

  // gentle base scale (major pentatonic across ~2 octaves) — pleasant + sleep-safe
  var SCALE = [196.00, 220.00, 261.63, 293.66, 329.63, 392.00, 440.00, 523.25, 587.33, 659.25];
  // soft timbres, each a set of [frequency ratio, gain] partials (all sine -> no harshness)
  var TIMBRES = [
    { name:"glass", partials:[[1,1.0],[2,0.12]] },
    { name:"reed",  partials:[[1,1.0],[2,0.22],[3,0.09]] },
    { name:"bell",  partials:[[1,1.0],[2.76,0.18],[5.4,0.06]] },
    { name:"warm",  partials:[[1,1.0],[0.5,0.22]] },
    { name:"air",   partials:[[1,1.0],[3,0.05],[4,0.03]] }
  ];

  function hashStr(s){
    var h=2166136261>>>0;
    for(var i=0;i<s.length;i++){ h^=s.charCodeAt(i); h=Math.imul(h,16777619); }
    return h>>>0;
  }
  function mulberry32(a){
    return function(){
      a|=0; a=a+0x6D2B79F5|0;
      var t=Math.imul(a^a>>>15, 1|a);
      t=t+Math.imul(t^t>>>7, 61|t)^t;
      return ((t^t>>>14)>>>0)/4294967296;
    };
  }
  // deterministic signature from a name
  function buildSignature(name){
    var key=(name||"").toLowerCase().trim()||"untitled";
    var seed=hashStr(key), r=mulberry32(seed);
    var timbre=TIMBRES[Math.floor(r()*TIMBRES.length)];
    var len=3+Math.floor(r()*3);          // 3..5 notes
    var notes=[], idx=Math.floor(r()*SCALE.length);
    for(var i=0;i<len;i++){
      var step=Math.floor(r()*5)-2;        // mostly stepwise contour
      if(r()<0.28) step=Math.floor(r()*SCALE.length)-idx; // occasional leap
      idx=Math.max(0,Math.min(SCALE.length-1,idx+step));
      notes.push({ freq:SCALE[idx], idx:idx, dur:(r()<0.35?0.16:0.26) });
    }
    var hue=Math.floor(r()*360);
    var code=("0000"+seed.toString(16).toUpperCase()).slice(-4);
    return { seed:seed, timbre:timbre, notes:notes, hue:hue, code:code };
  }

  function today(){ var d=new Date(); return d.getFullYear()+"-"+("0"+(d.getMonth()+1)).slice(-2)+"-"+("0"+d.getDate()).slice(-2); }
  function shiftDate(d,delta){ var dt=new Date(d+"T00:00"); dt.setDate(dt.getDate()+delta); return dt.getFullYear()+"-"+("0"+(dt.getMonth()+1)).slice(-2)+"-"+("0"+dt.getDate()).slice(-2); }
  function mk(o){
    o=o||{};
    return {
      id:uid++, name:o.name||"", subj:o.subj||"", method:o.method||"Practice", date:o.date||today(),
      diff:(o.diff==null?6:o.diff), mast:(o.mast==null?45:o.mast),
      att:(o.att==null?0:o.att), err:(o.err==null?0:o.err),
      quizCorrect:(o.quizCorrect==null?null:o.quizCorrect), quizTotal:(o.quizTotal==null?null:o.quizTotal),
      notes:o.notes||"", on:(o.on==null?true:o.on), priority:(o.priority==null?1:o.priority), review:(o.review==null?false:o.review),
      sig:buildSignature(o.name||""), delivered:0
    };
  }
  function hasQuiz(t){ return t.quizTotal!=null && t.quizTotal>0 && t.quizCorrect!=null; }
  function effMastery(t){ return hasQuiz(t) ? Math.round(100*Math.max(0,Math.min(t.quizCorrect,t.quizTotal))/t.quizTotal) : (t.mast||0); }
  function sourceOf(t){ return hasQuiz(t) ? "quiz" : "self"; }

  function seed(){
    state.topics = [
      mk({name:"Covalent bonding", subj:"Chemistry", method:"Practice", diff:8, mast:32, att:3, err:4}),
      mk({name:"Balancing equations", subj:"Chemistry", method:"Practice", diff:7, att:2, quizCorrect:6, quizTotal:10}),
      mk({name:"Chemical reaction types", subj:"Chemistry", method:"Reading", diff:3, mast:78, att:1, err:0, date:shiftDate(today(),-1)})
    ];
  }

  // small SVG "audio barcode" for a signature — the visual QR analog
  function sigSvg(sig, w, h){
    w=w||46; h=h||14;
    var n=sig.notes.length, bw=w/n, bars="";
    for(var i=0;i<n;i++){
      var frac=sig.notes[i].idx/(SCALE.length-1);
      var bh=2.5+frac*(h-3);
      var x=i*bw+0.6;
      bars+='<rect x="'+x.toFixed(1)+'" y="'+(h-bh).toFixed(1)+'" width="'+(bw-1.2).toFixed(1)+
            '" height="'+bh.toFixed(1)+'" rx="1" fill="hsl('+sig.hue+',72%,62%)"/>';
    }
    return '<svg width="'+w+'" height="'+h+'" viewBox="0 0 '+w+' '+h+'" aria-hidden="true" style="display:block">'+bars+'</svg>';
  }

  // consolidation-need score 0..100
  function need(t){
    var d = (t.diff-1)/9;            // difficulty felt
    var m = 1 - effMastery(t)/100;   // fragility (low mastery = high need; quiz overrides self-report)
    var a = Math.min(t.att,8)/8;     // revisits
    var e = Math.min(t.err,8)/8;     // errors
    var s = 0.30*d + 0.34*m + 0.16*a + 0.20*e;
    return Math.round(s*100);
  }
  function ranked(){
    return state.topics.slice().sort(function(a,b){ return need(b)-need(a); });
  }
  function activeRanked(){ return ranked().filter(function(t){return t.on;}); }
  // effective priority = consolidation need scaled by the user's manual weight
  function eff(t){ return need(t) * (t.priority==null?1:t.priority); }
  // topics that count for TONIGHT: on, and either studied today or added as a review
  function inTonight(t){ return t.on && (t.date===today() || t.review); }
  function tonightPlan(){ return state.topics.filter(inTonight).sort(function(a,b){return eff(b)-eff(a);}); }
  function tonightCapped(){ return tonightPlan().slice(0, state.maxNight||6); }
  function topicsOnDate(d){ return state.topics.filter(function(t){return t.date===d;}).sort(function(a,b){return eff(b)-eff(a);}); }

  function needColor(n){
    if(n>=66) return "var(--crit)";
    if(n>=40) return "var(--amber)";
    return "var(--good)";
  }

  // ---------- night model ----------
  function parseT(v){ var p=v.split(":"); return (+p[0])*60+(+p[1]); }
  function nightMinutes(){
    var b=parseT(state.bedtime), w=parseT(state.wake);
    var d=w-b; if(d<=0) d+=1440; return d;
  }
  // deep-NREM cue windows as [startMin,endMin] offsets from sleep onset.
  // early cycles hold the most N3 (slow-wave) sleep — where TMR operates.
  function windows(){
    var N=nightMinutes();
    var raw=[[18,55],[95,130],[175,205],[255,280]];
    return raw.filter(function(w){return w[0]<N-6;})
              .map(function(w){return [w[0], Math.min(w[1],N-4)];});
  }

  // build the cue schedule: [{min, topic}]
  function schedule(){
    var wins=windows(), acts=tonightCapped(), ev=[];
    if(!acts.length||!wins.length) return ev;
    // reactivations per topic proportional to effective priority (need × weight), highest first
    var quota=acts.map(function(t){
      var e=eff(t); return Math.max(2, Math.min(8, Math.round(2 + e/20)));
    });
    // total cue slots available across windows, spaced ~4.5 "night-minutes"
    var slots=[];
    wins.forEach(function(w){
      for(var m=w[0]+4; m<=w[1]-3; m+=4.5) slots.push(m);
    });
    // interleave topics by priority across slots, respecting quota
    var remaining=quota.slice(), guard=0;
    var si=0;
    while(si<slots.length && guard<400){
      var placed=false;
      for(var i=0;i<acts.length && si<slots.length;i++){
        if(remaining[i]>0){
          ev.push({min:slots[si], topic:acts[i]});
          remaining[i]--; si++; placed=true;
        }
      }
      guard++;
      if(!placed) break;
    }
    ev.sort(function(a,b){return a.min-b.min;});
    return ev;
  }

  // ---------- audio ----------
  var actx=null, master=null, studyGain=null;
  function audio(){
    if(!actx){
      try{
        actx=new (window.AudioContext||window.webkitAudioContext)();
        master=actx.createGain();
        master.gain.value=volGain();
        master.connect(actx.destination);
        studyGain=actx.createGain();
        studyGain.gain.value=0.5;               // study loop is meant to be heard while awake
        studyGain.connect(actx.destination);
      }catch(e){ actx=null; }
    }
    if(actx && actx.state==="suspended") actx.resume();
    return actx;
  }
  function volGain(){
    var v=(+document.getElementById("vol").value)/100;
    return 0.001 + v*0.14; // gentle ceiling
  }
  function playTone(freq, when, dur){
    var ctx=audio(); if(!ctx) return;
    dur=dur||1.4;
    var o=ctx.createOscillator(), g=ctx.createGain();
    o.type="sine"; o.frequency.value=freq;
    // soft partial for warmth
    var o2=ctx.createOscillator(), g2=ctx.createGain();
    o2.type="sine"; o2.frequency.value=freq*2; g2.gain.value=0.12;
    o.connect(g); o2.connect(g2); g2.connect(g); g.connect(master);
    var t=when||ctx.currentTime;
    g.gain.setValueAtTime(0.0001,t);
    g.gain.exponentialRampToValueAtTime(1.0, t+0.28);   // slow attack
    g.gain.setValueAtTime(1.0, t+dur-0.5);
    g.gain.exponentialRampToValueAtTime(0.0001, t+dur); // slow release
    o.start(t); o2.start(t); o.stop(t+dur+0.02); o2.stop(t+dur+0.02);
  }
  // play one note of a timbre (a stack of soft sine partials under one envelope)
  function playNote(timbre, freq, t, dur, dest){
    var ctx=audio(); if(!ctx) return;
    var env=ctx.createGain(); env.connect(dest||master);
    env.gain.setValueAtTime(0.0001,t);
    env.gain.exponentialRampToValueAtTime(1.0, t+0.05);       // gentle attack
    env.gain.exponentialRampToValueAtTime(0.0001, t+dur+0.14); // soft release
    timbre.partials.forEach(function(p){
      var o=ctx.createOscillator(), g=ctx.createGain();
      o.type="sine"; o.frequency.value=freq*p[0]; g.gain.value=p[1];
      o.connect(g); g.connect(env); o.start(t); o.stop(t+dur+0.18);
    });
  }
  // play a topic's full audio signature (the deterministic motif)
  function playSignature(sig, when, dest){
    var ctx=audio(); if(!ctx||!sig) return;
    var t=(when||ctx.currentTime)+0.03;
    sig.notes.forEach(function(nt){
      playNote(sig.timbre, nt.freq, t, nt.dur, dest);
      t+=nt.dur*0.9; // slight overlap keeps it flowing, not staccato
    });
  }
  function motifDuration(sig){
    var d=0; sig.notes.forEach(function(n){ d+=n.dur*0.9; }); return d+0.35;
  }

  // ---------- study mode: loop a signature while you study ----------
  var study={ id:null, timer:null, tick:null, start:0 };
  function startStudy(t){
    if(!t) return;
    if(study.id===t.id){ stopStudy(); return; }  // toggle off
    stopStudy();
    audio();
    study.id=t.id; study.start=performance.now();
    var sig=t.sig, gap=0.55, dur=motifDuration(sig);
    (function loop(){
      if(study.id!==t.id) return;
      playSignature(sig, null, studyGain);
      study.timer=setTimeout(loop, (dur+gap)*1000);
    })();
    showStudyBar(t);
    study.tick=setInterval(updateStudyBar,1000);
    render();
  }
  function stopStudy(){
    if(study.timer){ clearTimeout(study.timer); study.timer=null; }
    if(study.tick){ clearInterval(study.tick); study.tick=null; }
    var was=study.id; study.id=null;
    if(was!=null){
      var sec=Math.round((performance.now()-study.start)/1000);
      var t=find(was);
      if(t && sec>=3){
        state.studyHistory.push({name:t.name, subj:t.subj||"", seconds:sec, at:Date.now()});
        var e=findLib(t.name); if(e) e.studied=(e.studied||0)+1;
        persist();
      }
    }
    var bar=document.getElementById("studyBar"); if(bar) bar.hidden=true;
    if(was!=null) render();
  }
  function showStudyBar(t){
    var bar=document.getElementById("studyBar");
    document.getElementById("sbName").textContent=t.name;
    document.getElementById("sbTime").textContent="00:00";
    bar.hidden=false;
  }
  function updateStudyBar(){
    if(study.id==null) return;
    var s=Math.floor((performance.now()-study.start)/1000);
    var mm=Math.floor(s/60), ss=s%60;
    var el=document.getElementById("sbTime");
    if(el) el.textContent=(mm<10?"0":"")+mm+":"+(ss<10?"0":"")+ss;
  }

  // ---------- render: queue ----------
  function isToday(){ return viewDate===today(); }
  function prettyDate(d){
    try{ return new Date(d+"T00:00").toLocaleDateString(undefined,{weekday:"short",day:"numeric",month:"short"}); }
    catch(e){ return d; }
  }
  var SVG_PLAY='<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
  var SVG_EDIT='<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L18.5 9.5l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/></svg>';
  var SVG_DEL='<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>';
  function studyBtn(t){
    return '<button class="iconbtn study'+(t.id===study.id?" on":"")+'" title="'+(t.id===study.id?"Stop studying":"Loop while studying")+'" data-study="'+t.id+'">'+
      (t.id===study.id
        ? '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>'
        : '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 13a8 8 0 0 1 16 0"/><rect x="2" y="13" width="4" height="7" rx="1.5"/><rect x="18" y="13" width="4" height="7" rx="1.5"/></svg>')+
      '</button>';
  }

  function render(){
    var vd=document.getElementById("viewDate"); if(vd && vd.value!==viewDate) vd.value=viewDate;
    var mx=document.getElementById("maxNight"); if(mx && +mx.value!==state.maxNight) mx.value=state.maxNight;
    var q=document.getElementById("queue");
    var today=isToday();
    var list=today ? tonightPlan() : topicsOnDate(viewDate);
    var capN=state.maxNight||6;

    var cued=today ? Math.min(list.length, capN) : 0;
    document.getElementById("rightTitle").textContent = today ? "Tonight's plan" : "Studied · "+prettyDate(viewDate);
    document.getElementById("rightK").textContent = today
      ? (list.length ? (cued+" of "+list.length+" cued · cap "+capN) : "nothing cued")
      : (list.length+" topic"+(list.length!=1?"s":""));

    q.innerHTML="";
    if(!list.length){
      q.innerHTML = today
        ? '<div class="empty-q">Nothing in tonight\'s plan yet. Log what you studied today on the left, or add a past topic for review below.</div>'
        : '<div class="empty-q">Nothing logged on '+prettyDate(viewDate)+'.</div>';
      renderNight(); renderPlanList(); persist(); return;
    }

    var sched=schedule();
    var counts={}, totalCues=0;
    sched.forEach(function(e){counts[e.topic.id]=(counts[e.topic.id]||0)+1; totalCues++;});

    if(today){
      var note=document.createElement("div"); note.className="sig-note";
      note.innerHTML='<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3M20 14v.01M17 20h.01M20 17v4"/></svg>'+
        '<span>Each topic has a unique <b>audio signature</b> from its name. Tap <b>&#9654;</b> to hear it, or the <b>headphones</b> to loop it while you study. Drag <b>priority</b> to change its share of tonight\'s cues.</span>';
      q.appendChild(note);
    }

    list.forEach(function(t,i){
      var n=need(t), c=needColor(n), src=sourceOf(t);
      var overcap = today && (i>=capN);
      var isCued = today && !overcap;
      var share = (isCued && totalCues) ? Math.round(100*(counts[t.id]||0)/totalCues) : 0;
      var el=document.createElement("div");
      el.className="item"+(t.on?"":" off")+(t.id===editingId?" editing":"")+(t.id===study.id?" studying":"")+(overcap?" overcap":"");
      var lastBtn = today
        ? '<button class="iconbtn" title="'+(t.on?"Mute tonight":"Include tonight")+'" data-mute="'+t.id+'">'+
            (t.on
              ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M11 5 6 9H2v6h4l5 4z"/><path d="M15 9a5 5 0 0 1 0 6"/></svg>'
              : '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M11 5 6 9H2v6h4l5 4z"/><path d="m17 9 4 6M21 9l-4 6"/></svg>')+
          '</button>'
        : '<button class="iconbtn" title="'+(t.review?"Remove from tonight":"Add to tonight for review")+'" data-review="'+t.id+'">'+
            (t.review
              ? '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--good)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l4 4L19 7"/></svg>'
              : '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>')+
          '</button>';
      el.innerHTML=
        '<div class="rank">'+(i+1)+'</div>'+
        '<div><div class="name">'+esc(t.name)+(t.review?' <span class="review-tag">review</span>':'')+'</div>'+
          '<div class="meta">'+
            '<span>'+esc(t.subj||"—")+(t.method?' · '+esc(t.method):'')+'</span>'+
            '<span class="src-chip '+(src==="quiz"?"src-quiz":"src-self")+'" title="How this weakness was measured">'+(src==="quiz"?("quiz "+t.quizCorrect+"/"+t.quizTotal):"self-report")+'</span>'+
            '<span class="tone-chip sig-chip" style="border-color:hsl('+t.sig.hue+',48%,55%);color:hsl('+t.sig.hue+',58%,52%)">'+sigSvg(t.sig,44,13)+'<span class="sig-code">'+t.sig.code+'</span></span>'+
            (isCued&&counts[t.id]?'<span class="cues-badge">'+counts[t.id]+'× tonight</span>':'')+
            (overcap?'<span class="cues-badge" style="color:var(--faint)">over cap</span>':'')+
          '</div>'+
          (today ? '<div class="prio-row"><label>priority</label><input type="range" min="10" max="100" value="'+Math.round((t.priority||1)*50)+'" data-prio="'+t.id+'"><span class="share">'+(isCued?(share+'% cues'):'not cued')+'</span></div>' : '')+
        '</div>'+
        '<div class="prio">'+
          '<div class="need-bar"><i style="width:'+n+'%;background:'+c+'"></i></div>'+
          '<div class="need-num">need '+n+'</div>'+
          '<div class="item-actions">'+
            '<button class="iconbtn play" title="Preview signature (once)" data-play="'+t.id+'">'+SVG_PLAY+'</button>'+
            studyBtn(t)+
            '<button class="iconbtn" title="Edit" data-edit="'+t.id+'">'+SVG_EDIT+'</button>'+
            lastBtn+
            '<button class="iconbtn" title="Remove" data-del="'+t.id+'">'+SVG_DEL+'</button>'+
          '</div>'+
        '</div>';
      q.appendChild(el);
    });

    if(today && list.length>capN){
      var cn=document.createElement("div"); cn.className="cap-note";
      cn.textContent=(list.length-capN)+" topic"+((list.length-capN)!=1?"s":"")+" are over tonight's cap of "+capN+" and won't be cued. Raise the cap, or lower a priority.";
      q.appendChild(cn);
    }

    renderNight(); renderPlanList(); persist();
  }

  // ---------- render: plan list (readable schedule) ----------
  function renderPlanList(){
    var box=document.getElementById("planListWrap"); if(!box) return;
    var acts=tonightCapped();
    if(!acts.length){ box.innerHTML='<div class="plist-empty">Nothing scheduled. Add topics to tonight\'s plan.</div>'; return; }
    var sched=schedule();
    var by={};
    sched.forEach(function(e){
      var id=e.topic.id;
      if(!by[id]) by[id]={topic:e.topic, count:0, first:e.min, last:e.min};
      by[id].count++; by[id].first=Math.min(by[id].first,e.min); by[id].last=Math.max(by[id].last,e.min);
    });
    var rows=acts.map(function(t){ return by[t.id]; }).filter(Boolean);
    box.innerHTML='<div class="plist"></div>';
    var pl=box.querySelector(".plist");
    rows.forEach(function(r,i){
      var row=document.createElement("div"); row.className="plist-row";
      row.innerHTML=
        '<span class="pt">'+fmtClock(r.first)+'</span>'+
        '<div><div class="pnm">'+esc(r.topic.name)+(r.topic.review?' <span class="review-tag">review</span>':'')+'</div>'+
          '<div class="pmeta">sig '+r.topic.sig.code+' · from '+fmtClock(r.first)+' to '+fmtClock(r.last)+'</div></div>'+
        '<span class="pcount">'+r.count+'× cues</span>';
      pl.appendChild(row);
    });
  }

  // ---------- render: night timeline ----------
  var lastSched=[];
  function renderNight(){
    var N=nightMinutes();
    document.getElementById("nightlen").textContent=Math.floor(N/60)+"h "+(N%60)+"m";
    var track=document.getElementById("track");
    track.innerHTML="";
    // subtle sleep-depth curve backdrop (cycles)
    var depth=document.createElement("canvas");
    depth.width=track.clientWidth||900; depth.height=118;
    depth.style.width="100%"; depth.style.height="100%";
    drawDepth(depth,N);
    track.appendChild(depth);

    // cue windows
    windows().forEach(function(w,idx){
      var d=document.createElement("div");
      d.className="win";
      d.style.left=(w[0]/N*100)+"%";
      d.style.width=((w[1]-w[0])/N*100)+"%";
      d.innerHTML='<span class="win-label">cycle '+(idx+1)+'</span>';
      track.appendChild(d);
    });

    // cues
    var sched=schedule(); lastSched=sched;
    sched.forEach(function(e,i){
      var c=document.createElement("div");
      c.className="cue"; c.dataset.i=i;
      c.style.left=(e.min/N*100)+"%";
      c.style.top=(38+((i*29)%54))+"%";
      c.title=e.topic.name+" · "+fmtClock(e.min)+" · sig "+e.topic.sig.code;
      track.appendChild(c);
    });

    // cursor
    var cur=document.createElement("div");
    cur.className="cursor"; cur.id="cursor";
    track.appendChild(cur);

    // axis
    var ax=document.getElementById("axis"); ax.innerHTML="";
    var steps=Math.min(6, Math.max(3, Math.round(N/90)));
    for(var s=0;s<=steps;s++){
      var mm=Math.round(N*s/steps);
      var sp=document.createElement("span");
      sp.textContent=fmtClock(mm);
      ax.appendChild(sp);
    }
    // plan note
    var acts=tonightCapped().length, cues=sched.length, wins=windows().length;
    document.getElementById("planNote").innerHTML=
      cues? ("Scheduling <b style='color:var(--teal)'>"+cues+"</b> cue reactivations for <b style='color:var(--teal)'>"+acts+"</b> topic"+(acts>1?"s":"")+
             " across <b style='color:var(--teal)'>"+wins+"</b> deep-NREM window"+(wins>1?"s":"")+
             ". Highest-need topics are cued earliest and most often.")
          : "Add or un-mute a topic to schedule cues.";
  }

  function drawDepth(cv,N){
    var ctx=cv.getContext("2d"), w=cv.width, h=cv.height;
    ctx.clearRect(0,0,w,h);
    // hypnogram-ish curve: dips into deep sleep early, shallower later
    ctx.beginPath();
    for(var x=0;x<=w;x++){
      var m=x/w*N;
      var cyc=m/90;
      // depth 0(surface)..1(deep); deeper in early cycles
      var base=(Math.cos(cyc*2*Math.PI)+1)/2;      // 0..1 oscillation
      var decay=Math.max(0.15,1-cyc*0.22);          // early cycles deeper
      var depth=base*decay;
      var y=18+ (1-depth)* (h-40);
      if(x===0) ctx.moveTo(x,y); else ctx.lineTo(x,y);
    }
    ctx.lineTo(w,h); ctx.lineTo(0,h); ctx.closePath();
    var cs=getComputedStyle(document.documentElement);
    var fa=(cs.getPropertyValue('--track-fill-a')||'').trim()||"rgba(155,140,255,.10)";
    var fb=(cs.getPropertyValue('--track-fill-b')||'').trim()||"rgba(87,224,198,.06)";
    var ln=(cs.getPropertyValue('--track-line')||'').trim()||"rgba(200,210,255,.25)";
    var g=ctx.createLinearGradient(0,0,0,h);
    g.addColorStop(0,fa);
    g.addColorStop(1,fb);
    ctx.fillStyle=g; ctx.fill();
    // stroke the curve
    ctx.beginPath();
    for(var x2=0;x2<=w;x2++){
      var m2=x2/w*N, cyc2=m2/90;
      var base2=(Math.cos(cyc2*2*Math.PI)+1)/2;
      var decay2=Math.max(0.15,1-cyc2*0.22);
      var y2=18+(1-base2*decay2)*(h-40);
      if(x2===0) ctx.moveTo(x2,y2); else ctx.lineTo(x2,y2);
    }
    ctx.strokeStyle=ln; ctx.lineWidth=1.3; ctx.stroke();
  }

  function fmtClock(offMin){
    var b=parseT(state.bedtime);
    var t=(b+Math.round(offMin))%1440;
    var hh=Math.floor(t/60), mm=t%60;
    return (hh<10?"0":"")+hh+":"+(mm<10?"0":"")+mm;
  }

  // ---------- run / playback ----------
  var running=false, raf=null, startTs=0, fired={};
  function runNight(){
    if(running) return;
    stopStudy();
    var sched=lastSched.length?lastSched:schedule();
    if(!sched.length){ flashNP("Nothing scheduled — add a topic first."); return; }
    audio();
    running=true; fired={};
    document.getElementById("runBtn").disabled=true;
    document.getElementById("stopBtn").disabled=false;
    document.getElementById("cursor").style.display="block";
    var N=nightMinutes();
    var durMs=(+document.getElementById("speed").value)*1000;
    startTs=performance.now();
    // reset delivered
    state.topics.forEach(function(t){t.delivered=0;});

    function tick(now){
      if(!running) return;
      var el=(now-startTs)/durMs;           // 0..1
      if(el>=1){ finishRun(); return; }
      var curMin=el*N;
      var cur=document.getElementById("cursor");
      if(cur) cur.style.left=(el*100)+"%";
      // fire cues
      sched.forEach(function(e,i){
        if(!fired[i] && curMin>=e.min){
          fired[i]=true;
          playSignature(e.topic.sig);
          e.topic.delivered=(e.topic.delivered||0)+1;
          highlightCue(i, e.topic);
        }
      });
      raf=requestAnimationFrame(tick);
    }
    raf=requestAnimationFrame(tick);
  }
  function highlightCue(i, topic){
    var nodes=document.querySelectorAll(".cue");
    if(nodes[i]){
      nodes[i].classList.add("on");
      setTimeout(function(){ if(nodes[i]) nodes[i].classList.remove("on"); },1400);
    }
    var np=document.getElementById("nowPlaying");
    np.innerHTML='<span class="np-live">◉ reactivating</span> <b style="color:var(--text)">'+esc(topic.name)+
      '</b> <span style="color:var(--faint)">· sig '+topic.sig.code+' · '+fmtClock(currentMin())+'</span>';
  }
  function currentMin(){
    var N=nightMinutes(), durMs=(+document.getElementById("speed").value)*1000;
    return ((performance.now()-startTs)/durMs)*N;
  }
  function finishRun(){
    running=false; cancelAnimationFrame(raf);
    document.getElementById("runBtn").disabled=false;
    document.getElementById("stopBtn").disabled=true;
    var cur=document.getElementById("cursor"); if(cur) cur.style.display="none";
    document.getElementById("nowPlaying").innerHTML=
      '<b style="color:var(--good)">✓ Night complete.</b> <span style="color:var(--muted)">Morning report ready.</span>';
    buildReport(); showTab("report");
    if(lastNightSummary && lastNightSummary.totalCues>0){ state.nightHistory.push(lastNightSummary); persist(); }
  }
  function stopRun(){
    if(!running) return;
    running=false; cancelAnimationFrame(raf);
    document.getElementById("runBtn").disabled=false;
    document.getElementById("stopBtn").disabled=true;
    var cur=document.getElementById("cursor"); if(cur) cur.style.display="none";
    flashNP("Stopped.");
  }
  function flashNP(msg){ document.getElementById("nowPlaying").innerHTML='<span style="color:var(--muted)">'+esc(msg)+'</span>'; }

  // ---------- morning report ----------
  function buildReport(){
    var acts=tonightCapped();
    var rv=document.getElementById("reportView");
    if(!acts.length){ rv.innerHTML='<div class="report-empty">No cued topics to report on.</div>'; return; }
    var totalCues=0; acts.forEach(function(t){totalCues+=(t.delivered||0);});
    var lifts=acts.map(function(t){
      // projected consolidation lift: reactivations damped by diminishing returns,
      // scaled by need (fragile memories gain more headroom)
      var d=t.delivered||0;
      var bm=effMastery(t);
      var saturating=1-Math.exp(-d/4.5);         // diminishing returns with more cues
      var headroom=(need(t)/100)*0.09+0.02;      // deliberately modest — real TMR effects are small
      var lift=Math.round(saturating*headroom*100); // ~1..11 percentage points, not a big jump
      var newMast=Math.min(99, Math.round(bm + (100-bm)*(lift/100)));
      return {t:t, d:d, lift:lift, base:bm, newMast:newMast};
    });
    lifts.sort(function(a,b){return b.lift-a.lift;});
    var avgLift=Math.round(lifts.reduce(function(s,x){return s+x.lift;},0)/lifts.length);
    lastNightSummary={ at:Date.now(), topics:acts.length, totalCues:totalCues, avgLift:avgLift, via:"open-loop" };

    var html='<div class="rep-summary">'+
      '<div class="stat"><div class="n">'+totalCues+'</div><div class="l">cues delivered</div></div>'+
      '<div class="stat"><div class="n">'+acts.length+'</div><div class="l">topics cued</div></div>'+
      '<div class="stat"><div class="n">+'+avgLift+'%</div><div class="l">avg modeled lift</div></div>'+
      '</div>'+
      '<div class="rep-disc">Illustrative simulation, not a prediction of your real scores. Real-world TMR gains are modest (often only a few points) and vary a lot between people and nights.</div>';

    lifts.forEach(function(x){
      var st,cls;
      if(x.newMast>=75){st="stabilised";cls="stable";}
      else if(x.newMast>=50){st="strengthening";cls="build";}
      else {st="still fragile";cls="risk";}
      html+='<div class="rep-item">'+
        '<div class="rep-top"><span class="nm">'+esc(x.t.name)+'</span><span class="st '+cls+'">'+st+'</span></div>'+
        '<div class="lift"><i style="width:'+x.newMast+'%"></i><span class="base" style="left:'+x.base+'%"></span></div>'+
        '<div class="rep-note">'+x.d+' reactivations · modeled mastery '+x.base+'% → <b style="color:var(--text)">~'+x.newMast+'%</b> <span style="color:var(--faint)">(illustrative)</span></div>'+
        '</div>';
    });

    // next-day recommendation
    var top=lifts[0], weak=lifts[lifts.length-1];
    var stableOnes=lifts.filter(function(x){return x.newMast>=75;}).map(function(x){return x.t.name;});
    var rec="";
    if(stableOnes.length){
      rec="<b>"+esc(stableOnes[0])+"</b> is now stable enough to build on — the LMS would advance you to the next concept today. ";
    }
    if(weak && weak.newMast<50){
      rec+="Keep <b>"+esc(weak.t.name)+"</b> in tonight's plan again; one night wasn't enough.";
    } else if(!stableOnes.length){
      rec+="Everything is still consolidating — re-run these cues for another night before moving on.";
    }
    html+='<div class="rep-rec"><div class="eyebrow">Next-day curriculum</div>'+rec+'</div>';
    html+='<div style="text-align:center;margin-top:16px"><button class="btn ghost" id="clearReport">Reset report</button></div>';
    rv.innerHTML=html;
    var cr=document.getElementById("clearReport");
    if(cr) cr.onclick=function(){ document.getElementById("reportView").innerHTML=emptyReport(); showTab("queue"); };
  }
  function emptyReport(){
    return '<div class="report-empty">'+
      '<svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="12" cy="12" r="9"/><path d="M12 8v4l3 2"/></svg>'+
      '<div>Run a night to generate the morning consolidation report.</div></div>';
  }

  // ---------- tabs ----------
  function showTab(which){
    var q=which==="queue";
    document.getElementById("queueView").style.display=q?"":"none";
    document.getElementById("reportView").style.display=q?"none":"";
    document.getElementById("tabQueue").classList.toggle("active",q);
    document.getElementById("tabReport").classList.toggle("active",!q);
    document.getElementById("rightTitle").textContent=q?"Priority queue":"Morning report";
    document.getElementById("rightK").textContent=q?"ranked by consolidation need":"projected overnight consolidation";
  }

  // ---------- persistence ----------
  function persist(){
    try{
      localStorage.setItem(LS_KEY, JSON.stringify({topics:state.topics, bedtime:state.bedtime, wake:state.wake, uid:uid, maxNight:state.maxNight,
        library:state.library, studyHistory:state.studyHistory, nightHistory:state.nightHistory}));
    }catch(e){}
  }
  function load(){
    try{
      var raw=localStorage.getItem(LS_KEY);
      if(raw){
        var o=JSON.parse(raw);
        if(o && o.topics && o.topics.length){
          state.topics=o.topics; state.bedtime=o.bedtime||state.bedtime;
          state.wake=o.wake||state.wake; uid=o.uid||100;
          state.library=o.library||[]; state.studyHistory=o.studyHistory||[]; state.nightHistory=o.nightHistory||[];
          state.maxNight=o.maxNight||6;
          // recompute signatures from names so they stay deterministic/current
          state.topics.forEach(function(t){ t.sig=buildSignature(t.name); t.delivered=0; });
          return true;
        }
      }
    }catch(e){}
    return false;
  }

  // ---------- helpers ----------
  function esc(s){ return String(s).replace(/[&<>"]/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c];}); }
  function currentTheme(){ return document.documentElement.getAttribute("data-theme")==="light"?"light":"dark"; }
  function updateThemeLabel(){
    var l=document.getElementById("themeLabel");
    if(l) l.textContent = currentTheme()==="light" ? "Light" : "Dark";
  }
  function setTheme(t){
    document.documentElement.setAttribute("data-theme", t==="light"?"light":"dark");
    try{ localStorage.setItem("ksleep.theme", t); }catch(e){}
    updateThemeLabel();
    try{ renderNight(); }catch(e){}  // repaint the timeline canvas with theme colors
  }

  // ---------- library + history ----------
  function libKey(n){ return (n||"").toLowerCase().trim(); }
  function findLib(name){ var k=libKey(name),r=null; state.library.forEach(function(x){ if(libKey(x.name)===k) r=x; }); return r; }
  function addToLibrary(t){
    var k=libKey(t.name); if(!k) return;
    var e=findLib(t.name);
    if(e){ if(t.subj) e.subj=t.subj; if(t.method) e.method=t.method; e.lastUsed=Date.now(); }
    else { state.library.push({name:t.name, subj:t.subj||"", method:t.method||"", added:Date.now(), lastUsed:Date.now(), studied:0}); }
  }
  function timeAgo(ts){
    var s=Math.floor((Date.now()-ts)/1000);
    if(s<60) return "just now";
    var m=Math.floor(s/60); if(m<60) return m+"m ago";
    var h=Math.floor(m/60); if(h<24) return h+"h ago";
    return Math.floor(h/24)+"d ago";
  }
  function fmtDur(sec){ var m=Math.floor(sec/60), s=sec%60; return (m>0?m+"m ":"")+s+"s"; }

  function renderLibrary(){
    var box=document.getElementById("libList"); if(!box) return;
    var lib=state.library.slice().sort(function(a,b){return b.lastUsed-a.lastUsed;});
    if(!lib.length){ box.innerHTML='<div class="hist-empty">No topics yet. Add a topic in Tonight and it appears here to reuse.</div>'; return; }
    box.innerHTML="";
    lib.forEach(function(e){
      var sig=buildSignature(e.name);
      var row=document.createElement("div"); row.className="hist-row";
      row.innerHTML=
        '<span class="tone-chip sig-chip" style="border-color:hsl('+sig.hue+',48%,55%);color:hsl('+sig.hue+',58%,52%)">'+sigSvg(sig,40,13)+'<span class="sig-code">'+sig.code+'</span></span>'+
        '<div><div class="hname">'+esc(e.name)+'</div><div class="hmeta"><span>'+esc(e.subj||"—")+'</span>'+(e.studied?'<span>studied '+e.studied+'×</span>':'')+'<span>added '+timeAgo(e.added)+'</span></div></div>'+
        '<button class="hist-reuse" data-reuse="'+esc(e.name)+'">Reuse</button>';
      box.appendChild(row);
    });
  }
  function renderStudyHistory(){
    var box=document.getElementById("studyList"); if(!box) return;
    var h=state.studyHistory.slice().reverse();
    if(!h.length){ box.innerHTML='<div class="hist-empty">No study sessions yet. Tap the headphones on a topic to loop it while you study.</div>'; return; }
    box.innerHTML="";
    h.forEach(function(s){
      var sig=buildSignature(s.name);
      var row=document.createElement("div"); row.className="hist-row";
      row.innerHTML=
        '<span class="tone-chip sig-chip" style="border-color:hsl('+sig.hue+',48%,55%);color:hsl('+sig.hue+',58%,52%)">'+sigSvg(sig,40,13)+'</span>'+
        '<div><div class="hname">'+esc(s.name)+'</div><div class="hmeta"><span>looped '+fmtDur(s.seconds)+'</span><span>'+timeAgo(s.at)+'</span></div></div>'+
        '<span></span>';
      box.appendChild(row);
    });
  }
  function renderNightHistory(){
    var box=document.getElementById("nightList"); if(!box) return;
    var h=state.nightHistory.slice().reverse();
    if(!h.length){ box.innerHTML='<div class="hist-empty">No nights yet. Run a night in Tonight or Headband to log it here.</div>'; return; }
    box.innerHTML="";
    h.forEach(function(n){
      var d=new Date(n.at);
      var row=document.createElement("div"); row.className="hist-row";
      row.innerHTML=
        '<div class="night-lift"><i style="width:'+Math.min(100,n.avgLift*7)+'%"></i></div>'+
        '<div><div class="hname">'+n.topics+' topics · '+n.totalCues+' cues</div><div class="hmeta"><span>avg lift +'+n.avgLift+'%</span>'+(n.via?'<span>'+n.via+'</span>':'')+'<span>'+d.toLocaleDateString()+' '+("0"+d.getHours()).slice(-2)+":"+("0"+d.getMinutes()).slice(-2)+'</span></div></div>'+
        '<span></span>';
      box.appendChild(row);
    });
  }
  function renderHistory(){ renderLibrary(); renderStudyHistory(); renderNightHistory(); }

  // add a previously-studied topic into tonight's plan for spaced review
  function renderPastPicker(){
    var pp=document.getElementById("pastPicker"); if(!pp) return;
    var inPlan={}; tonightPlan().forEach(function(t){ inPlan[libKey(t.name)]=1; });
    var opts=state.library.filter(function(e){ return !inPlan[libKey(e.name)]; })
      .sort(function(a,b){return b.lastUsed-a.lastUsed;});
    if(!opts.length){ pp.innerHTML='<div class="hist-empty">No past topics to add. Everything is already in tonight\'s plan.</div>'; return; }
    pp.innerHTML="";
    opts.slice(0,60).forEach(function(e){
      var sig=buildSignature(e.name);
      var o=document.createElement("div"); o.className="past-opt"; o.setAttribute("data-past", e.name);
      o.innerHTML='<div><div class="po-name">'+esc(e.name)+'</div><div class="po-meta">'+esc(e.subj||"—")+' · added '+timeAgo(e.added)+'</div></div><span class="po-add">+ tonight</span>';
      pp.appendChild(o);
    });
  }
  function addReviewTopic(name){
    var k=libKey(name), existing=null;
    state.topics.forEach(function(t){ if(libKey(t.name)===k) existing=t; });
    if(existing){ existing.review=true; existing.on=true; }
    else { var e=findLib(name)||{}; state.topics.push(mk({name:name, subj:e.subj, method:e.method, review:true, on:true})); }
    viewDate=today();
    var pp=document.getElementById("pastPicker"); if(pp) pp.hidden=true;
    var ab=document.getElementById("addPastBtn"); if(ab) ab.textContent="+ Add a past topic for review";
    render();
  }
  function setPlanTab(which){
    var g=which==="graph";
    document.getElementById("planGraphWrap").hidden=!g;
    document.getElementById("planListWrap").hidden=g;
    document.getElementById("planGraphTab").classList.toggle("active",g);
    document.getElementById("planListTab").classList.toggle("active",!g);
    if(!g) renderPlanList();
  }

  // ---------- views ----------
  function showView(v){
    var ids={tonight:"viewTonight", headband:"viewHeadband", history:"viewHistory"};
    for(var k in ids){ var el=document.getElementById(ids[k]); if(el) el.hidden=(k!==v); }
    var nav=document.getElementById("viewnav");
    nav.querySelectorAll(".vnav").forEach(function(b){ b.classList.toggle("active", b.dataset.view===v); });
    if(v==="history") renderHistory();
    if(v==="headband"){ hb.viewOpen=true; if(hb.connected) startEeg(); }
    else { hb.viewOpen=false; stopEeg(); }
  }

  // ---------- headband simulation ----------
  var hb={ connected:false, monitoring:false, stage:"offline", spindles:0, anim:null, monTimer:null,
           viewOpen:false, cueIdx:0, cuesTonight:0, t:0, spinFrames:0 };
  var eegBuf=[];
  function tgOn(id){ var e=document.getElementById(id); return e?e.checked:false; }
  function stageLabel(s){ return {offline:"offline",Wake:"awake",N1:"N1 light",N2:"N2",N3:"N3 deep",REM:"REM"}[s]||s; }
  function updateStageBadge(){ var b=document.getElementById("hbStage"); if(b) b.textContent=stageLabel(hb.stage); }

  function startEeg(){ if(hb.anim) return; drawEeg(); }
  function stopEeg(){ if(hb.anim){ cancelAnimationFrame(hb.anim); hb.anim=null; } }
  function drawEeg(){
    hb.anim=requestAnimationFrame(drawEeg);
    var cv=document.getElementById("hbEeg"); if(!cv) return;
    var w=cv.clientWidth||600, h=96;
    if(cv.width!==w) cv.width=w; if(cv.height!==h) cv.height=h;
    var ctx=cv.getContext("2d"); ctx.clearRect(0,0,w,h);
    hb.t++;
    var amp = hb.connected ? ({N3:26,N2:15,REM:11,Wake:8,N1:13}[hb.stage]||13) : 2;
    var frq = ({N3:0.05,N2:0.10,REM:0.22,Wake:0.16,N1:0.13}[hb.stage]||0.13);
    var s = Math.sin(hb.t*frq)*amp*0.5 + (Math.random()-0.5)*amp*0.7;
    if(hb.spinFrames>0){ s += Math.sin(hb.t*0.9)*13; hb.spinFrames--; }
    eegBuf.push(s); while(eegBuf.length>w) eegBuf.shift();
    var cs=getComputedStyle(document.documentElement);
    var line=(cs.getPropertyValue('--teal')||'#57E0C6').trim();
    ctx.beginPath();
    for(var x=0;x<eegBuf.length;x++){ var y=h/2 - eegBuf[x]; if(x===0) ctx.moveTo(x,y); else ctx.lineTo(x,y); }
    ctx.strokeStyle=line; ctx.lineWidth=1.4; ctx.stroke();
  }

  function hbConnect(){
    hb.connected=!hb.connected;
    var btn=document.getElementById("hbConnectBtn");
    if(hb.connected){
      document.getElementById("hbStatus").textContent="connected";
      document.getElementById("hbSub").textContent="Bluetooth LE · connected · 3 EEG channels";
      document.getElementById("hbSignal").textContent="good";
      document.getElementById("hbBattery").textContent="84%";
      document.getElementById("hbHr").textContent="61 bpm";
      document.getElementById("hbMove").textContent="still";
      hb.stage="Wake"; updateStageBadge();
      btn.textContent="Disconnect"; btn.classList.remove("primary");
      document.getElementById("hbMonBtn").disabled=false;
      if(hb.viewOpen) startEeg();
    } else {
      hbStopMonitor(false);
      hb.stage="offline"; updateStageBadge();
      document.getElementById("hbStatus").textContent="disconnected";
      document.getElementById("hbSub").textContent="Bluetooth LE · not connected";
      ["hbSignal","hbBattery","hbHr","hbMove"].forEach(function(id){document.getElementById(id).textContent="—";});
      btn.textContent="Connect"; btn.classList.add("primary");
      document.getElementById("hbMonBtn").disabled=true;
      document.getElementById("hbNow").textContent="";
      stopEeg(); eegBuf=[];
      var cv=document.getElementById("hbEeg"); if(cv){ var c=cv.getContext("2d"); if(c) c.clearRect(0,0,cv.width,cv.height); }
    }
  }
  function playSignatureCapped(sig,cap){
    var ctx=audio(); if(!ctx||!sig) return;
    var g=ctx.createGain(); g.gain.value=0.001+cap*0.14; g.connect(ctx.destination);
    playSignature(sig, null, g);
  }
  function logHb(topic, text){
    var box=document.getElementById("hbCueLog"); if(!box) return;
    var d=new Date(), tm=("0"+d.getHours()).slice(-2)+":"+("0"+d.getMinutes()).slice(-2)+":"+("0"+d.getSeconds()).slice(-2);
    var row=document.createElement("div"); row.className="row";
    row.innerHTML='<span>'+(topic?'<b>'+esc(topic.name)+'</b> · ':'')+text+'</span><span class="tm">'+tm+'</span>';
    box.insertBefore(row, box.firstChild);
  }
  function fireHbCue(){
    var acts=tonightCapped(); if(!acts.length) return;
    var t=acts[hb.cueIdx % acts.length]; hb.cueIdx++;
    hb.cuesTonight++;
    playSignatureCapped(t.sig, (+document.getElementById("tgVol").value)/100);
    t.delivered=(t.delivered||0)+1;
    document.getElementById("hbNow").textContent="cueing "+t.name;
    logHb(t, "spindle-locked · sig "+t.sig.code);
  }
  function hbStartMonitor(){
    if(!hb.connected||hb.monitoring) return;
    audio();
    hb.monitoring=true; hb.spindles=0; hb.cuesTonight=0; hb.cueIdx=0;
    document.getElementById("hbSpindles").textContent="0";
    document.getElementById("hbCueLog").innerHTML="";
    document.getElementById("hbMonBtn").textContent="Stop monitoring";
    var stages=["Wake","N1","N2","N3","N3","N2","REM","N2","N3","N2","REM","Wake"];
    var step=0;
    (function tick(){
      if(!hb.monitoring) return;
      hb.stage=stages[Math.min(step,stages.length-1)]; updateStageBadge();
      document.getElementById("hbHr").textContent=(hb.stage==="REM"?66:hb.stage==="Wake"?72:57)+Math.floor(Math.random()*4)+" bpm";
      document.getElementById("hbMove").textContent=(hb.stage==="Wake"?"restless":hb.stage==="REM"?"eyes moving":"still");
      var aroused=(Math.random()<0.06);
      var inWindow=(hb.stage==="N2"&&tgOn("tgN2"))||(hb.stage==="N3"&&tgOn("tgN3"));
      if(inWindow){
        hb.spindles++; hb.spinFrames=45;
        document.getElementById("hbSpindles").textContent=hb.spindles;
        var maxc=+document.getElementById("tgMaxCues").value||0;
        if(tgOn("tgArousal")&&aroused){
          logHb(null,"arousal detected · cueing paused");
          document.getElementById("hbNow").textContent="paused (arousal)";
        } else if(tgOn("tgClosed") && hb.cuesTonight<maxc){
          fireHbCue();
        }
      }
      step++;
      if(step>=stages.length*2){ hbStopMonitor(true); return; }
      hb.monTimer=setTimeout(tick, 1300);
    })();
  }
  function hbStopMonitor(done){
    hb.monitoring=false;
    if(hb.monTimer){ clearTimeout(hb.monTimer); hb.monTimer=null; }
    var mb=document.getElementById("hbMonBtn"); if(mb) mb.textContent="Start night monitoring";
    if(done){
      document.getElementById("hbNow").textContent="night complete · "+hb.cuesTonight+" cues over "+hb.spindles+" spindles";
      if(hb.cuesTonight>0){
        state.nightHistory.push({at:Date.now(), topics:tonightCapped().length, totalCues:hb.cuesTonight, avgLift:Math.min(12,3+Math.round(hb.cuesTonight/8)), via:"headband"});
        persist();
      }
    }
    if(hb.connected){ hb.stage="Wake"; updateStageBadge(); }
  }

  // ---------- wiring ----------
  function bind(){
    // add-form live labels
    var diff=document.getElementById("tdiff"), mast=document.getElementById("tmast");
    diff.oninput=function(){document.getElementById("tdiffVal").textContent=diff.value;};
    mast.oninput=function(){document.getElementById("tmastVal").textContent=mast.value+"%";};
    // steppers
    document.querySelectorAll(".stepper").forEach(function(st){
      var key=st.dataset.step, span=document.getElementById(key+"N");
      st.querySelectorAll("button").forEach(function(b){
        b.onclick=function(){
          var v=Math.max(0, Math.min(20, (+span.textContent)+(+b.dataset.d)));
          span.textContent=v;
        };
      });
    });
    // quiz hint (objective vs self-report)
    var qc=document.getElementById("tqc"), qt=document.getElementById("tqt");
    function quizHint(){
      var h=document.getElementById("quizHint");
      if(qt.value!=="" && +qt.value>0){
        var pct=Math.round(100*Math.max(0,Math.min(+qc.value||0,+qt.value))/(+qt.value));
        h.textContent="objective mastery "+pct+"% · overrides self-report";
      } else { h.textContent="leave blank to use self-report"; }
    }
    qc.oninput=quizHint; qt.oninput=quizHint;

    // CRUD: read / reset / fill the form
    function readForm(){
      var c=qc.value, tt=qt.value;
      return {
        name:document.getElementById("tname").value.trim(),
        subj:document.getElementById("tsubj").value.trim(),
        method:document.getElementById("tmethod").value,
        date:document.getElementById("tdate").value||today(),
        diff:+diff.value, mast:+mast.value,
        att:+document.getElementById("tattN").textContent,
        err:+document.getElementById("terrN").textContent,
        quizCorrect:(c===""?null:Math.max(0,+c)),
        quizTotal:(tt===""?null:Math.max(0,+tt)),
        notes:document.getElementById("tnotes").value.trim()
      };
    }
    function resetForm(){
      editingId=null;
      document.getElementById("tname").value="";
      document.getElementById("tsubj").value="";
      document.getElementById("tmethod").value="Practice";
      document.getElementById("tdate").value=today();
      diff.value=6; document.getElementById("tdiffVal").textContent="6";
      mast.value=45; document.getElementById("tmastVal").textContent="45%";
      document.getElementById("tattN").textContent="2";
      document.getElementById("terrN").textContent="2";
      qc.value=""; qt.value=""; quizHint();
      document.getElementById("tnotes").value="";
      document.getElementById("addBtnLabel").textContent="Add to tonight's plan";
      document.getElementById("cancelBtn").style.display="none";
    }
    function fillForm(t){
      editingId=t.id;
      document.getElementById("tname").value=t.name;
      document.getElementById("tsubj").value=t.subj||"";
      document.getElementById("tmethod").value=t.method||"Practice";
      document.getElementById("tdate").value=t.date||today();
      diff.value=t.diff; document.getElementById("tdiffVal").textContent=t.diff;
      mast.value=t.mast; document.getElementById("tmastVal").textContent=t.mast+"%";
      document.getElementById("tattN").textContent=t.att;
      document.getElementById("terrN").textContent=t.err;
      qc.value=(t.quizCorrect==null?"":t.quizCorrect);
      qt.value=(t.quizTotal==null?"":t.quizTotal); quizHint();
      document.getElementById("tnotes").value=t.notes||"";
      document.getElementById("addBtnLabel").textContent="Save changes";
      document.getElementById("cancelBtn").style.display="";
      render();
      document.getElementById("tname").focus();
      var panel=document.getElementById("tname"); if(panel.scrollIntoView) panel.scrollIntoView({behavior:"smooth",block:"center"});
    }

    // create OR update
    document.getElementById("addBtn").onclick=function(){
      var data=readForm();
      if(!data.name){ document.getElementById("tname").focus(); return; }
      if(editingId){
        var t=find(editingId);
        if(t){ for(var k in data){ t[k]=data[k]; } t.sig=buildSignature(t.name); }
      } else {
        state.topics.push(mk(data));
        viewDate=(data.date||today());
      }
      addToLibrary(data);
      resetForm();
      render();
      showTab("queue");
    };
    document.getElementById("cancelBtn").onclick=function(){ resetForm(); render(); };
    document.getElementById("sbStop").onclick=function(){ stopStudy(); };
    document.getElementById("tname").addEventListener("keydown",function(e){ if(e.key==="Enter") document.getElementById("addBtn").click(); });
    document.getElementById("tdate").value=today();

    // queue actions (delegated): preview / edit / mute / delete
    document.getElementById("queue").addEventListener("click",function(e){
      var b=e.target.closest("button"); if(!b) return;
      if(b.dataset.play){ var t=find(+b.dataset.play); if(t){ audio(); playSignature(t.sig);} }
      else if(b.dataset.study){ startStudy(find(+b.dataset.study)); }
      else if(b.dataset.edit){ var te=find(+b.dataset.edit); if(te) fillForm(te); }
      else if(b.dataset.mute){ var t2=find(+b.dataset.mute); if(t2){ t2.on=!t2.on; render(); } }
      else if(b.dataset.review){ var tr=find(+b.dataset.review); if(tr){ tr.review=!tr.review; tr.on=true; if(tr.review) viewDate=today(); render(); } }
      else if(b.dataset.del){
        var did=+b.dataset.del;
        if(study.id===did) stopStudy();
        state.topics=state.topics.filter(function(x){return x.id!=did;});
        if(editingId===did) resetForm();
        render();
      }
    });
    // priority slider (per topic) → change effective priority + cue share
    document.getElementById("queue").addEventListener("change",function(e){
      var r=e.target; if(r && r.dataset && r.dataset.prio){ var t=find(+r.dataset.prio); if(t){ t.priority=(+r.value)/50; render(); } }
    });
    // date navigation (which day the plan/log shows)
    var vdate=document.getElementById("viewDate");
    vdate.onchange=function(){ viewDate=this.value||today(); render(); };
    document.getElementById("dayPrev").onclick=function(){ viewDate=shiftDate(viewDate,-1); render(); };
    document.getElementById("dayNext").onclick=function(){ viewDate=shiftDate(viewDate,1); render(); };
    document.getElementById("dayToday").onclick=function(){ viewDate=today(); render(); };
    // max materials per night
    document.getElementById("maxNight").onchange=function(){ state.maxNight=Math.max(1,Math.min(20,+this.value||6)); this.value=state.maxNight; render(); };
    // add a past topic for review
    document.getElementById("addPastBtn").onclick=function(){
      var pp=document.getElementById("pastPicker");
      if(pp.hidden){ renderPastPicker(); pp.hidden=false; this.textContent="Close"; }
      else { pp.hidden=true; this.textContent="+ Add a past topic for review"; }
    };
    document.getElementById("pastPicker").addEventListener("click",function(e){
      var o=e.target.closest("[data-past]"); if(o) addReviewTopic(o.getAttribute("data-past"));
    });
    // plan graph / list tabs
    document.getElementById("planGraphTab").onclick=function(){ setPlanTab("graph"); };
    document.getElementById("planListTab").onclick=function(){ setPlanTab("list"); };

    // clocks
    document.getElementById("bedtime").onchange=function(){ state.bedtime=this.value; render(); };
    document.getElementById("waketime").onchange=function(){ state.wake=this.value; render(); };
    // volume
    var vol=document.getElementById("vol");
    vol.oninput=function(){
      var v=+vol.value;
      var lab=v<12?"whisper":v<35?"sub-arousal":v<60?"audible — raise carefully":"too loud for sleep";
      document.getElementById("volLabel").textContent=v+"% · "+lab;
      if(master) master.gain.value=volGain();
    };
    // transport
    document.getElementById("runBtn").onclick=runNight;
    document.getElementById("stopBtn").onclick=stopRun;
    document.getElementById("speed").onchange=function(){};
    // tabs
    document.getElementById("tabQueue").onclick=function(){showTab("queue");};
    document.getElementById("tabReport").onclick=function(){showTab("report");};
    // theme toggle
    var tt=document.getElementById("themeToggle");
    if(tt){ updateThemeLabel(); tt.onclick=function(){ setTheme(currentTheme()==="light"?"dark":"light"); }; }
    // view nav
    document.getElementById("viewnav").addEventListener("click",function(e){
      var b=e.target.closest(".vnav"); if(b) showView(b.dataset.view);
    });
    // headband
    document.getElementById("hbConnectBtn").onclick=hbConnect;
    document.getElementById("hbMonBtn").onclick=function(){ if(hb.monitoring) hbStopMonitor(false); else hbStartMonitor(); };
    // history sub-tabs
    document.getElementById("tabStudyHist").onclick=function(){
      this.classList.add("active"); document.getElementById("tabNightHist").classList.remove("active");
      document.getElementById("studyHistView").hidden=false; document.getElementById("nightHistView").hidden=true;
    };
    document.getElementById("tabNightHist").onclick=function(){
      this.classList.add("active"); document.getElementById("tabStudyHist").classList.remove("active");
      document.getElementById("studyHistView").hidden=true; document.getElementById("nightHistView").hidden=false;
    };
    // library reuse
    document.getElementById("libList").addEventListener("click",function(e){
      var b=e.target.closest("[data-reuse]"); if(!b) return;
      var name=b.getAttribute("data-reuse"), lib=findLib(name);
      document.getElementById("tname").value=name;
      document.getElementById("tsubj").value=(lib&&lib.subj)||"";
      if(lib&&lib.method) document.getElementById("tmethod").value=lib.method;
      showView("tonight");
      var nm=document.getElementById("tname"); nm.focus(); if(nm.scrollIntoView) nm.scrollIntoView({behavior:"smooth",block:"center"});
    });
    // timeline cue preview click
    document.getElementById("track").addEventListener("click",function(e){
      var c=e.target.closest(".cue"); if(!c) return;
      var i=+c.dataset.i, e2=lastSched[i];
      if(e2){ audio(); playSignature(e2.topic.sig); highlightCue(i,e2.topic); }
    });
    // redraw depth curve on resize
    var rt;
    window.addEventListener("resize",function(){ clearTimeout(rt); rt=setTimeout(renderNight,150); });
  }
  function find(id){ for(var i=0;i<state.topics.length;i++) if(state.topics[i].id===id) return state.topics[i]; return null; }

  // ---------- init ----------
  if(!load()){
    seed();
    state.topics.forEach(addToLibrary);
    // a little sample history so the demo looks alive
    var hr=3600*1000, day=24*hr;
    // a small back-catalogue of previously studied topics, so "add a past topic" has real choices
    [["Ionic bonding","Chemistry","Practice",2],["C major scale","Piano","Practice",3],
     ["Photosynthesis","Biology","Reading",5],["Newton's second law","Physics","Practice",4],
     ["French verbs: être","French","Flashcards",6],["Chopin, measure 12","Piano","Practice",3],
     ["Cellular respiration","Biology","Reading",7],["Stoichiometry","Chemistry","Practice",2],
     ["Trig identities","Math","Practice",8],["Matrix multiplication","Math","Practice",4],
     ["Matrix determinant","Math","Practice",6]].forEach(function(r){
      state.library.push({name:r[0], subj:r[1], method:r[2], added:Date.now()-r[3]*day, lastUsed:Date.now()-r[3]*day, studied:1});
    });
    state.studyHistory.push({name:"Covalent bonding", subj:"Chemistry", seconds:1500, at:Date.now()-5*hr});
    state.studyHistory.push({name:"Balancing equations", subj:"Chemistry", seconds:900, at:Date.now()-4*hr});
    state.studyHistory.push({name:"C major scale", subj:"Piano", seconds:1200, at:Date.now()-3*day});
    state.nightHistory.push({at:Date.now()-20*hr, topics:3, totalCues:9, avgLift:6, via:"open-loop"});
    state.nightHistory.push({at:Date.now()-2*day, topics:4, totalCues:11, avgLift:7, via:"open-loop"});
  }
  viewDate=today();
  document.getElementById("bedtime").value=state.bedtime;
  document.getElementById("waketime").value=state.wake;
  document.getElementById("viewDate").value=viewDate;
  document.getElementById("maxNight").value=state.maxNight;
  document.getElementById("reportView").innerHTML=emptyReport();
  bind();
  render();
})();

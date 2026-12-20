/* Запуск Python прямо на странице. Pyodide (CPython, собранный в WebAssembly) грузится
   в Web Worker только при первом нажатии Run, поэтому страница открывается быстро,
   а зависший цикл не вешает вкладку: по Stop или через 15 с воркер просто убивается.
   Файлы, которые пишет код, живут в памяти воркера до перезагрузки страницы. */
(function(){
"use strict";
var PYODIDE='https://cdn.jsdelivr.net/pyodide/v0.26.4/full/';
var LIMIT=15000;

var WORKER_SRC=[
"importScripts('"+PYODIDE+"pyodide.js');",
"var py=null, ready=loadPyodide({indexURL:'"+PYODIDE+"'}).then(function(p){ py=p; postMessage({ready:true}); });",
"var WRAP=[",
"'import sys, io, traceback, os',",
"'os.chdir(\"/home/pyodide\")',",
"'for __n, __b in __files.items():',",
"'    if not os.path.exists(__n):',",
"'        os.makedirs(os.path.dirname(__n) or \".\", exist_ok=True)',",
"'        open(__n, \"w\", encoding=\"utf-8\").write(__b)',",
"'__o = io.StringIO()',",
"'sys.stdout = sys.stderr = __o',",
"'sys.stdin = io.StringIO(__stdin)',",
"'try:',",
"'    exec(compile(__code, \"main.py\", \"exec\"), {\"__name__\": \"__main__\"})',",
"'except SystemExit:',",
"'    pass',",
"'except BaseException as __e:',",
"'    __t = __e.__traceback__',",
"'    __t = __t.tb_next if __t is not None else None',",
"'    print(\"\".join(traceback.format_exception(type(__e), __e, __t)), end=\"\")',",
"'finally:',",
"'    sys.stdout, sys.stderr, sys.stdin = sys.__stdout__, sys.__stderr__, sys.__stdin__',",
"'__o.getvalue()'].join('\\n');",
"onmessage=function(e){ ready.then(function(){",
"  var d=e.data;",
"  return py.loadPackagesFromImports(d.code).catch(function(){}).then(function(){",
"    py.globals.set('__code',d.code); py.globals.set('__stdin',d.stdin);",
"    py.globals.set('__files',py.toPy(d.files||{}));",
"    return py.runPythonAsync(WRAP);",
"  }).then(function(r){ postMessage({id:d.id,out:r}); },",
"          function(err){ postMessage({id:d.id,out:String(err)}); });",
"}); };"
].join('\n');

var W=null, wready=false, queue=[], cur=null, seq=0;
function worker(){
  if(W) return W;
  W=new Worker(URL.createObjectURL(new Blob([WORKER_SRC],{type:'text/javascript'})));
  wready=false;
  W.onmessage=function(e){
    if(e.data.ready){ wready=true; if(cur) cur.status('running…'); return; }
    if(cur && e.data.id===cur.id){ var c=cur; cur=null; clearTimeout(c.timer); c.done(e.data.out); next(); }
  };
  W.onerror=function(e){ if(cur){ var c=cur; cur=null; clearTimeout(c.timer); c.done('Could not start Python: '+(e.message||'network error')+'\nCheck the internet connection — Python is downloaded from cdn.jsdelivr.net on the first run.'); } kill(); next(); };
  return W;
}
function kill(){ if(W){ W.terminate(); W=null; wready=false; } }
function next(){
  if(cur || !queue.length) return;
  cur=queue.shift(); var w=worker();
  cur.status(wready?'running…':'loading Python — about 10 MB, only the first time…');
  cur.timer=setTimeout(function(){
    if(!cur) return; var c=cur; cur=null; kill();
    c.done('Stopped: still running after '+(LIMIT/1000)+' s. An endless loop? Files written so far are lost.'); next();
  },LIMIT+(wready?0:60000));
  w.postMessage({id:cur.id,code:cur.code,stdin:cur.stdin,files:cur.files});
}
function stop(job){
  var i=queue.indexOf(job); if(i>=0){ queue.splice(i,1); job.done('Cancelled.'); return; }
  if(cur===job){ cur=null; clearTimeout(job.timer); kill(); job.done('Stopped.'); next(); }
}

function setup(box){
  var q=function(s){ return box.querySelector(s); };
  var bRun=q('.pr-run'), bEdit=q('.pr-edit'), bReset=q('.pr-reset'), st=q('.pr-st');
  var pre=q('.pr-code'), ta=q('.pr-ta'), stdin=q('.pr-stdin'), outBox=q('.pr-out'), outPre=q('.pr-out pre');
  var orig=ta.value, files={}, job=null;
  try{ files=JSON.parse(box.getAttribute('data-files')||'{}'); }catch(e){}
  function fit(){ ta.style.height='auto'; ta.style.height=(ta.scrollHeight+4)+'px'; }
  function edit(){
    if(!ta.hidden) return;
    ta.style.height=pre.offsetHeight+'px'; pre.hidden=true; ta.hidden=false; bReset.hidden=false; bEdit.hidden=true; fit(); ta.focus();
  }
  bEdit.addEventListener('click',edit);
  pre.addEventListener('dblclick',edit);
  ta.addEventListener('input',fit);
  ta.addEventListener('keydown',function(e){
    if(e.key==='Tab'){ e.preventDefault(); var s=ta.selectionStart, en=ta.selectionEnd;
      ta.value=ta.value.slice(0,s)+'    '+ta.value.slice(en); ta.selectionStart=ta.selectionEnd=s+4; fit(); }
    if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)){ e.preventDefault(); bRun.click(); }
  });
  bReset.addEventListener('click',function(){ ta.value=orig; ta.hidden=true; pre.hidden=false; bReset.hidden=true; bEdit.hidden=false; });
  bRun.addEventListener('click',function(){
    if(job){ stop(job); return; }
    var t0=Date.now();
    job={id:++seq, code:ta.value, stdin:stdin?stdin.value:'', files:files,
      status:function(s){ st.textContent=s; },
      done:function(o){ job=null; bRun.textContent='▶ Run'; bRun.classList.add('pri');
        st.textContent='done in '+((Date.now()-t0)/1000).toFixed(1)+' s';
        outPre.textContent=o.replace(/\s+$/,'')||'(nothing printed)'; outBox.hidden=false; box.classList.remove('busy'); }};
    if(!job.stdin.endsWith('\n') && job.stdin) job.stdin+='\n';
    bRun.textContent='■ Stop'; bRun.classList.remove('pri'); box.classList.add('busy');
    outPre.textContent=''; st.textContent='waiting…';
    queue.push(job); next();
  });
}
Array.prototype.forEach.call(document.querySelectorAll('.pyrun'),setup);
})();

;(()=>{
 const tag=document.currentScript,code=tag?.dataset.site
 if(!/^[a-f0-9]{32}$/.test(code)||window.FuegoRadar)return
 const visit=crypto.randomUUID().replaceAll('-','')
 const ready=fetch(new URL('/api/radar/visit',tag.src),{
  method:'POST',credentials:'omit',referrerPolicy:'no-referrer',keepalive:true,
  body:JSON.stringify({code,visit})
 }).then(r=>r.ok?visit:null).catch(()=>null)
 window.FuegoRadar=Object.freeze({id:visit,ready})
})()

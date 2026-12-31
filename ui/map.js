import createGlobe from 'cobe'
export function create(box){
 const canvas=document.createElement('canvas')
 if(!canvas.getContext('webgl2',{alpha:true,depth:false})&&!canvas.getContext('webgl',{alpha:true,depth:false}))throw Error('WebGL')
 const w=()=>Math.max(220,box.clientWidth)
 box.append(canvas)
 const g=createGlobe(canvas,{width:w(),height:w(),devicePixelRatio:1,phi:-.64,theta:-.2,mapSamples:20000,mapBrightness:5,baseColor:[.13,.17,.25],markerColor:[.31,1,.74],glowColor:[.16,.24,.47],dark:1,diffuse:1.5})
 let markers=[],phi=-.64,drag=null,visible=true,last=0
 const obs=new IntersectionObserver(([e])=>visible=e.isIntersecting);obs.observe(box)
 const move=e=>{if(drag!==null){phi+=(e.clientX-drag)*.009;drag=e.clientX}}
 canvas.onpointerdown=e=>{drag=e.clientX;canvas.setPointerCapture(e.pointerId)}
 canvas.onpointermove=move;canvas.onlostpointercapture=()=>drag=null
 const ro=new ResizeObserver(()=>g.update({width:w(),height:w()}));ro.observe(box)
 function frame(t){
 if(!box.isConnected){obs.disconnect();ro.disconnect();g.destroy();return}
 if(visible&&!document.hidden&&t-last>48){
 const motion=!document.body.classList.contains('sf-still')&&!matchMedia('(prefers-reduced-motion:reduce)').matches
 if(motion&&drag===null)phi+=.002
 g.update({phi,markers:markers.map(m=>({...m,size:motion?.055+.012*Math.sin(t/240):.055}))});last=t
 }
 requestAnimationFrame(frame)
 }
 requestAnimationFrame(frame)
 return points=>{markers=points.slice(0,150).map(p=>({location:[p.lat,p.lon],color:p.sales?[.3,1,.72]:[.36,.69,1]}))}
}

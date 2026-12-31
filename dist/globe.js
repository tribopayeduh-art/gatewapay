function planet(canvas,onPick){
 const ctx=canvas.getContext('2d'),D=Math.PI/180,reduce=matchMedia('(prefers-reduced-motion: reduce)').matches
 // Simplified continental outlines, projected orthographically on each frame.
 const land=[
 [-81,8,-75,11,-71,12,-67,10,-62,11,-60,8,-51,4,-49,0,-44,-2,-35,-6,-35,-10,-39,-14,-40,-21,-45,-24,-48,-25,-50,-30,-57,-35,-56,-38,-62,-41,-65,-47,-68,-51,-65,-55,-73,-54,-76,-46,-73,-35,-71,-26,-70,-18,-76,-14,-81,-5,-79,0],
 [-168,66,-158,71,-135,69,-125,70,-110,68,-94,73,-82,70,-96,60,-83,53,-78,55,-78,62,-65,59,-56,51,-68,46,-64,44,-74,40,-81,31,-80,25,-84,26,-87,30,-98,27,-96,19,-90,18,-87,22,-86,16,-82,9,-77,8,-84,8,-92,15,-106,21,-111,29,-114,27,-118,33,-124,42,-124,50,-136,58,-148,61,-164,55,-159,61],
 [-73,78,-54,82,-22,82,-14,75,-40,60,-50,64,-55,74],
 [-17,15,-16,23,-5,36,10,37,20,32,32,31,35,23,44,11,51,12,48,4,42,-2,39,-10,34,-20,31,-29,19,-35,14,-29,11,-17,13,-8,9,0,9,5,1,5,-8,4,-15,10],
 [-10,36,-9,44,0,44,-5,48,8,54,13,54,22,60,20,65,10,57,5,61,17,69,30,71,42,66,58,70,75,73,103,77,130,72,160,69,179,66,164,59,158,51,151,60,139,55,135,43,128,41,128,35,122,39,120,31,109,20,108,11,104,9,99,16,103,2,99,6,94,19,88,22,78,8,72,19,67,24,58,25,49,30,55,23,51,16,43,12,34,30,26,36,20,40,23,36,16,41,12,45,16,38,10,43,4,43,-1,37],
 [113,-22,121,-18,129,-14,135,-12,141,-17,143,-11,153,-26,150,-36,141,-39,133,-32,126,-32,115,-35],
 [47,-13,50,-17,45,-26,43,-21],[-8,50,-6,58,0,57,2,51],[130,32,143,45,145,42,137,34],[95,5,107,-6,116,-8,105,-8],[109,1,118,7,117,-4,110,-4],[131,-3,145,-6,150,-11,136,-8],[166,-46,178,-37,175,-43],[-85,23,-75,20,-81,20]]
 const br=[-73,-7,-70,-4,-70,0,-65,0,-63,3,-60,5,-59,2,-54,2,-51,4,-49,0,-44,-2,-35,-6,-35,-10,-39,-14,-40,-21,-45,-24,-48,-25,-50,-30,-53,-34,-58,-30,-54,-26,-55,-23,-58,-22,-58,-17,-61,-14,-65,-12,-66,-10,-70,-11]
 function inside(x,y,p){let yes=false;for(let i=0,j=p.length-2;i<p.length;j=i,i+=2)if((p[i+1]>y)!=(p[j+1]>y)&&x<(p[j]-p[i])*(y-p[i+1])/(p[j+1]-p[i+1])+p[i])yes=!yes;return yes}
 const dots=[]
 for(let y=-78;y<82;y+=1.35){const c=Math.cos(y*D);for(let x=-180;x<180;x+=1.35/c)if(land.some(a=>inside(x,y,a)))dots.push([x*D,c,Math.sin(y*D),inside(x,y,br)])}
 let visible=true;new IntersectionObserver(entries=>{visible=entries[0].isIntersecting}).observe(canvas);let lon=-54,lat=-11,points=[],hit=[],drag,auto=!reduce,last=0,until=0
 function draw(t){
 const w=canvas.clientWidth;if(!w)return
 const n=Math.round(w*Math.min(devicePixelRatio,2))
 if(canvas.width!==n)canvas.width=canvas.height=n
 const r=w*.439,h=w/2
 ctx.setTransform(n/w,0,0,n/w,n/2,n/2);ctx.clearRect(-h,-h,w,w)
 const a=Math.cos(lat*D),b=Math.sin(lat*D),l=lon*D
 const g=ctx.createRadialGradient(-r*.36,-r*.56,1,0,0,r)
 ;['#33353d','#1b1917','#090807','#191716','#79828f'].forEach((c,i)=>g.addColorStop([0,.55,.93,.993,1][i],c))
 // Fade the halo completely before the square canvas boundary.
 const halo=ctx.createRadialGradient(0,0,r*.999,0,0,h*.993)
 halo.addColorStop(0,'rgba(249,233,220,.28)')
 halo.addColorStop(.32,'rgba(249,233,220,.145)')
 halo.addColorStop(.7,'rgba(249,233,220,.032)')
 halo.addColorStop(1,'rgba(249,233,220,0)')
 ctx.fillStyle=halo;ctx.fillRect(-h,-h,w,w)
 ctx.beginPath();ctx.arc(0,0,r,0,2*Math.PI);ctx.fillStyle=g;ctx.fill()
 for(const [x,c,s,bright] of dots){
 const z=c*Math.cos(x-l),f=z*a+s*b;if(f<.05)continue
 ctx.fillStyle=bright?'#f1f0ef':'#818998';ctx.globalAlpha=.25+.73*f
 const size=r*.011;ctx.fillRect(r*c*Math.sin(x-l)-size/2,r*(z*b-s*a)-size/2,size,size)
 }
 ctx.globalAlpha=1;hit=[]
 for(const p of points.slice(0,180)){
 if(p.lat==null)continue
 const c=Math.cos(p.lat*D),s=Math.sin(p.lat*D),z=c*Math.cos(p.lon*D-l)
 if(z*a+s*b<.03)continue
 const x=r*c*Math.sin(p.lon*D-l),y=r*(z*b-s*a),k=reduce||document.body.classList.contains('sf-still')?.4:(t/1900+p.lat+100)%1
 hit.push({x,y,p});ctx.strokeStyle=ctx.fillStyle=p.sales?'#4cf2b5':'#faa66d'
 ctx.beginPath();ctx.arc(x,y,4+k*12,0,7);ctx.globalAlpha=1-k;ctx.stroke();ctx.globalAlpha=1
 ctx.beginPath();ctx.arc(x,y,4,0,7);ctx.fill();if(p.sales&&p.views){ctx.beginPath();ctx.arc(x,y,6,0,7);ctx.strokeStyle='#faa66d';ctx.stroke()}
 }
 }
 function frame(t){if(t-last>42&&visible&&!document.hidden&&canvas.clientWidth){if(auto&&!document.body.classList.contains('sf-still')&&!drag&&t>until)lon+=Math.min(t-last,60)*.00065;last=t;draw(t)}if(!reduce||auto)requestAnimationFrame(frame)}
 canvas.onpointerdown=e=>{canvas.setPointerCapture(e.pointerId);drag=[e.clientX,e.clientY,lon,lat]}
 canvas.onpointermove=e=>{if(drag){lon=drag[2]+(drag[0]-e.clientX)*.39;lat=Math.max(-80,Math.min(80,drag[3]+(e.clientY-drag[1])*.35));draw(performance.now())}}
 canvas.onpointerup=e=>{if(drag&&Math.abs(e.clientX-drag[0])<6){const d=canvas.clientWidth/2;const m=hit.find(v=>Math.hypot(v.x-e.offsetX+d,v.y-e.offsetY+d)<13);if(m)onPick(m.p)}drag=null;until=performance.now()+9000}
 canvas.onpointercancel=()=>drag=null
 new ResizeObserver(()=>draw(performance.now())).observe(canvas);frame(50)
 return {set(p){points=p;draw(performance.now())},focus(p){lon=p.lon;lat=p.lat;until=performance.now()+12000;draw(performance.now())},toggle(){auto=!auto;if(auto&&reduce)requestAnimationFrame(frame);return auto},auto}
}

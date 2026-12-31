const seal=document.getElementById('seal')
let played=false
async function sync(){
 if(seal.hidden||played||matchMedia('(prefers-reduced-motion:reduce)').matches)return
 played=true
 const {default:lottie}=await import('lottie-web/build/player/lottie_light')
 if(seal.hidden)return
 const box=document.createElement('div')
 box.style.cssText='position:absolute;inset:-16px;pointer-events:none'
 seal.style.position='relative'
 seal.append(box)
 const anim=lottie.loadAnimation({container:box,renderer:'svg',loop:false,autoplay:true,animationData:{
 v:'5.8.0',fr:30,ip:0,op:26,w:120,h:120,assets:[],layers:[{ty:4,ind:1,ip:0,op:26,st:0,ks:{o:{a:0,k:100},r:{a:0,k:0},p:{a:0,k:[60,60,0]},a:{a:0,k:[0,0,0]},s:{a:0,k:[100,100,100]}},
 shapes:[{ty:'el',p:{a:0,k:[0,0]},s:{a:0,k:[100,100]}},{ty:'st',c:{a:0,k:[.22,.82,.63,1]},o:{a:0,k:100},w:{a:0,k:3},lc:2,lj:2},{ty:'tm',s:{a:0,k:0},e:{a:1,k:[{t:0,s:[0],e:[100],i:{x:[.3],y:[1]},o:{x:[.2],y:[0]}},{t:24,s:[100]}]},o:{a:0,k:-90},m:1}]}]}})
 anim.addEventListener('complete',()=>{anim.destroy();box.remove()})
}
new MutationObserver(()=>sync().catch(()=>{})).observe(seal,{attributes:true,attributeFilter:['hidden']})
sync().catch(()=>{})

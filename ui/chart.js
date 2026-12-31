import {init,use} from 'echarts/core'
import {BarChart} from 'echarts/charts'
import {GridComponent,TooltipComponent} from 'echarts/components'
import {CanvasRenderer} from 'echarts/renderers'
use([BarChart,GridComponent,TooltipComponent,CanvasRenderer])
let clean=()=>{}
export function draw(node,data){
 clean()
 if(!node?.isConnected||!data)return
 const box=document.createElement('div')
 box.className='sf-chart'
 box.setAttribute('role','img');box.setAttribute('aria-label','Vendas por dia e comparação com o período anterior. Consulte os valores diários abaixo.')
 node.before(box)
 const chart=init(box,null,{devicePixelRatio:Math.min(2,devicePixelRatio)})
 const fmt=n=>(n/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})
 const dark=document.documentElement.classList.contains('night')
 chart.setOption({animationDuration:document.body.classList.contains('sf-still')||matchMedia('(prefers-reduced-motion:reduce)').matches?0:360,grid:{top:12,left:12,right:12,bottom:28},
 tooltip:{trigger:'axis',confine:true,renderMode:'richText',backgroundColor:dark?'#242529':'#fff',borderWidth:0,textStyle:{color:dark?'#fff':'#34281e',fontSize:12},valueFormatter:fmt},
 xAxis:{type:'category',boundaryGap:true,data:data.labels,axisTick:{show:false},axisLine:{show:false},axisLabel:{color:dark?'#a0a1a8':'#606875',hideOverlap:true,interval:Math.ceil(data.labels.length/5)-1}},
 yAxis:{type:'value',axisLabel:{show:false},splitNumber:3,splitLine:{lineStyle:{color:dark?'#2a2b2e':'#e8e4e1'}}},
 series:[{name:'Período anterior',type:'bar',barGap:'-100%',barMaxWidth:45,data:data.previous,itemStyle:{color:dark?'#232427':'#ebe7e4',borderRadius:[6,6,2,2]},z:1},{name:'Vendas aprovadas',type:'bar',barMaxWidth:45,data:data.current.map((value,index)=>({value,itemStyle:{color:index===data.current.length-1?'#faa76a':dark?'#3b3d42':'#d5cac1',borderRadius:[6,6,2,2]}})),z:2}]})

 node.setAttribute("hidden","");node.nextElementSibling.hidden=true
 const observer=new ResizeObserver(()=>{if(box.clientWidth)chart.resize()});observer.observe(box)
 clean=()=>{observer.disconnect();chart.dispose();box.remove();node.removeAttribute("hidden");if(node.nextElementSibling)node.nextElementSibling.hidden=false;clean=()=>{}}
}

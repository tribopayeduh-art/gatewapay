import React,{useState} from 'react'
import {createRoot} from 'react-dom/client'
import * as D from '@radix-ui/react-dialog'
import {Toaster,toast} from 'sonner'
const portal=document.createElement('div')
document.body.append(portal)
const render=createRoot(portal)
const labels={pulse:'Vendas no checkout e mapa',trends:'Gráfico e taxa de aprovação',recent:'Vendas recentes',compact:'Espaçamento compacto',privacy:'Ocultar valores na visão geral',motion:'Animações',activity:'Atividade recente'}
function Options({settings,commit,admin,onClose}){
 const [draft,set]=useState(settings)
 return <D.Root open onOpenChange={open=>{if(!open)onClose()}}><D.Portal>
 <D.Overlay className="sf-shade"/><D.Content className="sf-editor" onCloseAutoFocus={e=>e.preventDefault()}>
 <D.Title>Personalizar painel</D.Title><D.Description>Escolha o que aparece neste navegador.</D.Description>
 {Object.keys(labels).filter(k=>!admin||['pulse','compact','motion'].includes(k)).map(k=><label key={k}>{labels[k]}<input role="switch" type="checkbox" checked={draft[k]} onChange={e=>set({...draft,[k]:e.target.checked})}/></label>)}
 <footer><D.Close>Cancelar</D.Close><button className="primary" onClick={()=>{commit(draft);onClose()}}>Salvar painel</button></footer>
 </D.Content></D.Portal></D.Root>
}
const update=child=>render.render(<><Toaster position="top-center" theme={document.documentElement.classList.contains('night')?'dark':'light'} duration={2800}/>{child}</>)
update(null)
export function edit(props){
 const target=document.activeElement
 update(<Options {...props} onClose={()=>{update(null);requestAnimationFrame(()=>target?.focus())}}/>)
}
export const message=text=>toast(text)

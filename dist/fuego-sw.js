self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()))
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()))
self.addEventListener('notificationclick',event=>{
 event.notification.close()
 event.waitUntil((async()=>{
  const url=new URL('/painel?view=notificacoes',self.location.origin)
  const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true})
  const app=windows.find(client=>new URL(client.url).origin===url.origin&&new URL(client.url).pathname==='/painel')
  if(app){
   await app.focus()
   app.postMessage({type:'fuego-notification-open'})
  }else await self.clients.openWindow(url.href)
 })())
})

self.addEventListener('push',event=>{
 let data
 try{data=event.data?.json()}catch{return}
 if(!data||typeof data.title!=='string'||typeof data.body!=='string')return
 event.waitUntil(self.registration.showNotification(data.title.replaceAll('Safirion Pag','Fuego Pay'),{
  body:data.body.replaceAll('Safirion Pag','Fuego Pay'),tag:data.tag,icon:'/fuego-icon-192.png',badge:'/fuego-logo.png'
 }))
})

const form = document.querySelector('#validate-token')
const input = document.querySelector('#pix-token')
const result = document.querySelector('#token-result')
const button = form.querySelector('button')

form.addEventListener('submit', async event => {
  event.preventDefault()
  const token = input.value.trim()
  if (!/^sf_pix_[a-f0-9]{64}\.[a-f0-9]{64}$/.test(token)) {
    result.textContent = 'Cole o token de cobranças Pix gerado na sua conta Fuego Pay.'
    return
  }
  input.value = ''
  button.disabled = true
  result.textContent = 'Validando credencial…'
  try {
    const response = await fetch('/api/v1/pix/token/validate', {
      headers: {Authorization: 'Bearer ' + token},
      credentials: 'omit',
      redirect: 'error'
    })
    if (response.status === 401) {
      result.textContent = 'Token inválido ou revogado, ou conta suspensa.'
      return
    }
    const data = await response.json()
    if (!response.ok || !data.valid) throw new Error()
    result.textContent = 'Token válido. Conta vinculada: ' + data.account_id
  } catch {
    result.textContent = 'Não foi possível validar agora. Tente novamente.'
  } finally {
    button.disabled = false
  }
})

const radarForm=document.querySelector('#radar-site'),noticeRadar=document.querySelector('#radar-result'),tagRadar=document.querySelector('#radar-tag'),outputRadar=document.querySelector('#radar-output')
radarForm.oninput=()=>{outputRadar.hidden=true;noticeRadar.textContent=''}
radarForm.onsubmit=async e=>{
 e.preventDefault()
 const site=document.querySelector('#radar-url').value.trim()
 outputRadar.hidden=true
 radarForm.querySelector('button').disabled=true
 noticeRadar.textContent='Gerando script…'
 try{
  const r=await fetch('/api/radar/site',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({site})})
  const data=await r.json()
  if(site!==document.querySelector('#radar-url').value.trim())return
  if(!r.ok){noticeRadar.textContent=r.status===401?'Entre como lojista nesta aba e volte à documentação.':r.status===400?'Informe um endereço HTTPS válido.':'Não foi possível gerar o script. Tente novamente.';return}
  tagRadar.textContent='<script defer src="https://fuegopay.space/fuego-radar.js" data-site="'+data.code+'"></script>'
  noticeRadar.textContent='Script para '+data.origin
  outputRadar.hidden=false
 }catch{noticeRadar.textContent='Confira a conexão e tente novamente.'}
 finally{radarForm.querySelector('button').disabled=false}
}
document.querySelector('#radar-copy').onclick=async()=>{
 try{await navigator.clipboard.writeText(tagRadar.textContent);noticeRadar.textContent='Script copiado.'}
 catch{noticeRadar.textContent='Selecione o código acima e copie manualmente.'}
}

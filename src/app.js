import {categories,household,empty,validState,money,normalize,today,dateOK,monthLabel,periodOf,parseAmount,mergeEntries,totals,paymentLabels,repeatLabels,maxRepeats,isPlanned,isCardSummary,scheduleEntries} from './model.js'
import {isCardDetail,mergeImportedEntries,compareStatement,overlapsReconciliation} from './reconcile.js'
import {inspectWorkbook,importEntries} from './legacy.js'
import {decorateWorkbook} from './workbook.js'
import {isProtectedBackup,maxBackupBytes,openBackup,protectBackup} from './backup.js'
import {
  isAuthorizedUser,
  formatAuthError,
  signInWithGoogle,
  signOutGoogle,
  onAuthChange,
  getIdToken,
  ensureHousehold,
  loadCloudState,
  subscribeCloudState,
  syncCloudState,
  createEmptyRemoteIndex,
  loadBankConnections,
  subscribeBankConnections,
  saveBankConnection,
  deleteBankConnection
} from './firebase.js'
import {
  loadAccountRules,
  saveAccountRules,
  buildAccountInventory,
  applyAccountRulesToIncoming,
  reassignEntryPerson,
  summarizeByPerson,
  summarizeByMonth
} from './account-rules.js'
import { guidePageMarkup } from './guide.js'

const $=selector=>document.querySelector(selector)
const content=$('#content'), header=$('#page-header'), dialog=$('#dialog')
const statusNote=$('#notice')
const escape=value=>String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]))
const icon=name=>'<svg class="ico" aria-hidden="true"><use href="#i-'+name+'"></use></svg>'
const format=cents=>money.format(cents/100)
const option=(value,label=value,chosen='')=>'<option value="'+escape(value)+'"'+(value===chosen?' selected':'')+'>'+escape(label)+'</option>'
const action=(name,label,ico='',level='')=>'<button type="button" class="btn '+level+'" data-action="'+name+'">'+(ico?icon(ico):'')+escape(label)+'</button>'
const smallIcon=(name,label,ico,id)=>'<button type="button" title="'+escape(label)+'" aria-label="'+escape(label)+'" class="icon-btn" data-action="'+name+'" data-id="'+escape(id)+'">'+icon(ico)+'</button>'
const hint=text=>'<p class="hint">'+escape(text)+'</p>'
const blank=text=>'<div class="blank">'+escape(text)+'</div>'
const sitePath=new URL('.',location.href).pathname
const pagesMode=document.documentElement.dataset.host==='pages'
const localKey='casa-em-dia-v1'+(pagesMode?':'+sitePath:'')
const accountRulesKey=localKey+':account-rules'
const monthNow=()=>today().slice(0,7)
const signedAmount=e=>(e.type==='despesa'?'− ':e.type==='transferencia'?'':'+ ')+format(e.cents)
const typeLabel={receita:'Receita',despesa:'Despesa',transferencia:'Transferência',estorno:'Estorno'}
const presets={
  salario:{label:'Salário',type:'receita',category:'Salário'},
  cartao:{label:'Compra no cartão',type:'despesa',category:'Cartão',payment:'cartao'},
  fixa:{label:'Conta fixa mensal',type:'despesa',category:'Contas da casa',repeat:'mensal',status:'previsto'},
  gasto:{label:'Gasto do dia',type:'despesa',category:'Outros'},
  reserva:{label:'Reserva',type:'transferencia',category:'Reservas'}
}
const statusLabel={realizado:'Realizado',previsto:'Previsto'}
const srcLabel={manual:'Manual',excel:'Excel',banco:'Banco',demo:'Exemplo'}
const findEntry=id=>visibleData().entries.find(e=>e.id===id)
const distinct=values=>[...new Set(values)].sort((a,b)=>a.localeCompare(b,'pt-BR'))
const hasData=d=>d.entries.length||d.budgets.length||d.people.length||(d.removed??[]).length
const shiftMonth=(month,offset)=> {
  const d=new Date(month+'-01T12:00:00Z')
  d.setUTCMonth(d.getUTCMonth()+offset)
  return d.toISOString().slice(0,7)
}
const strDate=(entry)=>entry.date && (entry.source!=='excel'||!entry.legacyMonth)
  ? entry.date.split('-').reverse().join('/')
  : entry.legacyMonth ? monthLabel(periodOf(entry)) : 'Sem data'
let saved={}
try{saved=JSON.parse(localStorage.getItem(localKey)||'{}')??{}}catch{}
let data=validState(saved.data)?saved.data:empty()
let demo=typeof saved.demo==='boolean'?saved.demo:!hasData(data)
let sync=!!saved.sync, dirty=!!saved.dirty, revision=saved.revision??null
let features={sync:false,firebase:!pagesMode,ownerEmail:'mateus.cesararaujo@gmail.com',ownerEmailConfigured:false,bankAvailable:false,bank:false,bankConnect:false,bankCount:0,bankItemIds:[]}, statusReady=false, syncPending=false, syncPulling=false, conflict=false, storageWarned=false
let cloudUser=null, remoteIndex=createEmptyRemoteIndex(), unsubscribeCloud=null, unsubscribeBankConnections=null, bankConnections=[], pendingCloudState=null, connectPromise=null, authError=''
let page='dashboard', period=monthNow(), person='all', accountFilter='', statusFilter='', query='', pageNumber=1, budgetMonth=monthNow(), groupByMonth=true
let accountRules=loadAccountRules(accountRulesKey)
let installPrompt, imported, noticeTimer, syncTimer, protectedSnapshot
let bankWidgetOpening=false
const authorizedOwnerEmail=()=>String(features.ownerEmail||'mateus.cesararaujo@gmail.com').trim().toLowerCase()
const bankConnectionCount=()=>{
  const ids=new Set([...(features.bankItemIds??[]),...bankConnections.map(c=>c.id)])
  return Math.max(ids.size,features.bankCount??0)
}

function sample(){
  const e=(id,offset,day,description,cents,category,type='despesa',person='Casa',account='',payment='')=>({
    id:'sample-'+id,
    date:shiftMonth(monthNow(),offset)+'-'+String(day).padStart(2,'0'),
    description,cents,category,type,person,account,
    ...(payment?{payment}:{}),
    source:'demo'
  })
  const entries=[]
  for(let i=5;i>=1;i--) entries.push(e(i+'r',-i,5,'Salário',540000+i*9000,'Salário','receita','Pessoa 1'),e(i+'d',-i,8,'Despesas da casa',318000+(i%3)*34500,'Contas da casa','despesa','Casa','Cartão Principal','cartao'))
  entries.push(
    e('r1',0,1,'Salário',550000,'Salário','receita','Pessoa 1'),
    e('r2',0,1,'Trabalho extra',95000,'Outros','receita','Pessoa 2'),
    e('m',0,1,'Aluguel',158000,'Moradia','despesa','Casa'),
    e('a',0,2,'Supermercado',63580,'Alimentação','despesa','Pessoa 1','Cartão Mercado','cartao'),
    e('c',0,2,'Energia e internet',39890,'Contas da casa','despesa','Casa'),
    e('t',0,2,'Combustível',26500,'Transporte','despesa','Pessoa 1','Cartão Principal','cartao'),
    e('l',0,2,'Cinema e jantar',18700,'Lazer','despesa','Pessoa 2','Cartão Principal','cartao')
  )
  return {entries,people:['Pessoa 1','Pessoa 2'],budgets:[{month:monthNow(),category:'Alimentação',cents:95000},{month:monthNow(),category:'Moradia',cents:160000}],removed:[]}
}
const example=sample()
const visibleData=()=>demo?example:data
function toast(message,error=false){
  clearTimeout(noticeTimer)
  statusNote.textContent=message
  statusNote.classList.toggle('error',error)
  statusNote.hidden=false
  noticeTimer=setTimeout(()=>statusNote.hidden=true,6500)
}
function persist(){
  try{
    localStorage.setItem(localKey,JSON.stringify({data,demo,sync,dirty,revision}))
    storageWarned=false
  }
  catch{
    if(!storageWarned){storageWarned=true;toast('O navegador não conseguiu salvar nesta sessão. Faça um backup para guardar os dados.',true)}
  }
}
function commit(next,reportError=message=>toast(message,true)){
  if(!validState(next)){reportError('O conjunto de dados ultrapassa o limite do aplicativo ou contém um campo inválido.');return false}
  data=next
  demo=false
  if(cloudUser&&!conflict){sync=true;dirty=true;queueSync()}
  else if(sync&&features.sync){dirty=true;queueSync()}
  persist()
  return true
}
function clearDemo(){
  demo=false
  person='all'
  persist()
  render()
  toast('Agora você está usando seus próprios dados.')
}
async function api(path,options={}){
  const headers=new Headers(options.headers||{})
  if(!headers.has('Authorization')){
    const token=await getIdToken().catch(()=>null)
    if(token) headers.set('Authorization','Bearer '+token)
  }
  const response=await fetch(path,{credentials:'same-origin',cache:'no-store',...options,headers})
  const answer=await response.json().catch(()=>({}))
  if(!response.ok){
    const error=new Error(answer.error||'Serviço temporariamente indisponível.')
    error.status=response.status
    throw error
  }
  return answer
}
async function refreshStatus(){
  if(pagesMode) return
  try{
    features={...features,...(await api('/api/status'))}
    statusReady=true
  }catch{}
}
const putJson=(method,body)=>({method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
function updateSyncLabel(){
  if(cloudUser){
    $('#sync-label').textContent=conflict?'Revisar sincronização':dirty?'Sincronizando…':'Sincronização ativa'
    return
  }
  $('#sync-label').textContent=sync&&features.sync?(conflict?'Revisar sincronização':dirty?'Sincronização pendente':'Sincronização ativa'):'Dispositivos e backup'
}
function queueSync(){
  clearTimeout(syncTimer)
  syncTimer=setTimeout(pushSync,420)
  updateSyncLabel()
}
function startCloudListener(user){
  if(unsubscribeCloud){unsubscribeCloud();unsubscribeCloud=null}
  unsubscribeCloud=subscribeCloudState(
    user.uid,
    ({state,index})=>{
      remoteIndex=index
      if(syncPending||syncPulling||conflict||dirty) return
      if(!hasData(state)&&demo) return
      if(JSON.stringify(state)!==JSON.stringify(data)){
        data=state
        demo=false
        persist()
        render()
      }
    },
    ()=>{
      toast('Permissão negada ou erro ao sincronizar com o Firestore. Verifique o login autorizado.',true)
    }
  )
}
async function connectFirebaseUser(user){
  if(connectPromise) return connectPromise
  connectPromise=(async()=>{
    authError=''
    if(!isAuthorizedUser(user,authorizedOwnerEmail())){
      await signOutGoogle().catch(()=>{})
      cloudUser=null
      if(unsubscribeCloud){unsubscribeCloud();unsubscribeCloud=null}
      authError='Acesso restrito ao e-mail autorizado ('+authorizedOwnerEmail()+'). Conta usada: '+(user?.email||'desconhecida')+'.'
      toast(authError,true)
      render()
      return false
    }
    cloudUser=user
    syncPulling=true
    try{
      await ensureHousehold(user)
      await refreshStatus()
      bankConnections=await loadBankConnections(user.uid).catch(()=>[])
      if(unsubscribeBankConnections){unsubscribeBankConnections();unsubscribeBankConnections=null}
      unsubscribeBankConnections=subscribeBankConnections(user.uid,list=>{
        bankConnections=list
        render()
      })
      const remote=await loadCloudState(user.uid)
      remoteIndex=remote.index
      const remoteHasData=hasData(remote.state)
      const localHasData=!demo&&hasData(data)
      if(remoteHasData&&localHasData&&JSON.stringify(remote.state)!==JSON.stringify(data)&&!dirty){
        pendingCloudState=remote.state
        conflict=true
        sync=true
        persist()
        render()
        return true
      }
      conflict=false
      pendingCloudState=null
      sync=true
      if(remoteHasData&&!dirty){
        data=remote.state
        demo=false
      }else if(localHasData){
        dirty=true
      }
      persist()
      render()
      startCloudListener(user)
      if(dirty) await pushSync()
      return true
    }catch(error){
      let detail=error?.message||''
      try{const parsed=JSON.parse(detail);detail=parsed.error+(parsed.path?' ('+parsed.path+')':'')}catch{}
      authError='Não foi possível acessar o Firestore: '+(detail||'verifique sua conexão e permissões.')
      toast(authError,true)
      return false
    }finally{
      syncPulling=false
      connectPromise=null
      updateSyncLabel()
    }
  })()
  return connectPromise
}
async function pullSync(allowLocal=true){
  if(cloudUser){
    await connectFirebaseUser(cloudUser)
    return
  }
  if(syncPulling || syncPending) return
  syncPulling=true
  try {
    const result=await api('/api/state')
    if(!validState(result.state)) throw new Error('A cópia sincronizada está inválida.')
    if(result.revision && ((!sync && hasData(data)) || (dirty && revision!==result.revision))) {
      conflict=true
      sync=true
      persist()
      updateSyncLabel()
      return
    }
    conflict=false
    sync=true
    revision=result.revision
    if(revision&&!dirty){data=result.state;demo=false}
    if(!revision&&allowLocal&&hasData(data)) dirty=true
    persist()
    render()
    if(dirty) queueSync()
  } finally {syncPulling=false}
}
async function pushSync(){
  if(cloudUser){
    if(!dirty || conflict || syncPending || syncPulling || !navigator.onLine) return
    syncPending=true
    const sent=data
    try{
      await syncCloudState(cloudUser.uid,sent,remoteIndex)
      dirty=data!==sent
      persist()
      if(dirty) queueSync()
    }catch(error){
      toast('A cópia deste aparelho está salva. A sincronização no Firestore segue pendente.',true)
    }finally{
      syncPending=false
      updateSyncLabel()
    }
    return
  }
  if(!dirty || !sync || !features.sync || conflict || syncPending || syncPulling || !navigator.onLine) return
  syncPending=true
  const sent=data
  try{
    const result=await api('/api/state',putJson('PUT',{state:sent,revision}))
    revision=result.revision
    dirty=data!==sent
    persist()
    if(dirty) queueSync()
  }catch(error){
    if(error.status===409){
      conflict=true
      toast('Outro aparelho tem uma versão mais recente. Abra Dispositivos e backup.',true)
    }else toast('A cópia deste aparelho está salva. A sincronização segue pendente.',true)
  }finally{syncPending=false;updateSyncLabel()}
}
async function init(){
  render()
  if(pagesMode)return
  await refreshStatus()
  if(features.firebase){
    onAuthChange(async user=>{
      if(!user){
        cloudUser=null
        conflict=false
        pendingCloudState=null
        bankConnections=[]
        features={...features,bank:false,bankCount:0,bankItemIds:[],bankConnect:false}
        if(unsubscribeCloud){unsubscribeCloud();unsubscribeCloud=null}
        if(unsubscribeBankConnections){unsubscribeBankConnections();unsubscribeBankConnections=null}
        updateSyncLabel()
        render()
        if(dialog.open&&$('#firebase-sync-panel')) settings()
        return
      }
      await connectFirebaseUser(user)
      if(dialog.open&&$('#firebase-sync-panel')) settings()
    })
  } else if(sync&&features.sync){
    try{await pullSync()}catch{}
  }
  render()
}
function sectionTitle(title,description,extra=''){
  return '<div class="panel-head"><div><h2>'+escape(title)+'</h2>'+(description?hint(description):'')+'</div>'+extra+'</div>'
}
function filters(extra='',showStatus=false){
  const current=visibleData()
  const periods=distinct([monthNow(),...current.entries.map(periodOf),...current.budgets.map(b=>b.month)]).reverse()
  if(!periods.includes(period)&&period!=='all') periods.push(period)
  const people=distinct([household,...current.people,...current.entries.map(e=>e.person)])
  if(!people.includes(person)) person='all'
  const accounts=distinct(current.entries.map(e=>e.account).filter(Boolean))
  if(!accounts.includes(accountFilter)) accountFilter=''
  return '<div class="filter-line"><div class="filters"><label for="period">Período</label><select id="period">'+option('all','Todos os períodos',period)+periods.map(p=>option(p,monthLabel(p),period)).join('')+
    '</select><label for="person">Pessoa</label><select id="person">'+option('all','Toda a família',person)+people.map(p=>option(p,p,person)).join('')+'</select>'+
    (accounts.length?'<label for="account-filter">Cartão / Conta</label><select id="account-filter">'+option('','Todos os cartões e contas',accountFilter)+accounts.map(v=>option(v,v,accountFilter)).join('')+'</select>':'')+
    (showStatus?'<label for="status-filter">Status</label><select id="status-filter">'+option('','Todos',statusFilter)+Object.entries(statusLabel).map(([key,label])=>option(key,label,statusFilter)).join('')+'</select>':'')+
    '</div>'+extra+'</div>'
}
function scoped(lookUp=false){
  const entries=visibleData().entries.filter(e=>(period==='all'||periodOf(e)===period)&&(person==='all'||e.person===person)&&(!accountFilter||e.account===accountFilter)&&(!lookUp||!statusFilter||(e.status??'realizado')===statusFilter))
  return lookUp&&query?entries.filter(e=>normalize([e.description,e.person,e.account,e.category,paymentLabels[e.payment]].join(' ')).includes(normalize(query))):entries
}
function budgetOptions(placeholder='Escolha uma categoria'){
  return option('',placeholder)+distinct([...categories,...data.entries.map(e=>e.category),...data.budgets.map(b=>b.category)]).map(v=>option(v)).join('')
}
function card(title,value,ico,variant,caption){
  return '<article class="card"><div class="card-heading"><span class="card-ico '+variant+'">'+icon(ico)+'</span>'+escape(title)+'</div><strong class="card-value'+(value<0?' negative':'')+'">'+format(value)+'</strong><p class="aux">'+escape(caption)+'</p></article>'
}
function chart(allEntries){
  if(period==='sem-data') return blank('Lançamentos sem data ficam fora da evolução mensal.')
  let periods
  const available=allEntries.map(periodOf)
  const lastDated=available.filter(p=>/^\d{4}-\d{2}$/.test(p)).sort().at(-1)
  const lastLegacy=available.filter(p=>p.startsWith('hist-')).sort().at(-1)
  const historical=period.startsWith('hist-')?period:period==='all'&&!lastDated?lastLegacy:null
  if(historical){
    const end=Math.max(6,Number(historical.slice(5)))
    periods=Array.from({length:6},(_,i)=>'hist-'+String(end-5+i).padStart(2,'0'))
  } else {
    const end=period==='all'?lastDated||monthNow():period
    periods=Array.from({length:6},(_,i)=>shiftMonth(end,i-5))
  }
  const points=periods.map(p=>[p,totals(allEntries.filter(e=>periodOf(e)===p))])
  const maximum=Math.max(0,...points.flatMap(([,p])=>[p.income,p.spending]))
  if(maximum===0) return blank('Adicione lançamentos com mês para acompanhar a evolução.')
  const axis=182, scale=120/maximum
  const bars=points.map(([p,{income,spending}],i)=>{
    const x=63+i*65
    const bar=(v,left,fill,name)=>v>0?'<rect x="'+left+'" y="'+(axis-v*scale)+'" height="'+(v*scale)+'" width="14" rx="3" fill="'+fill+'"><title>'+escape(name+' · '+monthLabel(p)+' · '+format(v))+'</title></rect>':''
    return bar(income,x,'#27674c','Receitas')+bar(spending,x+18,'#91c6aa','Despesas')+'<text x="'+(x+16)+'" y="204" text-anchor="middle">'+escape(monthLabel(p).slice(0,3).toUpperCase())+'</text>'
  }).join('')
  return '<svg class="chart" viewBox="0 37 462 176" role="img" aria-label="Receitas e despesas nos últimos seis meses do período selecionado">'+
    [0,1,2,3].map(i=>'<line class="gridline" x1="55" x2="452" y1="'+(axis-i*40)+'" y2="'+(axis-i*40)+'"/><text x="2" y="'+(axis-i*40+4)+'">'+escape(new Intl.NumberFormat('pt-BR',{notation:'compact',maximumFractionDigits:1}).format(maximum*i/300))+'</text>').join('')+bars+'</svg>'
}
function categoryBreakdown(current){
  const list=[...current.categories].filter(([,value])=>value>0).sort((a,b)=>b[1]-a[1]).slice(0,5)
  if(!list.length) return blank('Nenhuma despesa neste período.')
  const denominator=Math.max(1,...list.map(r=>r[1]))
  return '<div class="cat-list">'+list.map(([category,value])=>'<div><div class="cat-name"><span>'+escape(category)+'</span><strong>'+format(value)+'</strong></div><progress max="'+denominator+'" value="'+value+'" aria-label="'+escape(category)+'"></progress></div>').join('')+'</div>'
}
function entriesTable(entries,edit=false){
  if(!entries.length) return blank('Nenhum lançamento encontrado para estes filtros.')
  return '<div class="table-wrap"><table><thead><tr><th>Lançamento</th><th>Data</th><th class="desktop-cell">Pessoa</th><th class="desktop-cell">Categoria</th><th class="amount">Valor</th>'+
    (edit?'<th aria-label="Editar"></th>':'')+'</tr></thead><tbody>'+entries.map(e=>'<tr><td><strong>'+escape(e.description)+'</strong><small>'+escape([typeLabel[e.type],e.id.startsWith('extrato:')?'Extrato':srcLabel[e.source],e.account,paymentLabels[e.payment],e.schedule?repeatLabels[e.schedule.kind]+' '+e.schedule.index+'/'+e.schedule.count:''].filter(Boolean).join(' · '))+'</small>'+
    (e.reconciliation?'<span class="tag">Resumo conciliado · fora dos totais</span>':e.matchedIds?.length?'<span class="tag">Compra pareada</span>':'')+
    (isPlanned(e)?'<span class="tag planned-tag">Previsto</span>':'')+'</td><td>'+escape(strDate(e))+'</td><td class="desktop-cell">'+escape(e.person)+'</td><td class="desktop-cell">'+escape(e.category)+'</td><td class="amount '+(e.type==='despesa'?'negative':e.type==='transferencia'?'':'positive')+'">'+signedAmount(e)+'</td>'+
    (edit?'<td><div class="row-actions">'+smallIcon('edit-entry','Editar lançamento','edit',e.id)+'</div></td>':'')+'</tr>').join('')+'</tbody></table></div>'
}
const byLatest=(a,b)=>periodOf(b).localeCompare(periodOf(a))||b.date.localeCompare(a.date)
function monthStrip(allEntries){
  const periods=distinct([monthNow(),...allEntries.map(periodOf),...visibleData().budgets.map(b=>b.month)]).filter(p=>p!=='sem-data').reverse()
  const quick=periods.slice(0,6)
  if(period!=='all'&&!quick.includes(period)) quick.unshift(period)
  return '<div class="month-strip" aria-label="Atalho de meses">'+
    '<button type="button" class="btn small" data-action="shift-month" data-id="-1" title="Mês anterior">‹</button>'+
    '<button type="button" class="btn small'+(period==='all'?' primary':'')+'" data-action="pick-period" data-id="all">Todos os meses</button>'+
    quick.map(p=>'<button type="button" class="btn small'+(period===p?' primary':'')+'" data-action="pick-period" data-id="'+escape(p)+'">'+escape(monthLabel(p))+'</button>').join('')+
    '<button type="button" class="btn small" data-action="shift-month" data-id="1" title="Próximo mês">›</button></div>'
}
function familySummaryPanel(entries){
  const list=summarizeByPerson(entries)
  if(!list.length) return ''
  return '<article class="panel">'+sectionTitle('Gastos por familiar','Divisão no período selecionado ('+monthLabel(period)+')',action('map-accounts','Ajustar contas','users','small'))+
    '<div class="family-grid">'+list.map(row=>'<div class="family-card"><div class="family-card-head"><strong>'+escape(row.person)+'</strong>'+
      '<button type="button" class="btn small" data-action="filter-person" data-id="'+escape(row.person)+'">Ver ('+row.count+')</button></div>'+
      '<div class="family-metrics"><div><span>Despesas</span><strong class="negative">'+format(row.spending)+'</strong></div>'+
      (row.income?'<div><span>Receitas</span><strong class="positive">'+format(row.income)+'</strong></div>':'')+
      '</div>'+
      (row.accounts.length?'<div class="family-accounts">'+row.accounts.slice(0,4).map(([acc,val])=>'<span>'+escape(acc)+': <strong>'+format(val)+'</strong></span>').join('')+'</div>':'')+
      '</div>').join('')+'</div></article>'
}
function monthlyMatrixPanel(allEntries){
  const {people,rows}=summarizeByMonth(allEntries)
  if(!rows.length) return ''
  const shownPeople=people.slice(0,6)
  return '<article class="panel">'+sectionTitle('Resumo separado por mês','Total de despesas por mês e por familiar — clique em um mês para detalhar.',action('map-accounts','Contas por familiar','users','small'))+
    '<div class="table-wrap"><table><thead><tr><th>Mês</th><th class="amount">Despesas</th><th class="amount desktop-cell">Receitas</th><th class="amount desktop-cell">Saldo</th>'+
    shownPeople.map(p=>'<th class="amount">'+escape(p)+'</th>').join('')+
    '</tr></thead><tbody>'+rows.map(r=>'<tr class="'+(r.period===period?'active-row':'')+'"><td><button type="button" class="link-btn" data-action="pick-period" data-id="'+escape(r.period)+'">'+escape(monthLabel(r.period))+'</button><small>'+r.count+' lançamento'+(r.count===1?'':'s')+'</small></td>'+
      '<td class="amount negative">'+format(r.spending)+'</td>'+
      '<td class="amount positive desktop-cell">'+format(r.income)+'</td>'+
      '<td class="amount desktop-cell '+(r.balance<0?'negative':'positive')+'">'+format(r.balance)+'</td>'+
      shownPeople.map(p=>{const v=r.byPerson.get(p)||0;return '<td class="amount">'+(v?format(v):'—')+'</td>'}).join('')+
      '</tr>').join('')+'</tbody></table></div></article>'
}
function groupedEntriesView(entries,edit=false){
  if(!entries.length) return blank('Nenhum lançamento encontrado para estes filtros.')
  const groups=new Map()
  for(const e of entries){
    const p=periodOf(e)
    if(!groups.has(p)) groups.set(p,[])
    groups.get(p).push(e)
  }
  return '<div class="month-groups">'+[...groups.entries()].map(([p,list])=>{
    const t=totals(list)
    const byPerson=summarizeByPerson(list).filter(x=>x.spending>0)
    return '<section class="month-group"><div class="month-group-head"><div><h3>'+escape(monthLabel(p))+'</h3><span class="aux">'+list.length+' lançamento'+(list.length===1?'':'s')+'</span></div>'+
      '<div class="month-group-totals"><span class="positive">Receitas '+format(t.income)+'</span><span class="negative">Despesas '+format(t.spending)+'</span><strong>Saldo '+format(t.balance)+'</strong></div></div>'+
      (byPerson.length?'<div class="month-people-tags">'+byPerson.map(x=>'<span class="tag">'+escape(x.person)+': '+format(x.spending)+'</span>').join('')+'</div>':'')+
      entriesTable(list,edit)+'</section>'
  }).join('')+'</div>'
}
function overview(){
  const allUnfiltered=visibleData().entries.filter(e=>!accountFilter||e.account===accountFilter)
  const strip=monthStrip(allUnfiltered)
  const filtersMarkup=filters()
  const entries=scoped(), view=totals(entries)
  const all=allUnfiltered.filter(e=>person==='all'||e.person===person)
  const plan=[
    ['Receitas previstas',view.plannedIncome],['Despesas previstas',view.plannedSpending],
    ['Reservas realizadas',view.reserved],['Reservas previstas',view.plannedReserved]
  ].filter(([,value])=>value)
  const planning=plan.length?'<article class="panel"><h2>Planejamento</h2><dl class="plan-totals">'+plan.map(([label,value])=>'<div><dt>'+label+'</dt><dd>'+format(value)+'</dd></div>').join('')+'</dl></article>':''
  return strip+filtersMarkup+'<div class="cards">'+card('Receitas',view.income,'income','','Entradas do período')+
    card('Despesas',view.spending,'spend','expense','Gastos líquidos de estornos')+
    card('Saldo',view.balance,'wallet','balance','Receitas menos despesas realizadas')+'</div>'+planning+
    familySummaryPanel(entries)+
    monthlyMatrixPanel(allUnfiltered)+
    '<div class="dashboard-grid"><article class="panel">'+sectionTitle('Evolução mensal','Receitas e despesas em R$', '<div class="legend"><span><i></i>Receitas</span><span><i class="vs"></i>Despesas</span></div>')+chart(all)+
    '</article><article class="panel">'+sectionTitle('Despesas por categoria','Maiores gastos do período')+categoryBreakdown(view)+'</article></div><article class="panel">'+
    sectionTitle('Lançamentos recentes','',action('see-entries','Ver lançamentos','','small'))+entriesTable([...entries].sort(byLatest).slice(0,5))+'</article>'
}
function entriesPage(){
  const strip=monthStrip(visibleData().entries)
  const search='<div class="filters"><input id="search" type="search" placeholder="Buscar lançamentos" aria-label="Buscar lançamentos" value="'+escape(query)+'"></div>'
  const filtersMarkup=filters(search,true)
  const entries=scoped(true).sort(byLatest)
  const perPage=groupByMonth?60:30
  const count=Math.max(1,Math.ceil(entries.length/perPage))
  pageNumber=Math.min(pageNumber,count)
  const slice=entries.slice((pageNumber-1)*perPage,pageNumber*perPage)
  const tools='<div class="actions">'+
    action('toggle-month-group',groupByMonth?'Separado por mês: Sim':'Separado por mês: Não','calendar',groupByMonth?'light small':'small')+
    (!demo&&entries.length?action('bulk-assign-person','Atribuir familiar ('+entries.length+')','users','small'):'')+
    '</div>'
  return strip+filtersMarkup+'<article class="panel">'+sectionTitle('Lançamentos',entries.length+' encontrado'+(entries.length===1?'':'s'),tools)+
    (groupByMonth?groupedEntriesView(slice,true):entriesTable(slice,true))+
    (count>1?'<div class="list-tools">'+action('prev-page','Anterior','','small')+'<span class="aux">Página '+pageNumber+' de '+count+'</span>'+action('next-page','Próxima','','small')+'</div>':'')+'</article>'
}
function budgetsPage(){
  const current=visibleData()
  const records=current.budgets.filter(b=>b.month===budgetMonth).sort((a,b)=>a.category.localeCompare(b.category,'pt-BR'))
  const spend=totals(current.entries.filter(e=>periodOf(e)===budgetMonth)).categories
  return '<div class="filters"><label for="budget-month">Mês do orçamento</label><input id="budget-month" type="month" value="'+escape(budgetMonth)+'"></div><article class="panel">'+
    sectionTitle('Limites por categoria','Orçamento da família em '+monthLabel(budgetMonth))+
    (records.length?'<div class="budget-list">'+records.map(b=>{
      const used=Math.max(0,spend.get(b.category)||0)
      return '<div class="budget-row"><div class="panel-head"><div><h3>'+escape(b.category)+'</h3>'+hint(format(used)+' de '+format(b.cents))+
        '</div>'+smallIcon('edit-budget','Editar orçamento','edit',b.category)+'</div><progress class="'+(used>b.cents?'over':'')+'" max="'+b.cents+'" value="'+Math.min(used,b.cents)+'" aria-label="'+escape('Orçamento de '+b.category)+'"></progress>'+
        '<p class="aux">'+escape(used>b.cents?format(used-b.cents)+' acima do limite':format(b.cents-used)+' disponíveis')+'</p></div>'
    }).join('')+'</div>':blank('Crie um limite para acompanhar os gastos de uma categoria.'))+'</article>'
}
function bankNoticeText(notice) {
  if(!notice) return ''
  const label={'item/created':'conexão criada','item/updated':'conexão atualizada','item/error':'erro de conexão'}[notice.event]
  if(!label) return ''
  const received=new Date(notice.receivedAt)
  if(!Number.isFinite(received.getTime())) return ''
  const date=new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Sao_Paulo'}).format(received)
  return hint('Última notificação da Pluggy · '+label+' · '+notice.person+' · '+date)
}
function importsPage(){
  const end=today()
  const count=bankConnectionCount()
  const hasBank=features.bank||count>0
  const connections=count===1?'1 conexão cadastrada':count+' conexões cadastradas'
  const linkedList=bankConnections.length
    ? '<div class="member-list">'+bankConnections.map(c=>'<div class="member-item"><span>'+escape((c.connectorName?c.connectorName+' · ':'')+c.person)+'</span><button type="button" class="btn small danger" data-action="remove-bank-connection" data-id="'+escape(c.id)+'">Remover</button></div>').join('')+'</div>'
    : ''
  const excelPanel='<article class="panel feature"><div class="panel-head"><span class="card-ico">'+icon('upload')+'</span><h2>Planilha Excel</h2></div>'+
    '<p>Traga os gastos da sua planilha ou baixe uma cópia com o painel profissional.</p><div class="actions">'+action('excel','Selecionar arquivo','upload','primary')+action('map-accounts','Contas por familiar','users')+'</div>'+
    hint('Formatos .xlsx e .csv. A leitura da planilha é feita neste dispositivo.')+
    '<details><summary>Colunas compatíveis</summary><p class="hint">A planilha Controle_De_Gastos é reconhecida automaticamente. Para outras planilhas, use Data, Descrição e Valor. Tipo, Pessoa, Categoria e Conta são opcionais. Sem Tipo, deixe os valores das despesas negativos.</p></details></article>'
  const cardPanel='<article class="panel feature"><div class="panel-head"><span class="card-ico">'+icon('wallet')+'</span><h2>Extrato de cartão</h2></div>'+
    '<p>Importe compras do cartão e compare o extrato com os totais mensais da planilha.</p><div class="actions">'+
    action('card-statement','Importar extrato','upload','primary')+action('reconcile','Conciliar fatura')+'</div></article>'
  if(pagesMode)return '<div class="feature-grid">'+excelPanel+cardPanel+'</div>'
  const pluggyBody=features.bankAvailable&&!cloudUser
    ? hint('As credenciais da Pluggy estão prontas. Entre com sua conta Google autorizada em Dispositivos e backup para vincular contas e importar lançamentos.')+
      '<div class="actions">'+action('settings','Entrar com Google','cloud','primary')+'</div>'
    : (features.bankItemsInvalid?'<p class="form-error" role="alert">O segredo PLUGGY_ITEMS está preenchido em formato inválido. Use [{"id":"UUID","person":"Mateus"}] ou cole o Item ID pelo botão Vincular conta.</p>':'')+
      (features.bankConnect?'<div class="actions">'+action('connect-bank',count?'Vincular outro banco':'Vincular conta','bank',hasBank?'':'primary')+action('map-accounts','Ajustar contas por familiar','users')+'</div>':'')+
      linkedList+
      (hasBank?'<form id="bank-form"><div class="form-grid"><label class="field">De<input type="date" name="from" required value="'+end.slice(0,7)+'-01"></label><label class="field">Até<input type="date" name="to" required value="'+end+'"></label></div><div class="actions"><button type="submit" class="btn primary">'+icon('download')+'Buscar lançamentos</button></div></form>':
        hint(features.bankConnect?'Vincule uma conta pelo Pluggy Connect ou cole o Item ID da sua aplicação na Pluggy.':'Adicione PLUGGY_CLIENT_ID e PLUGGY_CLIENT_SECRET em Settings → Secrets para ativar o Open Finance.'))
  return '<div class="feature-grid">'+excelPanel+cardPanel+
    '<article class="panel feature"><div class="panel-head"><span class="card-ico">'+icon('bank')+'</span><h2>Open Finance</h2>'+(count?'<span class="tag">'+connections+'</span>':'')+'</div>'+
    '<p>Vincule contas para importar seus lançamentos de bancos e cartões.</p>'+
    bankNoticeText(features.bankNotice)+
    pluggyBody+
    '<details><summary>Como vincular contas</summary><p class="hint">Endereço atual deste navegador: '+escape(location.origin)+'. Cadastre esse endereço exato em Domínios permitidos do Connect na Pluggy (se abrir pela prévia embutida do AI Studio, abra o link publicado em uma aba própria).</p><p class="hint"><a href="https://docs.pluggy.ai/pt/docs/guides/meu-pluggy-personal-use" target="_blank" rel="noreferrer">Guia oficial do Meu Pluggy</a></p></details></article></div>'
}
function render(){
  const names={dashboard:['Visão geral','Acompanhe o orçamento e os gastos da sua família.'],entries:['Lançamentos','Consulte e atualize as movimentações separadas por mês.'],budgets:['Orçamentos','Defina limites mensais de gasto.'],imports:['Importações','Adicione o histórico do Excel, extratos de cartão ou Open Finance.'],guide:['Como funciona','Guia completo para usar todas as funções do Casa em Dia.']}
  const buttons=page==='dashboard'?action('map-accounts','Contas por familiar','users')+action('manage-people','Familiares')+action('go-imports','Importar','upload')+action('new-entry','Novo lançamento','plus','primary'):
    page==='entries'?action('map-accounts','Contas por familiar','users')+action('manage-people','Familiares')+action('new-entry','Novo lançamento','plus','primary'):
      page==='budgets'?action('new-budget','Novo orçamento','plus','primary'):
        page==='guide'?action('manage-people','Familiares')+action('new-entry','Novo lançamento','plus','primary'):''
  header.innerHTML='<div><h1>'+names[page][0]+'</h1><p>'+names[page][1]+'</p></div><div class="actions">'+buttons+'</div>'
  const body={dashboard:overview,entries:entriesPage,budgets:budgetsPage,imports:importsPage,guide:()=>guidePageMarkup({icon,action,hint})}
  content.innerHTML=(demo&&page!=='imports'&&page!=='guide'?'<div class="demo-strip"><span><strong>Dados de exemplo</strong> · Explore o painel com valores fictícios.</span>'+action('clear-demo','Usar meus dados','','small')+'</div>':'')+body[page]()
  for(const button of document.querySelectorAll('[data-page]')){
    const active=button.dataset.page===page
    button.classList.toggle('selected',active)
    if(active) button.setAttribute('aria-current','page')
    else button.removeAttribute('aria-current')
  }
  updateSyncLabel()
}
function goto(place){
  page=place
  render()
  window.scrollTo({top:0})
}
function modal(title,markup){
  dialog.innerHTML='<div class="dialog-header"><h2 id="dialog-title">'+escape(title)+'</h2>'+smallIcon('close','Fechar','x','')+'</div>'+markup
  if(!dialog.open) dialog.showModal()
}
function editEntry(entry){
  const current=entry||{}
  const accounts=distinct(data.entries.map(e=>e.account).filter(Boolean))
  modal(entry?'Editar lançamento':'Novo lançamento','<form id="entry-form" class="dialog-body" novalidate>'+
    (entry?'':'<label class="field">Preencher como<select name="preset">'+option('','Lançamento avulso')+Object.entries(presets).map(([key,preset])=>option(key,preset.label)).join('')+'</select></label>')+
    '<div class="form-grid"><label class="field full">Descrição<input name="description" required maxlength="250" value="'+escape(current.description)+'"></label>'+
    '<label class="field">Tipo<select name="type">'+Object.entries(typeLabel).map(([key,label])=>option(key,label,current.type||'despesa')).join('')+'</select></label>'+
    '<label class="field"><span id="amount-label">Valor (R$)</span><input name="amount" required inputmode="decimal" value="'+(entry?(current.cents/100).toFixed(2).replace('.',','):'')+'" placeholder="0,00"></label>'+
    '<label class="field">Data<input name="date" type="date" value="'+escape(entry?current.date:today())+'"'+(entry?'':' required')+'></label>'+
    '<label class="field">Status<select name="status">'+Object.entries(statusLabel).map(([key,label])=>option(key,label,current.status??'realizado')).join('')+'</select></label>'+
    '<label class="field">Pessoa<input name="person" required maxlength="80" list="people-list" value="'+escape(current.person||household)+'"></label>'+
    '<label class="field">Categoria<input name="category" required maxlength="80" list="category-list" value="'+escape(current.category||'Outros')+'"></label>'+
    '<label class="field">Conta ou cartão<input name="account" maxlength="180" list="account-list" value="'+escape(current.account||'')+'"></label>'+
    '<label class="field">Forma de pagamento<select name="payment">'+option('','Não informada',current.payment??'')+Object.entries(paymentLabels).map(([key,label])=>option(key,label,current.payment)).join('')+'</select></label>'+
    (entry?'':'<label class="field">Frequência<select name="repeat">'+option('unico','Uma vez')+option('parcelado','Parcelar o valor total')+option('mensal','Repetir valor mensalmente')+'</select></label>'+
      '<label class="field" id="repeat-count-field" hidden><span id="repeat-count-label">Número de meses</span><input name="repeat-count" type="number" value="2" min="2" max="'+maxRepeats+'" step="1" disabled></label>')+'</div>'+
    '<datalist id="people-list">'+distinct([household,...data.people,...data.entries.map(e=>e.person)]).map(v=>option(v)).join('')+'</datalist>'+
    '<datalist id="category-list">'+budgetOptions('')+'</datalist>'+
    '<datalist id="account-list">'+accounts.map(v=>option(v)).join('')+'</datalist>'+
    '<input type="hidden" name="id" value="'+escape(current.id||'')+'"><p class="form-error" role="alert" tabindex="-1" hidden></p><div class="actions">'+(entry?'<button type="button" class="btn danger" data-action="delete-entry" data-id="'+escape(entry.id)+'">Excluir</button>':'')+
    '<button type="submit" data-action="save-entry" class="btn primary">Salvar lançamento</button></div></form>')
}
function adjustEntryForm(form){
  const kind=form.elements.repeat.value
  const repeats=kind!=='unico'
  const count=form.elements['repeat-count']
  $('#repeat-count-field').hidden=!repeats
  count.disabled=!repeats
  count.required=repeats
  $('#repeat-count-label').textContent=kind==='parcelado'?'Número de parcelas':'Número de meses'
  $('#amount-label').textContent=kind==='parcelado'?'Valor total (R$)':kind==='mensal'?'Valor mensal (R$)':'Valor (R$)'
}
function applyEntryPreset(form,id){
  const preset=presets[id]
  if(!preset) return
  for(const field of ['type','category','payment','repeat','status']){
    const defaults={payment:'',repeat:'unico',status:'realizado'}
    form.elements[field].value=preset[field]??defaults[field]
  }
  adjustEntryForm(form)
}
function editBudget(category=''){
  const b=data.budgets.find(b=>b.month===budgetMonth&&b.category===category)
  const options=distinct([...categories,...data.entries.map(e=>e.category),...data.budgets.map(b=>b.category)])
  modal(b?'Editar orçamento':'Novo orçamento','<form id="budget-form" class="dialog-body"><div class="form-grid">'+
    '<label class="field full">Categoria<select name="category" required '+(b?'disabled':'')+'>'+option('','Escolha uma categoria')+options.map(v=>option(v,v,category)).join('')+'</select></label>'+
    '<label class="field">Mês<input name="month" type="month" required value="'+escape(budgetMonth)+'" '+(b?'readonly':'')+'></label>'+
    '<label class="field">Limite (R$)<input name="amount" inputmode="decimal" required value="'+(b?(b.cents/100).toFixed(2).replace('.',','):'')+'" placeholder="0,00"></label></div>'+
    '<input type="hidden" name="existing" value="'+escape(b?b.category:'')+'"><div class="actions">'+(b?'<button type="button" class="btn danger" data-action="delete-budget" data-id="'+escape(b.category)+'">Remover limite</button>':'')+
    '<button type="submit" class="btn primary">Salvar orçamento</button></div></form>')
}
function openExcel(isStatement=false){
  imported=null
  const peopleList=distinct([household,...data.people,...data.entries.map(e=>e.person)])
  const accountList=distinct(data.entries.map(e=>e.account).filter(Boolean))
  const statementFields=isStatement?hint('Use um arquivo por cartão e pessoa, com uma compra por linha e colunas Data, Descrição e Valor.')+
    '<div class="form-grid"><label class="field">Nome do cartão<input id="statement-account" list="statement-account-list" maxlength="180" required></label>'+
    '<label class="field">Pessoa responsável<input id="statement-person" list="statement-people-list" maxlength="80" value="Casa" required></label></div>'+
    '<datalist id="statement-account-list">'+accountList.map(v=>option(v)).join('')+'</datalist>'+
    '<datalist id="statement-people-list">'+peopleList.map(v=>option(v)).join('')+'</datalist>'+
    '<label class="field">Sinal das compras na coluna Valor<select id="statement-sign">'+option('positive','Compras com valores positivos')+option('negative','Compras com valores negativos')+'</select></label>':''
  modal(isStatement?'Importar extrato de cartão':'Importar ou melhorar Excel','<div class="dialog-body">'+statementFields+'<label class="field">Arquivo do Excel ou CSV<input id="excel-file" type="file" accept=".xlsx,.csv" required></label>'+
    '<div id="import-preview" class="dialog-body">'+hint('Selecione a planilha para ver os lançamentos disponíveis.')+'</div></div>')
}
function statementOptions(){
  const account=$('#statement-account')
  if(account) return {account:account.value.trim(),person:$('#statement-person').value.trim(),negativePurchases:$('#statement-sign').value==='negative'}
}
function excelPreview(){
  if(!imported) return
  const {result,parsed}=imported
  $('#import-preview').innerHTML=
    (parsed.legacy?hint('Os cartões estão agrupados por mês e pessoa. As reservas de Ano novo e saldos informativos permanecem na planilha.'):'')+
    hint(result.entries.length+' lançamento'+(result.entries.length===1?'':'s')+' '+(result.entries.length===1?'disponível':'disponíveis')+'.'+(result.skipped?' '+result.skipped+' linha(s) sem data ou valor válido.':''))+
    (parsed.legacy?'<label class="field">Ano dos cartões (opcional)<input id="excel-year" type="number" min="2000" max="2100" step="1" placeholder="Manter sem ano"></label>':'')+
    '<div class="actions">'+(parsed.legacy?action('download-workbook','Baixar Excel profissional','download'):'')+
    (result.entries.length?action('confirm-excel','Importar lançamentos','plus','primary'):'')+'</div>'
}
function openReconciliation(){
  const summaries=data.entries.filter(isCardSummary).sort(byLatest)
  const sources=[...data.entries.filter(isCardDetail),...summaries.map(e=>e.reconciliation).filter(Boolean)]
  const statements=distinct(sources.map(e=>JSON.stringify([e.account,e.person])))
  if(!summaries.length||!statements.length){
    modal('Conciliar fatura','<div class="dialog-body">'+hint('Importe os totais da aba Cartões da sua planilha e as compras do mesmo cartão por arquivo ou Open Finance.')+'</div>')
    return
  }
  modal('Conciliar fatura','<form id="reconcile-form" class="dialog-body">'+
    '<label class="field">Resumo da planilha<select name="summary">'+summaries.map(e=>option(e.id,[strDate(e),e.account,e.person].join(' · '))).join('')+'</select></label>'+
    '<label class="field">Cartão e pessoa no extrato<select name="statement" required>'+option('','Selecione o cartão e a pessoa')+
    statements.map(key=>option(key,JSON.parse(key).join(' · '))).join('')+'</select></label>'+
    '<div class="form-grid"><label class="field">Início do ciclo<input type="date" name="from" required></label>'+
    '<label class="field">Fim do ciclo<input type="date" name="to" required></label></div>'+
    '<div aria-live="polite" id="reconcile-result"></div><div class="actions">'+action('undo-reconciliation','Desfazer conciliação')+
    '<button type="submit" data-action="apply-reconciliation" class="btn primary" disabled>Contar apenas as compras</button></div></form>')
  updateReconciliation($('#reconcile-form'),true)
}
function reconciliationChoice(form){
  const {summary,statement,from,to}=form.elements
  const entry=data.entries.find(e=>e.id===summary.value&&isCardSummary(e))
  if(!statement.value || !dateOK(from.value) || !dateOK(to.value) || from.value>to.value) return {entry}
  const [account,person]=JSON.parse(statement.value)
  const range={account,person,from:from.value,to:to.value}
  return {entry,range,...compareStatement(data.entries,range),overlap:overlapsReconciliation(data.entries,entry?.id,range)}
}
function updateReconciliation(form,reset){
  const {summary,statement,from,to}=form.elements
  if(reset){
    const entry=data.entries.find(e=>e.id===summary.value)
    const previous=entry?.reconciliation, month=entry?.date.slice(0,7)
    const lastDay=month?new Date(month+'-01T12:00:00Z'):null
    if(lastDay)lastDay.setUTCMonth(lastDay.getUTCMonth()+1,0)
    from.value=previous?.from??(month?month+'-01':'')
    to.value=previous?.to??(lastDay?lastDay.toISOString().slice(0,10):'')
    statement.value=previous?JSON.stringify([previous.account,previous.person]):''
    if(!statement.value) statement.value=''
  }
  const {entry,range,count,cents,overlap}=reconciliationChoice(form)
  if(!entry) return
  const summaryCents=entry.type==='estorno'?-entry.cents:entry.cents
  const ready=range&&count>0&&cents===summaryCents&&!overlap
  let note='Selecione o cartão e informe as datas do ciclo da fatura.'
  if(range&&count===0)note='Nenhuma compra ou estorno encontrado para esse cartão, pessoa e período.'
  else if(overlap)note='Este extrato já cobre outro resumo em parte do período selecionado.'
  else if(ready)note='Os totais batem. Confirme para manter o resumo no histórico e somar apenas o extrato.'
  else if(range)note='Diferença de '+format(cents-summaryCents)+' (extrato menos planilha). Confira as datas e os valores.'
  $('#reconcile-result').innerHTML=hint('Planilha '+format(summaryCents)+(range?' · Extrato '+format(cents)+' · '+count+' movimentação(ões)':''))+
    hint(note)+(entry.reconciliation?hint('Resumo conciliado. O extrato entra no saldo com a pessoa e o cartão escolhidos na importação.'):'')
  form.querySelector('[type="submit"]').disabled=!ready
  form.querySelector('[data-action="undo-reconciliation"]').hidden=!entry.reconciliation
}
function applyReconciliation(form){
  const {entry,range,count,cents,overlap}=reconciliationChoice(form)
  if(!entry||!range||count===0||overlap||cents!==(entry.type==='estorno'?-entry.cents:entry.cents))return updateReconciliation(form,false)
  const entries=data.entries.map(e=>e.id===entry.id?{...e,reconciliation:range}:e)
  if(commit({...data,entries})){
    dialog.close();render();toast('Fatura conciliada. Apenas o extrato entra nos totais.')
  }
}
function saveFile(contents,name,mime){
  const href=URL.createObjectURL(new Blob([contents],{type:mime}))
  const link=document.createElement('a')
  link.href=href;link.download=name
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(()=>URL.revokeObjectURL(href),30_000)
}
function managePeopleModal(){
  const members=distinct(visibleData().people)
  modal('Cadastro de familiares','<div class="dialog-body">'+
    hint('Os cartões ficam no seu único acesso. Cadastre aqui os familiares responsáveis pelas compras para selecionar nos lançamentos e filtrar gastos por pessoa e por cartão.')+
    (demo?hint('Ao cadastrar o primeiro familiar, você passará a usar seus próprios dados.'):'')+
    '<form id="member-form" class="dialog-body"><div class="form-grid">'+
    '<label class="field full">Nome do familiar<input name="memberName" required maxlength="80" placeholder="Ex. Maria, João, Mãe"></label></div>'+
    '<div class="actions"><button type="submit" class="btn primary">'+icon('plus')+'Adicionar familiar</button>'+action('map-accounts','Contas por familiar','users')+'</div></form>'+
    '<div class="divider"><h3>Familiares cadastrados</h3>'+
    (members.length?'<div class="member-list">'+members.map(name=>'<div class="member-item"><span>'+escape(name)+'</span>'+
      (demo?'<span class="tag">Exemplo</span>':'<button type="button" class="btn small danger" data-action="remove-person" data-id="'+escape(name)+'">Remover</button>')+
      '</div>').join('')+'</div>':blank('Nenhum familiar cadastrado ainda. O padrão "Casa" continua sempre disponível.'))+
    '</div></div>')
}
function mapAccountsModal(){
  if(demo){toast('Importe seus lançamentos ou clique em "Usar meus dados" antes de ajustar contas por familiar.');return}
  const inventory=buildAccountInventory(data.entries,accountRules)
  const peopleList=distinct([household,...data.people,...data.entries.map(e=>e.person)])
  if(!inventory.length){
    modal('Contas por familiar','<div class="dialog-body">'+
      hint('Nenhuma conta ou cartão encontrado ainda. Importe sua planilha Excel ou busque lançamentos do Open Finance primeiro.')+
      '<div class="actions">'+action('go-imports','Ir para Importações','bank','primary')+'</div></div>')
    return
  }
  const hasExcelSuggestions=inventory.some(item=>item.excelMatch)
  modal('Contas por familiar','<form id="account-map-form" class="dialog-body">'+
    hint('Escolha o familiar responsável por cada conta ou cartão. As alterações são salvas no Firestore e preservadas nas próximas importações do Open Finance.')+
    (hasExcelSuggestions?'<div class="account-box"><strong>Sugestões detectadas da sua planilha</strong><span>Encontramos correspondências entre os cartões da planilha e suas contas atuais.</span><div class="actions">'+action('apply-excel-suggestions','Aplicar sugestões da planilha','','small primary')+'</div></div>':'')+
    '<div class="account-map-list">'+inventory.map((item,idx)=>{
      const chosen=item.savedPerson||item.currentPerson||''
      const currentDesc=item.peopleRanked.length>1?'Atualmente dividido ('+item.peopleRanked.map(([p,c])=>p+': '+c).join(', ')+')':'Atual: '+(item.currentPerson||household)
      const excelTag=item.excelMatch?'<span class="tag">Planilha: '+escape(item.excelMatch.shared?item.excelMatch.excelPeople.join(', '):item.excelMatch.person)+'</span>':''
      return '<div class="account-map-row"><div><strong>'+escape(item.account)+'</strong><small>'+item.count+' lançamento(s) · '+escape(currentDesc)+'</small>'+excelTag+'</div>'+
        '<select name="acc_'+idx+'" data-account="'+escape(item.account)+'"'+(item.excelMatch?' data-excel-suggestion="'+escape(item.excelMatch.person)+'"':'')+'>'+
        option('','Manter como está',chosen)+peopleList.map(p=>option(p,p,chosen)).join('')+'</select></div>'
    }).join('')+'</div>'+
    '<label class="field">Aplicar em<select name="scope">'+
    option('all','Todos os meses (e lembrar nas próximas importações)','all')+
    (period!=='all'?option('period','Somente em '+monthLabel(period)):'')+
    '</select></label>'+
    '<div class="actions">'+action('manage-people','Cadastrar familiar','plus')+'<button type="submit" class="btn primary">Salvar e atualizar lançamentos</button></div></form>')
}
function processAccountMap(form){
  const scope=form.elements.scope?.value||'all'
  const selects=[...form.querySelectorAll('select[data-account]')]
  const mapping=new Map()
  const nextRules={...accountRules}
  for(const sel of selects){
    const acc=sel.dataset.account
    const chosen=sel.value.trim()
    if(chosen){
      mapping.set(acc,chosen)
      if(scope==='all') nextRules[acc]=chosen
    }else if(scope==='all'){
      delete nextRules[acc]
    }
  }
  if(scope==='all'){
    accountRules=nextRules
    saveAccountRules(accountRulesKey,accountRules)
  }
  let changed=0
  const addedPeople=[]
  const entries=data.entries.map(e=>{
    const target=e.account&&mapping.get(e.account)
    if(!target) return e
    if(scope==='period'&&period!=='all'&&periodOf(e)!==period) return e
    if(e.person===target&&(!e.source||e.source!=='banco'||e.overrides?.person===target)) return e
    changed++
    if(target!==household) addedPeople.push(target)
    return reassignEntryPerson(e,target)
  })
  const people=distinct([...data.people,...addedPeople]).filter(p=>p&&p!==household)
  if(changed){
    if(!commit({...data,entries,people})) return
  }
  dialog.close()
  render()
  toast(changed?changed+' lançamento(s) atualizado(s)'+(scope==='all'?' e regras salvas para próximas importações.':'.'):'Regras salvas. Nenhum lançamento precisou mudar.')
}
function bulkAssignPersonModal(){
  if(demo){toast('Use seus dados para alterar o familiar dos lançamentos.');return}
  const filtered=scoped(true)
  if(!filtered.length){toast('Nenhum lançamento encontrado para atualizar.');return}
  const peopleList=distinct([household,...data.people,...data.entries.map(e=>e.person)])
  modal('Atribuir familiar em lote','<form id="bulk-assign-form" class="dialog-body">'+
    hint('Todos os '+filtered.length+' lançamento(s) exibidos pelos filtros atuais ('+monthLabel(period)+(accountFilter?' · '+accountFilter:'')+(query?' · busca "'+query+'"':'')+') serão atribuídos ao familiar escolhido.')+
    '<label class="field">Novo familiar responsável<input name="person" required maxlength="80" list="bulk-people-list" value="'+escape(person!=='all'?person:household)+'"></label>'+
    '<datalist id="bulk-people-list">'+peopleList.map(v=>option(v)).join('')+'</datalist>'+
    '<div class="actions"><button type="submit" class="btn primary">Aplicar em '+filtered.length+' lançamento(s)</button></div></form>')
}
function processBulkAssign(form){
  const target=String(new FormData(form).get('person')??'').trim()
  if(!target||target.length>80){toast('Informe um nome válido para o familiar.',true);return}
  const ids=new Set(scoped(true).map(e=>e.id))
  let changed=0
  const entries=data.entries.map(e=>{
    if(!ids.has(e.id)) return e
    if(e.person===target&&(e.source!=='banco'||e.overrides?.person===target)) return e
    changed++
    return reassignEntryPerson(e,target)
  })
  const people=target!==household&&!data.people.includes(target)?distinct([...data.people,target]):data.people
  if(changed&&!commit({...data,entries,people})) return
  dialog.close()
  render()
  toast(changed?changed+' lançamento(s) atribuído(s) a '+target+'.':'Os lançamentos filtrados já pertencem a '+target+'.')
}
function settings(){
  const backupSection='<div class="actions">'+action('backup','Baixar backup protegido','download','primary')+action('restore','Restaurar backup','upload')+'</div>'
  if(pagesMode){
    modal('Dispositivos e backup','<div class="dialog-body">'+hint('Os dados desta edição ficam neste navegador. Use o backup protegido para restaurá-los em outro aparelho.')+
      backupSection+'<div class="divider">'+action('manage-people','Cadastro de familiares')+action('install','Instalar aplicativo','download')+'</div></div>')
    return
  }
  const owner=authorizedOwnerEmail()
  const errorBanner=authError?'<p class="form-error" role="alert">'+escape(authError)+'</p>':''
  const firebaseBlock=cloudUser
    ? '<div class="account-box" id="firebase-sync-panel"><strong>Conta Google conectada</strong><span>'+escape(cloudUser.email)+'</span><span class="aux">Sincronização automática ativa no Cloud Firestore (PC e celular).</span></div>'+
      errorBanner+
      (conflict
        ? hint('Foram encontrados dados diferentes neste aparelho e na nuvem. Baixe um backup protegido antes de escolher.')+
          '<div class="actions">'+action('use-cloud','Carregar versão da nuvem','','primary')+action('merge-cloud','Mesclar dados locais na nuvem')+'</div>'
        : '<div class="actions">'+action('sync-now','Sincronizar agora','cloud','primary')+action('google-logout','Sair da conta Google')+'</div>')
    : '<div id="firebase-sync-panel">'+
      hint('Entre com sua conta Google autorizada ('+owner+') para sincronizar lançamentos, familiares, orçamentos e conciliações entre celular e PC via Cloud Firestore.')+
      errorBanner+
      '<div class="actions">'+action('google-login','Entrar com Google','cloud','primary')+'</div></div>'
  modal('Dispositivos e backup','<div class="dialog-body"><h3>Conta Google e sincronização</h3>'+
    firebaseBlock+
    '<h3 class="divider">Familiares</h3>'+hint('Cadastre os responsáveis pelas compras nos seus cartões dentro do seu único acesso.')+
    '<div class="actions">'+action('manage-people','Gerenciar familiares')+'</div>'+
    '<h3 class="divider">Backup de dados</h3>'+hint('Guarde seus dados em um arquivo criptografado para restaurar em outro aparelho.')+
    backupSection+
    '<div class="actions divider">'+action('install','Instalar aplicativo','download')+'</div></div>')
}
function install(){
  if(installPrompt){installPrompt.prompt();installPrompt=null;return}
  modal('Instalar Casa em Dia','<div class="dialog-body"><p>Use o navegador para adicionar o aplicativo à sua tela inicial.</p><p><strong>iPhone:</strong> no Safari, toque em Compartilhar e depois em Adicionar à Tela de Início.</p>'+
    '<p><strong>Android:</strong> no Chrome, toque no menu e em Instalar aplicativo ou Adicionar à tela inicial.</p><p><strong>PC:</strong> abra pelo endereço do site. No Chrome ou Edge, procure Instalar na barra de endereços ou no menu.</p></div>')
}
function showRestorer(){
  modal('Restaurar ou mesclar backup','<div class="dialog-body">'+hint('Os lançamentos e orçamentos já presentes serão preservados.')+
    '<label class="field">Arquivo de backup JSON<input id="restore-file" type="file" accept=".json,application/json"></label></div>')
}
function showBackupForm(){
  modal('Baixar backup protegido','<form id="protect-backup-form" class="dialog-body">'+
    hint('Guarde a senha em um lugar seguro. Ela será necessária para restaurar o arquivo.')+
    '<label class="field">Senha do backup<input name="password" type="password" required minlength="8" maxlength="256" autocomplete="new-password"></label>'+
    '<label class="field">Repita a senha<input name="confirmation" type="password" required minlength="8" maxlength="256" autocomplete="new-password"></label>'+
    '<div class="actions"><button type="submit" class="btn primary">'+icon('download')+'Baixar backup protegido</button></div></form>')
}
function showUnlockForm(envelope){
  protectedSnapshot=envelope
  modal('Desbloquear backup','<form id="open-backup-form" class="dialog-body">'+
    '<label class="field">Senha do backup<input name="password" type="password" required maxlength="256" autocomplete="current-password"></label>'+
    '<div class="actions"><button type="submit" class="btn primary">Restaurar dados</button></div></form>')
}
function restoreData(restored){
  if(!validState(restored)) throw new Error('O arquivo não é um backup válido do Casa em Dia.')
  const currentIds=new Set(data.entries.map(e=>e.id))
  const missing=restored.entries.filter(e=>!currentIds.has(e.id))
  const removed=distinct([...(data.removed??[]),...(restored.removed??[]).filter(id=>!currentIds.has(id))])
  const merged=mergeEntries({...data,removed},missing)
  const budgets=new Map(restored.budgets.map(b=>[b.month+'|'+b.category,b]))
  for(const b of data.budgets)budgets.set(b.month+'|'+b.category,b)
  if(commit({...data,entries:merged.entries,budgets:[...budgets.values()],people:distinct([...data.people,...restored.people]),removed})){
    period='all';person='all';accountFilter='';statusFilter=''
    dialog.close();render();toast('Backup mesclado com os dados deste aparelho.')
  }
}
async function submitBackup(form){
  const fields=new FormData(form), password=fields.get('password')
  const protecting=form.id==='protect-backup-form'
  if(protecting&&password!==fields.get('confirmation')){toast('As duas senhas precisam ser iguais.',true);return}
  const button=form.querySelector('button[type="submit"]')
  button.disabled=true
  try{
    if(protecting){
      const envelope=await protectBackup(data,password)
      if(!form.isConnected)return
      saveFile(JSON.stringify(envelope),'Casa_Em_Dia_Protegido_'+today()+'.json','application/json')
      dialog.close()
      toast('Backup protegido pronto.')
    }else{
      const restored=await openBackup(protectedSnapshot,password)
      if(form.isConnected)restoreData(restored)
    }
  }catch(error){if(form.isConnected)toast(error.message,true)}
  finally{if(form.isConnected)button.disabled=false}
}
function formError(form,message,field){
  const error=form.querySelector('.form-error')
  error.textContent=message
  error.hidden=false
  const target=field?form.elements[field]:error
  target.focus()
}
function newEntryId(){
  const bytes=crypto.getRandomValues(new Uint8Array(16))
  return 'manual:'+Array.from(bytes,n=>n.toString(16).padStart(2,'0')).join('')
}
function processEntry(form){
  const f=new FormData(form)
  const id=f.get('id'), existing=id&&data.entries.find(e=>e.id===id)
  const fields={description:f.get('description').trim(),cents:parseAmount(f.get('amount')),date:f.get('date'),
    category:f.get('category').trim(),type:f.get('type'),person:f.get('person').trim(),account:f.get('account').trim(),
    payment:f.get('payment'),status:f.get('status')}
  if(id&&!existing) return formError(form,'Este lançamento foi removido. Feche a janela e verifique a lista.')
  if(!fields.description) return formError(form,'Informe a descrição do lançamento.','description')
  if(!fields.cents) return formError(form,'Informe um valor válido maior que zero, como 25,00.','amount')
  if((!existing||fields.date||existing.date)&&!dateOK(fields.date)) return formError(form,'Informe uma data válida.','date')
  if(!fields.person) return formError(form,'Informe a pessoa responsável.','person')
  if(!fields.category) return formError(form,'Informe uma categoria.','category')
  const invalidControl=[...form.elements].find(control=>control.willValidate&&!control.validity.valid)
  if(invalidControl) return formError(form,invalidControl.validationMessage,invalidControl.name)
  let e, pending
  try{
    e={...existing,...fields,id:existing?existing.id:newEntryId(),source:existing?.source||'manual'}
    if(existing?.source==='banco'){
      const defaults={payment:'',status:'realizado'}
      e.overrides=Object.fromEntries(Object.entries(fields).filter(([key,value])=>
        (existing[key]??defaults[key])!==value||Object.hasOwn(existing.overrides??{},key)))
    }
    if(e.date && e.date!==existing?.date) delete e.legacyMonth
    if(e.reconciliation && (e.cents!==existing.cents || e.type!==existing.type || e.date!==existing.date)) delete e.reconciliation
    pending=scheduleEntries(e,f.get('repeat')??'unico',Number(f.get('repeat-count')),today(),newEntryId)
  }catch(error){
    return formError(form,error.message||'Não foi possível salvar o lançamento.')
  }
  const entries=existing?data.entries.map(item=>item.id===e.id?e:item):[...data.entries,...pending]
  const people=fields.person&&fields.person!==household&&!data.people.includes(fields.person)?distinct([...data.people,fields.person]):data.people
  if(!commit({...data,entries,people},message=>formError(form,message))) return
  person='all'
  accountFilter=''
  statusFilter=''
  period=periodOf(e)
  query=''
  pageNumber=1
  dialog.close()
  render()
  if(storageWarned)toast('Lançamento adicionado nesta sessão. Faça um backup para guardar os dados.',true)
  else toast(pending.length>1?pending.length+' lançamentos salvos.':'Lançamento salvo.')
}
function processMember(form){
  const name=String(new FormData(form).get('memberName')??'').trim()
  if(!name||name.length>80){toast('Informe um nome válido para o familiar.',true);return}
  if(normalize(name)===normalize(household)){toast('"Casa" já está disponível como opção padrão.',true);return}
  if(data.people.some(p=>normalize(p)===normalize(name))){toast('Este familiar já está cadastrado.',true);return}
  if(!commit({...data,people:distinct([...data.people,name])})) return
  render()
  managePeopleModal()
  toast('Familiar cadastrado.')
}
function processBudget(form){
  const f=new FormData(form), category=f.get('existing')||f.get('category'), month=f.get('month'), cents=parseAmount(f.get('amount'))
  if(!cents||!category) {toast('Escolha uma categoria e informe um limite maior que zero.',true);return}
  const budgets=data.budgets.filter(b=>b.category!==category||b.month!==month)
  if(!commit({...data,budgets:[...budgets,{category,month,cents}]})) return
  budgetMonth=month
  dialog.close()
  render()
  toast('Orçamento salvo.')
}
function connectBankForm(){
  const peopleList=distinct([household,...data.people,...data.entries.map(e=>e.person)])
  const totalCount=bankConnectionCount()
  modal('Vincular conta','<div class="dialog-body"><form id="bank-connect-form" class="dialog-body">'+
    hint('Selecione MeuPluggy na próxima janela e escolha o banco que deseja vincular. Cada autorização vale para um banco.')+
    '<label class="field">Identificar lançamentos de<input name="person" required maxlength="80" list="bank-people-list" value="'+escape(household)+'"></label>'+
    '<datalist id="bank-people-list">'+peopleList.map(v=>option(v)).join('')+'</datalist>'+
    '<div class="actions">'+(totalCount
      ?'<button type="submit" value="general" class="btn">Outros conectores</button><button type="submit" value="meu-pluggy" class="btn primary">Abrir MeuPluggy</button>'
      :'<button type="submit" value="general" class="btn primary">Abrir Pluggy Connect</button>')+'</div></form>'+
    '<form id="bank-item-form" class="dialog-body divider"><h3>Já tem um Item ID na Pluggy?</h3>'+
    hint('Cole o Item ID (UUID) exibido em Itens Conectados na página Demo do painel da Pluggy. Ele ficará salvo na sua nuvem.')+
    '<div class="form-grid"><label class="field full">Item ID (UUID)<input name="itemId" required placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" autocomplete="off"></label>'+
    '<label class="field full">Identificar lançamentos de<input name="person" required maxlength="80" list="bank-people-list" value="'+escape(household)+'"></label></div>'+
    '<div class="actions"><button type="submit" class="btn">Vincular por Item ID</button></div></form></div>')
}

async function linkBankItem(form){
  if(!cloudUser){toast('Entre com sua conta Google autorizada em Dispositivos e backup antes de vincular uma conta.',true);return}
  const f=new FormData(form)
  const itemId=String(f.get('itemId')??'').trim()
  const person=String(f.get('person')??'').trim()
  if(!itemId||!person){toast('Informe o Item ID e a pessoa responsável.',true);return}
  const button=form.querySelector('button[type="submit"]')
  const label=button.textContent
  button.disabled=true
  button.textContent='Validando na Pluggy…'
  try{
    const existingItemIds=bankConnections.map(c=>c.id)
    const connection=await api('/api/bank/connections',putJson('POST',{itemId,person,mode:'manual',existingItemIds}))
    if(cloudUser && connection.connection){
      await saveBankConnection(cloudUser.uid,connection.connection)
      bankConnections=[...bankConnections.filter(c=>c.id!==connection.connection.id),connection.connection]
    }
    features={...features,bank:true}
    if(dialog.open) dialog.close()
    render()
    toast('Conexão vinculada e salva na nuvem. Escolha o período para buscar os lançamentos.')
  }catch(error){
    toast(error.message||'Não foi possível validar esse Item ID na Pluggy.',true)
  }finally{
    if(button.isConnected){button.disabled=false;button.textContent=label}
  }
}

async function openBankWidget(form,submitter){
  if(bankWidgetOpening) return
  if(!cloudUser){toast('Entre com sua conta Google autorizada em Dispositivos e backup antes de vincular uma conta.',true);return}
  const person=String(new FormData(form).get('person')??'').trim()
  if(!person){toast('Informe a pessoa que usará esta conexão.',true);return}
  bankWidgetOpening=true
  const button=submitter??form.querySelector('button.primary')
  const mode=button.value
  const label=button.textContent
  button.disabled=true
  button.textContent='Abrindo Pluggy Connect…'
  try {
    const [{PluggyConnect},authorization]=await Promise.all([
      import('/pluggy-widget.js'),api('/api/connect-token',putJson('POST',{mode}))
    ])
    const saved=new Set()
    const widget=new PluggyConnect({
      connectToken:authorization.accessToken,
      connectorIds:authorization.connectorIds,
      includeSandbox:false,
      ...(mode==='meu-pluggy'&&authorization.connectorIds.length===1?{selectedConnectorId:authorization.connectorIds[0]}:{}),
      language:'pt',
      products:['ACCOUNTS','TRANSACTIONS','CREDIT_CARDS'],
      onClose:()=>{bankWidgetOpening=false},
      onError:error=>{
        const code=error?.code??error?.codeDescription??error?.data?.error?.code
        const detail=error?.message||error?.data?.error?.message||''
        const messages={
          CONNECT_EMBED_ORIGIN_NOT_ALLOWED:'Autorize '+location.origin+' nos domínios permitidos do Pluggy Connect (e abra o link publicado fora da prévia embutida).',
          ITEM_USER_ALREADY_EXISTS:'Esse banco já aparece no cadastro da Pluggy. Volte ao MeuPluggy e selecione outro banco.'
        }
        const suffix=[code,detail].filter(Boolean).join(' · ')
        const message=Object.hasOwn(messages,code)?messages[code]:
          'A Pluggy não concluiu a autorização'+(suffix?' ('+suffix.slice(0,120)+')':'')+'. Você também pode colar o Item ID em Vincular conta.'
        toast(message,true)
      },
      onSuccess:async result=>{
        const id=result?.item?.id
        if(!id || saved.has(id)) return
        saved.add(id)
        try {
          const existingItemIds=bankConnections.map(c=>c.id)
          const connection=await api('/api/bank/connections',putJson('POST',{itemId:id,person,mode,existingItemIds}))
          if(cloudUser && connection.connection){
            await saveBankConnection(cloudUser.uid,connection.connection)
            bankConnections=[...bankConnections.filter(c=>c.id!==connection.connection.id),connection.connection]
          }
          features={...features,bank:true}
          render()
          toast('Conexão salva na nuvem. Escolha o período para buscar os lançamentos.')
        }catch(error){
          saved.delete(id)
          toast(error.message,true)
        }
      }
    })
    if(dialog.open) dialog.close()
    await widget.init()
  } catch(error) {
    bankWidgetOpening=false
    if(button.isConnected){
      button.disabled=false
      button.textContent=label
    }
    toast(error?.status?error.message:'Não foi possível abrir o Pluggy Connect. Tente novamente.',true)
  }
}

async function onClick(event){
  const button=event.target.closest('button')
  if(!button)return
  if(button.dataset.page){goto(button.dataset.page);return}
  const {action:name,id}=button.dataset
  switch(name){
    case 'go-imports':goto('imports');break
    case 'see-entries':goto('entries');break
    case 'new-entry':editEntry();break
    case 'save-entry':event.preventDefault();processEntry(button.form);break
    case 'new-budget':editBudget();break
    case 'edit-entry':if(demo){toast('Use seus dados para editar lançamentos.');break}editEntry(findEntry(id));break
    case 'edit-budget':if(demo){toast('Use seus dados para editar orçamentos.');break}editBudget(id);break
    case 'prev-page':pageNumber=Math.max(1,pageNumber-1);render();break
    case 'next-page':pageNumber++;render();break
    case 'clear-demo':clearDemo();break
    case 'close':dialog.close();break
    case 'install':install();break
    case 'settings':settings();break
    case 'manage-people':managePeopleModal();break
    case 'remove-person':{
      const nextPeople=data.people.filter(p=>p!==id)
      if(commit({...data,people:nextPeople})){
        render();managePeopleModal();toast('Familiar removido do cadastro.')
      }
      break
    }
    case 'google-login':
      button.disabled=true
      button.textContent='Entrando com Google…'
      authError=''
      try{
        const user=await signInWithGoogle(authorizedOwnerEmail())
        const ok=await connectFirebaseUser(user)
        if(dialog.open) settings()
        if(ok) toast('Conectado como '+user.email+'.')
      }catch(error){
        authError=formatAuthError(error)
        toast(authError,true)
        if(dialog.open) settings()
      }
      break
    case 'google-logout':
      button.disabled=true
      authError=''
      try{
        await signOutGoogle()
        cloudUser=null
        sync=false;conflict=false;dirty=false;pendingCloudState=null
        bankConnections=[]
        features={...features,bank:false,bankCount:0,bankItemIds:[],bankConnect:false}
        if(unsubscribeCloud){unsubscribeCloud();unsubscribeCloud=null}
        if(unsubscribeBankConnections){unsubscribeBankConnections();unsubscribeBankConnections=null}
        clearTimeout(syncTimer)
        persist();updateSyncLabel();render();settings()
        toast('Sessão Google encerrada neste aparelho.')
      }catch(error){button.disabled=false;toast(error.message,true)}
      break
    case 'merge-cloud':
      if(!cloudUser||!pendingCloudState) break
      button.disabled=true
      try{
        const cloud=pendingCloudState
        const currentIds=new Set(cloud.entries.map(e=>e.id))
        const localMissing=data.entries.filter(e=>!currentIds.has(e.id))
        const removed=distinct([...(cloud.removed??[]),...(data.removed??[]).filter(item=>!currentIds.has(item))])
        const merged=mergeEntries({...cloud,removed},localMissing)
        const budgets=new Map(cloud.budgets.map(b=>[b.month+'|'+b.category,b]))
        for(const b of data.budgets) budgets.set(b.month+'|'+b.category,b)
        const people=distinct([...cloud.people,...data.people])
        const combined={version:1,entries:merged.entries,budgets:[...budgets.values()],people,removed}
        if(!validState(combined)) throw new Error('Os dados mesclados ultrapassam o limite do aplicativo.')
        data=combined;demo=false;conflict=false;pendingCloudState=null;sync=true;dirty=true
        persist()
        await pushSync()
        startCloudListener(cloudUser)
        dialog.close();render();toast('Dados locais mesclados e sincronizados no Firestore.')
      }catch(e){button.disabled=false;toast(e.message,true)}
      break
    case 'excel':openExcel();break
    case 'card-statement':openExcel(true);break
    case 'reconcile':openReconciliation();break
    case 'apply-reconciliation':event.preventDefault();applyReconciliation(button.form);break
    case 'undo-reconciliation':{
      const id=$('#reconcile-form').elements.summary.value
      const entries=data.entries.map(e=>{
        if(e.id!==id) return e
        const next={...e}
        delete next.reconciliation
        return next
      })
      if(commit({...data,entries})){
        dialog.close();render();toast('Conciliação desfeita. O resumo voltou aos totais.')
      }
      break
    }
    case 'connect-bank':connectBankForm();break
    case 'remove-bank-connection':
      if(!cloudUser||!id) break
      button.disabled=true
      try{
        await deleteBankConnection(cloudUser.uid,id)
        bankConnections=bankConnections.filter(c=>c.id!==id)
        render()
        toast('Conexão removida da lista.')
      }catch(error){
        button.disabled=false
        toast('Não foi possível remover a conexão.',true)
      }
      break
    case 'download-workbook':
      if(imported){
        try{
          saveFile(decorateWorkbook(imported.bytes,imported.parsed),'Controle_De_Gastos_Profissional.xlsx','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
          toast('Planilha profissional pronta.')
        }catch(e){toast(e.message,true)}
      }
      break
    case 'confirm-excel':{
      if(!imported)break
      const input=$('#excel-year'), year=input?.value||''
      if(input&&!input.checkValidity()){input.reportValidity();break}
      const statement=statementOptions()
      if(statement&&(!statement.account||!statement.person)){
        const field=$(statement.account?'#statement-person':'#statement-account')
        field.value=field.value.trim()
        field.reportValidity()
        break
      }
      const records=importEntries(imported.parsed,year,statement)
      const importedIds=new Set(records.entries.map(entry=>entry.id))
      const base={...data,entries:data.entries.map(e=>e.source==='excel'&&e.legacyMonth&&!e.date&&year&&importedIds.has(e.id)?
        {...e,date:year+'-'+String(e.legacyMonth).padStart(2,'0')+'-01'}:e)}
      const result=mergeImportedEntries(base,records.entries)
      const extraPeople=distinct([...data.people,...(imported.parsed.people??[]),...(statement?.person&&statement.person!==household?[statement.person]:[])]).filter(p=>p&&p!==household)
      const paired=result.paired?result.paired+' compra(s) pareada(s) com lançamentos existentes.':''
      if(!commit({...base,entries:result.entries,people:extraPeople}))break
      period='all';person='all';accountFilter='';statusFilter='';query=''
      dialog.close();goto('entries')
      toast([result.added?result.added+' lançamento(s) importado(s).':'O arquivo não contém novos lançamentos.',paired].filter(Boolean).join(' '))
      break
    }
    case 'delete-entry':
      modal('Excluir lançamento?','<div class="dialog-body">'+hint('Este lançamento será removido da sua lista.')+
        '<div class="actions"><button type="button" class="btn danger" data-action="really-delete-entry" data-id="'+escape(id)+'">Excluir lançamento</button></div></div>')
      break
    case 'really-delete-entry':{
      const removed=data.entries.find(e=>e.id===id)
      if(removed&&commit({...data,entries:data.entries.filter(e=>e.id!==id),removed:[...new Set([...(data.removed??[]),id,...(removed.matchedIds??[])])]})){
        dialog.close();render();toast('Lançamento excluído.')
      }
      break
    }
    case 'delete-budget':
      if(commit({...data,budgets:data.budgets.filter(b=>b.month!==budgetMonth||b.category!==id)})){
        dialog.close();render();toast('Limite removido.')
      }
      break
    case 'backup':showBackupForm();break
    case 'restore':showRestorer();break
    case 'enable-sync':
    case 'sync-now':
      button.disabled=true
      try{
        await pullSync()
        if(!conflict) toast('Sincronização ativa neste aparelho.')
      }catch(e){toast(e.message,true)}
      settings()
      break
    case 'disable-sync':
      sync=false;conflict=false;dirty=false;revision=null
      clearTimeout(syncTimer);persist();updateSyncLabel();settings()
      break
    case 'use-cloud':
      modal('Usar versão sincronizada?','<div class="dialog-body">'+hint('A versão da nuvem substituirá a cópia deste aparelho.')+
        '<div class="actions">'+action('backup','Baixar backup protegido')+action('really-use-cloud','Carregar versão da nuvem','','primary')+'</div></div>')
      break
    case 'map-accounts':mapAccountsModal();break
    case 'apply-excel-suggestions':{
      const form=$('#account-map-form')
      if(!form) break
      let applied=0
      for(const sel of form.querySelectorAll('select[data-excel-suggestion]')){
        const suggested=sel.dataset.excelSuggestion
        if(suggested&&[...sel.options].some(o=>o.value===suggested)){
          sel.value=suggested
          applied++
        }
      }
      toast(applied?applied+' conta(s) preenchida(s) conforme a planilha. Clique em Salvar para confirmar.':'Nenhuma sugestão disponível para aplicar.')
      break
    }
    case 'bulk-assign-person':bulkAssignPersonModal();break
    case 'toggle-month-group':groupByMonth=!groupByMonth;pageNumber=1;render();break
    case 'pick-period':period=id||'all';pageNumber=1;render();break
    case 'shift-month':{
      const base=/^\d{4}-\d{2}$/.test(period)?period:monthNow()
      period=shiftMonth(base,Number(id)||0)
      pageNumber=1
      render()
      break
    }
    case 'filter-person':person=id||'all';pageNumber=1;goto('entries');break
    case 'really-use-cloud':
      button.disabled=true
      try{
        if(cloudUser){
          const remote=await loadCloudState(cloudUser.uid)
          remoteIndex=remote.index
          if(!validState(remote.state))throw new Error('A cópia sincronizada está inválida.')
          data=remote.state;demo=false;dirty=false;conflict=false;pendingCloudState=null;sync=true
          persist();startCloudListener(cloudUser);render();dialog.close();toast('Versão sincronizada carregada do Firestore.')
          break
        }
        const remote=await api('/api/state')
        if(!validState(remote.state))throw new Error('A cópia sincronizada está inválida.')
        data=remote.state;demo=false;revision=remote.revision;dirty=false;conflict=false;sync=true
        persist();render();dialog.close();toast('Versão sincronizada carregada.')
      }catch(e){button.disabled=false;toast(e.message,true)}
      break
  }
}
document.addEventListener('click',onClick)
dialog.addEventListener('close',()=>{protectedSnapshot=null})
document.addEventListener('submit',async event=>{
  event.preventDefault()
  const form=event.target
  if(form.id==='entry-form')processEntry(form)
  if(form.id==='member-form')processMember(form)
  if(form.id==='account-map-form')processAccountMap(form)
  if(form.id==='bulk-assign-form')processBulkAssign(form)
  if(form.id==='protect-backup-form'||form.id==='open-backup-form')await submitBackup(form)
  if(form.id==='budget-form')processBudget(form)
  if(form.id==='bank-connect-form')await openBankWidget(form,event.submitter)
  if(form.id==='bank-item-form')await linkBankItem(form)
  if(form.id==='reconcile-form')applyReconciliation(form)
  if(form.id==='bank-form'){
    const b=form.querySelector('button')
    const f=new FormData(form)
    b.disabled=true;b.textContent='Buscando lançamentos…'
    try{
      const linkedItems=bankConnections.map(({id,person})=>({id,person}))
      const result=await api('/api/bank/import',putJson('POST',{from:f.get('from'),to:f.get('to'),items:linkedItems}))
      const mappedIncoming=applyAccountRulesToIncoming(result.entries,accountRules)
      const merged=mergeImportedEntries(data,mappedIncoming)
      const changed=merged.added||merged.updated||merged.paired
      const extraPeople=distinct([...data.people,...mappedIncoming.map(e=>e.person)]).filter(p=>p&&p!==household)
      if(changed&&!commit({...data,entries:merged.entries,people:extraPeople})) return
      const status=[merged.added+' novo(s), '+merged.updated+' atualizado(s).',
        merged.paired?merged.paired+' compra(s) pareada(s).':'',
        result.pending.length?'Conexões pendentes: '+result.pending.join(', ')+'.':'',result.currencies?'Outras moedas foram ignoradas.':''].filter(Boolean).join(' ')
      if(changed) {period='all';person='all';accountFilter='';statusFilter='';goto('entries')}
      toast(status)
    }catch(e){toast(e.message,true)}
    finally{if(form.isConnected){b.disabled=false;b.innerHTML=icon('download')+'Buscar lançamentos'}}
  }
})
document.addEventListener('change',async event=>{
  const e=event.target
  if(e.id==='period'){period=e.value;pageNumber=1;render()}
  if(e.id==='person'){person=e.value;pageNumber=1;render()}
  if(e.id==='account-filter'){accountFilter=e.value;pageNumber=1;render()}
  if(e.id==='status-filter'){statusFilter=e.value;pageNumber=1;render()}
  if(e.form?.id==='entry-form'&&e.name==='repeat')adjustEntryForm(e.form)
  if(e.form?.id==='entry-form'&&e.name==='preset')applyEntryPreset(e.form,e.value)
  if(e.form?.id==='reconcile-form')updateReconciliation(e.form,e.name==='summary')
  if(e.id==='budget-month'&&e.value){budgetMonth=e.value;render()}
  if(e.id==='excel-file'&&e.files[0]){
    const file=e.files[0]
    imported=null
    $('#import-preview').innerHTML=hint('Lendo arquivo…')
    try{
      if(file.size>15_000_000)throw new Error('O arquivo precisa ter até 15 MB.')
      const bytes=new Uint8Array(await file.arrayBuffer())
      const parsed=inspectWorkbook(bytes,{csv:/\.csv$/i.test(file.name)})
      if(!e.isConnected)return
      const result=importEntries(parsed,undefined,statementOptions())
      imported={bytes,parsed,result}
      excelPreview()
    }catch(error){if(e.isConnected)$('#import-preview').innerHTML=hint(error.message)}
  }
  if(e.id==='restore-file'&&e.files[0]){
    try{
      if(e.files[0].size>maxBackupBytes)throw new Error('O arquivo de backup precisa ter até 14 MB.')
      const restored=JSON.parse(await e.files[0].text())
      if(!e.isConnected)return
      if(isProtectedBackup(restored))showUnlockForm(restored)
      else restoreData(restored)
    }catch(error){if(e.isConnected)toast(error.message,true)}
  }
})
document.addEventListener('input',event=>{
  const e=event.target
  if(e.id!=='search')return
  query=e.value
  pageNumber=1
  const cursor=e.selectionStart
  render()
  const input=$('#search')
  input.focus({preventScroll:true})
  if(cursor!==null)input.setSelectionRange(cursor,cursor)
})
window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();installPrompt=event})
window.addEventListener('online',()=>{if(sync)pullSync().catch(()=>{})})
window.addEventListener('focus',()=>{if(sync&&features.sync&&!syncPending)pullSync().catch(()=>{})})
if('serviceWorker' in navigator)navigator.serviceWorker.register(pagesMode?'./sw.js':'/sw.js').catch(()=>{})
init()

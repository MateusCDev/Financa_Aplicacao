import {categories,household,empty,validState,money,normalize,today,dateOK,monthLabel,periodOf,parseAmount,mergeEntries,totals,paymentLabels,repeatLabels,maxRepeats,isPlanned,isCardSummary,scheduleEntries} from './model.js'
import {isCardDetail,mergeImportedEntries,compareStatement,overlapsReconciliation} from './reconcile.js'
import {inspectWorkbook,importEntries} from './legacy.js'
import {decorateWorkbook} from './workbook.js'
import {isProtectedBackup,maxBackupBytes,openBackup,protectBackup} from './backup.js'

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
const googleMode=document.documentElement.dataset.host==='google'
let localKey=googleMode?null:'casa-em-dia-v1'+(pagesMode?':'+sitePath:'')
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
const peopleIn=state=>distinct([household,...state.people,...state.entries.map(e=>e.person)])
const peopleOptions=()=>peopleIn(data).map(name=>option(name)).join('')
const hasData=d=>d.entries.length||d.budgets.length||d.people.length||(d.removed??[]).length
const shiftMonth=(month,offset)=> {
  const d=new Date(month+'-01T12:00:00Z')
  d.setUTCMonth(d.getUTCMonth()+offset)
  return d.toISOString().slice(0,7)
}
const strDate=(entry)=>entry.date && (entry.source!=='excel'||!entry.legacyMonth)
  ? entry.date.split('-').reverse().join('/')
  : entry.legacyMonth ? monthLabel(periodOf(entry)) : 'Sem data'
function readLocal(){
  if(!localKey)return {}
  try{return JSON.parse(localStorage.getItem(localKey)||'{}')??{}}catch{return {}}
}
const saved=readLocal()
let data=validState(saved.data)?saved.data:empty()
let demo=typeof saved.demo==='boolean'?saved.demo:!hasData(data)
let sync=!!saved.sync, dirty=!!saved.dirty, revision=saved.revision??null
let features={sync:false,bank:false,bankConnect:false,bankCount:0}, statusReady=false, syncPending=false, syncPulling=false, conflict=false, storageWarned=false
let page='dashboard', period=monthNow(), person='all', accountFilter='', statusFilter='', query='', pageNumber=1, budgetMonth=monthNow()
let installPrompt, imported, noticeTimer, syncTimer, protectedSnapshot
let bankWidgetOpening=false
let googleClient, googleUser, googleReady=false, sessionVersion=0

function sample(){
  const e=(id,offset,day,description,cents,category,type='despesa',person='Casa')=>({id:'sample-'+id,date:shiftMonth(monthNow(),offset)+'-'+String(day).padStart(2,'0'),description,cents,category,type,person,account:'',source:'demo'})
  const entries=[]
  for(let i=5;i>=1;i--) entries.push(e(i+'r',-i,5,'Salário',540000+i*9000,'Salário','receita','Pessoa 1'),e(i+'d',-i,8,'Despesas da casa',318000+(i%3)*34500,'Contas da casa'))
  entries.push(
    e('r1',0,1,'Salário',550000,'Salário','receita','Pessoa 1'),
    e('r2',0,1,'Trabalho extra',95000,'Outros','receita','Pessoa 2'),
    e('m',0,1,'Aluguel',158000,'Moradia'),
    e('a',0,2,'Supermercado',63580,'Alimentação'),
    e('c',0,2,'Energia e internet',39890,'Contas da casa'),
    e('t',0,2,'Combustível',26500,'Transporte','despesa','Pessoa 1'),
    e('l',0,2,'Cinema e jantar',18700,'Lazer','despesa','Pessoa 2')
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
  if(!localKey)return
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
  if(sync){dirty=true;queueSync()}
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
async function api(path,options){
  if(googleMode){
    if(!googleUser) throw new Error('Entre com sua conta Google.')
    const headers=new Headers(options?.headers)
    headers.set('Authorization','Bearer '+await googleUser.getIdToken())
    options={...options,headers}
  }
  const response=await fetch(path,{credentials:'same-origin',cache:'no-store',...options})
  const answer=await response.json().catch(()=>({}))
  if(!response.ok){
    const error=new Error(answer.error||'Serviço temporariamente indisponível.')
    error.status=response.status
    throw error
  }
  return answer
}
const putJson=(method,body)=>({method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
function updateSyncLabel(){
  $('#sync-label').textContent=sync?(conflict?'Revisar sincronização':dirty?'Sincronização pendente':'Sincronização ativa'):'Dispositivos e backup'
}
function queueSync(){
  clearTimeout(syncTimer)
  syncTimer=setTimeout(pushSync,420)
  updateSyncLabel()
}
async function pullSync(allowLocal=true){
  if(syncPulling || syncPending) return
  syncPulling=true
  const session=sessionVersion
  try {
    const result=await api('/api/state')
    if(session!==sessionVersion)return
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
  } finally {if(session===sessionVersion)syncPulling=false}
}
async function pushSync(){
  if(!dirty || !sync || !features.sync || conflict || syncPending || syncPulling || !navigator.onLine) return
  syncPending=true
  const session=sessionVersion
  const sent=data
  try{
    const result=await api('/api/state',putJson('PUT',{state:sent,revision}))
    if(session!==sessionVersion)return
    revision=result.revision
    dirty=data!==sent
    persist()
    if(dirty) queueSync()
  }catch(error){
    if(session!==sessionVersion)return
    if(error.status===409){
      conflict=true
      toast('Outro aparelho tem uma versão mais recente. Abra Dispositivos e backup.',true)
    }else toast('A cópia deste aparelho está salva. A sincronização segue pendente.',true)
  }finally{if(session===sessionVersion){syncPending=false;updateSyncLabel()}}
}
function googleAccess(message,button=''){
  const gate=$('#google-access')
  gate.hidden=false
  gate.querySelector('.hint').textContent=message
  gate.querySelector('.actions').innerHTML=button
}
async function openGoogleSession(user){
  const session=++sessionVersion
  googleReady=false
  delete document.documentElement.dataset.casaSession
  googleUser=user
  localKey=null
  data=empty()
  sync=dirty=conflict=syncPending=syncPulling=false
  revision=null
  clearTimeout(syncTimer)
  statusNote.hidden=true
  if(dialog.open)dialog.close()
  if(!user){
    googleAccess('Entre com a conta autorizada para acessar seus lançamentos.',action('google-sign-in','Entrar com Google','','primary'))
    return
  }
  googleAccess('Conferindo sua conta e carregando os lançamentos…')
  try{
    const status=await api('/api/status')
    if(session!==sessionVersion)return
    if(!status.sync)throw new Error('A sincronização está indisponível.')
    features=status
    statusReady=true
    localKey='casa-em-dia-google-v1:'+user.uid
    const stored=readLocal()
    data=validState(stored.data)?stored.data:empty()
    demo=false
    sync=!!stored.sync
    dirty=!!stored.dirty
    revision=stored.revision??null
    await pullSync()
    if(session!==sessionVersion)return
    googleReady=true
    document.documentElement.dataset.casaSession='ready'
    $('#google-access').hidden=true
    goto('dashboard')
  }catch(error){
    if(session!==sessionVersion)return
    googleAccess(error.message,action(error.status===403?'google-switch':'google-retry',error.status===403?'Trocar conta':'Tentar novamente','','primary'))
  }
}
async function loadGoogleLogin(){
  googleAccess('Carregando o login…')
  try{
    const [{googleLogin},response]=await Promise.all([import('/google-auth.js'),fetch('/api/google-config',{cache:'no-store'})])
    if(!response.ok)throw new Error('Configuração do Google indisponível.')
    googleClient=googleLogin(await response.json(),openGoogleSession)
  }catch{
    googleAccess('O login do Google está indisponível. Confira a conexão e tente novamente.',action('google-load','Tentar novamente','','primary'))
  }
}
async function init(){
  if(googleMode)return loadGoogleLogin()
  render()
  if(pagesMode)return
  try{
    features=await api('/api/status')
    statusReady=true
    if(sync&&features.sync) await pullSync()
  }catch{}
  render()
}
function sectionTitle(title,description,extra=''){
  return '<div class="panel-head"><div><h2>'+escape(title)+'</h2>'+(description?hint(description):'')+'</div>'+extra+'</div>'
}
function filters(extra='',showStatus=false){
  const current=visibleData()
  const periods=distinct([monthNow(),...current.entries.map(periodOf),...current.budgets.map(b=>b.month)]).reverse()
  if(!periods.includes(period)&&period!=='all') periods.push(period)
  const people=peopleIn(current)
  if(!people.includes(person)) person='all'
  const accounts=distinct(current.entries.map(e=>e.account).filter(Boolean))
  if(!accounts.includes(accountFilter)) accountFilter=''
  return '<div class="filter-line"><div class="filters"><label for="period">Período</label><select id="period">'+option('all','Todos os períodos',period)+periods.map(p=>option(p,monthLabel(p),period)).join('')+
    '</select><label for="person">Pessoa</label><select id="person">'+option('all','Toda a família',person)+people.map(p=>option(p,p,person)).join('')+'</select>'+
    (accounts.length?'<label for="account-filter">Conta</label><select id="account-filter">'+option('','Todas as contas',accountFilter)+accounts.map(v=>option(v,v,accountFilter)).join('')+'</select>':'')+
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
function overview(){
  const filtersMarkup=filters()
  const entries=scoped(), view=totals(entries)
  const all=visibleData().entries.filter(e=>(person==='all'||e.person===person)&&(!accountFilter||e.account===accountFilter))
  const plan=[
    ['Receitas previstas',view.plannedIncome],['Despesas previstas',view.plannedSpending],
    ['Reservas realizadas',view.reserved],['Reservas previstas',view.plannedReserved]
  ].filter(([,value])=>value)
  const planning=plan.length?'<article class="panel"><h2>Planejamento</h2><dl class="plan-totals">'+plan.map(([label,value])=>'<div><dt>'+label+'</dt><dd>'+format(value)+'</dd></div>').join('')+'</dl></article>':''
  return filtersMarkup+'<div class="cards">'+card('Receitas',view.income,'income','','Entradas do período')+
    card('Despesas',view.spending,'spend','expense','Gastos líquidos de estornos')+
    card('Saldo',view.balance,'wallet','balance','Receitas menos despesas realizadas')+'</div>'+planning+
    '<div class="dashboard-grid"><article class="panel">'+sectionTitle('Evolução mensal','Receitas e despesas em R$', '<div class="legend"><span><i></i>Receitas</span><span><i class="vs"></i>Despesas</span></div>')+chart(all)+
    '</article><article class="panel">'+sectionTitle('Despesas por categoria','Maiores gastos do período')+categoryBreakdown(view)+'</article></div><article class="panel">'+
    sectionTitle('Lançamentos recentes','',action('see-entries','Ver lançamentos','','small'))+entriesTable([...entries].sort(byLatest).slice(0,5))+'</article>'
}
function entriesPage(){
  const search='<div class="filters"><input id="search" type="search" placeholder="Buscar lançamentos" aria-label="Buscar lançamentos" value="'+escape(query)+'"></div>'
  const filtersMarkup=filters(search,true)
  const entries=scoped(true).sort(byLatest)
  const count=Math.max(1,Math.ceil(entries.length/30))
  pageNumber=Math.min(pageNumber,count)
  return filtersMarkup+'<article class="panel">'+sectionTitle('Lançamentos',entries.length+' encontrado'+(entries.length===1?'':'s'))+entriesTable(entries.slice((pageNumber-1)*30,pageNumber*30),true)+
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
  const count=features.bankCount??0
  const connections=count===1?'1 conexão cadastrada':count+' conexões cadastradas'
  const excelPanel='<article class="panel feature"><div class="panel-head"><span class="card-ico">'+icon('upload')+'</span><h2>Planilha Excel</h2></div>'+
    '<p>Traga os gastos da sua planilha ou baixe uma cópia com o painel profissional.</p><div class="actions">'+action('excel','Selecionar arquivo','upload','primary')+'</div>'+
    hint('Formatos .xlsx e .csv. A leitura da planilha é feita neste dispositivo.')+
    '<details><summary>Colunas compatíveis</summary><p class="hint">A planilha Controle_De_Gastos é reconhecida automaticamente. Para outras planilhas, use Data, Descrição e Valor. Tipo, Pessoa, Categoria e Conta são opcionais. Sem Tipo, deixe os valores das despesas negativos.</p></details></article>'
  const cardPanel='<article class="panel feature"><div class="panel-head"><span class="card-ico">'+icon('wallet')+'</span><h2>Extrato de cartão</h2></div>'+
    '<p>Importe compras do cartão e compare o extrato com os totais mensais da planilha.</p><div class="actions">'+
    action('card-statement','Importar extrato','upload','primary')+action('reconcile','Conciliar fatura')+'</div></article>'
  if(pagesMode)return '<div class="feature-grid">'+excelPanel+cardPanel+'</div>'
  return '<div class="feature-grid">'+excelPanel+cardPanel+
    '<article class="panel feature"><div class="panel-head"><span class="card-ico">'+icon('bank')+'</span><h2>Open Finance</h2>'+(count?'<span class="tag">'+connections+'</span>':'')+'</div>'+
    '<p>Vincule contas para importar seus lançamentos de bancos e cartões.</p>'+
    bankNoticeText(features.bankNotice)+
    (features.bankConnect?'<div class="actions">'+action('connect-bank',count?'Vincular outro banco':'Vincular conta','bank',features.bank?'':'primary')+'</div>':'')+
    (features.bank?'<form id="bank-form"><div class="form-grid"><label class="field">De<input type="date" name="from" required value="'+end.slice(0,7)+'-01"></label><label class="field">Até<input type="date" name="to" required value="'+end+'"></label></div><div class="actions"><button type="submit" class="btn primary">'+icon('download')+'Buscar lançamentos</button></div></form>':
      hint(features.bankConnect?'Vincule uma conta para consultar seus lançamentos.':statusReady?'Adicione as credenciais da Pluggy nos segredos do Site para habilitar a conexão.':'O servidor de integração não está disponível nesta sessão.'))+
    '<details><summary>Como vincular contas</summary><p class="hint">Escolha MeuPluggy na janela da Pluggy. Selecione e autorize um banco por vez. Para consultar o cadastro, abra Connected Items no Demo do seu aplicativo no painel da Pluggy.</p><p class="hint"><a href="https://docs.pluggy.ai/pt/docs/guides/meu-pluggy-personal-use" target="_blank" rel="noreferrer">Guia oficial do Meu Pluggy</a></p></details></article></div>'
}
function render(){
  if(googleMode&&!googleReady)return
  const names={dashboard:['Visão geral','Acompanhe o orçamento e os gastos da sua família.'],entries:['Lançamentos','Consulte e atualize as movimentações.'],budgets:['Orçamentos','Defina limites mensais de gasto.'],imports:['Importações','Adicione o histórico do Excel ou consulte suas contas bancárias.']}
  const buttons=page==='dashboard'?action('go-imports','Importar','upload')+action('new-entry','Novo lançamento','plus','primary'):
    page==='entries'?action('family','Familiares')+action('new-entry','Novo lançamento','plus','primary'):
      page==='budgets'?action('new-budget','Novo orçamento','plus','primary'):''
  header.innerHTML='<div><h1>'+names[page][0]+'</h1><p>'+names[page][1]+'</p></div><div class="actions">'+buttons+'</div>'
  const body={dashboard:overview,entries:entriesPage,budgets:budgetsPage,imports:importsPage}
  content.innerHTML=(demo&&page!=='imports'?'<div class="demo-strip"><span><strong>Dados de exemplo</strong> · Explore o painel com valores fictícios.</span>'+action('clear-demo','Usar meus dados','','small')+'</div>':'')+body[page]()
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
    '<datalist id="people-list">'+peopleOptions()+'</datalist>'+
    '<datalist id="category-list">'+budgetOptions('')+'</datalist>'+
    '<datalist id="account-list">'+accounts.map(v=>option(v)).join('')+'</datalist>'+
    '<input type="hidden" name="id" value="'+escape(current.id||'')+'"><p class="form-error" role="alert" tabindex="-1" hidden></p><div class="actions">'+(entry?'<button type="button" class="btn danger" data-action="delete-entry" data-id="'+escape(entry.id)+'">Excluir</button>':'')+
    '<button type="submit" data-action="save-entry" class="btn primary">Salvar lançamento</button></div></form>')
}
function familySettings(){
  const names=peopleIn(data).filter(name=>name!==household)
  modal('Familiares','<div class="dialog-body">'+hint('Cadastre quem usa os cartões. Ao lançar uma compra, selecione a pessoa e o cartão usados.')+
    (names.length?'<div class="family-list">'+names.map(name=>'<div><span>'+escape(name)+'</span>'+smallIcon('edit-person','Editar nome de '+name,'edit',name)+'</div>').join('')+'</div>':'')+
    '<div class="actions">'+action('edit-person','Adicionar familiar','plus','primary')+'</div></div>')
}
function editPerson(previous=''){
  modal(previous?'Editar nome':'Adicionar familiar','<form id="family-form" class="dialog-body" novalidate>'+
    '<label class="field">Nome<input name="person" maxlength="80" required value="'+escape(previous)+'"></label>'+
    '<input type="hidden" name="previous" value="'+escape(previous)+'">'+
    (previous?hint('O nome será atualizado também nos lançamentos já registrados para essa pessoa.'):'')+
    '<p class="form-error" role="alert" tabindex="-1" hidden></p><div class="actions">'+action('family','Voltar')+
    '<button type="submit" data-action="save-person" class="btn primary">Salvar nome</button></div></form>')
}
function savePerson(form){
  const {person:input,previous:original}=form.elements
  const name=input.value.trim().replace(/\s+/g,' '), previous=original.value
  if(!name||name.length>80)return formError(form,'Informe um nome de até 80 caracteres.','person')
  const names=peopleIn(data)
  if(normalize(name)==='all'||names.some(other=>other!==previous&&normalize(other)===normalize(name)))
    return formError(form,'Escolha um nome diferente dos já cadastrados.','person')
  if(previous&&(!names.includes(previous)||previous===household))return formError(form,'Este nome já mudou. Volte para a lista e confira.')
  const entries=previous?data.entries.map(entry=>{
    const next={...entry}
    if(entry.person===previous){
      next.person=name
      if(entry.source==='banco')next.overrides={...entry.overrides,person:name}
    }
    if(entry.reconciliation?.person===previous)next.reconciliation={...entry.reconciliation,person:name}
    return next
  }):data.entries
  const people=distinct([...data.people.filter(other=>other!==previous),name])
  if(!commit({...data,entries,people},message=>formError(form,message)))return
  if(person===previous)person=name
  render()
  familySettings()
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
  const statementFields=isStatement?hint('Use um arquivo por cartão e pessoa, com uma compra por linha e colunas Data, Descrição e Valor.')+
    '<div class="form-grid"><label class="field">Nome do cartão<input id="statement-account" maxlength="180" required></label>'+
    '<label class="field">Pessoa<input id="statement-person" list="statement-people" maxlength="80" value="Casa" required></label></div>'+
    '<datalist id="statement-people">'+peopleOptions()+'</datalist>'+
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
function settings(){
  const backupSection='<div class="actions">'+action('backup','Baixar backup protegido','download','primary')+action('restore','Restaurar backup','upload')+'</div>'
  if(pagesMode){
    modal('Dispositivos e backup','<div class="dialog-body">'+hint('Os dados desta edição ficam neste navegador. Use o backup protegido para restaurá-los em outro aparelho.')+
      backupSection+'<div class="divider">'+action('install','Instalar aplicativo','download')+'</div></div>')
    return
  }
  const available=features.sync
  const buttons=conflict?action('use-cloud','Usar versão sincronizada','','primary'):
    available?sync?action('sync-now','Sincronizar agora','cloud')+(googleMode?'':action('disable-sync','Desativar neste dispositivo')):
      action('enable-sync','Ativar sincronização','cloud','primary'):''
  modal('Dispositivos e backup','<div class="dialog-body"><h3>Sincronização</h3>'+
    hint(conflict?'Existe uma versão diferente na nuvem. Baixe um backup local antes de escolher a versão sincronizada.':
      sync?(googleMode?'Abra o mesmo endereço e entre com sua conta Google no outro aparelho.':'Ativa nesta conta. Abra o mesmo endereço no outro aparelho e ative a sincronização para acessar a cópia.'):
        'Ative para guardar seus lançamentos na sua conta e acessar os mesmos dados no celular e no PC.')+
    (buttons?'<div class="actions">'+buttons+'</div>':hint('Sincronização indisponível nesta sessão.'))+
    '<h3 class="divider">Backup de dados</h3>'+hint('Guarde seus dados em um arquivo para restaurar em outro aparelho.')+
    backupSection+
    '<div class="actions divider">'+action('install','Instalar aplicativo','download')+(googleMode?action('google-sign-out','Sair da conta'):
    '<a class="btn" href="/casa-em-dia-codigo.zip" download>'+icon('download')+'Baixar código-fonte</a>')+'</div></div>')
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
  if(!commit({...data,entries},message=>formError(form,message))) return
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
  modal('Vincular conta','<form id="bank-connect-form" class="dialog-body">'+
    hint('Selecione MeuPluggy na próxima janela e escolha o banco que deseja vincular. Cada autorização vale para um banco.')+
    '<label class="field">Identificar lançamentos de<input name="person" required maxlength="80" value="'+escape(household)+'"></label>'+
    '<div class="actions">'+(features.bankCount
      ?'<button type="submit" value="general" class="btn">Outros conectores</button><button type="submit" value="meu-pluggy" class="btn primary">Abrir MeuPluggy</button>'
      :'<button type="submit" value="general" class="btn primary">Abrir Pluggy Connect</button>')+'</div></form>')
}

async function openBankWidget(form,submitter){
  if(bankWidgetOpening) return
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
        const code=error?.code??error?.codeDescription
        const messages={
          CONNECT_EMBED_ORIGIN_NOT_ALLOWED:'Autorize o endereço deste Site nos domínios do Pluggy Connect.',
          ITEM_USER_ALREADY_EXISTS:'Esse banco já aparece no cadastro da Pluggy. Volte ao MeuPluggy e selecione outro banco.'
        }
        const message=Object.hasOwn(messages,code)?messages[code]:
          'A Pluggy não concluiu a autorização. Confira os bancos em Connected Items no painel da Pluggy.'
        toast(message,true)
      },
      onSuccess:async result=>{
        const id=result?.item?.id
        if(!id || saved.has(id)) return
        saved.add(id)
        try {
          const connection=await api('/api/bank/connections',putJson('POST',{itemId:id,person,mode}))
          features={...features,bank:true,bankCount:connection.count}
          render()
          toast('Conexão salva. Escolha o período para buscar os lançamentos.')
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
  if(googleMode&&!googleReady){
    if(button.dataset.action==='google-load')return loadGoogleLogin()
    if(button.dataset.action==='google-retry')return openGoogleSession(googleUser)
    if(!['google-sign-in','google-switch'].includes(button.dataset.action))return
    button.disabled=true
    try{
      if(button.dataset.action==='google-switch')await googleClient.signOut()
      else await googleClient.signIn()
    }catch(error){
      const message=error.code==='auth/unauthorized-domain'
        ?'Autorize o domínio deste endereço nas configurações do Firebase Authentication.'
        :'O Google não concluiu a entrada. Abra o endereço publicado em uma aba normal e permita a janela de login.'
      googleAccess(message,action('google-sign-in','Entrar com Google','','primary'))
    }finally{button.disabled=false}
    return
  }
  if(button.dataset.page){goto(button.dataset.page);return}
  const {action:name,id}=button.dataset
  switch(name){
    case 'go-imports':goto('imports');break
    case 'see-entries':goto('entries');break
    case 'new-entry':editEntry();break
    case 'save-entry':event.preventDefault();processEntry(button.form);break
    case 'family':familySettings();break
    case 'edit-person':editPerson(id);break
    case 'save-person':event.preventDefault();savePerson(button.form);break
    case 'new-budget':editBudget();break
    case 'edit-entry':if(demo){toast('Use seus dados para editar lançamentos.');break}editEntry(findEntry(id));break
    case 'edit-budget':if(demo){toast('Use seus dados para editar orçamentos.');break}editBudget(id);break
    case 'prev-page':pageNumber=Math.max(1,pageNumber-1);render();break
    case 'next-page':pageNumber++;render();break
    case 'clear-demo':clearDemo();break
    case 'close':dialog.close();break
    case 'install':install();break
    case 'settings':settings();break
    case 'google-sign-out':{
      button.disabled=true
      try{
        await pushSync()
        if(dirty||syncPending)throw new Error('Há alterações pendentes. Sincronize ou faça um backup antes de sair.')
        const key=localKey
        await googleClient.signOut()
        try{localStorage.removeItem(key)}catch{}
      }catch(error){toast(error.message,true)}
      finally{button.disabled=false}
      break
    }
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
      const paired=result.paired?result.paired+' compra(s) pareada(s) com lançamentos existentes.':''
      if(!commit({...base,entries:result.entries}))break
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
    case 'really-use-cloud':
      button.disabled=true
      try{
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
  if(form.id==='family-form')savePerson(form)
  if(form.id==='protect-backup-form'||form.id==='open-backup-form')await submitBackup(form)
  if(form.id==='budget-form')processBudget(form)
  if(form.id==='bank-connect-form')await openBankWidget(form,event.submitter)
  if(form.id==='reconcile-form')applyReconciliation(form)
  if(form.id==='bank-form'){
    const b=form.querySelector('button')
    const f=new FormData(form)
    b.disabled=true;b.textContent='Buscando lançamentos…'
    try{
      const result=await api('/api/bank/import',putJson('POST',{from:f.get('from'),to:f.get('to')}))
      const merged=mergeImportedEntries(data,result.entries)
      const changed=merged.added||merged.updated||merged.paired
      if(changed&&!commit({...data,entries:merged.entries})) return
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

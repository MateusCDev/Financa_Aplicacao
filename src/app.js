import {categories,household,empty,validState,money,normalize,today,monthLabel,periodOf,parseAmount,mergeEntries,totals} from './model.js'
import {inspectWorkbook,importEntries} from './legacy.js'
import {decorateWorkbook} from './workbook.js'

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
const githubPages=document.documentElement.dataset.host==='pages'
const localKey='casa-em-dia-v1'+(githubPages?':'+new URL('.',location.href).pathname:'')
const monthNow=()=>today().slice(0,7)
const signedAmount=e=>(e.type==='despesa'?'− ':e.type==='transferencia'?'':'+ ')+format(e.cents)
const typeLabel={receita:'Receita',despesa:'Despesa',transferencia:'Transferência',estorno:'Estorno'}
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
let features={sync:false,bank:false}, statusReady=false, syncPending=false, syncPulling=false, conflict=false, storageWarned=false
let page='dashboard', period=monthNow(), person='all', query='', pageNumber=1, budgetMonth=monthNow()
let installPrompt, imported, noticeTimer, syncTimer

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
  try{localStorage.setItem(localKey,JSON.stringify({data,demo,sync,dirty,revision}))}
  catch{
    if(!storageWarned){storageWarned=true;toast('O navegador não conseguiu salvar nesta sessão. Faça um backup para guardar os dados.',true)}
  }
}
function commit(next){
  if(!validState(next)){toast('O conjunto de dados ultrapassa o limite do aplicativo ou contém um campo inválido.',true);return false}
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
  if(githubPages)return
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
function filters(extra=''){
  const current=visibleData()
  const periods=distinct([monthNow(),...current.entries.map(periodOf),...current.budgets.map(b=>b.month)]).reverse()
  if(!periods.includes(period)&&period!=='all') periods.push(period)
  const people=distinct([household,...current.people,...current.entries.map(e=>e.person)])
  if(!people.includes(person)) person='all'
  return '<div class="filter-line"><div class="filters"><label for="period">Período</label><select id="period">'+option('all','Todos os períodos',period)+periods.map(p=>option(p,monthLabel(p),period)).join('')+
    '</select><label for="person">Pessoa</label><select id="person">'+option('all','Toda a família',person)+people.map(p=>option(p,p,person)).join('')+'</select></div>'+extra+'</div>'
}
function scoped(lookUp=false){
  const entries=visibleData().entries.filter(e=>(period==='all'||periodOf(e)===period)&&(person==='all'||e.person===person))
  return lookUp&&query?entries.filter(e=>normalize([e.description,e.person,e.account,e.category].join(' ')).includes(normalize(query))):entries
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
    (edit?'<th aria-label="Editar"></th>':'')+'</tr></thead><tbody>'+entries.map(e=>'<tr><td><strong>'+escape(e.description)+'</strong><small>'+escape([typeLabel[e.type],srcLabel[e.source],e.account].filter(Boolean).join(' · '))+'</small></td><td>'+escape(strDate(e))+'</td><td class="desktop-cell">'+escape(e.person)+'</td><td class="desktop-cell">'+escape(e.category)+'</td><td class="amount '+(e.type==='despesa'?'negative':e.type==='transferencia'?'':'positive')+'">'+signedAmount(e)+'</td>'+
    (edit?'<td><div class="row-actions">'+smallIcon('edit-entry','Editar lançamento','edit',e.id)+'</div></td>':'')+'</tr>').join('')+'</tbody></table></div>'
}
const byLatest=(a,b)=>periodOf(b).localeCompare(periodOf(a))||b.date.localeCompare(a.date)
function overview(){
  const entries=scoped(), view=totals(entries), all=visibleData().entries.filter(e=>person==='all'||e.person===person)
  return filters()+'<div class="cards">'+card('Receitas',view.income,'income','','Entradas do período')+
    card('Despesas',view.spending,'spend','expense','Gastos líquidos de estornos')+
    card('Saldo',view.balance,'wallet','balance','Receitas menos despesas')+'</div>'+
    '<div class="dashboard-grid"><article class="panel">'+sectionTitle('Evolução mensal','Receitas e despesas em R$', '<div class="legend"><span><i></i>Receitas</span><span><i class="vs"></i>Despesas</span></div>')+chart(all)+
    '</article><article class="panel">'+sectionTitle('Despesas por categoria','Maiores gastos do período')+categoryBreakdown(view)+'</article></div><article class="panel">'+
    sectionTitle('Lançamentos recentes','',action('see-entries','Ver lançamentos','','small'))+entriesTable([...entries].sort(byLatest).slice(0,5))+'</article>'
}
function entriesPage(){
  const entries=scoped(true).sort(byLatest)
  const count=Math.max(1,Math.ceil(entries.length/30))
  pageNumber=Math.min(pageNumber,count)
  const search='<div class="filters"><input id="search" type="search" placeholder="Buscar lançamentos" aria-label="Buscar lançamentos" value="'+escape(query)+'"></div>'
  return filters(search)+'<article class="panel">'+sectionTitle('Lançamentos',entries.length+' encontrado'+(entries.length===1?'':'s'))+entriesTable(entries.slice((pageNumber-1)*30,pageNumber*30),true)+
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
function importsPage(){
  const end=today()
  const bankPageNote='<article class="panel feature"><div class="panel-head"><span class="card-ico">'+icon('bank')+'</span><h2>Open Finance</h2></div><p>A conexão bancária precisa de um servidor configurado. Esta versão do GitHub Pages aceita lançamentos manuais e importação de arquivos.</p></article>'
  return '<div class="feature-grid"><article class="panel feature"><div class="panel-head"><span class="card-ico">'+icon('upload')+'</span><h2>Planilha Excel</h2></div>'+
    '<p>Traga os gastos da sua planilha ou baixe uma cópia com o painel profissional.</p><div class="actions">'+action('excel','Selecionar arquivo','upload','primary')+'</div>'+
    hint('Formatos .xlsx e .csv. A leitura da planilha é feita neste dispositivo.')+
    '<details><summary>Colunas compatíveis</summary><p class="hint">A planilha Controle_De_Gastos é reconhecida automaticamente. Para outras planilhas, use Data, Descrição e Valor. Tipo, Pessoa, Categoria e Conta são opcionais. Sem Tipo, deixe os valores das despesas negativos.</p></details></article>'+
    (githubPages?bankPageNote:'<article class="panel feature"><div class="panel-head"><span class="card-ico">'+icon('bank')+'</span><h2>Open Finance</h2>'+(features.bank?'<span class="tag">Configurado</span>':'')+'</div>'+
    '<p>Importe lançamentos de contas e cartões já autorizados no Meu Pluggy.</p>'+
    (features.bank?'<form id="bank-form"><div class="form-grid"><label class="field">De<input type="date" name="from" required value="'+end.slice(0,7)+'-01"></label><label class="field">Até<input type="date" name="to" required value="'+end+'"></label></div><div class="actions"><button type="submit" class="btn primary">'+icon('download')+'Buscar lançamentos</button></div></form>':
      hint(statusReady?'A integração precisa de configuração no servidor antes de consultar bancos reais.':'O servidor de integração não está disponível nesta sessão.'))+
    '<details><summary>Como ativar o Open Finance</summary><ol><li>Conecte as contas no <a href="https://meu.pluggy.ai/" target="_blank" rel="noreferrer">Meu Pluggy</a>.</li><li>Vincule a conexão a um aplicativo no painel da Pluggy e copie o ID da conexão.</li><li>Defina PLUGGY_CLIENT_ID, PLUGGY_CLIENT_SECRET e PLUGGY_ITEMS nos segredos deste Site. A última variável recebe uma lista JSON de objetos com id e person.</li></ol><p class="hint"><a href="https://docs.pluggy.ai/en/docs/guides/meu-pluggy-personal-use" target="_blank" rel="noreferrer">Guia oficial do Meu Pluggy</a></p></details></article>')+'</div>'
}
function render(){
  const names={dashboard:['Visão geral','Acompanhe o orçamento e os gastos da sua família.'],entries:['Lançamentos','Consulte e atualize as movimentações.'],budgets:['Orçamentos','Defina limites mensais de gasto.'],imports:['Importações','Adicione o histórico do Excel ou consulte suas contas bancárias.']}
  const buttons=page==='dashboard'?action('go-imports','Importar','upload')+action('new-entry','Novo lançamento','plus','primary'):
    page==='entries'?action('new-entry','Novo lançamento','plus','primary'):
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
  modal(entry?'Editar lançamento':'Novo lançamento','<form id="entry-form" class="dialog-body"><div class="form-grid"><label class="field full">Descrição<input name="description" required maxlength="250" value="'+escape(current.description)+'"></label>'+
    '<label class="field">Tipo<select name="type">'+Object.entries(typeLabel).map(([key,label])=>option(key,label,current.type||'despesa')).join('')+'</select></label>'+
    '<label class="field">Valor (R$)<input name="amount" required inputmode="decimal" value="'+(entry?(entry.cents/100).toFixed(2).replace('.',','):'')+'" placeholder="0,00"></label>'+
    '<label class="field">Data<input name="date" type="date" value="'+escape(entry?current.date:today())+'"'+(entry?'':' required')+'></label>'+
    '<label class="field">Pessoa<input name="person" required maxlength="80" list="people-list" value="'+escape(current.person||household)+'"></label>'+
    '<label class="field">Categoria<input name="category" required maxlength="80" list="category-list" value="'+escape(current.category||'')+'" placeholder="Ex. Alimentação"></label>'+
    '<label class="field">Conta ou cartão<input name="account" maxlength="180" value="'+escape(current.account||'')+'"></label></div>'+
    '<datalist id="people-list">'+distinct([household,...data.people,...data.entries.map(e=>e.person)]).map(v=>option(v)).join('')+'</datalist>'+
    '<datalist id="category-list">'+budgetOptions('')+'</datalist>'+
    '<input type="hidden" name="id" value="'+escape(current.id||'')+'"><div class="actions">'+(entry?'<button type="button" class="btn danger" data-action="delete-entry" data-id="'+escape(entry.id)+'">Excluir</button>':'')+
    '<button type="submit" class="btn primary">Salvar lançamento</button></div></form>')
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
function openExcel(){
  imported=null
  modal('Importar ou melhorar Excel','<div class="dialog-body"><label class="field">Arquivo do Excel ou CSV<input id="excel-file" type="file" accept=".xlsx,.csv" required></label>'+
    '<div id="import-preview" class="dialog-body">'+hint('Selecione a planilha para ver os lançamentos disponíveis.')+'</div></div>')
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
  if(githubPages){
    modal('Dispositivos e backup','<div class="dialog-body">'+hint('Esta versão guarda os dados neste navegador. Use o backup JSON para levar os lançamentos e os orçamentos a outro aparelho.')+
      '<div class="actions">'+action('backup','Baixar backup','download')+action('restore','Restaurar backup','upload')+'</div>'+
      '<div class="divider">'+action('install','Instalar aplicativo','download')+'</div></div>')
    return
  }
  const available=features.sync
  const buttons=conflict?action('use-cloud','Usar versão sincronizada','','primary'):
    available?sync?action('sync-now','Sincronizar agora','cloud')+action('disable-sync','Desativar neste dispositivo'):
      action('enable-sync','Ativar sincronização','cloud','primary'):''
  modal('Dispositivos e backup','<div class="dialog-body"><h3>Sincronização</h3>'+
    hint(conflict?'Existe uma versão diferente na nuvem. Baixe um backup local antes de escolher a versão sincronizada.':
      sync?'Ativa nesta conta. Abra o mesmo endereço no outro aparelho e ative a sincronização para acessar a cópia.':
        'Ative para guardar seus lançamentos na sua conta e acessar os mesmos dados no celular e no PC.')+
    (buttons?'<div class="actions">'+buttons+'</div>':hint('Sincronização indisponível nesta sessão.'))+
    '<h3 class="divider">Backup de dados</h3>'+hint('Use o arquivo JSON para guardar uma cópia ou transferir os dados manualmente.')+
    '<div class="actions">'+action('backup','Baixar backup','download')+action('restore','Restaurar backup','upload')+'</div>'+
    '<div class="actions divider">'+action('install','Instalar aplicativo','download')+'<a class="btn" href="/casa-em-dia-codigo.zip" download>'+icon('download')+'Baixar código-fonte</a></div></div>')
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
function processEntry(form){
  const f=new FormData(form)
  const id=f.get('id'), existing=id&&data.entries.find(e=>e.id===id)
  const fields={description:f.get('description').trim(),cents:parseAmount(f.get('amount')),date:f.get('date'),
    category:f.get('category').trim(),type:f.get('type'),person:f.get('person').trim(),account:f.get('account').trim()}
  if(!fields.cents||!fields.description||!fields.category||!fields.person){toast('Preencha os campos e informe um valor maior que zero.',true);return}
  const e={...existing,...fields,id:existing?existing.id:crypto.randomUUID(),source:existing?.source||'manual'}
  if(existing?.source==='banco') e.overrides=Object.fromEntries(Object.entries(fields).filter(([k,v])=>existing[k]!==v||Object.hasOwn(existing.overrides??{},k)))
  if(e.date && e.date!==existing?.date) delete e.legacyMonth
  const entries=existing?data.entries.map(item=>item.id===e.id?e:item):[...data.entries,e]
  if(!commit({...data,entries})) return
  person='all'
  period=periodOf(e)
  dialog.close()
  render()
  toast('Lançamento salvo.')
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
async function onClick(event){
  const button=event.target.closest('button')
  if(!button)return
  if(button.dataset.page){goto(button.dataset.page);return}
  const {action:name,id}=button.dataset
  switch(name){
    case 'go-imports':goto('imports');break
    case 'see-entries':goto('entries');break
    case 'new-entry':editEntry();break
    case 'new-budget':editBudget();break
    case 'edit-entry':if(demo){toast('Use seus dados para editar lançamentos.');break}editEntry(findEntry(id));break
    case 'edit-budget':if(demo){toast('Use seus dados para editar orçamentos.');break}editBudget(id);break
    case 'prev-page':pageNumber=Math.max(1,pageNumber-1);render();break
    case 'next-page':pageNumber++;render();break
    case 'clear-demo':clearDemo();break
    case 'close':dialog.close();break
    case 'install':install();break
    case 'settings':settings();break
    case 'excel':openExcel();break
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
      const records=importEntries(imported.parsed,year)
      const base={...data,entries:data.entries.map(e=>e.source==='excel'&&e.legacyMonth&&!e.date&&year&&records.entries.some(item=>item.id===e.id)?
        {...e,date:year+'-'+String(e.legacyMonth).padStart(2,'0')+'-01'}:e)}
      const result=mergeEntries(base,records.entries)
      if(!commit({...base,entries:result.entries}))break
      period='all';person='all';query=''
      dialog.close();goto('entries')
      toast(result.added?result.added+' lançamento(s) importado(s).':'O arquivo não contém novos lançamentos.')
      break
    }
    case 'delete-entry':
      modal('Excluir lançamento?','<div class="dialog-body">'+hint('Este lançamento será removido da sua lista.')+
        '<div class="actions"><button type="button" class="btn danger" data-action="really-delete-entry" data-id="'+escape(id)+'">Excluir lançamento</button></div></div>')
      break
    case 'really-delete-entry':
      if(commit({...data,entries:data.entries.filter(e=>e.id!==id),removed:[...new Set([...(data.removed??[]),id])]})){
        dialog.close();render();toast('Lançamento excluído.')
      }
      break
    case 'delete-budget':
      if(commit({...data,budgets:data.budgets.filter(b=>b.month!==budgetMonth||b.category!==id)})){
        dialog.close();render();toast('Limite removido.')
      }
      break
    case 'backup':saveFile(JSON.stringify(data,null,2),'Casa_Em_Dia_'+today()+'.json','application/json');break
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
        '<div class="actions">'+action('backup','Baixar backup')+action('really-use-cloud','Carregar versão da nuvem','','primary')+'</div></div>')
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
document.addEventListener('submit',async event=>{
  event.preventDefault()
  const form=event.target
  if(form.id==='entry-form')processEntry(form)
  if(form.id==='budget-form')processBudget(form)
  if(form.id==='bank-form'){
    const b=form.querySelector('button')
    const f=new FormData(form)
    b.disabled=true;b.textContent='Buscando lançamentos…'
    try{
      const result=await api('/api/bank/import',putJson('POST',{from:f.get('from'),to:f.get('to')}))
      const merged=mergeEntries(data,result.entries)
      if((merged.added||merged.updated)&&!commit({...data,entries:merged.entries})) return
      const status=[merged.added+' novo(s), '+merged.updated+' atualizado(s).',
        result.pending.length?'Conexões pendentes: '+result.pending.join(', ')+'.':'',result.currencies?'Outras moedas foram ignoradas.':''].filter(Boolean).join(' ')
      if(merged.added||merged.updated) {period='all';person='all';goto('entries')}
      toast(status)
    }catch(e){toast(e.message,true)}
    finally{if(form.isConnected){b.disabled=false;b.innerHTML=icon('download')+'Buscar lançamentos'}}
  }
})
document.addEventListener('change',async event=>{
  const e=event.target
  if(e.id==='period'){period=e.value;pageNumber=1;render()}
  if(e.id==='person'){person=e.value;pageNumber=1;render()}
  if(e.id==='budget-month'&&e.value){budgetMonth=e.value;render()}
  if(e.id==='excel-file'&&e.files[0]){
    const file=e.files[0]
    imported=null
    $('#import-preview').innerHTML=hint('Lendo arquivo…')
    try{
      if(file.size>15_000_000)throw new Error('O arquivo precisa ter até 15 MB.')
      const bytes=new Uint8Array(await file.arrayBuffer())
      const parsed=inspectWorkbook(bytes)
      const result=importEntries(parsed)
      if(!e.isConnected)return
      imported={bytes,parsed,result}
      excelPreview()
    }catch(error){if(e.isConnected)$('#import-preview').innerHTML=hint(error.message)}
  }
  if(e.id==='restore-file'&&e.files[0]){
    try{
      if(e.files[0].size>4_000_000)throw new Error('O backup precisa ter até 4 MB.')
      const restored=JSON.parse(await e.files[0].text())
      if(!validState(restored))throw new Error('O arquivo não é um backup válido do Casa em Dia.')
      const merged=mergeEntries(data,restored.entries)
      const budgets=new Map(restored.budgets.map(b=>[b.month+'|'+b.category,b]))
      for(const b of data.budgets)budgets.set(b.month+'|'+b.category,b)
      if(commit({...data,entries:merged.entries,budgets:[...budgets.values()],people:distinct([...data.people,...restored.people])})){
        period='all';dialog.close();render();toast('Backup mesclado com os dados deste aparelho.')
      }
    }catch(error){toast(error.message,true)}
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
if('serviceWorker' in navigator)navigator.serviceWorker.register(githubPages?'./sw.js':'/sw.js').catch(()=>{})
init()

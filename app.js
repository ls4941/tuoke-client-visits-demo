'use strict';
const $ = id => document.getElementById(id);
const screen = $('screen');
const dialog = $('dialog');
const actorPicker = $('actor');
const labels = {planned:'待打卡',checked:'待补齐资料',pending:'待补录审核',returned:'补录已退回',done:'已提交',withdrawn:'已撤回',void:'已撤销'};
const navigation = {home:['▦','工作台'],visits:['≡','拜访记录'],flow:['↗','我的客户流'],review:['✓','补录审核'],customers:['◇','客户名单'],map:['⌖','客户地图'],reports:['⇩','统计导出'],accounts:['♙','模拟账号'],hr:['▤','人事管理'],reminders:['◉','待办提醒']};
const flowLabels={booking:'待完成拜访',waiting:'待跟进',continue:'已安排下次跟进',stop:'已结束合作',inactive:'暂无有效拜访'};
let actor = 'U06';
const mode='demo';
const desktopMode = location.protocol === 'http:' && location.hostname === '127.0.0.1' && new URLSearchParams(location.search).has('desktop');
let state;
let page = 'home';
let visitStatusFilter = '';
let toastTimer;
const fmt = value => value ? new Date(value).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}) : '—';
const clock = value => {
  const parts = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',dateStyle:'short',timeStyle:'short'}).formatToParts(new Date(value));
  const values = Object.fromEntries(parts.map(part=>[part.type,part.value]));
  return values.year+'-'+values.month+'-'+values.day+'T'+values.hour+':'+values.minute;
};
const asIso = value => value ? new Date(value+':00+08:00').toISOString() : '';
const clean = value => String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const person = id => state.employees.find(employee=>employee.id===id);
const who = id => person(id)?.name ?? '—';
const button = (label,style='secondary',action='',id='') => '<button type="button" class="'+style+'" data-action="'+action+'" data-id="'+clean(id)+'">'+clean(label)+'</button>';
const option = (value,label,selected=false) => '<option value="'+clean(value)+'"'+(selected?' selected':'')+'>'+clean(label)+'</option>';
const tag = key => '<span class="tag '+key+'">'+labels[key]+'</span>';
const byId = id => state.visits.find(visit=>visit.id===id);
const kindName = kind => kind==='old'?'老客户':'新客户';
const shortId = visit => visit.id.slice(0,8).toUpperCase();
function notify(message,isError=false) {
  const toast=$('toast');
  toast.hidden=false;
  toast.classList.toggle('bad',isError);
  toast.textContent=message;
  clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>toast.hidden=true,4300);
}
function difference(offset) {
  if (offset===undefined) return '—';
  const total=Math.floor(Math.abs(offset)/60000);
  if (total===0) return '相差不足 1 分钟';
  return (offset<0?'提前 ':'迟到 ')+(total>=60?Math.floor(total/60)+' 小时 ':'')+total%60+' 分钟';
}
async function api(path,body,raw=false) {
  const headers=mode==='real'?{'x-visit-mode':'real'}:{'x-demo-employee':actor};
  const request={headers};
  if (body!==undefined) {
    request.method='POST';
    if (body instanceof FormData) request.body=body;
    else {
      headers['content-type']='application/json';
      request.body=JSON.stringify(body);
    }
  }
  const response=await demoApi.request(path,request);
  if (!response.ok) {
    const failure=await response.json().catch(()=>({}));
    throw new Error(failure.error??'请求未成功，请稍后重试。');
  }
  return raw?response:response.json();
}
async function refresh() {
  const next=await api('/api/state');
  state=next;
  actor=state.me.id;
  loadPersonalTheme(actor,mode==='real');
  actorPicker.innerHTML=(mode==='real'?[state.me]:state.employees).map(employee=>option(employee.id,employee.name+' · '+employee.dept,employee.id===actor)).join('');
  actorPicker.disabled=mode==='real';
  actorPicker.previousElementSibling.textContent=mode==='real'?'员工账号':'模拟身份';
  document.querySelector('.sidebar-note').textContent=mode==='real'?'员工业务空间':'离线演示 · 刷新恢复初始数据';
  render();
}
function pageHeader(title,subtitle,actions='') {
  return '<div class="page-title"><div><h1>'+title+'</h1><p class="muted">'+subtitle+'</p></div>'+actions+'</div>';
}
let visitDraftDB;
function draftDatabase() {
  if(!visitDraftDB)visitDraftDB=new Promise((resolve,reject)=>{
    const request=indexedDB.open('tuoke-visit-drafts',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('drafts');
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
  return visitDraftDB;
}
async function draftTransaction(key,operation,value) {
  const db=await draftDatabase();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('drafts',operation==='get'?'readonly':'readwrite');
    const store=tx.objectStore('drafts');
    const request=operation==='put'?store.put(value,key):operation==='delete'?store.delete(key):store.get(key);
    tx.oncomplete=()=>resolve(request.result);
    tx.onabort=()=>reject(tx.error);
    tx.onerror=()=>reject(tx.error);
  });
}
function bindVisitDraft(form,scope,applyExtras,readExtras) {
  const key=(typeof mode==='string'?mode:'offline')+':'+actor+':'+scope;
  const status=document.createElement('p');
  status.className='draft-status';
  status.setAttribute('role','status');
  form.prepend(status);
  let touched=false;
  let queue=Promise.resolve();
  const save=()=>{
    touched=true;
    const fields=[...new FormData(form)].filter(([,value])=>typeof value==='string');
    const value={fields,extras:readExtras?.()};
    queue=queue.catch(()=>{}).then(()=>draftTransaction(key,'put',value));
    queue.then(()=>{status.textContent='草稿已保存在此设备';},()=>{status.textContent='此设备无法保存草稿，表单仍可提交。';});
    return queue;
  };
  const ready=draftTransaction(key,'get').then(draft=>{
    if(!form.isConnected||!draft||touched)return;
    const values=new Map();
    for(const [name,value] of draft.fields) {
      if(!values.has(name))values.set(name,[]);
      values.get(name).push(value);
    }
    for(const control of form.elements) {
      if(!control.name||['file','submit','button'].includes(control.type))continue;
      if(control.type==='checkbox')control.checked=values.get(control.name)?.includes(control.value)??false;
      else if(values.has(control.name))control.value=values.get(control.name)[0];
    }
    applyExtras?.(draft.extras);
    status.textContent='已恢复此设备上的草稿';
  }).catch(()=>{status.textContent='此设备无法恢复草稿，表单仍可提交。';});
  form.addEventListener('input',save);
  form.addEventListener('change',save);
  return {ready,save,async clear(){
    form.removeEventListener('input',save);
    form.removeEventListener('change',save);
    await queue.catch(()=>{});
    await draftTransaction(key,'delete').catch(()=>{});
  }};
}
function customerSuggestions() {
  const key=(name,address)=>String(name??'').trim().toLowerCase()+'\n'+String(address??'').trim().toLowerCase();
  const fromVisits=new Map();
  const completed=state.visits.filter(visit=>visit.status==='done').sort((a,b)=>
    (b.submittedAt??b.review?.decided??b.check?.at??b.created??'').localeCompare(a.submittedAt??a.review?.decided??a.check?.at??a.created??''));
  for(const {plan} of completed){
    const customerKey=key(plan.name,plan.address);
    if(!fromVisits.has(customerKey)){
      const {name,address,contact,contactPhone,cooperation}=plan;
      fromVisits.set(customerKey,{name,address,kind:'old',contact,contactPhone,cooperation});
    }
  }
  for(const customer of state.customers){
    const customerKey=key(customer.name,customer.address);
    const previous=fromVisits.get(customerKey);
    fromVisits.set(customerKey,previous?{...customer,...previous}:customer);
  }
  const rows=[...fromVisits.values()];
  const names=new Map();
  for(const row of rows)names.set(row.name,(names.get(row.name)??0)+1);
  return rows.map(row=>({...row,match:names.get(row.name)>1?row.name+' · '+row.address:row.name}));
}

function visitTable(visits,emptyText='登记后，这里会显示客户、约定时间和拜访进度。') {
  if (!visits.length) return '<div class="empty"><strong>暂无匹配记录</strong>'+clean(emptyText)+'</div>';
  return '<div class="table-wrap"><table class="visit-table"><thead><tr><th>客户</th><th>约定时间（北京时间）</th><th>发起人</th><th>部门</th><th>状态</th><th>操作</th></tr></thead><tbody>'+
    visits.map(visit=>'<tr><td><strong>'+clean(visit.plan.name)+'</strong><span class="visit-contact">'+
      clean([visit.plan.contact,visit.plan.contactPhone].filter(Boolean).join(' · ')||kindName(visit.plan.kind))+'</span></td><td>'+
      clean(fmt(visit.plan.appointment))+'</td><td>'+clean(who(visit.owner))+'</td><td>'+clean(visit.dept)+'</td><td>'+ (checkInOverdue(visit)?'<span class="tag overdue">已过约定时间</span>':tag(visit.status))+'</td><td>'+
      button('查看','secondary','detail',visit.id)+'</td></tr>').join('')+'</tbody></table></div>';
}
function home() {
  return '<div class="dashboard">'+pageHeader('拜访工作台',clean(state.me.dept)+' · '+clean(state.me.role),button('＋ 登记拜访','primary','new'))+
    homeTaskCards()+
    '<section class="card"><div class="section-title"><h2>最近拜访</h2>'+button('全部记录','quiet','go','visits')+'</div>'+
    visitTable(state.visits.slice(0,7))+'<div class="dashboard-links">'+button('我的客户流','quiet','go','flow')+((typeof mode!=='undefined'&&mode==='demo'||state.localPreview)?button('用示例客户登记','quiet','sample'):'')+'</div></section></div>';
}
function render() {
  const pages=Object.keys(navigation).filter(key=>{
    if (key==='hr') return canDemoHr(actor); if(key==='accounts') return false;
    if (key==='reminders') return state.canRemind;
    if (key==='reports') return state.canExport;
    return true;
  });
  if (!pages.includes(page)) page='home';
  $('nav').innerHTML=pages.map(key=>'<button type="button" class="nav-btn" data-action="go" data-id="'+key+'"'+(page===key?' aria-current="page"':'')+'><span class="nav-icon" aria-hidden="true">'+navigation[key][0]+'</span>'+navigation[key][1]+
    (['visits','flow'].includes(key)?'<span class="todo-count" data-todo-count="'+key+'" hidden></span>':'')+'</button>').join('');
  refreshTodoIndicators();
  $('breadcrumb').textContent=navigation[page][1];
  screen.setAttribute('aria-busy','false');
  if (page==='home') screen.innerHTML=home();
  if (page==='visits') {
    screen.innerHTML=pageHeader('拜访记录','查看自己发起、参与或有权限管理的拜访。',button('＋ 登记拜访','primary','new'))+
      '<section class="card"><div class="toolbar"><input id="search" placeholder="搜索客户或发起人" aria-label="搜索记录"><select id="status" aria-label="按记录状态筛选">'+
      option('','全部状态',visitStatusFilter==='')+option('my-planned','我发起的待打卡',visitStatusFilter==='my-planned')+
      Object.entries(labels).map(([key,label])=>option(key,label,visitStatusFilter===key)).join('')+'</select></div><div id="visit-results"></div></section>';
    const apply=()=>{
      const keyword=$('search').value.trim().toLowerCase();
      const status=$('status').value;
      const matches=state.visits.filter(visit=>status==='my-planned'?isMyPendingCheckIn(visit):!status||status===visit.status);
      $('visit-results').innerHTML=visitTable((['my-planned','planned'].includes(status)?sortPendingCheckIns(matches):matches).filter(visit=>(visit.plan.name+' '+who(visit.owner)).toLowerCase().includes(keyword)),
        status==='my-planned'?'当前没有你发起的待打卡拜访。':undefined);
    };
    $('search').addEventListener('input',apply);
    $('status').addEventListener('change',event=>{
      visitStatusFilter=event.target.value;
      apply();
    });
    apply();
  }
  if (page==='review') screen.innerHTML=pageHeader('补录审核','待处理的申请会按部门及直属上级关系分派。')+
    '<section class="card">'+visitTable(state.visits.filter(visit=>visit.canReview),'待你处理的申请会出现在这里。')+'</section>';
  if (page==='flow') flowPage();
  if (page==='customers') customerPage();
  if (page==='map') showCustomerMap();
  if (page==='reports') reportsPage();
  if (page==='accounts') accountsPage();
  if (page==='hr') hrPage().catch(error=>notify(error.message,true));
  if (page==='reminders') reminderPage().catch(error=>notify(error.message,true));
}
function flowPage() {
  screen.innerHTML=pageHeader('我的客户流','仅显示由你发起的拜访。同一客户归在一条客户流，可查看历次拜访。')+
    '<section class="card"><div class="toolbar flow-toolbar"><input id="flow-search" placeholder="搜索客户名称或地址" aria-label="搜索我的客户">'+
    '<select id="flow-stage" aria-label="筛选客户流状态">'+option('','全部状态')+option('actionable','当前待跟进')+
    Object.entries(flowLabels).map(([value,label])=>option(value,label)).join('')+'</select></div><div id="flow-results"></div></section>';
  const apply=()=>{
    const keyword=$('flow-search').value.trim().toLowerCase();
    const stage=$('flow-stage').value;
    const filtered=state.flow.filter(customer=>(!stage || (stage==='actionable'?needsFollowup(customer):customer.stage===stage)) &&
      (customer.name+' '+customer.address).toLowerCase().includes(keyword));
    $('flow-results').innerHTML=filtered.length?'<div class="flow-list">'+filtered.map(flowCard).join('')+'</div>':
      '<div class="empty"><strong>暂无匹配客户</strong>你发起拜访后，客户会出现在这里。</div>';
  };
  $('flow-search').addEventListener('input',apply);
  $('flow-stage').addEventListener('change',apply);
  apply();
}
function flowCard(customer) {
  const primary=customer.stage==='waiting' ? button('结束本次待跟进','primary','flowFinish',customer.id) :
    customer.stage==='continue' ? button('发起下一次拜访','primary','flowNext',customer.id) : '';
  const nextDate=customer.stage==='continue'?'<p class="flow-date">下次跟进 '+clean(customer.next)+'</p>':'';
  return '<article class="flow-card"><div class="flow-card-head"><div><h3>'+clean(customer.name)+'</h3><p class="help">'+
    kindName(customer.kind)+' · '+clean(customer.address)+'</p></div><span class="tag flow-'+customer.stage+'">'+flowLabels[customer.stage]+'</span></div>'+
    nextDate+'<div class="button-row">'+primary+button('查看客户流（'+customer.records.length+'）','secondary','flowDetail',customer.id)+'</div></article>';
}
function flowDetail(customer) {
  const rows=customer.records.map(record=>{
    const resolution=record.resolution;
    const previous=record.legacy;
    return '<li><div class="flow-record-head"><strong>'+clean(fmt(record.appointment))+'</strong> '+tag(record.status)+'</div>'+
      (record.arrived?'<p class="help">实际到访 '+clean(fmt(record.arrived))+'</p>':'')+
      (resolution?'<p><strong>'+flowLabels[resolution.decision]+'：</strong>'+clean(resolution.outcome)+'</p>'+
        (resolution.next_date?'<p class="help">下次跟进 '+clean(resolution.next_date)+'</p>':'')+
        '<p class="help">记录于 '+clean(fmt(resolution.completed_at))+'</p>':
      previous && (previous.outcome || previous.next)?'<p class="help">原有跟进备注 '+clean(previous.outcome||'')+
        (previous.next?' · 原定跟进 '+clean(previous.next):'')+'</p>':'')+
      button('查看对应拜访','quiet','detail',record.id)+'</li>';
  }).join('');
  show(customer.name,'<div class="stack"><p><span class="tag flow-'+customer.stage+'">'+flowLabels[customer.stage]+'</span></p>'+
    '<p class="muted">'+clean(customer.address)+'</p><ol class="history">'+rows+'</ol><div class="button-row">'+
    (customer.stage==='waiting'?button('结束本次待跟进','primary','flowFinish',customer.id):'')+
    (customer.stage==='continue'?button('发起下一次拜访','primary','flowNext',customer.id):'')+'</div></div>');
}
function finishFlow(customer) {
  const previous=customer.records.find(record=>record.id===customer.actionVisit)?.legacy;
  show('结束本次待跟进','<form><p class="notice">'+clean(customer.name)+'</p>'+
    '<label>后续安排<select name="decision">'+option('','请选择')+option('continue','继续跟进')+option('stop','结束合作')+'</select></label>'+
    '<label>拜访结果及原因<textarea name="outcome" maxlength="500" required placeholder="例如：客户想看报价，约下周回访">'+clean(previous?.outcome)+'</textarea></label>'+
    '<label id="next-date-field" hidden>下次跟进日期<input name="next" type="date" value="'+clean(previous?.next)+'"></label></form>');
  const form=dialog.querySelector('form');
  form.elements.decision.required=true;
  form.elements.decision.addEventListener('change',()=>{
    const needsDate=form.elements.decision.value==='continue';
    $('next-date-field').hidden=!needsDate;
    form.elements.next.required=needsDate;
  });
  submit('保存跟进结果',async data=>{
    const input=Object.fromEntries(data);
    await api('/api/flow/'+customer.actionVisit+'/finish',input);
    await changed(input.decision==='continue'?'已安排下次跟进。':'已记录合作结束。');
  });
}
function customerPage() {
  screen.innerHTML=pageHeader('客户名单','手动新增客户，登记时可以在名单中搜索并带出地址。',button('＋ 新增客户','primary','newCustomer'))+
    '<section class="card"><div class="toolbar"><input id="customer-search" placeholder="搜索客户名称或地址" aria-label="搜索客户"></div><div id="customer-results"></div></section>';
  const apply=()=>{
    const keyword=$('customer-search').value.trim().toLowerCase();
    const rows=state.customers.filter(customer=>(customer.name+' '+customer.address).toLowerCase().includes(keyword));
    $('customer-results').innerHTML=rows.length?'<div class="table-wrap"><table><thead><tr><th>客户名称</th><th>类型</th><th>地址</th><th></th></tr></thead><tbody>'+
      rows.map(row=>'<tr><td>'+clean(row.name)+'</td><td>'+kindName(row.kind)+'</td><td>'+clean(row.address)+'</td><td>'+button('登记拜访','secondary','fromCustomer',row.id)+'</td></tr>').join('')+'</tbody></table></div>':
      '<div class="empty"><strong>暂无匹配客户</strong>可以从右上角新增。</div>';
  };
  $('customer-search').addEventListener('input',apply);
  apply();
}
function reportsPage() {
  const departments=[...new Set(state.employees.map(employee=>employee.dept))];
  screen.innerHTML=pageHeader('统计导出','全公司拜访明细与人员统计。默认按实际到访日期筛选，无到访记录时使用最新约定日期。')+
    '<div class="card"><form id="report-form"><div class="form-grid"><label>起始日期<input type="date" name="from"></label><label>截止日期<input type="date" name="to"></label>'+
    '<label>部门<select name="department">'+option('','全部部门')+departments.map(dept=>option(dept,dept)).join('')+'</select></label>'+
    '<label>人员<select name="employee">'+option('','全部人员')+state.employees.map(employee=>option(employee.id,employee.name)).join('')+'</select></label>'+
    '<label>客户类型<select name="kind">'+option('','全部类型')+option('new','新客户')+option('old','老客户')+'</select></label>'+
    '<label>状态<select name="status">'+option('','全部状态')+Object.entries(labels).map(([key,label])=>option(key,label)).join('')+'</select></label></div>'+
    '<p class="notice" id="report-preview">可先看数量，再决定是否下载。Excel 含拜访明细、独立照片列和人员统计。</p>'+
    '<div class="button-row">'+button('预览统计数量','secondary','previewExport')+button('下载 Excel','primary','download')+'</div></form></div>';
  $('report-form').addEventListener('submit',event=>event.preventDefault());
}
function accountsPage() {
  screen.innerHTML=pageHeader('模拟员工账号',state.employees.length+' 个账号 · 模拟身份可通过顶部切换。')+
    '<section class="card"><div class="toolbar">'+button('验证一次性凭证','secondary','redeem')+'</div><div class="table-wrap"><table><thead><tr><th>编号</th><th>姓名</th><th>部门</th><th>角色</th><th>操作</th></tr></thead>'+
    '<tbody>'+state.employees.map(employee=>'<tr><td>'+employee.id+'</td><td>'+clean(employee.name)+'</td><td>'+clean(employee.dept)+'</td><td>'+clean(employee.role)+'</td><td>'+
    button(employee.id==='U01' && actor!=='U01'?'发起恢复':'模拟重置','secondary','reset',employee.id)+'</td></tr>').join('')+'</tbody></table></div></section>';
}
function show(title,body) {
  $('dialog-body').innerHTML='<div class="dialog-header"><h2>'+clean(title)+'</h2><button type="button" class="quiet" data-action="close" aria-label="关闭">×</button></div>'+body;
  if (!dialog.open) dialog.showModal();
}
function submit(label,handler) {
  const form=dialog.querySelector('form');
  const footer=document.createElement('div');
  footer.className='button-row';
  footer.innerHTML='<button type="submit" class="primary">'+clean(label)+'</button>'+button('取消','quiet','close')+'<span class="error" role="alert"></span>';
  form.append(footer);
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    const control=footer.querySelector('[type=submit]');
    control.disabled=true;
    try {await handler(new FormData(form),form);}
    catch(error) {footer.querySelector('.error').textContent=error.message;}
    finally {control.disabled=false;}
  });
}
async function changed(message) {
  await refresh();
  dialog.close();
  notify(message);
}
function customerFields(values={},nameLabel='客户名称') {
  return '<label>'+nameLabel+'<input required name="name" maxlength="100" value="'+clean(values.name)+'"></label>'+
    '<label>客户类型<select name="kind">'+option('new','新客户',values.kind!=='old')+option('old','老客户',values.kind==='old')+'</select></label>'+
    '<label class="wide">客户地址<input required name="address" maxlength="300" value="'+clean(values.address)+'"></label>';
}
function displayTeam(selected=[]) {
  return state.employees.filter(employee=>employee.id!==actor).map(employee=>'<label data-person="'+clean((employee.name+' '+employee.dept).toLowerCase())+'"><input name="team" type="checkbox" value="'+employee.id+'"'+(selected.includes(employee.id)?' checked':'')+
    '><span>'+clean(employee.name)+' <small>'+clean(employee.dept)+'</small></span></label>').join('');
}
function register(customer={},previous=null) {
  const suggestions=customerSuggestions();
  const recent=suggestions.find(row=>row.name===customer.name&&row.address===customer.address);
  const values=previous?.plan??{...recent,...customer};
  show(previous?'重新登记拜访':'登记拜访','<form><div class="notice">发起人 '+clean(state.me.name)+' · '+clean(state.me.dept)+'</div>'+
    '<label>从名单匹配客户<input id="match-customer" list="customer-matches" placeholder="输入客户名称，可手动填写下方资料"><datalist id="customer-matches">'+suggestions.map(row=>option(row.match,row.address)).join('')+'</datalist></label>'+
    '<div class="form-grid">'+customerFields(values,'拜访客户公司名称')+
    '<label>客户联系人<input required name="contact" maxlength="80" value="'+clean(values.contact)+'"></label>'+
    '<label>客户联系电话<input type="tel" name="contactPhone" autocomplete="off" maxlength="50" value="'+clean(values.contactPhone)+'"></label>'+
    '<label>是否已合作<select required name="cooperation">'+option('','请选择',!values.cooperation)+
    option('yes','已合作',values.cooperation==='yes')+option('no','未合作',values.cooperation==='no')+'</select></label>'+
    '<label class="wide">约定时间（北京时间）'+
    (values.suggestedDate?'<span class="help">客户流的跟进日期为 '+clean(values.suggestedDate)+'，请填写与客户确认的具体时间。</span>':'')+
    '<input type="datetime-local" name="appointment" required value="'+(values.suggestedDate?'':clock(values.appointment??Date.now()))+'"></label></div>'+
    '<div><label>添加同行人<input id="team-search" placeholder="按姓名或部门筛选，可选择多个"></label><div class="person-picker" id="team">'+displayTeam(previous?.team)+'</div></div></form>');
  const form=dialog.querySelector('form');
  $('match-customer').addEventListener('input',event=>{
    const customer=suggestions.find(row=>row.match===event.target.value);
    if(customer){
      for(const key of ['name','address','kind','contact','contactPhone','cooperation']){
        if(form.elements[key])form.elements[key].value=customer[key]??'';
      }
    }
  });
  $('team-search').addEventListener('input',event=>{
    const query=event.target.value.trim().toLowerCase();
    $('team').querySelectorAll('[data-person]').forEach(item=>item.hidden=!item.dataset.person.includes(query));
  });
  let registrationId=newVisitToken();
  const draft=bindVisitDraft(form,'register:'+(previous?.id??(values.name?values.name+'|'+values.address:'new')),saved=>{
    if(typeof saved==='string')registrationId=saved;
  },()=>registrationId);
  submit('保存登记',async()=>{
    await draft.ready;
    const data=new FormData(form);
    const values=Object.fromEntries(data);
    await draft.save().catch(()=>{});
    await api('/api/visits',{...values,appointment:asIso(values.appointment),team:data.getAll('team'),replaces:previous?.id,registrationId});
    await draft.clear();
    await changed('拜访已登记，状态为待打卡。');
  });
}
function detail(visit) {
  const actions=[];
  const id=visit.id;
  if (visit.owner===actor && visit.status==='planned') actions.push(button('定位打卡','primary','check',id),button('定位补录','secondary','manual',id),button('修改约定','secondary','edit',id),button('撤回','quiet','withdraw',id));
  if (visit.owner===actor && visit.status==='checked') actions.push(button('上传资料并提交','primary','finish',id));
  if (visit.owner===actor && visit.status==='returned') actions.push(button('修改补录并重提','primary','manual',id),button('撤回','quiet','withdraw',id));
  if (visit.owner===actor && ['void','withdrawn'].includes(visit.status)) actions.push(button('重新登记','primary','redo',id));
  if (visit.canReview) actions.push(button('审核通过','primary','approve',id),button('退回补录','secondary','return',id));
  if (visit.canEditContact) actions.push(button('编辑联系电话','secondary','editContact',id));
  if (visit.canVoid) actions.push(button('撤销已提交拜访','danger','void',id));
  const parts=[
    ['记录状态',labels[visit.status]],['拜访客户公司名称',visit.plan.name],
    ['客户联系人',visit.plan.contact||'未登记'],['客户联系电话',visit.plan.contactPhone||'未登记'],['是否已合作',visit.plan.cooperation==='yes'?'已合作':visit.plan.cooperation==='no'?'未合作':'未登记'],['客户类型',kindName(visit.plan.kind)],['发起人 / 部门',who(visit.owner)+' / '+visit.dept],['同行人',visit.team.map(who).join('、')||'无'],
    ['最新约定时间',fmt(visit.plan.appointment)],['最新约定地址',visit.plan.address],['最初约定时间',fmt(visit.original.appointment)],['最初约定地址',visit.original.address]
  ];
  if (visit.check) parts.push(['定位打卡时间',fmt(visit.check.at)],['打卡位置',visit.check.mock?'模拟定位':visit.check.lat.toFixed(5)+', '+visit.check.lng.toFixed(5)+(visit.check.accuracy!==null?'（精度约 '+Math.round(visit.check.accuracy)+' 米）':'')]);
  if (visit.review) parts.push(['补录到访时间',fmt(visit.review.at)],['补录地点',visit.review.place],['补录原因',visit.review.reason],['审批人',visit.review.reviewer?who(visit.review.reviewer):'模拟总经理参与，免审'],
    ['补录提交时间',fmt(visit.review.requested)],['处理时间',fmt(visit.review.decided)],['审核意见',visit.review.note||'—']);
  if (visit.offset!==undefined) parts.push(['时间偏差',difference(visit.offset)],['偏差原因',visit.offsetReason||'—']);
  if (visit.noPhoto) parts.push(['无照片原因',visit.noPhoto]);
  if (visit.replaces) parts.push(['关联原记录',visit.replaces.slice(0,8).toUpperCase()]);
  show(visit.plan.name,'<div class="stack"><div class="help">拜访编号 '+shortId(visit)+' · 北京时间</div><dl class="detail-grid">'+
    parts.map(([key,value])=>'<div><dt>'+key+'</dt><dd>'+clean(value)+'</dd></div>').join('')+'</dl>'+
    (visit.photos.length?'<div class="details-section"><h3>现场照片</h3><div class="photos">'+visit.photos.map((photo,index)=>
      '<img alt="拜访照片 '+(index+1)+'" src="'+clean(demoApi.photoUrl(photo.key))+'">').join('')+'</div></div>':'')+
    '<div class="details-section"><h3>操作记录</h3><ol class="history">'+visit.history.map(event=>'<li><strong>'+clean(event.kind)+'</strong> <small>'+clean(who(event.actor))+' · '+clean(fmt(event.at))+
      '</small>'+ (event.detail?'<p>'+clean(event.detail)+'</p>':'')+'</li>').join('')+'</ol></div><div class="button-row">'+actions.join('')+'</div></div>');
}
function editVisitContact(visit) {
  show('编辑客户联系电话','<form><label>客户联系电话<input type="tel" name="contactPhone" maxlength="50" value="'+clean(visit.plan.contactPhone)+'"></label></form>');
  submit('保存联系电话',async data=>{
    await api('/api/visits/'+visit.id+'/contact',{contactPhone:data.get('contactPhone')});
    await changed('客户联系电话已保存。');
  });
}
function checkIn(visit) {
  show('现场定位打卡','<div class="stack"><p>记录发起人的本次打卡时间和位置，并将所有同行人关联到本次拜访。</p>'+
    '<div class="button-row">'+(mode==='demo'?button('模拟定位','primary','locateMock',visit.id):'')+
    button('获取当前位置','secondary','locateReal',visit.id)+button('申请补录','quiet','manual',visit.id)+'</div></div>');
}
function position() {
  return new Promise((resolve,reject)=>{
    if (!navigator.geolocation) return reject(new Error('当前浏览器无法定位，可申请补录。'));
    navigator.geolocation.getCurrentPosition(result=>resolve({lat:result.coords.latitude,lng:result.coords.longitude,accuracy:result.coords.accuracy}),
      problem=>{
        const help={1:'请在浏览器和 Windows 系统中允许位置权限。',2:'设备没有取得位置，请检查 Windows 定位服务和网络。',3:'定位超时，请重试。'}[problem.code]||'未取得位置。';
        reject(new Error(help+' 也可申请补录。'));
      },{enableHighAccuracy:true,maximumAge:0,timeout:12000});
  });
}
async function locate(visit,mock) {
  await api('/api/visits/'+visit.id+'/check',mock?{simulate:true}:await position());
  await refresh();
  fillArrival(byId(visit.id),false);
  notify('已记录打卡时间，请补齐照片或说明。');
}
function edit(visit) {
  show('修改约定','<form><label>约定时间（北京时间）<input type="datetime-local" name="appointment" required value="'+clock(visit.plan.appointment)+'"></label>'+
    '<label>客户地址<input name="address" required maxlength="300" value="'+clean(visit.plan.address)+'"></label><label>改约原因<textarea name="reason" required maxlength="300"></textarea></label></form>');
  submit('保存改约',async data=>{
    const input=Object.fromEntries(data);
    await api('/api/visits/'+visit.id+'/edit',{...input,appointment:asIso(input.appointment)});
    await changed('改约已保存，原约定仍可查看。');
  });
}
function sampleImage() {
  const canvas=document.createElement('canvas');
  canvas.width=640;
  canvas.height=360;
  const draw=canvas.getContext('2d');
  draw.fillStyle='#e5f2ee';
  draw.fillRect(0,0,640,360);
  draw.fillStyle='#103331';
  draw.font='bold 38px sans-serif';
  draw.fillText('模拟现场照片',60,110);
  draw.font='24px sans-serif';
  draw.fillText('客户拜访测试 · SAMPLE',60,165);
  draw.strokeStyle='#398374';
  draw.lineWidth=5;
  draw.strokeRect(60,207,520,83);
  draw.font='20px sans-serif';
  draw.fillText('用于验证上传与 Excel 图片列',80,256);
  return new Promise(resolve=>canvas.toBlob(blob=>resolve(blob),'image/png'));
}
function newVisitToken() {
  if(crypto.randomUUID)return crypto.randomUUID();
  const bytes=crypto.getRandomValues(new Uint8Array(16));
  bytes[6]=(bytes[6]&15)|64;
  bytes[8]=(bytes[8]&63)|128;
  const hex=[...bytes].map(value=>value.toString(16).padStart(2,'0')).join('');
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
}
function arrivalPhotos(form,visit) {
  const list=document.createElement('ul');
  list.className='arrival-photo-list';
  const picker=form.elements.photos;
  picker.after(list);
  let photos=(visit.draftPhotos??[]).map(({id,name})=>({id,name,sent:true}));
  let submitting=false;
  const paint=()=>{
    list.replaceChildren();
    for(const photo of photos){
      const item=document.createElement('li');
      const label=document.createElement('span');
      label.textContent=photo.name+' · '+(photo.sent?'已上传':photo.error?'待重试：'+photo.error:'待上传');
      const remove=document.createElement('button');
      remove.type='button';
      remove.className='quiet';
      remove.textContent='移除';
      remove.disabled=submitting;
      remove.onclick=async()=>{
        if(submitting)return;
        remove.disabled=true;
        try {
          // A response can be lost after the server stores a file, so also discard
          // tokens that were attempted but whose success was not confirmed.
          if(photo.sent||photo.error)await api('/api/visits/'+visit.id+'/discardphoto',{id:photo.id});
          photos=photos.filter(row=>row.id!==photo.id);
          draft.save();
          paint();
        } catch(error){notify(error.message,true);remove.disabled=false;}
      };
      item.append(label,remove);
      list.append(item);
    }
  };
  const draft=bindVisitDraft(form,'arrival:'+visit.id+':'+(form.elements.actual?'manual':'finish'),saved=>{
    if(!Array.isArray(saved))return;
    const server=new Map(photos.map(photo=>[photo.id,photo]));
    photos=saved.flatMap(photo=>server.has(photo.id)?[server.get(photo.id)]:photo.file?[{...photo,sent:false}]:[]);
    for(const photo of server.values())if(!photos.some(row=>row.id===photo.id))photos.push(photo);
    paint();
  },()=>photos);
  picker.addEventListener('change',()=>{
    const files=[...picker.files];
    picker.value='';
    if(photos.length+files.length>6){notify('最多选择 6 张照片。',true);return;}
    for(const file of files) {
      if(file.size>3*1024*1024||!file.size){notify(file.name+' 须小于 3 MB 且不可为空。',true);continue;}
      photos.push({id:newVisitToken(),name:file.name,file});
    }
    draft.save();
    paint();
  });
  paint();
  return {draft,async upload(data){
    await draft.ready;
    if(data.get('samplePhoto')&&!photos.some(photo=>photo.sample)){
      const sample=await sampleImage();
      if(sample&&photos.length<6)photos.push({id:newVisitToken(),name:'sample-visit.png',file:sample,sample:true});
    }
    submitting=true;
    picker.disabled=true;
    paint();
    try {
      for(const photo of photos){
        if(photo.sent)continue;
        try {
          const body=new FormData();
          body.set('id',photo.id);
          body.set('photo',photo.file,photo.name);
          await api('/api/visits/'+visit.id+'/uploadphoto',body);
          photo.sent=true;
          photo.error='';
        } catch(error){photo.error=error.message||'网络中断';}
        draft.save();
        paint();
      }
      if(photos.some(photo=>!photo.sent))throw new Error('部分照片上传失败。再次提交时只会重试未成功的照片。');
      data.delete('photos');
      for(const photo of photos)data.append('photoToken',photo.id);
    } finally {
      submitting=false;
      picker.disabled=false;
      paint();
    }
  }};
}

function fillArrival(visit,manual) {
  const review=visit.review??{};
  show(manual?'申请定位补录':'上传到访资料','<form>'+
    (manual?'<div class="notice">经理审核后，拜访即提交。手填地点会在 Excel 中标为补录地点。</div><div class="form-grid"><label>实际到访时间（北京时间）<input name="actual" id="arrival-time" type="datetime-local" required value="'+clock(review.at??Date.now())+'"></label>'+
      '<label>实际到访地点<input name="place" maxlength="300" required value="'+clean(review.place??visit.plan.address)+'"></label></div><label>补录原因<textarea name="manualReason" required maxlength="300">'+clean(review.reason)+'</textarea></label>':
      '<div class="notice">打卡时间 '+clean(fmt(visit.check.at))+' · '+(visit.check.mock?'模拟定位':'实地定位')+'</div>')+
    '<div><label>照片（JPEG 或 PNG，最多 6 张，每张 3 MB）<input type="file" accept="image/jpeg,image/png" multiple name="photos" id="photos"></label>'+
    (mode==='demo'?'<label class="button-row"><input type="checkbox" name="samplePhoto"> 加入一张模拟照片</label>':'')+(visit.photos.length?'<p class="help">已有 '+visit.photos.length+' 张照片。未提供新的照片或无照片说明时，将保留已有照片。</p>':'')+'</div>'+
    '<label>无照片说明（未上传照片时必填）<textarea name="noPhoto" maxlength="300">'+clean(visit.noPhoto)+'</textarea></label>'+
    '<label>时间偏差原因 <span id="offset-label" class="help"></span><textarea name="offsetReason" maxlength="300">'+clean(visit.offsetReason)+'</textarea></label></form>');
  const form=dialog.querySelector('form');
  const checkOffset=()=>{
    const date=manual?asIso(form.elements.actual.value):visit.check.at;
    const offset=Date.parse(date)-Date.parse(visit.plan.appointment);
    form.elements.offsetReason.required=Math.abs(offset)>86400000;
    $('offset-label').textContent=Number.isFinite(offset)?difference(offset)+(form.elements.offsetReason.required?' · 超过 24 小时，必填':' · 24 小时内，选填'):'';
  };
  const photoQueue=arrivalPhotos(form,visit);
  photoQueue.draft.ready.then(()=>{if(form.isConnected)checkOffset();});
  if (manual) $('arrival-time').addEventListener('input',checkOffset);
  checkOffset();
  submit(manual?'提交补录':'提交拜访',async data=>{
    if (manual) data.set('actual',asIso(String(data.get('actual'))));
    await photoQueue.upload(data);
    let saved;
    try {saved=await api('/api/visits/'+visit.id+'/'+(manual?'manual':'finish'),data);}
    catch(error) {
      const latest=await api('/api/state').catch(()=>null);
      saved=latest?.visits.find(row=>row.id===visit.id&&['done','pending'].includes(row.status));
      if(!saved)throw error;
    }
    await photoQueue.draft.clear();
    await changed(saved.status==='pending'?'补录已提交，等待指定经理审核。':'拜访已提交，请在「我的客户流」跟进。');
  });
}
function confirmAction(visit,action) {
  const config={
    withdraw:['撤回登记','撤回后可重新登记，原记录仍可查询。','',false],
    void:['撤销已提交拜访','撤销后，此次拜访不计入有效统计。','撤销原因',true],
    approve:['审核通过','通过后，该拜访即提交，发起人可在客户流跟进。','审核备注（选填）',false],
    return:['退回补录','发起人可修改补录资料后重新提交。','退回原因',true]
  }[action];
  const field=action==='void'?'reason':'note';
  show(config[0],'<form><p>'+config[1]+'</p>'+(config[2]?'<label>'+config[2]+'<textarea name="'+field+'" maxlength="300"'+(config[3]?' required':'')+'></textarea></label>':'')+'</form>');
  submit(config[0],async data=>{
    await api('/api/visits/'+visit.id+'/'+action,Object.fromEntries(data));
    await changed('已'+config[0]+'。');
  });
}
function newCustomer() {
  show('新增客户','<form><div class="form-grid">'+customerFields()+'</div></form>');
  submit('保存客户',async data=>{
    await api('/api/customers',Object.fromEntries(data));
    await changed('客户已加入名单。');
  });
}
function resetCredential(id) {
  show('模拟重置账号','<form><p>为 '+clean(who(id))+' 发起恢复。一次性测试凭证有效期为 1 小时。</p></form>');
  submit('确认发起',async()=>{
    const result=await api('/api/account/reset',{employee:id});
    show('恢复结果',result.temporary?
      '<div class="stack"><p>已生成一次性测试凭证。切换到该员工身份，点击「验证恢复凭证」可以测试。</p><label>临时凭证<input readonly value="'+clean(result.temporary)+'"></label></div>':
      '<p>'+clean(result.message)+'</p>');
  });
}
function redeemCredential() {
  show('验证恢复凭证','<form><label>当前模拟员工<input readonly value="'+clean(state.me.name)+'"></label><label>一次性恢复凭证<input name="code" required autocomplete="off"></label></form>');
  submit('验证凭证',async data=>{
    const result=await api('/api/account/redeem',Object.fromEntries(data));
    show('验证结果','<p>'+clean(result.message)+'</p>');
  });
}
async function report(download) {
  const query=new URLSearchParams(new FormData($('report-form')));
  if (query.get('from') && query.get('to') && query.get('from')>query.get('to')) throw new Error('起始日期不能晚于截止日期。');
  if (!download) {
    const counts=await api('/api/statistics?'+query);
    $('report-preview').textContent='筛选匹配 '+counts.total+' 条记录，其中 '+counts.valid+' 条为有效拜访。';
    return;
  }
  const response=await api('/api/export?'+query,undefined,true);
  const url=URL.createObjectURL(await response.blob());
  const anchor=document.createElement('a');
  anchor.href=url;
  anchor.download='客户拜访统计.xlsx';
  anchor.click();
  setTimeout(()=>URL.revokeObjectURL(url),60000);
  notify('已生成 Excel。');
}
async function reminderPage() {
  const loadedFor=actor;
  screen.innerHTML=pageHeader('待办提醒','查看可提醒员工的拜访、审批与跟进事项。')+'<section class="card loading">正在加载…</section>';
  const {day,rows}=await api('/api/hr/reminder-roster');
  if (page!=='reminders'||actor!==loadedFor) return;
  screen.innerHTML=pageHeader('待办提醒','北京时间 '+clean(day)+' · 选择员工即可预览待办并模拟发送。')+
    '<section class="card stack"><div class="notice">离线演示使用模拟邮箱，发送结果只显示在这里。</div>'+
    '<div class="toolbar"><input id="reminder-search" aria-label="搜索可提醒员工" placeholder="搜索姓名、部门或邮箱"></div><div id="reminder-results"></div></section>';
  const apply=()=>{
    const query=$('reminder-search').value.trim().toLowerCase();
    const matching=rows.filter(row=>(row.name+' '+row.department+' '+row.email).toLowerCase().includes(query));
    $('reminder-results').innerHTML=matching.length?
      '<div class="table-wrap"><table><thead><tr><th>员工</th><th>模拟邮箱</th><th>今日拜访</th><th>待审批补录</th><th>待跟进</th><th>发送状态</th><th>操作</th></tr></thead><tbody>'+
      matching.map(row=>'<tr><td><strong>'+clean(row.name)+'</strong><br><small class="muted">'+clean(row.department)+'</small></td><td>'+clean(row.email)+
      '</td><td>'+row.visits+'</td><td>'+row.reviews+'</td><td>'+row.followups+'</td><td>'+(row.sentAt?'已模拟发送<br><small>'+clean(fmt(row.sentAt))+'</small>':'未发送')+
      '</td><td>'+button('预览提醒','secondary','demoRemind',row.id)+'</td></tr>').join('')+'</tbody></table></div>':
      '<div class="empty"><strong>暂无匹配员工</strong></div>';
  };
  $('reminder-search').addEventListener('input',apply);
  apply();
}

async function previewDemoReminder(id) {
  const {employee,day}=await api('/api/hr/remind-preview',{id});
  const subject='客户拜访待办提醒';
  const body=[employee.name+'，你好！','',day+'（北京时间）的拓客待办：','今日拜访：'+employee.visits+' 项',
    '待审批补录：'+employee.reviews+' 项','待跟进客户：'+employee.followups+' 项','','请进入拓客工作台查看明细。'].join('\n');
  show('预览待办提醒','<form><div class="notice">演示数据。实际发信请在已登录的企业微信「邮件」中填写收件人，并确认内容后发送。</div>'+
    '<label>模拟收件邮箱<input readonly value="'+clean(employee.email)+'"></label>'+
    '<label>主题<input readonly value="'+subject+'"></label>'+
    '<label>可复制的提醒内容<textarea id="demo-mail-copy" readonly rows="9">'+clean(subject+'\n\n'+body)+'</textarea></label>'+
    '<div class="button-row"><button type="button" class="secondary" id="demo-copy-reminder">复制提醒内容</button>'+
    '<button type="button" class="secondary" id="demo-open-wecom">打开企业微信</button>'+
    '<a href="https://exmail.qq.com/login" target="_blank" rel="noopener noreferrer">打开企业邮箱网页</a></div>'+
    '<p id="demo-mail-status" role="status" class="muted"></p></form>');
  const status=$('demo-mail-status');
  $('demo-copy-reminder').onclick=async()=>{
    const text=$('demo-mail-copy');
    try {
      await navigator.clipboard.writeText(text.value);
      status.textContent='已复制，可粘贴到企业微信的邮件里。';
    } catch {
      text.focus();
      text.select();
      status.textContent='提醒内容已选中，按 Ctrl+C 复制。';
    }
  };
  const launch=$('demo-open-wecom');
  launch.onclick=async()=>{
    if(!desktopMode){
      status.textContent='请用 TuokeDemo.exe 启动后打开企业微信，或在电脑上手动打开客户端。';
      return;
    }
    launch.disabled=true;
    try {
      const response=await fetch('/open-wecom',{method:'POST',headers:{'X-Tuoke-Launch':'1'}});
      if(!response.ok)throw new Error();
      status.textContent='已请求打开企业微信。登录后进入「邮件」，粘贴提醒并填写收件人。';
    } catch {
      status.textContent='请从 Windows 开始菜单打开企业微信，或使用企业邮箱网页。';
    } finally {
      launch.disabled=false;
    }
  };
  submit('模拟发送',async ()=>{
    await api('/api/hr/remind',{id});
    await changed('已模拟发送给'+employee.name+'，发送记录已更新。');
  });
}
function canDemoHr(id) {return ['U01','U03'].includes(id);}
const demoResets=new Map();
async function hrPage() {
  if (!canDemoHr(actor)) return;
  screen.innerHTML=pageHeader('人事管理','内部组织架构与拓客账号演示')+
    '<section class="card stack"><p class="notice">本页展示真实姓名和部门，账号操作在当前演示中模拟。</p>'+
    '<div class="toolbar"><input id="demo-hr-search" placeholder="搜索姓名或部门" aria-label="搜索员工"></div><div id="demo-hr-results"></div></section>';
  const draw=()=>{
    const phrase=$('demo-hr-search').value.trim().toLowerCase();
    const rows=state.employees.filter(person=>(person.name+' '+person.dept).toLowerCase().includes(phrase));
    $('demo-hr-results').innerHTML='<div class="table-wrap"><table><thead><tr><th>姓名</th><th>部门</th><th>账号操作</th></tr></thead><tbody>'+
      rows.map(person=>'<tr><td>'+clean(person.name)+'</td><td>'+clean(person.dept)+'</td><td>'+
        (actor==='U03'&&person.id==='U01'?'由最高管理员恢复':demoResets.has(person.id)?'已模拟重置':button('模拟重置','secondary','demoHrReset',person.id))+'</td></tr>').join('')+'</tbody></table></div>';
  };
  $('demo-hr-search').addEventListener('input',draw);
  draw();
}
function previewHrReset(id){
  if(!canDemoHr(actor)||actor==='U03'&&id==='U01')return;
  const employee=person(id);
  if(!employee)return;
  show('模拟重置密码','<form><p>将为 '+clean(employee.name)+'（'+clean(employee.dept)+'）记录一次模拟重置。</p></form>');
  submit('确认模拟重置',async ()=>{
    demoResets.set(id,new Date().toISOString());
    dialog.close();
    await hrPage();
    notify('已记录模拟重置。');
  });
}
actorPicker.addEventListener('change',async event=>{
  const previous=actor;
  actor=event.target.value;
  dialog.close();
  try {await refresh();}
  catch(error) {actor=previous;actorPicker.value=previous;notify(error.message,true);}
});
document.addEventListener('click',async event=>{
  const control=event.target.closest('button[data-action]');
  if (!control || !state) return;
  const {action,id}=control.dataset;
  const visit=byId(id);
  if (action==='flowDetail'||action==='flowFinish'||action==='flowNext') {
    const customer=state.flow.find(item=>item.id===id);
    if (!customer) return;
    if (action==='flowDetail') return flowDetail(customer);
    if (action==='flowFinish') return finishFlow(customer);
    return register({name:customer.name,address:customer.address,kind:customer.kind,suggestedDate:customer.next});
  }
  if (action==='go') {
    if(id==='visits')visitStatusFilter='';
    page=id;
    render();
    return;
  }
  if (action==='taskCard') {openTaskCard(id);return;}
  if (['mapClient','mapPick','mapNote','mapSave','mapZoomClient'].includes(action)) {
    try {await mapAction(action,id);} catch(error) {notify(error.message,true);}
    return;
  }

  if (action==='demoReset') {
    if (window.confirm('恢复初始演示数据？本次操作和照片会清除。')) window.location.reload();
    return;
  }
  if (action==='close') {dialog.close();return;}
  if (action==='new') return register();
  if (action==='sample') return register(state.customers[0]);
  if (action==='fromCustomer') return register(state.customers.find(customer=>customer.id===id));
  if (action==='newCustomer') return newCustomer();
  if (action==='detail') return detail(visit);
  if (action==='editContact'&&visit.canEditContact) return editVisitContact(visit);
  if (action==='redo') return register({},visit);
  if (action==='check') return checkIn(visit);
  if (action==='edit') return edit(visit);
  if (action==='finish'||action==='manual') return fillArrival(visit,action==='manual');
  if (['withdraw','approve','return','void'].includes(action)) return confirmAction(visit,action);
  control.disabled=true;
  try {
    if (action==='locateMock'||action==='locateReal') await locate(visit,action==='locateMock');
    if (action==='demoRemind') await previewDemoReminder(id);
    if (action==='demoHrReset') previewHrReset(id);
    if (action==='previewExport'||action==='download') await report(action==='download');
  } catch(error) {notify(error.message,true);}
  finally {control.disabled=false;}
});
setInterval(refreshTodoIndicators,60000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshTodoIndicators();});
async function init() { await refresh(); }
init().catch(error=>{
  screen.setAttribute('aria-busy','false');
  screen.innerHTML='<div class="card stack"><h2>暂时无法打开工作台</h2><p>'+clean(error.message)+'</p><button id="retry" class="primary">重试</button></div>';
  $('retry').addEventListener('click',()=>location.reload());
});

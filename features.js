const defaultTheme="melan-blue";
const themeIds=["melan-blue", "green", "caramel", "sage", "mist-blue", "steel-blue", "graphite", "sakura"];
let themeIdentity=null;
let themeRevision=0;
let themeWrites=Promise.resolve();
const themeSelect=document.getElementById('app-theme');

function validTheme(theme) {
  return typeof theme==='string'&&themeIds.includes(theme);
}
function showTheme(theme) {
  const selected=validTheme(theme)?theme:defaultTheme;
  document.documentElement.dataset.theme=selected;
  themeSelect.value=selected;
}
function storeTheme(key,theme) {
  try {localStorage.setItem(key,theme);} catch {}
}
function loadPersonalTheme(account,online) {
  const key='tuoke.theme.v2:'+(online?'employee:':'demo:')+account;
  if(themeIdentity?.key===key)return;
  const identity={key,account,online};
  themeIdentity=identity;
  const revision=++themeRevision;
  let stored;
  try {stored=localStorage.getItem(key);} catch {}
  showTheme(stored);
  if(!online)return;
  api('/api/preferences/theme').then(({theme})=>{
    if(themeIdentity!==identity||revision!==themeRevision||!validTheme(theme))return;
    showTheme(theme);
    storeTheme(key,theme);
  }).catch(()=>{});
}
themeSelect.addEventListener('change',()=>{
  const theme=themeSelect.value;
  if(!validTheme(theme))return;
  showTheme(theme);
  const identity=themeIdentity;
  if(!identity)return;
  const revision=++themeRevision;
  storeTheme(identity.key,theme);
  if(!identity.online)return;
  themeWrites=themeWrites.then(async()=>{
    if(themeIdentity!==identity||revision!==themeRevision)return;
    try {await api('/api/preferences/theme',{account:identity.account,theme});}
    catch {
      if(themeIdentity===identity&&revision===themeRevision)notify('已切换当前设备的外观，账号同步失败。',true);
    }
  });
});

function todayVisits() {
  const date=clock(Date.now()).slice(0,10);
  return state.visits.filter(item=>[item.owner,...item.team].includes(actor)&&
    clock(item.plan.appointment).slice(0,10)===date&&!['withdrawn','void'].includes(item.status));
}
function needsFollowup(flow) {return flow.stage==='waiting'||(flow.stage==='continue'&&flow.next<=clock(Date.now()).slice(0,10));}
function checkInOverdue(visit,now=Date.now()) {
  return visit.status==='planned'&&Date.parse(visit.plan.appointment)<now;
}
function sortPendingCheckIns(visits,now=Date.now()) {
  return [...visits].sort((a,b)=>Number(checkInOverdue(b,now))-Number(checkInOverdue(a,now))||
    Date.parse(a.plan.appointment)-Date.parse(b.plan.appointment));
}
function isMyPendingCheckIn(visit) {
  return visit.owner===actor&&visit.status==='planned';
}
function myPendingCheckIns() {
  return state.visits.filter(isMyPendingCheckIn);
}
function tomorrowVisitTodos(now=Date.now()) {
  const tomorrow=clock(now+86400000).slice(0,10);
  return myPendingCheckIns().filter(visit=>clock(visit.plan.appointment).slice(0,10)===tomorrow)
    .sort((a,b)=>a.plan.appointment.localeCompare(b.plan.appointment));
}
function refreshTodoIndicators() {
  if(!state)return;
  refreshXiaotuo();
  const visits=myPendingCheckIns().length;
  const followups=state.flow.filter(needsFollowup).length;
  const counts={visits,flow:followups};
  document.querySelectorAll('[data-todo-count]').forEach(badge=>{
    const count=counts[badge.dataset.todoCount];
    badge.hidden=count===0;
    badge.textContent=String(count);
    badge.setAttribute('aria-label',count+(badge.dataset.todoCount==='visits'?' 条待打卡':' 项待跟进'));
  });
  const next=tomorrowVisitTodos();
  const banner=$('tomorrow-todo');
  banner.hidden=next.length===0;
  const notice=next.length?'明日有 '+next.length+' 条待打卡拜访（北京时间）':'';
  if(banner.dataset.notice!==notice){
    banner.dataset.notice=notice;
    banner.innerHTML=notice?'<span>'+notice+'</span>'+button('查看明日拜访','secondary','taskCard','tomorrow'):'';
  }
}
function homeTaskCards() {
  const rows=[
    ['today','今日拜访',todayVisits().length],
    ['pendingCheckIn','待打卡',myPendingCheckIns().length],
    ['flow','待跟进',state.flow.filter(needsFollowup).length],
    ['review','待我审批',state.visits.filter(v=>v.canReview).length]
  ];
  return '<div class="metrics">'+rows.map(([id,label,count])=>'<button type="button" class="metric task-card'+(id==='pendingCheckIn'?' check-in-task'+(count?' has-items':''):'')+'" data-action="taskCard" data-id="'+id+'"><span>'+label+'</span><b>'+count+'</b></button>').join('')+'</div>';
}
function openTaskCard(id) {
  if(id==='tomorrow'){
    show('明日拜访',visitTable(tomorrowVisitTodos(),'当前没有明日待打卡的拜访。'));
    return;
  }
  if(id==='pendingCheckIn'){
    visitStatusFilter='my-planned';
    page='visits';
    render();
    $('status').focus();
    return;
  }
  if (id==='today') {
    show('今日拜访',visitTable(todayVisits(),'今日没有安排拜访。'));
    return;
  }
  page=id;
  render();
  if (id==='flow') {
    const control=$('flow-stage');
    control.value='actionable';
    control.dispatchEvent(new Event('change'));
  }
}
const COMPANY_LOCATION=Object.freeze({lat:29.884900,lng:121.553700});
function straightLineKm(from,to) {
  const rad=Math.PI/180;
  const a=Math.sin((to.lat-from.lat)*rad/2)**2+
    Math.cos(from.lat*rad)*Math.cos(to.lat*rad)*Math.sin((to.lng-from.lng)*rad/2)**2;
  return 12742*Math.asin(Math.sqrt(Math.min(1,Math.max(0,a))));
}
function companyDistance(pin) {
  if(!pin)return '待标注公司地址';
  const km=straightLineKm(COMPANY_LOCATION,pin);
  return new Intl.NumberFormat('zh-CN',{maximumFractionDigits:1}).format(km)+' 公里';
}
function mapDetailLayers(mode) {
  const layer=(name,paths)=>paths.length?'<path class="'+name+'" d="'+paths.join('')+'"/>':'';
  return layer('map-water',MAP_DETAIL.water)+layer('map-rivers',MAP_DETAIL.river)+
    layer('map-roads',mode==='company'?MAP_DETAIL.regionalRoad:mode==='china'?MAP_DETAIL.chinaRoad:[])+
    layer('map-rails',mode==='company'?MAP_DETAIL.regionalRail:[]);
}
function mapCityLabels(mode,scale) {
  const cities=mode==='company'?[['宁波',121.55,29.87],['杭州',120.16,30.26],['绍兴',120.58,30.05],
    ['上海',121.47,31.18],['舟山',122.27,30.08],['嘉兴',120.75,30.74]]:mode==='china'?
    [['北京',116.41,39.91],['上海',121.47,31.18],['广州',113.26,23.13],['重庆',106.55,29.56],['西安',108.94,34.34],['乌鲁木齐',87.62,43.82]]:[];
  return cities.map(([name,lng,lat])=>'<text class="map-place" transform="translate('+lng+' '+(-lat)+') scale('+scale+')">'+name+'</text>').join('');
}
let mapMode='company';
let mapWait=false;
let mapCamera=null;
let mapCluster=[];
let mapCustomers=[];
let activeClient=null;
let mapPick=null;
let mapLoad=0;
const mapBounds={company:[118.5,28.2,123.9,32.2],china:[73,17,135,54],world:[-180,-62,180,84]};
function maxMapZoom() {
  const [west,,east]=mapBounds[mapMode];
  return Math.ceil((east-west)*512/5.4);
}
function cameraBox(zoom, lng, lat) {
  const [west,south,east,north]=mapBounds[mapMode];
  const width=(east-west)/zoom;
  const height=(north-south)/zoom;
  const left=Math.max(west,Math.min(east-width,lng-width/2));
  const bottom=Math.max(south,Math.min(north-height,lat-height/2));
  return {zoom,left,bottom,width,height};
}
function mapCameraBox() {
  const [west,south,east,north]=mapBounds[mapMode];
  return mapCamera??cameraBox(1,(west+east)/2,(south+north)/2);
}
function cameraView(box) {
  return [box.left,-box.bottom-box.height,box.width,box.height].join(' ');
}
function zoomCustomerMap(factor, pin) {
  const box=mapCameraBox();
  const zoom=Math.min(maxMapZoom(),Math.max(1,box.zoom*factor));
  mapCamera=cameraBox(zoom,pin?.lng??box.left+box.width/2,pin?.lat??box.bottom+box.height/2);
  drawCustomerMap();
}
function resetCustomerMap(mode=mapMode) {
  mapMode=mode;
  mapCamera=null;
  mapCluster=[];
  drawCustomerMap();
}
function clusterCustomers(pins,scale) {
  const groups=[];
  for (const row of pins) {
    const existing=groups.find(group=>Math.abs(group[0].pin.lng-row.pin.lng)<scale*32&&
      Math.abs(group[0].pin.lat-row.pin.lat)<scale*35);
    if(existing)existing.push(row);
    else groups.push([row]);
  }
  return groups;
}
function mapViewportControls(svg,box) {
  let drag=null;
  svg.addEventListener('pointerdown',event=>{
    if(mapPick||event.button!==0||!event.isPrimary)return;
    const transform=svg.getScreenCTM().inverse();
    drag={id:event.pointerId,x:event.clientX,y:event.clientY,transform,moved:false};
  });
  svg.addEventListener('pointermove',event=>{
    if(!drag||drag.id!==event.pointerId)return;
    const dx=event.clientX-drag.x;
    const dy=event.clientY-drag.y;
    if(!drag.moved){
      if(Math.hypot(dx,dy)<5)return;
      drag.moved=true;
      svg.setPointerCapture(event.pointerId);
    }
    const {a,b,c,d}=drag.transform;
    mapCamera=cameraBox(box.zoom,box.left+box.width/2-dx*a-dy*c,box.bottom+box.height/2+dx*b+dy*d);
    svg.setAttribute('viewBox',cameraView(mapCamera));
  });
  const finish=event=>{
    if(!drag||drag.id!==event.pointerId)return;
    const moved=drag.moved;
    drag=null;
    if(moved)drawCustomerMap();
  };
  svg.addEventListener('pointerup',finish);
  svg.addEventListener('pointercancel',finish);
  svg.addEventListener('pointerleave',()=>{if(drag&&!drag.moved)drag=null;});
  svg.addEventListener('wheel',event=>{
    if(!event.ctrlKey&&!event.metaKey)return;
    event.preventDefault();
    zoomCustomerMap(event.deltaY<0?1.6:1/1.6);
  },{passive:false});
}
// Browser geolocation reports WGS84. AMap's domestic embed expects GCJ-02.
function toAmapCoordinates({lat,lng}){
  if(lng<72.004||lng>137.8347||lat<0.8293||lat>55.8271)return {lat,lng};
  const x=lng-105;
  const y=lat-35;
  const wave=(a,b,f,g)=>(a*Math.sin(f)+b*Math.sin(g))*2/3;
  const shared=wave(20,20,6*x*Math.PI,2*x*Math.PI);
  const latShift=-100+2*x+3*y+.2*y*y+.1*x*y+.2*Math.sqrt(Math.abs(x))+shared+
    wave(20,40,y*Math.PI,y*Math.PI/3)+wave(160,320,y*Math.PI/12,y*Math.PI/30);
  const lngShift=300+x+2*y+.1*x*x+.1*x*y+.1*Math.sqrt(Math.abs(x))+shared+
    wave(20,40,x*Math.PI,x*Math.PI/3)+wave(150,300,x*Math.PI/12,x*Math.PI/30);
  const radians=lat*Math.PI/180;
  const eccentricitySquared=.006693421622965943;
  const correction=1-eccentricitySquared*Math.sin(radians)**2;
  const radius=6378245;
  return {
    lat:lat+latShift*180/(radius*(1-eccentricitySquared)/correction**1.5*Math.PI),
    lng:lng+lngShift*180/(radius/Math.sqrt(correction)*Math.cos(radians)*Math.PI)
  };
}
function showCustomerMap() {
  const generation=++mapLoad;
  mapPick=null;
  mapCluster=[];
  screen.innerHTML=pageHeader('客户地图','查看已拜访客户的分布，点图钉后可以查看资料和添加备注。')+
    '<section class="card loading">正在加载客户点位…</section>';
  api('/api/customer-map').then(({rows})=>{
    if (generation!==mapLoad||page!=='map') return;
    mapCustomers=rows;
    activeClient=null;
    drawCustomerMap();
  }).catch(error=>{
    if(generation===mapLoad&&page==='map') screen.innerHTML=pageHeader('客户地图',clean(error.message));
  });
}
function drawCustomerMap() {
  const [west,south,east,north]=mapBounds[mapMode];
  const visible=mapCustomers.filter(row=>!mapWait||row.waiting);
  const box=mapCameraBox();
  const scoped=visible.filter(row=>row.pin&&row.pin.lng>=west&&row.pin.lng<=east&&row.pin.lat>=south&&row.pin.lat<=north);
  const pins=scoped.filter(({pin})=>pin.lng>=box.left&&pin.lng<=box.left+box.width&&pin.lat>=box.bottom&&pin.lat<=box.bottom+box.height);
  const pending=visible.filter(row=>!row.pin);
  const displayed=scoped.concat(pending);
  const selected=mapCustomers.find(row=>row.key===activeClient);
  const marker=mapPick?.location??null;
  const baseScale=mapMode==='company'?0.012:mapMode==='china'?0.13:0.66;
  const scale=baseScale/box.zoom;
  const groups=clusterCustomers(pins,scale);
  const start=COMPANY_LOCATION;
  const company='<g class="company-mark" data-company-map tabindex="0" role="button" aria-label="示例出发点，回到公司周边" transform="translate('+start.lng+' '+(-start.lat)+') scale('+scale+')"><path d="M0-24L12-12 0 0-12-12z"/><circle class="inner" cy="-12" r="3"/></g>';
  const route=selected?.pin?'<line class="map-distance-line" x1="'+start.lng+'" y1="'+(-start.lat)+'" x2="'+selected.pin.lng+'" y2="'+(-selected.pin.lat)+'"/>':'';
  const symbols=groups.map((group,index)=>{
    const [row]=group;
    if(group.length>1)return '<g class="map-client-mark map-cluster" tabindex="0" role="button" aria-label="'+group.length+
      ' 家客户，放大查看" data-map-cluster="'+index+'" transform="translate('+row.pin.lng+' '+(-row.pin.lat)+') scale('+scale+')">'+
      '<circle r="13"/><text y="4" text-anchor="middle">'+group.length+'</text></g>';
    const glyph=clean(row.name.slice(0,1));
    return '<g class="map-client-mark'+(activeClient===row.key?' selected':'')+'" tabindex="0" role="button" aria-label="'+clean(row.name)+'" data-map-client="'+clean(row.key)+'" transform="translate('+row.pin.lng+' '+(-row.pin.lat)+') scale('+scale+')">'+
      '<path d="M0 0C-9-10-15-16-15-25a15 15 0 0130 0c0 9-6 15-15 25z"/><circle cx="0" cy="-25" r="10"/><text y="-21" text-anchor="middle">'+glyph+'</text></g>';
  }).join('');
  const viewBox=cameraView(box);
  const clusterChoices=mapCluster.map(key=>mapCustomers.find(row=>row.key===key)).filter(Boolean);
  screen.innerHTML=pageHeader('客户地图','查看公司位置，并为多家客户安排自驾拜访。','<button type="button" class="primary" id="driving-open">规划自驾路线</button>')+
    '<div class="map-workspace'+(selected?' has-map-detail':'')+'">'+
    '<section class="card stack"><div class="toolbar map-tools"><label>地图范围<select id="map-view">'+
      option('company','公司周边',mapMode==='company')+option('china','全国',mapMode==='china')+option('world','全球',mapMode==='world')+'</select></label>'+
      '<label><input type="checkbox" id="map-wait"'+(mapWait?' checked':'')+'> 只看待跟进</label></div>'+
    '<div class="button-row map-zoom-tools"><button type="button" id="map-zoom-in" aria-label="放大地图"'+(box.zoom>=maxMapZoom()?' disabled':'')+'>＋ 放大</button>'+
      '<button type="button" id="map-zoom-out" aria-label="缩小地图"'+(box.zoom<=1?' disabled':'')+'>－ 缩小</button>'+
      '<button type="button" id="map-reset">恢复范围</button><span class="muted">可拖动地图 · '+Math.round(box.zoom*100)+'%</span></div>'+
    '<div class="map-distance-readout" aria-live="polite"><span class="map-company-tag">示例出发点 '+start.lat.toFixed(6)+'°N，'+start.lng.toFixed(6)+'°E</span>'+
    (selected?'<b>'+clean(selected.name)+' · '+clean(companyDistance(selected.pin))+'</b><span>与公司直线距离</span>':'<span>点客户图钉查看与公司的直线距离</span>')+'</div>'+
    (mapPick?'<p class="notice">在地图上点击公司位置，然后保存。也可在下方填写经纬度。</p>':'')+
    (clusterChoices.length?'<div class="map-clients map-cluster-choices" id="cluster-customers" tabindex="-1"><strong>点选附近客户</strong>'+
      clusterChoices.map(row=>button(row.name,'secondary','mapClient',row.key)).join('')+'</div>':'')+
    '<div class="map-board"><svg id="customer-map-canvas" viewBox="'+viewBox+'" aria-label="客户分布示意图"><g class="world-land">'+
      WORLD_LAND.map(d=>'<path d="'+d+'"/>').join('')+'</g>'+mapDetailLayers(mapMode)+mapCityLabels(mapMode,scale)+route+company+symbols+
      (marker?'<circle class="pin-candidate" cx="'+marker.lng+'" cy="'+(-marker.lat)+'" r="'+(scale*4)+'"/>':'')+
      '</svg></div><div class="map-caption"><span>当前范围 '+pins.length+' 个点位 · '+pending.length+' 家待标注</span><small>Natural Earth · 分布示意</small></div>'+
      '<div class="map-legend"><span class="water-key">河流与湖泊</span>'+
      (mapMode!=='world'?'<span class="road-key">主要公路</span>':'')+(mapMode==='company'?'<span class="rail-key">铁路</span>':'')+'</div>'+
      '<div class="map-clients">'+(displayed.length?displayed.map(row=>button(row.name+(row.pin?'':' · 待标注'),row.key===activeClient?'primary':'secondary','mapClient',row.key)).join(''):'<p class="muted">当前范围没有客户。已提交的拜访会出现在客户地图。</p>')+'</div></section>'+
      (selected?mapClientPanel(selected):'')+'</div>';
  $('map-view').addEventListener('change',event=>resetCustomerMap(event.target.value));
  $('map-wait').addEventListener('change',event=>{mapWait=event.target.checked;mapCluster=[];drawCustomerMap();});
  $('map-zoom-in').addEventListener('click',()=>{zoomCustomerMap(2);($('map-zoom-in').disabled?$('map-zoom-out'):$('map-zoom-in')).focus();});
  $('map-zoom-out').addEventListener('click',()=>{zoomCustomerMap(0.5);($('map-zoom-out').disabled?$('map-zoom-in'):$('map-zoom-out')).focus();});
  $('map-reset').addEventListener('click',()=>{resetCustomerMap();$('map-reset').focus();});
  mountDrivingWorkspace(selected);
  const svg=$('customer-map-canvas');
  mapViewportControls(svg,box);
  const activate=target=>{
    if(target.closest('[data-company-map]'))return resetCustomerMap('company');
    const cluster=target.closest('[data-map-cluster]');
    if(cluster){
      const group=groups[Number(cluster.dataset.mapCluster)];
      mapCluster=group.map(row=>row.key);
      activeClient=null;
      const anchor=group[0].pin;
      const spread=Math.max(...group.map(({pin})=>Math.max(
        Math.abs(pin.lng-anchor.lng)/(scale*32),Math.abs(pin.lat-anchor.lat)/(scale*35)
      )));
      zoomCustomerMap(spread>0?Math.max(2,1.2/spread):2,anchor);
      $('cluster-customers').focus();
      return;
    }
    const pin=target.closest('[data-map-client]');
    if(pin)openMapClient(pin.dataset.mapClient);
  };
  svg.addEventListener('click',event=>{
    if(mapPick) {
      const point=new DOMPoint(event.clientX,event.clientY).matrixTransform(svg.getScreenCTM().inverse());
      if(point.x<west||point.x>east||-point.y<south||-point.y>north)return;
      mapPick.location={lng:Number(point.x.toFixed(5)),lat:Number((-point.y).toFixed(5))};
      drawCustomerMap();
      return;
    }
    activate(event.target);
  });
  svg.addEventListener('keydown',event=>{
    if(!mapPick&&['Enter',' '].includes(event.key)){
      event.preventDefault();
      activate(event.target);
    }
  });
}
function mapClientPanel(row) {
  const edit=row.editVisit;
  const marker=mapPick?.location??row.pin;
  const cooperation=row.cooperation==='yes'?'已合作':row.cooperation==='no'?'未合作':'合作状态未登记';
  return '<section class="card stack" id="map-client-details" tabindex="-1">'+
    '<header class="map-client-overview"><h2>'+clean(row.name)+'</h2><span class="muted">与公司直线距离</span><strong class="map-client-distance">'+clean(companyDistance(row.pin))+'</strong>'+
    '<span class="tag '+(row.cooperation==='yes'?'done':'')+'">'+cooperation+'</span></header><dl class="detail-grid">'+
    [['公司地址',row.address],['联系人',row.contact||'未登记'],['联系电话',row.contactPhone||'未登记'],
      ['最近拜访',fmt(row.lastVisit)],['累计拜访',row.count+' 次'],['下次跟进',row.next||'未安排']]
      .map(([label,value])=>'<div><dt>'+label+'</dt><dd>'+clean(value)+'</dd></div>').join('')+'</dl>'+
    (row.pin?'<div class="button-row">'+button('放大此处','secondary','mapZoomClient',row.key)+'</div>':'')+
    (edit?'<div class="button-row">'+button(mapPick?'取消标点':row.pin?'调整公司图钉':'标注公司位置','secondary','mapPick',row.key)+
      button('添加客户备注','primary','mapNote',row.key)+'</div>':'')+
    (mapPick?'<div class="form-grid"><label>纬度<input id="pin-lat" type="number" min="-90" max="90" step="any" value="'+(marker?.lat??'')+'"></label>'+
      '<label>经度<input id="pin-lng" type="number" min="-180" max="180" step="any" value="'+(marker?.lng??'')+'"></label></div>'+
      '<div>'+button('保存图钉','primary','mapSave',row.key)+'</div>':'')+
    '<div><h3>客户备注</h3>'+
    (row.notes.length?'<ol class="history">'+row.notes.map(note=>'<li><small>'+clean(note.author)+' · '+clean(fmt(note.at))+'</small><p>'+clean(note.text)+'</p></li>').join('')+'</ol>':'<p class="muted">暂无备注</p>')+
    '</div></section>';
}
function selectMapClient(key) {
  activeClient=key;
  mapPick=null;
  mapCluster=[];
  const pin=mapCustomers.find(row=>row.key===key)?.pin;
  const box=mapCameraBox();
  if(pin&&(pin.lng<box.left||pin.lng>box.left+box.width||pin.lat<box.bottom||pin.lat>box.bottom+box.height)){
    zoomCustomerMap(1,pin);
    return;
  }
  drawCustomerMap();
}
function openMapClient(key) {
  selectMapClient(key);
  $('map-client-details')?.focus();
}
async function mapAction(action,key) {
  const row=mapCustomers.find(item=>item.key===key);
  if(!row)return;
  if(action==='mapClient')return openMapClient(key);
  if(action==='mapZoomClient'&&row.pin)return zoomCustomerMap(2,row.pin);
  if(action==='mapPick'){
    mapPick=mapPick?null:{location:null};
    drawCustomerMap();
    return;
  }
  if(action==='mapNote'){
    show('添加客户备注','<form><label>备注<textarea name="text" required maxlength="500"></textarea></label></form>');
    submit('保存备注',async data=>{await api('/api/customer-map/note',{visitId:row.editVisit,text:data.get('text')});dialog.close();await refreshMap(key);notify('客户备注已保存。');});
    return;
  }
  if(action==='mapSave'){
    const lat=$('pin-lat').value;
    const lng=$('pin-lng').value;
    if(lat===''||lng==='')throw new Error('请在地图上标点或填写经纬度。');
    await api('/api/customer-map/pin',{visitId:row.editVisit,lat:Number(lat),lng:Number(lng)});
    await refreshMap(key);
    notify('公司位置已保存。');
  }
}
async function refreshMap(key){
  const {rows}=await api('/api/customer-map');
  if(page!=='map')return;
  mapCustomers=rows;
  selectMapClient(key);
}

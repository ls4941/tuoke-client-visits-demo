const drivingLimit = 8;
let roadMapMode = 'road';
let drivingOwner = '';
let drivingExamples = false;
const ningboDrivingExamples = [
  {key:'drive-example-1',name:'北仑制造客户（示例）',address:'宁波市北仑区 · 新碶',pin:{lat:29.9211,lng:121.8423}},
  {key:'drive-example-2',name:'鄞州商贸客户（示例）',address:'宁波市鄞州区 · 东部新城',pin:{lat:29.8674,lng:121.6282}},
  {key:'drive-example-3',name:'海曙供应链客户（示例）',address:'宁波市海曙区 · 望春',pin:{lat:29.8794,lng:121.4928}},
  {key:'drive-example-4',name:'镇海工业客户（示例）',address:'宁波市镇海区 · 骆驼',pin:{lat:29.9751,lng:121.5923}}
];
const drivingStops = new Set();

function amapPoint(pin) {
  const point = toAmapCoordinates(pin);
  return point.lng.toFixed(6) + ',' + point.lat.toFixed(6);
}

function amapEmbed(kind, options) {
  const url = new URL('https://www.amap.com/ssr/embed/' + kind);
  url.search = new URLSearchParams({ platform: 'pc', src: 'tuoke_tuoke', ...options });
  return url.href;
}

function roadFrame(url, title) {
  const frame = document.createElement('iframe');
  frame.className = 'road-frame';
  frame.title = title;
  frame.referrerPolicy = 'no-referrer';
  frame.src = url;
  return frame;
}

// Subset dynamic programming. Costs may differ by direction.
function shortestVisitOrder(costs, stopCount, finish) {
  const states = 1 << stopCount;
  const dp = Array.from({length: states}, () => Array(stopCount).fill(Infinity));
  const parent = Array.from({length: states}, () => Array(stopCount).fill(-1));
  for (let j = 0; j < stopCount; j++) dp[1 << j][j] = costs[0][j + 1];
  for (let mask = 1; mask < states; mask++) {
    for (let j = 0; j < stopCount; j++) {
      if (!Number.isFinite(dp[mask][j])) continue;
      for (let k = 0; k < stopCount; k++) {
        if (mask & (1 << k)) continue;
        const next = mask | (1 << k);
        const candidate = dp[mask][j] + costs[j + 1][k + 1];
        if (candidate < dp[next][k]) {
          dp[next][k] = candidate;
          parent[next][k] = j;
        }
      }
    }
  }
  let mask = states - 1;
  let tail = -1;
  let total = Infinity;
  for (let j = 0; j < stopCount; j++) {
    const candidate = dp[mask][j] + (finish === null ? 0 : costs[j + 1][finish]);
    if (candidate < total) { total = candidate; tail = j; }
  }
  const order = [];
  while (tail >= 0) {
    order.unshift(tail + 1);
    const previous = parent[mask][tail];
    mask ^= 1 << tail;
    tail = previous;
  }
  return { order, total };
}

function mountDrivingWorkspace(customer) {
  const owner = mode + ':' + actor;
  if (drivingOwner !== owner) {
    drivingOwner = owner;
    drivingStops.clear();
    drivingExamples = false;
  }
  const distribution = screen.querySelector('.map-board');
  const area = document.createElement('div');
  area.className = 'road-map';
  area.innerHTML = '<div class="button-row"><button type="button" data-layer="road">高德地图</button>' +
    '<button type="button" data-layer="pins">客户点位图</button></div><div class="road-map-stage"></div>';
  distribution.before(area);
  const stage = area.querySelector('.road-map-stage');
  const online = roadMapMode === 'road' && !mapPick && navigator.onLine;
  for (const el of [distribution, screen.querySelector('.map-zoom-tools'), screen.querySelector('.map-caption'), screen.querySelector('.map-legend')]) {
    el.hidden = online;
  }
  area.querySelectorAll('[data-layer]').forEach(button => {
    button.className = (button.dataset.layer === 'road') === online ? 'primary' : 'secondary';
    button.setAttribute('aria-pressed', String((button.dataset.layer === 'road') === online));
    button.onclick = () => {
      if (button.dataset.layer === 'road' && (mapPick || !navigator.onLine)) {
        notify(mapPick ? '请先保存或取消标点。' : '离线时可以使用客户点位图。');
        return;
      }
      roadMapMode = button.dataset.layer;
      drawCustomerMap();
      screen.querySelector('[data-layer="' + roadMapMode + '"]').focus();
    };
  });
  if (online) {
    const center = customer?.pin ?? (mapMode === 'china' ? {lat: 35, lng: 105} :
      mapMode === 'world' ? {lat: 26, lng: 110} : COMPANY_LOCATION);
    const [lng, lat] = amapPoint(center).split(',');
    const url = amapEmbed('view', {lng, lat, zoom: customer?.pin ? '15' : {company:'12',china:'5',world:'3'}[mapMode]});
    stage.append(roadFrame(url,'高德客户区域地图'));
    const link = document.createElement('a');
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.className = 'road-open';
    link.textContent = '在新窗口打开地图';
    stage.append(link);
  }
  if (customer?.pin) {
    const controls = $('map-client-details').querySelector('.button-row');
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'secondary';
    add.textContent = drivingStops.has(customer.key) ? '已加入驾车路线' : '加入驾车路线';
    add.onclick = () => {
      if (!drivingStops.has(customer.key) && drivingStops.size >= drivingLimit) {
        notify('每次最多安排 ' + drivingLimit + ' 家客户。');
        return;
      }
      const field = [...document.querySelectorAll('#driving-customer-list input')].find(input => input.value === customer.key);
      if (field) { field.checked = true; field.dispatchEvent(new Event('change',{bubbles:true})); }
      else {drivingStops.add(customer.key);renderDrivingPlanner($('driving-planner'));}
      focusDrivingPlanner();
    };
    controls?.append(add);
  }
  const map = screen.querySelector('.map-workspace');
  const layout = document.createElement('div');
  layout.className = 'driving-map-layout';
  const panel = document.createElement('section');
  panel.id = 'driving-planner';
  panel.className = 'card driving-planner';
  map.before(layout);
  layout.append(map,panel);
  renderDrivingPlanner(panel);
  $('driving-open').onclick = focusDrivingPlanner;
}

function focusDrivingPlanner() {
  $('driving-search').focus();
}

function renderDrivingPlanner(panel) {
  const customers = drivingExamples ? [...ningboDrivingExamples,...mapCustomers] : mapCustomers;
  const valid = customers.filter(customer => customer.pin);
  for (const key of drivingStops) if (!valid.some(customer => customer.key === key)) drivingStops.delete(key);
  panel.innerHTML = '<h2>自驾拜访规划</h2>' +
    '<label>搜索客户<input id="driving-search" type="search" placeholder="客户公司或地址"></label>' +
    (mode === 'demo' ? '<button type="button" class="secondary" id="driving-example">载入宁波演示客户</button>' : '') +
    '<p id="driving-count" class="muted"></p><div id="driving-customer-list" class="driving-customer-list"></div>' +
    '<div class="driving-settings"><label>起点<select id="driving-start"><option value="company">公司</option><option value="current">当前位置</option></select></label>' +
    '<label class="driving-return"><input type="checkbox" id="driving-return"> 拜访后返回公司</label></div>' +
    '<button type="button" class="primary" id="driving-plan">规划拜访顺序</button>' +
    '<p role="status" id="driving-status" class="muted"></p><div id="driving-result"></div>';
  const sample = $('driving-example');
  if (sample) sample.onclick = () => {
    drivingExamples = true;
    drivingStops.clear();
    ningboDrivingExamples.forEach(customer => drivingStops.add(customer.key));
    renderDrivingPlanner(panel);
    $('driving-return').checked = true;
    $('driving-plan').focus();
  };
  const list = $('driving-customer-list');
  const search = $('driving-search');
  const plan = $('driving-plan');
  const result = $('driving-result');
  const status = $('driving-status');
  let revision = 0;
  function invalidate() {
    revision++;
    result.replaceChildren();
    status.textContent = '';
    plan.disabled = drivingStops.size === 0;
    $('driving-count').textContent = '已选 ' + drivingStops.size + ' / ' + drivingLimit + ' 家' +
      (customers.length > valid.length ? ' · ' + (customers.length - valid.length) + ' 家还未标注点位' : '');
  }
  function drawList() {
    const filter = search.value.trim().toLocaleLowerCase();
    list.innerHTML = customers.filter(customer => (customer.name + ' ' + (customer.address ?? '')).toLocaleLowerCase().includes(filter))
      .map(customer => '<label><input type="checkbox" value="' + clean(customer.key) + '"' +
        (drivingStops.has(customer.key) ? ' checked' : '') + (customer.pin ? '' : ' disabled') +
        '><span><strong>' + clean(customer.name) + '</strong><small>' +
        clean(customer.pin ? customer.address : '待标注公司点位') + '</small></span></label>').join('') || '<p class="empty">没有找到客户。</p>';
  }
  search.oninput = drawList;
  list.onchange = event => {
    const field = event.target;
    if (field.checked && drivingStops.size >= drivingLimit) {
      field.checked = false;
      status.textContent = '每次最多安排 ' + drivingLimit + ' 家客户。';
      return;
    }
    if (field.checked) drivingStops.add(field.value);
    else drivingStops.delete(field.value);
    invalidate();
  };
  $('driving-start').onchange = invalidate;
  $('driving-return').onchange = invalidate;
  drawList();
  invalidate();
  plan.onclick = async () => {
    const current = ++revision;
    const stops = valid.filter(customer => drivingStops.has(customer.key));
    const returnToCompany = $('driving-return').checked;
    let useLocation = $('driving-start').value === 'current';
    plan.disabled = true;
    result.replaceChildren();
    status.textContent = useLocation ? '正在定位…' : '正在计算拜访顺序…';
    try {
      const start = useLocation ? await new Promise((resolve,reject) => {
        if (!navigator.geolocation) { reject(new Error('浏览器无法读取位置，请选择公司为起点。')); return; }
        navigator.geolocation.getCurrentPosition(({coords}) => resolve({lat:coords.latitude,lng:coords.longitude}),
          () => reject(new Error('无法读取当前位置，请允许定位或选择公司为起点。')), {timeout:8000,maximumAge:0});
      }) : COMPANY_LOCATION;
      if (!plan.isConnected || current !== revision) return;
      const points = [start, ...stops.map(customer => customer.pin)];
      const finish = returnToCompany ? (useLocation ? points.length : 0) : null;
      if (returnToCompany && useLocation) points.push(COMPANY_LOCATION);
      let road;
      if (navigator.onLine && desktopMode) {
        status.textContent = '正在查询高德驾车耗时（未配置时按直线预排）…';
        try {
          const response = await fetch('/amap-matrix',{method:'POST',
            headers:{'Content-Type':'application/json','X-Tuoke-Launch':'1'},
            body:JSON.stringify({points:points.map(amapPoint)}),signal:AbortSignal.timeout(16000)});
          if (response.ok) road = await response.json();
        } catch {}
      }
      if (!plan.isConnected || current !== revision) return;
      const costs = road?.seconds ?? points.map(from => points.map(to => straightLineKm(from,to)));
      const chosen = shortestVisitOrder(costs,stops.length,finish);
      if (chosen.order.length !== stops.length) throw new Error('有客户之间没有可用的驾车路线，请检查点位。');
      const visitSequence = [0,...chosen.order,...(finish === null ? [] : [finish])];
      status.textContent = road ? '按高德预计驾车耗时排序' :
        '按直线距离预排。高德地图可计算此顺序的道路路线；按道路耗时重排需配置高德 Web 服务。';
      showDrivingResult(result,stops,points,visitSequence,finish,useLocation,chosen,road);
    } catch (error) {
      if (plan.isConnected && current === revision) status.textContent = error.message;
    } finally {
      if (plan.isConnected && current === revision) plan.disabled = false;
    }
  };
}

function showDrivingResult(result, stops, points, sequence, finish, useLocation, chosen, road) {
  const km = new Intl.NumberFormat('zh-CN',{maximumFractionDigits:1});
  const totalKm = road ? sequence.slice(1).reduce((sum,index,i) => sum + road.meters[sequence[i]][index],0)/1000 : chosen.total;
  const marker = (index,label) => amapPoint(points[index]) + ',' + label;
  const labels = sequence.map((index,i) => i === 0 ? (useLocation ? '当前位置' : '公司') :
    i === sequence.length - 1 && finish !== null ? '返回公司' : '客户 ' + i);
  const locations = sequence.map((index,i) => marker(index,labels[i]));
  const url = amapEmbed('dir',{from:locations[0],to:locations.at(-1),via:locations.slice(1,-1).join(';'),type:'car',policy:'2'});
  const time = road ? ' · 预计驾车 ' + Math.round(chosen.total/60) + ' 分钟' : '';
  result.innerHTML = '<h3>拜访顺序</h3><p><strong>' + km.format(totalKm) + ' 公里</strong>' +
    (road ? time + '（不含停留）' : ' · 直线合计') + '</p><ol>' +
    sequence.map((index,i) => '<li>' + clean(i === 0 || (i === sequence.length - 1 && finish !== null) ?
      labels[i] : stops[index - 1].name) + '</li>').join('') + '</ol>' +
    '<p class="muted">打开高德时会发送路线坐标。</p><div class="button-row">' +
    '<button class="secondary" type="button" data-route-map>加载高德驾车图</button>' +
    '<a class="secondary deploy-download" target="_blank" rel="noopener noreferrer" href="' + clean(url) + '">在高德查看整条路线</a></div>';
  result.querySelector('[data-route-map]').onclick = () => {
    if (!navigator.onLine) { notify('联网后可以加载高德路线。'); return; }
    const map = screen.querySelector('.road-map-stage');
    screen.querySelectorAll('.map-board,.map-zoom-tools,.map-caption,.map-legend').forEach(element => {element.hidden = true;});
    screen.querySelectorAll('[data-layer]').forEach(button => {
      button.className = 'secondary';
      button.setAttribute('aria-pressed', 'false');
    });
    map.replaceChildren(roadFrame(url,'高德多站驾车路线'));
    map.scrollIntoView({block:'nearest'});
  };
}

const xiaotuo = { actor: null, request: null, signature: '', previous: {} };

function xiaotuoTasks(data, person, now = Date.now()) {
  const today = clock(now).slice(0, 10);
  const tomorrow = clock(now + 86400000).slice(0, 10);
  const tasks = [];
  for (const visit of data.visits) {
    const timestamp = Date.parse(visit.plan.appointment);
    const due = Number.isFinite(timestamp) ? clock(timestamp).slice(0, 10) : '';
    const name = visit.plan.name || '未命名客户';
    if (visit.owner === person && visit.status === 'planned' && due && due <= tomorrow) {
      const overdue = checkInOverdue(visit, now);
      tasks.push({ name, label: overdue ? '打卡已过约定时间' : '待打卡', when: fmt(visit.plan.appointment),
        group: overdue ? 'urgent' : due === tomorrow ? 'tomorrow' : 'today', id: visit.id, action: 'pendingCheckIn' });
    }
    if (visit.owner === person && visit.status === 'returned') {
      tasks.push({ name, label: '补录被退回', group: 'urgent', id: visit.id, action: 'pendingCheckIn' });
    }
    if (visit.owner === person && visit.status === 'checked') {
      tasks.push({ name, label: '待补齐资料', group: 'today', id: visit.id, action: 'pendingCheckIn' });
    }
    if (visit.canReview) {
      tasks.push({ name, label: '待我审批', group: 'today', id: visit.id, action: 'review' });
    }
  }
  for (const flow of data.flow.filter(needsFollowup)) {
    tasks.push({ name: flow.name || '未命名客户', label: '待跟进', when: flow.next,
      group: flow.next && flow.next < today ? 'urgent' : 'today', action: 'flow' });
  }
  return tasks;
}

function mountXiaotuo() {
  document.body.insertAdjacentHTML('beforeend', `
    <aside id="xiaotuo" aria-label="小拓助手">
      <button type="button" id="xiaotuo-toggle" aria-label="打开小拓助手" aria-expanded="false" aria-controls="xiaotuo-panel">
        <span class="xiaotuo-face" aria-hidden="true"></span><span>小拓</span><span id="xiaotuo-badge" hidden></span>
      </button>
      <section id="xiaotuo-panel" aria-labelledby="xiaotuo-title" hidden>
        <header><div><strong id="xiaotuo-title">小拓</strong><small id="xiaotuo-mode">待办助手</small></div>
          <button type="button" id="xiaotuo-close" aria-label="关闭小拓">×</button></header>
        <div id="xiaotuo-scroll">
          <div id="xiaotuo-summary"></div>
          <div id="xiaotuo-chat" role="log" aria-label="小拓对话"></div>
        </div>
        <div class="xiaotuo-prompts"><button type="button" data-xiaotuo-question="今天先做什么？">今天先做什么</button>
          <button type="button" data-xiaotuo-question="明天有什么拜访？">明日拜访</button></div>
        <form id="xiaotuo-form"><input id="xiaotuo-input" aria-label="发消息给小拓" placeholder="问问小拓…" maxlength="400" required>
          <button class="primary" type="submit">发送</button></form>
      </section>
    </aside>`);
  const panel = $('xiaotuo-panel');
  const toggle = $('xiaotuo-toggle');
  function setOpen(open) {
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? '收起小拓助手' : '打开小拓助手');
    if (open) {
      refreshXiaotuo();
      $('xiaotuo-input').focus();
    } else toggle.focus();
  }
  toggle.addEventListener('click', () => setOpen(panel.hidden));
  $('xiaotuo-close').addEventListener('click', () => setOpen(false));
  panel.addEventListener('keydown', event => { if (event.key === 'Escape') setOpen(false); });
  panel.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.dataset.xiaotuoQuestion) {
      askXiaotuo(button.dataset.xiaotuoQuestion);
    } else if (button.dataset.xiaotuoAction) {
      setOpen(false);
      const visit = button.dataset.visit && byId(button.dataset.visit);
      if (visit) detail(visit);
      else openTaskCard(button.dataset.xiaotuoAction);
    }
  });
  $('xiaotuo-form').addEventListener('submit', event => {
    event.preventDefault();
    const input = $('xiaotuo-input');
    if (askXiaotuo(input.value)) input.value = '';
  });
  if (xiaotuoLoopback()) {
    fetch('/xiaotuo-status', { cache: 'no-store' }).then(response => response.ok ? response.json() : null)
      .then(status => { $('xiaotuo-mode').textContent = status?.ready ? '本机模型 · 待办助手' : '待办助手 · 本机模型待安装'; })
      .catch(() => {});
  }
}

function xiaotuoLoopback() {
  return typeof mode !== 'undefined' && mode === 'demo' && desktopMode;
}

function refreshXiaotuo() {
  if (!state) return;
  if (!$('xiaotuo')) mountXiaotuo();
  const identity = mode + ":" + state.me.id;
  if (xiaotuo.actor !== identity) {
    xiaotuo.request?.abort();
    xiaotuo.request = null;
    xiaotuo.actor = identity;
    xiaotuo.previous = {};
    xiaotuo.signature = '';
    $('xiaotuo-chat').replaceChildren();
    $('xiaotuo-input').value = '';
    $('xiaotuo-form').querySelector('button').disabled = false;
  }
  const tasks = xiaotuoTasks(state, state.me.id);
  const urgent = tasks.filter(task => task.group === 'urgent').length;
  const today = tasks.filter(task => task.group === 'today').length;
  const badge = $('xiaotuo-badge');
  badge.hidden = !urgent && !today;
  badge.textContent = String(urgent || today);
  badge.classList.toggle('urgent', !!urgent);
  badge.setAttribute('aria-label', urgent ? urgent + ' 项紧急事项' : today + ' 项今日待办');

  const signature = JSON.stringify(tasks);
  if (signature === xiaotuo.signature) return;
  xiaotuo.signature = signature;
  const summary = $('xiaotuo-summary');
  summary.replaceChildren();
  if (!urgent && !today) summary.append('今天没有待办或紧急事项。');
  for (const [group, title] of [['urgent', '优先处理'], ['today', '今日待办']]) {
    const items = tasks.filter(task => task.group === group);
    if (!items.length) continue;
    const heading = document.createElement('h3');
    heading.textContent = title + ' · ' + items.length;
    summary.append(heading);
    for (const task of items.slice(0, 4)) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.xiaotuoAction = task.action;
      if (task.id != null) button.dataset.visit = task.id;
      button.textContent = task.label + ' · ' + task.name + (task.when ? ' · ' + task.when : '');
      summary.append(button);
    }
    if (items.length > 4) {
      const hint = document.createElement('small');
      hint.textContent = '其余 ' + (items.length - 4) + ' 项可在工作台查看。';
      summary.append(hint);
    }
  }
}

function xiaotuoMessage(content, own = false) {
  const line = document.createElement('p');
  line.className = own ? 'xiaotuo-own' : 'xiaotuo-reply';
  line.textContent = content;
  const log = $('xiaotuo-chat');
  log.append(line);
  while (log.childElementCount > 20) log.firstElementChild.remove();
  const scroll = $('xiaotuo-scroll');
  scroll.scrollTop = scroll.scrollHeight;
  return line;
}

function xiaotuoTaskReply(question, tasks) {
  let groups;
  let heading;
  if (/明天|明日/.test(question)) { groups = ['tomorrow']; heading = '明日待打卡'; }
  else if (/紧急|逾期|过期|优先|先做/.test(question)) {
    groups = tasks.some(task => task.group === 'urgent') ? ['urgent'] : ['today'];
    heading = groups[0] === 'urgent' ? '优先处理' : '今天没有紧急事项。今日待办';
  } else if (/今日待办|今天要|今天有|今天还有|待办事项|今日拜访|我的待办|待处理|还有什么要做/.test(question)) {
    groups = ['urgent', 'today']; heading = '今日及未处理事项';
  } else return '';
  const matches = groups.flatMap(group => tasks.filter(task => task.group === group));
  const lines = matches.slice(0, 8).map(task => '• ' + task.label + ' · ' + task.name + (task.when ? ' · ' + task.when : ''));
  if (matches.length > 8) lines.push('其余 ' + (matches.length - 8) + ' 项可在工作台查看。');
  return [heading + ' · ' + matches.length + ' 项', ...lines].join('\n');
}

function askXiaotuo(value) {
  const question = value.trim();
  if (!question || xiaotuo.request || !state) return false;
  const tasks = xiaotuoTasks(state, state.me.id);
  xiaotuoMessage(question, true);
  const reply = xiaotuoTaskReply(question, tasks);
  if (reply) xiaotuoMessage(reply);
  else if (!xiaotuoLoopback()) xiaotuoMessage('这里可以查看今日待办、紧急事项和明日拜访。本机模型对话请在 Windows 演示程序中使用。');
  else runXiaotuoModel(question);
  return true;
}

async function runXiaotuoModel(question) {
  const request = new AbortController();
  xiaotuo.request = request;
  const send = $('xiaotuo-form').querySelector('button');
  send.disabled = true;
  const line = xiaotuoMessage('小拓正在整理…');
  try {
    const response = await fetch('/xiaotuo-chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Tuoke-Launch': '1' },
      body: JSON.stringify({ question, ...xiaotuo.previous }), signal: request.signal
    });
    const result = await response.json();
    if (xiaotuo.request !== request) return;
    if (response.ok) {
      xiaotuo.previous = { previousQuestion: question, previousReply: Array.from(result.reply).slice(0, 500).join('') };
      $('xiaotuo-mode').textContent = '本机模型 · 待办助手';
    }
    line.textContent = response.ok ? result.reply : (result.error || '暂时无法打开本机模型。');
  } catch {
    if (xiaotuo.request === request) line.textContent = '本机模型连接中断。仍可以查看小拓的待办摘要。';
  } finally {
    if (xiaotuo.request === request) {
      xiaotuo.request = null;
      send.disabled = false;
      $('xiaotuo-scroll').scrollTop = $('xiaotuo-scroll').scrollHeight;
    }
  }
}

import { supabase, configured, pushConfigured, VAPID_PUBLIC_KEY } from './supabase.js';
import { releaseDevice } from './device-cleanup.js';
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
let user = null, profile = null, tasks = [], goals = [], sessions = [];
let currentView = 'overview', taskMode = 'list', calendarDate = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
const validViews = new Set(['overview', 'tasks', 'calendar', 'goals', 'focus', 'analytics', 'planner', 'review', 'notifications', 'settings']);
let timerTotalSeconds = 25 * 60, timerSeconds = 25 * 60, timerInterval = null, timerRunning = false, targetEndTime = null, toastTimeout = null;
const defaultTitle = 'Workspace — PULSE';

const todayISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const escapeHTML = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function toast(msg) {
  const el = $('#toast');
  if (!el) return;
  clearTimeout(toastTimeout);
  el.textContent = msg;
  el.classList.add('show');
  toastTimeout = setTimeout(() => el.classList.remove('show'), 2800);
}

function confirmAction(title, message, acceptLabel = 'Delete') {
  const modal = $('#confirmModal');
  if (!modal) return Promise.resolve(window.confirm(message));
  $('#confirmTitle').textContent = title;
  $('#confirmMessage').textContent = message;
  const acceptBtn = $('#confirmAccept');
  acceptBtn.textContent = acceptLabel;
  return new Promise(resolve => {
    const cleanup = result => {
      acceptBtn.removeEventListener('click', onAccept);
      modal.removeEventListener('cancel', onCancel);
      cancelBtns.forEach(b => b.removeEventListener('click', onCancel));
      if (modal.open) modal.close();
      resolve(result);
    };
    const onAccept = () => cleanup(true);
    const onCancel = () => cleanup(false);
    const cancelBtns = $$('[data-confirm-cancel]');
    acceptBtn.addEventListener('click', onAccept);
    modal.addEventListener('cancel', onCancel);
    cancelBtns.forEach(b => b.addEventListener('click', onCancel));
    modal.showModal();
  });
}

function setSidebarOpen(open) {
  const sidebar = $('#sidebar');
  const backdrop = $('#sidebarBackdrop');
  const menu = $('#mobileMenu');
  if (!sidebar) return;
  sidebar.classList.toggle('open', open);
  backdrop?.classList.toggle('open', open);
  menu?.setAttribute('aria-expanded', String(open));
}

function showView(view, updateHash = true) {
  if (!validViews.has(view) || !document.getElementById(`view-${view}`)) view = 'overview';
  currentView = view;
  $$('.view').forEach(v => v.classList.toggle('active', v.id === `view-${view}`));
  $$('.nav-item[data-view]').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  const crumb = $('#crumb');
  if (crumb) crumb.textContent = view[0].toUpperCase() + view.slice(1);
  setSidebarOpen(false);
  if (view === 'calendar') renderCalendar();
  if (view === 'analytics') renderAnalytics();
  if (view === 'planner') renderPlanner();
  if (view === 'review') renderWeeklyReview();
  if (view === 'notifications') renderNotifications();
  if (updateHash && location.hash !== `#${view}`) location.hash = view;
}

$$('[data-view]').forEach(b => b.addEventListener('click', () => showView(b.dataset.view)));
$$('[data-goto]').forEach(b => b.addEventListener('click', () => showView(b.dataset.goto)));
window.addEventListener('hashchange', () => showView(location.hash.slice(1), false));

$('#mobileMenu')?.addEventListener('click', () => setSidebarOpen(!$('#sidebar')?.classList.contains('open')));
$('#sidebarBackdrop')?.addEventListener('click', () => setSidebarOpen(false));
document.addEventListener('pointerdown', event => {
  const sidebar = $('#sidebar'), menu = $('#mobileMenu');
  if (sidebar?.classList.contains('open') && !sidebar.contains(event.target) && !menu?.contains(event.target)) {
    setSidebarOpen(false);
  }
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && $('#sidebar')?.classList.contains('open')) {
    setSidebarOpen(false);
    return;
  }
  if (
    event.key.toLowerCase() === 'n' &&
    !event.metaKey && !event.ctrlKey && !event.altKey &&
    !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName) &&
    !document.querySelector('dialog[open]')
  ) {
    event.preventDefault();
    openTaskModal();
  }
});

function getPreferredTheme() {
  const saved = localStorage.getItem('pulse-theme');
  if (saved === 'light' || saved === 'dark') return saved;
  return window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

function applyTheme(theme) {
  const safeTheme = theme === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.theme = safeTheme;
  document.body.dataset.theme = safeTheme;
  localStorage.setItem('pulse-theme', safeTheme);
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.content = safeTheme === 'light' ? '#f4f0e9' : '#17191c';
  $$('button[data-theme]').forEach(b => b.classList.toggle('selected', b.dataset.theme === safeTheme));
}

function applyThemeAnimated(theme, sourceEl = null) {
  const safeTheme = theme === 'light' ? 'light' : 'dark';
  const prefersReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const current = document.documentElement.dataset.theme || document.body.dataset.theme;
  if (prefersReduced || typeof document.startViewTransition !== 'function' || current === safeTheme) {
    applyTheme(safeTheme);
    return;
  }

  let x = window.innerWidth;
  let y = 0;
  if (sourceEl && typeof sourceEl.getBoundingClientRect === 'function') {
    const r = sourceEl.getBoundingClientRect();
    x = r.left + r.width / 2;
    y = r.top + r.height / 2;
  }
  const endRadius = Math.hypot(
    Math.max(x, window.innerWidth - x),
    Math.max(y, window.innerHeight - y)
  );

  const transition = document.startViewTransition(() => applyTheme(safeTheme));
  transition.ready.then(() => {
    document.documentElement.animate(
      {
        clipPath: [
          `circle(0px at ${x}px ${y}px)`,
          `circle(${endRadius}px at ${x}px ${y}px)`
        ]
      },
      {
        duration: 460,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        pseudoElement: '::view-transition-new(root)'
      }
    );
  }).catch(() => {});
}

async function saveTheme(theme, sourceEl = null) {
  applyThemeAnimated(theme, sourceEl);
  if (!user || !configured) return;
  const { error } = await supabase.from('profiles').update({ theme }).eq('id', user.id);
  if (error) toast('Theme changed on this device, but could not be saved to your profile.');
}

applyTheme(getPreferredTheme());
$('#themeToggle')?.addEventListener('click', e => saveTheme(document.body.dataset.theme === 'dark' ? 'light' : 'dark', e.currentTarget));
$$('button[data-theme]').forEach(b => b.addEventListener('click', e => saveTheme(b.dataset.theme, e.currentTarget)));
window.addEventListener('storage', event => {
  if (event.key === 'pulse-theme' && (event.newValue === 'light' || event.newValue === 'dark')) {
    applyTheme(event.newValue);
  }
});

$('#todayLabel').textContent = new Intl.DateTimeFormat('en', { weekday: 'short', month: 'short', day: 'numeric' }).format(new Date());

function taskLabel(status) {
  return status === 'in_progress' ? 'In progress' : status === 'completed' ? 'Completed' : 'To do';
}

function dueLabel(date, completed = false) {
  if (!date) return 'No due date';
  const today = todayISO();
  if (date === today) return 'Today';
  const d = new Date(date + 'T12:00:00');
  const formatted = d.toLocaleDateString('en', { month: 'short', day: 'numeric' });
  return date < today && !completed ? `Overdue · ${formatted}` : formatted;
}

function dueClass(task) {
  if (!task.due_date || task.status === 'completed') return '';
  const today = todayISO();
  if (task.due_date < today) return 'is-overdue';
  if (task.due_date === today) return 'is-today';
  return '';
}

async function renderProfile() {
  if (profile?.theme) applyTheme(profile.theme);
  const name = profile?.full_name || user.user_metadata?.full_name || user.email.split('@')[0];
  $('#sidebarName').textContent = name;
  $('#sidebarEmail').textContent = user.email;
  const avatarEl = $('#avatarInitial');
  avatarEl.textContent = (name[0] || 'P').toUpperCase();
  if (profile?.avatar_path) {
    const { data, error } = await supabase.storage.from('profile-avatars').createSignedUrl(profile.avatar_path, 3600);
    if (!error && data?.signedUrl) {
      const img = document.createElement('img');
      img.src = data.signedUrl;
      img.alt = '';
      img.className = 'sidebar-avatar-image';
      avatarEl.replaceChildren(img);
    }
  }
  $('#welcomeTitle').textContent = `Good ${new Date().getHours() < 12 ? 'morning' : new Date().getHours() < 18 ? 'afternoon' : 'evening'}, ${name.split(' ')[0]}.`;
}

async function loadData() {
  const content = $('#appContent');
  content?.classList.add('is-loading');
  try {
    const requests = await Promise.all([
      supabase.from('tasks').select('*').order('created_at', { ascending: false }),
      supabase.from('goals').select('*').order('created_at', { ascending: false }),
      supabase.from('focus_sessions').select('*').order('created_at', { ascending: false }),
      supabase.from('profiles').select('*').eq('id', user.id).maybeSingle()
    ]);
    const labels = ['Tasks', 'Goals', 'Focus sessions', 'Profile'];
    const errors = [];
    requests.forEach((r, i) => {
      if (r.error) errors.push(`${labels[i]}: ${r.error.message}`);
    });
    tasks = requests[0].error ? [] : (requests[0].data || []);
    goals = requests[1].error ? [] : (requests[1].data || []);
    sessions = requests[2].error ? [] : (requests[2].data || []);
    profile = requests[3].error
      ? { full_name: user.user_metadata?.full_name || '', theme: null }
      : (requests[3].data || { full_name: user.user_metadata?.full_name || '' });
    await renderAll();
    if (errors.length) toast(`Some workspace data could not load. ${errors.join(' · ')}`);
  } finally {
    content?.classList.remove('is-loading');
  }
}

async function renderAll() {
  await renderProfile();
  renderOverview();
  renderTasks();
  renderGoals();
  renderFocusStats();
  $('#taskNavCount').textContent = tasks.filter(t => t.status !== 'completed').length;
  renderPlanner();
  renderWeeklyReview();
  renderNotifications();
  if (currentView === 'calendar') renderCalendar();
  if (currentView === 'analytics') renderAnalytics();
}

function formatActivityTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en', { month: 'short', day: 'numeric' }) + ' · ' + d.toLocaleTimeString('en', { hour: 'numeric', minute: '2-digit' });
}

function renderOverview() {
  const open = tasks.filter(t => t.status !== 'completed').length;
  const done = tasks.filter(t => t.status === 'completed').length;
  const active = goals.filter(g => g.progress < 100);
  const gp = active.length ? Math.round(active.reduce((a, g) => a + g.progress, 0) / active.length) : 0;
  const mins = sessions.filter(s => (s.session_type || 'focus') === 'focus').reduce((a, s) => a + (s.duration_minutes || 0), 0);
  $('#openCount').textContent = open;
  $('#completedCount').textContent = done;
  $('#goalProgress').textContent = gp + '%';
  $('#focusTotal').textContent = mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins}m`;

  const todayKey = todayISO();
  const dueOrOverdue = tasks
    .filter(t => t.status !== 'completed' && t.due_date && t.due_date <= todayKey)
    .sort((a, b) => a.due_date.localeCompare(b.due_date) || taskScore(b) - taskScore(a));
  $('#todayTasks').innerHTML = dueOrOverdue.length
    ? dueOrOverdue.slice(0, 5).map(taskRow).join('')
    : '<div class="empty-state"><span>✳</span><b>A little breathing room.</b><small>No overdue or due-today tasks. Add a task whenever you’re ready.</small></div>';
  bindTaskActions($('#todayTasks'));

  const weekAgo = new Date(Date.now() - 7 * 86400000);
  const weekDoneTasks = tasks.filter(t => t.status === 'completed' && t.completed_at && new Date(t.completed_at) > weekAgo);
  const weekDone = weekDoneTasks.length;
  // Total = tasks created this week plus tasks finished this week (a task can be both), so done <= total.
  const weekTotal = new Set([...tasks.filter(t => t.created_at && new Date(t.created_at) > weekAgo), ...weekDoneTasks].map(t => t.id)).size;
  const pct = weekTotal ? Math.round(weekDone / weekTotal * 100) : 0;
  $('#weekPercent').textContent = pct + '%';
  $('#weekRing').style.setProperty('--progress', pct * 3.6 + 'deg');
  $('#weekDone').textContent = weekDone;
  $('#weekLeft').textContent = Math.max(0, weekTotal - weekDone);
  $('#weekBars').innerHTML = Array.from({ length: 7 }, (_, i) => {
    const day = new Date();
    day.setDate(day.getDate() - (6 - i));
    const d = day.toLocaleDateString('en', { weekday: 'narrow' });
    const n = tasks.filter(t => t.status === 'completed' && t.completed_at && new Date(t.completed_at).toDateString() === day.toDateString()).length;
    return `<div><i style="height:${Math.min(100, 12 + n * 22)}%"></i><small>${d}</small></div>`;
  }).join('');

  $('#goalPreview').innerHTML = active.length
    ? active.slice(0, 2).map(g => `<div class="goal-preview-item"><span>${escapeHTML(g.title)}</span><b>${g.progress}%</b><div class="progress"><i style="width:${g.progress}%"></i></div></div>`).join('')
    : '<span class="muted">No active goals yet.</span>';

  const activity = [
    ...tasks.filter(t => t.status === 'completed' && t.completed_at).map(t => ({ kind: 'task', title: t.title, at: t.completed_at })),
    ...sessions.filter(s => s.completed_at || s.created_at).map(s => ({
      kind: 'focus',
      title: `${(s.session_type || 'focus') === 'focus' ? 'Focus' : 'Break'} session · ${s.duration_minutes}m`,
      at: s.completed_at || s.created_at
    }))
  ].sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, 4);

  $('#recentActivity').innerHTML = activity.length
    ? activity.map(a => `<div class="activity-item"><span class="activity-dot ${a.kind}">${a.kind === 'task' ? '✓' : '◷'}</span><div><b>${escapeHTML(a.title)}</b><small>${formatActivityTime(a.at)}</small></div></div>`).join('')
    : '<span class="muted">Complete a task or focus session to see recent activity.</span>';
}

function taskRow(t) {
  return `<div class="task-row" data-id="${t.id}"><button class="task-check ${t.status === 'completed' ? 'checked' : ''}" type="button" data-complete="${t.id}" aria-label="Toggle complete">${t.status === 'completed' ? '✓' : ''}</button><div class="task-main"><b>${escapeHTML(t.title)}</b><small>${escapeHTML(t.description || '')}</small></div><span class="priority priority-${t.priority}">${t.priority}</span><span class="task-status">${taskLabel(t.status)}</span><span class="task-due ${dueClass(t)}">${dueLabel(t.due_date, t.status === 'completed')}</span><button class="more-btn" type="button" data-edit="${t.id}" aria-label="Edit task">✎</button><button class="more-btn delete-task" type="button" data-delete-task="${t.id}" aria-label="Delete task">×</button></div>`;
}

function bindTaskActions(root = document) {
  root.querySelectorAll('[data-complete]').forEach(b => {
    b.onclick = () => toggleTask(b.dataset.complete);
  });
  root.querySelectorAll('[data-edit]').forEach(b => {
    b.onclick = () => openTaskModal(tasks.find(t => t.id === b.dataset.edit));
  });
  root.querySelectorAll('[data-delete-task]').forEach(b => {
    b.onclick = async () => {
      if (!await confirmAction('Delete task?', 'This task will be permanently removed from your workspace.')) return;
      const { error } = await supabase.from('tasks').delete().eq('id', b.dataset.deleteTask);
      if (error) return toast(error.message);
      await loadData();
      toast('Task deleted.');
    };
  });
}

function sortTasks(list) {
  const sort = $('#taskSort')?.value || 'newest';
  const rank = { high: 3, medium: 2, low: 1 };
  const copy = [...list];
  if (sort === 'due') {
    return copy.sort((a, b) => (a.due_date || '9999-12-31').localeCompare(b.due_date || '9999-12-31'));
  }
  if (sort === 'priority') {
    return copy.sort((a, b) => (rank[b.priority] || 0) - (rank[a.priority] || 0));
  }
  if (sort === 'title') {
    return copy.sort((a, b) => (a.title || '').localeCompare(b.title || ''));
  }
  return copy;
}

function renderTasks() {
  const q = ($('#taskSearch')?.value || '').toLowerCase();
  const st = $('#statusFilter')?.value || 'all';
  const pr = $('#priorityFilter')?.value || 'all';
  const filtered = tasks.filter(t => (t.title + ' ' + (t.description || '')).toLowerCase().includes(q) && (st === 'all' || t.status === st) && (pr === 'all' || t.priority === pr));
  const list = sortTasks(filtered);
  if (taskMode === 'list') {
    $('#tasksContainer').innerHTML = `<div class="panel task-table">${list.length ? list.map(taskRow).join('') : '<div class="empty-state">No tasks match this view. Add one to get started.</div>'}</div>`;
    bindTaskActions($('#tasksContainer'));
  } else {
    $('#tasksContainer').innerHTML = `<div class="kanban">${['todo', 'in_progress', 'completed'].map(status => {
      const colItems = list.filter(t => t.status === status);
      return `<div class="kanban-column" data-drop="${status}"><div class="kanban-head"><b>${taskLabel(status)}</b><span>${colItems.length}</span></div>${colItems.length ? colItems.map(t => `<article class="kanban-card" draggable="true" data-drag="${t.id}"><div class="kanban-card-top"><b>${escapeHTML(t.title)}</b><button class="more-btn" type="button" data-edit="${t.id}" aria-label="Edit task">✎</button></div><p>${escapeHTML(t.description || '')}</p><div class="kanban-card-foot"><span class="priority priority-${t.priority}">${t.priority}</span><small class="${dueClass(t)}">${dueLabel(t.due_date, t.status === 'completed')}</small></div></article>`).join('') : '<div class="kanban-empty">Drop tasks here</div>'}</div>`;
    }).join('')}</div>`;
    bindTaskActions($('#tasksContainer'));
    bindDragDrop();
  }
}

function bindDragDrop() {
  $$('[data-drag]').forEach(el => el.addEventListener('dragstart', e => e.dataTransfer.setData('text/plain', el.dataset.drag)));
  $$('[data-drop]').forEach(el => {
    el.addEventListener('dragover', e => {
      e.preventDefault();
      el.classList.add('drag-over');
    });
    el.addEventListener('dragleave', () => el.classList.remove('drag-over'));
    el.addEventListener('drop', async e => {
      e.preventDefault();
      el.classList.remove('drag-over');
      const id = e.dataTransfer.getData('text/plain');
      if (id) await updateTask(id, { status: el.dataset.drop });
    });
  });
}

async function toggleTask(id) {
  const t = tasks.find(x => x.id === id);
  if (!t) return;
  await updateTask(id, { status: t.status === 'completed' ? 'todo' : 'completed' });
}

async function updateTask(id, patch) {
  if (patch.status === 'completed') patch.completed_at = new Date().toISOString();
  else if (patch.status) patch.completed_at = null;
  const { error } = await supabase.from('tasks').update(patch).eq('id', id);
  if (error) return toast(error.message);
  await loadData();
  toast('Task updated.');
}

function openTaskModal(t = null) {
  $('#taskForm').reset();
  $('#taskId').value = t?.id || '';
  $('#taskModalTitle').textContent = t ? 'Edit task' : 'Create a task';
  $('#taskTitle').value = t?.title || '';
  $('#taskDescription').value = t?.description || '';
  $('#taskPriority').value = t?.priority || 'medium';
  $('#taskStatus').value = t?.status || 'todo';
  $('#taskDue').value = t?.due_date || '';
  $('#taskModal').showModal();
}

$('#addTaskBtn').onclick = () => openTaskModal();
$('#overviewAdd').onclick = () => openTaskModal();
$('#quickAdd').onclick = () => openTaskModal();
$('#taskSearch').oninput = renderTasks;
$('#statusFilter').onchange = renderTasks;
$('#priorityFilter').onchange = renderTasks;
$('#taskSort')?.addEventListener('change', renderTasks);
$$('[data-taskmode]').forEach(b => b.onclick = () => {
  taskMode = b.dataset.taskmode;
  $$('[data-taskmode]').forEach(x => x.classList.toggle('selected', x === b));
  renderTasks();
});

$('#taskForm').addEventListener('submit', async e => {
  e.preventDefault();
  const id = $('#taskId').value;
  const existing = id ? tasks.find(t => t.id === id) : null;
  const nextStatus = $('#taskStatus').value;
  const completedAt = nextStatus === 'completed'
    ? (existing?.status === 'completed' && existing?.completed_at ? existing.completed_at : new Date().toISOString())
    : null;
  if (!$('#taskTitle').value.trim()) return toast('Please enter a task title.');
  const payload = {
    user_id: user.id,
    title: $('#taskTitle').value.trim(),
    description: $('#taskDescription').value.trim(),
    priority: $('#taskPriority').value,
    status: nextStatus,
    due_date: $('#taskDue').value || null,
    completed_at: completedAt
  };
  const result = id ? await supabase.from('tasks').update(payload).eq('id', id) : await supabase.from('tasks').insert(payload);
  if (result.error) return toast(result.error.message);
  $('#taskModal').close();
  await loadData();
  toast(id ? 'Task saved.' : 'Task created.');
});

function calendarDateKey(value) {
  return value ? String(value).slice(0, 10) : '';
}

function calendarItems(date) {
  return [
    ...tasks.filter(t => calendarDateKey(t.due_date) === date).map(t => ({ type: 'task', id: t.id, title: t.title, record: t })),
    ...goals.filter(g => calendarDateKey(g.target_date) === date).map(g => ({ type: 'goal', id: g.id, title: g.title, record: g }))
  ];
}

function openCalendarGoal(id) {
  showView('goals');
  requestAnimationFrame(() => {
    const card = document.querySelector(`[data-goal-card="${CSS.escape(id)}"]`);
    if (card) {
      card.scrollIntoView({ behavior: 'smooth', block: 'center' });
      card.classList.add('goal-card-highlight');
      setTimeout(() => card.classList.remove('goal-card-highlight'), 1800);
    }
  });
}

function openCalendarDay(date) {
  const items = calendarItems(date);
  $('#calendarDayTitle').textContent = new Date(`${date}T00:00:00`).toLocaleDateString('en', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  $('#calendarDayTasks').innerHTML = items.length
    ? items.map(item => item.type === 'task'
      ? `<button type="button" class="calendar-day-task" data-day-task="${item.id}"><span class="calendar-day-task-title">${escapeHTML(item.title)}</span><span class="calendar-day-task-meta"><span class="priority priority-${item.record.priority}">${escapeHTML(item.record.priority || 'medium')}</span><span class="task-status">${escapeHTML(taskLabel(item.record.status))}</span></span></button>`
      : `<button type="button" class="calendar-day-task calendar-day-goal" data-day-goal="${item.id}"><span class="calendar-day-task-title">◎ ${escapeHTML(item.title)}</span><span class="calendar-day-task-meta"><span class="goal-event-tag">GOAL</span><span class="task-status">${Number(item.record.progress) || 0}% complete</span></span></button>`
    ).join('')
    : '<p class="muted">No tasks or goals scheduled for this day.</p>';
  $('#calendarDayModal').showModal();
  $$('[data-day-task]').forEach(b => b.onclick = () => {
    const t = tasks.find(t => t.id === b.dataset.dayTask);
    $('#calendarDayModal').close();
    if (t) openTaskModal(t);
  });
  $$('[data-day-goal]').forEach(b => b.onclick = () => {
    const id = b.dataset.dayGoal;
    $('#calendarDayModal').close();
    openCalendarGoal(id);
  });
}

function renderCalendar() {
  const y = calendarDate.getFullYear(), m = calendarDate.getMonth(), mobile = window.matchMedia('(max-width:720px)').matches;
  $('#monthLabel').textContent = calendarDate.toLocaleDateString('en', { month: 'long', year: 'numeric' });
  const first = new Date(y, m, 1), start = (first.getDay() + 6) % 7, days = new Date(y, m + 1, 0).getDate(), names = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  if (mobile) {
    const today = todayISO();
    if (!window.selectedCalendarDate || !window.selectedCalendarDate.startsWith(`${y}-${String(m + 1).padStart(2, '0')}`)) {
      window.selectedCalendarDate = today.startsWith(`${y}-${String(m + 1).padStart(2, '0')}`) ? today : `${y}-${String(m + 1).padStart(2, '0')}-01`;
    }
    let monthHtml = names.map(n => `<div class="calendar-mobile-weekday">${n}</div>`).join('');
    for (let i = 0; i < start; i++) monthHtml += '<span class="calendar-mobile-blank"></span>';
    for (let d = 1; d <= days; d++) {
      const date = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`, items = calendarItems(date);
      const hasTask = items.some(item => item.type === 'task'), hasGoal = items.some(item => item.type === 'goal');
      monthHtml += `<button type="button" class="calendar-mobile-date ${date === today ? 'is-today' : ''} ${date === window.selectedCalendarDate ? 'is-selected' : ''}" data-cal-date-select="${date}"><span>${d}</span><span class="calendar-date-dots">${hasTask ? '<i class="calendar-dot-task"></i>' : ''}${hasGoal ? '<i class="calendar-dot-goal"></i>' : ''}</span></button>`;
    }
    const selected = window.selectedCalendarDate, selectedItems = calendarItems(selected);
    const dateLabel = new Date(`${selected}T12:00:00`).toLocaleDateString('en', { weekday: 'long', month: 'long', day: 'numeric' });
    const agenda = selectedItems.length
      ? selectedItems.map(item => item.type === 'task'
        ? `<button type="button" class="calendar-event" data-cal-task="${item.id}">${escapeHTML(item.title)}</button>`
        : `<button type="button" class="calendar-event calendar-goal-event" data-cal-goal="${item.id}">◎ ${escapeHTML(item.title)}</button>`
      ).join('')
      : '<p class="calendar-empty">Nothing scheduled for this day. Enjoy the breathing room.</p>';
    $('#calendarGrid').classList.add('calendar-mobile-layout');
    $('#calendarGrid').innerHTML = `<div class="calendar-mobile-month">${monthHtml}</div><section class="calendar-selected-agenda"><div class="calendar-selected-heading"><div><small>SELECTED DAY</small><h3>${dateLabel}</h3></div><span>${selectedItems.length} ${selectedItems.length === 1 ? 'item' : 'items'}</span></div><div class="calendar-selected-items">${agenda}</div></section>`;
  } else {
    let html = names.map(n => `<div class="calendar-weekday">${n}</div>`).join('');
    for (let i = 0; i < start; i++) html += '<div class="calendar-day muted-day"></div>';
    for (let d = 1; d <= days; d++) {
      const date = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`, items = calendarItems(date);
      html += `<div class="calendar-day ${date === todayISO() ? 'is-today' : ''}"><span>${d}</span>${items.slice(0, 2).map(item => item.type === 'task' ? `<button type="button" class="calendar-event" data-cal-task="${item.id}">${escapeHTML(item.title)}</button>` : `<button type="button" class="calendar-event calendar-goal-event" data-cal-goal="${item.id}">◎ ${escapeHTML(item.title)}</button>`).join('')}${items.length > 2 ? `<button type="button" class="calendar-more" data-cal-date="${date}">+${items.length - 2} more</button>` : ''}</div>`;
    }
    $('#calendarGrid').classList.remove('calendar-mobile-layout');
    $('#calendarGrid').innerHTML = html;
  }
  $$('[data-cal-task]').forEach(b => b.onclick = () => {
    const t = tasks.find(t => t.id === b.dataset.calTask);
    if (t) openTaskModal(t);
  });
  $$('[data-cal-goal]').forEach(b => b.onclick = () => openCalendarGoal(b.dataset.calGoal));
  $$('[data-cal-date]').forEach(b => b.onclick = () => openCalendarDay(b.dataset.calDate));
}

$('#calendarGrid').addEventListener('click', event => {
  const dayButton = event.target.closest('[data-cal-date-select]');
  if (!dayButton) return;
  window.selectedCalendarDate = dayButton.dataset.calDateSelect;
  renderCalendar();
  const agenda = $('.calendar-selected-agenda');
  if (agenda) agenda.scrollIntoView({ behavior: 'smooth', block: 'start' });
});

$('#prevMonth').onclick = () => { calendarDate.setMonth(calendarDate.getMonth() - 1); window.selectedCalendarDate = null; renderCalendar(); };
$('#nextMonth').onclick = () => { calendarDate.setMonth(calendarDate.getMonth() + 1); window.selectedCalendarDate = null; renderCalendar(); };

function renderGoals() {
  $('#goalsContainer').innerHTML = goals.length
    ? goals.map(g => {
      const pct = Math.max(0, Math.min(100, Number(g.progress) || 0));
      const isComplete = pct >= 100;
      return `<article class="panel goal-card" data-goal-card="${g.id}"><div class="goal-card-top"><span class="goal-icon">◎</span><div>${isComplete ? '<span class="goal-complete-badge">✓ Completed</span>' : ''}<button class="more-btn" type="button" data-goal-edit="${g.id}" aria-label="Edit goal">✎</button><button class="more-btn delete-task" type="button" data-goal-delete="${g.id}" aria-label="Delete goal">×</button></div></div><h3>${escapeHTML(g.title)}</h3><p>${escapeHTML(g.description || 'A goal worth making time for.')}</p><div class="goal-progress-line"><span>PROGRESS</span><b>${pct}%</b></div><div class="progress"><i style="width:${pct}%"></i></div><div class="goal-card-foot"><small>${g.target_date ? 'Target ' + dueLabel(g.target_date) : 'No target date'}</small><button type="button" data-goal-progress="${g.id}">Update progress ↗</button></div></article>`;
    }).join('')
    : '<div class="panel empty-state"><span>◎</span><b>Give your next big idea a home.</b><small>Create a goal and break it into progress you can see.</small></div>';

  $$('[data-goal-edit]').forEach(b => b.onclick = () => openGoalModal(goals.find(g => g.id === b.dataset.goalEdit)));
  $$('[data-goal-delete]').forEach(b => b.onclick = async () => {
    if (!await confirmAction('Delete goal?', 'This goal will be permanently removed from your workspace.')) return;
    const { error } = await supabase.from('goals').delete().eq('id', b.dataset.goalDelete);
    if (error) return toast(error.message);
    await loadData();
    toast('Goal deleted.');
  });
  $$('[data-goal-progress]').forEach(b => b.onclick = () => {
    const g = goals.find(x => x.id === b.dataset.goalProgress);
    if (!g) return;
    openGoalModal(g, true);
  });
}

function openGoalModal(g = null, focusProgress = false) {
  $('#goalForm').reset();
  const pct = Math.max(0, Math.min(100, Number(g?.progress) || 0));
  $('#goalId').value = g?.id || '';
  $('#goalModalTitle').textContent = g ? 'Edit goal' : 'Create a goal';
  $('#goalTitle').value = g?.title || '';
  $('#goalDescription').value = g?.description || '';
  $('#goalDue').value = g?.target_date || '';
  $('#goalProgressInput').value = pct;
  if ($('#goalProgressRange')) $('#goalProgressRange').value = pct;
  $('#goalModal').showModal();
  if (focusProgress) $('#goalProgressInput').focus();
}

$('#goalProgressInput')?.addEventListener('input', e => {
  const v = Math.max(0, Math.min(100, Number(e.target.value) || 0));
  if ($('#goalProgressRange')) $('#goalProgressRange').value = v;
});
$('#goalProgressRange')?.addEventListener('input', e => {
  $('#goalProgressInput').value = e.target.value;
});

$$('[data-close]').forEach(b => b.onclick = () => {
  b.closest('form').reset();
  b.closest('dialog').close();
});
$('#addGoalBtn').onclick = () => openGoalModal();

$('#goalForm').addEventListener('submit', async e => {
  e.preventDefault();
  const id = $('#goalId').value, progress = Number($('#goalProgressInput').value);
  if (!Number.isInteger(progress) || progress < 0 || progress > 100) return toast('Progress must be a whole number from 0 to 100.');
  if (!$('#goalTitle').value.trim()) return toast('Please enter a goal title.');
  const payload = {
    user_id: user.id,
    title: $('#goalTitle').value.trim(),
    description: $('#goalDescription').value.trim(),
    target_date: $('#goalDue').value || null,
    progress
  };
  const result = id ? await supabase.from('goals').update(payload).eq('id', id) : await supabase.from('goals').insert(payload);
  if (result.error) return toast(result.error.message);
  $('#goalModal').close();
  await loadData();
  toast(id ? 'Goal updated.' : 'Goal created.');
});

function dayStart(offset = 0) {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + offset);
  return d;
}

function dateOnly(value) {
  return value ? String(value).slice(0, 10) : '';
}

function taskScore(t) {
  const due = t.due_date ? new Date(`${dateOnly(t.due_date)}T00:00:00`) : null;
  const days = due ? Math.round((due - dayStart()) / 86400000) : 999;
  return (t.priority === 'high' ? 300 : t.priority === 'medium' ? 200 : 100) + (days < 0 ? 500 : days === 0 ? 400 : days <= 2 ? 250 : 0) + (t.status === 'in_progress' ? 30 : 0);
}

function renderPlanner() {
  if (!$('#plannerList')) return;
  const today = todayISO(), open = tasks.filter(t => t.status !== 'completed');
  const overdue = open.filter(t => t.due_date && t.due_date < today);
  const due = open.filter(t => t.due_date === today);
  const high = open.filter(t => t.priority === 'high');
  const sorted = [...open].sort((a, b) => taskScore(b) - taskScore(a));
  $('#plannerOverdue').textContent = overdue.length;
  $('#plannerToday').textContent = due.length;
  $('#plannerHigh').textContent = high.length;
  $('#plannerNext').textContent = sorted.length ? sorted[0].priority.toUpperCase() : '—';
  $('#plannerList').innerHTML = sorted.length
    ? sorted.slice(0, 12).map((t, i) => `<div class="planner-item"><span class="planner-rank">${i + 1}</span><div class="task-main"><b>${escapeHTML(t.title)}</b><small>${t.due_date ? (t.due_date < today ? 'Overdue · ' : t.due_date === today ? 'Due today · ' : 'Due · ') + dueLabel(t.due_date) : 'No due date'} · ${taskLabel(t.status)}</small></div><span class="priority priority-${t.priority}">${t.priority}</span><button class="more-btn" type="button" data-planner-edit="${t.id}" aria-label="Edit task">✎</button></div>`).join('')
    : '<div class="empty-state"><b>Your list is clear.</b><small>Add a task whenever you have something to work on.</small></div>';
  $$('[data-planner-edit]').forEach(b => b.onclick = () => openTaskModal(tasks.find(t => t.id === b.dataset.plannerEdit)));
}

function renderWeeklyReview() {
  if (!$('#reviewCompleted')) return;
  const start = dayStart(-6), end = dayStart(1);
  const created = tasks.filter(t => t.created_at && new Date(t.created_at) >= start && new Date(t.created_at) < end);
  const completed = tasks.filter(t => t.status === 'completed' && t.completed_at && new Date(t.completed_at) >= start && new Date(t.completed_at) < end);
  const focus = sessions.filter(s => (s.session_type || 'focus') === 'focus' && (s.completed_at || s.created_at) && new Date(s.completed_at || s.created_at) >= start && new Date(s.completed_at || s.created_at) < end);
  const minutes = focus.reduce((n, s) => n + (Number(s.duration_minutes) || 0), 0);
  $('#reviewCompleted').textContent = completed.length;
  $('#reviewCreated').textContent = created.length;
  $('#reviewFocus').textContent = minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`;
  const createdCompleted = created.filter(t => t.status === 'completed').length;
  $('#reviewRate').textContent = (created.length ? Math.round(createdCompleted / created.length * 100) : 0) + '%';
  $('#reviewWins').innerHTML = completed.length
    ? completed.slice(0, 5).map(t => `<div class="review-row"><span>✓</span>${escapeHTML(t.title)}</div>`).join('')
    : '<p class="muted">No completed tasks recorded this week yet. Every week is a fresh start.</p>';
  const next = tasks.filter(t => t.status !== 'completed').sort((a, b) => taskScore(b) - taskScore(a)).slice(0, 5);
  $('#reviewNext').innerHTML = next.length
    ? next.map(t => `<div class="review-row"><span>→</span><div><b>${escapeHTML(t.title)}</b><small>${t.due_date ? dueLabel(t.due_date) : 'No due date'} · ${t.priority} priority</small></div></div>`).join('')
    : '<p class="muted">Nothing waiting in your task list.</p>';
}

function getNotifications() {
  const today = todayISO(), items = [];
  tasks.filter(t => t.status !== 'completed' && t.due_date).forEach(t => {
    if (t.due_date < today) items.push({ kind: 'overdue', title: t.title, detail: `Overdue since ${dueLabel(t.due_date).replace('Overdue · ', '')}`, date: t.due_date, priority: t.priority });
    else if (t.due_date === today) items.push({ kind: 'today', title: t.title, detail: 'This task is due today.', date: t.due_date, priority: t.priority });
    else {
      const diff = Math.ceil((new Date(`${t.due_date}T12:00:00`) - new Date(`${today}T12:00:00`)) / 86400000);
      if (diff <= 2) items.push({ kind: 'upcoming', title: t.title, detail: `Due ${dueLabel(t.due_date)}`, date: t.due_date, priority: t.priority });
    }
  });
  goals.filter(g => g.target_date && Number(g.progress) < 100).forEach(g => {
    const diff = Math.ceil((new Date(`${g.target_date}T12:00:00`) - new Date(`${today}T12:00:00`)) / 86400000);
    if (diff < 0) items.push({ kind: 'goal', title: g.title, detail: `Goal target passed · ${Number(g.progress) || 0}% complete`, date: g.target_date });
    else if (diff <= 7) items.push({ kind: 'goal', title: g.title, detail: `Goal target ${dueLabel(g.target_date)} · ${diff === 0 ? 'today' : `in ${diff} days`}`, date: g.target_date });
  });
  return items.sort((a, b) => a.date.localeCompare(b.date));
}

function renderNotifications() {
  if (!$('#notificationList')) return;
  const items = getNotifications();
  $('#notificationCount').textContent = items.length;
  $('#notificationSummary').textContent = `${items.length} ${items.length === 1 ? 'reminder' : 'reminders'}`;
  $('#notificationList').innerHTML = items.length
    ? items.map(n => `<div class="notification-item"><span class="notification-mark ${n.kind}">${n.kind === 'overdue' ? '!' : n.kind === 'goal' ? '◎' : '•'}</span><div><b>${escapeHTML(n.title)}</b><small>${escapeHTML(n.detail)}</small></div><span class="priority priority-${n.priority || 'low'}">${n.kind === 'goal' ? 'Goal' : n.kind === 'overdue' ? 'Overdue' : n.kind === 'today' ? 'Today' : 'Soon'}</span></div>`).join('')
    : '<div class="empty-state"><b>All clear.</b><small>No upcoming task or goal reminders right now.</small></div>';
}

$('#plannerAddTask').onclick = () => openTaskModal();
$('#notificationRefresh').onclick = renderNotifications;
$('#reviewPrint').onclick = () => window.print();

function renderFocusStats() {
  const focusSessions = sessions.filter(s => (s.session_type || 'focus') === 'focus');
  const mins = focusSessions.reduce((a, s) => a + (s.duration_minutes || 0), 0);
  $('#focusSessions').textContent = focusSessions.length;
  $('#focusMinutes').textContent = mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins}m`;
  $('#analyticsFocus').textContent = focusSessions.length;

  const historyEl = $('#focusHistory');
  if (historyEl) {
    historyEl.innerHTML = sessions.length
      ? sessions.slice(0, 5).map(s => `<div class="focus-history-row"><b>${(s.session_type || 'focus') === 'focus' ? 'Focus' : 'Break'} · ${s.duration_minutes}m</b><small>${formatActivityTime(s.completed_at || s.created_at)}</small></div>`).join('')
      : '<span class="muted">No sessions recorded yet.</span>';
  }
}

function renderAnalytics() {
  const range = $('#analyticsRange')?.value || '30', now = new Date();
  const daysBack = range === 'all' ? 365 : Number(range), start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - daysBack + 1);
  const inRange = value => {
    if (range === 'all') return true;
    if (!value) return false;
    const d = new Date(value);
    return !Number.isNaN(d.getTime()) && d >= start && d <= now;
  };
  const periodTasks = tasks.filter(t => inRange(t.created_at));
  const completedInPeriod = tasks.filter(t => t.status === 'completed' && inRange(t.completed_at));
  const periodSessions = sessions.filter(s => (s.session_type || 'focus') === 'focus' && inRange(s.completed_at || s.created_at));
  const doneInCreated = periodTasks.filter(t => t.status === 'completed').length;
  $('#completionRate').textContent = (periodTasks.length ? Math.round(doneInCreated / periodTasks.length * 100) : 0) + '%';
  $('#completionCaption').textContent = range === 'all' ? 'Of all tasks created' : 'Of tasks created in period';
  $('#analyticsDone').textContent = completedInPeriod.length;
  $('#analyticsDoneCaption').textContent = range === 'all' ? 'Completed all time' : 'Completed in selected period';
  const activeGoals = goals.filter(g => (Number(g.progress) || 0) < 100);
  $('#analyticsGoals').textContent = activeGoals.length;
  $('#analyticsGoalCaption').textContent = 'Goals below 100%';
  $('#analyticsFocus').textContent = periodSessions.length;
  $('#analyticsFocusCaption').textContent = range === 'all' ? 'Sessions recorded all time' : 'Sessions in selected period';
  const todayKey = todayISO();
  $('#analyticsOverdue').textContent = tasks.filter(t => t.due_date && t.due_date < todayKey && t.status !== 'completed').length;
  $('#analyticsInProgress').textContent = tasks.filter(t => t.status === 'in_progress').length;
  const focusMins = periodSessions.reduce((sum, s) => sum + (Number(s.duration_minutes) || 0), 0);
  $('#analyticsFocusTime').textContent = focusMins >= 60 ? `${Math.floor(focusMins / 60)}h ${focusMins % 60}m` : `${focusMins}m`;
  const avgGoal = goals.length ? Math.round(goals.reduce((sum, g) => sum + (Number(g.progress) || 0), 0) / goals.length) : 0;
  $('#analyticsGoalProgress').textContent = avgGoal + '%';

  const bucketCount = range === '7' ? 7 : range === '30' ? 10 : 12, span = range === 'all' ? 365 : Number(range), bucketWidth = span / bucketCount;
  const buckets = Array.from({ length: bucketCount }, (_, i) => {
    const a = new Date(start.getTime() + i * bucketWidth * 86400000);
    const b = new Date(start.getTime() + (i + 1) * bucketWidth * 86400000);
    return { start: a, end: b };
  });
  $('#analyticsChartEyebrow').textContent = range === 'all' ? 'LAST 12 MONTHS · COMPLETIONS' : `LAST ${range} DAYS`;
  const counts = buckets.map((bucket, i) => completedInPeriod.filter(t => {
    const d = new Date(t.completed_at);
    return d >= bucket.start && (i === buckets.length - 1 ? d <= now : d < bucket.end);
  }).length);
  const max = Math.max(1, ...counts);
  $('#analyticsChart').innerHTML = buckets.map((bucket, i) => `<div class="chart-column"><b>${counts[i]}</b><i style="height:${Math.max(4, counts[i] / max * 100)}%"></i><small>${range === '7' ? bucket.start.toLocaleDateString('en', { weekday: 'short' }) : bucket.start.toLocaleDateString('en', { month: 'short', day: 'numeric' })}</small></div>`).join('');

  let comparison = 'No previous period';
  if (range !== 'all') {
    const previousStart = new Date(start);
    previousStart.setDate(previousStart.getDate() - Number(range));
    const previous = tasks.filter(t => t.status === 'completed' && t.completed_at && new Date(t.completed_at) >= previousStart && new Date(t.completed_at) < start).length;
    const diff = previous ? Math.round((completedInPeriod.length - previous) / previous * 100) : (completedInPeriod.length ? 100 : 0);
    comparison = `${diff > 0 ? '+' : ''}${diff}% vs previous period`;
  }
  $('#analyticsComparison').textContent = comparison;

  const openTasks = tasks.filter(t => t.status !== 'completed'), priorities = ['high', 'medium', 'low'];
  $('#analyticsPriority').innerHTML = priorities.map(priority => {
    const count = openTasks.filter(t => t.priority === priority).length;
    return `<div class="analytics-priority-row"><span class="priority priority-${priority}">${priority}</span><div class="analytics-track"><i class="priority-fill priority-fill-${priority}" style="width:${openTasks.length ? count / openTasks.length * 100 : 0}%"></i></div><b>${count}</b></div>`;
  }).join('');
  $('#analyticsGoalBreakdown').innerHTML = goals.length
    ? goals.slice(0, 6).map(g => `<div class="analytics-goal-row"><div><span>${escapeHTML(g.title)}</span><b>${Number(g.progress) || 0}%</b></div><div class="analytics-track"><i style="width:${Math.max(0, Math.min(100, Number(g.progress) || 0))}%"></i></div></div>`).join('')
    : '<p class="muted">Create a goal to track your progress here.</p>';
}

$('#analyticsRange')?.addEventListener('change', renderAnalytics);
window.addEventListener('resize', () => {
  if (currentView === 'calendar') renderCalendar();
});

const TIMER_STORAGE_KEY = 'pulse-timer';
let swRegistration = null;
let timerStartedAt = null;
let pushNeedsReconnect = false;

function formatTime(seconds) {
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

function setTimer(seconds) {
  timerSeconds = seconds;
  $('#timerDisplay').textContent = formatTime(seconds);
  const ratio = timerTotalSeconds > 0 ? Math.max(0, Math.min(1, seconds / timerTotalSeconds)) : 1;
  $('#timerRing')?.style.setProperty('--timer-progress', `${ratio * 360}deg`);
}

function saveTimerState(extra = {}) {
  const active = $('.timer-modes button.active');
  if (!active) return;
  const state = {
    minutes: Number(active.dataset.minutes),
    sessionType: active.dataset.sessionType || 'focus',
    running: timerRunning,
    startedAt: timerStartedAt,
    targetEndTime,
    pausedRemaining: timerRunning ? null : timerSeconds,
    ...extra
  };
  localStorage.setItem(TIMER_STORAGE_KEY, JSON.stringify(state));
}

function clearTimerState() {
  timerStartedAt = null;
  localStorage.removeItem(TIMER_STORAGE_KEY);
}

async function syncScheduledFocusAlert(schedule, minutes = 25, sessionType = 'focus', endMs = null) {
  if (!configured || !user) return;
  try {
    await supabase.from('scheduled_focus_alerts').delete().eq('user_id', user.id).eq('sent', false);
    if (schedule && endMs) {
      await supabase.from('scheduled_focus_alerts').insert({
        user_id: user.id,
        session_type: sessionType,
        duration_minutes: minutes,
        target_end_at: new Date(endMs).toISOString(),
        sent: false
      });
    }
  } catch {}
}

async function notifyLocal(title, body, url = './app.html#focus') {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    const reg = swRegistration || (await navigator.serviceWorker?.getRegistration?.('./'));
    if (reg?.showNotification) {
      await reg.showNotification(title, { body, icon: './icons/icon-192.png', badge: './icons/icon-192.png', tag: 'pulse-timer', data: { url } });
      return;
    }
  } catch {}
  try { new Notification(title, { body, icon: './icons/icon-192.png' }); } catch {}
}

// Web Locks make "check the saved timer, then remove it" atomic across tabs, so only one tab logs the session.
async function claimTimerCompletion() {
  const claim = () => {
    if (!localStorage.getItem(TIMER_STORAGE_KEY)) return false;
    clearTimerState();
    return true;
  };
  return navigator.locks ? navigator.locks.request('pulse-timer-complete', claim) : claim();
}

async function completeFocusSession(minutes, sessionType, completedAtISO = new Date().toISOString()) {
  if (!await claimTimerCompletion()) {
    // Another tab already finished (and logged) this session.
    $('#timerState').textContent = 'SESSION COMPLETE';
    $('#timerStart').textContent = 'Start again';
    await loadData();
    return;
  }
  syncScheduledFocusAlert(false);
  const { error } = await supabase.from('focus_sessions').insert({
    user_id: user.id,
    duration_minutes: minutes,
    session_type: sessionType,
    completed_at: completedAtISO
  });
  if (error) {
    toast(error.message);
  } else {
    await loadData();
    const msg = sessionType === 'focus' ? 'Focus session complete. Well done.' : 'Break complete. Nice work taking a pause.';
    toast(msg);
    notifyLocal(sessionType === 'focus' ? 'Focus complete' : 'Break complete', msg);
  }
  $('#timerState').textContent = 'SESSION COMPLETE';
  $('#timerStart').textContent = 'Start again';
}

function startCountdownInterval(activeMode) {
  const isFocus = (activeMode.dataset.sessionType || 'focus') === 'focus';
  $('#timerStart').textContent = 'Pause';
  $('#timerState').textContent = isFocus ? 'YOU’RE IN FOCUS' : 'TAKE A BREAK';
  document.title = `${formatTime(timerSeconds)} — ${isFocus ? 'Focus' : 'Break'} · PULSE`;
  clearInterval(timerInterval);
  timerInterval = setInterval(async () => {
    const remaining = Math.max(0, Math.ceil((targetEndTime - Date.now()) / 1000));
    setTimer(remaining);
    if (remaining > 0) {
      document.title = `${formatTime(remaining)} — ${isFocus ? 'Focus' : 'Break'} · PULSE`;
      return;
    }
    stopTimer(false);
    await completeFocusSession(Number(activeMode.dataset.minutes), activeMode.dataset.sessionType || 'focus');
  }, 500);
}

$$('[data-minutes]').forEach(b => b.onclick = () => {
  if (timerRunning) stopTimer(false);
  clearTimerState();
  syncScheduledFocusAlert(false);
  $$('[data-minutes]').forEach(x => x.classList.toggle('active', x === b));
  timerTotalSeconds = Number(b.dataset.minutes) * 60;
  setTimer(timerTotalSeconds);
  const isFocus = (b.dataset.sessionType || 'focus') === 'focus';
  $('#timerState').textContent = isFocus ? 'READY WHEN YOU ARE' : 'READY FOR A BREAK';
  $('#timerStart').textContent = isFocus ? 'Start focus' : 'Start break';
});

function stopTimer(persist = true) {
  clearInterval(timerInterval);
  timerInterval = null;
  timerRunning = false;
  targetEndTime = null;
  document.title = defaultTitle;
  $('#timerStart').textContent = 'Resume';
  if (persist) {
    $('#timerState').textContent = 'PAUSED';
    saveTimerState();
    syncScheduledFocusAlert(false);
  }
}

$('#timerStart').onclick = () => {
  if (timerRunning) {
    stopTimer(true);
    return;
  }
  const activeMode = $('.timer-modes button.active');
  if (timerSeconds <= 0) {
    timerTotalSeconds = Number(activeMode.dataset.minutes) * 60;
    setTimer(timerTotalSeconds);
  }
  timerRunning = true;
  if (!timerStartedAt) timerStartedAt = Date.now();
  targetEndTime = Date.now() + timerSeconds * 1000;
  saveTimerState();
  syncScheduledFocusAlert(true, Number(activeMode.dataset.minutes), activeMode.dataset.sessionType || 'focus', targetEndTime);
  startCountdownInterval(activeMode);
};

$('#timerReset').onclick = () => {
  stopTimer(false);
  clearTimerState();
  syncScheduledFocusAlert(false);
  const active = $('.timer-modes button.active');
  timerTotalSeconds = Number(active.dataset.minutes) * 60;
  setTimer(timerTotalSeconds);
  const isFocus = (active.dataset.sessionType || 'focus') === 'focus';
  $('#timerState').textContent = isFocus ? 'READY WHEN YOU ARE' : 'READY FOR A BREAK';
  $('#timerStart').textContent = isFocus ? 'Start focus' : 'Start break';
};

async function restoreTimerState() {
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem(TIMER_STORAGE_KEY) || 'null');
  } catch {
    clearTimerState();
    return;
  }
  if (!saved || !saved.minutes) return;
  const modeBtn = $$('[data-minutes]').find(
    b => Number(b.dataset.minutes) === Number(saved.minutes) && (b.dataset.sessionType || 'focus') === (saved.sessionType || 'focus')
  );
  if (!modeBtn) return clearTimerState();
  $$('[data-minutes]').forEach(x => x.classList.toggle('active', x === modeBtn));
  timerTotalSeconds = Number(modeBtn.dataset.minutes) * 60;
  timerStartedAt = saved.startedAt || null;

  if (saved.running && saved.targetEndTime) {
    const remaining = Math.ceil((saved.targetEndTime - Date.now()) / 1000);
    if (remaining > 0) {
      timerRunning = true;
      targetEndTime = saved.targetEndTime;
      setTimer(remaining);
      startCountdownInterval(modeBtn);
    } else {
      setTimer(0);
      await completeFocusSession(Number(saved.minutes), saved.sessionType || 'focus', new Date(saved.targetEndTime).toISOString());
    }
  } else if (saved.pausedRemaining > 0 && saved.pausedRemaining < timerTotalSeconds) {
    setTimer(saved.pausedRemaining);
    $('#timerState').textContent = 'PAUSED';
    $('#timerStart').textContent = 'Resume';
  }
}

/* ==========================================================================
   Web Push Notifications (PWA + Supabase)
   ========================================================================== */
function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function encodeKey(buffer) {
  if (!buffer) return '';
  return btoa(String.fromCharCode(...new Uint8Array(buffer)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function getPushSubscription() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return null;
  swRegistration = swRegistration || await navigator.serviceWorker.register('./sw.js', { scope: './' });
  await navigator.serviceWorker.ready;
  return swRegistration.pushManager.getSubscription();
}

const PUSH_PREF_MAP = [
  ['#prefTasksToday', 'tasks_today'],
  ['#prefTasksOverdue', 'tasks_overdue'],
  ['#prefTasksUpcoming', 'tasks_upcoming'],
  ['#prefGoalsUpcoming', 'goals_upcoming'],
  ['#prefFocusComplete', 'focus_complete']
];

async function loadNotificationPreferences() {
  if (!configured || !user) return;
  try {
    const { data } = await supabase
      .from('notification_preferences')
      .select('*')
      .eq('user_id', user.id)
      .maybeSingle();
    if (data) {
      for (const [sel, col] of PUSH_PREF_MAP) {
        const el = $(sel);
        if (el) el.checked = data[col] !== false;
      }
    }
  } catch {}
}

async function saveNotificationPreferences() {
  if (!configured || !user) return;
  const payload = {
    user_id: user.id,
    timezone_offset_minutes: new Date().getTimezoneOffset(),
    updated_at: new Date().toISOString()
  };
  for (const [sel, col] of PUSH_PREF_MAP) {
    const el = $(sel);
    if (el) payload[col] = el.checked;
  }
  const { error } = await supabase
    .from('notification_preferences')
    .upsert(payload, { onConflict: 'user_id' });
  if (error) toast(error.message);
  else toast('Notification preferences saved.');
}

for (const [sel] of PUSH_PREF_MAP) {
  $(sel)?.addEventListener('change', saveNotificationPreferences);
}

async function refreshPushUI() {
  const badge = $('#pushStatusBadge');
  const toggleBtn = $('#pushToggleBtn');
  const testBtn = $('#pushTestBtn');
  const hint = $('#pushStatusHint');
  if (!badge || !toggleBtn || !hint) return;

  pushNeedsReconnect = false;
  badge.classList.remove('is-enabled', 'is-blocked', 'is-warning');
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    badge.textContent = 'Unsupported';
    badge.classList.add('is-blocked');
    toggleBtn.disabled = true;
    testBtn.hidden = true;
    hint.textContent = 'This browser does not support Web Push notifications.';
    return;
  }

  if (Notification.permission === 'denied') {
    badge.textContent = 'Blocked in browser';
    badge.classList.add('is-blocked');
    toggleBtn.disabled = true;
    toggleBtn.textContent = 'Blocked by browser';
    testBtn.hidden = true;
    hint.textContent = 'Allow notifications for this site in your browser settings, then reload.';
    return;
  }

  toggleBtn.disabled = false;
  let sub = null;
  try {
    sub = await getPushSubscription();
  } catch (err) {
    badge.textContent = 'Unavailable';
    hint.textContent = err.message || 'Could not initialize Service Worker.';
    return;
  }

  if (sub) {
    let registeredInDb = true;
    if (pushConfigured && user) {
      try {
        const { data: dbSub } = await supabase
          .from('push_subscriptions')
          .select('id')
          .eq('endpoint', sub.endpoint)
          .eq('user_id', user.id)
          .maybeSingle();
        registeredInDb = Boolean(dbSub);
      } catch {
        registeredInDb = true;
      }
    }

    if (!registeredInDb) {
      pushNeedsReconnect = true;
      badge.textContent = 'Needs reconnect';
      badge.classList.add('is-warning');
      toggleBtn.textContent = 'Reconnect this device';
      toggleBtn.className = 'btn btn-primary';
      testBtn.hidden = true;
      hint.textContent = 'Browser subscription exists, but is no longer active on the server. Tap Reconnect.';
    } else {
      badge.textContent = 'Enabled';
      badge.classList.add('is-enabled');
      toggleBtn.textContent = 'Disable notifications';
      toggleBtn.className = 'btn btn-outline';
      testBtn.hidden = false;
      hint.textContent = 'Push reminders are active on this device.';
    }
  } else {
    badge.textContent = 'Off';
    toggleBtn.textContent = 'Enable notifications';
    toggleBtn.className = 'btn btn-primary';
    testBtn.hidden = true;
    hint.textContent = pushConfigured
      ? 'Turn on to receive reminders even when PULSE is closed.'
      : 'Add your VAPID_PUBLIC_KEY in js/config.js to enable background Web Push.';
  }
  await loadNotificationPreferences();
}

$('#pushToggleBtn')?.addEventListener('click', async () => {
  const btn = $('#pushToggleBtn');
  btn.disabled = true;
  try {
    const existing = await getPushSubscription();
    if (existing && !pushNeedsReconnect) {
      const endpoint = existing.endpoint;
      await existing.unsubscribe();
      await supabase.from('push_subscriptions').delete().eq('endpoint', endpoint).eq('user_id', user.id);
      toast('Push notifications disabled on this device.');
    } else {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        toast('Notification permission was not granted.');
        await refreshPushUI();
        return;
      }
      if (!pushConfigured) {
        toast('Browser permission granted for local alerts. Add VAPID_PUBLIC_KEY in js/config.js for background push.');
        await refreshPushUI();
        return;
      }
      const sub = existing || await swRegistration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY)
      });
      const p256dh = encodeKey(sub.getKey('p256dh'));
      const auth = encodeKey(sub.getKey('auth'));
      const { error } = await supabase.from('push_subscriptions').upsert({
        user_id: user.id,
        endpoint: sub.endpoint,
        p256dh,
        auth,
        user_agent: navigator.userAgent.slice(0, 200),
        updated_at: new Date().toISOString()
      }, { onConflict: 'endpoint' });
      if (error) {
        await sub.unsubscribe();
        throw error;
      }
      await saveNotificationPreferences();
      toast(pushNeedsReconnect ? 'Device reconnected for push notifications.' : 'Push notifications enabled on this device.');
    }
  } catch (err) {
    toast(err.message || 'Could not update push notification settings.');
  } finally {
    await refreshPushUI();
  }
});

$('#pushTestBtn')?.addEventListener('click', async () => {
  const btn = $('#pushTestBtn');
  btn.disabled = true;
  try {
    const { data, error } = await supabase.functions.invoke('send-push', { body: { mode: 'test' } });
    if (error) throw error;
    if (data?.error) throw new Error(data.error);
    toast('Test push notification sent.');
  } catch (err) {
    toast(`${err.message || 'Could not send test push.'} Make sure send-push Edge Function is deployed.`);
  } finally {
    btn.disabled = false;
  }
});

$('#signOut').onclick = async () => {
  await releaseDevice(supabase, user?.id);
  await supabase.auth.signOut();
  location.href = 'index.html';
};

if (!configured) {
  document.body.innerHTML = '<main class="setup-screen"><div class="brand"><span class="brand-mark">p.</span><span>PULSE</span></div><h1>One last connection.</h1><p>Connect your Supabase project to activate accounts and your workspace. Follow the setup steps in README.md, then reload this page.</p><a class="btn btn-primary" href="index.html">Back to home</a></main>';
} else {
  // Restore the requested section before waiting for remote workspace data.
  const requestedView = validViews.has(location.hash.slice(1)) ? location.hash.slice(1) : 'overview';
  showView(requestedView, true);
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) {
    location.href = 'auth.html?mode=login';
  } else {
    user = session.user;
    try {
      await loadData();
      await restoreTimerState();
      await refreshPushUI();
    } catch (e) {
      toast(e.message + ' — check that the database SQL has been run.');
    }
  }
}


// Inline real-time input feedback
function attachCharFeedback(inputEl, maxLen, hintText) {
  if (!inputEl) return;
  const meta = document.createElement('span');
  meta.className = 'field-feedback';
  meta.setAttribute('aria-live', 'polite');
  inputEl.insertAdjacentElement('afterend', meta);

  const update = () => {
    const len = inputEl.value.trim().length;
    const rawLen = inputEl.value.length;
    meta.classList.remove('is-valid', 'is-warn', 'is-error');
    inputEl.classList.remove('input-valid', 'input-error');

    if (!len) {
      meta.textContent = hintText;
      return;
    }
    if (len < 2) {
      meta.classList.add('is-error');
      inputEl.classList.add('input-error');
      meta.textContent = 'At least 2 characters · ' + rawLen + '/' + maxLen;
    } else if (rawLen >= maxLen - 10) {
      meta.classList.add('is-warn');
      meta.textContent = (maxLen - rawLen) + ' chars left · ' + rawLen + '/' + maxLen;
    } else {
      meta.classList.add('is-valid');
      inputEl.classList.add('input-valid');
      meta.textContent = 'Looks good · ' + rawLen + '/' + maxLen;
    }
  };

  inputEl.addEventListener('input', update);
  inputEl.closest('form')?.addEventListener('reset', () => requestAnimationFrame(update));
  update();
}

attachCharFeedback($('#taskTitle'), 120, 'Keep it short and actionable');
attachCharFeedback($('#goalTitle'), 100, 'State the outcome clearly');

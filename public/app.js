(function () {
  'use strict';

  const RUN_ID = 'manual';

  const loginSection = document.getElementById('login-section');
  const appSection = document.getElementById('app-section');
  const tokenForm = document.getElementById('token-form');
  const tokenInput = document.getElementById('token-input');
  const taskForm = document.getElementById('task-form');
  const taskInput = document.getElementById('task-input');
  const authorInfo = document.getElementById('author-info');
  const taskList = document.getElementById('task-list');
  const emptyState = document.getElementById('empty-state');
  const errorBox = document.getElementById('error');
  const logoutButton = document.getElementById('logout-button');

  let token = null;
  let tasks = [];

  function showError(message) {
    errorBox.textContent = message;
    errorBox.classList.remove('hidden');
  }

  function clearError() {
    errorBox.textContent = '';
    errorBox.classList.add('hidden');
  }

  async function api(path, opts = {}) {
    const headers = new Headers(opts.headers);
    headers.set('Authorization', `Bearer ${token}`);
    if (opts.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }

    let response;
    try {
      response = await fetch(path, {
        method: opts.method || 'GET',
        headers,
        body: opts.body,
      });
    } catch (err) {
      throw new Error('Не удалось подключиться к серверу. Проверьте соединение.');
    }

    const contentType = response.headers.get('content-type') || '';
    const isJson = contentType.includes('application/json');
    let body = '';
    try {
      const text = await response.text();
      body = isJson && text ? JSON.parse(text) : text;
    } catch {
      body = '';
    }

    if (!response.ok) {
      const message = body && body.error ? body.error : `Ошибка ${response.status}`;
      const error = new Error(message);
      error.status = response.status;
      throw error;
    }

    return { status: response.status, body };
  }

  async function loadAuthor() {
    const { body } = await api('/api/author/');
    authorInfo.textContent = '';
    const name = document.createElement('strong');
    name.textContent = body.fullName;
    const login = document.createTextNode(` (${body.login})`);
    authorInfo.appendChild(name);
    authorInfo.appendChild(login);
  }

  async function loadTasks() {
    const { body } = await api(`/api/tasks/?runId=${encodeURIComponent(RUN_ID)}`);
    tasks = Array.isArray(body) ? body : [];
    renderTasks();
  }

  function renderTasks() {
    taskList.innerHTML = '';

    if (tasks.length === 0) {
      emptyState.classList.remove('hidden');
      return;
    }
    emptyState.classList.add('hidden');

    for (const task of tasks) {
      taskList.appendChild(createTaskElement(task));
    }
  }

  function createTaskElement(task) {
    const li = document.createElement('li');
    li.className = `task-item${task.done ? ' done' : ''}`;
    li.dataset.id = task.id;

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.className = 'checkbox';
    checkbox.checked = task.done;
    checkbox.setAttribute('aria-label', task.done ? 'Отметить как невыполненное' : 'Отметить как выполненное');
    checkbox.addEventListener('change', () => {
      toggleDone(task.id, checkbox.checked).catch((err) => {
        checkbox.checked = !checkbox.checked;
        showError(err.message);
      });
    });

    const title = document.createElement('span');
    title.className = 'task-title';
    title.textContent = task.title;
    title.setAttribute('role', 'button');
    title.setAttribute('tabindex', '0');
    title.setAttribute('aria-label', 'Нажмите Enter для переименования');
    title.title = 'Нажмите Enter для переименования';
    title.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        startRename(title, task);
      }
    });
    title.addEventListener('click', () => startRename(title, task));

    const actions = document.createElement('div');
    actions.className = 'task-actions';

    const renameButton = document.createElement('button');
    renameButton.type = 'button';
    renameButton.className = 'rename';
    renameButton.textContent = 'Переименовать';
    renameButton.addEventListener('click', () => startRename(title, task));

    const deleteButton = document.createElement('button');
    deleteButton.type = 'button';
    deleteButton.className = 'delete';
    deleteButton.textContent = 'Удалить';
    deleteButton.addEventListener('click', () => {
      removeTask(task.id).catch((err) => showError(err.message));
    });

    actions.appendChild(renameButton);
    actions.appendChild(deleteButton);

    li.appendChild(checkbox);
    li.appendChild(title);
    li.appendChild(actions);

    return li;
  }

  async function addTask(title) {
    clearError();
    const { body } = await api('/api/tasks/', {
      method: 'POST',
      body: JSON.stringify({ title, runId: RUN_ID }),
    });
    tasks.push(body);
    renderTasks();
  }

  async function toggleDone(id, done) {
    clearError();
    const { body } = await api(`/api/tasks/${encodeURIComponent(id)}/`, {
      method: 'PATCH',
      body: JSON.stringify({ done }),
    });
    const index = tasks.findIndex((t) => t.id === id);
    if (index !== -1) {
      tasks[index] = body;
      renderTasks();
    }
  }

  async function renameTask(id, newTitle) {
    clearError();
    const { body } = await api(`/api/tasks/${encodeURIComponent(id)}/`, {
      method: 'PATCH',
      body: JSON.stringify({ title: newTitle }),
    });
    const index = tasks.findIndex((t) => t.id === id);
    if (index !== -1) {
      tasks[index] = body;
      renderTasks();
    }
  }

  async function removeTask(id) {
    clearError();
    await api(`/api/tasks/${encodeURIComponent(id)}/`, { method: 'DELETE' });
    tasks = tasks.filter((t) => t.id !== id);
    renderTasks();
  }

  function startRename(titleEl, task) {
    if (titleEl.getAttribute('contenteditable') === 'true') return;

    const originalTitle = task.title;
    titleEl.setAttribute('contenteditable', 'true');
    titleEl.focus();
    selectText(titleEl);

    function finish() {
      const newTitle = titleEl.textContent.trim();
      titleEl.removeAttribute('contenteditable');
      titleEl.removeEventListener('keydown', onKey);
      titleEl.removeEventListener('blur', finish);

      if (newTitle === '' || newTitle === originalTitle) {
        titleEl.textContent = originalTitle;
        return;
      }

      renameTask(task.id, newTitle).catch((err) => {
        titleEl.textContent = originalTitle;
        showError(err.message);
      });
    }

    function cancel() {
      titleEl.removeAttribute('contenteditable');
      titleEl.textContent = originalTitle;
      titleEl.removeEventListener('keydown', onKey);
      titleEl.removeEventListener('blur', finish);
    }

    function onKey(e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        titleEl.blur();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        cancel();
      }
    }

    titleEl.addEventListener('keydown', onKey);
    titleEl.addEventListener('blur', finish);
  }

  function selectText(node) {
    const range = document.createRange();
    range.selectNodeContents(node);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }

  async function login(newToken) {
    clearError();
    token = newToken;
    try {
      await loadAuthor();
      await loadTasks();
      loginSection.classList.add('hidden');
      appSection.classList.remove('hidden');
    } catch (err) {
      token = null;
      showError(err.status === 401 ? 'Неверный токен. Попробуйте ещё раз.' : err.message);
    }
  }

  function logout() {
    token = null;
    tasks = [];
    authorInfo.textContent = '';
    taskList.innerHTML = '';
    emptyState.classList.add('hidden');
    clearError();
    taskInput.value = '';
    tokenInput.value = '';
    appSection.classList.add('hidden');
    loginSection.classList.remove('hidden');
    tokenInput.focus();
  }

  tokenForm.addEventListener('submit', (e) => {
    e.preventDefault();
    login(tokenInput.value.trim());
  });

  taskForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = taskInput.value.trim();
    if (!title) return;
    try {
      await addTask(title);
      taskInput.value = '';
      taskInput.focus();
    } catch (err) {
      showError(err.message);
    }
  });

  logoutButton.addEventListener('click', logout);

  tokenInput.focus();
})();

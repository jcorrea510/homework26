// The To-do tab: an outliner with nested lines, keyboard editing and drag to reorder.
import { doc, setDoc } from '../firebase.js';
import { S } from './state.js';
import { appId } from './config.js';
import { trackWrite } from './db.js';
import { $, CHECK_SVG } from './dom.js';

/* ------------------------------------------------------------------ *
 * To-do list
 *
 * Deliberately separate from assignments: no course, no duration, no due
 * date, and nothing here ever reaches the schedule.
 * ------------------------------------------------------------------ */

let todoSaveTimer = null;
const MAX_DEPTH = 4;

/* Tree helpers. The list is flat; depth is what makes it a tree. */
function descendantsOf(list, i) {
  const out = [];
  for (let j = i + 1; j < list.length && list[j].depth > list[i].depth; j++) out.push(j);
  return out;
}
function childrenOf(list, i) {
  return descendantsOf(list, i).filter(j => list[j].depth === list[i].depth + 1);
}

/**
 * A line with children is done exactly when all of them are. Walking backwards
 * means children are already settled by the time we reach their parent, so one
 * pass resolves the whole tree however deep it goes.
 */
function normalizeTodos(list) {
  for (let i = list.length - 1; i >= 0; i--) {
    const kids = childrenOf(list, i);
    if (kids.length) list[i].done = kids.every(j => list[j].done);
  }
  return list;
}

function todoState(i) {
  const kids = childrenOf(S.todos, i);
  if (!kids.length) return S.todos[i].done ? 'on' : '';
  const doneCount = kids.filter(j => S.todos[j].done).length;
  if (doneCount === kids.length) return 'on';
  return doneCount > 0 ? 'partial' : '';
}

function saveTodos() {
  clearTimeout(todoSaveTimer);
  const payload = JSON.stringify(S.todos);
  S.todoLastSaved = payload;
  if (!S.userId || !S.db) return;
  // "Try again" sends the list as it is then, not as it was.
  trackWrite(() => setDoc(doc(S.db, `artifacts/${appId}/users/${S.userId}/data/todos`), { items: S.todos }),
             { label: 'todos' });
}
function queueSaveTodos() {
  clearTimeout(todoSaveTimer);
  todoSaveTimer = setTimeout(saveTodos, 700);
}

const newTodo = (depth = 0, text = '') => ({ id: crypto.randomUUID(), text, depth, done: false });

const GRIP_SVG = '<svg viewBox="0 0 10 16" fill="currentColor" width="10" height="16">' +
  '<circle cx="3" cy="4" r="1.2"/><circle cx="7" cy="4" r="1.2"/>' +
  '<circle cx="3" cy="8" r="1.2"/><circle cx="7" cy="8" r="1.2"/>' +
  '<circle cx="3" cy="12" r="1.2"/><circle cx="7" cy="12" r="1.2"/></svg>';

const INDENT_REM = 0.85;

/* ------------------------------------------------------------------ *
 * Dragging
 *
 * A line always travels with everything nested under it, so dragging a
 * heading takes its contents and dragging a leaf takes only itself.
 * Pointer events rather than HTML5 drag-and-drop, so this works on touch.
 * ------------------------------------------------------------------ */

let dragIndex = null, dragSize = 0, dragMoved = false, dragStartY = 0, dropPlan = null;

/** Where the block would land, and how deep, for the current pointer position. */
function planDrop(clientX, clientY) {
  const doc = $('todo-doc');
  const rows = [...doc.querySelectorAll('.todo-row')];

  let insertAt = S.todos.length;
  for (let k = 0; k < rows.length; k++) {
    const box = rows[k].getBoundingClientRect();
    if (clientY < box.top + box.height / 2) { insertAt = k; break; }
  }

  // Index within the list once the dragged block is lifted out.
  let target = insertAt > dragIndex ? insertAt - dragSize : insertAt;
  const remaining = S.todos.length - dragSize;
  target = Math.max(0, Math.min(remaining, target));

  const rest = [...S.todos.slice(0, dragIndex), ...S.todos.slice(dragIndex + dragSize)];
  const prev = rest[target - 1];
  const maxDepth = prev ? Math.min(prev.depth + 1, MAX_DEPTH) : 0;

  // Horizontal position picks the depth, the way you'd expect in an outliner.
  const indentPx = INDENT_REM * parseFloat(getComputedStyle(document.documentElement).fontSize);
  const wanted = Math.round((clientX - doc.getBoundingClientRect().left) / indentPx);
  const depth = Math.max(0, Math.min(maxDepth, wanted));

  const docBox = doc.getBoundingClientRect();
  let top;
  if (insertAt < rows.length) top = rows[insertAt].getBoundingClientRect().top - docBox.top;
  else if (rows.length) {
    const last = rows[rows.length - 1].getBoundingClientRect();
    top = last.bottom - docBox.top;
  } else top = 0;

  let line = doc.querySelector('.todo-drop');
  if (!line) { line = document.createElement('div'); line.className = 'todo-drop'; doc.appendChild(line); }
  line.style.top = `${top - 1}px`;
  line.style.left = `${depth * indentPx}px`;

  return { target, depth };
}

function moveTodoBlock(from, size, target, depth) {
  const block = S.todos.slice(from, from + size);
  const rest = [...S.todos.slice(0, from), ...S.todos.slice(from + size)];
  const delta = depth - block[0].depth;
  block.forEach(b => { b.depth = Math.max(0, Math.min(MAX_DEPTH, b.depth + delta)); });
  rest.splice(Math.max(0, Math.min(rest.length, target)), 0, ...block);
  S.todos = normalizeTodos(rest);
}

function endTodoDrag(commit) {
  const doc = $('todo-doc');
  const line = doc && doc.querySelector('.todo-drop');
  if (line) line.remove();
  document.body.classList.remove('dragging-todo');

  const from = dragIndex, size = dragSize, plan = dropPlan, moved = dragMoved;
  dragIndex = null; dragSize = 0; dragMoved = false; dropPlan = null;

  if (commit && moved && plan && from != null) {
    const id = S.todos[from].id;
    moveTodoBlock(from, size, plan.target, plan.depth);
    renderTodos(id);
    saveTodos();
  } else if (moved) {
    renderTodos();
  }
}

export function renderTodos(focusId, caret) {
  const doc = $('todo-doc');
  if (!doc) return;
  if (!S.todos.length) S.todos = [newTodo()];

  doc.innerHTML = '';
  S.todos.forEach((item, i) => {
    const state = todoState(i);
    const row = document.createElement('div');
    row.className = `todo-row ${state === 'on' ? 'done' : ''} ${childrenOf(S.todos, i).length ? 'parent' : ''}`;
    row.dataset.id = item.id;
    if (item.depth) {
      row.style.marginLeft = `${item.depth * 0.85}rem`;
      row.style.borderLeft = '1px solid var(--line)';
      row.style.paddingLeft = '.55rem';
    }

    const grip = document.createElement('span');
    grip.className = 'todo-grip';
    grip.innerHTML = GRIP_SVG;
    grip.title = 'Drag to move';
    grip.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      dragIndex = i;
      dragSize = 1 + descendantsOf(S.todos, i).length;
      dragMoved = false;
      dragStartY = e.clientY;
      dropPlan = null;
      grip.setPointerCapture(e.pointerId);
    });
    grip.addEventListener('pointermove', (e) => {
      if (dragIndex === null) return;
      if (!dragMoved) {
        if (Math.abs(e.clientY - dragStartY) < 5) return;
        dragMoved = true;
        document.body.classList.add('dragging-todo');
        const rows = [...$('todo-doc').querySelectorAll('.todo-row')];
        for (let k = dragIndex; k < dragIndex + dragSize; k++) rows[k]?.classList.add('dragging');
      }
      dropPlan = planDrop(e.clientX, e.clientY);
      autoScrollDrag(e.clientY);
    });
    grip.addEventListener('pointerup', () => endTodoDrag(true));
    grip.addEventListener('pointercancel', () => endTodoDrag(false));

    const box = document.createElement('button');
    box.className = `todo-box ${state}`;
    box.innerHTML = state === 'on' ? CHECK_SVG : '';
    box.onclick = () => {
      const next = !S.todos[i].done;
      S.todos[i].done = next;
      descendantsOf(S.todos, i).forEach(j => { S.todos[j].done = next; });
      normalizeTodos(S.todos);
      renderTodos();
      saveTodos();
    };

    const input = document.createElement('input');
    input.className = 'todo-text';
    input.value = item.text;
    input.placeholder = i === 0 && S.todos.length === 1 ? 'AP Classroom' : '';
    input.oninput = () => { S.todos[i].text = input.value; queueSaveTodos(); };
    input.onkeydown = (e) => handleTodoKey(e, i, input);

    row.append(grip, box, input);
    doc.appendChild(row);
  });

  $('todo-clear').classList.toggle('hidden', !S.todos.some(t => t.done));

  if (focusId) {
    const target = doc.querySelector(`[data-id="${focusId}"] .todo-text`);
    if (target) {
      target.focus();
      const at = caret == null ? target.value.length : caret;
      target.setSelectionRange(at, at);
    }
  }
}

function handleTodoKey(e, i, input) {
  const item = S.todos[i];

  if (e.key === 'Enter') {
    e.preventDefault();
    // Enter on an empty nested line pulls it back out instead of adding another.
    if (!input.value.trim() && item.depth > 0) {
      item.depth--;
      normalizeTodos(S.todos);
      renderTodos(item.id, 0);
      saveTodos();
      return;
    }
    const caret = input.selectionStart ?? input.value.length;
    const after = input.value.slice(caret);
    item.text = input.value.slice(0, caret);
    const created = newTodo(item.depth, after);
    // Land after this line's whole subtree, so nesting stays intact.
    const insertAt = i + 1 + descendantsOf(S.todos, i).length;
    S.todos.splice(insertAt, 0, created);
    normalizeTodos(S.todos);
    renderTodos(created.id, 0);
    saveTodos();
    return;
  }

  if (e.key === 'Tab') {
    e.preventDefault();
    const caret = input.selectionStart;
    const delta = e.shiftKey ? -1 : 1;
    const prev = S.todos[i - 1];
    if (delta > 0 && (!prev || item.depth > prev.depth || item.depth >= MAX_DEPTH)) return;
    if (delta < 0 && item.depth === 0) return;
    const moving = descendantsOf(S.todos, i);
    item.depth += delta;
    moving.forEach(j => { S.todos[j].depth += delta; });
    normalizeTodos(S.todos);
    renderTodos(item.id, caret);
    saveTodos();
    return;
  }

  if (e.key === 'Backspace' && !input.value && input.selectionStart === 0) {
    if (S.todos.length === 1) return;
    e.preventDefault();
    // Promote anything nested under it rather than orphaning it.
    descendantsOf(S.todos, i).forEach(j => { S.todos[j].depth = Math.max(0, S.todos[j].depth - 1); });
    S.todos.splice(i, 1);
    const focus = S.todos[Math.max(0, i - 1)];
    normalizeTodos(S.todos);
    renderTodos(focus.id);
    saveTodos();
    return;
  }

  if (e.key === 'ArrowUp' && i > 0) {
    e.preventDefault();
    renderTodos(S.todos[i - 1].id, input.selectionStart);
  }
  if (e.key === 'ArrowDown' && i < S.todos.length - 1) {
    e.preventDefault();
    renderTodos(S.todos[i + 1].id, input.selectionStart);
  }
}

/** Keeps the drawer scrolling when you drag a line toward its edge. */
function autoScrollDrag(clientY) {
  const scroller = $('todo-doc').closest('.overflow-y-auto');
  if (!scroller) return;
  const box = scroller.getBoundingClientRect();
  if (clientY < box.top + 48) scroller.scrollTop -= 10;
  else if (clientY > box.bottom - 48) scroller.scrollTop += 10;
}

export function clearFinishedTodos() {
  S.todos = S.todos.filter(t => !t.done);
  if (!S.todos.length) S.todos = [newTodo()];
  normalizeTodos(S.todos);
  renderTodos();
  saveTodos();
}

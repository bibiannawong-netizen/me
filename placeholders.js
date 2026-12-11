// ME — sections that arrive in later phases. Each shows what is coming.
import { esc } from '../ui.js';

function soon(emoji, title, text, phase) {
  return `<div class="card"><div class="empty"><div class="icon">${emoji}</div>
    <div class="title">${esc(title)}</div><p>${esc(text)}</p>
    <p style="margin-top:10px"><span class="badge gold">Arrives in ${esc(phase)}</span></p></div></div>`;
}

export const todo = {
  title: 'To-Do', tab: 'todo',
  render(main) {
    main.innerHTML = soon('✅', 'Your to-do list', 'Today, Tomorrow, Overdue, This week, Upcoming, No deadline and Completed views, with recurring tasks, subtasks, links and reminders.', 'Phase 2');
  }
};

export const calendar = {
  title: 'Calendar', tab: 'calendar',
  render(main) {
    main.innerHTML = soon('📅', 'Your calendar', 'A Monday-first month view and an agenda list showing events, tasks with due dates and planned meals together.', 'Phase 2');
  }
};

const FOOD_TABS = [
  ['plan', 'Plan', '🍽️', 'Meal planner', 'Plan breakfast, lunch, dinner or your own meal slots by date, straight from your recipes.', 'Phase 4'],
  ['grocery', 'Grocery', '🛒', 'Grocery list', 'Grouped by your own supermarkets, with quantities, notes and a shopping mode.', 'Phase 4'],
  ['recipes', 'Recipes', '📖', 'Recipe library', 'Save recipes with structured ingredients, import from recipe sites or paste from Instagram.', 'Phase 4'],
  ['fridge', 'Fridge', '🧊', 'Fridge & pantry', 'What you have, where it is and when it expires.', 'Phase 4']
];

export const food = {
  title: 'Food', tab: 'food',
  render(main, params) {
    const current = FOOD_TABS.find(t => t[0] === params.sub) || FOOD_TABS[0];
    main.innerHTML = `<nav class="segmented" aria-label="Food sections">${FOOD_TABS.map(t =>
      `<a href="#/food/${t[0]}" ${t === current ? 'aria-current="page"' : ''}>${esc(t[1])}</a>`).join('')}</nav>
      ${soon(current[2], current[3], current[4], current[5])}`;
  }
};

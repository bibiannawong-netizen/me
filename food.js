// ME — the Food tab: Plan · Grocery · Recipes · Fridge.
import { plan } from './mealplan.js';
import { grocery } from './grocery.js';
import { recipes } from './recipes.js';
import { fridge } from './fridge.js';

const SUBS = { plan, grocery, recipes, fridge };

export const food = {
  title: 'Food', tab: 'food', live: true,
  render(main, params) {
    const view = SUBS[params.sub] || plan;
    return view.render(main, params);
  }
};

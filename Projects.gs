/**
 * ME — Projects.gs
 * Turning an idea into a project in one step.
 *
 *  projects.fromIdea {ideaId?, project:{title, outcome, why, target_date, colour},
 *                     steps:[{title, due_date?}], category_id?}
 *     -> {project, tasks, idea}
 *  Creates the project and one task per step (linked to the project), and marks
 *  the idea as turned into a project. All or nothing, under one lock.
 */

function projectsFromIdea_(p, ctx) {
  var proj = cleanRecord_('Projects', p.project || {});
  if (!proj.title || !String(proj.title).trim()) throw apiError_('INVALID', 'Give the project a name.');
  var steps = (Array.isArray(p.steps) ? p.steps : []).filter(function (s) { return s && String(s.title || '').trim(); });
  if (steps.length > 50) throw apiError_('INVALID', 'That is a lot of steps. Add up to 50 now, and more later.');
  var cleanSteps = steps.map(function (s) {
    return cleanRecord_('Tasks', { title: String(s.title).trim().slice(0, 200), due_date: s.due_date || null });
  });
  var categoryId = p.category_id ? String(p.category_id) : null;

  return withLock_(function () {
    var idea = null;
    if (p.ideaId) {
      var f = findById_('Ideas', String(p.ideaId));
      if (!f || f.record.deleted_at) throw apiError_('NOT_FOUND', 'That idea no longer exists.');
      idea = f.record;
    }
    proj.status = proj.status || 'active';
    if (idea) proj.idea_id = idea.id;
    var project = insert_('Projects', proj, ctx.member.id);
    var tasks = cleanSteps.map(function (s) {
      s.status = 'open'; s.project_id = project.id;
      if (categoryId) s.category_id = categoryId;
      return insert_('Tasks', s, ctx.member.id);
    });
    if (idea) idea = update_('Ideas', idea.id, { status: 'project', project_id: project.id }, null, ctx.member.id, true);
    return { project: project, tasks: tasks, idea: idea };
  });
}

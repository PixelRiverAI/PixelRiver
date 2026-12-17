/** Follow declared uses out to consumers, nearest first. The same function runs in Workshop and Node. */
export const objectImpact = function objectImpact(objects, id, only) {
  'use strict';
  const inputs = new Map();
  const consumers = new Map();
  for (const o of objects) {
    const sources = [];
    for (const use of o.uses || []) {
      // Scope only the first edge. An unspecified placement list cannot rule out this instance.
      if (use.object === id) {
        if (only?.scope === 'consumer' && only.target !== o.id) continue;
        if (only?.scope === 'instance' && use.instances && !use.instances.includes(only.target)) continue;
      }
      sources.push(use);
      if (!consumers.has(use.object)) consumers.set(use.object, []);
      consumers.get(use.object).push(o.id);
    }
    inputs.set(o.id, sources);
  }
  if (!inputs.has(id)) return [];
  // Map iteration visits newly inserted entries in order. Each object enters the queue once, even in a cycle.
  const reached = new Map([[id, 0]]);
  for (const [input, depth] of reached) {
    for (const user of consumers.get(input) || []) if (!reached.has(user)) reached.set(user, depth + 1);
  }
  // Look up inputs after traversal so another route to the same consumer never disappears.
  return [...reached].slice(1).map(([id, depth]) => {
    const uses = inputs.get(id).filter((use) => reached.has(use.object));
    const steps = [...new Set(uses.flatMap((use) => use.steps || []))].sort((a, b) => a - b);
    return { id, depth, via: uses.map((use) => use.object), steps, unmapped: uses.some((use) => !use.steps) };
  });
};

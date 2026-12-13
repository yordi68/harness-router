// Collect legacy top-level cases so one consolidated test can run a group.
const groups = new Map();
let current = null;

export function selectGroup(name) {
  current = name;
  if (!groups.has(name)) groups.set(name, []);
}

export function test(name, fn) {
  if (current === null) throw new Error("test() called before selectGroup()");
  groups.get(current).push({ name, fn });
}

export function cases(name) {
  return groups.get(name) ?? [];
}

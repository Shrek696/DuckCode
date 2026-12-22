export function average(numbers) {
  if (numbers.length === 0) return 0;
  return numbers.reduce((sum, value) => sum + value, 0) / numbers.length;
}

/** Sorts items into lists: groupBy(words, (word) => word[0]) */
export function groupBy(items, keyOf) {
  const groups = {};
  for (const item of items) {
    (groups[keyOf(item)] ??= []).push(item);
  }
  return groups;
}

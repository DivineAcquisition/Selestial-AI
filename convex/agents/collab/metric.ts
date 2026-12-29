/** A figure's own name as a person would say it: "fridaysFullyCovered" is "Fridays fully covered". Used by the answers and the screens. */
export function metricWords(metric: string): string {
  // Already words, as an agent wrote them.
  if (/\s/.test(metric.trim())) return metric.trim().charAt(0).toUpperCase() + metric.trim().slice(1);
  const words = metric
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_.-]+/g, " ")
    .toLowerCase()
    .trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** One spelling for a package, as in PEP 503: "scikit-learn", not "Scikit_Learn". */
export function canonicalName(name: string): string {
  return name.toLowerCase().replace(/[-_.]+/g, '-');
}

/** Read-order changes that keep the set of dependencies the same. */
export const N = 256;
export const reorders = {
  "Move the last row to the front": (a) => [a[N - 1], ...a.slice(0, N - 1)],
  "Swap rows 100 and 101": (a) => a.with(100, a[101]).with(101, a[100]),
  "Move the first row to the end": (a) => [...a.slice(1), a[0]],
  "Reverse the sort": (a) => a.toReversed(),
};
